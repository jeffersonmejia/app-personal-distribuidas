import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  listLokiLabelValues,
  queryLokiLogs,
} from '../../shared/api/client'
import type {
  LokiLogEntry,
  LokiLogLevel,
  LokiQueryResponse,
} from '../../shared/api/contracts'
import { IosSelect } from '../../shared/ui/IosSelect'
import { getApiErrorMessage } from '../../shared/ui/ResourceMessage'
import { SfIcon } from '../../shared/ui/SfIcon'
import { SkeletonBlock } from '../../shared/ui/Skeleton'
import { useAuth } from '../auth/AuthContext'
import './logs.css'

type TimeRange = '15m' | '1h' | '6h' | '24h'
type LogqlCategory = 'Diagnóstico' | 'Servicios' | 'Auditoría y seguridad' | 'Sistema HealOps'

const LOGQL_CATEGORIES: readonly LogqlCategory[] = [
  'Diagnóstico',
  'Servicios',
  'Auditoría y seguridad',
  'Sistema HealOps',
]

const LOGQL_TEMPLATES: Record<LogqlCategory, ReadonlyArray<{ id: string; label: string; query: string }>> = {
  Diagnóstico: [
    { id: 'diag-all', label: 'Todos los eventos', query: '{job=~".+"}' },
    { id: 'diag-err', label: 'Errores recientes', query: '{job=~".+"} |~ "(?i)(error|fail|exception|panic)"' },
    { id: 'diag-warn', label: 'Advertencias y latencia', query: '{job=~".+"} |~ "(?i)(warn|slow|timeout|latency)"' },
    { id: 'diag-probe', label: 'Sondas de salud', query: '{job=~".+"} |= "health_probe"' },
  ],
  Servicios: [
    { id: 'svc-auth', label: 'Auth (autenticación)', query: '{service="auth"}' },
    { id: 'svc-products', label: 'Products (productos)', query: '{service="products"}' },
    { id: 'svc-orders', label: 'Orders (pedidos)', query: '{service="orders"}' },
    { id: 'svc-healops', label: 'HealOps Server', query: '{service="healops-server"}' },
  ],
  'Auditoría y seguridad': [
    { id: 'aud-auth', label: 'Inicios y cierres de sesión', query: '{job=~".+"} |~ "(?i)(AUTH_LOGIN|AUTH_LOGOUT)"' },
    { id: 'aud-cfg', label: 'Cambios en apps y reglas', query: '{job=~".+"} |~ "(?i)(APPLICATION_|RULE_)"' },
    { id: 'aud-fb', label: 'Gestión de feedback', query: '{job=~".+"} |~ "(?i)(FEEDBACK_)"' },
  ],
  'Sistema HealOps': [
    { id: 'sys-hb', label: 'Ciclos de observabilidad', query: '{service="healops-server"} |= "observability_heartbeat"' },
    { id: 'sys-boot', label: 'Arranque y conexión Loki', query: '{service="healops-server"} |~ "(?i)(server_ready|loki_ready)"' },
    { id: 'sys-json', label: 'Solo nivel JSON info', query: '{job=~".+"} | json | level="info"' },
  ],
}

function formatLogTimestamp(iso: string): { short: string; full: string } {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return { short: iso, full: iso }
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  const ss = String(date.getSeconds()).padStart(2, '0')
  const ms = String(date.getMilliseconds()).padStart(3, '0')
  const full = new Intl.DateTimeFormat('es', {
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(date)
  return { short: `${hh}:${mm}:${ss}.${ms}`, full }
}

function levelDisplayLabel(level: LokiLogLevel): string {
  switch (level) {
    case 'error':
      return 'ERROR'
    case 'warn':
      return 'WARN'
    case 'debug':
      return 'DEBUG'
    default:
      return 'INFO'
  }
}

export function LogsPage() {
  const { session } = useAuth()

  // --- Logs (Loki) state ---
  const [logqlMode, setLogqlMode] = useState(false)
  const [logqlCategory, setLogqlCategory] = useState<LogqlCategory>('Diagnóstico')
  const [logqlTemplateId, setLogqlTemplateId] = useState<string>(LOGQL_TEMPLATES['Diagnóstico'][0].id)
  const [logSearch, setLogSearch] = useState('')
  const [debouncedLogSearch, setDebouncedLogSearch] = useState('')
  const [logqlQuery, setLogqlQuery] = useState(LOGQL_TEMPLATES['Diagnóstico'][0].query)
  const [debouncedLogql, setDebouncedLogql] = useState(LOGQL_TEMPLATES['Diagnóstico'][0].query)
  const [serviceFilter, setServiceFilter] = useState('ALL')
  const [levelFilter, setLevelFilter] = useState<'ALL' | 'info' | 'warn' | 'error'>('ALL')
  const [timeRange, setTimeRange] = useState<TimeRange>('1h')
  const [liveTail, setLiveTail] = useState(false)
  const [liveIntervalSec, setLiveIntervalSec] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem('healops.logs.liveIntervalSec'))
      return [2, 5, 10, 30].includes(saved) ? saved : 5
    } catch {
      return 5
    }
  })
  const [availableServices, setAvailableServices] = useState<string[]>([])
  const [logResponse, setLogResponse] = useState<LokiQueryResponse | null>(null)
  const [logsLoading, setLogsLoading] = useState(true)
  const [logsRefreshing, setLogsRefreshing] = useState(false)
  const [logsError, setLogsError] = useState<string | null>(null)
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({})
  const [logsPage, setLogsPage] = useState(1)
  const [logsPageSize, setLogsPageSize] = useState(12)

  // Debounce text filters
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedLogSearch(logSearch), 220)
    return () => window.clearTimeout(timer)
  }, [logSearch])

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedLogql(logqlQuery), 260)
    return () => window.clearTimeout(timer)
  }, [logqlQuery])

  // Load Loki service label values once
  useEffect(() => {
    if (!session) return
    let active = true
    void (async () => {
      try {
        const res = await listLokiLabelValues(session.accessToken, 'service')
        if (active && res.connected) {
          setAvailableServices(res.values)
        }
      } catch {
        // Fallback to "Todos los servicios" silently
      }
    })()
    return () => {
      active = false
    }
  }, [session])

  const fetchLogs = useCallback(
    async (silent = false) => {
      if (!session) return
      if (silent) {
        setLogsRefreshing(true)
      } else {
        setLogsLoading(true)
      }
      try {
        const response = await queryLokiLogs(session.accessToken, {
          range: timeRange,
          limit: 200,
          ...(logqlMode
            ? { logql: debouncedLogql.trim() || undefined }
            : {
                q: debouncedLogSearch.trim() || undefined,
                service: serviceFilter !== 'ALL' ? serviceFilter : undefined,
                level: levelFilter !== 'ALL' ? levelFilter : undefined,
              }),
        })
        setLogResponse(response)
        if (!silent) setLogsPage(1)
        setLogsError(null)
      } catch (error) {
        setLogsError(getApiErrorMessage(error))
      } finally {
        setLogsLoading(false)
        setLogsRefreshing(false)
      }
    },
    [session, timeRange, logqlMode, debouncedLogql, debouncedLogSearch, serviceFilter, levelFilter],
  )

  useEffect(() => {
    void fetchLogs(false)
  }, [fetchLogs])

  useEffect(() => {
    if (!liveTail) return
    const timer = window.setInterval(() => {
      void fetchLogs(true)
    }, liveIntervalSec * 1000)
    return () => window.clearInterval(timer)
  }, [liveTail, liveIntervalSec, fetchLogs])

  const serviceOptions = useMemo(
    () => [
      { value: 'ALL', label: 'Todos los servicios' },
      ...availableServices.map((svc) => ({ value: svc, label: svc })),
    ],
    [availableServices],
  )

  const toggleExpanded = (id: string) => {
    setExpandedIds((current) => ({ ...current, [id]: !current[id] }))
  }

  const logEntries: LokiLogEntry[] = logResponse?.entries ?? []
  const isLogsDisconnected = Boolean(logResponse && !logResponse.connected)

  return (
    <div className="page-stack page-top-rhythm logs-page">
      <h2 className="sr-only">Registros</h2>

      <section className="page-stack section-fade-in" aria-label="Registros de aplicación">
          <div className={`crud-toolbar settings-glass-toolbar logs-toolbar${isLogsDisconnected ? ' is-disconnected' : ''}`}>
            <div className="logs-filter-controls" aria-disabled={isLogsDisconnected}>
              <span className={`crud-search-wrap logs-search-wrap${logqlMode ? ' is-logql' : ''}`}>
                <SfIcon name="search" size={14} className="navbar-app-icon" />
                {logqlMode ? (
                  <input
                    className="glass-input logs-logql-input"
                    type="search"
                    aria-label="Consulta LogQL"
                    placeholder='Consulta LogQL, ej. {service="auth"} |= "error"'
                    value={logqlQuery}
                    onChange={(event) => setLogqlQuery(event.target.value)}
                  />
                ) : (
                  <input
                    className="glass-input"
                    type="search"
                    aria-label="Buscar en logs"
                    placeholder="Buscar en mensajes de log"
                    value={logSearch}
                    onChange={(event) => setLogSearch(event.target.value)}
                  />
                )}
              </span>

              {logqlMode ? (
                <>
                  <IosSelect
                    ariaLabel="Categoría de consulta LogQL"
                    value={logqlCategory}
                    options={LOGQL_CATEGORIES.map((cat) => ({ value: cat, label: cat }))}
                    onChange={(nextCat) => {
                      setLogqlCategory(nextCat)
                      const first = LOGQL_TEMPLATES[nextCat][0]
                      setLogqlTemplateId(first.id)
                      setLogqlQuery(first.query)
                    }}
                  />

                  <IosSelect
                    ariaLabel="Plantilla de consulta LogQL"
                    value={logqlTemplateId}
                    options={LOGQL_TEMPLATES[logqlCategory].map((tpl) => ({
                      value: tpl.id,
                      label: tpl.label,
                    }))}
                    onChange={(nextId) => {
                      setLogqlTemplateId(nextId)
                      const found = LOGQL_TEMPLATES[logqlCategory].find((tpl) => tpl.id === nextId)
                      if (found) setLogqlQuery(found.query)
                    }}
                  />
                </>
              ) : (
                <>
                  <IosSelect
                    ariaLabel="Filtrar por servicio"
                    value={serviceFilter}
                    options={serviceOptions}
                    onChange={setServiceFilter}
                  />

                  <IosSelect
                    ariaLabel="Filtrar por nivel"
                    value={levelFilter}
                    options={[
                      { value: 'ALL', label: 'Todos los niveles' },
                      { value: 'info', label: 'Info' },
                      { value: 'warn', label: 'Warn' },
                      { value: 'error', label: 'Error' },
                    ]}
                    onChange={(next) => setLevelFilter(next)}
                  />
                </>
              )}

              <IosSelect
                ariaLabel="Rango de tiempo"
                value={timeRange}
                options={[
                  { value: '15m', label: '15 min' },
                  { value: '1h', label: '1 hora' },
                  { value: '6h', label: '6 horas' },
                  { value: '24h', label: '24 horas' },
                ]}
                onChange={(next) => setTimeRange(next)}
              />
            </div>

            <div className="logs-toolbar-actions">
              <button
                type="button"
                className={`logs-pill-toggle logs-filter-toggle${logqlMode ? ' is-active' : ''}`}
                aria-pressed={logqlMode}
                onClick={() => setLogqlMode((current) => !current)}
              >
                LogQL
              </button>

              <button
                type="button"
                className={`logs-pill-toggle logs-filter-toggle${liveTail ? ' is-active' : ''}`}
                aria-pressed={liveTail}
                title={liveTail ? `Actualizando cada ${liveIntervalSec} s` : 'Activar actualización automática'}
                onClick={() => setLiveTail((current) => !current)}
              >
                <span className="logs-live-dot" aria-hidden="true" />
                Directo
              </button>

              {liveTail && (
                <IosSelect
                  ariaLabel="Intervalo de actualización en directo"
                  value={String(liveIntervalSec)}
                  options={[
                    { value: '2', label: '2 s' },
                    { value: '5', label: '5 s' },
                    { value: '10', label: '10 s' },
                    { value: '30', label: '30 s' },
                  ]}
                  onChange={(next) => {
                    const sec = Number(next)
                    setLiveIntervalSec(sec)
                    try {
                      window.localStorage.setItem('healops.logs.liveIntervalSec', String(sec))
                    } catch {
                      // ignore storage restrictions
                    }
                  }}
                />
              )}

              <button
                type="button"
                className="logs-icon-btn"
                aria-label="Actualizar logs"
                title="Actualizar logs"
                disabled={logsLoading || logsRefreshing}
                onClick={() => void fetchLogs(true)}
              >
                <SfIcon
                  name="refresh"
                  size={14}
                  className={logsRefreshing ? 'is-spinning' : undefined}
                />
              </button>
            </div>
          </div>

          {logsError && (
            <p className="field-error" role="alert">
              {logsError}
            </p>
          )}

          {logsLoading && !logResponse ? (
            <div className="logs-stream-surface" role="status" aria-busy="true">
              <span className="sr-only">Cargando registros</span>
              <div className="logs-skeleton-list" aria-hidden="true">
                {Array.from({ length: 6 }).map((_, index) => (
                  <div key={index} className="logs-skeleton-row">
                    <SkeletonBlock width="100%" height="0.82rem" radius="999px" />
                    <SkeletonBlock width="100%" height="0.82rem" radius="999px" />
                    <SkeletonBlock width="85%" height="0.82rem" radius="999px" />
                    <SkeletonBlock width={index % 2 === 0 ? '92%' : '76%'} height="0.82rem" radius="999px" />
                  </div>
                ))}
              </div>
            </div>
          ) : isLogsDisconnected ? (
            <div className="logs-empty-state" role="status">
              <span className="logs-empty-icon" aria-hidden="true">
                <SfIcon name="cloudSlash" size={24} />
              </span>
              <h3 className="logs-empty-title">Sin conexión con el servicio de logs</h3>
              <p className="logs-empty-subtitle">
                No se pudo consultar el historial de eventos en este momento.
              </p>
              <button
                type="button"
                className="logs-retry-btn"
                disabled={logsRefreshing}
                onClick={() => void fetchLogs(true)}
              >
                Reintentar
              </button>
            </div>
          ) : logEntries.length === 0 ? (
            <div className="logs-empty-state" role="status">
              <span className="logs-empty-icon" aria-hidden="true">
                <SfIcon name="docText" size={24} />
              </span>
              <h3 className="logs-empty-title">Sin registros en este período</h3>
              <p className="logs-empty-subtitle">
                Ajusta el rango de tiempo o limpia los filtros para ver actividad reciente.
              </p>
              <button
                type="button"
                className="logs-retry-btn"
                disabled={logsRefreshing}
                onClick={() => void fetchLogs(true)}
              >
                Reintentar
              </button>
            </div>
          ) : (
            <div className="logs-stream-surface">
              <div className="logs-stream-meta">
                <div className="logs-stream-meta-left">
                  <span>
                    {logEntries.length} {logEntries.length === 1 ? 'registro' : 'registros'}
                  </span>
                  {logResponse?.query && (
                    <span className="logs-stream-query" title={logResponse.query}>
                      {logResponse.query}
                    </span>
                  )}
                </div>
                {liveTail && <span>Actualización automática cada {liveIntervalSec} s</span>}
              </div>

              <ul className="logs-entry-list" aria-label="Lista de registros">
                {(() => {
                  const totalLogPages = Math.max(1, Math.ceil(logEntries.length / logsPageSize))
                  const safeLogPage = Math.min(logsPage, totalLogPages)
                  const logStart = (safeLogPage - 1) * logsPageSize
                  const pagedLogEntries = logEntries.slice(logStart, logStart + logsPageSize)
                  return pagedLogEntries.map((entry) => {
                  const isExpanded = Boolean(expandedIds[entry.id])
                  const ts = formatLogTimestamp(entry.timestamp)
                  const labelPairs = Object.entries(entry.labels)
                  const hasStructuredJson =
                    entry.structuredJson !== null && entry.structuredJson !== undefined

                  return (
                    <li
                      key={entry.id}
                      className={`logs-entry-item${isExpanded ? ' is-expanded' : ''}`}
                    >
                      <button
                        type="button"
                        className="logs-entry-row"
                        aria-expanded={isExpanded}
                        onClick={() => toggleExpanded(entry.id)}
                      >
                        <span className="logs-entry-ts" title={ts.full}>
                          {ts.short}
                        </span>
                        <span className={`logs-level-indicator level-${entry.level}`}>
                          <i className="logs-level-dot" aria-hidden="true" />
                          <span>{levelDisplayLabel(entry.level)}</span>
                        </span>
                        <span className="logs-entry-service" title={entry.service}>
                          {entry.service || 'sistema'}
                        </span>
                        <span className="logs-entry-message" title={entry.message}>
                          {entry.message}
                        </span>
                      </button>

                      <div className="logs-entry-detail-wrap" aria-hidden={!isExpanded}>
                        <div className="logs-entry-detail-inner">
                          {isExpanded && (
                            <div className="logs-entry-detail">
                              <div className="logs-detail-section">
                                <span className="logs-detail-label">Mensaje</span>
                                <p className="logs-detail-full-msg">{entry.message}</p>
                              </div>

                              {hasStructuredJson && (
                                <div className="logs-detail-section">
                                  <span className="logs-detail-label">JSON estructurado</span>
                                  <pre className="logs-json-pre">
                                    {JSON.stringify(entry.structuredJson, null, 2)}
                                  </pre>
                                </div>
                              )}

                              {labelPairs.length > 0 && (
                                <div className="logs-detail-section">
                                  <span className="logs-detail-label">Etiquetas</span>
                                  <div className="logs-labels-grid">
                                    {labelPairs.map(([key, value]) => (
                                      <span key={key} className="logs-label-chip">
                                        <span className="logs-label-chip-key">{key}=</span>
                                        <span>{value}</span>
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </li>
                  )
                })
                })()}
              </ul>
            </div>
          )}

          {!isLogsDisconnected && logEntries.length > logsPageSize && (() => {
            const totalLogPages = Math.max(1, Math.ceil(logEntries.length / logsPageSize))
            const safeLogPage = Math.min(logsPage, totalLogPages)
            const logStart = (safeLogPage - 1) * logsPageSize
            return (
              <div className="pagination" role="navigation" aria-label="Paginación de logs">
                <span className="muted">
                  Mostrando {logStart + 1}–{Math.min(logStart + logsPageSize, logEntries.length)} de {logEntries.length}
                </span>
                <div>
                  <IosSelect
                    ariaLabel="Registros por página"
                    value={String(logsPageSize)}
                    options={[
                      { value: '12', label: '12 por página' },
                      { value: '25', label: '25 por página' },
                      { value: '50', label: '50 por página' },
                    ]}
                    onChange={(next) => {
                      setLogsPageSize(Number(next))
                      setLogsPage(1)
                    }}
                  />
                  <button
                    type="button"
                    className="training-cfg-ghost-btn"
                    disabled={safeLogPage <= 1}
                    onClick={() => setLogsPage((p) => Math.max(1, p - 1))}
                  >
                    Anterior
                  </button>
                  <span className="muted">
                    Página {safeLogPage} de {totalLogPages}
                  </span>
                  <button
                    type="button"
                    className="training-cfg-ghost-btn"
                    disabled={safeLogPage >= totalLogPages}
                    onClick={() => setLogsPage((p) => Math.min(totalLogPages, p + 1))}
                  >
                    Siguiente
                  </button>
                </div>
              </div>
            )
          })()}
        </section>
    </div>
  )
}
