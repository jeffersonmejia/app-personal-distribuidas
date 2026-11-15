import { applyTheme, argbFromHex, themeFromSourceColor } from '@material/material-color-utilities'

// Provisional seed from the project requirements; it is not a certified brand token.
const provisionalSeed = '#A80058'
const theme = themeFromSourceColor(argbFromHex(provisionalSeed))

export function initializeTheme(): void {
  const dark = window.matchMedia('(prefers-color-scheme: dark)').matches
  document.documentElement.dataset.colorScheme = dark ? 'dark' : 'light'
  applyTheme(theme, { target: document.documentElement, dark })
}
