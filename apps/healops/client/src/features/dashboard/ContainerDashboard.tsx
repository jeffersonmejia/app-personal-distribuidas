import { useCallback } from 'react'
import { useSearchParams } from 'react-router'
import { getContainers } from '../../shared/api/client'
import { useResource } from '../../shared/api/useResource'
import { ResourceMessage } from '../../shared/ui/ResourceMessage'
import { useAuth } from '../auth/AuthContext'
import { SystemIcon } from '../../shared/ui/SystemIcon'
import { LoadingSkeleton } from '../../shared/ui/LoadingSkeleton'
import { ContainerMetadata } from './ContainerMetadata'
import './containers.css'

const labels: Record<string, string> = { RUNNING: 'En ejecución', STOPPED: 'Detenido', MISSING: 'No encontrado', UNKNOWN: 'Sin observación' }
const cleanLabel = (label: string) => label.replaceAll('\u00b7', ' ')

export function ContainerDashboard() {
  const { session } = useAuth()
  const [params] = useSearchParams()
  const view = ['inventory', 'services', 'database'].includes(params.get('view') ?? '') ? 'inventory' : 'summary'
  const load = useCallback(() => getContainers(session!.accessToken), [session])
  const resource = useResource(load, undefined, 3_000)
  return <div className="page-stack container-dashboard">
    <div className="page-heading"><h2>Servicios</h2><button className="button monitor-refresh" onClick={resource.reload} disabled={resource.status === 'loading'}><SystemIcon name="refresh" size={18} />Actualizar</button></div>
    {resource.status === 'error' && <p className="notice notice-error" role="alert">No se puede actualizar el monitoreo. No es posible confirmar el estado de los contenedores.</p>}
    <ResourceMessage state={resource} onRetry={resource.reload} skeleton={<LoadingSkeleton layout={view === 'summary' ? 'services' : 'dashboard'} />}>{snapshot => {
      const stopped = snapshot.items.filter(item => item.state === 'STOPPED' || item.state === 'MISSING')
      const unknown = snapshot.items.filter(item => item.state === 'UNKNOWN')
      return <>
        {view === 'summary' && <><section className="metric-grid" aria-label="Resumen de contenedores">
          <article className="metric-card summary-running"><SystemIcon name="check" /><p>En ejecución</p><strong>{snapshot.items.filter(item => item.state === 'RUNNING').length}</strong></article>
          <article className="metric-card summary-stopped"><SystemIcon name="warning" /><p>No disponibles</p><strong>{stopped.length}</strong></article>
          <article className="metric-card summary-unknown"><SystemIcon name="question" /><p>Sin observación</p><strong>{unknown.length}</strong></article>
        </section>
        <section aria-label="Avisos de disponibilidad" aria-live="polite" aria-atomic="true">
          {stopped.length > 0 && <div className="notice notice-error" role="alert"><strong>Se detectaron contenedores no disponibles</strong><p>{stopped.map(item => cleanLabel(item.label)).join(', ')}.</p></div>}
          {unknown.length > 0 && <div className="notice"><SystemIcon name="question" /><div><strong>Estado no disponible</strong><p>{unknown.map(item => cleanLabel(item.label)).join(', ')}</p></div></div>}
          {stopped.length === 0 && unknown.length === 0 && <div className="notice"><SystemIcon name="check" />Todos en ejecución</div>}
        </section></>}
        {view === 'inventory' && <section className="container-grid" aria-label="Inventario de servicios">
          {snapshot.items.map(item => <article key={item.name} className={`container-card container-${item.state.toLowerCase()} container-kind-${item.kind}`}>
            <header><span className="container-kind"><SystemIcon name={item.kind === 'database' ? 'database' : 'server'} /><span>{item.kind === 'database' ? 'Base de datos' : 'Microservicio'}</span></span><span className="container-state"><SystemIcon name={item.state === 'RUNNING' ? 'check' : item.state === 'UNKNOWN' ? 'question' : 'warning'} size={16} />{labels[item.state] ?? item.state}</span></header>
            <h3>{cleanLabel(item.label)}</h3>
            <ContainerMetadata item={item} snapshot={snapshot} />
            {item.affectedBy.length > 0 && <p className="container-dependency">Dependencia no disponible: {item.affectedBy.map(name => cleanLabel(snapshot.items.find(target => target.name === name)?.label ?? name)).join(', ')}</p>}
            <footer><SystemIcon name="eye" size={15} /><span>{item.observedAt ? `Observado a las ${new Date(item.observedAt).toLocaleTimeString()}` : 'Sin datos recientes'}</span>{item.metadata?.observedAt && <span>Metadatos: {new Date(item.metadata.observedAt).toLocaleTimeString()}</span>}</footer>
          </article>)}
        </section>}
      </>
    }}</ResourceMessage>
  </div>
}
