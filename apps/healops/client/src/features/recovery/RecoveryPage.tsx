import { useCallback, useRef, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { isAdminOrDev, useAuth } from '../auth/AuthContext'
import { useResource } from '../../shared/api/useResource'
import { ApiError } from '../../shared/api/client'
import { ResourceMessage } from '../../shared/ui/ResourceMessage'
import { SystemIcon } from '../../shared/ui/SystemIcon'
import { approveRecovery, getRecovery, savePolicy, type RecoveryPolicy, type RecoverySnapshot, type IncidentState, type AttemptState } from './api'
import './recovery.css'
import { RecoveryCharts } from './RecoveryCharts'
import { LoadingSkeleton } from '../../shared/ui/LoadingSkeleton'

const names: Record<string,string> = { auth: 'Auth', products: 'Products', orders: 'Orders' }
const incidentLabels: Record<IncidentState,string> = { PENDING: 'Pendiente de aprobación', BLOCKED: 'En espera', RECOVERING: 'Reiniciando', VERIFYING: 'Verificando', FAILED: 'Verificación fallida', EXHAUSTED: 'Límite alcanzado', REVIEW: 'Revisión necesaria', RESOLVED: 'Resuelto', REPLACED: 'Contenedor reemplazado' }
const attemptLabels: Record<AttemptState,string> = { RESERVED: 'Autorizado', VERIFYING: 'Verificando', SUCCEEDED: 'Recuperado', FAILED: 'Fallido', SKIPPED: 'No ejecutado', UNKNOWN: 'Resultado desconocido' }
const reasons: Record<string,string> = {
  RECOVERY_DISABLED: 'Recuperación desactivada', POLICY_DISABLED: 'Política pausada', TARGET_HEALTHY: 'Servicio disponible', DEPENDENCY_UNAVAILABLE: 'Dependencia no disponible', OBSERVATION_UNAVAILABLE: 'Estado no disponible', TARGET_NOT_CONFIGURED: 'Servicio sin configurar', DATABASE_NOT_CONFIGURED: 'Base de datos sin configurar', TARGET_NOT_OWNED: 'Contenedor fuera de alcance', ATTEMPT_LIMIT_REACHED: 'Límite de intentos alcanzado', HOURLY_LIMIT_REACHED: 'Límite horario alcanzado', COOLDOWN_ACTIVE: 'En periodo de espera', INSUFFICIENT_EVIDENCE: 'Esperando confirmación del fallo', OUTCOME_UNKNOWN: 'Resultado desconocido', VERIFICATION_TIMEOUT: 'Tiempo de verificación agotado', ACTION_IN_PROGRESS: 'Hay una recuperación en curso', POLICY_CONFLICT: 'La política cambió. Actualiza la vista.', POLICY_OR_TARGET_CHANGED: 'La política o el contenedor cambió', TARGET_CHANGED: 'El contenedor cambió', INVALID_POLICY: 'Revisa los límites de la política', INCIDENT_NOT_FOUND: 'El incidente ya no está activo', RECOVERY_STORAGE_UNAVAILABLE: 'Auditoría no disponible', ADMIN_REQUIRED: 'Requiere administrador', READY: 'Reinicio propuesto', APPROVED: 'Reinicio autorizado', ACKNOWLEDGED: 'Esperando comprobaciones de salud', RECOVERY_VERIFIED: 'Disponibilidad verificada', EXTERNAL_RECOVERY: 'Disponibilidad restablecida', CONTAINER_REPLACED: 'Contenedor reemplazado',
}
const reasonText = (code: string) => reasons[code] ?? 'No se pudo completar la operación'
const date = (timestamp: number) => new Date(timestamp).toLocaleString()

function PolicyCard({ policy, disabled, token, csrf, onSaved }: { policy: RecoveryPolicy; disabled: boolean; token: string; csrf: string | null; onSaved: () => void }) {
  const [draft, setDraft] = useState(policy)
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!csrf) { setMessage('Sesión no disponible'); return }
    setPending(true)
    setMessage(null)
    try { await savePolicy(token, draft, csrf); onSaved() }
    catch (error) { setMessage(error instanceof ApiError ? reasonText(error.code) : 'Sin conexión') }
    finally { setPending(false) }
  }
  return <form className="operation-card recovery-policy" onSubmit={event => void submit(event)}>
    <header><h4><SystemIcon name="server" />{names[policy.service] ?? policy.service}</h4><label className="recovery-switch"><input type="checkbox" checked={draft.enabled} disabled={disabled || pending} aria-label={`Política de ${names[policy.service]}`} onChange={event => setDraft({ ...draft, enabled: event.target.checked })} /><span>{draft.enabled ? 'Activa' : 'Pausada'}</span></label></header>
    <fieldset disabled={disabled || pending}><legend className="sr-only">Límites de {names[policy.service]}</legend>
      <label>Fallos<input type="number" min="3" max="12" required value={draft.failures} onChange={event => setDraft({ ...draft, failures: Number(event.target.value) })} /></label>
      <label>Intentos<input type="number" min="1" max="3" required value={draft.maxAttempts} onChange={event => setDraft({ ...draft, maxAttempts: Number(event.target.value) })} /></label>
      <label>Espera (s)<input type="number" min="60" max="3600" required value={draft.cooldownSeconds} onChange={event => setDraft({ ...draft, cooldownSeconds: Number(event.target.value) })} /></label>
    </fieldset>
    {!disabled ? <button className="button" type="submit" disabled={pending || JSON.stringify(draft) === JSON.stringify(policy)}><SystemIcon name="check" size={17} />{pending ? 'Guardando' : 'Guardar'}</button> : null}
    {message ? <p role="alert" className="recovery-message">{message}</p> : null}
  </form>
}

function RecoveryContent({ data, token, csrf, administrator, reload }: { data: RecoverySnapshot; token: string; csrf: string | null; administrator: boolean; reload: () => void }) {
  const [params] = useSearchParams()
  const view = ['policies', 'incidents', 'history'].includes(params.get('view') ?? '') ? params.get('view') : 'analysis'
  const [pending, setPending] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const requests = useRef(new Map<string,string>())
  const active = data.incidents.filter(i => i.state !== 'RESOLVED' && i.state !== 'REPLACED')
  const history = data.incidents.flatMap(incident => incident.attempts.map(attempt => ({ ...attempt, incidentId: incident.id, service: incident.service }))).sort((a,b) => b.startedAt - a.startedAt)
  const busy = history.some(attempt => ['RESERVED','VERIFYING','UNKNOWN'].includes(attempt.state) && active.some(i => i.id === attempt.incidentId))
  const available = data.mode === 'manual' && data.storageAvailable && data.observerAvailable && csrf !== null
  const approve = async (id: string, attemptCount: number) => {
    if (!csrf) { setMessage('Sesión no disponible'); return }
    setMessage(null)
    setPending(id)
    const key = `${id}:${attemptCount}`
    const requestId = requests.current.get(key) ?? crypto.randomUUID()
    requests.current.set(key, requestId)
    try { await approveRecovery(token, id, requestId, csrf); reload() }
    catch (error) { setMessage(error instanceof ApiError ? reasonText(error.code) : 'Sin conexión') }
    finally { setPending(null) }
  }
  return <>
    {view === 'analysis' && <div className="recovery-summary" aria-label="Resumen de recuperación">
      <article className="operation-card"><SystemIcon name="warning" /><span>Incidentes</span><strong>{active.length}</strong></article>
      <article className="operation-card"><SystemIcon name="refresh" /><span>En curso</span><strong>{history.filter(a => a.state === 'RESERVED' || a.state === 'VERIFYING').length}</strong></article>
      <article className="operation-card"><SystemIcon name="check" /><span>Verificadas</span><strong>{history.filter(a => a.state === 'SUCCEEDED').length}</strong></article>
    </div>}
    {!data.storageAvailable || !data.observerAvailable ? <div className="operation-card recovery-alert" role="status"><SystemIcon name="warning" />{!data.storageAvailable ? 'Auditoría no disponible' : 'Estado no disponible'}</div> : null}
    {view === 'analysis' && <><RecoveryCharts data={data} />
    <section className="operation-card"><h3 className="operation-title"><SystemIcon name="server" />Servicios</h3><div className="recovery-services">{data.services.map(service => <div key={service.service}><SystemIcon name={service.state === 'HEALTHY' ? 'check' : service.state === 'UNKNOWN' ? 'question' : 'warning'} /><div><strong>{names[service.service]}</strong><span>{({ HEALTHY: 'Disponible', FAILED: 'No disponible', STARTING: 'Iniciando', UNKNOWN: 'Sin datos' })[service.state]}</span>{service.blockedBy.length > 0 ? <small>Dependencia: {service.blockedBy.map(reason => reasons[reason] ?? reason).join(', ')}</small> : null}</div></div>)}</div></section></>}
    {view === 'policies' && <section aria-labelledby="recovery-policies-heading"><header className="recovery-section-heading"><h3 id="recovery-policies-heading"><SystemIcon name="shield" />Políticas</h3><span>Manual</span></header><div className="recovery-policy-grid">{data.policies.map(policy => <PolicyCard key={`${policy.service}:${policy.version}`} policy={policy} disabled={!administrator || !data.storageAvailable || !csrf} token={token} csrf={csrf} onSaved={reload} />)}</div><div className="recovery-limits"><span><SystemIcon name="lock" size={16} />{data.hourlyLimit} autorizaciones por hora y servicio</span><span><SystemIcon name="check" size={16} />3 comprobaciones de salud</span><span>Verificación: {data.verificationSeconds} s</span></div></section>}
    {view === 'incidents' && <section aria-labelledby="active-recoveries-heading"><header className="recovery-section-heading"><h3 id="active-recoveries-heading"><SystemIcon name="bell" />Incidentes activos</h3></header>
      {message ? <p className="recovery-message" role="alert">{message}</p> : null}
      {active.length === 0 ? <div className="operation-card recovery-empty"><SystemIcon name="check" />Sin incidentes</div> : <div className="recovery-incidents">{active.map(incident => <article className="operation-card" key={incident.id}><header className="recovery-incident-heading"><h4><SystemIcon name="warning" />{names[incident.service]}</h4><span>{incidentLabels[incident.state]}</span></header><p>{reasonText(incident.reason)}</p><div className="recovery-evidence"><span>{incident.failedChecks} fallos consecutivos</span><span>{incident.attempts.length} intentos autorizados</span><time dateTime={new Date(incident.detectedAt).toISOString()}>{date(incident.detectedAt)}</time></div>{administrator && incident.state === 'PENDING' ? <button className="button" type="button" disabled={!available || busy || pending !== null} onClick={() => void approve(incident.id, incident.attempts.length)}><SystemIcon name="refresh" size={17} />{pending === incident.id ? 'Autorizando' : incident.attempts.length > 0 ? 'Aprobar nuevo intento' : 'Aprobar y reiniciar'}</button> : null}</article>)}</div>}
    </section>}
    {view === 'history' && <section className="operation-card" aria-labelledby="recovery-history-heading"><h3 id="recovery-history-heading" className="operation-title"><SystemIcon name="workflow" />Historial</h3>
      {history.length === 0 ? <div className="recovery-empty"><SystemIcon name="workflow" />Sin recuperaciones</div> : <div className="recovery-table-scroll"><table className="recovery-table"><thead><tr><th>Servicio</th><th>Acción</th><th>Resultado</th><th>Aprobado por</th><th>Duración</th><th>Fecha</th></tr></thead><tbody>{history.slice(0,50).map(attempt => <tr key={attempt.id}><th scope="row">{names[attempt.service]}</th><td>Reinicio</td><td>{attemptLabels[attempt.state]}<small>{reasonText(attempt.result)}</small></td><td>{attempt.approvedBy}</td><td>{attempt.finishedAt === null ? 'En curso' : `${Math.max(0, Math.round((attempt.finishedAt-attempt.startedAt)/1000))} s`}</td><td>{date(attempt.startedAt)}</td></tr>)}</tbody></table></div>}
    </section>}
  </>
}

export function RecoveryPage() {
  const { session, csrfToken } = useAuth()
  const [params] = useSearchParams()
  const skeleton = <LoadingSkeleton layout={!params.get('view') || params.get('view') === 'analysis' ? 'recovery' : 'panel'} />
  const load = useCallback(() => getRecovery(session!.accessToken), [session])
  const resource = useResource(load, undefined, 5_000)
  return <div className="page-stack operations-page recovery-page"><header className="page-heading"><h2>Autorrecuperación</h2><div className="recovery-page-actions"><span className="recovery-mode"><SystemIcon name="lock" size={16} />{resource.data?.mode === 'manual' ? 'Manual' : resource.data ? 'Desactivada' : 'Conectando'}</span><button className="button" type="button" disabled={resource.status === 'loading'} onClick={resource.reload}><SystemIcon name="refresh" size={18} />Actualizar</button></div></header><ResourceMessage state={resource} onRetry={resource.reload} skeleton={skeleton}>{data => <RecoveryContent data={data} token={session!.accessToken} csrf={csrfToken} administrator={isAdminOrDev(session?.role)} reload={resource.reload} />}</ResourceMessage></div>
}
