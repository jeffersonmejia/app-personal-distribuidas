import { useId, useRef, useState } from 'react'
import type { ContainerSnapshot } from '../../shared/api/client'
import { SystemIcon } from '../../shared/ui/SystemIcon'

const tabs = ['General', 'Recuperación', 'Contenedor']
const healthLabels: Record<string, string> = { healthy: 'Saludable', unhealthy: 'No saludable', starting: 'Iniciando' }
const stateLabels: Record<string, string> = { RUNNING: 'En ejecución', STOPPED: 'Detenido', MISSING: 'No encontrado', UNKNOWN: 'Sin observación' }
const restartLabels: Record<string, string> = { always: 'Siempre', 'unless-stopped': 'Salvo detención', 'on-failure': 'Ante fallos', no: 'Desactivado', '': 'Desactivado' }
const cleanLabel = (label: string) => label.replaceAll('\u00b7', ' ')

function uptime(startedAt: string | null, checkedAt: string | null) {
  if (!startedAt || !checkedAt) return 'Sin registro'
  const minutes = Math.floor((Date.parse(checkedAt) - Date.parse(startedAt)) / 60_000)
  if (!Number.isFinite(minutes) || minutes < 0) return 'Sin registro'
  if (minutes < 1) return 'Menos de 1 min'
  if (minutes < 60) return `${minutes} min`
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h ${minutes % 60} min`
  return `${Math.floor(minutes / 1440)} d ${Math.floor(minutes % 1440 / 60)} h`
}

export function ContainerMetadata({ item, snapshot }: { item: ContainerSnapshot['items'][number]; snapshot: ContainerSnapshot }) {
  const [tab, setTab] = useState(0)
  const id = useId()
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  const metadata = item.metadata
  return <div className="container-sections">
    <div className="container-tabs" role="tablist" aria-label={`Información de ${cleanLabel(item.label)}`} onKeyDown={event => {
      const next = event.key === 'ArrowRight' ? (tab + 1) % tabs.length : event.key === 'ArrowLeft' ? (tab + tabs.length - 1) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null
      if (next === null) return
      event.preventDefault()
      setTab(next)
      buttons.current[next]?.focus()
    }}>{tabs.map((label, index) => <button key={label} ref={element => { buttons.current[index] = element }} id={`${id}-tab-${index}`} type="button" role="tab" aria-selected={tab === index} aria-controls={`${id}-panel`} tabIndex={tab === index ? 0 : -1} onClick={() => setTab(index)}>{label}</button>)}</div>
    <div className="container-tab-panel" id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${tab}`} tabIndex={0}>
      {metadata ? <dl className="container-metadata">
        {tab === 0 && <>
          <div><dt><SystemIcon name="pulse" size={16} />Salud</dt><dd>{item.state === 'RUNNING' ? healthLabels[metadata.health ?? ''] ?? 'Sin healthcheck' : stateLabels[item.state]}</dd></div>
          <div><dt><SystemIcon name="clock" size={16} />Tiempo activo</dt><dd>{item.state === 'RUNNING' ? uptime(metadata.startedAt, snapshot.checkedAt) : 'No activo'}</dd></div>
          <div className="metadata-wide"><dt><SystemIcon name="clock" size={16} />Último inicio</dt><dd>{metadata.startedAt ? new Date(metadata.startedAt).toLocaleString() : 'Sin registro'}</dd></div>
        </>}
        {tab === 1 && <>
          <div><dt><SystemIcon name="refresh" size={16} />Reinicios auto.</dt><dd>{metadata.restartCount}</dd></div>
          <div><dt><SystemIcon name="shield" size={16} />Reinicio</dt><dd>{restartLabels[metadata.restartPolicy] ?? metadata.restartPolicy}</dd></div>
          <div><dt><SystemIcon name="exit" size={16} />Código de salida</dt><dd>{metadata.exitCode ?? (item.state === 'RUNNING' ? 'En ejecución' : 'Sin registro')}</dd></div>
          <div><dt><SystemIcon name="warning" size={16} />Fallo por memoria</dt><dd>{metadata.oomKilled ? 'Sí' : 'No'}</dd></div>
        </>}
        {tab === 2 && <>
          <div className="metadata-wide"><dt><SystemIcon name="cube" size={16} />Imagen</dt><dd>{cleanLabel(metadata.image)}</dd></div>
          <div><dt><SystemIcon name="server" size={16} />ID</dt><dd>{metadata.containerId.slice(0, 12)}</dd></div>
          <div><dt><SystemIcon name="server" size={16} />Motor</dt><dd>{item.engine === 'wsl' ? 'Docker en WSL' : 'Docker'}</dd></div>
        </>}
      </dl> : <p className="container-metadata-empty"><SystemIcon name="question" size={16} />Metadatos no disponibles</p>}
      {tab === 0 && <div className="container-dependencies"><SystemIcon name="workflow" size={16} /><span>{item.dependsOn.length ? item.dependsOn.map(name => cleanLabel(snapshot.items.find(target => target.name === name)?.label ?? name)).join(', ') : 'Sin dependencias'}</span></div>}
    </div>
  </div>
}
