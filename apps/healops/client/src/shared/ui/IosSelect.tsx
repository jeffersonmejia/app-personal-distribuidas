import { useEffect, useRef, useState, type ReactNode } from 'react'
import { SfIcon, type SfIconName } from './SfIcon'

export interface IosSelectOption<T extends string = string> {
  value: T
  label: string
  hint?: string
  leading?: ReactNode
}

export function IosSelect<T extends string = string>({
  value,
  options,
  onChange,
  ariaLabel,
  disabled = false,
  icon,
  id,
  fullWidth = false,
}: {
  value: T
  options: Array<IosSelectOption<T>>
  onChange: (next: T) => void
  ariaLabel: string
  disabled?: boolean
  icon?: SfIconName
  id?: string
  fullWidth?: boolean
}) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    const onPointerDown = (event: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [open])

  const selected = options.find((opt) => opt.value === value) ?? options[0]

  return (
    <div className={`ios-select-wrap${fullWidth ? ' is-full' : ''}${open ? ' is-open' : ''}`} ref={wrapRef}>
      <button
        id={id}
        type="button"
        className={`ios-app-trigger ios-select-trigger${fullWidth ? ' is-full' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => { if (!disabled) setOpen((current) => !current) }}
      >
        {selected?.leading ? (
          <span className="ios-select-leading" aria-hidden="true">{selected.leading}</span>
        ) : (
          icon && <SfIcon name={icon} size={14} className="navbar-app-icon" />
        )}
        <span className="ios-select-label">{selected?.label ?? value}</span>
        <SfIcon name="chevronUpDown" size={13} className="ios-app-chevron" />
      </button>

      {open && !disabled && (
        <div className="ios-app-menu ios-select-menu" role="listbox" aria-label={ariaLabel}>
          <div className="ios-app-menu-list">
            {options.map((opt) => {
              const isSelected = opt.value === value
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`ios-app-menu-item${isSelected ? ' is-selected' : ''}`}
                  onClick={() => {
                    onChange(opt.value)
                    setOpen(false)
                  }}
                >
                  <span className="ios-app-menu-check" aria-hidden="true">
                    {isSelected && <SfIcon name="checkmark" size={14} />}
                  </span>
                  {opt.leading && (
                    <span className="ios-select-leading" aria-hidden="true">{opt.leading}</span>
                  )}
                  <span className="ios-app-menu-copy">
                    <strong>{opt.label}</strong>
                    {opt.hint && <small>{opt.hint}</small>}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
