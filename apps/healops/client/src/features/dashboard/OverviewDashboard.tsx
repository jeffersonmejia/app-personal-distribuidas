import { useCallback } from 'react'
import { Link } from 'react-router'
import { getContainers, getNetwork, type ContainerSnapshot, type NetworkSnapshot } from '../../shared/api/client'
import { useResource } from '../../shared/api/useResource'
import { ResourceMessage } from '../../shared/ui/ResourceMessage'
import { SystemIcon } from '../../shared/ui/SystemIcon'
import { ChartSurface } from '../../shared/ui/ChartSurface'
import { useAuth } from '../auth/AuthContext'
import { getRecovery, type RecoverySnapshot } from '../recovery/api'
import './overview.css'

const stateLabels = { RUNNING: 'En ejecución', STOPPED: 'Detenido', MISSING: 'No encontrado', UNKNOWN: 'Sin observación' }
const cleanLabel = (label: string) => label.replaceAll('\u00b7', ' ')

function Availability({ data }: { data: ContainerSnapshot }) {
  const groups = [
    { label: 'En ejecución', count: data.items.filter(item => item.state === 'RUNNING').length },
    { label: 'No disponibles', count: data.items.filter(item => item.state === 'STOPPED' || item.state === 'MISSING').length },
    { label: 'Sin observación', count: data.items.filter(item => item.state === 'UNKNOWN').length },
  ]
  let offset = 0
  return <>
    <ChartSurface className="overview-donut"><svg viewBox="0 0 180 180" role="group" aria-label={groups.map(group => `${group.label}: ${group.count}`).join(', ')}>
      <circle className="overview-ring" cx="90" cy="90" r="65" />
      {groups.map((group, index) => {
        const length = data.items.length ? group.count / data.items.length * 100 : 0
        const start = offset
        offset += length
        return group.count > 0 ? <circle key={group.label} tabIndex={0} role="img" aria-label={`${group.label}: ${group.count}`} data-chart-title={group.label} data-chart-details={data.items.filter(item => index === 0 ? item.state === 'RUNNING' : index === 1 ? item.state === 'STOPPED' || item.state === 'MISSING' : item.state === 'UNKNOWN').map(item => cleanLabel(item.label)).join('\n')} className={`overview-tone-${index}`} cx="90" cy="90" r="65" pathLength="100" strokeDasharray={`${length} ${100 - length}`} strokeDashoffset={-start} transform="rotate(-90 90 90)" /> : null
      })}
      <text x="90" y="94">Estado actual</text>
    </svg></ChartSurface>
    <ul className="overview-service-list">{data.items.map(item => <li key={item.name}><SystemIcon name={item.kind === 'database' ? 'database' : 'server'} size={17} /><strong>{cleanLabel(item.label)}</strong><span data-state={item.state}><SystemIcon name={item.state === 'RUNNING' ? 'check' : item.state === 'UNKNOWN' ? 'question' : 'warning'} size={15} />{stateLabels[item.state]}</span></li>)}</ul>
  </>
}

function NetworkMap({ data, containers }: { data: NetworkSnapshot; containers: ContainerSnapshot | null }) {
  if (!data.configured || !data.logAvailable) return <p className="overview-empty">Registros no disponibles</p>
  const services = containers?.items.filter(item => item.kind === 'service') ?? []
  const databases = containers?.items.filter(item => item.kind === 'database') ?? []
  const nodes = [...services.map((item, index) => ({ ...item, x: (index + .5) / services.length * 360, y: 126 })), ...databases.map((item, index) => ({ ...item, x: (index + .5) / databases.length * 360, y: 256 }))]
  return <>
    <div className="overview-number"><strong>{data.requests.toLocaleString()}</strong><span>Solicitudes en {Math.round(data.windowSeconds / 60)} min{data.sampled ? ' (muestra)' : ''}</span></div>
    {containers ? <ChartSurface><svg className="overview-network-map" viewBox="0 0 360 300" role="group" aria-label="Rutas y dependencias configuradas">
      <defs><marker id="overview-route-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="m1 1 8 4-8 4" /></marker></defs>
      {nodes.filter(node => node.kind === 'service').map(node => <path key={`route-${node.name}`} className="overview-route" markerEnd="url(#overview-route-arrow)" d={`M180 58 V80 H${node.x} V104`} />)}
      {nodes.flatMap(node => node.dependsOn.map(name => {
        const target = nodes.find(candidate => candidate.name === name)
        if (!target) return null
        const path = node.y === target.y ? `M${node.x} ${node.y + 22} V185 H${target.x} V${target.y + 22}` : `M${node.x} ${node.y + 22} V206 H${target.x} V${target.y - 22}`
        return <path key={`${node.name}-${name}`} className="overview-dependency" markerEnd="url(#overview-route-arrow)" d={path} />
      }))}
      <g className="overview-map-node" data-kind="gateway" tabIndex={0} role="img" aria-label={`Traefik: ${data.proxyAvailable ? 'Activo' : 'Sin conexión'}, ${data.requests} solicitudes, ${data.blocked} bloqueadas, ${data.serverErrors} errores 5xx`} data-chart-title="Traefik" data-chart-details={`${data.proxyAvailable ? 'Activo' : 'Sin conexión'}\nSolicitudes: ${data.requests}\nBloqueadas: ${data.blocked}\nErrores 5xx: ${data.serverErrors}`}><rect x="125" y="14" width="110" height="44" rx="12" /><text x="180" y="32">Traefik</text><text x="180" y="47" className="overview-map-state">{data.proxyAvailable ? 'Activo' : 'Sin conexión'}</text></g>
      {nodes.map(node => {
        const details = `${stateLabels[node.state]}\nDependencias: ${node.dependsOn.map(name => cleanLabel(nodes.find(target => target.name === name)?.label ?? name)).join(', ') || 'Ninguna'}`
        return <g key={node.name} className="overview-map-node" data-kind={node.kind} tabIndex={0} role="img" aria-label={`${cleanLabel(node.label)}: ${details}`} data-chart-title={cleanLabel(node.label)} data-chart-details={details}><rect x={node.x - 53} y={node.y - 22} width="106" height="44" rx="12" /><text x={node.x} y={node.y - 3}>{cleanLabel(node.label)}</text><text x={node.x} y={node.y + 12} className="overview-map-state">{stateLabels[node.state]}</text></g>
      })}
    </svg></ChartSurface> : <p className="overview-empty">Topología no disponible</p>}
    <div className="overview-footnote"><span>Rutas y dependencias</span><span>{data.blocked} bloqueadas</span><span>{data.serverErrors} errores 5xx</span></div>
  </>
}

function RecoveryBalance({ data }: { data: RecoverySnapshot }) {
  if (!data.storageAvailable || !data.observerAvailable) return <p className="overview-empty">{!data.storageAvailable ? 'Auditoría no disponible' : 'Estado no disponible'}</p>
  const groups = [
    { label: 'Pendientes', states: ['PENDING', 'BLOCKED'] },
    { label: 'En proceso', states: ['RECOVERING', 'VERIFYING'] },
    { label: 'En revisión', states: ['FAILED', 'EXHAUSTED', 'REVIEW'] },
    { label: 'Cerrados', states: ['RESOLVED', 'REPLACED'] },
  ].map(group => ({ ...group, count: data.incidents.filter(incident => group.states.includes(incident.state)).length }))
  const max = Math.max(1, ...groups.map(group => group.count))
  return <>
    <div className="overview-number"><strong>{data.incidents.filter(incident => !['RESOLVED', 'REPLACED'].includes(incident.state)).length}</strong><span>Incidentes abiertos</span></div>
    <ChartSurface><div className="overview-balance" role="group" aria-label="Balance de incidentes">{groups.map(group => <div key={group.label} tabIndex={0} role="img" aria-label={`${group.label}: ${group.count} incidentes`} data-chart-title={group.label} data-chart-details={`Incidentes: ${group.count}`}><span>{group.label}</span><div className="overview-bar-track"><div style={{ width: `${group.count / max * 100}%` }} /></div><strong>{group.count}</strong></div>)}</div></ChartSurface>
    <div className="overview-footnote"><span>{data.mode === 'manual' ? 'Recuperación manual' : 'Desactivada'}</span><span>{data.policies.filter(policy => policy.enabled).length} políticas activas</span></div>
  </>
}

export function OverviewDashboard() {
  const { session } = useAuth()
  const token = session!.accessToken
  const loadContainers = useCallback(() => getContainers(token), [token])
  const loadNetwork = useCallback(() => getNetwork(token), [token])
  const loadRecovery = useCallback(() => getRecovery(token), [token])
  const containers = useResource(loadContainers, undefined, 10_000)
  const network = useResource(loadNetwork, undefined, 10_000)
  const recovery = useResource(loadRecovery, undefined, 10_000)
  const loading = containers.status === 'loading' || network.status === 'loading' || recovery.status === 'loading'
  const pending = { status: 'loading', data: null, error: null } as const
  return <div className="page-stack overview-dashboard">
    <header className="page-heading"><h2>Dashboard</h2><button className="button" type="button" onClick={() => { containers.reload(); network.reload(); recovery.reload() }}><SystemIcon name="refresh" size={18} />Actualizar</button></header>
    <div className="overview-charts">
      <section className="operation-card overview-chart" aria-labelledby="overview-services"><h3 id="overview-services"><SystemIcon name="server" />Disponibilidad actual</h3><div className="overview-card-body"><ResourceMessage<ContainerSnapshot> state={loading ? pending : containers} onRetry={containers.reload}>{data => <Availability data={data} />}</ResourceMessage></div><Link to="/containers?view=inventory">Ver servicios <SystemIcon name="arrow-right" size={18} /></Link></section>
      <section className="operation-card overview-chart" aria-labelledby="overview-network"><h3 id="overview-network"><SystemIcon name="shield" />Red distribuida</h3><div className="overview-card-body"><ResourceMessage<NetworkSnapshot> state={loading ? pending : network} onRetry={network.reload}>{data => <NetworkMap data={data} containers={containers.data} />}</ResourceMessage></div><Link to="/security">Ver red <SystemIcon name="arrow-right" size={18} /></Link></section>
      <section className="operation-card overview-chart" aria-labelledby="overview-recovery"><h3 id="overview-recovery"><SystemIcon name="workflow" />Balance de incidentes</h3><div className="overview-card-body"><ResourceMessage<RecoverySnapshot> state={loading ? pending : recovery} onRetry={recovery.reload}>{data => <RecoveryBalance data={data} />}</ResourceMessage></div><Link to="/recovery">Ver autorrecuperación <SystemIcon name="arrow-right" size={18} /></Link></section>
    </div>
  </div>
}
