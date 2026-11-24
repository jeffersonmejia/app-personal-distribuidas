import { applyTheme, argbFromHex, themeFromSourceColor } from '@material/material-color-utilities'

// The project seed is provisional and is not represented as a certified brand color.
const theme = themeFromSourceColor(argbFromHex('#A80058'))

export type ColorScheme = 'light' | 'dark'

export function applyColorScheme(scheme: ColorScheme): void {
  document.documentElement.dataset.colorScheme = scheme
  applyTheme(theme, { target: document.documentElement, dark: scheme === 'dark' })
}

export function initialColorScheme(): ColorScheme {
  const stored = window.localStorage.getItem('lab-color-scheme')
  if (stored === 'light' || stored === 'dark') return stored
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}
