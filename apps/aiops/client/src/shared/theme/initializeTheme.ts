import { applyTheme, argbFromHex, themeFromSourceColor } from '@material/material-color-utilities'

// iOS system blue for the light interface accent.
const provisionalSeed = '#007AFF'
const theme = themeFromSourceColor(argbFromHex(provisionalSeed))

export function initializeTheme(): void {
  document.documentElement.dataset.colorScheme = 'light'
  applyTheme(theme, { target: document.documentElement, dark: false })
  document.documentElement.style.setProperty('--md-sys-color-primary', '#0870A2')
  document.documentElement.style.setProperty('--md-sys-color-on-primary', '#FFFFFF')
}
