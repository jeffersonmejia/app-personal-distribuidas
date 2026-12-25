import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getIncident, getNotifications, loadCsrfToken, markNotificationRead } from '../../shared/api/client'
import type { IncidentDetail, Notification as NotificationItem } from '../../shared/api/contracts'
import { useResource } from '../../shared/api/useResource'
import { useAuth } from '../auth/AuthContext'
import { useLiveEvents } from '../events/LiveEventsContext'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'
import { SkeletonBlock } from '../../shared/ui/Skeleton'

function severityIcon(severity: NotificationItem['severity']): SfIconName {
  if (severity === 'CRITICAL') return 'bolt'
  if (severity === 'WARNING') return 'waveform'
  return 'bell'
}

function severityGroupLabel(severity: NotificationItem['severity']): string {
  if (severity === 'CRITICAL') return 'Críticas'
  if (severity === 'WARNING') return 'Advertencias'
  return 'Informativas'
}

function formatRelativeTime(iso: string): string {
  const date = new Date(iso)
  const diffMinutes = Math.round((Date.now() - date.getTime()) / 60_000)
  if (Number.isFinite(diffMinutes) && diffMinutes >= 0 && diffMinutes < 1) return 'Ahora'
  if (Number.isFinite(diffMinutes) && diffMinutes > 0 && diffMinutes < 60) return `Hace ${diffMinutes} min`
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export function NotificationCenter() {
  const { session, csrfToken } = useAuth()
  const { lastEvent, connection } = useLiveEvents()
  const [open, setOpen] = useState(false)
  const [notifTab, setNotifTab] = useState<'unread' | 'read'>('unread')
  const [page, setPage] = useState(0)
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({})
  const [expandedNotifId, setExpandedNotifId] = useState<string | null>(null)
  const [incidentDetails, setIncidentDetails] = useState<Record<string, IncidentDetail | 'loading' | 'error'>>({})
  const [localReadIds, setLocalReadIds] = useState<Set<string>>(() => new Set())
  const [actionError, setActionError] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const load = useCallback(() => getNotifications(session!.accessToken, page), [session, page])
  // Refresh on every validated event, including status changes for the same incident.
  const refreshKey = useMemo(() => ({ lastEvent, connection }), [lastEvent, connection])
  const resource = useResource(load, refreshKey, 15_000)

  useEffect(() => {
    if (!open) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      triggerRef.current?.focus()
    }
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('keydown', closeOnEscape)
    document.addEventListener('pointerdown', closeOnOutsidePointer)
    return () => {
      document.removeEventListener('keydown', closeOnEscape)
      document.removeEventListener('pointerdown', closeOnOutsidePointer)
    }
  }, [open])

  const markRead = async (id: string) => {
    if (!session) return
    setLocalReadIds((prev) => {
      if (prev.has(id)) return prev
      const next = new Set(prev)
      next.add(id)
      return next
    })
    try {
      const csrf = csrfToken ?? await loadCsrfToken()
      await markNotificationRead(session.accessToken, csrf, id)
      setActionError(false)
      resource.reload()
    } catch {
      setLocalReadIds((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
      setActionError(true)
    }
  }

  const isInternalControlPlane = (item: NotificationItem): boolean => {
    const text = item.title.toLowerCase()
    return text.includes('aiops-app') || text.includes('aiops_db') || text.includes('aiops-postgres') || text.includes('aiops presenta') || text.includes('aiops no responde')
  }

  const effectiveItems = useMemo(() => {
    if (resource.status !== 'ready') return []
    return resource.data.items
      .filter((item) => !isInternalControlPlane(item))
      .map((item) => (localReadIds.has(item.id) ? { ...item, read: true } : item))
  }, [resource, localReadIds])

  const effectiveUnreadCount = useMemo(() => {
    if (resource.status !== 'ready') return 0
    return effectiveItems.filter((item) => !item.read).length
  }, [resource, effectiveItems])

  const markAllVisibleRead = async () => {
    if (!session || resource.status !== 'ready') return
    const unreadIds = effectiveItems.filter((item) => !item.read).map((item) => item.id)
    if (unreadIds.length === 0) return
    setLocalReadIds((prev) => {
      const next = new Set(prev)
      for (const id of unreadIds) next.add(id)
      return next
    })
    try {
      const csrf = csrfToken ?? await loadCsrfToken()
      await Promise.all(unreadIds.map((id) => markNotificationRead(session.accessToken, csrf, id)))
      setActionError(false)
      resource.reload()
    } catch {
      setActionError(true)
      resource.reload()
    }
  }

  const toggleGroup = (groupKey: string) => {
    setExpandedGroups((current) => ({ ...current, [groupKey]: !current[groupKey] }))
  }

  const filteredByTab = useMemo(() => {
    return effectiveItems.filter((item) => {
      if (notifTab === 'unread') {
        return !item.read || expandedNotifId === item.id
      }
      return item.read
    })
  }, [effectiveItems, notifTab, expandedNotifId])

  const readOnPageCount = useMemo(
    () => effectiveItems.filter((item) => item.read).length,
    [effectiveItems],
  )

  const groupedStacks = useMemo(() => {
    if (resource.status !== 'ready') return []
    const order: NotificationItem['severity'][] = ['CRITICAL', 'WARNING', 'INFO']
    const map = new Map<NotificationItem['severity'], NotificationItem[]>()
    for (const item of filteredByTab) {
      const bucket = map.get(item.severity) ?? []
      bucket.push(item)
      map.set(item.severity, bucket)
    }
    return order
      .map((severity) => ({
        key: severity,
        label: severityGroupLabel(severity),
        items: map.get(severity) ?? [],
      }))
      .filter((group) => group.items.length > 0)
  }, [resource.status, filteredByTab])

  const toggleNotificationDetail = async (item: NotificationItem) => {
    if (!item.read) void markRead(item.id)
    if (expandedNotifId === item.id) {
      setExpandedNotifId(null)
      return
    }
    setExpandedNotifId(item.id)
    if (!session || incidentDetails[item.incidentId]) return
    setIncidentDetails((prev) => ({ ...prev, [item.incidentId]: 'loading' }))
    try {
      const detail = await getIncident(session.accessToken, item.incidentId)
      setIncidentDetails((prev) => ({ ...prev, [item.incidentId]: detail }))
    } catch {
      setIncidentDetails((prev) => ({ ...prev, [item.incidentId]: 'error' }))
    }
  }

  const renderCard = (item: NotificationItem) => {
    const isExpanded = expandedNotifId === item.id
    const detail = incidentDetails[item.incidentId]
    return (
      <li key={item.id} className={`ios-notif-card ${item.read ? 'is-read' : 'is-unread'}${isExpanded ? ' is-expanded' : ''}`}>
        <button
          type="button"
          className="ios-notif-link ios-notif-toggle"
          aria-expanded={isExpanded}
          onClick={() => void toggleNotificationDetail(item)}
        >
          <span className={`ios-notif-avatar severity-${item.severity.toLowerCase()}`} aria-hidden="true">
            <SfIcon name={severityIcon(item.severity)} size={15} />
          </span>
          <div className="ios-notif-body">
            <div className="ios-notif-topline">
              <span className="ios-notif-app">
                {!item.read && <i className="ios-unread-dot" aria-hidden="true" />}
                {item.status.replaceAll('_', ' ')}
              </span>
              <time className="ios-notif-time">{formatRelativeTime(item.occurredAt)}</time>
            </div>
            <strong className="ios-notif-title">{item.title}</strong>
          </div>
        </button>

        {isExpanded && (
          <div className="ios-notif-inline-detail">
            {detail === 'loading' || !detail ? (
              <div className="ios-notif-inline-skeleton">
                <SkeletonBlock width="85%" height="0.72rem" radius="9999px" />
                <SkeletonBlock width="60%" height="0.72rem" radius="9999px" />
              </div>
            ) : detail === 'error' ? (
              <p className="ios-notif-detail-text">No se pudo cargar el detalle del incidente.</p>
            ) : (
              <>
                <div className="ios-notif-detail-meta">
                  <span>Servicio: <strong>{detail.serviceId}</strong></span>
                  <span>Observado: {new Date(detail.lastObservedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
                </div>
                {detail.probableCause && (
                  <p className="ios-notif-detail-text">
                    <strong>Causa probable:</strong> {detail.probableCause}
                  </p>
                )}
                {detail.affectedServices.length > 0 && (
                  <div className="ios-notif-affected">
                    {detail.affectedServices.map((svc) => (
                      <span key={svc} className="service-tech-pill">{svc}</span>
                    ))}
                  </div>
                )}
                {detail.timeline.length > 0 && (
                  <ul className="service-activity-steps">
                    {detail.timeline.slice(-3).reverse().map((entry, idx) => (
                      <li key={`${entry.at}-${idx}`}>
                        <time>{new Date(entry.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
                        <span>{entry.summary}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        )}

        {!item.read && (
          <div className="ios-notif-actions">
            <button type="button" className="ios-notif-read-btn" onClick={() => void markRead(item.id)}>
              Marcar como leída
            </button>
          </div>
        )}
      </li>
    )
  }

  return (
    <div className="notification-center" ref={containerRef}>
      <button
        ref={triggerRef}
        className="icon-button header-icon-btn notification-trigger"
        type="button"
        aria-expanded={open}
        aria-controls="notification-panel"
        aria-label={`Notificaciones${resource.status === 'ready' ? `, ${effectiveUnreadCount} sin leer` : ''}`}
        title="Notificaciones"
        onClick={() => setOpen((value) => !value)}
      >
        <SfIcon name="bell" size={16} />
        <span className="notification-label">Notificaciones</span>
        {resource.status === 'ready' && effectiveUnreadCount > 0 && (
          <span className="notification-count">{effectiveUnreadCount > 99 ? '99+' : effectiveUnreadCount}</span>
        )}
      </button>

      <section className="notification-panel" id="notification-panel" aria-label="Historial de notificaciones" hidden={!open}>
        <div className="notification-heading">
          <h2>Notificaciones</h2>
          <div className="inline-pills">
            {resource.status === 'ready' && notifTab === 'unread' && effectiveUnreadCount > 0 && (
              <button type="button" className="ios-notif-collapse-btn" onClick={() => void markAllVisibleRead()}>
                Leer todas
              </button>
            )}
            <span className="ios-notif-summary-pill">
              {resource.status === 'ready' ? `${effectiveUnreadCount} sin leer` : 'Conteo desconocido'}
            </span>
          </div>
        </div>

        <div className="ios-segmented-control ios-notif-tabs" role="tablist" aria-label="Filtrar notificaciones">
          <button
            type="button"
            role="tab"
            aria-selected={notifTab === 'unread'}
            className={`ios-segment${notifTab === 'unread' ? ' is-active' : ''}`}
            onClick={() => {
              setNotifTab('unread')
              setExpandedNotifId(null)
            }}
          >
            No leídas{resource.status === 'ready' ? ` (${effectiveUnreadCount})` : ''}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={notifTab === 'read'}
            className={`ios-segment${notifTab === 'read' ? ' is-active' : ''}`}
            onClick={() => {
              setNotifTab('read')
              setExpandedNotifId(null)
            }}
          >
            Leídas{resource.status === 'ready' ? ` (${readOnPageCount})` : ''}
          </button>
        </div>

        {resource.status === 'loading' && (
          <div className="ios-notif-skeletons" role="status" aria-busy="true">
            <span className="sr-only">Cargando notificaciones…</span>
            {Array.from({ length: 3 }).map((_, index) => (
              <div key={index} className="ios-notif-card" aria-hidden="true">
                <div className="ios-notif-link">
                  <SkeletonBlock width="2.1rem" height="2.1rem" radius="9999px" />
                  <div className="ios-notif-body">
                    <SkeletonBlock width="55%" height="0.7rem" radius="9999px" />
                    <SkeletonBlock width="90%" height="0.9rem" radius="9999px" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {resource.status === 'error' && (
          <div className="notice notice-error" role="alert">
            No se pudo leer el historial.
            <button className="button button-secondary" onClick={resource.reload}>Reintentar</button>
          </div>
        )}

        {resource.status === 'ready' && groupedStacks.length === 0 && (
          <div className="ios-notif-empty">
            <span className="ios-notif-empty-icon" aria-hidden="true">
              <SfIcon name="bell" size={20} />
            </span>
            <p>
              {notifTab === 'unread' ? 'No tienes notificaciones sin leer.' : 'No hay notificaciones leídas en esta página.'}
            </p>
          </div>
        )}

        {resource.status === 'ready' && groupedStacks.length > 0 && (
          <div className="ios-notif-groups">
            {groupedStacks.map((group) => {
              const isStackable = group.items.length > 1
              const isExpanded = Boolean(expandedGroups[group.key]) || !isStackable
              const topItem = group.items[0]
              const extraCount = group.items.length - 1
              const unreadInGroup = group.items.filter((item) => !item.read).length

              return (
                <div key={group.key} className="ios-notif-section">
                  <div className="ios-notif-section-header">
                    <span>{group.label}</span>
                    {isStackable && isExpanded ? (
                      <button
                        type="button"
                        className="ios-notif-collapse-btn"
                        onClick={() => toggleGroup(group.key)}
                      >
                        Mostrar menos
                      </button>
                    ) : (
                      <span className="ios-notif-section-count">{group.items.length}</span>
                    )}
                  </div>

                  {!isExpanded && topItem ? (
                    <button
                      type="button"
                      className="ios-notif-stack-trigger"
                      aria-expanded="false"
                      onClick={() => toggleGroup(group.key)}
                    >
                      {extraCount >= 2 && <span className="ios-stack-ghost ios-stack-ghost-2" aria-hidden="true" />}
                      <span className="ios-stack-ghost ios-stack-ghost-1" aria-hidden="true" />
                      <div className={`ios-notif-card ios-stack-front ${unreadInGroup > 0 ? 'is-unread' : 'is-read'}`}>
                        <div className="ios-notif-link">
                          <span className={`ios-notif-avatar severity-${topItem.severity.toLowerCase()}`} aria-hidden="true">
                            <SfIcon name={severityIcon(topItem.severity)} size={15} />
                          </span>
                          <div className="ios-notif-body">
                            <div className="ios-notif-topline">
                              <span className="ios-notif-app">
                                {unreadInGroup > 0 && <i className="ios-unread-dot" aria-hidden="true" />}
                                {topItem.status.replaceAll('_', ' ')}
                              </span>
                              <time className="ios-notif-time">{formatRelativeTime(topItem.occurredAt)}</time>
                            </div>
                            <strong className="ios-notif-title">{topItem.title}</strong>
                            <span className="ios-stack-more">
                              +{extraCount} {extraCount === 1 ? 'notificación más' : 'notificaciones más'}
                            </span>
                          </div>
                        </div>
                      </div>
                    </button>
                  ) : (
                    <ul className="notification-list">{group.items.map(renderCard)}</ul>
                  )}
                </div>
              )
            })}

            <div className="notification-pagination">
              <span>Página {resource.data.page + 1} de {Math.max(resource.data.totalPages, 1)}</span>
              <div>
                <button className="text-button" type="button" disabled={resource.data.page === 0} onClick={() => setPage((value) => Math.max(value - 1, 0))}>Anterior</button>
                <button className="text-button" type="button" disabled={resource.data.page + 1 >= resource.data.totalPages} onClick={() => setPage((value) => value + 1)}>Siguiente</button>
              </div>
            </div>
          </div>
        )}

        {actionError && <p className="field-error" role="alert">No se pudo actualizar la marca de lectura.</p>}
      </section>
    </div>
  )
}
