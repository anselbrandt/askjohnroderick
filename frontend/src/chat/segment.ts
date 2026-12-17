// Where to cut the next piece of a reply for the synthesizer.
//
// The constraint is the gap between pieces. Synthesis costs a fixed ~2 s per
// request plus ~35 ms a character (three takes, best one kept); playback runs
// ~15 characters a second. So the next piece is being made while the audio
// already made plays, and it is ready in time only if it is short enough for
// that lead. A 13-character opener ("Oh, you know.") followed by a
// 317-character second piece left twelve seconds of silence after the first
// words.
//
// Hence: an opener with a floor, so it buys enough playback to cover what
// follows, and every later piece sized to the audio already queued ahead of
// it. A short piece followed by a long one is what makes a gap; a long lead
// lets pieces grow, and longer pieces are read with better phrasing.

// What synthesis and speech cost, measured on the service (three takes per
// request on the shared 4090). Only roughly: they size pieces, nothing else.
export const SYNTH_FIXED_S = 2
export const SYNTH_PER_CHAR_S = 0.035
export const SPOKEN_CHARS_PER_S = 15
// Spend this much of the lead, not all of it: the GPU is shared.
const MARGIN = 0.8

// The first piece: at least this long, if the text allows. Whole sentences are
// gathered until it is reached, rather than the opener being sent alone.
export const MIN_FIRST = 80
// ...and no longer than this, so the first sound is not long in coming.
export const MAX_FIRST = 120
// Later pieces: never so short that phrasing suffers, and never past the
// ceiling, which is also where an unpunctuated run gets cut rather than
// waiting for the reply to end.
export const MIN_NEXT = 80
export const MAX_NEXT = 320

// How far past the cap a clause break may be taken instead of cutting
// between two words.
const OVERSHOOT = 1.2

// The end of a sentence: stops, then whatever closes it -- quotes, brackets,
// and footnote markers, which sit against the full stop ("in Seattle.¹ Then").
// Without the markers in the closing set, every cited sentence failed to match
// and the reply was cut at the length ceiling, mid-sentence.
//
// The whitespace after it has to have arrived. A delta can end on any
// character, so "in 1994." may be about to become "in 1994.¹" or "1994.5".
// A line break also ends a piece.
const SENTENCE_END = /[.!?]+["')\]⁰¹²³⁴-⁹]*(?=\s)|\n/g

// Places inside a sentence where a speaker might breathe.
const CLAUSE_END = /[,;:)](?=\s)|\s[—–-]{1,2}(?=\s)/g

function ends(text: string, pattern: RegExp): number[] {
  const found: number[] = []
  for (const match of text.matchAll(pattern)) {
    found.push(match.index + match[0].length)
  }
  return found
}

/**
 * Cut a run longer than `cap` at a clause break: the latest one within the
 * cap, or failing that one just past it -- a piece a little long costs a
 * fraction of a second, while a cut between two words ("ended last | night")
 * is heard as a stumble. A space is the last resort.
 */
function cutWithin(text: string, cap: number): number {
  const reach = Math.round(cap * OVERSHOOT)
  const clauses = ends(text.slice(0, reach + 1), CLAUSE_END).filter(
    (end) => end >= cap / 2 && end <= reach,
  )
  const within = clauses.filter((end) => end <= cap)
  if (within.length) return within[within.length - 1]
  if (clauses.length) return clauses[0]
  const space = text.lastIndexOf(' ', cap)
  return space > 0 ? space : cap
}

/**
 * The longest the next piece may be, given `lead` seconds of audio already
 * made and not yet heard. Null for the first piece, which has none.
 */
export function capFor(lead: number | null): number {
  if (lead === null) return MAX_FIRST
  const budget = (lead * MARGIN - SYNTH_FIXED_S) / SYNTH_PER_CHAR_S
  return Math.round(Math.min(MAX_NEXT, Math.max(MIN_NEXT, budget)))
}

/**
 * How many characters of `text` to send next, or 0 to wait for more.
 *
 * `first` asks for the opener, which waits for MIN_FIRST characters.
 * `final` means nothing more is coming, so whatever fits goes.
 */
export function nextCut(
  text: string,
  cap: number,
  first: boolean,
  final: boolean,
): number {
  if (!text.trim()) return 0
  const floor = first ? MIN_FIRST : 0

  if (final && text.length <= cap) return text.length

  const sentences = ends(text, SENTENCE_END).filter((end) => text.slice(0, end).trim())
  const fitting = sentences.filter((end) => end <= cap)
  const whole = fitting.length ? fitting[fitting.length - 1] : 0
  if (whole && whole >= floor) return whole

  // Nothing whole that fits, or an opener still short of its floor. If the
  // text already runs past the cap, waiting will not help: cut inside it.
  if (text.length > cap) return Math.max(whole, cutWithin(text, cap))

  return 0 // a sentence still arriving
}
