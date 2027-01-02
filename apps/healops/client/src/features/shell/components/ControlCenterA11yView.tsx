import {
  VISION_THEMES,
  setDifferentiateWithoutColor,
  setVisionTheme,
  type VisionTheme,
} from '../../../shared/theme/initializeTheme'
import { SfIcon } from '../../../shared/ui/SfIcon'
import type { IslandAlert } from './shellTypes'

interface ControlCenterA11yViewProps {
  controlCenterOpen: boolean
  visionTheme: VisionTheme
  differentiateWithoutColor: boolean
  onBack: () => void
  onShowAlert: (alert: IslandAlert, durationMs?: number) => void
}

export function ControlCenterA11yView({
  controlCenterOpen,
  visionTheme,
  differentiateWithoutColor,
  onBack,
  onShowAlert,
}: ControlCenterA11yViewProps) {
  return (
    <div className="icc-subview" key="a11y-view">
      <button
        type="button"
        className="icc-subview-back"
        tabIndex={controlCenterOpen ? 0 : -1}
        onClick={onBack}
      >
        <SfIcon name="chevronLeft" size={13} />
        <span>Accesibilidad</span>
      </button>

      <div className="icc-a11y-subpanel" role="group" aria-label="Accesibilidad visual">
        <span className="icc-a11y-title">Visión</span>

        <div className="icc-vision-section">
          <span className="icc-vision-label" id="icc-vision-theme-label">
            Tema de visión
          </span>
          <div
            className="icc-vision-grid"
            role="radiogroup"
            aria-labelledby="icc-vision-theme-label"
          >
            {VISION_THEMES.map((theme) => {
              const isSelected = visionTheme === theme.id
              return (
                <button
                  key={theme.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  tabIndex={controlCenterOpen ? 0 : -1}
                  title={theme.description}
                  className={`icc-vision-option${isSelected ? ' is-active' : ''}`}
                  onClick={() => {
                    if (visionTheme === theme.id) return
                    setVisionTheme(theme.id)
                    onShowAlert({
                      id: `vision-${Date.now()}`,
                      tone: 'accent',
                      icon: 'eye',
                      title: `Tema: ${theme.shortLabel}`,
                      detail: '',
                    }, 1500)
                  }}
                >
                  <span className="icc-vision-head">
                    <span className="icc-vision-swatches" aria-hidden="true">
                      {theme.swatches.map((hex) => (
                        <i
                          key={hex}
                          className="icc-vision-dot"
                          style={{ background: hex }}
                        />
                      ))}
                    </span>
                    <span className="icc-vision-name">{theme.label}</span>
                  </span>
                  <span className="icc-vision-hint">{theme.hint}</span>
                </button>
              )
            })}
          </div>
        </div>

        <div className="icc-a11y-divider" aria-hidden="true" />

        <div
          className="icc-a11y-row"
          title="Muestra formas distintas según el estado: ● Saludable, ▲ Degradado, ■ Caído y ○ Sin señal"
        >
          <label htmlFor="icc-a11y-shapes">Diferenciar sin color</label>
          <button
            id="icc-a11y-shapes"
            type="button"
            role="switch"
            aria-checked={differentiateWithoutColor}
            tabIndex={controlCenterOpen ? 0 : -1}
            title="Muestra formas distintas según el estado: ● Saludable, ▲ Degradado, ■ Caído y ○ Sin señal"
            className={`ios-toggle-switch${differentiateWithoutColor ? ' is-on' : ''}`}
            onClick={() => {
              const next = !differentiateWithoutColor
              setDifferentiateWithoutColor(next)
              onShowAlert({
                id: `shapes-${Date.now()}`,
                tone: 'accent',
                icon: 'eye',
                title: next ? 'Formas' : 'Sin formas',
                detail: '',
              }, 1500)
            }}
          >
            <span className="ios-toggle-knob" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  )
}
