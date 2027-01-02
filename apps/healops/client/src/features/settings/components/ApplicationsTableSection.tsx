import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type {
  ApplicationEnvironment,
  SupervisedApplicationList,
} from '../../../shared/api/contracts'
import type { ResourceState } from '../../../shared/api/useResource'
import { DEFAULT_ACCENT_COLOR } from '../../../shared/theme/initializeTheme'
import { IosSelect } from '../../../shared/ui/IosSelect'
import { EmptyState, ResourceMessage } from '../../../shared/ui/ResourceMessage'
import { SfIcon } from '../../../shared/ui/SfIcon'
import {
  formatSpanishRelativeDate,
  type EditorSection,
  type SettingsFeedback,
} from './settingsFormHelpers'

interface ApplicationsTableSectionProps {
  appsResource: ResourceState<SupervisedApplicationList> & { reload: () => void }
  isAdmin: boolean
  savingApp: boolean
  listFeedback: SettingsFeedback | null
  onOpenAppWorkspace: (id: string, section?: EditorSection) => void
  onDeleteApplicationById: (targetId: string) => Promise<void>
}

export function ApplicationsTableSection({
  appsResource,
  isAdmin,
  savingApp,
  listFeedback,
  onOpenAppWorkspace,
  onDeleteApplicationById,
}: ApplicationsTableSectionProps) {
  const [appQuery, setAppQuery] = useState('')
  const [envFilter, setEnvFilter] = useState<'ALL' | ApplicationEnvironment>('ALL')
  const [appsPage, setAppsPage] = useState(1)
  const [appsPageSize, setAppsPageSize] = useState(5)

  const [confirmDeleteRowId, setConfirmDeleteRowId] = useState<string | null>(null)
  const [openMenuAppId, setOpenMenuAppId] = useState<string | null>(null)
  const [menuPosition, setMenuPosition] = useState<{ top: number; right: number; openAbove: boolean } | null>(null)
  const menuPopoverRef = useRef<HTMLDivElement>(null)

  const appItems = useMemo(
    () => (appsResource.status === 'ready' ? appsResource.data.items : []),
    [appsResource],
  )

  const filteredApps = useMemo(() => {
    const query = appQuery.trim().toLowerCase()
    return appItems.filter((app) => {
      if (envFilter !== 'ALL' && app.environment !== envFilter) return false
      if (!query) return true
      return (
        app.name.toLowerCase().includes(query)
        || app.slug.toLowerCase().includes(query)
        || app.environment.toLowerCase().includes(query)
      )
    })
  }, [appItems, appQuery, envFilter])

  const totalAppPages = Math.max(1, Math.ceil(filteredApps.length / appsPageSize))
  const safeAppsPage = Math.min(appsPage, totalAppPages)
  const appsStart = (safeAppsPage - 1) * appsPageSize
  const pagedApps = filteredApps.slice(appsStart, appsStart + appsPageSize)

  const closeRowMenu = useCallback(() => {
    setOpenMenuAppId(null)
    setMenuPosition(null)
    setConfirmDeleteRowId(null)
  }, [])

  useEffect(() => {
    if (!openMenuAppId) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeRowMenu()
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      if (menuPopoverRef.current?.contains(target)) return
      if (target?.closest('.crud-overflow-btn')) return
      closeRowMenu()
    }
    const onViewportChange = () => closeRowMenu()
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('resize', onViewportChange)
    window.addEventListener('scroll', onViewportChange, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('resize', onViewportChange)
      window.removeEventListener('scroll', onViewportChange, true)
    }
  }, [openMenuAppId, closeRowMenu])

  const toggleRowMenu = (appId: string, trigger: HTMLButtonElement) => {
    if (openMenuAppId === appId) {
      closeRowMenu()
      return
    }
    const rect = trigger.getBoundingClientRect()
    const spaceBelow = window.innerHeight - rect.bottom
    const openAbove = spaceBelow < 190 && rect.top > 190
    setConfirmDeleteRowId(null)
    setOpenMenuAppId(appId)
    setMenuPosition({
      top: openAbove ? rect.top - 6 : rect.bottom + 6,
      right: Math.max(12, window.innerWidth - rect.right),
      openAbove,
    })
  }

  return (
    <section className="page-stack">
      {listFeedback && (
        <p
          className={listFeedback.kind === 'error' ? 'field-error' : 'feedback-success'}
          role={listFeedback.kind === 'error' ? 'alert' : 'status'}
        >
          {listFeedback.text}
        </p>
      )}

      <div className="crud-toolbar settings-glass-toolbar settings-apps-toolbar">
        <span className="crud-search-wrap settings-apps-search-wrap">
          <SfIcon name="search" size={14} className="navbar-app-icon" />
          <input
            className="glass-input"
            type="search"
            aria-label="Buscar aplicación"
            placeholder="Buscar por nombre, slug o entorno"
            value={appQuery}
            onChange={(event) => {
              setAppQuery(event.target.value)
              setAppsPage(1)
            }}
          />
        </span>
        <div className="settings-apps-toolbar-actions">
          <IosSelect
            ariaLabel="Filtrar por entorno"
            icon="server"
            value={envFilter}
            options={[
              { value: 'ALL', label: 'Todos los entornos' },
              { value: 'LOCAL', label: 'LOCAL' },
              { value: 'DEVELOPMENT', label: 'DEVELOPMENT' },
              { value: 'STAGING', label: 'STAGING' },
              { value: 'PRODUCTION', label: 'PRODUCTION' },
            ]}
            onChange={(next) => {
              setEnvFilter(next)
              setAppsPage(1)
            }}
          />
          {filteredApps.length > appsPageSize && (
            <IosSelect
              ariaLabel="Filas por página"
              value={String(appsPageSize)}
              options={[
                { value: '5', label: '5 por página' },
                { value: '10', label: '10 por página' },
                { value: '20', label: '20 por página' },
              ]}
              onChange={(next) => {
                setAppsPageSize(Number(next))
                setAppsPage(1)
              }}
            />
          )}
        </div>
      </div>

      <ResourceMessage state={appsResource} onRetry={appsResource.reload}>
        {(result) => result.items.length === 0 ? (
          <EmptyState>
            No hay aplicaciones supervisadas configuradas. Usa «+ Nueva aplicación» para registrar la primera.
          </EmptyState>
        ) : filteredApps.length === 0 ? (
          <EmptyState>No se encontraron aplicaciones que coincidan con tu búsqueda.</EmptyState>
        ) : (
          <>
            <div className="settings-clean-table-wrap">
              <table className="crud-table settings-clean-table" aria-label="Aplicaciones configuradas">
                <thead>
                  <tr>
                    <th>Aplicación</th>
                    <th>Entorno</th>
                    <th>Estado</th>
                    <th>Servicios</th>
                    <th>Secretos</th>
                    <th>Actualizada</th>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedApps.map((app) => {
                    const updated = formatSpanishRelativeDate(app.updatedAt)
                    const menuOpen = openMenuAppId === app.id
                    return (
                      <tr
                        key={app.id}
                        className="settings-app-row"
                        onClick={() => {
                          closeRowMenu()
                          onOpenAppWorkspace(app.id, 'general')
                        }}
                      >
                        <td className="crud-app-cell">
                          <div className="crud-app-title">
                            <span
                              className="app-color-dot"
                              style={{ background: app.accentColor || DEFAULT_ACCENT_COLOR }}
                              aria-hidden="true"
                            />
                            <strong>{app.name}</strong>
                          </div>
                          <div className="crud-subtext">
                            <code>{app.slug}</code>
                            {app.description && <span className="crud-app-desc">{app.description}</span>}
                          </div>
                        </td>
                        <td><span className="pill-tag">{app.environment}</span></td>
                        <td>
                          <span className={`status-traffic-pill service-node-pill ${app.enabled ? 'tone-green' : 'tone-gray'}`}>
                            <i className="traffic-dot" aria-hidden="true" />
                            <span>{app.enabled ? 'Activa' : 'Pausada'}</span>
                          </span>
                        </td>
                        <td>
                          <span className="crud-count-text">
                            <SfIcon name="waveform" size={13} className="service-metric-icon" />
                            <span>{app.serviceCount}</span>
                          </span>
                        </td>
                        <td>
                          <span className="crud-count-text">
                            <SfIcon name="lock" size={13} className="service-metric-icon" />
                            <span>{app.secretCount}</span>
                          </span>
                        </td>
                        <td className="crud-date" title={updated.full}>{updated.label}</td>
                        <td className="crud-table-actions" onClick={(event) => event.stopPropagation()}>
                          <button
                            type="button"
                            className={`crud-overflow-btn${menuOpen ? ' is-open' : ''}`}
                            aria-haspopup="menu"
                            aria-expanded={menuOpen}
                            aria-label={`Acciones de ${app.name}`}
                            title="Acciones"
                            onClick={(event) => {
                              event.stopPropagation()
                              toggleRowMenu(app.id, event.currentTarget)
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

            {openMenuAppId && menuPosition && (() => {
              const targetApp = pagedApps.find((item) => item.id === openMenuAppId)
              if (!targetApp) return null
              return createPortal(
                <div
                  ref={menuPopoverRef}
                  className={`crud-action-popover${menuPosition.openAbove ? ' is-above' : ''}`}
                  role="menu"
                  aria-label={`Acciones para ${targetApp.name}`}
                  style={{
                    top: `${menuPosition.top}px`,
                    right: `${menuPosition.right}px`,
                  }}
                  onClick={(event) => event.stopPropagation()}
                >
                  <button
                    type="button"
                    role="menuitem"
                    className="crud-popover-item"
                    onClick={() => {
                      closeRowMenu()
                      onOpenAppWorkspace(targetApp.id, 'general')
                    }}
                  >
                    <SfIcon name={isAdmin ? 'gear' : 'eye'} size={14} />
                    <span>{isAdmin ? 'Configurar' : 'Ver'}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="crud-popover-item"
                    onClick={() => {
                      closeRowMenu()
                      onOpenAppWorkspace(targetApp.id, 'secrets')
                    }}
                  >
                    <SfIcon name="lock" size={14} />
                    <span>Secretos ({targetApp.secretCount})</span>
                  </button>
                  {isAdmin && (
                    <>
                      <div className="crud-popover-divider" role="separator" />
                      {confirmDeleteRowId === targetApp.id ? (
                        <div className="crud-popover-confirm">
                          <span className="crud-popover-confirm-copy">¿Eliminar «{targetApp.name}»?</span>
                          <div className="crud-popover-confirm-actions">
                            <button
                              type="button"
                              role="menuitem"
                              className="crud-popover-confirm-btn is-danger"
                              disabled={savingApp}
                              onClick={() => {
                                void onDeleteApplicationById(targetApp.id)
                                closeRowMenu()
                              }}
                            >
                              Confirmar
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              className="crud-popover-confirm-btn"
                              disabled={savingApp}
                              onClick={() => setConfirmDeleteRowId(null)}
                            >
                              Cancelar
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          role="menuitem"
                          className="crud-popover-item is-danger"
                          disabled={savingApp}
                          onClick={() => setConfirmDeleteRowId(targetApp.id)}
                        >
                          <SfIcon name="trash" size={14} />
                          <span>Eliminar</span>
                        </button>
                      )}
                    </>
                  )}
                </div>,
                document.body,
              )
            })()}

            {filteredApps.length > appsPageSize && (
              <div className="pagination">
                <span>
                  Mostrando {appsStart + 1}–{Math.min(appsStart + appsPageSize, filteredApps.length)} de {filteredApps.length} aplicaciones · Página {safeAppsPage} de {totalAppPages}
                </span>
                <div>
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={safeAppsPage <= 1}
                    onClick={() => setAppsPage((page) => Math.max(1, page - 1))}
                  >
                    Anterior
                  </button>
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={safeAppsPage >= totalAppPages}
                    onClick={() => setAppsPage((page) => Math.min(totalAppPages, page + 1))}
                  >
                    Siguiente
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </ResourceMessage>
    </section>
  )
}
