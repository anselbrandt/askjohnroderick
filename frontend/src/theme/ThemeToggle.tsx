import { THEMES, type Theme } from './theme'
import './theme.css'

interface Props {
  theme: Theme
  onChange: (theme: Theme) => void
}

/*
 * A two-position switch: off is the phosphor CRT, on is the sweater photo.
 * The label names the theme being shown, so the switch says where you are
 * rather than asking you to guess what "on" means.
 */
export function ThemeToggle({ theme, onChange }: Props) {
  const sweater = theme === 'sweater'
  return (
    <button
      type="button"
      className="theme-toggle"
      role="switch"
      aria-checked={sweater}
      aria-label="Sweater theme"
      title={`Switch to ${THEMES[sweater ? 'phosphor' : 'sweater'].label.toLowerCase()} theme`}
      onClick={() => onChange(sweater ? 'phosphor' : 'sweater')}
    >
      <span className="theme-toggle-track" aria-hidden="true">
        <span className="theme-toggle-knob" />
      </span>
      <span className="theme-toggle-label">{THEMES[theme].label}</span>
    </button>
  )
}
