import { useCallback, useState, type FormEvent } from 'react'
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
    prometheusBaseUrl: 'http://127.0.0.1:9090',
    scrapeIntervalSeconds: '3',
    thresholds: {
      http5xxRateThreshold: '0.01',
      latencyP95MsThreshold: '500',
      cpuUsageThreshold: '0.85',
      memoryUsageThreshold: '0.85',
      staleAfterSeconds: '15',
    },
    services: [emptyServiceRow()],
  }
}

function detailToDraft(detail: SupervisedApplicationDetail): ApplicationFormDraft {
  return {
    slug: detail.slug,
    name: detail.name,
    description: detail.description ?? '',
    environment: detail.environment,
    enabled: detail.enabled,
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
    prometheusBaseUrl: draft.prometheusBaseUrl.trim(),
    scrapeIntervalSeconds: Number(draft.scrapeIntervalSeconds),
    thresholds,
    services,
  }
}

interface ApplicationEditorProps {
  initialDraft: ApplicationFormDraft
  creatingApp: boolean
  isAdmin: boolean
  savingApp: boolean
  appFeedback: { kind: 'success' | 'error'; text: string } | null
  onSave: (draft: ApplicationFormDraft) => Promise<void>
  onCancelCreate: () => void
  onDelete: () => Promise<void>
}

function ApplicationEditorForm({
  initialDraft,
  creatingApp,
  isAdmin,
  savingApp,
  appFeedback,
  onSave,
  onCancelCreate,
  onDelete,
}: ApplicationEditorProps) {
  const [appDraft, setAppDraft] = useState<ApplicationFormDraft>(initialDraft)
  const [confirmingDeleteApp, setConfirmingDeleteApp] = useState(false)

  const updateServiceRow = (index: number, patch: Partial<ServiceRowDraft>) => {
    setAppDraft((current) => ({
      ...current,
      services: current.services.map((row, idx) => (idx === index ? { ...row, ...patch } : row)),
    }))
  }

  const addServiceRow = () => {
    setAppDraft((current) => ({
      ...current,
      services: [...current.services, emptyServiceRow()],
    }))
  }

  const removeServiceRow = (index: number) => {
    setAppDraft((current) => ({
      ...current,
      services: current.services.length > 1
        ? current.services.filter((_, idx) => idx !== index)
        : current.services,
    }))
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void onSave(appDraft)
  }

  return (
    <form className="evaluator-form" onSubmit={handleSubmit}>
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
            onChange={(event) => setAppDraft((current) => ({ ...current, slug: event.target.value }))}
          />
        </div>

        <div className="form-field">
          <label htmlFor="app-name">Nombre</label>
          <input
            id="app-name"
            type="text"
            required
            disabled={!isAdmin}
            value={appDraft.name}
            onChange={(event) => setAppDraft((current) => ({ ...current, name: event.target.value }))}
          />
        </div>

        <div className="form-field">
          <label htmlFor="app-environment">Entorno</label>
          <select
            id="app-environment"
            disabled={!isAdmin}
            value={appDraft.environment}
            onChange={(event) => setAppDraft((current) => ({
              ...current,
              environment: event.target.value as ApplicationEnvironment,
            }))}
          >
            <option value="LOCAL">LOCAL</option>
            <option value="DEVELOPMENT">DEVELOPMENT</option>
            <option value="STAGING">STAGING</option>
            <option value="PRODUCTION">PRODUCTION</option>
          </select>
        </div>

        <div className="form-field">
          <label htmlFor="app-prometheus">URL de Prometheus</label>
          <input
            id="app-prometheus"
            type="url"
            required
            disabled={!isAdmin}
            value={appDraft.prometheusBaseUrl}
            onChange={(event) => setAppDraft((current) => ({ ...current, prometheusBaseUrl: event.target.value }))}
          />
        </div>

        <div className="form-field">
          <label htmlFor="app-scrape-interval">Intervalo de recolección (s)</label>
          <input
            id="app-scrape-interval"
            type="number"
            min="1"
            required
            disabled={!isAdmin}
            value={appDraft.scrapeIntervalSeconds}
            onChange={(event) => setAppDraft((current) => ({ ...current, scrapeIntervalSeconds: event.target.value }))}
          />
        </div>

        <div className="form-field">
          <label htmlFor="app-description">Descripción</label>
          <input
            id="app-description"
            type="text"
            disabled={!isAdmin}
            value={appDraft.description}
            onChange={(event) => setAppDraft((current) => ({ ...current, description: event.target.value }))}
          />
        </div>
      </div>

      <label className="checkbox-field" htmlFor="app-enabled">
        <input
          id="app-enabled"
          type="checkbox"
          disabled={!isAdmin}
          checked={appDraft.enabled}
          onChange={(event) => setAppDraft((current) => ({ ...current, enabled: event.target.checked }))}
        />
        <span>Supervisión habilitada</span>
      </label>

      <h4>Umbrales de reglas</h4>
      <div className="form-grid">
        <div className="form-field">
          <label htmlFor="thresh-5xx">Umbral HTTP 5xx (0-1)</label>
          <input
            id="thresh-5xx"
            type="number"
            step="0.001"
            min="0"
            max="1"
            required
            disabled={!isAdmin}
            value={appDraft.thresholds.http5xxRateThreshold}
            onChange={(event) => setAppDraft((current) => ({
              ...current,
              thresholds: { ...current.thresholds, http5xxRateThreshold: event.target.value },
            }))}
          />
        </div>

        <div className="form-field">
          <label htmlFor="thresh-p95">Umbral latencia p95 (ms)</label>
          <input
            id="thresh-p95"
            type="number"
            step="1"
            min="1"
            required
            disabled={!isAdmin}
            value={appDraft.thresholds.latencyP95MsThreshold}
            onChange={(event) => setAppDraft((current) => ({
              ...current,
              thresholds: { ...current.thresholds, latencyP95MsThreshold: event.target.value },
            }))}
          />
        </div>

        <div className="form-field">
          <label htmlFor="thresh-cpu">Umbral CPU (0-1)</label>
          <input
            id="thresh-cpu"
            type="number"
            step="0.01"
            min="0"
            max="1"
            required
            disabled={!isAdmin}
            value={appDraft.thresholds.cpuUsageThreshold}
            onChange={(event) => setAppDraft((current) => ({
              ...current,
              thresholds: { ...current.thresholds, cpuUsageThreshold: event.target.value },
            }))}
          />
        </div>

        <div className="form-field">
          <label htmlFor="thresh-memory">Umbral memoria (0-1)</label>
          <input
            id="thresh-memory"
            type="number"
            step="0.01"
            min="0"
            max="1"
            required
            disabled={!isAdmin}
            value={appDraft.thresholds.memoryUsageThreshold}
            onChange={(event) => setAppDraft((current) => ({
              ...current,
              thresholds: { ...current.thresholds, memoryUsageThreshold: event.target.value },
            }))}
          />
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
            onChange={(event) => setAppDraft((current) => ({
              ...current,
              thresholds: { ...current.thresholds, staleAfterSeconds: event.target.value },
            }))}
          />
        </div>
      </div>

      <div className="matched-rule-header">
        <h4>Servicios configurados ({appDraft.services.length})</h4>
        {isAdmin && (
          <button
            type="button"
            className="button button-secondary"
            disabled={appDraft.services.length >= 20}
            onClick={addServiceRow}
          >
            Agregar servicio
          </button>
        )}
      </div>

      <div className="page-stack">
        {appDraft.services.map((service, index) => (
          <article key={`${index}-${service.serviceKey || 'new'}`} className="service-row-card">
            <div className="matched-rule-header">
              <strong>Servicio #{index + 1}</strong>
              {isAdmin && (
                <button
                  type="button"
                  className="button button-quiet"
                  disabled={appDraft.services.length <= 1}
                  onClick={() => removeServiceRow(index)}
                >
                  Quitar servicio
                </button>
              )}
            </div>

            <div className="form-grid">
              <div className="form-field">
                <label htmlFor={`svc-key-${index}`}>Clave de servicio</label>
                <input
                  id={`svc-key-${index}`}
                  type="text"
                  required
                  disabled={!isAdmin}
                  placeholder="microservices-auth"
                  value={service.serviceKey}
                  onChange={(event) => updateServiceRow(index, { serviceKey: event.target.value })}
                />
              </div>

              <div className="form-field">
                <label htmlFor={`svc-name-${index}`}>Nombre visible</label>
                <input
                  id={`svc-name-${index}`}
                  type="text"
                  required
                  disabled={!isAdmin}
                  placeholder="Auth"
                  value={service.displayName}
                  onChange={(event) => updateServiceRow(index, { displayName: event.target.value })}
                />
              </div>

              <div className="form-field">
                <label htmlFor={`svc-kind-${index}`}>Tipo</label>
                <select
                  id={`svc-kind-${index}`}
                  disabled={!isAdmin}
                  value={service.kind}
                  onChange={(event) => updateServiceRow(index, {
                    kind: event.target.value as SupervisedServiceKind,
                  })}
                >
                  <option value="SERVICE">SERVICE</option>
                  <option value="APPLICATION">APPLICATION</option>
                  <option value="DATABASE">DATABASE</option>
                </select>
              </div>

              <div className="form-field">
                <label htmlFor={`svc-url-${index}`}>URL base</label>
                <input
                  id={`svc-url-${index}`}
                  type="url"
                  required
                  disabled={!isAdmin}
                  value={service.baseUrl}
                  onChange={(event) => updateServiceRow(index, { baseUrl: event.target.value })}
                />
              </div>

              <div className="form-field">
                <label htmlFor={`svc-health-${index}`}>Ruta de salud</label>
                <input
                  id={`svc-health-${index}`}
                  type="text"
                  required
                  disabled={!isAdmin}
                  value={service.healthPath}
                  onChange={(event) => updateServiceRow(index, { healthPath: event.target.value })}
                />
              </div>

              <div className="form-field">
                <label htmlFor={`svc-metrics-${index}`}>Ruta de métricas</label>
                <input
                  id={`svc-metrics-${index}`}
                  type="text"
                  required
                  disabled={!isAdmin}
                  value={service.metricsPath}
                  onChange={(event) => updateServiceRow(index, { metricsPath: event.target.value })}
                />
              </div>

              <div className="form-field">
                <label htmlFor={`svc-deps-${index}`}>Depende de (claves por coma)</label>
                <input
                  id={`svc-deps-${index}`}
                  type="text"
                  disabled={!isAdmin}
                  placeholder="microservices-products"
                  value={service.dependsOnText}
                  onChange={(event) => updateServiceRow(index, { dependsOnText: event.target.value })}
                />
              </div>
            </div>
          </article>
        ))}
      </div>

      {appFeedback && (
        <p
          className={appFeedback.kind === 'error' ? 'field-error' : 'feedback-success'}
          role={appFeedback.kind === 'error' ? 'alert' : 'status'}
        >
          {appFeedback.text}
        </p>
      )}

      {isAdmin && (
        <div className="inline-actions">
          <button type="submit" className="button button-primary" disabled={savingApp}>
            {savingApp
              ? 'Guardando…'
              : creatingApp ? 'Crear aplicación' : 'Guardar cambios'}
          </button>

          {creatingApp ? (
            <button
              type="button"
              className="button button-secondary"
              onClick={onCancelCreate}
            >
              Cancelar
            </button>
          ) : !confirmingDeleteApp ? (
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
        </div>
      )}
    </form>
  )
}

export function SettingsPage() {
  const { session, csrfToken } = useAuth()
  const isAdmin = session?.role === 'ADMIN'

  const loadApps = useCallback(() => listApplications(session!.accessToken), [session])
  const appsResource = useResource(loadApps)

  const [selectedAppId, setSelectedAppId] = useState<string | null>(null)
  const [creatingApp, setCreatingApp] = useState(false)
  const [savingApp, setSavingApp] = useState(false)
  const [appFeedback, setAppFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)

  const [secretForm, setSecretForm] = useState<SecretFormDraft>({ secretKey: '', value: '', description: '' })
  const [savingSecret, setSavingSecret] = useState(false)
  const [deletingSecretKey, setDeletingSecretKey] = useState<string | null>(null)
  const [secretFeedback, setSecretFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)

  const appItems = appsResource.status === 'ready' ? appsResource.data.items : []
  const effectiveSelectedAppId = creatingApp
    ? null
    : (selectedAppId && appItems.some((item) => item.id === selectedAppId))
      ? selectedAppId
      : (appItems.find((item) => item.slug === 'microservices-lab')?.id ?? appItems[0]?.id ?? null)

  const loadDetail = useCallback(() => {
    if (!effectiveSelectedAppId) return Promise.resolve(null)
    return getApplication(session!.accessToken, effectiveSelectedAppId)
  }, [session, effectiveSelectedAppId])

  const detailResource = useResource(loadDetail)

  const resolveCsrf = async () => csrfToken ?? await loadCsrfToken()

  const startCreateApp = () => {
    setCreatingApp(true)
    setAppFeedback(null)
    setSecretFeedback(null)
  }

  const selectApp = (id: string) => {
    setCreatingApp(false)
    setSelectedAppId(id)
    setAppFeedback(null)
    setSecretFeedback(null)
  }

  const handleSaveApplication = async (draft: ApplicationFormDraft) => {
    if (!session || !isAdmin) return

    setSavingApp(true)
    setAppFeedback(null)
    try {
      const csrf = await resolveCsrf()
      const payload = draftToRequest(draft)
      if (creatingApp) {
        const created = await createApplication(session.accessToken, csrf, payload)
        setCreatingApp(false)
        setSelectedAppId(created.id)
        setAppFeedback({ kind: 'success', text: `Aplicación "${created.name}" creada correctamente.` })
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

  const handleDeleteApplication = async () => {
    if (!session || !isAdmin || !effectiveSelectedAppId) return

    setSavingApp(true)
    setAppFeedback(null)
    try {
      const csrf = await resolveCsrf()
      await deleteApplication(session.accessToken, csrf, effectiveSelectedAppId)
      setSelectedAppId(null)
      setAppFeedback({ kind: 'success', text: 'Aplicación eliminada correctamente.' })
      appsResource.reload()
    } catch (error) {
      setAppFeedback({ kind: 'error', text: getApiErrorMessage(error) })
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
      setSecretFeedback({
        kind: 'success',
        text: `Secreto "${saved.secretKey}" guardado (versión ${saved.keyVersion}, vista ${saved.maskedPreview}).`,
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

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Cuenta, aplicaciones y secretos</p>
          <h2>Ajustes</h2>
          <p>Configuración de aplicaciones supervisadas, umbrales de reglas y secretos cifrados.</p>
        </div>
      </div>

      <section className="detail-card">
        <h3>Cuenta actual</h3>
        <dl className="account-facts">
          <div><dt>Usuario</dt><dd>{session?.username}</dd></div>
          <div><dt>Rol</dt><dd>{session?.role}</dd></div>
          <div><dt>Identificador</dt><dd><code>{session?.userId}</code></dd></div>
        </dl>
      </section>

      {!isAdmin && (
        <p className="data-limit" role="note">
          Modo solo lectura (OPERADOR): puedes consultar aplicaciones y vistas enmascaradas de secretos, pero solo un usuario ADMIN puede crear, editar o eliminar configuraciones y secretos.
        </p>
      )}

      <section className="detail-card">
        <div className="matched-rule-header">
          <div>
            <h3>Aplicaciones supervisadas</h3>
            <p>Selecciona una aplicación para consultar o editar sus servicios, umbrales y secretos.</p>
          </div>
          {isAdmin && (
            <button type="button" className="button button-primary" onClick={startCreateApp}>
              Nueva aplicación
            </button>
          )}
        </div>

        <ResourceMessage state={appsResource} onRetry={appsResource.reload}>
          {(result) => result.items.length === 0 && !creatingApp ? (
            <EmptyState>No hay aplicaciones supervisadas configuradas.</EmptyState>
          ) : (
            <div className="app-list" role="list" aria-label="Aplicaciones configuradas">
              {result.items.map((app) => (
                <button
                  key={app.id}
                  type="button"
                  className={`app-item ${!creatingApp && effectiveSelectedAppId === app.id ? 'is-selected' : ''}`}
                  aria-pressed={!creatingApp && effectiveSelectedAppId === app.id}
                  onClick={() => selectApp(app.id)}
                >
                  <div className="matched-rule-header">
                    <strong>{app.name}</strong>
                    <span className={`state-pill ${app.enabled ? 'state-up' : 'state-unknown'}`}>
                      {app.enabled ? 'Activa' : 'Pausada'}
                    </span>
                  </div>
                  <small>
                    <code>{app.slug}</code> · {app.environment} · {app.serviceCount} servicios · {app.secretCount} secretos
                  </small>
                </button>
              ))}
            </div>
          )}
        </ResourceMessage>
      </section>

      {(creatingApp || effectiveSelectedAppId) && (
        <section className="detail-card">
          <h3>{creatingApp ? 'Crear aplicación supervisada' : 'Configuración de la aplicación'}</h3>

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

          {creatingApp ? (
            <ApplicationEditorForm
              key="create-new-app"
              initialDraft={emptyApplicationDraft()}
              creatingApp={true}
              isAdmin={isAdmin}
              savingApp={savingApp}
              appFeedback={appFeedback}
              onSave={handleSaveApplication}
              onCancelCreate={() => {
                setCreatingApp(false)
                setAppFeedback(null)
              }}
              onDelete={handleDeleteApplication}
            />
          ) : loadedDetail ? (
            <ApplicationEditorForm
              key={`${loadedDetail.id}-${loadedDetail.updatedAt}`}
              initialDraft={detailToDraft(loadedDetail)}
              creatingApp={false}
              isAdmin={isAdmin}
              savingApp={savingApp}
              appFeedback={appFeedback}
              onSave={handleSaveApplication}
              onCancelCreate={() => {
                setCreatingApp(false)
                setAppFeedback(null)
              }}
              onDelete={handleDeleteApplication}
            />
          ) : null}
        </section>
      )}

      {!creatingApp && effectiveSelectedAppId && loadedDetail && (
        <section className="detail-card">
          <div>
            <h3>Secretos de la aplicación</h3>
            <p>Los valores se cifran en servidor y solo se muestran vistas enmascaradas; nunca se exponen en texto plano.</p>
          </div>

          {loadedDetail.secrets.length === 0 ? (
            <EmptyState>Esta aplicación no tiene secretos registrados.</EmptyState>
          ) : (
            <ul className="secret-list">
              {loadedDetail.secrets.map((secret) => (
                <li key={secret.id} className="secret-row">
                  <div>
                    <strong><code>{secret.secretKey}</code></strong>
                    {secret.description && <p>{secret.description}</p>}
                    <small>
                      Vista: <code>{secret.maskedPreview}</code> · Versión {secret.keyVersion} · Actualizado {new Date(secret.updatedAt).toLocaleString()}
                    </small>
                  </div>
                  {isAdmin && (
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
                        className="button button-secondary button-danger"
                        disabled={deletingSecretKey === secret.secretKey}
                        onClick={() => void handleDeleteSecret(secret.secretKey)}
                      >
                        {deletingSecretKey === secret.secretKey ? 'Eliminando…' : 'Eliminar secreto'}
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}

          {isAdmin && (
            <form className="evaluator-form" onSubmit={(event) => void handleSaveSecret(event)}>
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
                </div>

                <div className="form-field">
                  <label htmlFor="secret-value">Valor secreto</label>
                  <input
                    id="secret-value"
                    type="password"
                    autoComplete="new-password"
                    required
                    value={secretForm.value}
                    onChange={(event) => setSecretForm((current) => ({ ...current, value: event.target.value }))}
                  />
                </div>

                <div className="form-field">
                  <label htmlFor="secret-description">Descripción (opcional)</label>
                  <input
                    id="secret-description"
                    type="text"
                    value={secretForm.description}
                    onChange={(event) => setSecretForm((current) => ({ ...current, description: event.target.value }))}
                  />
                </div>
              </div>

              {secretFeedback && (
                <p
                  className={secretFeedback.kind === 'error' ? 'field-error' : 'feedback-success'}
                  role={secretFeedback.kind === 'error' ? 'alert' : 'status'}
                >
                  {secretFeedback.text}
                </p>
              )}

              <div className="inline-actions">
                <button type="submit" className="button button-primary" disabled={savingSecret}>
                  {savingSecret ? 'Guardando secreto…' : 'Guardar secreto'}
                </button>
              </div>
            </form>
          )}
        </section>
      )}
    </div>
  )
}
