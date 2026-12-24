import { applyTheme, argbFromHex, themeFromSourceColor } from '@material/material-color-utilities'

// iOS system blue for the light interface accent.
const provisionalSeed = '#007AFF'
const theme = themeFromSourceColor(argbFromHex(provisionalSeed))

export type ColorScheme = 'light' | 'dark'

export function applyColorScheme(scheme: ColorScheme): void {
  document.documentElement.dataset.colorScheme = scheme
  applyTheme(theme, { target: document.documentElement, dark: scheme === 'dark' })
  if (scheme === 'light') {
    document.documentElement.style.setProperty('--md-sys-color-primary', '#007AFF')
    document.documentElement.style.setProperty('--md-sys-color-on-primary', '#FFFFFF')
    document.documentElement.style.setProperty('--md-sys-color-surface-container-low', '#F8F9FB')
    document.documentElement.style.setProperty('--md-sys-color-surface-container', '#F1F3F6')
    document.documentElement.style.setProperty('--md-sys-color-surface-container-high', '#E8ECF1')
  } else {
    document.documentElement.style.setProperty('--md-sys-color-primary', '#0A84FF')
    document.documentElement.style.setProperty('--md-sys-color-on-primary', '#FFFFFF')
    document.documentElement.style.setProperty('--md-sys-color-surface-container-low', '#1B1F24')
    document.documentElement.style.setProperty('--md-sys-color-surface-container', '#22272E')
    document.documentElement.style.setProperty('--md-sys-color-surface-container-high', '#2B313A')
  }
}

export function initializeTheme(): void {
  let preference: string | null = null
  try {
    preference = localStorage.getItem('aiops.color-scheme')
  } catch {
    // The default theme still works when browser storage is unavailable.
  }
  applyColorScheme(preference === 'dark' ? 'dark' : 'light')
}
