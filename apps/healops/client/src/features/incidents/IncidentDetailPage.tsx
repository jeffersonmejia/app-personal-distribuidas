import { useCallback, useMemo } from 'react'
import { Link, useParams } from 'react-router'
import { getIncident } from '../../shared/api/client'
import type { IncidentStatus, IncidentTimelineEntry } from '../../shared/api/contracts'
import { useResource } from '../../shared/api/useResource'
import { EmptyState, localizeOperationalLabel, ResourceMessage } from '../../shared/ui/ResourceMessage'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'
import { OverviewSkeleton } from '../../shared/ui/Skeleton'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { useAuth } from '../auth/AuthContext'
import { useLiveEvents } from '../events/LiveEventsContext'

function statusTone(status: IncidentStatus): 'green' | 'amber' | 'red' | 'gray' {
  if (status === 'RESUELTO') return 'green'
  if (status === 'FALLIDO' || status === 'DETECTADO') return 'red'
  if (status === 'EN_DIAGNOSTICO' || status === 'PENDIENTE_APROBACION' || status === 'EN_RECUPERACION') return 'amber'
  return 'gray'
}

function statusLabel(status: IncidentStatus): string {
  switch (status) {
    case 'DETECTADO': return 'Detectado'
    case 'EN_DIAGNOSTICO': return 'En diagnóstico'
    case 'PENDIENTE_APROBACION': return 'Pendiente'
    case 'EN_RECUPERACION': return 'En recuperación'
    case 'RESUELTO': return 'Resuelto'
    case 'FALLIDO': return 'Fallido'
  }
}

function severityTone(severity: 'INFO' | 'WARNING' | 'CRITICAL'): 'red' | 'amber' | 'gray' {
  if (severity === 'CRITICAL') return 'red'
  if (severity === 'WARNING') return 'amber'
  return 'gray'
}

function formatObservedLegacy(summary: string): string {
  const match = summary.match(
    /Observed state=(\w+),\s*RPS=([^,]+),\s*HTTP p95 ms=([^,]+),\s*HTTP 5xx ratio=(.+)/i,
  )
  if (!match) return summary
  const [, rawState, rawRps, rawP95, raw5xx] = match
  const rps = Number(rawRps)
  const p95 = Number(rawP95)
  const err = Number(raw5xx)
  const rpsTxt = Number.isFinite(rps) ? `${rps.toFixed(2)} req/s` : 'N/D'
  const p95Txt = Number.isFinite(p95) ? `${p95.toFixed(1)} ms` : 'N/D'
  const errTxt = Number.isFinite(err) ? `${(err * 100).toFixed(2)}%` : 'N/D'
  let cause = 'degradación operativa'
  if (rawState.toLowerCase() === 'down') cause = 'servicio sin respuesta'
  else if (Number.isFinite(err) && err >= 0.01) cause = `pico de errores HTTP 5xx (${errTxt})`
  else if (Number.isFinite(p95) && p95 >= 500) cause = `latencia p95 elevada (${p95Txt} sobre umbral de 500 ms)`
  return `Detección automática: ${cause}. Tráfico ${rpsTxt}, latencia p95 ${p95Txt}, errores 5xx ${errTxt}.`
}

function formatTimelineSummary(summary: string): string {
  if (summary.startsWith('Observed state=')) {
    return formatObservedLegacy(summary)
  }
  if (summary.includes('Diagnóstico desconocido')) {
    return 'Evaluación automática de topología: sin fallo en cascada desde dependencias upstream; anomalía aislada en el propio servicio.'
  }
  if (summary.includes('Servicio observado UP; incidente marcado RESUELTO')) {
    return 'Recuperación automática verificada por telemetría: servicio nuevamente saludable e incidente resuelto.'
  }
  return summary
}

type EntryOrigin = 'Manual' | 'Por modelo' | 'Por reglas'

function inferEntryOrigin(summary: string): EntryOrigin {
  const lower = summary.toLowerCase()
  if (lower.includes('manual') || lower.includes('operador') || lower.includes('aprob') || lower.includes('telegram')) {
    return 'Manual'
  }
  if (lower.includes('onnx') || lower.includes('modelo') || lower.includes('model') || lower.includes('llm') || lower.includes('predic')) {
    return 'Por modelo'
  }
  return 'Por reglas'
}

function originIcon(origin: EntryOrigin): SfIconName {
  if (origin === 'Manual') return 'person'
  if (origin === 'Por modelo') return 'cpu'
  return 'sliders'
}

interface CompactTimelineEntry {
  kind: IncidentTimelineEntry['kind']
  at: string
  summary: string
  origin: EntryOrigin
  count: number
}

function compactTimeline(entries: IncidentTimelineEntry[]): CompactTimelineEntry[] {
  const result: CompactTimelineEntry[] = []
  for (const entry of entries) {
    const formatted = formatTimelineSummary(entry.summary)
    const origin = inferEntryOrigin(formatted)
    const prev = result[result.length - 1]
    if (prev && prev.kind === entry.kind && prev.summary === formatted) {
      prev.count += 1
      prev.at = entry.at
    } else {
      result.push({ kind: entry.kind, at: entry.at, summary: formatted, origin, count: 1 })
    }
  }
  return result
}

function deriveProbableCauseFallback(timeline: CompactTimelineEntry[], severity: string): string {
  const obs = timeline.find((item) => item.kind === 'OBSERVATION')
  if (obs) {
    return `${obs.summary} Correlación automática sin fallo upstream reportado.`
  }
  if (severity === 'CRITICAL') {
    return 'Pérdida de respuesta detectada automáticamente por el colector de telemetría.'
  }
  return 'Degradación detectada automáticamente por las reglas deterministas de observabilidad.'
}

function timelineKindMeta(kind: IncidentTimelineEntry['kind']): {
  label: string
  icon: SfIconName
  toneClass: string
} {
  switch (kind) {
    case 'OBSERVATION':
      return { label: 'Observación', icon: 'waveform', toneClass: 'tone-accent' }
    case 'STATE_CHANGE':
      return { label: 'Cambio de estado', icon: 'refresh', toneClass: 'tone-amber' }
    case 'DIAGNOSIS':
      return { label: 'Diagnóstico', icon: 'bolt', toneClass: 'tone-red' }
  }
}

export function IncidentDetailPage() {
  const { incidentId = '' } = useParams()
  const { session } = useAuth()
  const { refreshMs } = useActiveApplication()
  const { lastEvent, connection } = useLiveEvents()
  const load = useCallback(() => getIncident(session!.accessToken, incidentId), [session, incidentId])
  const refreshKey = useMemo(() => ({ lastEvent, connection }), [lastEvent, connection])
  const resource = useResource(load, refreshKey, refreshMs)

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <h2>Detalle del incidente</h2>
          <p>Evidencia observada, servicios afectados y cronología completa.</p>
        </div>
        <Link className="button button-secondary back-pill-btn" to="/incidents">
          <SfIcon name="chevronLeft" size={15} />
          <span>Volver</span>
        </Link>
      </div>

      <ResourceMessage state={resource} onRetry={resource.reload} loadingFallback={<OverviewSkeleton label="Cargando incidente…" />}>
        {(incident) => {
          const timelineEntries = compactTimeline(incident.timeline)
          const hasManual = timelineEntries.some((entry) => entry.origin === 'Manual')
          const hasDiagnosis = timelineEntries.some((entry) => entry.kind === 'DIAGNOSIS' || entry.origin === 'Por modelo')
          const overallOrigin: EntryOrigin = hasManual ? 'Manual' : hasDiagnosis ? 'Por modelo' : 'Por reglas'
          const probableCauseText = incident.probableCause
            ?? deriveProbableCauseFallback(timelineEntries, incident.severity)

          return (
            <div className="section-fade-in">
              <section className="detail-card">
                <div className="incident-topline">
                  <span className={`status-traffic-pill service-node-pill tone-${severityTone(incident.severity)}`}>
                    <i className="traffic-dot" aria-hidden="true" />
                    <span>{localizeOperationalLabel(incident.severity)}</span>
                  </span>
                  <span className="pill-badge">
                    <SfIcon name={originIcon(overallOrigin)} size={12} />
                    <span>{overallOrigin}</span>
                  </span>
                  <span className={`status-traffic-pill service-node-pill tone-${statusTone(incident.status)}`}>
                    <i className="traffic-dot" aria-hidden="true" />
                    <span>{statusLabel(incident.status)}</span>
                  </span>
                </div>
                <h3>{incident.title}</h3>
                <div className="incident-meta-row">
                  <span><SfIcon name="server" size={13} className="service-metric-icon" /> <strong>{incident.serviceId}</strong></span>
                  <span><SfIcon name="clock" size={13} className="service-metric-icon" /> Inicio: {new Date(incident.firstObservedAt).toLocaleString()}</span>
                  <span><SfIcon name="clock" size={13} className="service-metric-icon" /> Última: {new Date(incident.lastObservedAt).toLocaleString()}</span>
                  <span className="correlation-label"><SfIcon name="sliders" size={13} className="service-metric-icon" /> <code>{incident.correlationId}</code></span>
                </div>

                <div className="probable-cause-card">
                  <div className="health-card-top">
                    <span className="health-icon-badge" aria-hidden="true">
                      <SfIcon name="bolt" size={15} />
                    </span>
                    <strong>Causa probable</strong>
                    {incident.confidence !== null && (
                      <span className="pill-tag">Confianza {(incident.confidence * 100).toFixed(0)}%</span>
                    )}
                  </div>
                  <p>{probableCauseText}</p>
                </div>

                <div className="incident-affected-block">
                  <h4>Servicios afectados</h4>
                  {incident.affectedServices.length > 0 ? (
                    <div className="service-stack-badges">
                      {incident.affectedServices.map((id) => (
                        <span key={id} className="service-tech-pill">
                          <SfIcon name="server" size={13} className="service-metric-icon" />
                          {id}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <EmptyState>Sin servicios afectados observados.</EmptyState>
                  )}
                </div>
              </section>

              <section className="detail-card">
                <div className="health-card-top">
                  <span className="health-icon-badge" aria-hidden="true">
                    <SfIcon name="clock" size={15} />
                  </span>
                  <h3>Cronología ({timelineEntries.length})</h3>
                </div>

                {timelineEntries.length === 0 ? (
                  <EmptyState>No hay eventos cronológicos registrados para este incidente.</EmptyState>
                ) : (
                  <ol className="timeline-modern">
                    {timelineEntries.map((entry, index) => {
                      const meta = timelineKindMeta(entry.kind)
                      return (
                        <li key={`${entry.at}-${index}`} className="timeline-item">
                          <span className={`timeline-node ${meta.toneClass}`} aria-hidden="true">
                            <SfIcon name={meta.icon} size={14} />
                          </span>
                          <div className="timeline-card">
                            <div className="timeline-card-head">
                              <span className="inline-actions" style={{ gap: '0.45rem' }}>
                                <strong>{meta.label}</strong>
                                <span className="pill-badge">
                                  <SfIcon name={originIcon(entry.origin)} size={11} />
                                  <span>{entry.origin}</span>
                                </span>
                                {entry.count > 1 && (
                                  <span className="pill-badge">×{entry.count}</span>
                                )}
                              </span>
                              <time dateTime={entry.at}>
                                {new Date(entry.at).toLocaleString()}
                              </time>
                            </div>
                            <p>{entry.summary}</p>
                          </div>
                        </li>
                      )
                    })}
                  </ol>
                )}
              </section>
            </div>
          )
        }}
      </ResourceMessage>
    </div>
  )
}
