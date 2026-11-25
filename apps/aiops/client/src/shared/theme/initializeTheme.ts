import { applyTheme, argbFromHex, themeFromSourceColor } from '@material/material-color-utilities'

// iOS system blue for the light interface accent.
const provisionalSeed = '#007AFF'
const theme = themeFromSourceColor(argbFromHex(provisionalSeed))

export type ColorScheme = 'light' | 'dark'

export function applyColorScheme(scheme: ColorScheme): void {
  document.documentElement.dataset.colorScheme = scheme
  applyTheme(theme, { target: document.documentElement, dark: scheme === 'dark' })
  if (scheme === 'light') {
    document.documentElement.style.setProperty('--md-sys-color-primary', '#0870A2')
    document.documentElement.style.setProperty('--md-sys-color-on-primary', '#FFFFFF')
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
