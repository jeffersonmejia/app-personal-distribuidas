import { useId, useState, type ReactNode, type SyntheticEvent } from 'react'
import './chart-surface.css'

export function ChartSurface({ children, className = '' }: { children: ReactNode; className?: string }) {
  const id = useId()
  const [tooltip, setTooltip] = useState<{ title: string; details: string; left: number; top: number; width: number } | null>(null)
  const show = (event: SyntheticEvent<HTMLDivElement>) => {
    const target = event.target instanceof Element ? event.target.closest('[data-chart-title]') : null
    if (!target) { setTooltip(null); return }
    const bounds = event.currentTarget.getBoundingClientRect()
    const anchor = target.getBoundingClientRect()
    const width = Math.min(250, bounds.width - 16)
    setTooltip({
      title: target.getAttribute('data-chart-title') ?? '', details: target.getAttribute('data-chart-details') ?? '', width,
      left: Math.max(8, Math.min(anchor.x + anchor.width / 2 - bounds.x - width / 2, bounds.width - width - 8)),
      top: Math.max(8, Math.min(anchor.bottom - bounds.top + 8, bounds.height - 120)),
    })
  }
  return <div className={`chart-surface ${className}`} onPointerOver={show} onPointerLeave={() => setTooltip(null)} onFocusCapture={show} onBlurCapture={() => setTooltip(null)} onClick={show} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setTooltip(null) } }}>
    {children}
    {tooltip && <div id={id} className="chart-tooltip" role="tooltip" aria-live="polite" style={{ left: tooltip.left, top: tooltip.top, width: tooltip.width }}><strong>{tooltip.title}</strong>{tooltip.details.split('\n').filter(Boolean).map((line, index) => <span key={index}>{line}</span>)}</div>}
  </div>
}
