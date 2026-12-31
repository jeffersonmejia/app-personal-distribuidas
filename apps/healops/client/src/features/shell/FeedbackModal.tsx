import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { createAppFeedback, loadCsrfToken } from '../../shared/api/client'
import {
  FEEDBACK_SECTIONS,
  FEEDBACK_SUBTOPICS,
  formatFeedbackCategory,
  type AppFeedbackItem,
  type AppFeedbackType,
  type FeedbackSection,
} from '../../shared/api/contracts'
import { readStoredLocation } from '../../shared/security/useDeviceLocation'
import { IosSelect } from '../../shared/ui/IosSelect'
import { attachLiquidSliders } from '../../shared/ui/liquidSlider'
import { useAuth } from '../auth/AuthContext'

export const FEEDBACK_UPDATED_EVENT = 'healops:feedback-updated'

function inferSectionFromRoute(): FeedbackSection {
  const path = window.location.pathname
  if (path.startsWith('/services')) return 'Topología'
  if (path.startsWith('/incidents')) return 'Incidentes'
  if (path.startsWith('/profile')) return 'Mi cuenta'
  if (path.startsWith('/settings')) return 'Ajustes y reglas'
  return 'Inicio'
}

interface FeedbackModalProps {
  open: boolean
  screenshotDataUrl: string | null
  accentColor: string
  onRemoveScreenshot: () => void
  onClose: () => void
  onSubmitted: (submission: AppFeedbackItem) => void
}

export function FeedbackModal({
  open,
  screenshotDataUrl,
  accentColor,
  onRemoveScreenshot,
  onClose,
  onSubmitted,
}: FeedbackModalProps) {
  const { session, csrfToken } = useAuth()
  const [feedbackType, setFeedbackType] = useState<AppFeedbackType>('Fallo de la app')
  const [section, setSection] = useState<FeedbackSection>(() => inferSectionFromRoute())
  const [subtopic, setSubtopic] = useState<string>(
    () => FEEDBACK_SUBTOPICS['Fallo de la app'][inferSectionFromRoute()][0],
  )
  const [message, setMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [errorText, setErrorText] = useState<string | null>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const currentSubtopics = FEEDBACK_SUBTOPICS[feedbackType][section]

  useEffect(() => {
    if (!open) return
    const detected = inferSectionFromRoute()
    setFeedbackType('Fallo de la app')
    setSection(detected)
    setSubtopic(FEEDBACK_SUBTOPICS['Fallo de la app'][detected][0])
    setMessage('')
    setErrorText(null)
    setSubmitting(false)
    const focusTimer = window.setTimeout(() => {
      textareaRef.current?.focus()
    }, 60)
    return () => window.clearTimeout(focusTimer)
  }, [open])

  useEffect(() => {
    if (!open || !dialogRef.current) return
    return attachLiquidSliders(dialogRef.current)
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, submitting, onClose])

  if (!open) return null

  const handleTypeChange = (nextType: AppFeedbackType) => {
    setFeedbackType(nextType)
    setSubtopic(FEEDBACK_SUBTOPICS[nextType][section][0])
  }

  const handleSectionChange = (nextSection: FeedbackSection) => {
    setSection(nextSection)
    setSubtopic(FEEDBACK_SUBTOPICS[feedbackType][nextSection][0])
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = message.trim()
    if (!trimmed || !session || submitting) return

    setSubmitting(true)
    setErrorText(null)

    const theme: 'light' | 'dark' =
      document.documentElement.dataset.colorScheme === 'dark' ? 'dark' : 'light'

    // Silently reuse the last cached device location without triggering browser permissions.
    const cachedLocation = readStoredLocation()

    try {
      const csrf = csrfToken ?? (await loadCsrfToken())
      const saved = await createAppFeedback(session.accessToken, csrf, {
        type: feedbackType,
        category: formatFeedbackCategory(section, subtopic),
        message: trimmed,
        screenshot: screenshotDataUrl,
        locationLabel: cachedLocation?.label ?? null,
        latitude: cachedLocation?.latitude ?? null,
        longitude: cachedLocation?.longitude ?? null,
        route: `${window.location.pathname}${window.location.search}`,
        theme,
        accentColor,
        viewport: `${window.innerWidth}x${window.innerHeight}`,
      })
      window.dispatchEvent(new CustomEvent(FEEDBACK_UPDATED_EVENT, { detail: saved }))
      onSubmitted(saved)
    } catch {
      setErrorText('No se pudo enviar tu comentario. Inténtalo de nuevo.')
    } finally {
      setSubmitting(false)
    }
  }

  return createPortal(
    <div
      className="feedback-modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose()
      }}
    >
      <div
        ref={dialogRef}
        className="feedback-modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="feedback-modal-title"
      >
        <div className="feedback-modal-header">
          <h2 id="feedback-modal-title" className="feedback-modal-title">
            Feedback de HealOps
          </h2>
          <button
            type="button"
            className="feedback-modal-close"
            aria-label="Cerrar"
            disabled={submitting}
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <form className="feedback-modal-form" onSubmit={(event) => void handleSubmit(event)}>
          {screenshotDataUrl && (
            <div className="feedback-shot-wrap">
              <img
                src={screenshotDataUrl}
                alt="Captura adjunta de la pantalla actual"
                className="feedback-shot-thumb"
              />
              <button
                type="button"
                className="feedback-shot-remove"
                aria-label="Quitar captura"
                disabled={submitting}
                onClick={onRemoveScreenshot}
              >
                Quitar
              </button>
            </div>
          )}

          <div
            className="ios-segmented-control feedback-segmented"
            role="tablist"
            aria-label="Tipo de comentario"
          >
            <button
              type="button"
              role="tab"
              aria-selected={feedbackType === 'Fallo de la app'}
              className={`ios-segment${feedbackType === 'Fallo de la app' ? ' is-active' : ''}`}
              disabled={submitting}
              onClick={() => handleTypeChange('Fallo de la app')}
            >
              Fallo de la app
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={feedbackType === 'Sugerencia'}
              className={`ios-segment${feedbackType === 'Sugerencia' ? ' is-active' : ''}`}
              disabled={submitting}
              onClick={() => handleTypeChange('Sugerencia')}
            >
              Sugerencia
            </button>
          </div>

          <div className="feedback-nested-selects">
            <div className="feedback-category-field">
              <label htmlFor="feedback-section-select">¿Dónde?</label>
              <IosSelect
                id="feedback-section-select"
                ariaLabel="Sección de la aplicación"
                fullWidth
                disabled={submitting}
                value={section}
                options={FEEDBACK_SECTIONS.map((item) => ({ value: item, label: item }))}
                onChange={handleSectionChange}
              />
            </div>

            <div className="feedback-category-field">
              <label htmlFor="feedback-subtopic-select">
                {feedbackType === 'Fallo de la app' ? '¿Qué ocurrió?' : '¿Qué mejorarías?'}
              </label>
              <IosSelect
                id="feedback-subtopic-select"
                ariaLabel={feedbackType === 'Fallo de la app' ? 'Detalle del fallo' : 'Tema de la sugerencia'}
                fullWidth
                disabled={submitting}
                value={subtopic}
                options={currentSubtopics.map((item) => ({ value: item, label: item }))}
                onChange={(next) => setSubtopic(next)}
              />
            </div>
          </div>

          <textarea
            ref={textareaRef}
            className="feedback-textarea"
            rows={4}
            required
            disabled={submitting}
            placeholder={
              feedbackType === 'Fallo de la app'
                ? 'Cuéntanos brevemente qué estabas haciendo…'
                : 'Cuéntanos tu idea en pocas palabras…'
            }
            aria-label="Comentarios"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
          />

          {errorText && (
            <p className="field-error" role="alert">
              {errorText}
            </p>
          )}

          <div className="feedback-modal-footer">
            <button
              type="submit"
              className="button button-primary feedback-submit-btn"
              disabled={submitting || !message.trim()}
            >
              {submitting ? 'Enviando…' : 'Enviar comentarios'}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  )
}
