import { useState, type CSSProperties, type FormEvent } from 'react'
import {
  APP_ACCENT_COLORS,
  DEFAULT_ACCENT_COLOR,
  resolveAccentEntry,
} from '../../../shared/theme/initializeTheme'
import { IosSelect } from '../../../shared/ui/IosSelect'
import { EmptyState } from '../../../shared/ui/ResourceMessage'
import { SfIcon } from '../../../shared/ui/SfIcon'
import {
  emptyServiceRow,
  formatRatioPercent,
  SERVICES_PER_PAGE,
  slugifyName,
  type ApplicationFormDraft,
  type EditorSection,
  type ServiceRowDraft,
  type SettingsFeedback,
} from './settingsFormHelpers'

export interface ApplicationEditorProps {
  initialDraft: ApplicationFormDraft
  creatingApp: boolean
  activeSection: Exclude<EditorSection, 'secrets'>
  isAdmin: boolean
  savingApp: boolean
  appFeedback: SettingsFeedback | null
  onSectionChange: (section: Exclude<EditorSection, 'secrets'>) => void
  onSave: (draft: ApplicationFormDraft) => Promise<void>
  onCancel: () => void
  onDelete: () => Promise<void>
}

export function ApplicationEditorForm({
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
