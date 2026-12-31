import { useEffect, useRef, useState, type ReactNode } from 'react'
import { SfIcon } from './SfIcon'

export interface FilterPopoverProps {
  activeCount: number
  onReset: () => void
  title?: string
  ariaLabel?: string
  align?: 'left' | 'right'
  disabled?: boolean
  children: ReactNode
}

export function FilterPopover({
  activeCount,
  onReset,
  title = 'Filtros',
  ariaLabel = 'Filtros',
  align = 'left',
  disabled = false,
  children,
}: FilterPopoverProps) {
  const [open, setOpen] = useState(false)
  const anchorRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent) => {
      if (anchorRef.current && !anchorRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div className="filter-popover-anchor" ref={anchorRef}>
      <button
        type="button"
        className={`filter-popover-trigger${open || activeCount > 0 ? ' is-active' : ''}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        <SfIcon name="sliders" size={14} />
        <span>{title}</span>
        {activeCount > 0 && (
          <span
            className="filter-popover-badge"
            aria-label={`${activeCount} ${activeCount === 1 ? 'filtro activo' : 'filtros activos'}`}
          >
            {activeCount}
          </span>
        )}
      </button>

      {open && (
        <div
          className={`filter-popover-card${align === 'right' ? ' align-right' : ''}`}
          role="dialog"
          aria-label={ariaLabel}
        >
          <div className="filter-popover-head">
            <strong>{title}</strong>
            {activeCount > 0 && (
              <button
                type="button"
                className="filter-popover-reset"
                onClick={onReset}
              >
                Restablecer
              </button>
            )}
          </div>
          <div className="filter-popover-grid">{children}</div>
        </div>
      )}
    </div>
  )
}
