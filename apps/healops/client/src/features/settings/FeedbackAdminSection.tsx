import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  deleteAppFeedback,
  listAppFeedback,
  loadCsrfToken,
  updateAppFeedbackStatus,
} from '../../shared/api/client'
import {
  FEEDBACK_SECTIONS,
  parseFeedbackCategory,
  type AppFeedbackItem,
  type AppFeedbackStatus,
  type AppFeedbackType,
  type FeedbackSection,
} from '../../shared/api/contracts'
import { IosSelect } from '../../shared/ui/IosSelect'
import { EmptyState } from '../../shared/ui/ResourceMessage'
import { SfIcon } from '../../shared/ui/SfIcon'
import { isDeveloper as checkIsDeveloper, useAuth } from '../auth/AuthContext'
import { useUserProfile } from '../auth/useUserProfile'
import { FEEDBACK_UPDATED_EVENT } from '../shell/FeedbackModal'
import { FeedbackMapView } from './FeedbackMapView'

const SPANISH_SHORT_MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

function formatSpanishTime(date: Date): string {
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

function formatSpanishRelativeDate(iso: string): { label: string; full: string } {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return { label: iso, full: iso }
  const full = date.toLocaleString('es-ES', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
  const now = new Date()
  const diffSec = Math.floor((now.getTime() - date.getTime()) / 1000)

  if (diffSec >= 0 && diffSec < 60) return { label: 'Hace un momento', full }
  if (diffSec >= 60 && diffSec < 3600) {
    return { label: `Hace ${Math.floor(diffSec / 60)} min`, full }
  }

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const startOfTarget = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const dayDiff = Math.round((startOfToday - startOfTarget) / 86_400_000)
  const hhmm = formatSpanishTime(date)

  if (dayDiff === 0) return { label: `Hoy, ${hhmm}`, full }
  if (dayDiff === 1) return { label: `Ayer, ${hhmm}`, full }

  const day = date.getDate()
  const month = SPANISH_SHORT_MONTHS[date.getMonth()] ?? ''
  if (date.getFullYear() === now.getFullYear()) return { label: `${day} ${month}, ${hhmm}`, full }
  return { label: `${day} ${month} ${date.getFullYear()}, ${hhmm}`, full }
}

function statusTone(status: AppFeedbackStatus): string {
  switch (status) {
    case 'Nuevo':
      return 'tone-amber'
    case 'En revisión':
      return 'tone-gray'
    case 'Resuelto':
      return 'tone-green'
  }
}

interface FeedbackAdminSectionProps {
  isDeveloper: boolean
}

export function FeedbackAdminSection({ isDeveloper }: FeedbackAdminSectionProps) {
  const { session, csrfToken } = useAuth()
  const { profile } = useUserProfile(session?.userId)
  const [items, setItems] = useState<AppFeedbackItem[]>([])
  const [viewMode, setViewMode] = useState<'table' | 'map'>('table')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [mutatingId, setMutatingId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [typeFilter, setTypeFilter] = useState<'ALL' | AppFeedbackType>('ALL')
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | FeedbackSection>('ALL')
  const [statusFilter, setStatusFilter] = useState<'ALL' | AppFeedbackStatus>('ALL')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(5)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [quickLookSrc, setQuickLookSrc] = useState<string | null>(null)
  const [quickLookZoomed, setQuickLookZoomed] = useState(false)
  const [openMenuId, setOpenMenuId] = useState<string | null>(null)
  const [menuPosition, setMenuPosition] = useState<{ top: number; right: number; openAbove: boolean } | null>(null)
  const menuPopoverRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query), 220)
    return () => window.clearTimeout(timer)
  }, [query])

  const fetchFeedback = useCallback(async () => {
    if (!session || !isDeveloper || !checkIsDeveloper(session.role)) return
    setLoading(true)
    try {
      const response = await listAppFeedback(session.accessToken, {
        q: debouncedQuery,
        type: typeFilter,
        category: categoryFilter,
        status: statusFilter,
      })
      setItems(response.items)
      setPage(1)
      setLoadError(null)
    } catch {
      setLoadError('No se pudo cargar el listado de feedback desde el servidor.')
    } finally {
      setLoading(false)
    }
  }, [session, isDeveloper, debouncedQuery, typeFilter, categoryFilter, statusFilter])

  useEffect(() => {
    void fetchFeedback()
  }, [fetchFeedback])

  useEffect(() => {
    const onUpdated = () => {
      void fetchFeedback()
    }
    window.addEventListener(FEEDBACK_UPDATED_EVENT, onUpdated)
    return () => window.removeEventListener(FEEDBACK_UPDATED_EVENT, onUpdated)
  }, [fetchFeedback])

  const closeRowMenu = useCallback(() => {
    setOpenMenuId(null)
    setMenuPosition(null)
  }, [])

  useEffect(() => {
    if (!openMenuId) return
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (menuPopoverRef.current?.contains(target)) return
      closeRowMenu()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeRowMenu()
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('scroll', closeRowMenu, true)
    window.addEventListener('resize', closeRowMenu)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', closeRowMenu, true)
      window.removeEventListener('resize', closeRowMenu)
    }
  }, [openMenuId, closeRowMenu])

  useEffect(() => {
    if (!selectedId && !quickLookSrc) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      if (quickLookSrc) {
        setQuickLookSrc(null)
        setQuickLookZoomed(false)
      } else if (selectedId) {
        setSelectedId(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectedId, quickLookSrc])

  const openQuickLook = (src: string) => {
    setQuickLookZoomed(false)
    setQuickLookSrc(src)
  }

  const selectedItem = useMemo(
    () => items.find((item) => item.id === selectedId) ?? null,
    [items, selectedId],
  )
  const openMenuItem = useMemo(
    () => items.find((item) => item.id === openMenuId) ?? null,
    [items, openMenuId],
  )

  if (!isDeveloper || !session || !checkIsDeveloper(session.role)) {
    return null
  }

  const isCurrentUser = (item: AppFeedbackItem) =>
    Boolean(
      (session.userId && item.userId === session.userId)
      || (session.username && item.authorUsername === session.username),
    )

  const currentUserFullName = [profile.firstNames.trim(), profile.lastNames.trim()].filter(Boolean).join(' ')

  const resolveAuthorName = (item: AppFeedbackItem): string => {
    const raw = item.authorName.trim()
    if (isCurrentUser(item) && currentUserFullName) {
      if (!raw || raw.toLowerCase() === item.authorUsername.trim().toLowerCase()) {
        return currentUserFullName
      }
    }
    return raw || item.authorUsername || 'Usuario'
  }

  const toggleRowMenu = (id: string, button: HTMLButtonElement) => {
    if (openMenuId === id) {
      closeRowMenu()
      return
    }
    const rect = button.getBoundingClientRect()
    const spaceBelow = window.innerHeight - rect.bottom
    const openAbove = spaceBelow < 210 && rect.top > 210
    setOpenMenuId(id)
    setMenuPosition({
      top: openAbove ? rect.top - 6 : rect.bottom + 6,
      right: Math.max(12, window.innerWidth - rect.right),
      openAbove,
    })
  }

  const handleStatusChange = async (id: string, nextStatus: AppFeedbackStatus) => {
    if (mutatingId) return
    setMutatingId(id)
    closeRowMenu()
    try {
      const csrf = csrfToken ?? (await loadCsrfToken())
      const updated = await updateAppFeedbackStatus(session.accessToken, csrf, id, nextStatus)
      setItems((prev) => prev.map((item) => (item.id === id ? updated : item)))
      setLoadError(null)
    } catch {
      setLoadError('No se pudo actualizar el estado del reporte.')
    } finally {
      setMutatingId(null)
    }
  }

  const handleDelete = async (id: string) => {
    if (mutatingId) return
    setMutatingId(id)
    closeRowMenu()
    try {
      const csrf = csrfToken ?? (await loadCsrfToken())
      await deleteAppFeedback(session.accessToken, csrf, id)
      setItems((prev) => prev.filter((item) => item.id !== id))
      if (selectedId === id) setSelectedId(null)
      setLoadError(null)
    } catch {
      setLoadError('No se pudo eliminar el reporte.')
    } finally {
      setMutatingId(null)
    }
  }

  const hasActiveFilters =
    Boolean(query.trim()) || typeFilter !== 'ALL' || categoryFilter !== 'ALL' || statusFilter !== 'ALL'

  const totalPages = Math.max(1, Math.ceil(items.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const pageStart = (safePage - 1) * pageSize
  const pagedItems = items.slice(pageStart, pageStart + pageSize)

  return (
    <section className="page-stack" aria-label="Feedback de HealOps">
      <div className="crud-toolbar settings-glass-toolbar">
        <span className="crud-search-wrap">
          <SfIcon name="search" size={14} className="navbar-app-icon" />
          <input
            className="glass-input"
            type="search"
            aria-label="Buscar feedback"
            placeholder="Buscar por autor, mensaje o ubicación"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setPage(1)
            }}
          />
        </span>

        <IosSelect
          ariaLabel="Filtrar por tipo"
          value={typeFilter}
          options={[
            { value: 'ALL', label: 'Todos los tipos' },
            { value: 'Fallo de la app', label: 'Fallo de la app' },
            { value: 'Sugerencia', label: 'Sugerencia' },
          ]}
          onChange={(next) => {
            setTypeFilter(next)
            setPage(1)
          }}
        />

        <IosSelect
          ariaLabel="Filtrar por sección"
          value={categoryFilter}
          options={[
            { value: 'ALL', label: 'Todas las secciones' },
            ...FEEDBACK_SECTIONS.map((item) => ({ value: item, label: item })),
          ]}
          onChange={(next) => {
            setCategoryFilter(next)
            setPage(1)
          }}
        />

        <IosSelect
          ariaLabel="Filtrar por estado"
          value={statusFilter}
          options={[
            { value: 'ALL', label: 'Todos los estados' },
            { value: 'Nuevo', label: 'Nuevo' },
            { value: 'En revisión', label: 'En revisión' },
            { value: 'Resuelto', label: 'Resuelto' },
          ]}
          onChange={(next) => {
            setStatusFilter(next)
            setPage(1)
          }}
        />

        {viewMode === 'table' && items.length > pageSize && (
          <IosSelect
            ariaLabel="Filas por página"
            value={String(pageSize)}
            options={[
              { value: '5', label: '5 por página' },
              { value: '10', label: '10 por página' },
              { value: '20', label: '20 por página' },
            ]}
            onChange={(next) => {
              setPageSize(Number(next))
              setPage(1)
            }}
          />
        )}

        <button
          type="button"
          className={`training-cfg-ghost-btn feedback-map-toggle-btn${viewMode === 'map' ? ' is-active' : ''}`}
          aria-pressed={viewMode === 'map'}
          aria-label={viewMode === 'map' ? 'Ver como tabla' : 'Ver en modo mapa'}
          title={viewMode === 'map' ? 'Volver a tabla' : 'Ver en modo mapa'}
          onClick={() => setViewMode((m) => (m === 'map' ? 'table' : 'map'))}
        >
          <SfIcon name="map" size={15} />
        </button>
      </div>

      {loadError && (
        <p className="field-error" role="alert">
          {loadError}
        </p>
      )}

      {loading && items.length === 0 ? (
        <EmptyState>Cargando comentarios…</EmptyState>
      ) : viewMode === 'map' ? (
        <FeedbackMapView
          items={items}
          onSelectItem={(item) => setSelectedId(item.id)}
          onOpenQuickLook={openQuickLook}
        />
      ) : items.length === 0 ? (
        <EmptyState>
          {hasActiveFilters
            ? 'No se encontraron reportes que coincidan con los filtros actuales.'
            : 'Todavía no hay comentarios enviados desde Feedback de HealOps.'}
        </EmptyState>
      ) : (
        <div className="settings-clean-table-wrap">
          <table className="crud-table settings-clean-table feedback-admin-table" aria-label="Feedback recibido">
            <thead>
              <tr>
                <th>Autor</th>
                <th>Tipo</th>
                <th>Mensaje</th>
                <th>Ubicación</th>
                <th>Estado</th>
                <th>Fecha</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {pagedItems.map((item) => {
                const dateInfo = formatSpanishRelativeDate(item.createdAt)
                const self = isCurrentUser(item)
                const menuOpen = openMenuId === item.id
                const locationText =
                  item.locationLabel
                  || (item.latitude !== null && item.longitude !== null
                    ? `${item.latitude.toFixed(4)}, ${item.longitude.toFixed(4)}`
                    : '—')
                return (
                  <tr
                    key={item.id}
                    className="settings-app-row"
                    onClick={() => setSelectedId(item.id)}
                  >
                    <td className="feedback-author-cell">
                      <div className="feedback-cell-stack">
                        <strong>
                          {resolveAuthorName(item)}
                          {self && <span className="feedback-self-tag"> (Tú)</span>}
                        </strong>
                        {item.authorUsername && (
                          <span className="feedback-author-handle">@{item.authorUsername}</span>
                        )}
                      </div>
                    </td>
                    <td className="feedback-type-cell">
                      <div className="feedback-cell-stack">
                        <span className="feedback-type-primary">{item.type}</span>
                        <span className="feedback-category-sub" title={item.category || 'General'}>
                          {(() => {
                            const parsed = parseFeedbackCategory(item.category || 'General')
                            return parsed.subtopic ? `${parsed.section} — ${parsed.subtopic}` : parsed.section
                          })()}
                        </span>
                      </div>
                    </td>
                    <td className="feedback-message-cell">
                      <span className="feedback-message-line">
                        <span className="feedback-message-summary">{item.message}</span>
                        {item.screenshot && (
                          <button
                            type="button"
                            className="feedback-shot-trigger"
                            title="Ver captura en Quick Look"
                            aria-label="Ver captura de pantalla"
                            onClick={(event) => {
                              event.stopPropagation()
                              openQuickLook(item.screenshot!)
                            }}
                          >
                            <SfIcon name="camera" size={13} />
                          </button>
                        )}
                      </span>
                    </td>
                    <td className="feedback-location-cell" title={locationText === '—' ? 'Sin ubicación' : locationText}>
                      {locationText}
                    </td>
                    <td>
                      <span className={`status-traffic-pill service-node-pill ${statusTone(item.status)}`}>
                        <i className="traffic-dot" aria-hidden="true" />
                        <span>{item.status}</span>
                      </span>
                    </td>
                    <td className="crud-date" title={dateInfo.full}>{dateInfo.label}</td>
                    <td className="crud-table-actions" onClick={(event) => event.stopPropagation()}>
                      <button
                        type="button"
                        className={`crud-overflow-btn${menuOpen ? ' is-open' : ''}`}
                        aria-haspopup="menu"
                        aria-expanded={menuOpen}
                        aria-label={`Acciones del reporte de ${item.authorName}`}
                        title="Acciones"
                        disabled={mutatingId === item.id}
                        onClick={(event) => {
                          event.stopPropagation()
                          toggleRowMenu(item.id, event.currentTarget)
                        }}
                      >
                        <SfIcon name="ellipsis" size={16} />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {viewMode === 'table' && items.length > pageSize && (
        <div className="pagination" role="navigation" aria-label="Paginación de feedback">
          <span className="muted">
            Mostrando {pageStart + 1}–{Math.min(pageStart + pageSize, items.length)} de {items.length}
          </span>
          <div>
            <button
              type="button"
              className="training-cfg-ghost-btn"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Anterior
            </button>
            <span className="muted">
              Página {safePage} de {totalPages}
            </span>
            <button
              type="button"
              className="training-cfg-ghost-btn"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Siguiente
            </button>
          </div>
        </div>
      )}

      {openMenuItem && menuPosition && createPortal(
        <div
          ref={menuPopoverRef}
          className={`crud-action-popover${menuPosition.openAbove ? ' is-above' : ''}`}
          role="menu"
          aria-label={`Acciones del reporte de ${resolveAuthorName(openMenuItem)}`}
          style={{ top: `${menuPosition.top}px`, right: `${menuPosition.right}px` }}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            role="menuitem"
            className="crud-popover-item"
            disabled={openMenuItem.status === 'Nuevo' || mutatingId === openMenuItem.id}
            onClick={() => void handleStatusChange(openMenuItem.id, 'Nuevo')}
          >
            <span>Marcar como Nuevo</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="crud-popover-item"
            disabled={openMenuItem.status === 'En revisión' || mutatingId === openMenuItem.id}
            onClick={() => void handleStatusChange(openMenuItem.id, 'En revisión')}
          >
            <span>Marcar En revisión</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="crud-popover-item"
            disabled={openMenuItem.status === 'Resuelto' || mutatingId === openMenuItem.id}
            onClick={() => void handleStatusChange(openMenuItem.id, 'Resuelto')}
          >
            <span>Marcar Resuelto</span>
          </button>
          <div className="crud-popover-divider" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="crud-popover-item is-danger"
            disabled={mutatingId === openMenuItem.id}
            onClick={() => void handleDelete(openMenuItem.id)}
          >
            <SfIcon name="trash" size={14} />
            <span>Eliminar</span>
          </button>
        </div>,
        document.body,
      )}

      {selectedItem && createPortal(
        <div
          className="feedback-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSelectedId(null)
          }}
        >
          <div
            className="feedback-modal-card feedback-detail-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="feedback-detail-title"
          >
            <div className="feedback-modal-header feedback-detail-header">
              <div className="feedback-detail-heading">
                <h2 id="feedback-detail-title" className="feedback-modal-title">
                  {selectedItem.type}
                </h2>
                <div className="feedback-detail-subtitle">
                  <span className="feedback-detail-author">
                    {resolveAuthorName(selectedItem)}
                    {isCurrentUser(selectedItem) && ' (Tú)'}
                  </span>
                  {selectedItem.authorUsername && (
                    <span className="feedback-detail-handle">@{selectedItem.authorUsername}</span>
                  )}
                  <span className="feedback-detail-sep" aria-hidden="true">—</span>
                  <span className="feedback-detail-date">
                    {formatSpanishRelativeDate(selectedItem.createdAt).full}
                  </span>
                </div>
              </div>
              <div className="feedback-detail-header-actions">
                <IosSelect
                  ariaLabel="Cambiar estado del reporte"
                  value={selectedItem.status}
                  disabled={mutatingId === selectedItem.id}
                  options={[
                    { value: 'Nuevo', label: 'Nuevo' },
                    { value: 'En revisión', label: 'En revisión' },
                    { value: 'Resuelto', label: 'Resuelto' },
                  ]}
                  onChange={(next) => void handleStatusChange(selectedItem.id, next)}
                />
                <button
                  type="button"
                  className="feedback-modal-close"
                  aria-label="Cerrar detalle"
                  onClick={() => setSelectedId(null)}
                >
                  ×
                </button>
              </div>
            </div>

            <div className="feedback-detail-body">
              <p className="feedback-detail-message">{selectedItem.message}</p>

              {selectedItem.screenshot && (
                <button
                  type="button"
                  className="feedback-detail-shot feedback-detail-shot-btn"
                  aria-label="Ampliar captura de pantalla"
                  onClick={() => openQuickLook(selectedItem.screenshot!)}
                >
                  <img
                    src={selectedItem.screenshot}
                    alt="Captura de pantalla del reporte"
                  />
                  <span className="feedback-shot-expand-hint" aria-hidden="true">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M15 3h6v6" />
                      <path d="M9 21H3v-6" />
                      <path d="M21 3l-7 7" />
                      <path d="M3 21l7-7" />
                    </svg>
                  </span>
                </button>
              )}

              <dl className="feedback-inspector" aria-label="Detalles técnicos del reporte">
                <div className="feedback-inspector-row">
                  <dt>Sección y tema</dt>
                  <dd>{selectedItem.category || 'General'}</dd>
                </div>

                <div className="feedback-inspector-row">
                  <dt>Ruta</dt>
                  <dd><code>{selectedItem.route}</code></dd>
                </div>

                <div className="feedback-inspector-row">
                  <dt>Tema y acento</dt>
                  <dd>
                    <span className="feedback-meta-accent">
                      <span
                        className="app-color-dot"
                        style={{ background: selectedItem.accentColor }}
                        aria-hidden="true"
                      />
                      <span>{selectedItem.theme === 'dark' ? 'Oscuro' : 'Claro'}</span>
                      <code className="feedback-accent-hex">{selectedItem.accentColor}</code>
                    </span>
                  </dd>
                </div>

                <div className="feedback-inspector-row">
                  <dt>Resolución</dt>
                  <dd>{selectedItem.viewport || '—'}</dd>
                </div>

                <div className="feedback-inspector-row">
                  <dt>Ubicación</dt>
                  <dd>
                    {selectedItem.latitude !== null && selectedItem.longitude !== null ? (
                      <a
                        className="feedback-map-link"
                        href={`https://www.openstreetmap.org/?mlat=${encodeURIComponent(selectedItem.latitude)}&mlon=${encodeURIComponent(selectedItem.longitude)}#map=15/${encodeURIComponent(selectedItem.latitude)}/${encodeURIComponent(selectedItem.longitude)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {selectedItem.locationLabel || `${selectedItem.latitude.toFixed(4)}, ${selectedItem.longitude.toFixed(4)}`}
                      </a>
                    ) : (
                      <span>{selectedItem.locationLabel || 'No disponible'}</span>
                    )}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="feedback-detail-footer">
              <button
                type="button"
                className="feedback-delete-link"
                disabled={mutatingId === selectedItem.id}
                onClick={() => void handleDelete(selectedItem.id)}
              >
                Eliminar reporte
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {quickLookSrc && createPortal(
        <div
          className="quicklook-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Vista rápida de captura"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setQuickLookSrc(null)
              setQuickLookZoomed(false)
            }
          }}
        >
          <button
            type="button"
            className="quicklook-close-btn"
            aria-label="Cerrar vista rápida"
            onClick={() => {
              setQuickLookSrc(null)
              setQuickLookZoomed(false)
            }}
          >
            ×
          </button>
          <div
            className={`quicklook-stage${quickLookZoomed ? ' is-zoomed' : ''}`}
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) {
                setQuickLookSrc(null)
                setQuickLookZoomed(false)
              }
            }}
          >
            <img
              src={quickLookSrc}
              alt="Captura a pantalla completa"
              className={`quicklook-image${quickLookZoomed ? ' is-zoomed' : ''}`}
              onClick={() => setQuickLookZoomed((z) => !z)}
            />
          </div>
        </div>,
        document.body,
      )}
    </section>
  )
}
