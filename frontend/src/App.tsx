import { Fragment, useState } from 'react'
import { Chat } from './chat/Chat'
import { Compare } from './compare/Compare'
import { Health } from './health/Health'
import { Speak } from './speak/Speak'
import { THEMES, useTheme, type Theme } from './theme/theme'
import { ThemeToggle } from './theme/ThemeToggle'

// Three pages do not justify a router. The path is read once: nothing links
// between them in-app, so a full load is the only way to arrive at any.
const path = window.location.pathname.replace(/\/+$/, '')
const page = path === '/speak' ? 'speak' : path === '/compare' ? 'compare' : 'chat'

function App() {
  const { theme, setTheme } = useTheme()
  // A portrait is only fetched once its theme has been shown - the CRT one is
  // 3.5 MB, wasted on anyone who keeps the sweater - and then kept mounted so
  // switching back crossfades instead of reloading.
  const [shown, setShown] = useState<Set<Theme>>(() => new Set([theme]))

  const changeTheme = (next: Theme) => {
    setShown((prev) => (prev.has(next) ? prev : new Set(prev).add(next)))
    setTheme(next)
  }

  return (
    <>
      {[...shown].map((name) => (
        <Fragment key={name}>
          {name === 'sweater' && (
            <img
              className="backdrop backdrop-fill"
              src={THEMES[name].image}
              alt=""
              data-active={name === theme}
            />
          )}
          <img
            className="backdrop"
            src={THEMES[name].image}
            alt={name === theme ? 'John Roderick' : ''}
            data-theme={name}
            data-active={name === theme}
          />
        </Fragment>
      ))}
      <div className="backdrop-scrim" />
      {page === 'speak' ? <Speak /> : page === 'compare' ? <Compare /> : <Chat />}
      <Health />
      <ThemeToggle theme={theme} onChange={changeTheme} />
    </>
  )
}

export default App
