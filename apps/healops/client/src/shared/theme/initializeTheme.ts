export type ColorScheme = 'light' | 'dark'

export function applyColorScheme(scheme: ColorScheme): void {
  const dark = scheme === 'dark'
  const surface = dark ? '#0a0a0a' : '#f5f5f5'
  const panel = dark ? '#141414' : '#ffffff'
  const raised = dark ? '#202020' : '#ebebeb'
  const text = dark ? '#f2f2f2' : '#242424'
  const muted = dark ? '#a3a3a3' : '#686868'
  const line = dark ? '#2b2b2b' : '#dedede'
  const tokens: Record<string, string> = {
    surface, background: surface, 'on-surface': text, 'on-background': text,
    'surface-variant': raised, 'on-surface-variant': muted,
    'surface-dim': surface, 'surface-bright': panel,
    'surface-container-lowest': surface, 'surface-container-low': panel,
    'surface-container': panel, 'surface-container-high': raised,
    'surface-container-highest': raised, 'surface-tint': text,
    outline: muted, 'outline-variant': line, shadow: '#000000', scrim: '#000000',
    'inverse-surface': text, 'inverse-on-surface': surface, 'inverse-primary': surface,
  }
  for (const role of ['primary', 'secondary', 'tertiary', 'error']) {
    tokens[role] = text
    tokens[`on-${role}`] = surface
    tokens[`${role}-container`] = raised
    tokens[`on-${role}-container`] = text
  }
  document.documentElement.dataset.colorScheme = scheme
  for (const [name, value] of Object.entries(tokens)) {
    document.documentElement.style.setProperty(`--md-sys-color-${name}`, value)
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
