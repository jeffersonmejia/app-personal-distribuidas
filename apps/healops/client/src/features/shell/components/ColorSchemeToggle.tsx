import { useEffect, useState } from 'react'
import {
  toggleColorSchemeWithCircle,
  type ColorScheme,
} from '../../../shared/theme/initializeTheme'
import { SfIcon } from '../../../shared/ui/SfIcon'

export function ColorSchemeToggle({ tabIndex = 0 }: { tabIndex?: number }) {
  const [scheme, setScheme] = useState<ColorScheme>(
    document.documentElement.dataset.colorScheme === 'dark' ? 'dark' : 'light',
  )

  useEffect(() => {
    const onThemeChanged = (event: Event) => {
      const detail = (event as CustomEvent<ColorScheme>).detail
      if (detail === 'light' || detail === 'dark') {
        setScheme(detail)
      }
    }
    window.addEventListener('srap:theme-changed', onThemeChanged)
    return () => window.removeEventListener('srap:theme-changed', onThemeChanged)
  }, [])

  const toggle = (button: HTMLButtonElement) => {
    const next: ColorScheme = scheme === 'light' ? 'dark' : 'light'
    setScheme(next)
    toggleColorSchemeWithCircle(next, button)
  }
  const isDark = scheme === 'dark'
  return (
    <button
      className={`ios-theme-switch${isDark ? ' is-dark' : ''}`}
      type="button"
      tabIndex={tabIndex}
      aria-label="Tema oscuro"
      aria-pressed={isDark}
      title={isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
      onClick={(event) => toggle(event.currentTarget)}
    >
      <span className="ios-theme-thumb" aria-hidden="true">
        <SfIcon name={isDark ? 'moon' : 'sun'} size={13} />
      </span>
    </button>
  )
}
