import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { RulesPage } from '../rules/RulesPage'
import { TrainingPage } from '../training/TrainingPage'
import { TrainingIntegrationsSection } from './TrainingIntegrationsSection'
import { APP_ACCENT_COLORS, DEFAULT_ACCENT_COLOR } from '../../shared/theme/initializeTheme'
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
import { useAuth } from '../auth/AuthContext'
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
  const [dirty, setDirty] = useState(false)
  const [validationNote, setValidationNote] = useState<string | null>(null)
  const [confirmingDeleteApp, setConfirmingDeleteApp] = useState(false)

  const [servicesPage, setServicesPage] = useState(1)
  const [editingServiceIndex, setEditingServiceIndex] = useState<number | null>(null)
  const [serviceForm, setServiceForm] = useState<ServiceRowDraft>(emptyServiceRow)
  const [serviceFormOpen, setServiceFormOpen] = useState(() => initialDraft.services.length === 0)
  const [serviceEditorTab, setServiceEditorTab] = useState<'connection' | 'thresholds'>('connection')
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
    setServiceEditorTab('connection')
    setServiceFormError(null)
    setServiceFormOpen(true)
  }

  const openEditServiceForm = (index: number) => {
    const target = appDraft.services[index]
    if (!target) return
    setEditingServiceIndex(index)
    setServiceForm({ ...target })
    setServiceEditorTab('connection')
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
    <form className="evaluator-form" onSubmit={handleSubmit} noValidate>
      {dirty && isAdmin && (
        <div className="settings-status-banner is-warning" role="status">
          <strong>Cambios pendientes:</strong> revisa las secciones que editaste y pulsa{' '}
          <em>{creatingApp ? 'Crear aplicación' : 'Guardar cambios'}</em> para aplicarlos en el servidor.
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
              <label htmlFor="app-slug">Slug</label>
              <input
                id="app-slug"
                type="text"
                required
                disabled={!isAdmin}
                placeholder="mi-aplicacion"
                value={appDraft.slug}
                onChange={(event) => updateDraft((current) => ({ ...current, slug: event.target.value }))}
              />
              <small className="field-hint">Minúsculas y guiones (ej. <code>billing-suite</code>).</small>
            </div>

            <div className="form-field">
              <label htmlFor="app-name">Nombre</label>
              <input
                id="app-name"
                type="text"
                required
                disabled={!isAdmin}
                placeholder="Billing Suite"
                value={appDraft.name}
                onChange={(event) => updateDraft((current) => ({ ...current, name: event.target.value }))}
              />
              <small className="field-hint">Nombre visible en HealOps.</small>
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
              <small className="field-hint">Ambiente de despliegue.</small>
            </div>

            <div className="form-field">
              <label htmlFor="app-prometheus">URL de Prometheus</label>
              <input
                id="app-prometheus"
                type="url"
                required
                disabled={!isAdmin}
                value={appDraft.prometheusBaseUrl}
                onChange={(event) => updateDraft((current) => ({ ...current, prometheusBaseUrl: event.target.value }))}
              />
              <small className="field-hint">Origen de métricas.</small>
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
              <small className="field-hint">Sincronizado con el selector global de refresco.</small>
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
                <small className="field-hint">Permitido: 1 s a 3600 s (máx. 1 h).</small>
              </div>
            )}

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
              <small className="field-hint">Opcional.</small>
            </div>

            <div className="form-field">
              <label>Color de la aplicación</label>
              <div className="app-color-swatches" role="group" aria-label="Color de la aplicación">
                {APP_ACCENT_COLORS.map((swatch) => {
                  const active = (appDraft.accentColor || DEFAULT_ACCENT_COLOR).toUpperCase() === swatch.hex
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
              <small className="field-hint">Tema global de esta app.</small>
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
      )}

      {activeSection === 'thresholds' && (
        <div className="settings-section-panel">
          <div className="settings-liquid-grid">
            <article className="fire-diagnosis-card">
              <div className="fire-chart-head">
                <span className="health-icon-badge" aria-hidden="true"><SfIcon name="bolt" size={14} /></span>
                <div>
                  <h5>Rendimiento y errores</h5>
                  <span className="fire-chart-sub">Límites deterministas de respuesta HTTP</span>
                </div>
              </div>
              <div className="form-grid settings-card-grid">
                <div className="form-field">
                  <label htmlFor="thresh-p95">Latencia p95 (ms)</label>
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
                  <small className="field-hint">Degradado &gt; <strong>{appDraft.thresholds.latencyP95MsThreshold || '0'} ms</strong>.</small>
                </div>

                <div className="form-field">
                  <label htmlFor="thresh-5xx">HTTP 5xx (0-1)</label>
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
                  <small className="field-hint">Alerta &gt; <strong>{formatRatioPercent(appDraft.thresholds.http5xxRateThreshold)}</strong>.</small>
                </div>
              </div>
            </article>

            <article className="fire-diagnosis-card">
              <div className="fire-chart-head">
                <span className="health-icon-badge" aria-hidden="true"><SfIcon name="cpu" size={14} /></span>
                <div>
                  <h5>Recursos de cómputo</h5>
                  <span className="fire-chart-sub">Umbrales de saturación en CPU y memoria</span>
                </div>
              </div>
              <div className="form-grid settings-card-grid">
                <div className="form-field">
                  <label htmlFor="thresh-cpu">CPU (0-1)</label>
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
                  <small className="field-hint">Saturación &gt; <strong>{formatRatioPercent(appDraft.thresholds.cpuUsageThreshold)}</strong>.</small>
                </div>

                <div className="form-field">
                  <label htmlFor="thresh-memory">Memoria (0-1)</label>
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
                  <small className="field-hint">Saturación &gt; <strong>{formatRatioPercent(appDraft.thresholds.memoryUsageThreshold)}</strong>.</small>
                </div>
              </div>
            </article>

            <article className="fire-diagnosis-card">
              <div className="fire-chart-head">
                <span className="health-icon-badge" aria-hidden="true"><SfIcon name="clock" size={14} /></span>
                <div>
                  <h5>Telemetría y obsolescencia</h5>
                  <span className="fire-chart-sub">Vigencia máxima de muestras recibidas</span>
                </div>
              </div>
              <div className="form-field">
                <label htmlFor="thresh-stale">Obsolescencia (s)</label>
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
                <small className="field-hint">Sin muestras nuevas durante más de <strong>{appDraft.thresholds.staleAfterSeconds || '0'} s</strong> se marca telemetría obsoleta.</small>
              </div>
            </article>
          </div>
        </div>
      )}

      {activeSection === 'services' && (
        <div className="settings-section-panel">
          <div className="matched-rule-header">
            <p className="settings-helper">
              Endpoints de salud, métricas y dependencias entre servicios de esta aplicación.
            </p>
            {isAdmin && (
              <button
                type="button"
                className="button button-secondary"
                disabled={appDraft.services.length >= 20}
                onClick={openNewServiceForm}
              >
                + Agregar servicio
              </button>
            )}
          </div>

          {appDraft.services.length === 0 ? (
            <EmptyState>
              Aún no hay servicios agregados. Agrega al menos uno para poder guardar la aplicación.
            </EmptyState>
          ) : (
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
            </>
          )}

          {isAdmin && serviceFormOpen && (
            <div className="settings-subcard fire-diagnosis-card">
              <div className="matched-rule-header">
                <div>
                  <h4>{editingServiceIndex === null ? 'Nuevo servicio' : `Configuración de ${serviceForm.displayName || serviceForm.serviceKey}`}</h4>
                  <p className="fire-diagnosis-source">Gestiona conexión, rutas de telemetría y umbrales deterministas desde aquí.</p>
                </div>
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
              </div>

              <div className="fire-advice-subnav">
                <div className="ios-segmented-control ios-segmented-control-sub" role="tablist" aria-label="Subsecciones del servicio">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={serviceEditorTab === 'connection'}
                    className={`ios-segment${serviceEditorTab === 'connection' ? ' is-active' : ''}`}
                    onClick={() => setServiceEditorTab('connection')}
                  >
                    <SfIcon name="server" size={13} />
                    <span>Conexión y rutas</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={serviceEditorTab === 'thresholds'}
                    className={`ios-segment${serviceEditorTab === 'thresholds' ? ' is-active' : ''}`}
                    onClick={() => setServiceEditorTab('thresholds')}
                  >
                    <SfIcon name="sliders" size={13} />
                    <span>Umbrales</span>
                  </button>
                </div>
              </div>

              {serviceEditorTab === 'connection' && (
                <div className="form-grid section-fade-in">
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
                    <label htmlFor="svc-deps">Depende de (claves por coma)</label>
                    <input
                      id="svc-deps"
                      type="text"
                      placeholder="microservices-products"
                      value={serviceForm.dependsOnText}
                      onChange={(event) => setServiceForm((current) => ({ ...current, dependsOnText: event.target.value }))}
                    />
                  </div>
                </div>
              )}

              {serviceEditorTab === 'thresholds' && (
                <div className="settings-liquid-grid settings-liquid-grid-2 section-fade-in">
                  <div className="fire-resource-cell settings-threshold-box">
                    <span>Rendimiento y errores</span>
                    <div className="form-grid settings-card-grid">
                      <div className="form-field">
                        <label htmlFor="svc-thresh-p95">Latencia p95 (ms)</label>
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
                      <div className="form-field">
                        <label htmlFor="svc-thresh-5xx">HTTP 5xx (0-1)</label>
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
                    </div>
                  </div>

                  <div className="fire-resource-cell settings-threshold-box">
                    <span>Recursos y telemetría</span>
                    <div className="form-grid settings-card-grid">
                      <div className="form-field">
                        <label htmlFor="svc-thresh-cpu">CPU (0-1)</label>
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
                      <div className="form-field">
                        <label htmlFor="svc-thresh-mem">Memoria (0-1)</label>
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
                      <div className="form-field">
                        <label htmlFor="svc-thresh-stale">Obsolescencia (s)</label>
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
                </div>
              )}

              {serviceFormError && <p className="field-error" role="alert">{serviceFormError}</p>}

              <div className="inline-actions">
                <button type="button" className="button button-primary" onClick={commitServiceForm}>
                  {editingServiceIndex === null ? 'Añadir a la lista' : 'Aplicar cambios al servicio'}
                </button>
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
              </div>
            </div>
          )}
        </div>
      )}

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
  const isAdmin = session?.role === 'ADMIN'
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

  // viewMode: 'list' shows only the clean CRUD table; 'create' or 'edit' shows the focused sectioned workspace.
  const [searchParams, setSearchParams] = useSearchParams()
  const [settingsTab, setSettingsTab] = useState<'apps' | 'api' | 'training' | 'drive' | 'rules'>(() => {
    const t = searchParams.get('tab')
    if (t === 'training') return 'training'
    if (t === 'rules') return 'rules'
    if (t === 'drive') return 'drive'
    if (t === 'api') return 'api'
    return 'apps'
  })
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

  const totals = useMemo(() => ({
    apps: appItems.length,
    activeApps: appItems.filter((item) => item.enabled).length,
    services: appItems.reduce((sum, item) => sum + item.serviceCount, 0),
    secrets: appItems.reduce((sum, item) => sum + item.secretCount, 0),
  }), [appItems])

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

  const openList = () => {
    setViewMode('list')
    setSelectedAppId(null)
    setActiveSection('general')
    setAppFeedback(null)
    setSecretFeedback(null)
    setConfirmDeleteRowId(null)
  }

  const startCreateApp = () => {
    setSettingsTab('apps')
    setViewMode('create')
    setSelectedAppId(null)
    setActiveSection('general')
    setAppFeedback(null)
    setListFeedback(null)
    setSecretFeedback(null)
    setConfirmDeleteRowId(null)
  }

  const openAppWorkspace = (id: string, section: EditorSection = 'general') => {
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
  const effectiveEditorSection: EditorSection = creatingApp && activeSection === 'secrets'
    ? 'general'
    : activeSection

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <h2>
            {viewMode === 'list'
              ? (settingsTab === 'api' ? 'Documentación de la API' : 'Aplicaciones')
              : creatingApp
                ? 'Nueva aplicación'
                : (loadedDetail?.name ?? 'Aplicación')}
          </h2>
          <p>
            {viewMode === 'list'
              ? (settingsTab === 'api'
                  ? 'Contratos, métricas esperadas y plantillas listas para conectar cualquier servicio.'
                  : 'Supervisa tus aplicaciones, servicios y secretos cifrados.')
              : creatingApp
                ? 'Completa los datos generales, umbrales y al menos un servicio.'
                : loadedDetail
                  ? `${loadedDetail.slug} (${loadedDetail.environment})`
                  : 'Configuración por secciones.'}
          </p>
        </div>
        <div className="inline-actions">
          {viewMode === 'list' && settingsTab === 'apps' && isAdmin && (
            <button type="button" className="button button-primary profile-save-btn" onClick={startCreateApp}>
              + Nueva aplicación
            </button>
          )}
          {viewMode !== 'list' && (
            <button type="button" className="button button-secondary back-pill-btn" onClick={openList}>
              <SfIcon name="chevronLeft" size={15} />
              <span>Volver</span>
            </button>
          )}
        </div>
      </div>

      {initialSkeleton ? (
        <SettingsSkeleton label="Cargando aplicaciones…" />
      ) : (
        <div className="meta-settings-grid section-fade-in">
          <aside className="meta-settings-rail" aria-label="Navegación de ajustes">
            <button
              type="button"
              className="meta-account-hero"
              onClick={() => {
                setViewMode('list')
                setSettingsTab('apps')
              }}
            >
              <span className="meta-hero-orb" aria-hidden="true">
                <SfIcon name="healopsMark" size={18} />
              </span>
              <span className="meta-hero-copy">
                <strong>Centro de ajustes</strong>
                <small>{totals.activeApps} activas, {totals.services} servicios</small>
              </span>
              <SfIcon name="chevronLeft" size={14} className="meta-row-chevron" />
            </button>

            <nav className="meta-menu-card" aria-label="Subsecciones de ajustes">
              <button
                type="button"
                aria-current={viewMode === 'list' && settingsTab === 'apps' ? 'page' : undefined}
                className={`meta-menu-row${viewMode === 'list' && settingsTab === 'apps' ? ' is-active' : ''}`}
                onClick={() => {
                  setViewMode('list')
                  setSettingsTab('apps')
                }}
              >
                <span className="meta-row-icon" aria-hidden="true"><SfIcon name="server" size={16} /></span>
                <span className="meta-row-copy">
                  <strong>Aplicaciones</strong>
                  <small>Servicios, umbrales y secretos</small>
                </span>
                <SfIcon name="chevronLeft" size={14} className="meta-row-chevron" />
              </button>

              <button
                type="button"
                aria-current={viewMode === 'list' && settingsTab === 'training' ? 'page' : undefined}
                className={`meta-menu-row${viewMode === 'list' && settingsTab === 'training' ? ' is-active' : ''}`}
                onClick={() => {
                  setViewMode('list')
                  setSettingsTab('training')
                }}
              >
                <span className="meta-row-icon" aria-hidden="true"><SfIcon name="cpu" size={16} /></span>
                <span className="meta-row-copy">
                  <strong>Modelo IA</strong>
                  <small>Entrenamiento ONNX y métricas</small>
                </span>
                <SfIcon name="chevronLeft" size={14} className="meta-row-chevron" />
              </button>

              <button
                type="button"
                aria-current={viewMode === 'list' && settingsTab === 'rules' ? 'page' : undefined}
                className={`meta-menu-row${viewMode === 'list' && settingsTab === 'rules' ? ' is-active' : ''}`}
                onClick={() => {
                  setViewMode('list')
                  setSettingsTab('rules')
                }}
              >
                <span className="meta-row-icon" aria-hidden="true"><SfIcon name="sliders" size={16} /></span>
                <span className="meta-row-copy">
                  <strong>Reglas</strong>
                  <small>Motor determinista y pruebas</small>
                </span>
                <SfIcon name="chevronLeft" size={14} className="meta-row-chevron" />
              </button>

              <button
                type="button"
                aria-current={viewMode === 'list' && settingsTab === 'drive' ? 'page' : undefined}
                className={`meta-menu-row${viewMode === 'list' && settingsTab === 'drive' ? ' is-active' : ''}`}
                onClick={() => {
                  setViewMode('list')
                  setSettingsTab('drive')
                }}
              >
                <span className="meta-row-icon" aria-hidden="true"><SfIcon name="waveform" size={16} /></span>
                <span className="meta-row-copy">
                  <strong>Google Drive</strong>
                  <small>Sincronización con Colab</small>
                </span>
                <SfIcon name="chevronLeft" size={14} className="meta-row-chevron" />
              </button>

              <button
                type="button"
                aria-current={viewMode === 'list' && settingsTab === 'api' ? 'page' : undefined}
                className={`meta-menu-row${viewMode === 'list' && settingsTab === 'api' ? ' is-active' : ''}`}
                onClick={() => {
                  setViewMode('list')
                  setSettingsTab('api')
                }}
              >
                <span className="meta-row-icon" aria-hidden="true"><SfIcon name="bolt" size={16} /></span>
                <span className="meta-row-copy">
                  <strong>Documentación API</strong>
                  <small>Contratos y endpoints</small>
                </span>
                <SfIcon name="chevronLeft" size={14} className="meta-row-chevron" />
              </button>
            </nav>

            {isAdmin && (
              <button
                type="button"
                className="meta-action-card"
                onClick={startCreateApp}
              >
                <span className="meta-row-icon" aria-hidden="true"><SfIcon name="plus" size={16} /></span>
                <span className="meta-row-copy">
                  <strong>Nueva aplicación</strong>
                  <small>Registrar microservicios</small>
                </span>
                <SfIcon name="chevronLeft" size={14} className="meta-row-chevron" />
              </button>
            )}
          </aside>

          <div className="meta-settings-content">
          {!isAdmin && settingsTab === 'apps' && (
            <p className="data-limit" role="note">
              Modo solo lectura (OPERADOR): solo un usuario ADMIN puede crear, editar o eliminar configuraciones y secretos.
            </p>
          )}

          {viewMode === 'list' && settingsTab === 'api' && (
            <ApiIntegrationGuide onStartCreateApp={startCreateApp} isAdmin={isAdmin} />
          )}

          {viewMode === 'list' && settingsTab === 'training' && (
            <div className="settings-training-stack">
              <TrainingPage />
            </div>
          )}

          {viewMode === 'list' && settingsTab === 'rules' && (
            <RulesPage embedded />
          )}

          {viewMode === 'list' && settingsTab === 'drive' && (
            <TrainingIntegrationsSection isAdmin={isAdmin} />
          )}

          {viewMode === 'list' && settingsTab === 'apps' && (
            <>
              <section className="health-section" aria-label="Resumen de aplicaciones">
                <div className="metric-grid">
                  <article className="metric-card health-card health-tone-accent">
                    <div className="health-card-top">
                      <span className="health-icon-badge" aria-hidden="true"><SfIcon name="server" size={15} /></span>
                      <p>Aplicaciones activas</p>
                    </div>
                    <strong className="health-value"><span>{totals.activeApps} / {totals.apps}</span></strong>
                  </article>
                  <article className="metric-card health-card health-tone-accent">
                    <div className="health-card-top">
                      <span className="health-icon-badge" aria-hidden="true"><SfIcon name="sliders" size={15} /></span>
                      <p>Servicios registrados</p>
                    </div>
                    <strong className="health-value"><span>{totals.services}</span></strong>
                  </article>
                  <article className="metric-card health-card health-tone-accent">
                    <div className="health-card-top">
                      <span className="health-icon-badge" aria-hidden="true"><SfIcon name="lock" size={15} /></span>
                      <p>Secretos cifrados</p>
                    </div>
                    <strong className="health-value"><span>{totals.secrets}</span></strong>
                  </article>
                </div>
              </section>

          <section className="page-stack">
            {listFeedback && (
              <p
                className={listFeedback.kind === 'error' ? 'field-error' : 'feedback-success'}
                role={listFeedback.kind === 'error' ? 'alert' : 'status'}
              >
                {listFeedback.text}
              </p>
            )}

            <div className="crud-toolbar">
              <span className="crud-search-wrap">
                <SfIcon name="sliders" size={14} className="navbar-app-icon" />
                <input
                  className="glass-input"
                  type="search"
                  aria-label="Buscar aplicación"
                  placeholder="Buscar por nombre, slug o entorno…"
                  value={appQuery}
                  onChange={(event) => {
                    setAppQuery(event.target.value)
                    setAppsPage(1)
                  }}
                />
              </span>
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
                  <div className="crud-table-wrap">
                    <table className="crud-table" aria-label="Aplicaciones configuradas">
                      <thead>
                        <tr>
                          <th><span className="th-icon-label"><SfIcon name="server" size={13} /> Aplicación</span></th>
                          <th><span className="th-icon-label"><SfIcon name="sliders" size={13} /> Entorno</span></th>
                          <th><span className="th-icon-label"><SfIcon name="shieldCheck" size={13} /> Estado</span></th>
                          <th><span className="th-icon-label"><SfIcon name="waveform" size={13} /> Servicios</span></th>
                          <th><span className="th-icon-label"><SfIcon name="lock" size={13} /> Secretos</span></th>
                          <th><span className="th-icon-label"><SfIcon name="clock" size={13} /> Actualizada</span></th>
                          <th>Acciones</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pagedApps.map((app) => (
                          <tr key={app.id}>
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
                              <span className="crud-count-pill">
                                <SfIcon name="waveform" size={12} className="service-metric-icon" />
                                {app.serviceCount}
                              </span>
                            </td>
                            <td>
                              <span className="crud-count-pill">
                                <SfIcon name="lock" size={12} className="service-metric-icon" />
                                {app.secretCount}
                              </span>
                            </td>
                            <td className="crud-date">{new Date(app.updatedAt).toLocaleString()}</td>
                            <td className="crud-table-actions">
                              <div className="crud-icon-actions">
                                <button
                                  type="button"
                                  className="crud-icon-btn is-primary"
                                  aria-label={isAdmin ? 'Configurar' : 'Ver'}
                                  title={isAdmin ? 'Configurar aplicación' : 'Ver aplicación'}
                                  onClick={() => openAppWorkspace(app.id, 'general')}
                                >
                                  <SfIcon name={isAdmin ? 'gear' : 'eye'} size={15} />
                                </button>
                                <button
                                  type="button"
                                  className="crud-icon-btn"
                                  aria-label={`Secretos (${app.secretCount})`}
                                  title={`Secretos (${app.secretCount})`}
                                  onClick={() => openAppWorkspace(app.id, 'secrets')}
                                >
                                  <SfIcon name="lock" size={14} />
                                </button>
                                {isAdmin && (
                                  confirmDeleteRowId === app.id ? (
                                    <>
                                      <button
                                        type="button"
                                        className="crud-icon-btn is-danger-solid"
                                        aria-label="Confirmar"
                                        title="Confirmar eliminación"
                                        disabled={savingApp}
                                        onClick={() => void handleDeleteApplicationById(app.id)}
                                      >
                                        <SfIcon name="checkmark" size={14} />
                                      </button>
                                      <button
                                        type="button"
                                        className="crud-icon-btn"
                                        aria-label="Cancelar"
                                        title="Cancelar"
                                        disabled={savingApp}
                                        onClick={() => setConfirmDeleteRowId(null)}
                                      >
                                        <SfIcon name="chevronLeft" size={14} />
                                      </button>
                                    </>
                                  ) : (
                                    <button
                                      type="button"
                                      className="crud-icon-btn is-danger"
                                      aria-label="Eliminar"
                                      title="Eliminar aplicación"
                                      disabled={savingApp}
                                      onClick={() => setConfirmDeleteRowId(app.id)}
                                    >
                                      <SfIcon name="trash" size={14} />
                                    </button>
                                  )
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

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
                </>
              )}
            </ResourceMessage>
          </section>
        </>
      )}

      {viewMode !== 'list' && (
        <section className="detail-card">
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
                            <td className="crud-date">{new Date(secret.updatedAt).toLocaleString()}</td>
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
      )}
          </div>
        </div>
      )}
    </div>
  )
}
