import { useCallback } from 'react'
import { getContainers } from '../../shared/api/client'
import { useResource } from '../../shared/api/useResource'
import { ResourceMessage } from '../../shared/ui/ResourceMessage'
import { useAuth } from '../auth/AuthContext'
import { SystemIcon } from '../../shared/ui/SystemIcon'
import './containers.css'

const labels: Record<string, string> = { RUNNING: 'En ejecución', STOPPED: 'Detenido', MISSING: 'No encontrado', UNKNOWN: 'Sin observación' }
const cleanLabel = (label: string) => label.replaceAll('\u00b7', ' ')

export function ContainerDashboard() {
  const { session } = useAuth()
  const load = useCallback(() => getContainers(session!.accessToken), [session])
  const resource = useResource(load, undefined, 3_000)
  return <div className="page-stack container-dashboard">
    <div className="page-heading"><div><p className="eyebrow">Disponibilidad</p><h2>Tus servicios, de un vistazo</h2><p>Estado de los contenedores y de la base de datos compartida.</p></div><button className="button monitor-refresh" onClick={resource.reload} disabled={resource.status === 'loading'}><SystemIcon name="refresh" size={18} />Actualizar</button></div>
    {resource.status === 'error' && <p className="notice notice-error" role="alert">No se puede actualizar el monitoreo. No es posible confirmar el estado de los contenedores.</p>}
    <ResourceMessage state={resource} onRetry={resource.reload}>{snapshot => {
      const stopped = snapshot.items.filter(item => item.state === 'STOPPED' || item.state === 'MISSING')
      const unknown = snapshot.items.filter(item => item.state === 'UNKNOWN')
      return <>
        <section className="metric-grid" aria-label="Resumen de contenedores">
          <article className="metric-card summary-running"><SystemIcon name="check" /><p>En ejecución</p><strong>{snapshot.items.filter(item => item.state === 'RUNNING').length}</strong></article>
          <article className="metric-card summary-stopped"><SystemIcon name="warning" /><p>No disponibles</p><strong>{stopped.length}</strong></article>
          <article className="metric-card summary-unknown"><SystemIcon name="question" /><p>Sin observación</p><strong>{unknown.length}</strong></article>
        </section>
        <section aria-label="Avisos de disponibilidad" aria-live="polite" aria-atomic="true">
          {stopped.length > 0 && <div className="notice notice-error" role="alert"><strong>Se detectaron contenedores no disponibles</strong><p>{stopped.map(item => cleanLabel(item.label)).join(', ')}.</p></div>}
          {unknown.length > 0 && <div className="notice"><strong>No se pudo consultar el motor de contenedores</strong><p>{unknown.map(item => cleanLabel(item.label)).join(', ')}. Un estado desconocido no confirma una caída.</p></div>}
          {stopped.length === 0 && unknown.length === 0 && <div className="notice">Todos los contenedores supervisados están en ejecución.</div>}
        </section>
        <section className="container-grid" aria-label="Inventario supervisado">
          {snapshot.items.filter(item => item.kind === 'database').concat(snapshot.items.filter(item => item.kind === 'service')).map(item => <article key={item.name} className={`container-card container-${item.state.toLowerCase()} container-kind-${item.kind}`}>
            <header><span className="container-kind"><SystemIcon name={item.kind === 'database' ? 'database' : 'server'} /><span>{item.kind === 'database' ? 'Base de datos compartida' : 'Microservicio'}</span></span><span className="container-state"><SystemIcon name={item.state === 'RUNNING' ? 'check' : item.state === 'UNKNOWN' ? 'question' : 'warning'} size={16} />{labels[item.state] ?? item.state}</span></header>
            <h3>{cleanLabel(item.label)}</h3>
            {item.affectedBy.length > 0 && <p className="container-dependency">Dependencia no disponible: {item.affectedBy.map(name => cleanLabel(snapshot.items.find(target => target.name === name)?.label ?? name)).join(', ')}. El servicio puede verse afectado aunque su contenedor siga en ejecución.</p>}
            <footer><span>{item.observedAt ? `Observado a las ${new Date(item.observedAt).toLocaleTimeString()}` : 'Sin datos recientes'}</span><details><summary>Detalles</summary><code>{item.name}</code>{item.changedAt && <small>Último cambio: {new Date(item.changedAt).toLocaleString()}</small>}</details></footer>
          </article>)}
        </section>
        <p className="data-limit">Actualización automática cada 3 segundos. Se observa el estado del contenedor; estar en ejecución no garantiza la salud interna de la aplicación.</p>
      </>
    }}</ResourceMessage>
  </div>
}
