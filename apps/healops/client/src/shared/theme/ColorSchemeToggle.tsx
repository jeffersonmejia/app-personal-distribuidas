import { useRef, useState, type MouseEvent } from 'react'
import { flushSync } from 'react-dom'
import { SystemIcon } from '../ui/SystemIcon'
import { applyColorScheme, type ColorScheme } from './initializeTheme'

export function ColorSchemeToggle() {
  const [scheme, setScheme] = useState<ColorScheme>(
    document.documentElement.dataset.colorScheme === 'dark' ? 'dark' : 'light',
  )
  const changing = useRef(false)
  const toggle = async (event: MouseEvent<HTMLButtonElement>) => {
    if (changing.current) return
    const next = scheme === 'light' ? 'dark' : 'light'
    const update = () => {
      applyColorScheme(next)
      setScheme(next)
      try { localStorage.setItem('aiops.color-scheme', next) } catch { /* Use the theme without persistence. */ }
    }
    if (!document.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { update(); return }
    const bounds = event.currentTarget.getBoundingClientRect()
    const x = bounds.left + bounds.width / 2
    const y = bounds.top + bounds.height / 2
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
    changing.current = true
    const transition = document.startViewTransition(() => flushSync(update))
    try {
      await transition.ready
      await document.documentElement.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] }, { duration: 360, easing: 'ease-out', pseudoElement: '::view-transition-new(root)' }).finished
    } catch { /* A skipped transition still applies the chosen theme. */ }
    finally { changing.current = false }
  }
  return <button className="theme-switch" type="button" role="switch" aria-label="Tema oscuro" aria-checked={scheme === 'dark'} onClick={event => void toggle(event)}>
    <span className="theme-switch-track" aria-hidden="true"><span className="theme-switch-thumb"><SystemIcon name={scheme === 'dark' ? 'moon' : 'sun'} size={17} /></span></span>
  </button>
}
