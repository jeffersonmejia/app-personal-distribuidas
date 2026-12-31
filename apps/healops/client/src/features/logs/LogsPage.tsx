import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  listLokiLabelValues,
  queryLokiLogs,
} from '../../shared/api/client'
import type {
  LokiLogEntry,
  LokiLogLevel,
  LokiQueryResponse,
} from '../../shared/api/contracts'
import { FilterPopover } from '../../shared/ui/FilterPopover'
import { IosSelect } from '../../shared/ui/IosSelect'
import { describeError, GlassErrorCard } from '../../shared/ui/ErrorState'
import { PaginationBar, usePagination } from '../../shared/ui/PaginationBar'
import { SfIcon } from '../../shared/ui/SfIcon'
import { SkeletonBlock } from '../../shared/ui/Skeleton'
import { useAuth } from '../auth/AuthContext'
import './logs.css'

type TimeRange = '15m' | '1h' | '6h' | '24h'
type LogqlCategory = 'Diagnóstico' | 'Servicios' | 'Auditoría y seguridad'

const INTERNAL_LOG_SERVICES = new Set(['healops-server', 'aiops-app', 'prometheus', 'loki'])

const LOGQL_CATEGORIES: readonly LogqlCategory[] = [
  'Diagnóstico',
  'Servicios',
  'Auditoría y seguridad',
]

const LOGQL_TEMPLATES: Record<LogqlCategory, ReadonlyArray<{ id: string; label: string; query: string }>> = {
  Diagnóstico: [
    { id: 'diag-all', label: 'Todos los eventos', query: '{job=~".+",service!="healops-server"}' },
    { id: 'diag-err', label: 'Errores recientes', query: '{job=~".+",service!="healops-server"} |~ "(?i)(error|fail|exception|panic)"' },
    { id: 'diag-warn', label: 'Advertencias y latencia', query: '{job=~".+",service!="healops-server"} |~ "(?i)(warn|slow|timeout|latency)"' },
    { id: 'diag-probe', label: 'Sondas de salud', query: '{job=~".+",service!="healops-server"} |= "health_probe"' },
  ],
  Servicios: [
    { id: 'svc-auth', label: 'Auth (autenticación)', query: '{service="auth"}' },
    { id: 'svc-products', label: 'Products (productos)', query: '{service="products"}' },
    { id: 'svc-orders', label: 'Orders (pedidos)', query: '{service="orders"}' },
  ],
  'Auditoría y seguridad': [
    { id: 'aud-auth', label: 'Inicios y cierres de sesión', query: '{job=~".+"} |~ "(?i)(AUTH_LOGIN|AUTH_LOGOUT)"' },
    { id: 'aud-cfg', label: 'Cambios en apps y reglas', query: '{job=~".+"} |~ "(?i)(APPLICATION_|RULE_)"' },
    { id: 'aud-fb', label: 'Gestión de feedback', query: '{job=~".+"} |~ "(?i)(FEEDBACK_)"' },
  ],
}

function extractReadableLogMessage(entry: LokiLogEntry): string {
  const fromObj = (obj: unknown): string | null => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null
    const record = obj as Record<string, unknown>
    for (const key of ['message', 'msg', 'summary', 'detail', 'error']) {
      const value = record[key]
      if (typeof value === 'string' && value.trim().length > 0) {
        return value.trim()
      }
    }
    return null
  }

  const fromStructured = fromObj(entry.structuredJson)
  if (fromStructured) return fromStructured

  const trimmed = entry.message.trim()
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown
      const extracted = fromObj(parsed)
      if (extracted) return extracted
    } catch {
      // Fall back to original message
    }
  }
  return entry.message
}

function filterDisplayLabels(labels: Record<string, string>): Array<[string, string]> {
  const keysLower = new Set(Object.keys(labels).map((k) => k.toLowerCase()))
  const hasLevel = keysLower.has('level')
  const hasService = keysLower.has('service')
  return Object.entries(labels).filter(([key]) => {
    const lower = key.toLowerCase()
    if (hasLevel && lower === 'detected_level') return false
    if (hasService && lower === 'service_name') return false
    return true
  })
}

function renderHighlightedJson(value: unknown): ReactNode[] {
  const formatted = JSON.stringify(value, null, 2)
  if (!formatted) return []
  const tokenRegex =
    /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?|[{}\[\],:])/g
  const nodes: ReactNode[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null
  let keyIdx = 0

  while ((match = tokenRegex.exec(formatted)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(formatted.slice(lastIndex, match.index))
    }
    const token = match[0]
    if (token.startsWith('"')) {
      if (match[2]) {
        const colonIdx = token.lastIndexOf(':')
        const keyPart = token.slice(0, colonIdx)
        const colonPart = token.slice(colonIdx)
        nodes.push(
          <span key={`k-${keyIdx++}`} className="json-key">{keyPart}</span>,
          <span key={`p-${keyIdx++}`} className="json-punct">{colonPart}</span>,
        )
      } else {
        const inner = token.slice(1, -1).toLowerCase()
        const semanticClass =
          inner === 'healthy' || inner === 'ok' || inner === 'up'
            ? ' json-str is-healthy'
            : inner === 'degraded' || inner === 'warn' || inner === 'warning'
              ? ' json-str is-warn'
              : inner === 'error' || inner === 'unhealthy' || inner === 'down' || inner === 'critical'
                ? ' json-str is-error'
                : ' json-str'
        nodes.push(
          <span key={`s-${keyIdx++}`} className={semanticClass.trim()}>{token}</span>,
        )
      }
    } else if (token === 'true' || token === 'false') {
      nodes.push(<span key={`b-${keyIdx++}`} className="json-bool">{token}</span>)
    } else if (token === 'null') {
      nodes.push(<span key={`n-${keyIdx++}`} className="json-null">{token}</span>)
    } else if (/^[{}\[\],:]$/.test(token)) {
      nodes.push(<span key={`p-${keyIdx++}`} className="json-punct">{token}</span>)
    } else {
      nodes.push(<span key={`d-${keyIdx++}`} className="json-num">{token}</span>)
    }
    lastIndex = tokenRegex.lastIndex
  }
  if (lastIndex < formatted.length) {
    nodes.push(formatted.slice(lastIndex))
  }
  return nodes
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
  const [logsError, setLogsError] = useState<unknown>(null)
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({})
  const [copiedJsonId, setCopiedJsonId] = useState<string | null>(null)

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
          setAvailableServices(
            res.values.filter((svc) => !INTERNAL_LOG_SERVICES.has(svc.trim().toLowerCase())),
          )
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
      const startedAt = Date.now()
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
        if (!silent) {
          const remaining = Math.max(0, 150 - (Date.now() - startedAt))
          if (remaining > 0) await new Promise((resolve) => window.setTimeout(resolve, remaining))
        }
        setLogResponse(response)
        setLogsError(null)
      } catch (error) {
        setLogsError(error)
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

  const logEntries: LokiLogEntry[] = useMemo(() => {
    const raw = logResponse?.entries ?? []
    if (logqlMode) return raw
    return raw.filter((entry) => !INTERNAL_LOG_SERVICES.has((entry.service || '').trim().toLowerCase()))
  }, [logResponse?.entries, logqlMode])
  const logsPagination = usePagination(logEntries.length)
  const pagedLogEntries = logsPagination.slice(logEntries)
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
                <FilterPopover
                  activeCount={(serviceFilter !== 'ALL' ? 1 : 0) + (levelFilter !== 'ALL' ? 1 : 0)}
                  onReset={() => {
                    setServiceFilter('ALL')
                    setLevelFilter('ALL')
                  }}
                  ariaLabel="Filtros de registros"
                  disabled={isLogsDisconnected}
                >
                  <div className="filter-popover-field">
                    <label>Servicio</label>
                    <IosSelect
                      ariaLabel="Filtrar por servicio"
                      fullWidth
                      value={serviceFilter}
                      options={serviceOptions}
                      onChange={setServiceFilter}
                    />
                  </div>
                  <div className="filter-popover-field">
                    <label>Nivel</label>
                    <IosSelect
                      ariaLabel="Filtrar por nivel"
                      fullWidth
                      value={levelFilter}
                      options={[
                        { value: 'ALL', label: 'Todos los niveles' },
                        { value: 'info', label: 'Info' },
                        { value: 'warn', label: 'Warn' },
                        { value: 'error', label: 'Error' },
                      ]}
                      onChange={(next) => setLevelFilter(next)}
                    />
                  </div>
                </FilterPopover>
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

          {logsLoading ? (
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
          ) : logsError ? (
            <GlassErrorCard
              {...describeError(logsError)}
              onAction={() => void fetchLogs(false)}
            />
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
                {pagedLogEntries.map((entry) => {
                  const isExpanded = Boolean(expandedIds[entry.id])
                  const ts = formatLogTimestamp(entry.timestamp)
                  const readableMessage = extractReadableLogMessage(entry)
                  const labelPairs = filterDisplayLabels(entry.labels)
                  const hasStructuredJson =
                    entry.structuredJson !== null && entry.structuredJson !== undefined
                  const isCopied = copiedJsonId === entry.id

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
                        <span className="logs-entry-message" title={readableMessage}>
                          {readableMessage}
                        </span>
                      </button>

                      <div className="logs-entry-detail-wrap" aria-hidden={!isExpanded}>
                        <div className="logs-entry-detail-inner">
                          {isExpanded && (
                            <div className="logs-entry-detail">
                              <div className="logs-detail-section">
                                <span className="logs-detail-label">Mensaje</span>
                                <p className="logs-detail-full-msg">{readableMessage}</p>
                              </div>

                              {hasStructuredJson && (
                                <div className="logs-detail-section">
                                  <span className="logs-detail-label">JSON estructurado</span>
                                  <div className="logs-json-wrap">
                                    <button
                                      type="button"
                                      className={`logs-json-copy-btn${isCopied ? ' is-copied' : ''}`}
                                      aria-label="Copiar JSON estructurado"
                                      onClick={() => {
                                        const text = JSON.stringify(entry.structuredJson, null, 2)
                                        void navigator.clipboard?.writeText(text).then(() => {
                                          setCopiedJsonId(entry.id)
                                          window.setTimeout(() => {
                                            setCopiedJsonId((prev) => (prev === entry.id ? null : prev))
                                          }, 1500)
                                        })
                                      }}
                                    >
                                      {isCopied ? 'Copiado' : 'Copiar'}
                                    </button>
                                    <pre className="logs-json-pre">
                                      <code>{renderHighlightedJson(entry.structuredJson)}</code>
                                    </pre>
                                  </div>
                                </div>
                              )}

                              {labelPairs.length > 0 && (
                                <div className="logs-detail-section">
                                  <span className="logs-detail-label">Etiquetas</span>
                                  <div className="logs-labels-grid">
                                    {labelPairs.map(([key, value]) => (
                                      <span key={key} className="logs-label-chip">
                                        <span className="logs-label-chip-key">{key}</span>
                                        <span className="logs-label-chip-sep" aria-hidden="true">=</span>
                                        <span className="logs-label-chip-val">{value}</span>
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
                })}
              </ul>
            </div>
          )}

          {!logsLoading && !logsError && !isLogsDisconnected && (
            <PaginationBar pagination={logsPagination} ariaLabel="Paginación de logs" />
          )}
        </section>
    </div>
  )
}
