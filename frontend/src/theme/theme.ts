import { useCallback, useState } from 'react'

export type Theme = 'phosphor' | 'sweater'

export const THEMES: Record<Theme, { image: string; label: string }> = {
  phosphor: { image: '/john_roderick.jpg', label: 'Phosphor' },
  sweater: { image: '/john_roderick_sweater_wide.jpg', label: 'Sweater' },
}

// Must match the inline script in index.html, which applies the saved theme
// before first paint so a reload never flashes the other palette.
const STORAGE_KEY = 'ajr-theme'

function isTheme(value: unknown): value is Theme {
  return value === 'phosphor' || value === 'sweater'
}

function initialTheme(): Theme {
  const applied = document.documentElement.dataset.theme
  return isTheme(applied) ? applied : 'phosphor'
}

export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(initialTheme)

  const setTheme = useCallback((next: Theme) => {
    document.documentElement.dataset.theme = next
    try {
      localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // Private mode or storage disabled: the switch still works for this visit.
    }
    setThemeState(next)
  }, [])

  return { theme, setTheme }
}
