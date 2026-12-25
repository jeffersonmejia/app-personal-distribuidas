import { applyTheme, argbFromHex, themeFromSourceColor } from '@material/material-color-utilities'

export type ColorScheme = 'light' | 'dark'

export const DEFAULT_ACCENT_COLOR = '#007AFF'

export const APP_ACCENT_COLORS = [
  { hex: '#007AFF', label: 'Azul iOS' },
  { hex: '#5856D6', label: 'Índigo' },
  { hex: '#AF52DE', label: 'Púrpura' },
  { hex: '#FF2D55', label: 'Rosa' },
  { hex: '#FF3B30', label: 'Rojo' },
  { hex: '#FF9500', label: 'Naranja' },
  { hex: '#28CD41', label: 'Verde' },
  { hex: '#00C7BE', label: 'Menta' },
  { hex: '#30B0C7', label: 'Turquesa' },
  { hex: '#32ADE6', label: 'Cian' },
  { hex: '#EAB308', label: 'Dorado' },
  { hex: '#636366', label: 'Grafito' },
] as const

// Precomputed once at module load so theme/color switches never block the main thread.
const baseTheme = themeFromSourceColor(argbFromHex(DEFAULT_ACCENT_COLOR))

let currentAccentHex = DEFAULT_ACCENT_COLOR
let activeTransition: Animation | null = null

function normalizeHex(hex: string): string {
  const trimmed = hex.trim().toUpperCase()
  return /^#[0-9A-F]{6}$/.test(trimmed) ? trimmed : DEFAULT_ACCENT_COLOR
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

export function applyAccentColor(hex: string): void {
  const normalized = normalizeHex(hex)
  currentAccentHex = normalized
  const root = document.documentElement
  const scheme: ColorScheme = root.dataset.colorScheme === 'dark' ? 'dark' : 'light'
  const displayHex = scheme === 'dark' && normalized === '#007AFF' ? '#0A84FF' : normalized

  root.style.setProperty('--app-accent', displayHex)
  root.style.setProperty('--app-accent-rgb', hexToRgbChannels(displayHex))
  root.style.setProperty('--app-bg-hue', `${hexToHueDeltaDeg(normalized)}deg`)
  root.style.setProperty('--md-sys-color-primary', displayHex)
  root.style.setProperty('--md-sys-color-on-primary', '#FFFFFF')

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
}

function spawnTouchMagicHalo(x: number, y: number, colorHex: string): void {
  const halo = document.createElement('span')
  halo.className = 'ios-touch-halo'
  halo.style.left = `${x}px`
  halo.style.top = `${y}px`
  halo.style.setProperty('--halo-color', colorHex)
  document.body.appendChild(halo)
  window.setTimeout(() => halo.remove(), 760)
}

export function runCircularThemeTransition(
  applyUpdate: () => void,
  origin?: HTMLElement | { x: number; y: number } | null,
  haloColor?: string,
): void {
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const doc = document as Document & {
    startViewTransition?: (cb: () => void) => { ready: Promise<void>; finished: Promise<void> }
  }

  let x = window.innerWidth / 2
  let y = window.innerHeight / 2
  if (origin instanceof HTMLElement) {
    const rect = origin.getBoundingClientRect()
    x = rect.left + rect.width / 2
    y = rect.top + rect.height / 2
  } else if (origin) {
    x = origin.x
    y = origin.y
  }

  if (!doc.startViewTransition || reducedMotion) {
    applyUpdate()
    return
  }

  const endRadius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y),
  )

  if (activeTransition) {
    activeTransition.cancel()
    activeTransition = null
  }

  spawnTouchMagicHalo(x, y, haloColor ?? currentAccentHex)

  const transition = doc.startViewTransition(() => {
    applyUpdate()
  })

  void transition.ready.then(() => {
    activeTransition = document.documentElement.animate(
      {
        clipPath: [
          `circle(0px at ${x}px ${y}px)`,
          `circle(${endRadius}px at ${x}px ${y}px)`,
        ],
      },
      {
        duration: 720,
        easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
        pseudoElement: '::view-transition-new(root)',
      },
    )
    activeTransition.onfinish = () => { activeTransition = null }
    activeTransition.oncancel = () => { activeTransition = null }
  })
}

export function toggleColorSchemeWithCircle(
  next: ColorScheme,
  origin?: HTMLElement | { x: number; y: number } | null,
): void {
  runCircularThemeTransition(
    () => {
      applyColorScheme(next)
      try {
        localStorage.setItem('aiops.color-scheme', next)
      } catch {
        // Keep active theme even if storage is unavailable.
      }
    },
    origin,
    next === 'dark' ? currentAccentHex : '#FF9500',
  )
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

export function initializeTheme(): void {
  let preference: string | null = null
  try {
    preference = localStorage.getItem('aiops.color-scheme')
  } catch {
    // The default theme still works when browser storage is unavailable.
  }
  applyColorScheme(preference === 'dark' ? 'dark' : 'light')
}
