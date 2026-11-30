import { useCallback, useState } from 'react'
import { useSearchParams } from 'react-router'
import { getContainers, getNetwork, type ContainerSnapshot, type NetworkSnapshot } from '../../shared/api/client'
import { useResource } from '../../shared/api/useResource'
import { ResourceMessage } from '../../shared/ui/ResourceMessage'
import { SystemIcon } from '../../shared/ui/SystemIcon'
import { ChartSurface } from '../../shared/ui/ChartSurface'
import { LoadingSkeleton } from '../../shared/ui/LoadingSkeleton'
import { useAuth } from '../auth/AuthContext'
import './security.css'

function Traffic({ data, containers }: { data: NetworkSnapshot; containers: ContainerSnapshot }) {
  const [params] = useSearchParams()
  const ips = params.get('view') === 'ips'
  const [selected, setSelected] = useState<string | null>(null)
  const maxRequests = Math.max(1, ...data.ips.map(ip => ip.requests))
  const overlap = data.timeline.filter(bucket => bucket.blocked > 0 && bucket.serverErrors > 0).length
  return <>
    {!ips && <><section className="network-components" aria-label="Protección">
      <div className="operation-card"><SystemIcon name="shield" /><div><h3>Traefik</h3><span>{data.proxyAvailable ? 'Activo' : 'Sin conexión'}</span></div></div>
      <div className="operation-card"><SystemIcon name="eye" /><div><h3>CrowdSec</h3><span>{data.bouncerAvailable ? 'Sincronizado' : 'Sin sincronización'}</span></div></div>
      <div className="operation-card"><SystemIcon name="lock" /><div><h3>Bouncer</h3><span>{data.bouncerAvailable ? data.activeDecisions === null ? 'Decisiones no disponibles' : `${data.activeDecisions} decisiones activas` : 'Sin conexión'}</span></div></div>
    </section>
    <section className="network-metrics" aria-label="Tráfico de los últimos 15 minutos">
      {[
        { label: 'Solicitudes', value: data.requests, icon: 'server' },
        { label: 'Bloqueadas', value: data.blocked, icon: 'shield' },
        { label: 'IPs', value: data.uniqueIps, icon: 'workflow' },
        { label: 'Errores 5xx', value: data.serverErrors, icon: 'warning' },
      ].map(item => <article className="operation-card" key={item.label}><SystemIcon name={item.icon as 'server' | 'shield' | 'workflow' | 'warning'} /><span>{item.label}</span><strong>{item.value.toLocaleString()}</strong></article>)}
    </section>
    {!data.configured || !data.logAvailable ? <div className="operation-card network-alert" role="status"><SystemIcon name="warning" />{data.configured ? 'Registros no disponibles' : 'Protección sin configurar'}</div> : null}
    <section className="operation-card"><h3 className="operation-title"><SystemIcon name="server" />Contenedores</h3><div className="network-service-states">{containers.items.filter(item => item.kind === 'service').map(item => <div key={item.name}><SystemIcon name={item.state === 'RUNNING' ? 'check' : item.state === 'UNKNOWN' ? 'question' : 'warning'} size={18} /><strong>{item.label}</strong><span>{({ RUNNING: 'En ejecución', STOPPED: 'Detenido', MISSING: 'No encontrado', UNKNOWN: 'Sin datos' })[item.state]}</span></div>)}</div></section>
    {overlap > 0 ? <div className="operation-card network-alert" role="status"><SystemIcon name="bell" />Bloqueos y errores 5xx coinciden en {overlap} intervalos de un minuto.</div> : null}
    </>}
    {ips && <section className="operation-card" aria-labelledby="ip-correlation-title">
      <header className="network-card-heading"><h3 id="ip-correlation-title" className="operation-title"><SystemIcon name="chart" />Correlación de IPs</h3><span>{data.sampled ? 'Muestra reciente' : 'Últimos 15 min'}</span></header>
      {data.ips.length === 0 ? <div className="traffic-empty" role="status"><SystemIcon name="chart" size={34} /><strong>Sin tráfico registrado</strong></div> : <>
        <ChartSurface><svg className="ip-scatter" viewBox="0 0 720 300" role="group" aria-label="Solicitudes por IP y porcentaje de bloqueos">
          {[0, 50, 100].map(percent => <g key={percent}><line x1="66" x2="685" y1={245 - percent * 2} y2={245 - percent * 2} className="scatter-grid" /><text x="54" y={249 - percent * 2} textAnchor="end">{percent}%</text></g>)}
          <text x="66" y="27">Bloqueadas</text><text x="66" y="265">0</text><text x="685" y="265" textAnchor="end">{maxRequests}</text><text x="375" y="288" textAnchor="middle">Solicitudes por IP</text>
          {data.ips.map(ip => {
            const details = `Solicitudes: ${ip.requests}\nBloqueadas: ${ip.blocked}\nErrores 5xx: ${ip.serverErrors}\nLatencia media: ${ip.averageLatencyMs.toFixed(1)} ms\nServicios: ${ip.services.join(', ') || 'Sin identificar'}`
            return <circle key={ip.ip} cx={66 + ip.requests / maxRequests * 619} cy={245 - ip.blocked / Math.max(1, ip.requests) * 200} r={selected === ip.ip ? 9 : 7} className={selected === ip.ip ? 'scatter-point selected' : 'scatter-point'} role="button" tabIndex={0} aria-label={`${ip.ip}: ${details}`} data-chart-title={ip.ip} data-chart-details={details} aria-pressed={selected === ip.ip} onClick={() => setSelected(ip.ip)} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelected(ip.ip) } }} />
          })}
        </svg></ChartSurface>
      </>}
    </section>}
    {!ips && data.timeline.length > 0 ? <section className="operation-card"><h3 className="operation-title"><SystemIcon name="workflow" />Actividad por minuto</h3><div className="network-timeline">{data.timeline.map(bucket => <div key={bucket.minute}><time dateTime={new Date(bucket.minute * 1000).toISOString()}>{new Date(bucket.minute * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time><span>{bucket.requests} solicitudes</span><span>{bucket.blocked} bloqueadas</span><span>{bucket.serverErrors} errores 5xx</span></div>)}</div></section> : null}
  </>
}

export function SecurityPage() {
  const { session } = useAuth()
  const load = useCallback(async () => {
    const [network, containers] = await Promise.all([getNetwork(session!.accessToken), getContainers(session!.accessToken)])
    return { network, containers }
  }, [session])
  const resource = useResource(load, undefined, 5_000)
  return <div className="page-stack operations-page security-page">
    <header className="page-heading"><h2>Red</h2><button className="button" onClick={resource.reload} disabled={resource.status === 'loading'}><SystemIcon name="refresh" size={18} />Actualizar</button></header>
    <ResourceMessage state={resource} onRetry={resource.reload} skeleton={<LoadingSkeleton layout="network" />}>{data => <Traffic data={data.network} containers={data.containers} />}</ResourceMessage>
  </div>
}
