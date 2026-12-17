import { useCallback, useEffect, useRef, useState } from 'react'
import { API_URL } from '../api'
import { SPOKEN_CHARS_PER_S, capFor, nextCut } from './segment'

export type SpeechState = 'idle' | 'loading' | 'playing' | 'paused' | 'error'

const MUTED_KEY = 'ajr.muted'

// The footnote block. Everything from the first marker line onward is for the
// eye only, so feeding stops there rather than sending it and relying on the
// server to throw it away.
//
// Only after a newline. The start of the buffer is not the start of a line:
// markers follow the full stop ("in Seattle.¹ Then"), so once that sentence
// is cut off the buffer begins with a marker, and anchoring on ^ took it for
// the footnotes and went silent for the rest of the reply.
const FOOTNOTE_START = /\n[⁰¹²³⁴-⁹]/

type Segment = { text: string; url: string | null; failed: boolean }

function storedMuted(): boolean {
  try {
    return localStorage.getItem(MUTED_KEY) === '1'
  } catch {
    return false
  }
}

/**
 * Audio for replies, synthesized a sentence at a time while the text arrives.
 *
 * The transcript is still untouched by any of this: deltas are copied into a
 * buffer on their way past, and nothing here can delay or alter what renders.
 *
 * Synthesis and playback are separate loops over one ordered list. The
 * synthesizer holds a single model and serialises requests anyway, so segments
 * are sent one at a time; while each plays, the next is already being made,
 * which is what keeps the audio ahead of the ear after the first sentence.
 */
export function useSpeech() {
  const [muted, setMuted] = useState(storedMuted)
  const [speakingId, setSpeakingId] = useState<string | null>(null)
  const [state, setState] = useState<SpeechState>('idle')
  const [error, setError] = useState<string | null>(null)

  const segments = useRef<Segment[]>([])
  const buffer = useRef('') // text not yet handed to the synthesizer
  const stopped = useRef(false) // no more text coming for this message
  const synthesizing = useRef(false)
  const playIndex = useRef(0)
  const audio = useRef<HTMLAudioElement | null>(null)
  const activeId = useRef<string | null>(null)
  const abort = useRef<AbortController | null>(null)
  const failure = useRef<string | null>(null) // why the last segment failed
  // When the audio made so far should run out, by the clock (ms). An estimate
  // from character counts; it sizes the next piece, nothing else.
  const heardBy = useRef(0)

  const reset = useCallback(() => {
    abort.current?.abort()
    abort.current = null
    audio.current?.pause()
    audio.current = null
    for (const segment of segments.current) {
      if (segment.url) URL.revokeObjectURL(segment.url)
    }
    segments.current = []
    buffer.current = ''
    playIndex.current = 0
    failure.current = null
    heardBy.current = 0
    setError(null)
    synthesizing.current = false
    stopped.current = false
  }, [])

  const stop = useCallback(() => {
    reset()
    activeId.current = null
    setSpeakingId(null)
    setState('idle')
  }, [reset])

  /** Play the next segment whose audio has arrived, if nothing is playing. */
  const advance = useCallback(() => {
    // Named inner function so the walk past skipped segments can recurse
    // without the callback referring to itself while it is being defined.
    const step = (): void => {
      if (audio.current && !audio.current.paused) return
      const segment = segments.current[playIndex.current]
      if (!segment) {
        // Caught up. Only finished once no more text is coming and none is
        // left waiting to be cut.
        if (stopped.current && !buffer.current.trim()) {
          // One failed sentence is skipped quietly. Every sentence failing
          // means nothing was heard at all, and that has to be said, or the
          // button just flips back to play as if it had worked.
          const silent =
            segments.current.length > 0 && segments.current.every((s) => s.failed)
          setState(silent ? 'error' : 'idle')
          setError(silent ? failure.current : null)
          setSpeakingId(null)
          activeId.current = null
        }
        return
      }
      if (segment.failed) {
        playIndex.current += 1
        step()
        return
      }
      if (!segment.url) return // still being made; the worker will call back

      const element = new Audio(segment.url)
      audio.current = element
      element.onended = () => {
        playIndex.current += 1
        step()
      }
      element.onerror = () => {
        playIndex.current += 1
        step()
      }
      void element.play().then(
        () => setState('playing'),
        () => setState('error'),
      )
    }
    step()
  }, [])

  /**
   * Synthesize the reply in order, one piece at a time.
   *
   * Pieces are cut here, when the synthesizer is free, rather than as text
   * arrives: the right size for the next piece depends on the one before it
   * (see segment.ts), and cutting late lets more of a sentence arrive first.
   */
  const pump = useCallback(async () => {
    if (synthesizing.current) return
    synthesizing.current = true
    try {
      for (;;) {
        const first = segments.current.length === 0
        const lead = first ? null : Math.max(0, heardBy.current - Date.now()) / 1000
        const end = nextCut(buffer.current, capFor(lead), first, stopped.current)
        if (!end) break
        const text = buffer.current.slice(0, end).trim()
        buffer.current = buffer.current.slice(end)
        if (!text) continue
        const next: Segment = { text, url: null, failed: false }
        segments.current.push(next)
        const controller = new AbortController()
        abort.current = controller
        try {
          const response = await fetch(`${API_URL}/speak`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: next.text }),
            signal: controller.signal,
          })
          if (!response.ok) {
            failure.current =
              response.status === 403
                ? 'The voice is not open to the public yet.'
                : response.status === 503
                  ? 'The voice is not available right now.'
                  : `The voice failed (${response.status}).`
            throw new Error(String(response.status))
          }
          next.url = URL.createObjectURL(await response.blob())
          heardBy.current =
            Math.max(heardBy.current, Date.now()) +
            (next.text.length / SPOKEN_CHARS_PER_S) * 1000
        } catch {
          if (!controller.signal.aborted) {
            failure.current ??= 'Could not reach the voice.'
          }
          // A segment that will not synthesize is skipped, not fatal: the
          // rest of the reply is still worth hearing, and the text is on
          // screen regardless.
          next.failed = true
        }
        if (controller.signal.aborted) return
        advance()
      }
    } finally {
      synthesizing.current = false
    }
  }, [advance])

  /** Drop the footnote block, if it has arrived, then let synthesis take what it can. */
  const drain = useCallback(() => {
    const cut = buffer.current.search(FOOTNOTE_START)
    if (cut >= 0) {
      buffer.current = buffer.current.slice(0, cut)
      stopped.current = true
    }
    void pump()
  }, [pump])

  /** Feed text as it streams. Safe to call on every delta. */
  const feed = useCallback(
    (id: string, delta: string) => {
      if (muted || stopped.current) return
      if (activeId.current !== id) {
        reset()
        activeId.current = id
        setSpeakingId(id)
        setState('loading')
      }
      buffer.current += delta
      drain()
    },
    [muted, reset, drain],
  )

  /** No more text is coming for this message. */
  const finish = useCallback(
    (id: string) => {
      if (muted || activeId.current !== id) return
      stopped.current = true
      drain()
      advance()
    },
    [muted, drain, advance],
  )

  /** The per-message button: pause, resume, or speak a finished reply. */
  const speak = useCallback(
    async (id: string, text: string) => {
      if (activeId.current === id && segments.current.length) {
        if (audio.current && !audio.current.paused) {
          audio.current.pause()
          setState('paused')
        } else if (audio.current) {
          await audio.current.play()
          setState('playing')
        } else {
          advance()
        }
        return
      }
      reset()
      activeId.current = id
      setSpeakingId(id)
      setState('loading')
      buffer.current = text
      stopped.current = true
      drain()
    },
    [reset, drain, advance],
  )

  const toggleMuted = useCallback(() => {
    setMuted((previous) => {
      const next = !previous
      try {
        localStorage.setItem(MUTED_KEY, next ? '1' : '0')
      } catch {
        // not persisting the preference is survivable
      }
      if (next) stop()
      return next
    })
  }, [stop])

  useEffect(() => () => reset(), [reset])

  return { muted, toggleMuted, speak, feed, finish, stop, speakingId, state, error }
}
