import { applyTheme, argbFromHex, themeFromSourceColor } from '@material/material-color-utilities'

export type ColorScheme = 'light' | 'dark'

export const DEFAULT_ACCENT_COLOR = '#007AFF'

export const APP_ACCENT_COLORS = [
  { hex: '#007AFF', darkHex: '#2997FF', label: 'Azul' },
  { hex: '#5856D6', darkHex: '#7D7BE3', label: 'Índigo' },
  { hex: '#9B4DCA', darkHex: '#BA7BE0', label: 'Púrpura' },
  { hex: '#E62E6B', darkHex: '#F06595', label: 'Rosa' },
  { hex: '#0277A8', darkHex: '#38B6DE', label: 'Cian' },
  { hex: '#5A5E66', darkHex: '#8E929B', label: 'Grafito' },
] as const

const LEGACY_ACCENT_MAP: Record<string, string> = {
  '#AF52DE': '#9B4DCA',
  '#FF2D55': '#E62E6B',
  '#0A8EC2': '#0277A8',
  '#32ADE6': '#0277A8',
  '#30B0C7': '#0277A8',
  '#00C7BE': '#0277A8',
  '#636366': '#5A5E66',
}

// Precomputed once at module load so theme/color switches never block the main thread.
const baseTheme = themeFromSourceColor(argbFromHex(DEFAULT_ACCENT_COLOR))

let currentAccentHex = DEFAULT_ACCENT_COLOR
let activeTransition: Animation | null = null

function normalizeHex(hex: string): string {
  const trimmed = hex.trim().toUpperCase()
  const mapped = LEGACY_ACCENT_MAP[trimmed] ?? trimmed
  const matched = APP_ACCENT_COLORS.find(
    (entry) => entry.hex === mapped || entry.darkHex === mapped,
  )
  return matched ? matched.hex : DEFAULT_ACCENT_COLOR
}

export function resolveAccentEntry(hex: string) {
  const normalized = normalizeHex(hex)
  return APP_ACCENT_COLORS.find((entry) => entry.hex === normalized) ?? APP_ACCENT_COLORS[0]
}

function hexToRgbChannels(hex: string): string {
  const clean = hex.slice(1)
  const r = parseInt(clean.slice(0, 2), 16)
  const g = parseInt(clean.slice(2, 4), 16)
  const b = parseInt(clean.slice(4, 6), 16)
  return `${r} ${g} ${b}`
}

function hexToHueDeltaDeg(hex: string): number {
  const clean = hex.slice(1)
  const r = parseInt(clean.slice(0, 2), 16) / 255
  const g = parseInt(clean.slice(2, 4), 16) / 255
  const b = parseInt(clean.slice(4, 6), 16) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  let hue = 211
  if (d > 0) {
    if (max === r) hue = ((g - b) / d + (g < b ? 6 : 0)) * 60
    else if (max === g) hue = ((b - r) / d + 2) * 60
    else hue = ((r - g) / d + 4) * 60
  }
  return Math.round(hue - 211)
}

export function getActiveAccentColor(): string {
  return currentAccentHex
}

function relativeLuminance(hex: string): number {
  const clean = hex.slice(1)
  const channels = [0, 2, 4].map((offset) => {
    const s = parseInt(clean.slice(offset, offset + 2), 16) / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
}

export function applyAccentColor(hex: string): void {
  const entry = resolveAccentEntry(hex)
  currentAccentHex = entry.hex
  const root = document.documentElement
  const scheme: ColorScheme = root.dataset.colorScheme === 'dark' ? 'dark' : 'light'
  const displayHex = scheme === 'dark' ? entry.darkHex : entry.hex
  const onPrimary = relativeLuminance(displayHex) > 0.30 ? '#09111A' : '#FFFFFF'

  root.style.setProperty('--app-accent-light', entry.hex)
  root.style.setProperty('--app-accent-light-rgb', hexToRgbChannels(entry.hex))
  root.style.setProperty('--app-accent-dark', entry.darkHex)
  root.style.setProperty('--app-accent-dark-rgb', hexToRgbChannels(entry.darkHex))
  root.style.setProperty('--app-accent', displayHex)
  root.style.setProperty('--app-accent-rgb', hexToRgbChannels(displayHex))
  root.style.setProperty('--app-accent-on-primary', onPrimary)
  root.style.setProperty('--app-bg-hue', `${hexToHueDeltaDeg(entry.hex)}deg`)
  root.style.setProperty('--md-sys-color-primary', displayHex)
  root.style.setProperty('--md-sys-color-on-primary', onPrimary)

  const themeMeta = document.querySelector('meta[name="theme-color"]')
  if (themeMeta) themeMeta.setAttribute('content', displayHex)

  const favicon = document.querySelector('link[rel="icon"]') as HTMLLinkElement | null
  if (favicon) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8.5" fill="${displayHex}"/><path d="M8.75 8.5v15M23.25 8.5v15M8.75 16h3.8l1.85-4.1 2.75 8.2 1.8-4.1h4.3" fill="none" stroke="#FFFFFF" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`
    favicon.href = `data:image/svg+xml,${encodeURIComponent(svg)}`
  }
}

export function applyColorScheme(scheme: ColorScheme): void {
  const root = document.documentElement
  root.classList.add('theme-switching')
  root.dataset.colorScheme = scheme
  applyTheme(baseTheme, { target: root, dark: scheme === 'dark' })

  if (scheme === 'light') {
    root.style.setProperty('--md-sys-color-surface-container-low', '#F8F9FB')
    root.style.setProperty('--md-sys-color-surface-container', '#F1F3F6')
    root.style.setProperty('--md-sys-color-surface-container-high', '#E8ECF1')
  } else {
    root.style.setProperty('--md-sys-color-surface', '#121418')
    root.style.setProperty('--md-sys-color-surface-container-low', '#171A1F')
    root.style.setProperty('--md-sys-color-surface-container', '#1D2026')
    root.style.setProperty('--md-sys-color-surface-container-high', '#242830')
  }

  applyAccentColor(currentAccentHex)

  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        root.classList.remove('theme-switching')
      })
    })
  } else {
    root.classList.remove('theme-switching')
  }
}

export function runCircularThemeTransition(
  applyUpdate: () => void,
  _origin?: HTMLElement | { x: number; y: number } | null,
  _haloColor?: string,
): void {
  if (activeTransition) {
    activeTransition.cancel()
    activeTransition = null
  }
  applyUpdate()
}

export function toggleColorSchemeWithCircle(
  next: ColorScheme,
  _origin?: HTMLElement | { x: number; y: number } | null,
): void {
  applyColorScheme(next)
  try {
    localStorage.setItem('aiops.color-scheme', next)
  } catch {
    // Keep active theme even if storage is unavailable.
  }
  window.dispatchEvent(new CustomEvent('srap:theme-changed', { detail: next }))
}

export function applyAccentColorWithCircle(
  hex: string,
  origin?: HTMLElement | { x: number; y: number } | null,
): void {
  const normalized = normalizeHex(hex)
  if (normalized === currentAccentHex) return
  runCircularThemeTransition(
    () => {
      applyAccentColor(normalized)
    },
    origin,
    normalized,
  )
}

export type VisionTheme = 'default' | 'protanopia' | 'tritanopia' | 'high-contrast'

export interface VisionThemeOption {
  readonly id: VisionTheme
  readonly label: string
  readonly shortLabel: string
  readonly description: string
  readonly hint: string
  readonly swatches: readonly [string, string, string]
}

export const VISION_THEMES: readonly VisionThemeOption[] = [
  {
    id: 'default',
    label: 'Estándar',
    shortLabel: 'Estándar',
    description: 'Paleta semántica habitual en verde, ámbar y rojo',
    hint: 'Colores habituales',
    swatches: ['#30D158', '#FF9F0A', '#FF453A'],
  },
  {
    id: 'protanopia',
    label: 'Protanopía',
    shortLabel: 'Protanopía',
    description: 'Paleta segura para daltonismo rojo y verde',
    hint: 'Daltonismo rojo y verde',
    swatches: ['#58A6FF', '#E3B341', '#FF6B4A'],
  },
  {
    id: 'tritanopia',
    label: 'Tritanopía',
    shortLabel: 'Tritanopía',
    description: 'Paleta segura para daltonismo azul y amarillo',
    hint: 'Daltonismo azul y amarillo',
    swatches: ['#2DD4BF', '#FF7AA2', '#FF4D5A'],
  },
  {
    id: 'high-contrast',
    label: 'Alto contraste',
    shortLabel: 'Alto contraste',
    description: 'Bordes nítidos, texto reforzado y colores más marcados',
    hint: 'Mayor nitidez y bordes',
    swatches: ['#26CD4D', '#F0B72F', '#FF5C5C'],
  },
] as const

const VISION_THEME_STORAGE_KEY = 'healops.a11y.visionTheme'
const LEGACY_COLORBLIND_STORAGE_KEY = 'healops.a11y.colorblind'
const DIFFERENTIATE_STORAGE_KEY = 'healops.a11y.differentiateWithoutColor'

function isVisionTheme(value: string | null): value is VisionTheme {
  return (
    value === 'default' ||
    value === 'protanopia' ||
    value === 'tritanopia' ||
    value === 'high-contrast'
  )
}

export function getVisionTheme(): VisionTheme {
  try {
    const stored = localStorage.getItem(VISION_THEME_STORAGE_KEY)
    if (isVisionTheme(stored)) return stored
    if (localStorage.getItem(LEGACY_COLORBLIND_STORAGE_KEY) === '1') {
      return 'protanopia'
    }
    return 'default'
  } catch {
    return 'default'
  }
}

export function setVisionTheme(theme: VisionTheme): void {
  const root = document.documentElement
  root.dataset.visionTheme = theme
  delete root.dataset.colorblind
  try {
    localStorage.setItem(VISION_THEME_STORAGE_KEY, theme)
    localStorage.removeItem(LEGACY_COLORBLIND_STORAGE_KEY)
  } catch {
    // Ignore storage errors.
  }
  window.dispatchEvent(new CustomEvent('healops:a11y-changed'))
}

export function getDifferentiateWithoutColor(): boolean {
  try {
    return localStorage.getItem(DIFFERENTIATE_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export function setDifferentiateWithoutColor(enabled: boolean): void {
  const root = document.documentElement
  if (enabled) root.dataset.differentiateWithoutColor = 'true'
  else delete root.dataset.differentiateWithoutColor
  try {
    localStorage.setItem(DIFFERENTIATE_STORAGE_KEY, enabled ? '1' : '0')
  } catch {
    // Ignore storage errors.
  }
  window.dispatchEvent(new CustomEvent('healops:a11y-changed'))
}

export function initializeTheme(): void {
  let preference: string | null = null
  try {
    preference = localStorage.getItem('aiops.color-scheme')
  } catch {
    // The default theme still works when browser storage is unavailable.
  }
  applyColorScheme(preference === 'dark' ? 'dark' : 'light')
  setVisionTheme(getVisionTheme())
  setDifferentiateWithoutColor(getDifferentiateWithoutColor())
}
