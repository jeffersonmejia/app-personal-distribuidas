import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate, useSearchParams } from 'react-router'
import { RulesPage } from '../rules/RulesPage'
import {
  APP_ACCENT_COLORS,
  DEFAULT_ACCENT_COLOR,
  resolveAccentEntry,
} from '../../shared/theme/initializeTheme'
import { IosSelect } from '../../shared/ui/IosSelect'
import { SfIcon } from '../../shared/ui/SfIcon'
import { SettingsSkeleton } from '../../shared/ui/Skeleton'
import {
  createApplication,
  deleteApplication,
  deleteApplicationSecret,
  getApplication,
  listApplications,
  loadCsrfToken,
  updateApplication,
  upsertApplicationSecret,
} from '../../shared/api/client'
import type {
  ApplicationEnvironment,
  RuleThresholds,
  SupervisedApplicationDetail,
  SupervisedServiceInput,
  SupervisedServiceKind,
  UpsertSupervisedApplicationRequest,
} from '../../shared/api/contracts'
import { useResource } from '../../shared/api/useResource'
import { EmptyState, getApiErrorMessage, ResourceMessage } from '../../shared/ui/ResourceMessage'
import { isAdminOrDev, isDeveloper, useAuth } from '../auth/AuthContext'
import { ApiIntegrationGuide } from './ApiIntegrationGuide'

type EditorSection = 'general' | 'thresholds' | 'services' | 'secrets'

interface ServiceRowDraft {
  serviceKey: string
  displayName: string
  kind: SupervisedServiceKind
  baseUrl: string
  healthPath: string
  metricsPath: string
  dependsOnText: string
}

interface ApplicationFormDraft {
  slug: string
  name: string
  description: string
  environment: ApplicationEnvironment
  enabled: boolean
  accentColor: string
  prometheusBaseUrl: string
  scrapeIntervalSeconds: string
  thresholds: {
    http5xxRateThreshold: string
    latencyP95MsThreshold: string
    cpuUsageThreshold: string
    memoryUsageThreshold: string
    staleAfterSeconds: string
  }
  services: ServiceRowDraft[]
}

interface SecretFormDraft {
  secretKey: string
  value: string
  description: string
}

const SERVICES_PER_PAGE = 5
const SECRETS_PER_PAGE = 5

function emptyServiceRow(): ServiceRowDraft {
  return {
    serviceKey: '',
    displayName: '',
    kind: 'SERVICE',
    baseUrl: 'http://127.0.0.1:8081',
    healthPath: '/actuator/health/readiness',
    metricsPath: '/actuator/prometheus',
    dependsOnText: '',
  }
}

function emptyApplicationDraft(): ApplicationFormDraft {
  return {
    slug: '',
    name: '',
    description: '',
    environment: 'LOCAL',
    enabled: true,
    accentColor: DEFAULT_ACCENT_COLOR,
    prometheusBaseUrl: 'http://127.0.0.1:9090',
    scrapeIntervalSeconds: '3',
    thresholds: {
      http5xxRateThreshold: '0.01',
      latencyP95MsThreshold: '500',
      cpuUsageThreshold: '0.85',
      memoryUsageThreshold: '0.85',
      staleAfterSeconds: '15',
    },
    services: [],
  }
}

function detailToDraft(detail: SupervisedApplicationDetail): ApplicationFormDraft {
  return {
    slug: detail.slug,
    name: detail.name,
    description: detail.description ?? '',
    environment: detail.environment,
    enabled: detail.enabled,
    accentColor: detail.accentColor || DEFAULT_ACCENT_COLOR,
    prometheusBaseUrl: detail.prometheusBaseUrl,
    scrapeIntervalSeconds: String(detail.scrapeIntervalSeconds),
    thresholds: {
      http5xxRateThreshold: String(detail.thresholds.http5xxRateThreshold),
      latencyP95MsThreshold: String(detail.thresholds.latencyP95MsThreshold),
      cpuUsageThreshold: String(detail.thresholds.cpuUsageThreshold),
      memoryUsageThreshold: String(detail.thresholds.memoryUsageThreshold),
      staleAfterSeconds: String(detail.thresholds.staleAfterSeconds),
    },
    services: detail.services.map((service) => ({
      serviceKey: service.serviceKey,
      displayName: service.displayName,
      kind: service.kind,
      baseUrl: service.baseUrl,
      healthPath: service.healthPath,
      metricsPath: service.metricsPath,
      dependsOnText: service.dependsOn.join(', '),
    })),
  }
}

function draftToRequest(draft: ApplicationFormDraft): UpsertSupervisedApplicationRequest {
  const thresholds: RuleThresholds = {
    http5xxRateThreshold: Number(draft.thresholds.http5xxRateThreshold),
    latencyP95MsThreshold: Number(draft.thresholds.latencyP95MsThreshold),
    cpuUsageThreshold: Number(draft.thresholds.cpuUsageThreshold),
    memoryUsageThreshold: Number(draft.thresholds.memoryUsageThreshold),
    staleAfterSeconds: Number(draft.thresholds.staleAfterSeconds),
  }
  const services: SupervisedServiceInput[] = draft.services.map((row) => ({
    serviceKey: row.serviceKey.trim(),
    displayName: row.displayName.trim(),
    kind: row.kind,
    baseUrl: row.baseUrl.trim(),
    healthPath: row.healthPath.trim(),
    metricsPath: row.metricsPath.trim(),
    dependsOn: row.dependsOnText
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  }))

  return {
    slug: draft.slug.trim(),
    name: draft.name.trim(),
    description: draft.description.trim() || null,
    environment: draft.environment,
    enabled: draft.enabled,
    accentColor: draft.accentColor || DEFAULT_ACCENT_COLOR,
    prometheusBaseUrl: draft.prometheusBaseUrl.trim(),
    scrapeIntervalSeconds: Number(draft.scrapeIntervalSeconds),
    thresholds,
    services,
  }
}

function formatRatioPercent(raw: string): string {
  const value = Number(raw)
  if (!Number.isFinite(value)) return 'valor inválido'
  return `${(value * 100).toFixed(value < 0.1 ? 1 : 0)}%`
}

const SPANISH_SHORT_MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'] as const

function formatSpanishTime(date: Date): string {
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  return `${hours}:${minutes}`
}

function formatSpanishRelativeDate(iso: string): { label: string; full: string } {
  const date = new Date(iso)
  const ts = date.getTime()
  if (!Number.isFinite(ts)) return { label: '—', full: iso }

  const full = new Intl.DateTimeFormat('es', {
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(date)

  const now = new Date()
  const diffMs = now.getTime() - ts
  const diffSec = Math.floor(diffMs / 1000)

  if (diffSec >= 0 && diffSec < 60) {
    return { label: 'Ahora', full }
  }
  if (diffSec >= 60 && diffSec < 3600) {
    const mins = Math.floor(diffSec / 60)
    return { label: `Hace ${mins} min`, full }
  }

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const startOfTarget = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const dayDiff = Math.round((startOfToday - startOfTarget) / 86_400_000)
  const hhmm = formatSpanishTime(date)

  if (dayDiff === 0) {
    return { label: `Hoy, ${hhmm}`, full }
  }
  if (dayDiff === 1) {
    return { label: `Ayer, ${hhmm}`, full }
  }

  const day = date.getDate()
  const month = SPANISH_SHORT_MONTHS[date.getMonth()] ?? ''
  if (date.getFullYear() === now.getFullYear()) {
    return { label: `${day} ${month}, ${hhmm}`, full }
  }
  return { label: `${day} ${month} ${date.getFullYear()}, ${hhmm}`, full }
}

interface ApplicationEditorProps {
  initialDraft: ApplicationFormDraft
  creatingApp: boolean
  activeSection: Exclude<EditorSection, 'secrets'>
  isAdmin: boolean
  savingApp: boolean
  appFeedback: { kind: 'success' | 'error'; text: string } | null
  onSectionChange: (section: Exclude<EditorSection, 'secrets'>) => void
  onSave: (draft: ApplicationFormDraft) => Promise<void>
  onCancel: () => void
  onDelete: () => Promise<void>
}

function slugifyName(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function ApplicationEditorForm({
  initialDraft,
  creatingApp,
  activeSection,
  isAdmin,
  savingApp,
  appFeedback,
  onSectionChange,
  onSave,
  onCancel,
  onDelete,
}: ApplicationEditorProps) {
  const [appDraft, setAppDraft] = useState<ApplicationFormDraft>(initialDraft)
  const [slugTouched, setSlugTouched] = useState(!creatingApp || Boolean(initialDraft.slug.trim()))
  const [dirty, setDirty] = useState(false)
  const [validationNote, setValidationNote] = useState<string | null>(null)
  const [confirmingDeleteApp, setConfirmingDeleteApp] = useState(false)

  const [servicesPage, setServicesPage] = useState(1)
  const [editingServiceIndex, setEditingServiceIndex] = useState<number | null>(null)
  const [serviceForm, setServiceForm] = useState<ServiceRowDraft>(emptyServiceRow)
  const [serviceFormOpen, setServiceFormOpen] = useState(() => initialDraft.services.length === 0)
  const [serviceFormError, setServiceFormError] = useState<string | null>(null)
  const [customIntervalMode, setCustomIntervalMode] = useState(
    () => !['3', '60', '300', '900'].includes(initialDraft.scrapeIntervalSeconds),
  )

  const updateDraft = (updater: (current: ApplicationFormDraft) => ApplicationFormDraft) => {
    setAppDraft(updater)
    setDirty(true)
    setValidationNote(null)
  }

  const totalServicePages = Math.max(1, Math.ceil(appDraft.services.length / SERVICES_PER_PAGE))
  const safeServicesPage = Math.min(servicesPage, totalServicePages)
  const serviceStart = (safeServicesPage - 1) * SERVICES_PER_PAGE
  const pagedServices = appDraft.services
    .map((service, index) => ({ service, index }))
    .slice(serviceStart, serviceStart + SERVICES_PER_PAGE)

  const openNewServiceForm = () => {
    setEditingServiceIndex(null)
    setServiceForm(emptyServiceRow())
    setServiceFormError(null)
    setServiceFormOpen(true)
  }

  const openEditServiceForm = (index: number) => {
    const target = appDraft.services[index]
    if (!target) return
    setEditingServiceIndex(index)
    setServiceForm({ ...target })
    setServiceFormError(null)
    setServiceFormOpen(true)
  }

  const commitServiceForm = () => {
    const key = serviceForm.serviceKey.trim()
    const displayName = serviceForm.displayName.trim()
    const baseUrl = serviceForm.baseUrl.trim()
    const healthPath = serviceForm.healthPath.trim()
    const metricsPath = serviceForm.metricsPath.trim()

    if (!key || !displayName || !baseUrl || !healthPath || !metricsPath) {
      setServiceFormError('Completa clave, nombre visible, URL base, ruta de salud y ruta de métricas.')
      return
    }

    const duplicate = appDraft.services.some(
      (item, idx) => idx !== editingServiceIndex && item.serviceKey.trim().toLowerCase() === key.toLowerCase(),
    )
    if (duplicate) {
      setServiceFormError(`Ya existe un servicio con la clave "${key}".`)
      return
    }

    const normalized: ServiceRowDraft = {
      ...serviceForm,
      serviceKey: key,
      displayName,
      baseUrl,
      healthPath,
      metricsPath,
    }

    if (editingServiceIndex === null) {
      const nextCount = appDraft.services.length + 1
      updateDraft((current) => ({
        ...current,
        services: [...current.services, normalized],
      }))
      setServicesPage(Math.ceil(nextCount / SERVICES_PER_PAGE))
    } else {
      updateDraft((current) => ({
        ...current,
        services: current.services.map((item, idx) => (idx === editingServiceIndex ? normalized : item)),
      }))
    }

    setServiceForm(emptyServiceRow())
    setEditingServiceIndex(null)
    setServiceFormError(null)
    setServiceFormOpen(false)
  }

  const removeServiceRow = (index: number) => {
    updateDraft((current) => ({
      ...current,
      services: current.services.filter((_, idx) => idx !== index),
    }))
    if (editingServiceIndex === index) {
      setEditingServiceIndex(null)
      setServiceForm(emptyServiceRow())
      setServiceFormOpen(false)
    }
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!appDraft.slug.trim() || !appDraft.name.trim()) {
      setValidationNote('Completa el Slug y el Nombre en la sección "1. Datos generales".')
      onSectionChange('general')
      return
    }
    if (appDraft.services.length === 0) {
      setValidationNote('Agrega al menos un servicio en la sección "3. Servicios" antes de guardar la aplicación.')
      onSectionChange('services')
      setServiceFormOpen(true)
      return
    }
    setValidationNote(null)
    void onSave(appDraft)
  }

  return (
    <form className="evaluator-form settings-sheet-form" onSubmit={handleSubmit} noValidate>
      <div className="settings-sheet-scroll">
      {dirty && isAdmin && !creatingApp && (
        <div className="settings-status-banner is-warning" role="status">
          <strong>Cambios pendientes:</strong> pulsa <em>Guardar cambios</em> para aplicarlos.
        </div>
      )}

      {validationNote && (
        <p className="field-error" role="alert">{validationNote}</p>
      )}

      {appFeedback && (
        <p
          className={appFeedback.kind === 'error' ? 'field-error' : 'feedback-success'}
          role={appFeedback.kind === 'error' ? 'alert' : 'status'}
        >
          {appFeedback.text}
        </p>
      )}

      {activeSection === 'general' && (
        <div className="settings-section-panel">
          <div className="form-grid">
            <div className="form-field">
              <label htmlFor="app-name">Nombre</label>
              <input
                id="app-name"
                type="text"
                required
                disabled={!isAdmin}
                placeholder="Billing Suite"
                value={appDraft.name}
                onChange={(event) => {
                  const nextName = event.target.value
                  updateDraft((current) => ({
                    ...current,
                    name: nextName,
                    slug: creatingApp && !slugTouched ? slugifyName(nextName) : current.slug,
                  }))
                }}
              />
            </div>

            <div className="form-field">
              <label htmlFor="app-slug">Slug</label>
              <input
                id="app-slug"
                type="text"
                required
                disabled={!isAdmin}
                placeholder="billing-suite"
                value={appDraft.slug}
                onChange={(event) => {
                  setSlugTouched(true)
                  updateDraft((current) => ({ ...current, slug: event.target.value }))
                }}
              />
            </div>

            <div className="form-field">
              <label htmlFor="app-environment">Entorno</label>
              <IosSelect
                id="app-environment"
                ariaLabel="Entorno"
                icon="sliders"
                fullWidth
                disabled={!isAdmin}
                value={appDraft.environment}
                options={[
                  { value: 'LOCAL', label: 'LOCAL', hint: 'Laboratorio local' },
                  { value: 'DEVELOPMENT', label: 'DEVELOPMENT', hint: 'Desarrollo' },
                  { value: 'STAGING', label: 'STAGING', hint: 'Preproducción' },
                  { value: 'PRODUCTION', label: 'PRODUCTION', hint: 'Producción' },
                ]}
                onChange={(next) => updateDraft((current) => ({ ...current, environment: next }))}
              />
            </div>

            <div className="form-field">
              <label htmlFor="app-prometheus">URL de Prometheus</label>
              <input
                id="app-prometheus"
                type="url"
                required
                disabled={!isAdmin}
                placeholder="http://127.0.0.1:9090"
                value={appDraft.prometheusBaseUrl}
                onChange={(event) => updateDraft((current) => ({ ...current, prometheusBaseUrl: event.target.value }))}
              />
            </div>
          </div>

          <details className="settings-advanced-accordion">
            <summary>
              <span>Opciones avanzadas</span>
              <SfIcon name="chevronLeft" size={13} className="settings-accordion-chevron" />
            </summary>
            <div className="settings-advanced-body">
              <div className="form-grid">
                <div className="form-field">
                  <label htmlFor="app-description">Descripción</label>
                  <input
                    id="app-description"
                    type="text"
                    disabled={!isAdmin}
                    placeholder="Propósito breve (opcional)"
                    value={appDraft.description}
                    onChange={(event) => updateDraft((current) => ({ ...current, description: event.target.value }))}
                  />
                </div>

                <div className="form-field">
                  <label htmlFor="app-scrape-interval">Frecuencia de consulta</label>
                  <IosSelect
                    id="app-scrape-interval"
                    ariaLabel="Frecuencia de consulta"
                    icon="clock"
                    fullWidth
                    disabled={!isAdmin}
                    value={customIntervalMode ? '__custom__' : appDraft.scrapeIntervalSeconds}
                    options={[
                      { value: '3', label: 'Cada 3 s' },
                      { value: '60', label: 'Cada 1 min' },
                      { value: '300', label: 'Cada 5 min' },
                      { value: '900', label: 'Cada 15 min' },
                      { value: '__custom__', label: 'Personalizado' },
                    ]}
                    onChange={(val) => {
                      if (val === '__custom__') {
                        setCustomIntervalMode(true)
                      } else {
                        setCustomIntervalMode(false)
                        updateDraft((current) => ({ ...current, scrapeIntervalSeconds: val }))
                      }
                    }}
                  />
                </div>

                {customIntervalMode && (
                  <div className="form-field">
                    <label htmlFor="app-scrape-interval-custom">Intervalo personalizado (s)</label>
                    <input
                      id="app-scrape-interval-custom"
                      type="number"
                      min="1"
                      max="3600"
                      required
                      disabled={!isAdmin}
                      value={appDraft.scrapeIntervalSeconds}
                      onChange={(event) => updateDraft((current) => ({ ...current, scrapeIntervalSeconds: event.target.value }))}
                    />
                  </div>
                )}
              </div>

              <div className="form-field">
                <label>Color de la aplicación</label>
                <div className="app-color-swatches app-color-swatches-row" role="group" aria-label="Color de la aplicación">
                  {APP_ACCENT_COLORS.map((swatch) => {
                    const active = resolveAccentEntry(appDraft.accentColor || DEFAULT_ACCENT_COLOR).hex === swatch.hex
                    return (
                      <button
                        key={swatch.hex}
                        type="button"
                        className={`app-color-swatch${active ? ' is-active' : ''}`}
                        style={{ '--swatch-color': swatch.hex } as CSSProperties}
                        title={swatch.label}
                        aria-label={`Color ${swatch.label}`}
                        aria-pressed={active}
                        disabled={!isAdmin}
                        onClick={() => updateDraft((current) => ({ ...current, accentColor: swatch.hex }))}
                      />
                    )
                  })}
                </div>
              </div>

              <label className="checkbox-field" htmlFor="app-enabled">
                <input
                  id="app-enabled"
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={appDraft.enabled}
                  onChange={(event) => updateDraft((current) => ({ ...current, enabled: event.target.checked }))}
                />
                <span>Supervisión habilitada</span>
              </label>
            </div>
          </details>
        </div>
      )}

      {activeSection === 'thresholds' && (
        <div className="settings-section-panel">
          <div className="settings-thresholds-stack">
            <div className="settings-threshold-row">
              <div className="settings-threshold-copy">
                <label htmlFor="thresh-p95">Latencia p95 (ms)</label>
                <span>Degradado &gt; {appDraft.thresholds.latencyP95MsThreshold || '0'} ms</span>
              </div>
              <input
                id="thresh-p95"
                type="number"
                step="1"
                min="1"
                required
                disabled={!isAdmin}
                value={appDraft.thresholds.latencyP95MsThreshold}
                onChange={(event) => updateDraft((current) => ({
                  ...current,
                  thresholds: { ...current.thresholds, latencyP95MsThreshold: event.target.value },
                }))}
              />
            </div>

            <div className="settings-threshold-row">
              <div className="settings-threshold-copy">
                <label htmlFor="thresh-5xx">HTTP 5xx (0-1)</label>
                <span>Alerta &gt; {formatRatioPercent(appDraft.thresholds.http5xxRateThreshold)}</span>
              </div>
              <input
                id="thresh-5xx"
                type="number"
                step="0.001"
                min="0"
                max="1"
                required
                disabled={!isAdmin}
                value={appDraft.thresholds.http5xxRateThreshold}
                onChange={(event) => updateDraft((current) => ({
                  ...current,
                  thresholds: { ...current.thresholds, http5xxRateThreshold: event.target.value },
                }))}
              />
            </div>

            <div className="settings-threshold-row">
              <div className="settings-threshold-copy">
                <label htmlFor="thresh-cpu">CPU (0-1)</label>
                <span>Saturación &gt; {formatRatioPercent(appDraft.thresholds.cpuUsageThreshold)}</span>
              </div>
              <input
                id="thresh-cpu"
                type="number"
                step="0.01"
                min="0"
                max="1"
                required
                disabled={!isAdmin}
                value={appDraft.thresholds.cpuUsageThreshold}
                onChange={(event) => updateDraft((current) => ({
                  ...current,
                  thresholds: { ...current.thresholds, cpuUsageThreshold: event.target.value },
                }))}
              />
            </div>

            <div className="settings-threshold-row">
              <div className="settings-threshold-copy">
                <label htmlFor="thresh-memory">Memoria (0-1)</label>
                <span>Saturación &gt; {formatRatioPercent(appDraft.thresholds.memoryUsageThreshold)}</span>
              </div>
              <input
                id="thresh-memory"
                type="number"
                step="0.01"
                min="0"
                max="1"
                required
                disabled={!isAdmin}
                value={appDraft.thresholds.memoryUsageThreshold}
                onChange={(event) => updateDraft((current) => ({
                  ...current,
                  thresholds: { ...current.thresholds, memoryUsageThreshold: event.target.value },
                }))}
              />
            </div>

            <div className="settings-threshold-row">
              <div className="settings-threshold-copy">
                <label htmlFor="thresh-stale">Obsolescencia (s)</label>
                <span>Sin muestras &gt; {appDraft.thresholds.staleAfterSeconds || '0'} s</span>
              </div>
              <input
                id="thresh-stale"
                type="number"
                step="1"
                min="1"
                max="300"
                required
                disabled={!isAdmin}
                value={appDraft.thresholds.staleAfterSeconds}
                onChange={(event) => updateDraft((current) => ({
                  ...current,
                  thresholds: { ...current.thresholds, staleAfterSeconds: event.target.value },
                }))}
              />
            </div>
          </div>
        </div>
      )}

      {activeSection === 'services' && (
        <div className="settings-section-panel">
          {appDraft.services.length === 0 && !isAdmin && (
            <EmptyState>Sin servicios registrados.</EmptyState>
          )}

          {appDraft.services.length > 0 && (
            <>
              <div className="crud-table-wrap">
                <table className="crud-table" aria-label="Servicios de la aplicación">
                  <thead>
                    <tr>
                      <th>Servicio</th>
                      <th>Tipo</th>
                      <th>URL base</th>
                      <th>Salud y métricas</th>
                      <th>Depende de</th>
                      {isAdmin && <th>Acciones</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {pagedServices.map(({ service, index }) => (
                      <tr key={`${service.serviceKey}-${index}`} className={editingServiceIndex === index ? 'is-selected' : ''}>
                        <td>
                          <strong>{service.displayName}</strong>
                          <div className="crud-subtext"><code>{service.serviceKey}</code></div>
                        </td>
                        <td><span className="pill-tag">{service.kind}</span></td>
                        <td><code>{service.baseUrl}</code></td>
                        <td>
                          <div className="crud-subtext">Salud: <code>{service.healthPath}</code></div>
                          <div className="crud-subtext">Métricas: <code>{service.metricsPath}</code></div>
                        </td>
                        <td>{service.dependsOnText.trim() ? <code>{service.dependsOnText}</code> : 'Ninguna'}</td>
                        {isAdmin && (
                          <td className="crud-table-actions">
                            <div className="inline-actions">
                              <button
                                type="button"
                                className="button button-secondary"
                                onClick={() => openEditServiceForm(index)}
                              >
                                Editar
                              </button>
                              <button
                                type="button"
                                className="button button-quiet button-danger"
                                onClick={() => removeServiceRow(index)}
                              >
                                Quitar
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {totalServicePages > 1 && (
                <div className="pagination">
                  <span>
                    Mostrando {serviceStart + 1}–{Math.min(serviceStart + SERVICES_PER_PAGE, appDraft.services.length)} de {appDraft.services.length} servicios · Página {safeServicesPage} de {totalServicePages}
                  </span>
                  <div>
                    <button
                      type="button"
                      className="button button-secondary"
                      disabled={safeServicesPage <= 1}
                      onClick={() => setServicesPage((page) => Math.max(1, page - 1))}
                    >
                      Anterior
                    </button>
                    <button
                      type="button"
                      className="button button-secondary"
                      disabled={safeServicesPage >= totalServicePages}
                      onClick={() => setServicesPage((page) => Math.min(totalServicePages, page + 1))}
                    >
                      Siguiente
                    </button>
                  </div>
                </div>
              )}

              {isAdmin && !serviceFormOpen && (
                <div className="inline-actions">
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={appDraft.services.length >= 20}
                    onClick={openNewServiceForm}
                  >
                    + Agregar otro servicio
                  </button>
                </div>
              )}
            </>
          )}

          {isAdmin && (serviceFormOpen || appDraft.services.length === 0) && (
            <div className="settings-subcard fire-diagnosis-card">
              <div className="matched-rule-header">
                <h4>{editingServiceIndex === null ? 'Nuevo servicio' : `Editar ${serviceForm.displayName || serviceForm.serviceKey}`}</h4>
                {appDraft.services.length > 0 && (
                  <button
                    type="button"
                    className="button button-quiet"
                    onClick={() => {
                      setServiceFormOpen(false)
                      setEditingServiceIndex(null)
                      setServiceFormError(null)
                    }}
                  >
                    Cerrar
                  </button>
                )}
              </div>

              <div className="form-grid">
                <div className="form-field">
                  <label htmlFor="svc-key">Clave de servicio</label>
                  <input
                    id="svc-key"
                    type="text"
                    placeholder="microservices-auth"
                    value={serviceForm.serviceKey}
                    onChange={(event) => setServiceForm((current) => ({ ...current, serviceKey: event.target.value }))}
                  />
                </div>

                <div className="form-field">
                  <label htmlFor="svc-name">Nombre visible</label>
                  <input
                    id="svc-name"
                    type="text"
                    placeholder="Auth"
                    value={serviceForm.displayName}
                    onChange={(event) => setServiceForm((current) => ({ ...current, displayName: event.target.value }))}
                  />
                </div>

                <div className="form-field">
                  <label htmlFor="svc-kind">Tipo</label>
                  <IosSelect
                    id="svc-kind"
                    ariaLabel="Tipo de servicio"
                    icon="server"
                    fullWidth
                    value={serviceForm.kind}
                    options={[
                      { value: 'SERVICE' as const, label: 'Microservicio' },
                      { value: 'APPLICATION' as const, label: 'Aplicación' },
                      { value: 'DATABASE' as const, label: 'Base de datos' },
                    ]}
                    onChange={(value) => setServiceForm((current) => ({ ...current, kind: value }))}
                  />
                </div>

                <div className="form-field">
                  <label htmlFor="svc-url">URL base</label>
                  <input
                    id="svc-url"
                    type="url"
                    placeholder="http://127.0.0.1:18084"
                    value={serviceForm.baseUrl}
                    onChange={(event) => setServiceForm((current) => ({ ...current, baseUrl: event.target.value }))}
                  />
                </div>

                <div className="form-field">
                  <label htmlFor="svc-health">Ruta de salud</label>
                  <input
                    id="svc-health"
                    type="text"
                    value={serviceForm.healthPath}
                    onChange={(event) => setServiceForm((current) => ({ ...current, healthPath: event.target.value }))}
                  />
                </div>

                <div className="form-field">
                  <label htmlFor="svc-metrics">Ruta de métricas</label>
                  <input
                    id="svc-metrics"
                    type="text"
                    value={serviceForm.metricsPath}
                    onChange={(event) => setServiceForm((current) => ({ ...current, metricsPath: event.target.value }))}
                  />
                </div>

                <div className="form-field">
                  <label htmlFor="svc-deps">Depende de</label>
                  <input
                    id="svc-deps"
                    type="text"
                    placeholder="microservices-products"
                    value={serviceForm.dependsOnText}
                    onChange={(event) => setServiceForm((current) => ({ ...current, dependsOnText: event.target.value }))}
                  />
                </div>
              </div>

              <details className="settings-advanced-accordion">
                <summary>
                  <span>Umbrales del servicio (opcional)</span>
                  <SfIcon name="chevronLeft" size={13} className="settings-accordion-chevron" />
                </summary>
                <div className="settings-advanced-body">
                  <div className="settings-thresholds-stack">
                    <div className="settings-threshold-row">
                      <div className="settings-threshold-copy">
                        <label htmlFor="svc-thresh-p95">Latencia p95 (ms)</label>
                      </div>
                      <input
                        id="svc-thresh-p95"
                        type="number"
                        step="1"
                        min="1"
                        value={appDraft.thresholds.latencyP95MsThreshold}
                        onChange={(event) => updateDraft((current) => ({
                          ...current,
                          thresholds: { ...current.thresholds, latencyP95MsThreshold: event.target.value },
                        }))}
                      />
                    </div>
                    <div className="settings-threshold-row">
                      <div className="settings-threshold-copy">
                        <label htmlFor="svc-thresh-5xx">HTTP 5xx (0-1)</label>
                      </div>
                      <input
                        id="svc-thresh-5xx"
                        type="number"
                        step="0.001"
                        min="0"
                        max="1"
                        value={appDraft.thresholds.http5xxRateThreshold}
                        onChange={(event) => updateDraft((current) => ({
                          ...current,
                          thresholds: { ...current.thresholds, http5xxRateThreshold: event.target.value },
                        }))}
                      />
                    </div>
                    <div className="settings-threshold-row">
                      <div className="settings-threshold-copy">
                        <label htmlFor="svc-thresh-cpu">CPU (0-1)</label>
                      </div>
                      <input
                        id="svc-thresh-cpu"
                        type="number"
                        step="0.01"
                        min="0"
                        max="1"
                        value={appDraft.thresholds.cpuUsageThreshold}
                        onChange={(event) => updateDraft((current) => ({
                          ...current,
                          thresholds: { ...current.thresholds, cpuUsageThreshold: event.target.value },
                        }))}
                      />
                    </div>
                    <div className="settings-threshold-row">
                      <div className="settings-threshold-copy">
                        <label htmlFor="svc-thresh-mem">Memoria (0-1)</label>
                      </div>
                      <input
                        id="svc-thresh-mem"
                        type="number"
                        step="0.01"
                        min="0"
                        max="1"
                        value={appDraft.thresholds.memoryUsageThreshold}
                        onChange={(event) => updateDraft((current) => ({
                          ...current,
                          thresholds: { ...current.thresholds, memoryUsageThreshold: event.target.value },
                        }))}
                      />
                    </div>
                    <div className="settings-threshold-row">
                      <div className="settings-threshold-copy">
                        <label htmlFor="svc-thresh-stale">Obsolescencia (s)</label>
                      </div>
                      <input
                        id="svc-thresh-stale"
                        type="number"
                        step="1"
                        min="1"
                        max="300"
                        value={appDraft.thresholds.staleAfterSeconds}
                        onChange={(event) => updateDraft((current) => ({
                          ...current,
                          thresholds: { ...current.thresholds, staleAfterSeconds: event.target.value },
                        }))}
                      />
                    </div>
                  </div>
                </div>
              </details>

              {serviceFormError && <p className="field-error" role="alert">{serviceFormError}</p>}

              <div className="inline-actions">
                <button type="button" className="button button-primary" onClick={commitServiceForm}>
                  {editingServiceIndex === null ? 'Añadir a la lista' : 'Aplicar cambios al servicio'}
                </button>
                {appDraft.services.length > 0 && (
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => {
                      setServiceFormOpen(false)
                      setEditingServiceIndex(null)
                      setServiceFormError(null)
                    }}
                  >
                    Cancelar
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
      </div>

      <div className="settings-form-footer">
        <div className="inline-actions">
          {creatingApp && (
            <span className="pill-badge">
              Paso {activeSection === 'general' ? '1' : activeSection === 'thresholds' ? '2' : '3'} de 3
            </span>
          )}
          {activeSection === 'thresholds' && (
            <button type="button" className="button button-secondary" onClick={() => onSectionChange('general')}>
              Anterior
            </button>
          )}
          {activeSection === 'services' && (
            <button type="button" className="button button-secondary" onClick={() => onSectionChange('thresholds')}>
              Anterior
            </button>
          )}
          {!creatingApp && activeSection === 'general' && (
            <button type="button" className="button button-secondary" onClick={() => onSectionChange('thresholds')}>
              Siguiente
            </button>
          )}
          {!creatingApp && activeSection === 'thresholds' && (
            <button type="button" className="button button-secondary" onClick={() => onSectionChange('services')}>
              Siguiente
            </button>
          )}
        </div>

        {isAdmin && (
          <div className="inline-actions">
            {creatingApp ? (
              <>
                <button type="button" className="button button-secondary" onClick={onCancel}>
                  Cancelar
                </button>
                {activeSection === 'general' && (
                  <button
                    type="button"
                    className="button button-primary profile-save-btn"
                    onClick={() => onSectionChange('thresholds')}
                  >
                    Siguiente
                  </button>
                )}
                {activeSection === 'thresholds' && (
                  <button
                    type="button"
                    className="button button-primary profile-save-btn"
                    onClick={() => onSectionChange('services')}
                  >
                    Siguiente
                  </button>
                )}
                {activeSection === 'services' && (
                  <button type="submit" className="button button-primary profile-save-btn" disabled={savingApp}>
                    {savingApp ? 'Guardando…' : 'Crear aplicación'}
                  </button>
                )}
              </>
            ) : (
              <>
                <button type="submit" className="button button-primary profile-save-btn" disabled={savingApp}>
                  {savingApp ? 'Guardando…' : 'Guardar cambios'}
                </button>
                {!confirmingDeleteApp ? (
                  <button
                    type="button"
                    className="button button-secondary button-danger"
                    disabled={savingApp}
                    onClick={() => setConfirmingDeleteApp(true)}
                  >
                    Eliminar aplicación
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="button button-secondary button-danger"
                      disabled={savingApp}
                      onClick={() => void onDelete()}
                    >
                      Confirmar eliminación
                    </button>
                    <button
                      type="button"
                      className="button button-secondary"
                      disabled={savingApp}
                      onClick={() => setConfirmingDeleteApp(false)}
                    >
                      Cancelar
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </form>
  )
}

export function SettingsPage() {
  const { session, csrfToken } = useAuth()
  const isAdmin = isAdminOrDev(session?.role)
  const isDev = isDeveloper(session?.role)
  const [initialSkeleton, setInitialSkeleton] = useState(true)
  const skeletonTimerRef = useRef<number | null>(null)

  useEffect(() => {
    skeletonTimerRef.current = window.setTimeout(() => {
      setInitialSkeleton(false)
      skeletonTimerRef.current = null
    }, 220)
    return () => {
      if (skeletonTimerRef.current !== null) window.clearTimeout(skeletonTimerRef.current)
    }
  }, [])

  const loadApps = useCallback(() => listApplications(session!.accessToken), [session])
  const appsResource = useResource(loadApps)

  const navigate = useNavigate()
  // viewMode: 'list' shows only the clean CRUD table; 'create' or 'edit' shows the focused sectioned workspace.
  const [searchParams, setSearchParams] = useSearchParams()
  type SettingsTab = 'applications' | 'rules' | 'api'
  const parseSettingsTab = (raw: string | null): SettingsTab | null => {
    if (raw === 'applications') return 'applications'
    if (raw === 'rules') return 'rules'
    if (raw === 'api') return 'api'
    return null
  }
  const [settingsTab, setSettingsTab] = useState<SettingsTab>(
    () => parseSettingsTab(searchParams.get('tab')) ?? 'applications',
  )

  useEffect(() => {
    const requestedTab = searchParams.get('tab')
    if (requestedTab === null) return
    if (requestedTab === 'feedback') {
      if (isDev) {
        navigate('/management?tab=feedback', { replace: true })
        return
      }
      setSettingsTab('applications')
      const next = new URLSearchParams(searchParams)
      next.set('tab', 'applications')
      setSearchParams(next, { replace: true })
      return
    }
    const parsed = parseSettingsTab(requestedTab)
    if (parsed) {
      setSettingsTab(parsed)
      return
    }
    setSettingsTab('applications')
    const next = new URLSearchParams(searchParams)
    next.set('tab', 'applications')
    setSearchParams(next, { replace: true })
  }, [isDev, navigate, searchParams, setSearchParams])
  const [viewMode, setViewMode] = useState<'list' | 'create' | 'edit'>(() => (
    isAdmin && searchParams.get('newApp') === '1' ? 'create' : 'list'
  ))

  useEffect(() => {
    if (isAdmin && searchParams.get('newApp') === '1') {
      setViewMode('create')
      setSelectedAppId(null)
      setActiveSection('general')
      const next = new URLSearchParams(searchParams)
      next.delete('newApp')
      setSearchParams(next, { replace: true })
    }
  }, [isAdmin, searchParams, setSearchParams])
  const [selectedAppId, setSelectedAppId] = useState<string | null>(null)
  const [activeSection, setActiveSection] = useState<EditorSection>('general')
  const [savingApp, setSavingApp] = useState(false)
  const [appFeedback, setAppFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [listFeedback, setListFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [confirmDeleteRowId, setConfirmDeleteRowId] = useState<string | null>(null)
  const [openMenuAppId, setOpenMenuAppId] = useState<string | null>(null)
  const [menuPosition, setMenuPosition] = useState<{ top: number; right: number; openAbove: boolean } | null>(null)
  const menuPopoverRef = useRef<HTMLDivElement>(null)

  const [appQuery, setAppQuery] = useState('')
  const [envFilter, setEnvFilter] = useState<'ALL' | ApplicationEnvironment>('ALL')
  const [appsPage, setAppsPage] = useState(1)
  const [appsPageSize, setAppsPageSize] = useState(5)

  const [secretsPage, setSecretsPage] = useState(1)
  const [secretForm, setSecretForm] = useState<SecretFormDraft>({ secretKey: '', value: '', description: '' })
  const [showSecretValue, setShowSecretValue] = useState(false)
  const [savingSecret, setSavingSecret] = useState(false)
  const [deletingSecretKey, setDeletingSecretKey] = useState<string | null>(null)
  const [secretFeedback, setSecretFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)

  const appItems = useMemo(
    () => (appsResource.status === 'ready' ? appsResource.data.items : []),
    [appsResource],
  )

  const filteredApps = useMemo(() => {
    const query = appQuery.trim().toLowerCase()
    return appItems.filter((app) => {
      if (envFilter !== 'ALL' && app.environment !== envFilter) return false
      if (!query) return true
      return (
        app.name.toLowerCase().includes(query)
        || app.slug.toLowerCase().includes(query)
        || app.environment.toLowerCase().includes(query)
      )
    })
  }, [appItems, appQuery, envFilter])

  const totalAppPages = Math.max(1, Math.ceil(filteredApps.length / appsPageSize))
  const safeAppsPage = Math.min(appsPage, totalAppPages)
  const appsStart = (safeAppsPage - 1) * appsPageSize
  const pagedApps = filteredApps.slice(appsStart, appsStart + appsPageSize)

  const effectiveSelectedAppId = viewMode === 'edit' ? selectedAppId : null

  const loadDetail = useCallback(() => {
    if (!effectiveSelectedAppId) return Promise.resolve(null)
    return getApplication(session!.accessToken, effectiveSelectedAppId)
  }, [session, effectiveSelectedAppId])

  const detailResource = useResource(loadDetail)

  const resolveCsrf = async () => csrfToken ?? await loadCsrfToken()

  const closeRowMenu = useCallback(() => {
    setOpenMenuAppId(null)
    setMenuPosition(null)
    setConfirmDeleteRowId(null)
  }, [])

  useEffect(() => {
    if (!openMenuAppId) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeRowMenu()
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      if (menuPopoverRef.current?.contains(target)) return
      if (target?.closest('.crud-overflow-btn')) return
      closeRowMenu()
    }
    const onViewportChange = () => closeRowMenu()
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('resize', onViewportChange)
    window.addEventListener('scroll', onViewportChange, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('resize', onViewportChange)
      window.removeEventListener('scroll', onViewportChange, true)
    }
  }, [openMenuAppId, closeRowMenu])

  const toggleRowMenu = (appId: string, trigger: HTMLButtonElement) => {
    if (openMenuAppId === appId) {
      closeRowMenu()
      return
    }
    const rect = trigger.getBoundingClientRect()
    const spaceBelow = window.innerHeight - rect.bottom
    const openAbove = spaceBelow < 190 && rect.top > 190
    setConfirmDeleteRowId(null)
    setOpenMenuAppId(appId)
    setMenuPosition({
      top: openAbove ? rect.top - 6 : rect.bottom + 6,
      right: Math.max(12, window.innerWidth - rect.right),
      openAbove,
    })
  }

  const openList = () => {
    closeRowMenu()
    setViewMode('list')
    setSelectedAppId(null)
    setActiveSection('general')
    setAppFeedback(null)
    setSecretFeedback(null)
    setConfirmDeleteRowId(null)
  }

  const startCreateApp = () => {
    closeRowMenu()
    setSettingsTab('applications')
    const next = new URLSearchParams(searchParams)
    next.set('tab', 'applications')
    setSearchParams(next, { replace: true })
    setViewMode('create')
    setSelectedAppId(null)
    setActiveSection('general')
    setAppFeedback(null)
    setListFeedback(null)
    setSecretFeedback(null)
    setConfirmDeleteRowId(null)
  }

  const openAppWorkspace = (id: string, section: EditorSection = 'general') => {
    closeRowMenu()
    setViewMode('edit')
    setSelectedAppId(id)
    setActiveSection(section)
    setSecretsPage(1)
    setAppFeedback(null)
    setListFeedback(null)
    setSecretFeedback(null)
    setConfirmDeleteRowId(null)
  }

  const handleSaveApplication = async (draft: ApplicationFormDraft) => {
    if (!session || !isAdmin) return

    setSavingApp(true)
    setAppFeedback(null)
    try {
      const csrf = await resolveCsrf()
      const payload = draftToRequest(draft)
      if (viewMode === 'create') {
        const created = await createApplication(session.accessToken, csrf, payload)
        setViewMode('edit')
        setSelectedAppId(created.id)
        setActiveSection('general')
        setAppFeedback({
          kind: 'success',
          text: `Aplicación "${created.name}" creada correctamente. Ahora puedes agregar secretos en la pestaña "4. Secretos".`,
        })
      } else if (effectiveSelectedAppId) {
        const updated = await updateApplication(session.accessToken, csrf, effectiveSelectedAppId, payload)
        setAppFeedback({ kind: 'success', text: `Configuración de "${updated.name}" actualizada.` })
      }
      appsResource.reload()
      detailResource.reload()
    } catch (error) {
      setAppFeedback({ kind: 'error', text: getApiErrorMessage(error) })
    } finally {
      setSavingApp(false)
    }
  }

  const handleDeleteApplicationById = async (targetId: string) => {
    if (!session || !isAdmin) return

    setSavingApp(true)
    setAppFeedback(null)
    setListFeedback(null)
    try {
      const csrf = await resolveCsrf()
      await deleteApplication(session.accessToken, csrf, targetId)
      setConfirmDeleteRowId(null)
      if (effectiveSelectedAppId === targetId) {
        setViewMode('list')
        setSelectedAppId(null)
      }
      setListFeedback({ kind: 'success', text: 'Aplicación eliminada correctamente.' })
      appsResource.reload()
    } catch (error) {
      const message = getApiErrorMessage(error)
      if (viewMode === 'list') {
        setListFeedback({ kind: 'error', text: message })
      } else {
        setAppFeedback({ kind: 'error', text: message })
      }
    } finally {
      setSavingApp(false)
    }
  }

  const handleSaveSecret = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!session || !isAdmin || !effectiveSelectedAppId) return

    const secretKey = secretForm.secretKey.trim()
    const secretValue = secretForm.value
    if (!secretKey || !secretValue) {
      setSecretFeedback({ kind: 'error', text: 'Indica la clave y el valor del secreto.' })
      return
    }

    setSavingSecret(true)
    setSecretFeedback(null)
    try {
      const csrf = await resolveCsrf()
      const saved = await upsertApplicationSecret(session.accessToken, csrf, effectiveSelectedAppId, secretKey, {
        value: secretValue,
        description: secretForm.description.trim() || null,
      })
      setSecretForm({ secretKey: '', value: '', description: '' })
      setShowSecretValue(false)
      setSecretFeedback({
        kind: 'success',
        text: `Secreto "${saved.secretKey}" cifrado y guardado (versión ${saved.keyVersion}, vista ${saved.maskedPreview}).`,
      })
      appsResource.reload()
      detailResource.reload()
    } catch (error) {
      setSecretForm((current) => ({ ...current, value: '' }))
      setSecretFeedback({ kind: 'error', text: getApiErrorMessage(error) })
    } finally {
      setSavingSecret(false)
    }
  }

  const handleDeleteSecret = async (secretKey: string) => {
    if (!session || !isAdmin || !effectiveSelectedAppId) return

    setDeletingSecretKey(secretKey)
    setSecretFeedback(null)
    try {
      const csrf = await resolveCsrf()
      await deleteApplicationSecret(session.accessToken, csrf, effectiveSelectedAppId, secretKey)
      setSecretFeedback({ kind: 'success', text: `Secreto "${secretKey}" eliminado.` })
      appsResource.reload()
      detailResource.reload()
    } catch (error) {
      setSecretFeedback({ kind: 'error', text: getApiErrorMessage(error) })
    } finally {
      setDeletingSecretKey(null)
    }
  }

  const loadedDetail = detailResource.status === 'ready' ? detailResource.data : null
  const secretsList = loadedDetail?.secrets ?? []
  const totalSecretPages = Math.max(1, Math.ceil(secretsList.length / SECRETS_PER_PAGE))
  const safeSecretsPage = Math.min(secretsPage, totalSecretPages)
  const secretsStart = (safeSecretsPage - 1) * SECRETS_PER_PAGE
  const pagedSecrets = secretsList.slice(secretsStart, secretsStart + SECRETS_PER_PAGE)

  const creatingApp = viewMode === 'create'
  const sheetOpen = viewMode !== 'list'
  const effectiveEditorSection: EditorSection = creatingApp && activeSection === 'secrets'
    ? 'general'
    : activeSection

  useEffect(() => {
    if (!sheetOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') openList()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [sheetOpen])

  const SETTINGS_TABS: Array<{ id: SettingsTab; label: string }> = [
    { id: 'applications', label: 'Aplicaciones' },
    { id: 'rules', label: 'Reglas' },
    { id: 'api', label: 'API' },
  ]

  return (
    <div className="page-stack settings-single-col">
      <h2 className="sr-only">Ajustes</h2>
      <div className="settings-top-bar">
        <div className="ios-segmented-control" role="tablist" aria-label="Subsecciones de ajustes">
          {SETTINGS_TABS.map((tab) => {
            const active = settingsTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`ios-segment${active ? ' is-active' : ''}`}
                onClick={() => {
                  setViewMode('list')
                  setSettingsTab(tab.id)
                  const next = new URLSearchParams(searchParams)
                  next.set('tab', tab.id)
                  setSearchParams(next, { replace: true })
                }}
              >
                {tab.label}
              </button>
            )
          })}
        </div>
        {settingsTab === 'applications' && isAdmin && (
          <button type="button" className="button button-primary profile-save-btn" onClick={startCreateApp}>
            + Nueva aplicación
          </button>
        )}
      </div>

      {initialSkeleton ? (
        <SettingsSkeleton label="Cargando aplicaciones…" />
      ) : (
        <div className="settings-stage section-fade-in">
          {!isAdmin && settingsTab === 'applications' && (
            <p className="data-limit" role="note">
              Modo solo lectura (OPERADOR): solo un usuario ADMIN puede crear, editar o eliminar configuraciones y secretos.
            </p>
          )}

          {settingsTab === 'api' && (
            <ApiIntegrationGuide onStartCreateApp={startCreateApp} isAdmin={isAdmin} />
          )}

          {settingsTab === 'rules' && (
            <RulesPage embedded />
          )}

          {settingsTab === 'applications' && (
          <section className="page-stack">
            {listFeedback && (
              <p
                className={listFeedback.kind === 'error' ? 'field-error' : 'feedback-success'}
                role={listFeedback.kind === 'error' ? 'alert' : 'status'}
              >
                {listFeedback.text}
              </p>
            )}

            <div className="crud-toolbar settings-glass-toolbar settings-apps-toolbar">
              <span className="crud-search-wrap settings-apps-search-wrap">
                <SfIcon name="search" size={14} className="navbar-app-icon" />
                <input
                  className="glass-input"
                  type="search"
                  aria-label="Buscar aplicación"
                  placeholder="Buscar por nombre, slug o entorno"
                  value={appQuery}
                  onChange={(event) => {
                    setAppQuery(event.target.value)
                    setAppsPage(1)
                  }}
                />
              </span>
              <div className="settings-apps-toolbar-actions">
                <IosSelect
                  ariaLabel="Filtrar por entorno"
                  icon="server"
                  value={envFilter}
                  options={[
                    { value: 'ALL', label: 'Todos los entornos' },
                    { value: 'LOCAL', label: 'LOCAL' },
                    { value: 'DEVELOPMENT', label: 'DEVELOPMENT' },
                    { value: 'STAGING', label: 'STAGING' },
                    { value: 'PRODUCTION', label: 'PRODUCTION' },
                  ]}
                  onChange={(next) => {
                    setEnvFilter(next)
                    setAppsPage(1)
                  }}
                />
                {filteredApps.length > appsPageSize && (
                  <IosSelect
                    ariaLabel="Filas por página"
                    value={String(appsPageSize)}
                    options={[
                      { value: '5', label: '5 por página' },
                      { value: '10', label: '10 por página' },
                      { value: '20', label: '20 por página' },
                    ]}
                    onChange={(next) => {
                      setAppsPageSize(Number(next))
                      setAppsPage(1)
                    }}
                  />
                )}
              </div>
            </div>

            <ResourceMessage state={appsResource} onRetry={appsResource.reload}>
              {(result) => result.items.length === 0 ? (
                <EmptyState>
                  No hay aplicaciones supervisadas configuradas. Usa «+ Nueva aplicación» para registrar la primera.
                </EmptyState>
              ) : filteredApps.length === 0 ? (
                <EmptyState>No se encontraron aplicaciones que coincidan con tu búsqueda.</EmptyState>
              ) : (
                <>
                  <div className="settings-clean-table-wrap">
                    <table className="crud-table settings-clean-table" aria-label="Aplicaciones configuradas">
                      <thead>
                        <tr>
                          <th>Aplicación</th>
                          <th>Entorno</th>
                          <th>Estado</th>
                          <th>Servicios</th>
                          <th>Secretos</th>
                          <th>Actualizada</th>
                          <th>Acciones</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pagedApps.map((app) => {
                          const updated = formatSpanishRelativeDate(app.updatedAt)
                          const menuOpen = openMenuAppId === app.id
                          return (
                            <tr
                              key={app.id}
                              className="settings-app-row"
                              onClick={() => openAppWorkspace(app.id, 'general')}
                            >
                              <td className="crud-app-cell">
                                <div className="crud-app-title">
                                  <span
                                    className="app-color-dot"
                                    style={{ background: app.accentColor || DEFAULT_ACCENT_COLOR }}
                                    aria-hidden="true"
                                  />
                                  <strong>{app.name}</strong>
                                </div>
                                <div className="crud-subtext">
                                  <code>{app.slug}</code>
                                  {app.description && <span className="crud-app-desc">{app.description}</span>}
                                </div>
                              </td>
                              <td><span className="pill-tag">{app.environment}</span></td>
                              <td>
                                <span className={`status-traffic-pill service-node-pill ${app.enabled ? 'tone-green' : 'tone-gray'}`}>
                                  <i className="traffic-dot" aria-hidden="true" />
                                  <span>{app.enabled ? 'Activa' : 'Pausada'}</span>
                                </span>
                              </td>
                              <td>
                                <span className="crud-count-text">
                                  <SfIcon name="waveform" size={13} className="service-metric-icon" />
                                  <span>{app.serviceCount}</span>
                                </span>
                              </td>
                              <td>
                                <span className="crud-count-text">
                                  <SfIcon name="lock" size={13} className="service-metric-icon" />
                                  <span>{app.secretCount}</span>
                                </span>
                              </td>
                              <td className="crud-date" title={updated.full}>{updated.label}</td>
                              <td className="crud-table-actions" onClick={(event) => event.stopPropagation()}>
                                <button
                                  type="button"
                                  className={`crud-overflow-btn${menuOpen ? ' is-open' : ''}`}
                                  aria-haspopup="menu"
                                  aria-expanded={menuOpen}
                                  aria-label={`Acciones de ${app.name}`}
                                  title="Acciones"
                                  onClick={(event) => {
                                    event.stopPropagation()
                                    toggleRowMenu(app.id, event.currentTarget)
                                  }}
                                >
                                  <SfIcon name="ellipsis" size={16} />
                                </button>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>

                  {openMenuAppId && menuPosition && (() => {
                    const targetApp = pagedApps.find((item) => item.id === openMenuAppId)
                    if (!targetApp) return null
                    return createPortal(
                      <div
                        ref={menuPopoverRef}
                        className={`crud-action-popover${menuPosition.openAbove ? ' is-above' : ''}`}
                        role="menu"
                        aria-label={`Acciones para ${targetApp.name}`}
                        style={{
                          top: `${menuPosition.top}px`,
                          right: `${menuPosition.right}px`,
                        }}
                        onClick={(event) => event.stopPropagation()}
                      >
                        <button
                          type="button"
                          role="menuitem"
                          className="crud-popover-item"
                          onClick={() => openAppWorkspace(targetApp.id, 'general')}
                        >
                          <SfIcon name={isAdmin ? 'gear' : 'eye'} size={14} />
                          <span>{isAdmin ? 'Configurar' : 'Ver'}</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="crud-popover-item"
                          onClick={() => openAppWorkspace(targetApp.id, 'secrets')}
                        >
                          <SfIcon name="lock" size={14} />
                          <span>Secretos ({targetApp.secretCount})</span>
                        </button>
                        {isAdmin && (
                          <>
                            <div className="crud-popover-divider" role="separator" />
                            {confirmDeleteRowId === targetApp.id ? (
                              <div className="crud-popover-confirm">
                                <span className="crud-popover-confirm-copy">¿Eliminar «{targetApp.name}»?</span>
                                <div className="crud-popover-confirm-actions">
                                  <button
                                    type="button"
                                    role="menuitem"
                                    className="crud-popover-confirm-btn is-danger"
                                    disabled={savingApp}
                                    onClick={() => {
                                      void handleDeleteApplicationById(targetApp.id)
                                      closeRowMenu()
                                    }}
                                  >
                                    Confirmar
                                  </button>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    className="crud-popover-confirm-btn"
                                    disabled={savingApp}
                                    onClick={() => setConfirmDeleteRowId(null)}
                                  >
                                    Cancelar
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <button
                                type="button"
                                role="menuitem"
                                className="crud-popover-item is-danger"
                                disabled={savingApp}
                                onClick={() => setConfirmDeleteRowId(targetApp.id)}
                              >
                                <SfIcon name="trash" size={14} />
                                <span>Eliminar</span>
                              </button>
                            )}
                          </>
                        )}
                      </div>,
                      document.body,
                    )
                  })()}

                  {filteredApps.length > appsPageSize && (
                    <div className="pagination">
                      <span>
                        Mostrando {appsStart + 1}–{Math.min(appsStart + appsPageSize, filteredApps.length)} de {filteredApps.length} aplicaciones · Página {safeAppsPage} de {totalAppPages}
                      </span>
                      <div>
                        <button
                          type="button"
                          className="button button-secondary"
                          disabled={safeAppsPage <= 1}
                          onClick={() => setAppsPage((page) => Math.max(1, page - 1))}
                        >
                          Anterior
                        </button>
                        <button
                          type="button"
                          className="button button-secondary"
                          disabled={safeAppsPage >= totalAppPages}
                          onClick={() => setAppsPage((page) => Math.min(totalAppPages, page + 1))}
                        >
                          Siguiente
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </ResourceMessage>
          </section>
          )}

      {sheetOpen && createPortal(
        <div
          className="settings-sheet-backdrop"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) openList()
          }}
        >
          <aside
            className="settings-sheet-panel"
            role="dialog"
            aria-modal="true"
            aria-label={creatingApp ? 'Nueva aplicación' : (loadedDetail?.name ?? 'Configurar aplicación')}
          >
            <div className="settings-sheet-top">
              <div className="settings-sheet-header">
                <div>
                  <h3>{creatingApp ? 'Nueva aplicación' : (loadedDetail?.name ?? 'Aplicación')}</h3>
                  {!creatingApp && loadedDetail && (
                    <p>{loadedDetail.slug} · {loadedDetail.environment}</p>
                  )}
                </div>
                <button
                  type="button"
                  className="settings-sheet-close-btn"
                  onClick={openList}
                  aria-label="Cerrar panel"
                >
                  ×
                </button>
              </div>

              <div className="settings-sheet-tabs">
                <div className="ios-segmented-control" role="tablist" aria-label="Secciones de configuración">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={effectiveEditorSection === 'general'}
                    className={`ios-segment ${effectiveEditorSection === 'general' ? 'is-active' : ''}`}
                    onClick={() => setActiveSection('general')}
                  >
                    Datos generales
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={effectiveEditorSection === 'thresholds'}
                    className={`ios-segment ${effectiveEditorSection === 'thresholds' ? 'is-active' : ''}`}
                    onClick={() => setActiveSection('thresholds')}
                  >
                    Umbrales
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={effectiveEditorSection === 'services'}
                    className={`ios-segment ${effectiveEditorSection === 'services' ? 'is-active' : ''}`}
                    onClick={() => setActiveSection('services')}
                  >
                    Servicios {!creatingApp && loadedDetail ? `(${loadedDetail.services.length})` : ''}
                  </button>
                  {!creatingApp && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={effectiveEditorSection === 'secrets'}
                      className={`ios-segment ${effectiveEditorSection === 'secrets' ? 'is-active' : ''}`}
                      onClick={() => setActiveSection('secrets')}
                    >
                      Secretos {loadedDetail ? `(${loadedDetail.secrets.length})` : ''}
                    </button>
                  )}
                </div>
              </div>
            </div>

            <section className={`settings-sheet-body${effectiveEditorSection !== 'secrets' ? ' is-form-host' : ''}`}>

          {!creatingApp && detailResource.status === 'loading' && (
            <p className="notice" role="status">Cargando detalle de la aplicación…</p>
          )}
          {!creatingApp && detailResource.status === 'error' && (
            <div className="notice notice-error" role="alert">
              <p>{getApiErrorMessage(detailResource.error)}</p>
              <button className="button button-secondary" type="button" onClick={detailResource.reload}>
                Reintentar
              </button>
            </div>
          )}

          {effectiveEditorSection !== 'secrets' && (
            creatingApp ? (
              <ApplicationEditorForm
                key="create-new-app"
                initialDraft={emptyApplicationDraft()}
                creatingApp={true}
                activeSection={effectiveEditorSection}
                isAdmin={isAdmin}
                savingApp={savingApp}
                appFeedback={appFeedback}
                onSectionChange={setActiveSection}
                onSave={handleSaveApplication}
                onCancel={openList}
                onDelete={() => Promise.resolve()}
              />
            ) : loadedDetail ? (
              <ApplicationEditorForm
                key={`${loadedDetail.id}-${loadedDetail.updatedAt}`}
                initialDraft={detailToDraft(loadedDetail)}
                creatingApp={false}
                activeSection={effectiveEditorSection}
                isAdmin={isAdmin}
                savingApp={savingApp}
                appFeedback={appFeedback}
                onSectionChange={setActiveSection}
                onSave={handleSaveApplication}
                onCancel={openList}
                onDelete={() => handleDeleteApplicationById(loadedDetail.id)}
              />
            ) : null
          )}

          {!creatingApp && effectiveEditorSection === 'secrets' && loadedDetail && (
            <div className="settings-section-panel">
              <p className="settings-helper">
                Los secretos se cifran con AES-256-GCM en el servidor; aquí solo se muestra su vista enmascarada.
              </p>

              {secretFeedback && (
                <p
                  className={secretFeedback.kind === 'error' ? 'field-error' : 'feedback-success'}
                  role={secretFeedback.kind === 'error' ? 'alert' : 'status'}
                >
                  {secretFeedback.text}
                </p>
              )}

              {secretsList.length === 0 ? (
                <EmptyState>Esta aplicación no tiene secretos registrados todavía.</EmptyState>
              ) : (
                <>
                  <div className="crud-table-wrap">
                    <table className="crud-table" aria-label="Secretos de la aplicación">
                      <thead>
                        <tr>
                          <th>Clave</th>
                          <th>Descripción</th>
                          <th>Vista enmascarada</th>
                          <th>Versión</th>
                          <th>Actualizado</th>
                          {isAdmin && <th>Acciones</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {pagedSecrets.map((secret) => (
                          <tr key={secret.id}>
                            <td><strong><code>{secret.secretKey}</code></strong></td>
                            <td>{secret.description ?? '—'}</td>
                            <td><code>{secret.maskedPreview}</code></td>
                            <td>v{secret.keyVersion}</td>
                            <td className="crud-date" title={formatSpanishRelativeDate(secret.updatedAt).full}>
                              {formatSpanishRelativeDate(secret.updatedAt).label}
                            </td>
                            {isAdmin && (
                              <td className="crud-table-actions">
                                <div className="inline-actions">
                                  <button
                                    type="button"
                                    className="button button-secondary"
                                    onClick={() => {
                                      setSecretForm({
                                        secretKey: secret.secretKey,
                                        value: '',
                                        description: secret.description ?? '',
                                      })
                                      setSecretFeedback(null)
                                    }}
                                  >
                                    Rotar
                                  </button>
                                  <button
                                    type="button"
                                    className="button button-quiet button-danger"
                                    disabled={deletingSecretKey === secret.secretKey}
                                    onClick={() => void handleDeleteSecret(secret.secretKey)}
                                  >
                                    {deletingSecretKey === secret.secretKey ? 'Eliminando…' : 'Eliminar secreto'}
                                  </button>
                                </div>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {totalSecretPages > 1 && (
                    <div className="pagination">
                      <span>
                        Mostrando {secretsStart + 1}–{Math.min(secretsStart + SECRETS_PER_PAGE, secretsList.length)} de {secretsList.length} secretos · Página {safeSecretsPage} de {totalSecretPages}
                      </span>
                      <div>
                        <button
                          type="button"
                          className="button button-secondary"
                          disabled={safeSecretsPage <= 1}
                          onClick={() => setSecretsPage((page) => Math.max(1, page - 1))}
                        >
                          Anterior
                        </button>
                        <button
                          type="button"
                          className="button button-secondary"
                          disabled={safeSecretsPage >= totalSecretPages}
                          onClick={() => setSecretsPage((page) => Math.min(totalSecretPages, page + 1))}
                        >
                          Siguiente
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}

              {isAdmin && (
                <form className="evaluator-form settings-subcard" onSubmit={(event) => void handleSaveSecret(event)}>
                  <h4>Agregar o rotar secreto</h4>
                  <div className="form-grid">
                    <div className="form-field">
                      <label htmlFor="secret-key">Clave del secreto</label>
                      <input
                        id="secret-key"
                        type="text"
                        required
                        placeholder="LAB_AUTH_BOOTSTRAP_KEY"
                        value={secretForm.secretKey}
                        onChange={(event) => setSecretForm((current) => ({ ...current, secretKey: event.target.value }))}
                      />
                      <small className="field-hint">Si ya existe esa clave, se rotará a una nueva versión.</small>
                    </div>

                    <div className="form-field">
                      <label htmlFor="secret-value">Valor secreto</label>
                      <div className="secret-input-wrap">
                        <input
                          id="secret-value"
                          type={showSecretValue ? 'text' : 'password'}
                          autoComplete="new-password"
                          required
                          value={secretForm.value}
                          onChange={(event) => setSecretForm((current) => ({ ...current, value: event.target.value }))}
                        />
                        <button
                          type="button"
                          className="button button-quiet"
                          aria-label={showSecretValue ? 'Ocultar valor secreto' : 'Mostrar valor secreto'}
                          aria-pressed={showSecretValue}
                          onClick={() => setShowSecretValue((current) => !current)}
                        >
                          {showSecretValue ? 'Ocultar' : 'Ver'}
                        </button>
                      </div>
                      <small className="field-hint">El campo se limpia automáticamente al guardarlo.</small>
                    </div>

                    <div className="form-field">
                      <label htmlFor="secret-description">Descripción (opcional)</label>
                      <input
                        id="secret-description"
                        type="text"
                        placeholder="Para qué usa este secreto la aplicación"
                        value={secretForm.description}
                        onChange={(event) => setSecretForm((current) => ({ ...current, description: event.target.value }))}
                      />
                    </div>
                  </div>

                  <div className="inline-actions">
                    <button type="submit" className="button button-primary" disabled={savingSecret}>
                      {savingSecret ? 'Guardando secreto…' : 'Guardar secreto'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
            </section>
          </aside>
        </div>,
        document.body,
      )}
        </div>
      )}
    </div>
  )
}
