import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router'
import {
  ApiError,
  createManagedUser,
  listManagedUsers,
  loadCsrfToken,
  setManagedUserActive,
  updateManagedUserRole,
} from '../../shared/api/client'
import type { ManagedUserItem, ManagedUserRole } from '../../shared/api/contracts'
import { IosSelect } from '../../shared/ui/IosSelect'
import { EmptyState, getApiErrorMessage } from '../../shared/ui/ResourceMessage'
import { SfIcon } from '../../shared/ui/SfIcon'
import { SkeletonBlock } from '../../shared/ui/Skeleton'
import { formatRoleLabel, isDeveloper, useAuth } from '../auth/AuthContext'
import { FeedbackAdminSection } from '../settings/FeedbackAdminSection'
import './management.css'

type ManagementTab = 'users' | 'feedback'

const ROLE_OPTIONS: ReadonlyArray<{ value: ManagedUserRole; label: string }> = [
  { value: 'DESARROLLADOR', label: formatRoleLabel('DESARROLLADOR') },
  { value: 'ADMIN', label: formatRoleLabel('ADMIN') },
  { value: 'OPERADOR', label: formatRoleLabel('OPERADOR') },
]

function formatUserMutationError(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'LAST_DEVELOPER_PROTECTED':
        return 'Debe permanecer al menos un Desarrollador activo en el sistema.'
      case 'LAST_ADMINISTRATOR_PROTECTED':
        return 'Debe permanecer al menos un Administrador o Desarrollador activo en el sistema.'
      case 'CANNOT_DEACTIVATE_SELF':
        return 'No puedes desactivar tu propia cuenta.'
      case 'USERNAME_ALREADY_EXISTS':
        return 'Ya existe un usuario con ese nombre.'
      case 'INVALID_REQUEST':
        return 'Revisa los datos: usuario (3–64 caracteres válidos) y contraseña (14–72 caracteres).'
      default:
        break
    }
  }
  return getApiErrorMessage(error)
}

export function ManagementPage() {
  const { session, csrfToken } = useAuth()
  const isDev = isDeveloper(session?.role)
  const [searchParams, setSearchParams] = useSearchParams()

  const activeTab: ManagementTab = searchParams.get('tab') === 'feedback' ? 'feedback' : 'users'

  const selectTab = (tab: ManagementTab) => {
    const next = new URLSearchParams(searchParams)
    if (tab === 'users') {
      next.delete('tab')
    } else {
      next.set('tab', tab)
    }
    setSearchParams(next, { replace: true })
  }

  // --- Users state ---
  const [users, setUsers] = useState<ManagedUserItem[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [mutatingUserId, setMutatingUserId] = useState<string | null>(null)

  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState<'ALL' | ManagedUserRole>('ALL')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(8)

  // Row actions menu popover
  const [openMenuUserId, setOpenMenuUserId] = useState<string | null>(null)
  const [menuPosition, setMenuPosition] = useState<{ top: number; right: number; openAbove: boolean } | null>(null)
  const menuPopoverRef = useRef<HTMLDivElement>(null)

  // Create user sheet
  const [createOpen, setCreateOpen] = useState(false)
  const [newUsername, setNewUsername] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [showNewPassword, setShowNewPassword] = useState(false)
  const [newRole, setNewRole] = useState<ManagedUserRole>('OPERADOR')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const resolveCsrf = useCallback(async () => csrfToken ?? await loadCsrfToken(), [csrfToken])

  const fetchUsers = useCallback(async () => {
    if (!session || !isDev) return
    setLoading(true)
    try {
      const response = await listManagedUsers(session.accessToken)
      setUsers(response.items)
      setLoadError(null)
    } catch (error) {
      setLoadError(getApiErrorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [session, isDev])

  useEffect(() => {
    if (activeTab !== 'users') return
    void fetchUsers()
  }, [activeTab, fetchUsers])

  const closeRowMenu = useCallback(() => {
    setOpenMenuUserId(null)
    setMenuPosition(null)
  }, [])

  useEffect(() => {
    if (!openMenuUserId) return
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
  }, [openMenuUserId, closeRowMenu])

  useEffect(() => {
    if (!createOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !creating) setCreateOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [createOpen, creating])

  const toggleRowMenu = (userId: string, trigger: HTMLButtonElement) => {
    if (openMenuUserId === userId) {
      closeRowMenu()
      return
    }
    const rect = trigger.getBoundingClientRect()
    const spaceBelow = window.innerHeight - rect.bottom
    const openAbove = spaceBelow < 230 && rect.top > 230
    setOpenMenuUserId(userId)
    setMenuPosition({
      top: openAbove ? rect.top - 6 : rect.bottom + 6,
      right: Math.max(12, window.innerWidth - rect.right),
      openAbove,
    })
  }

  const openCreateSheet = () => {
    closeRowMenu()
    setNewUsername('')
    setNewPassword('')
    setShowNewPassword(false)
    setNewRole('OPERADOR')
    setCreateError(null)
    setCreateOpen(true)
  }

  const handleCreateUser = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!session || !isDev) return
    const trimmed = newUsername.trim()
    if (trimmed.length < 3 || trimmed.length > 64) {
      setCreateError('El nombre de usuario debe tener entre 3 y 64 caracteres.')
      return
    }
    if (newPassword.length < 14 || newPassword.length > 72) {
      setCreateError('La contraseña debe tener entre 14 y 72 caracteres.')
      return
    }
    setCreating(true)
    setCreateError(null)
    setFeedback(null)
    try {
      const csrf = await resolveCsrf()
      const created = await createManagedUser(session.accessToken, csrf, {
        username: trimmed,
        password: newPassword,
        role: newRole,
      })
      setUsers((current) => [created, ...current])
      setCreateOpen(false)
      setNewPassword('')
      setFeedback({
        kind: 'success',
        text: `Usuario @${created.username} creado con rol ${formatRoleLabel(created.role)}.`,
      })
    } catch (error) {
      setCreateError(formatUserMutationError(error))
    } finally {
      setCreating(false)
    }
  }

  const handleChangeRole = async (target: ManagedUserItem, nextRole: ManagedUserRole) => {
    if (!session || !isDev || target.role === nextRole) return
    closeRowMenu()
    setMutatingUserId(target.id)
    setFeedback(null)
    try {
      const csrf = await resolveCsrf()
      const updated = await updateManagedUserRole(session.accessToken, csrf, target.id, nextRole)
      setUsers((current) => current.map((item) => (item.id === updated.id ? updated : item)))
      setFeedback({
        kind: 'success',
        text: `Rol de @${updated.username} actualizado a ${formatRoleLabel(updated.role)}.`,
      })
    } catch (error) {
      setFeedback({ kind: 'error', text: formatUserMutationError(error) })
    } finally {
      setMutatingUserId(null)
    }
  }

  const handleToggleActive = async (target: ManagedUserItem) => {
    if (!session || !isDev) return
    if (target.id === session.userId && target.active) return
    closeRowMenu()
    setMutatingUserId(target.id)
    setFeedback(null)
    try {
      const csrf = await resolveCsrf()
      const updated = await setManagedUserActive(session.accessToken, csrf, target.id, !target.active)
      setUsers((current) => current.map((item) => (item.id === updated.id ? updated : item)))
      setFeedback({
        kind: 'success',
        text: updated.active
          ? `Cuenta @${updated.username} activada.`
          : `Cuenta @${updated.username} desactivada.`,
      })
    } catch (error) {
      setFeedback({ kind: 'error', text: formatUserMutationError(error) })
    } finally {
      setMutatingUserId(null)
    }
  }

  const filteredUsers = useMemo(() => {
    const q = query.trim().toLowerCase()
    return users.filter((user) => {
      if (roleFilter !== 'ALL' && user.role !== roleFilter) return false
      if (!q) return true
      return (
        user.username.toLowerCase().includes(q)
        || (user.displayName?.toLowerCase().includes(q) ?? false)
        || formatRoleLabel(user.role).toLowerCase().includes(q)
      )
    })
  }, [users, query, roleFilter])

  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const start = (safePage - 1) * pageSize
  const pagedUsers = filteredUsers.slice(start, start + pageSize)

  const activeMenuUser = openMenuUserId
    ? pagedUsers.find((item) => item.id === openMenuUserId) ?? null
    : null

  return (
    <div className="page-stack page-top-rhythm management-page">
      <h2 className="sr-only">Gestión</h2>

      <div className="management-top-bar">
        <div className="ios-segmented-control" role="tablist" aria-label="Secciones de gestión">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'users'}
            className={`ios-segment${activeTab === 'users' ? ' is-active' : ''}`}
            onClick={() => selectTab('users')}
          >
            Usuarios
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'feedback'}
            className={`ios-segment${activeTab === 'feedback' ? ' is-active' : ''}`}
            onClick={() => selectTab('feedback')}
          >
            Feedback
          </button>
        </div>

        {activeTab === 'users' && (
          <button
            type="button"
            className="button button-primary profile-save-btn"
            onClick={openCreateSheet}
          >
            + Nuevo usuario
          </button>
        )}
      </div>

      {activeTab === 'feedback' ? (
        <div className="section-fade-in">
          <FeedbackAdminSection isDeveloper={isDev} />
        </div>
      ) : (
        <section className="page-stack section-fade-in" aria-label="Gestión de usuarios">
          {feedback && (
            <p
              className={feedback.kind === 'error' ? 'field-error' : 'feedback-success'}
              role={feedback.kind === 'error' ? 'alert' : 'status'}
            >
              {feedback.text}
            </p>
          )}

          {loadError && (
            <div className="notice notice-error" role="alert">
              <p>{loadError}</p>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => void fetchUsers()}
              >
                Reintentar
              </button>
            </div>
          )}

          <div className="crud-toolbar settings-glass-toolbar">
            <span className="crud-search-wrap">
              <SfIcon name="search" size={14} className="navbar-app-icon" />
              <input
                className="glass-input"
                type="search"
                aria-label="Buscar usuario"
                placeholder="Buscar por nombre o @usuario"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value)
                  setPage(1)
                }}
              />
            </span>

            <IosSelect
              ariaLabel="Filtrar por rol"
              icon="person"
              value={roleFilter}
              options={[
                { value: 'ALL', label: 'Todos los roles' },
                ...ROLE_OPTIONS,
              ]}
              onChange={(next) => {
                setRoleFilter(next)
                setPage(1)
              }}
            />

            {filteredUsers.length > pageSize && (
              <IosSelect
                ariaLabel="Filas por página"
                value={String(pageSize)}
                options={[
                  { value: '8', label: '8 por página' },
                  { value: '15', label: '15 por página' },
                  { value: '30', label: '30 por página' },
                ]}
                onChange={(next) => {
                  setPageSize(Number(next))
                  setPage(1)
                }}
              />
            )}
          </div>

          {loading && users.length === 0 ? (
            <div className="settings-clean-table-wrap" role="status" aria-busy="true">
              <span className="sr-only">Cargando usuarios</span>
              <div className="management-skeleton-list" aria-hidden="true">
                {Array.from({ length: 4 }).map((_, index) => (
                  <div key={index} className="management-skeleton-row">
                    <SkeletonBlock width="72%" height="0.9rem" radius="999px" />
                    <SkeletonBlock width="58%" height="0.9rem" radius="999px" />
                    <SkeletonBlock width="48%" height="0.9rem" radius="999px" />
                    <SkeletonBlock width="2rem" height="0.9rem" radius="999px" />
                  </div>
                ))}
              </div>
            </div>
          ) : filteredUsers.length === 0 ? (
            <EmptyState>
              {users.length === 0
                ? 'No hay usuarios registrados.'
                : 'No se encontraron usuarios que coincidan con tu búsqueda.'}
            </EmptyState>
          ) : (
            <>
              <div className="settings-clean-table-wrap">
                <table className="crud-table settings-clean-table management-users-table" aria-label="Usuarios del sistema">
                  <thead>
                    <tr>
                      <th>Usuario</th>
                      <th>Rol</th>
                      <th>Estado</th>
                      <th>Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedUsers.map((user) => {
                      const isSelf = user.id === session?.userId
                      const menuOpen = openMenuUserId === user.id
                      const isBusy = mutatingUserId === user.id
                      const primaryName = user.displayName?.trim() || user.username
                      return (
                        <tr key={user.id} className={!user.active ? 'is-inactive-row' : undefined}>
                          <td>
                            <div className="management-user-cell">
                              <div className="management-user-title">
                                <strong>{primaryName}</strong>
                                {isSelf && <span className="management-self-tag">(Tú)</span>}
                              </div>
                              <span className="management-user-handle">@{user.username}</span>
                            </div>
                          </td>
                          <td>
                            <span className={`pill-tag management-role-pill role-${user.role.toLowerCase()}`}>
                              {formatRoleLabel(user.role)}
                            </span>
                          </td>
                          <td>
                            <span className={`status-traffic-pill service-node-pill ${user.active ? 'tone-green' : 'tone-gray'}`}>
                              <i className="traffic-dot" aria-hidden="true" />
                              <span>{user.active ? 'Activo' : 'Desactivado'}</span>
                            </span>
                          </td>
                          <td className="crud-table-actions">
                            <button
                              type="button"
                              className={`crud-overflow-btn${menuOpen ? ' is-open' : ''}`}
                              aria-haspopup="menu"
                              aria-expanded={menuOpen}
                              aria-label={`Acciones de ${user.username}`}
                              title="Acciones"
                              disabled={isBusy}
                              onClick={(event) => {
                                event.stopPropagation()
                                toggleRowMenu(user.id, event.currentTarget)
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

              {activeMenuUser && menuPosition && createPortal(
                <div
                  ref={menuPopoverRef}
                  className={`crud-action-popover management-action-popover${menuPosition.openAbove ? ' is-above' : ''}`}
                  role="menu"
                  aria-label={`Acciones para ${activeMenuUser.username}`}
                  style={{
                    top: `${menuPosition.top}px`,
                    right: `${menuPosition.right}px`,
                  }}
                  onClick={(event) => event.stopPropagation()}
                >
                  <span className="management-popover-heading">Cambiar rol</span>
                  {ROLE_OPTIONS.map((option) => {
                    const isCurrent = activeMenuUser.role === option.value
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="menuitemradio"
                        aria-checked={isCurrent}
                        className={`crud-popover-item management-role-item${isCurrent ? ' is-current' : ''}`}
                        disabled={isCurrent || mutatingUserId === activeMenuUser.id}
                        onClick={() => void handleChangeRole(activeMenuUser, option.value)}
                      >
                        <span>{option.label}</span>
                        {isCurrent && <SfIcon name="checkmark" size={13} />}
                      </button>
                    )
                  })}
                  <div className="crud-popover-divider" role="separator" />
                  <button
                    type="button"
                    role="menuitem"
                    className={`crud-popover-item${activeMenuUser.active ? ' is-danger' : ''}`}
                    disabled={
                      mutatingUserId === activeMenuUser.id
                      || (activeMenuUser.id === session?.userId && activeMenuUser.active)
                    }
                    title={
                      activeMenuUser.id === session?.userId && activeMenuUser.active
                        ? 'No puedes desactivar tu propia cuenta'
                        : undefined
                    }
                    onClick={() => void handleToggleActive(activeMenuUser)}
                  >
                    <SfIcon name="power" size={14} />
                    <span>{activeMenuUser.active ? 'Desactivar' : 'Activar'}</span>
                  </button>
                </div>,
                document.body,
              )}

              {filteredUsers.length > pageSize && (
                <div className="pagination" role="navigation" aria-label="Paginación de usuarios">
                  <span className="muted">
                    Mostrando {start + 1}–{Math.min(start + pageSize, filteredUsers.length)} de {filteredUsers.length}
                  </span>
                  <div>
                    <button
                      type="button"
                      className="button button-secondary"
                      disabled={safePage <= 1}
                      onClick={() => setPage((current) => Math.max(1, current - 1))}
                    >
                      Anterior
                    </button>
                    <button
                      type="button"
                      className="button button-secondary"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
                    >
                      Siguiente
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {createOpen && createPortal(
        <div
          className="settings-sheet-backdrop"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget && !creating) setCreateOpen(false)
          }}
        >
          <aside
            className="settings-sheet-panel management-user-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Nuevo usuario"
          >
            <div className="settings-sheet-top">
              <div className="settings-sheet-header">
                <div>
                  <h3>Nuevo usuario</h3>
                  <p>Crea una cuenta de acceso para HealOps</p>
                </div>
                <button
                  type="button"
                  className="settings-sheet-close-btn"
                  disabled={creating}
                  onClick={() => setCreateOpen(false)}
                  aria-label="Cerrar panel"
                >
                  ×
                </button>
              </div>
            </div>

            <section className="settings-sheet-body is-form-host">
              <form className="evaluator-form settings-sheet-form" onSubmit={(event) => void handleCreateUser(event)} noValidate>
                <div className="settings-sheet-scroll">
                  <div className="settings-section-panel">
                    {createError && (
                      <p className="field-error" role="alert">{createError}</p>
                    )}

                    <div className="form-field">
                      <label htmlFor="mgmt-new-username">Usuario</label>
                      <input
                        id="mgmt-new-username"
                        type="text"
                        required
                        minLength={3}
                        maxLength={64}
                        autoComplete="off"
                        placeholder="ej. ana.gomez"
                        disabled={creating}
                        value={newUsername}
                        onChange={(event) => setNewUsername(event.target.value)}
                      />
                      <small className="field-hint">Letras, números y . _ - (entre 3 y 64 caracteres).</small>
                    </div>

                    <div className="form-field">
                      <label htmlFor="mgmt-new-password">Contraseña</label>
                      <div className="management-password-wrap">
                        <input
                          id="mgmt-new-password"
                          type={showNewPassword ? 'text' : 'password'}
                          required
                          minLength={14}
                          maxLength={72}
                          autoComplete="new-password"
                          placeholder="Mínimo 14 caracteres"
                          disabled={creating}
                          value={newPassword}
                          onChange={(event) => setNewPassword(event.target.value)}
                        />
                        <button
                          type="button"
                          className="management-password-toggle"
                          aria-label={showNewPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                          aria-pressed={showNewPassword}
                          onClick={() => setShowNewPassword((current) => !current)}
                        >
                          <SfIcon name={showNewPassword ? 'eyeSlash' : 'eye'} size={16} />
                        </button>
                      </div>
                      <small className="field-hint">Entre 14 y 72 caracteres.</small>
                    </div>

                    <div className="form-field">
                      <label htmlFor="mgmt-new-role">Rol</label>
                      <IosSelect
                        id="mgmt-new-role"
                        ariaLabel="Rol del usuario"
                        icon="shieldCheck"
                        fullWidth
                        disabled={creating}
                        value={newRole}
                        options={[...ROLE_OPTIONS]}
                        onChange={(next) => setNewRole(next)}
                      />
                    </div>
                  </div>
                </div>

                <div className="management-sheet-footer">
                  <button
                    type="button"
                    className="training-cfg-ghost-btn"
                    disabled={creating}
                    onClick={() => setCreateOpen(false)}
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="button button-primary management-sheet-submit"
                    disabled={creating}
                  >
                    {creating ? 'Creando…' : 'Crear usuario'}
                  </button>
                </div>
              </form>
            </section>
          </aside>
        </div>,
        document.body,
      )}
    </div>
  )
}
