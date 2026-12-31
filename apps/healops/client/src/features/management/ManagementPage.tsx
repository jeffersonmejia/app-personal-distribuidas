import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router'
import {
  ApiError,
  createManagedUser,
  listManagedUsers,
  listRolePermissions,
  loadCsrfToken,
  setManagedUserActive,
  updateManagedUserRole,
  updateRolePermissions,
} from '../../shared/api/client'
import type {
  AppModuleKey,
  ManagedUserItem,
  ManagedUserRole,
  RolePermissionsItem,
} from '../../shared/api/contracts'
import { IosSelect } from '../../shared/ui/IosSelect'
import { describeError, GlassErrorCard } from '../../shared/ui/ErrorState'
import { PaginationBar, usePagination } from '../../shared/ui/PaginationBar'
import { EmptyState, getApiErrorMessage } from '../../shared/ui/ResourceMessage'
import { SfIcon } from '../../shared/ui/SfIcon'
import { SkeletonBlock } from '../../shared/ui/Skeleton'
import { DEFAULT_MODULES_BY_ROLE, formatRoleLabel, isDeveloper, useAuth } from '../auth/AuthContext'
import { FeedbackAdminSection } from '../settings/FeedbackAdminSection'
import './management.css'

type ManagementTab = 'users' | 'roles' | 'feedback'

const ROLE_OPTIONS: ReadonlyArray<{ value: ManagedUserRole; label: string }> = [
  { value: 'DESARROLLADOR', label: formatRoleLabel('DESARROLLADOR') },
  { value: 'ADMIN', label: formatRoleLabel('ADMIN') },
  { value: 'OPERADOR', label: formatRoleLabel('OPERADOR') },
]

const ROLE_DESCRIPTIONS: Record<ManagedUserRole, string> = {
  DESARROLLADOR: 'Control completo de la plataforma, usuarios, roles, modelo ML y configuración.',
  ADMIN: 'Supervisión operativa, aprobaciones de recuperación, laboratorio, auditoría y ajustes.',
  OPERADOR: 'Monitoreo continuo de servicios, topología, incidentes y registros.',
}

interface ModuleCatalogEntry {
  key: AppModuleKey
  label: string
  description: string
}

const MODULE_CATALOG: ReadonlyArray<ModuleCatalogEntry> = [
  {
    key: 'overview',
    label: 'Resumen',
    description: 'Métricas globales, estado del sistema y gráficas de telemetría',
  },
  {
    key: 'topology',
    label: 'Topología',
    description: 'Mapa de servicios, contenedores y pruebas de conectividad',
  },
  {
    key: 'incidents',
    label: 'Incidentes',
    description: 'Alertas activas, diagnóstico híbrido y flujo de recuperación',
  },
  {
    key: 'logs',
    label: 'Registros',
    description: 'Consulta en tiempo real de logs de servicios en Loki',
  },
  {
    key: 'lab',
    label: 'Laboratorio',
    description: 'Pruebas de carga, caos controlado y evaluación de reglas',
  },
  {
    key: 'audit',
    label: 'Auditoría',
    description: 'Historial de acciones administrativas y eventos de seguridad',
  },
  {
    key: 'management',
    label: 'Gestión',
    description: 'Administración de usuarios, roles, permisos y feedback',
  },
  {
    key: 'model',
    label: 'Modelo',
    description: 'Entrenamiento, métricas y decisiones del modelo ML',
  },
  {
    key: 'settings',
    label: 'Ajustes',
    description: 'Aplicaciones supervisadas, reglas, umbrales y claves API',
  },
]

function getRoleModuleLockReason(role: ManagedUserRole, key: AppModuleKey): string | null {
  if (role === 'DESARROLLADOR') return 'Siempre activo'
  if (key === 'model') return 'Solo Desarrollador'
  if (key === 'management' && role === 'OPERADOR') return 'Restringido'
  return null
}

const ROLE_ACTIONS: Record<ManagedUserRole, ReadonlyArray<string>> = {
  DESARROLLADOR: [
    'Gestionar usuarios, roles, permisos y bandeja de feedback',
    'Previsualizar la interfaz como Administrador u Operador',
    'Configurar rendimiento del modelo ML y conexiones externas',
    'Aprobar y ejecutar recuperaciones de incidentes',
    'Configurar aplicaciones, reglas, API, Laboratorio y Auditoría',
  ],
  ADMIN: [
    'Aprobar y ejecutar recuperaciones de incidentes',
    'Configurar aplicaciones, reglas y claves API',
    'Ejecutar pruebas de carga y caos en Laboratorio y consultar Auditoría',
  ],
  OPERADOR: [
    'Monitorear Resumen, Topología, Incidentes y Registros',
    'Enviar feedback y gestionar su propio perfil',
  ],
}

function getUserEffectiveModules(user: ManagedUserItem): Set<AppModuleKey> {
  if (Array.isArray(user.modulePermissions)) {
    return new Set(user.modulePermissions)
  }
  return new Set(DEFAULT_MODULES_BY_ROLE[user.role])
}

function areModuleSetsEqual(a: ReadonlySet<AppModuleKey>, b: readonly AppModuleKey[]): boolean {
  return a.size === b.length && b.every((key) => a.has(key))
}

function isUserCustomRolePermissions(user: ManagedUserItem): boolean {
  return (
    Array.isArray(user.modulePermissions)
    && !areModuleSetsEqual(new Set(user.modulePermissions), DEFAULT_MODULES_BY_ROLE[user.role])
  )
}

function formatPermissionsSummary(count: number): string {
  if (count === MODULE_CATALOG.length) return 'Acceso total'
  return `${count} de ${MODULE_CATALOG.length} módulos`
}

function formatUserCountLabel(count: number): string {
  if (count === 0) return 'Sin usuarios'
  if (count === 1) return '1 usuario'
  return `${count} usuarios`
}

function parseTabParam(raw: string | null): ManagementTab {
  if (raw === 'roles') return 'roles'
  if (raw === 'feedback') return 'feedback'
  return 'users'
}

function parseRoleParam(raw: string | null): ManagedUserRole {
  if (raw === 'DESARROLLADOR' || raw === 'ADMIN' || raw === 'OPERADOR') return raw
  return 'ADMIN'
}

function formatUserMutationError(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'LAST_DEVELOPER_PROTECTED':
        return 'Debe permanecer al menos un Desarrollador activo en el sistema.'
      case 'LAST_ADMINISTRATOR_PROTECTED':
        return 'Debe permanecer al menos un Administrador o Desarrollador activo en el sistema.'
      case 'CANNOT_DEACTIVATE_SELF':
        return 'No puedes desactivar tu propia cuenta.'
      case 'CANNOT_REMOVE_OWN_MANAGEMENT':
        return 'No puedes quitar el módulo de Gestión de tu propia cuenta.'
      case 'CANNOT_MODIFY_DEVELOPER_ROLE':
        return 'El rol Desarrollador conserva acceso total para administrar la plataforma.'
      case 'INVALID_MODULE_PERMISSIONS':
        return 'Uno o más módulos seleccionados no son válidos.'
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
  const { session, csrfToken, refreshSession } = useAuth()
  const isDev = isDeveloper(session?.role)
  const [searchParams, setSearchParams] = useSearchParams()

  const activeTab: ManagementTab = parseTabParam(searchParams.get('tab'))
  const [selectedRole, setSelectedRole] = useState<ManagedUserRole>(() => parseRoleParam(searchParams.get('role')))

  const selectTab = (tab: ManagementTab, roleOverride?: ManagedUserRole) => {
    const next = new URLSearchParams(searchParams)
    if (tab === 'users') {
      next.delete('tab')
      next.delete('role')
    } else {
      next.set('tab', tab)
      if (tab === 'roles' && roleOverride) {
        setSelectedRole(roleOverride)
        next.set('role', roleOverride)
      } else if (tab !== 'roles') {
        next.delete('role')
      }
    }
    setSearchParams(next, { replace: true })
  }

  // --- Users state ---
  const [users, setUsers] = useState<ManagedUserItem[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<unknown>(null)
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [mutatingUserId, setMutatingUserId] = useState<string | null>(null)

  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState<'ALL' | ManagedUserRole>('ALL')

  // --- Roles state ---
  const [roleItems, setRoleItems] = useState<RolePermissionsItem[]>([])
  const [rolesLoading, setRolesLoading] = useState(true)
  const [rolesLoadError, setRolesLoadError] = useState<unknown>(null)
  const [draftRoleModules, setDraftRoleModules] = useState<Set<AppModuleKey>>(() => new Set())
  const [savingRole, setSavingRole] = useState(false)
  const [roleFeedback, setRoleFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)

  // Row actions menu popover
  const [openMenuUserId, setOpenMenuUserId] = useState<string | null>(null)
  const [menuPosition, setMenuPosition] = useState<{ top: number; right: number; openAbove: boolean } | null>(null)
  const menuPopoverRef = useRef<HTMLDivElement>(null)

  // Role permissions detail popover (read-only)
  const [openPermsUserId, setOpenPermsUserId] = useState<string | null>(null)
  const [permsPosition, setPermsPosition] = useState<{ top: number; left: number; openAbove: boolean } | null>(null)
  const permsPopoverRef = useRef<HTMLDivElement>(null)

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
      setLoadError(error)
    } finally {
      setLoading(false)
    }
  }, [session, isDev])

  const fetchRolePermissions = useCallback(async () => {
    if (!session || !isDev) return
    setRolesLoading(true)
    try {
      const response = await listRolePermissions(session.accessToken)
      setRoleItems(response.items)
      setRolesLoadError(null)
    } catch (error) {
      setRolesLoadError(error)
    } finally {
      setRolesLoading(false)
    }
  }, [session, isDev])

  useEffect(() => {
    if (activeTab !== 'users') return
    void fetchUsers()
  }, [activeTab, fetchUsers])

  useEffect(() => {
    if (activeTab !== 'roles') return
    void fetchRolePermissions()
  }, [activeTab, fetchRolePermissions])

  const selectedRoleItem = useMemo(
    () => roleItems.find((item) => item.role === selectedRole) ?? null,
    [roleItems, selectedRole],
  )

  useEffect(() => {
    if (selectedRoleItem) {
      setDraftRoleModules(new Set(selectedRoleItem.modulePermissions))
    } else {
      setDraftRoleModules(new Set(DEFAULT_MODULES_BY_ROLE[selectedRole]))
    }
  }, [selectedRole, selectedRoleItem])

  const closeRowMenu = useCallback(() => {
    setOpenMenuUserId(null)
    setMenuPosition(null)
  }, [])

  const closePermsPopover = useCallback(() => {
    setOpenPermsUserId(null)
    setPermsPosition(null)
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
    if (!openPermsUserId) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closePermsPopover()
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      if (permsPopoverRef.current?.contains(target)) return
      if (target?.closest('.management-perms-trigger')) return
      closePermsPopover()
    }
    const onViewportChange = () => closePermsPopover()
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
  }, [openPermsUserId, closePermsPopover])

  useEffect(() => {
    if (!createOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !creating) setCreateOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [createOpen, creating])

  const openRoleInRolesTab = (role: ManagedUserRole) => {
    closePermsPopover()
    closeRowMenu()
    setRoleFeedback(null)
    selectTab('roles', role)
  }

  const handleSelectRole = (role: ManagedUserRole) => {
    setSelectedRole(role)
    setRoleFeedback(null)
    const next = new URLSearchParams(searchParams)
    next.set('tab', 'roles')
    next.set('role', role)
    setSearchParams(next, { replace: true })
  }

  const toggleDraftRoleModule = (moduleKey: AppModuleKey) => {
    if (selectedRole === 'DESARROLLADOR' || savingRole) return
    if (getRoleModuleLockReason(selectedRole, moduleKey)) return
    setRoleFeedback(null)
    setDraftRoleModules((current) => {
      const next = new Set(current)
      if (next.has(moduleKey)) {
        next.delete(moduleKey)
      } else {
        next.add(moduleKey)
      }
      return next
    })
  }

  const syncRoleUpdate = async (updated: RolePermissionsItem, successMessage: string) => {
    setRoleItems((current) => {
      const exists = current.some((item) => item.role === updated.role)
      if (!exists) return [...current, updated]
      return current.map((item) => (item.role === updated.role ? updated : item))
    })
    setUsers((current) =>
      current.map((user) =>
        user.role === updated.role
          ? { ...user, modulePermissions: updated.modulePermissions }
          : user,
      ),
    )
    setDraftRoleModules(new Set(updated.modulePermissions))
    setRoleFeedback({ kind: 'success', text: successMessage })
    await refreshSession().catch(() => {
      // Non-fatal; next refresh cycle will sync
    })
  }

  const handleSaveRolePermissions = async () => {
    if (!session || !isDev || selectedRole === 'DESARROLLADOR') return
    setSavingRole(true)
    setRoleFeedback(null)
    try {
      const csrf = await resolveCsrf()
      const orderedModules = MODULE_CATALOG
        .map((item) => item.key)
        .filter((key) => draftRoleModules.has(key))
      const updated = await updateRolePermissions(
        session.accessToken,
        csrf,
        selectedRole,
        orderedModules,
      )
      await syncRoleUpdate(
        updated,
        `Permisos de ${formatRoleLabel(updated.role)} guardados (${formatPermissionsSummary(updated.modulePermissions.length)}).`,
      )
    } catch (error) {
      setRoleFeedback({ kind: 'error', text: formatUserMutationError(error) })
    } finally {
      setSavingRole(false)
    }
  }

  const handleResetRoleDefaults = async () => {
    if (!session || !isDev || selectedRole === 'DESARROLLADOR') return
    setSavingRole(true)
    setRoleFeedback(null)
    try {
      const csrf = await resolveCsrf()
      const updated = await updateRolePermissions(
        session.accessToken,
        csrf,
        selectedRole,
        null,
      )
      await syncRoleUpdate(
        updated,
        `Permisos de ${formatRoleLabel(updated.role)} restablecidos a los predeterminados.`,
      )
    } catch (error) {
      setRoleFeedback({ kind: 'error', text: formatUserMutationError(error) })
    } finally {
      setSavingRole(false)
    }
  }

  const toggleRowMenu = (userId: string, trigger: HTMLButtonElement) => {
    closePermsPopover()
    if (openMenuUserId === userId) {
      closeRowMenu()
      return
    }
    const rect = trigger.getBoundingClientRect()
    const spaceBelow = window.innerHeight - rect.bottom
    const openAbove = spaceBelow < 190 && rect.top > 190
    setOpenMenuUserId(userId)
    setMenuPosition({
      top: openAbove ? rect.top - 6 : rect.bottom + 6,
      right: Math.max(12, window.innerWidth - rect.right),
      openAbove,
    })
  }

  const togglePermsPopover = (userId: string, trigger: HTMLButtonElement) => {
    closeRowMenu()
    if (openPermsUserId === userId) {
      closePermsPopover()
      return
    }
    const rect = trigger.getBoundingClientRect()
    const popoverWidth = 312
    const spaceBelow = window.innerHeight - rect.bottom
    const openAbove = spaceBelow < 340 && rect.top > 340
    const left = Math.min(
      Math.max(12, rect.left),
      Math.max(12, window.innerWidth - popoverWidth - 12),
    )
    setOpenPermsUserId(userId)
    setPermsPosition({
      top: openAbove ? rect.top - 8 : rect.bottom + 8,
      left,
      openAbove,
    })
  }

  const openCreateSheet = () => {
    closeRowMenu()
    closePermsPopover()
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
      window.dispatchEvent(
        new CustomEvent('healops:island', {
          detail: {
            id: `user-active-${updated.id}-${Date.now()}`,
            tone: updated.active ? 'green' : 'amber',
            icon: 'checkmarkCircle',
            title: updated.active
              ? `@${updated.username} activada`
              : `@${updated.username} desactivada`,
            detail: '',
          },
        }),
      )
    } catch (error) {
      window.dispatchEvent(
        new CustomEvent('healops:island', {
          detail: {
            id: `user-active-err-${target.id}-${Date.now()}`,
            tone: 'red',
            icon: 'exclamation',
            title: formatUserMutationError(error),
            detail: '',
          },
        }),
      )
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

  const usersPagination = usePagination(filteredUsers.length)
  const pagedUsers = usersPagination.slice(filteredUsers)

  const activeMenuUser = openMenuUserId
    ? pagedUsers.find((item) => item.id === openMenuUserId) ?? null
    : null

  const activePermsUser = openPermsUserId
    ? pagedUsers.find((item) => item.id === openPermsUserId) ?? null
    : null

  const persistedSelectedModules = selectedRoleItem?.modulePermissions ?? DEFAULT_MODULES_BY_ROLE[selectedRole]
  const hasUnsavedRoleChanges = selectedRole !== 'DESARROLLADOR'
    && !areModuleSetsEqual(draftRoleModules, persistedSelectedModules)
  const selectedRoleDiffersFromDefault = selectedRole !== 'DESARROLLADOR'
    && (
      !areModuleSetsEqual(draftRoleModules, DEFAULT_MODULES_BY_ROLE[selectedRole])
      || Boolean(selectedRoleItem?.isCustomized)
    )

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
            aria-selected={activeTab === 'roles'}
            className={`ios-segment${activeTab === 'roles' ? ' is-active' : ''}`}
            onClick={() => selectTab('roles')}
          >
            Roles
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

        {activeTab === 'roles' && (
          <div
            className="ios-segmented-control management-role-switcher"
            role="tablist"
            aria-label="Seleccionar rol"
          >
            {ROLE_OPTIONS.map((option) => {
              const isSelected = selectedRole === option.value
              return (
                <button
                  key={option.value}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  className={`ios-segment${isSelected ? ' is-active' : ''}`}
                  onClick={() => handleSelectRole(option.value)}
                >
                  {option.label}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {activeTab === 'feedback' ? (
        <div className="section-fade-in">
          <FeedbackAdminSection isDeveloper={isDev} />
        </div>
      ) : activeTab === 'roles' ? (
        <section className="page-stack section-fade-in" aria-label="Permisos por rol">
          {roleFeedback && (
            <p
              className={roleFeedback.kind === 'error' ? 'field-error' : 'feedback-success'}
              role={roleFeedback.kind === 'error' ? 'alert' : 'status'}
            >
              {roleFeedback.text}
            </p>
          )}

          {rolesLoading && roleItems.length === 0 ? (
            <div className="management-roles-layout" role="status" aria-busy="true">
              <span className="sr-only">Cargando permisos por rol</span>
              <div className="management-roles-detail management-matte-card" aria-hidden="true">
                <div className="management-role-skeleton-header">
                  <SkeletonBlock width="10rem" height="1.15rem" radius="999px" />
                  <SkeletonBlock width="18rem" height="0.82rem" radius="999px" />
                </div>
                <div className="management-role-skeleton-rows">
                  {Array.from({ length: 6 }).map((_, index) => (
                    <div key={index} className="management-role-skeleton-row">
                      <SkeletonBlock width="58%" height="0.9rem" radius="999px" />
                      <SkeletonBlock width="44px" height="26px" radius="9999px" />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : rolesLoadError ? (
            <GlassErrorCard
              {...describeError(rolesLoadError)}
              onAction={() => void fetchRolePermissions()}
            />
          ) : (
            <div className="management-roles-layout">
              <div className="management-roles-detail management-matte-card">
                <header className="management-roles-detail-header">
                  <div className="management-roles-detail-heading">
                    <div className="management-roles-detail-title-row">
                      <h3>{formatRoleLabel(selectedRole)}</h3>
                      <span className="management-roles-users-pill">
                        {formatUserCountLabel(selectedRoleItem?.userCount ?? 0)}
                      </span>
                    </div>
                    <p className="management-roles-detail-desc">{ROLE_DESCRIPTIONS[selectedRole]}</p>
                  </div>
                  <div className="management-roles-detail-badges">
                    <span className="management-perms-badge">
                      {formatPermissionsSummary(
                        selectedRole === 'DESARROLLADOR'
                          ? MODULE_CATALOG.length
                          : MODULE_CATALOG.filter(
                            (mod) => !getRoleModuleLockReason(selectedRole, mod.key) && draftRoleModules.has(mod.key),
                          ).length,
                      )}
                    </span>
                    {selectedRole !== 'DESARROLLADOR' && selectedRoleItem?.isCustomized && (
                      <span className="management-perms-custom-pill">Personalizado</span>
                    )}
                  </div>
                </header>

                {selectedRole === 'DESARROLLADOR' && (
                  <div className="management-roles-dev-note" role="note">
                    <SfIcon name="lock" size={14} />
                    <span>El rol Desarrollador conserva acceso total para administrar la plataforma</span>
                  </div>
                )}

                <div className="management-roles-modules-body">
                  <ul className="management-perms-list" aria-label={`Módulos para ${formatRoleLabel(selectedRole)}`}>
                    {MODULE_CATALOG.map((mod) => {
                      const isDevRole = selectedRole === 'DESARROLLADOR'
                      const lockReason = getRoleModuleLockReason(selectedRole, mod.key)
                      const isLocked = !isDevRole && lockReason !== null
                      const checked = isDevRole ? true : (!isLocked && draftRoleModules.has(mod.key))
                      return (
                        <li
                          key={mod.key}
                          className={`management-perms-row${checked ? ' is-enabled' : ''}${isLocked ? ' is-locked' : ''}`}
                        >
                          <div className="management-perms-row-copy">
                            <span className="management-perms-row-title-wrap">
                              <span className="management-perms-row-title">{mod.label}</span>
                              {isLocked && (
                                <span className="management-perms-lock-pill">
                                  <SfIcon name="lock" size={10} />
                                  <span>{lockReason}</span>
                                </span>
                              )}
                            </span>
                            <span className="management-perms-row-desc">{mod.description}</span>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={checked}
                            aria-label={`${mod.label} para ${formatRoleLabel(selectedRole)}: ${checked ? 'activado' : 'desactivado'}`}
                            className={`ios-switch ios-user-switch${checked ? ' is-checked' : ''}`}
                            disabled={isDevRole || isLocked || savingRole}
                            title={
                              isDevRole
                                ? 'El rol Desarrollador conserva acceso total'
                                : isLocked
                                  ? `${mod.label}: ${lockReason}`
                                  : checked
                                    ? `Desactivar ${mod.label}`
                                    : `Activar ${mod.label}`
                            }
                            onClick={() => toggleDraftRoleModule(mod.key)}
                          >
                            <span className="ios-switch-thumb" aria-hidden="true" />
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                </div>

                {selectedRole !== 'DESARROLLADOR' && (
                  <footer className="management-roles-detail-footer">
                    <button
                      type="button"
                      className="management-perms-reset-btn"
                      disabled={savingRole || !selectedRoleDiffersFromDefault}
                      onClick={() => void handleResetRoleDefaults()}
                    >
                      Restablecer predeterminados
                    </button>
                    <button
                      type="button"
                      className="button button-primary management-sheet-submit"
                      disabled={savingRole || !hasUnsavedRoleChanges}
                      onClick={() => void handleSaveRolePermissions()}
                    >
                      {savingRole ? 'Guardando…' : 'Guardar cambios'}
                    </button>
                  </footer>
                )}
              </div>
            </div>
          )}
        </section>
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
                  usersPagination.resetPage()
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
                usersPagination.resetPage()
              }}
            />
          </div>

          {loading && users.length === 0 ? (
            <div className="settings-clean-table-wrap" role="status" aria-busy="true">
              <span className="sr-only">Cargando usuarios</span>
              <div className="management-skeleton-list" aria-hidden="true">
                {Array.from({ length: 4 }).map((_, index) => (
                  <div key={index} className="management-skeleton-row">
                    <SkeletonBlock width="72%" height="0.9rem" radius="999px" />
                    <SkeletonBlock width="58%" height="0.9rem" radius="999px" />
                    <SkeletonBlock width="62%" height="0.9rem" radius="999px" />
                    <SkeletonBlock width="48%" height="0.9rem" radius="999px" />
                    <SkeletonBlock width="2rem" height="0.9rem" radius="999px" />
                  </div>
                ))}
              </div>
            </div>
          ) : loadError ? (
            <GlassErrorCard
              {...describeError(loadError)}
              onAction={() => void fetchUsers()}
            />
          ) : filteredUsers.length === 0 ? (
            <EmptyState>
              {users.length === 0
                ? 'No hay usuarios registrados.'
                : 'No se encontraron usuarios que coincidan con tu búsqueda.'}
            </EmptyState>
          ) : (
            <>
              <div className="settings-clean-table-wrap management-users-table-wrap">
                <table className="crud-table settings-clean-table management-users-table" aria-label="Usuarios del sistema">
                  <thead>
                    <tr>
                      <th>Usuario</th>
                      <th>Rol</th>
                      <th>Permisos</th>
                      <th>Estado</th>
                      <th>Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedUsers.map((user) => {
                      const isSelf = user.id === session?.userId
                      const menuOpen = openMenuUserId === user.id
                      const permsOpen = openPermsUserId === user.id
                      const isBusy = mutatingUserId === user.id
                      const primaryName = user.displayName?.trim() || user.username
                      const effectiveModules = getUserEffectiveModules(user)
                      const customRolePerms = isUserCustomRolePermissions(user)
                      const summaryLabel = formatPermissionsSummary(effectiveModules.size)
                      const countLabel = `${effectiveModules.size} de ${MODULE_CATALOG.length} módulos`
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
                            <button
                              type="button"
                              className={`management-perms-trigger${permsOpen ? ' is-open' : ''}${customRolePerms ? ' is-custom' : ''}`}
                              aria-haspopup="dialog"
                              aria-expanded={permsOpen}
                              aria-label={`Ver permisos del rol de ${primaryName} (${countLabel})`}
                              onClick={(event) => {
                                event.stopPropagation()
                                togglePermsPopover(user.id, event.currentTarget)
                              }}
                            >
                              <span>{summaryLabel}</span>
                              {customRolePerms && (
                                <span className="management-perms-custom-pill">Personalizado</span>
                              )}
                              <SfIcon name="chevronUpDown" size={11} className="management-perms-chevron" />
                            </button>
                          </td>
                          <td className="management-status-cell">
                            <div className="ios-switch-field">
                              <button
                                type="button"
                                role="switch"
                                aria-checked={user.active}
                                aria-busy={isBusy || undefined}
                                aria-label={
                                  user.active
                                    ? `Desactivar ${primaryName}`
                                    : `Activar ${primaryName}`
                                }
                                className={`ios-switch${user.active ? ' is-checked' : ''}${isBusy ? ' is-loading' : ''}`}
                                disabled={isBusy || isSelf}
                                title={
                                  isSelf
                                    ? 'No puedes desactivar tu propia cuenta'
                                    : user.active
                                      ? 'Desactivar usuario'
                                      : 'Activar usuario'
                                }
                                onClick={() => void handleToggleActive(user)}
                              >
                                <span className="ios-switch-thumb" aria-hidden="true" />
                              </button>
                              <span className={`ios-switch-label${user.active ? ' is-active' : ''}`}>
                                {user.active ? 'Activo' : 'Inactivo'}
                              </span>
                            </div>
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
                </div>,
                document.body,
              )}

              {activePermsUser && permsPosition && createPortal(
                (() => {
                  const effectiveModules = getUserEffectiveModules(activePermsUser)
                  const customRolePerms = isUserCustomRolePermissions(activePermsUser)
                  const countLabel = `${effectiveModules.size} de ${MODULE_CATALOG.length} módulos`
                  const actions = ROLE_ACTIONS[activePermsUser.role]
                  return (
                    <div
                      ref={permsPopoverRef}
                      className={`management-perms-popover${permsPosition.openAbove ? ' is-above' : ''}`}
                      role="dialog"
                      aria-label={`Permisos del rol de ${activePermsUser.username}`}
                      style={{
                        top: `${permsPosition.top}px`,
                        left: `${permsPosition.left}px`,
                      }}
                      onClick={(event) => event.stopPropagation()}
                    >
                      <div className="management-perms-header">
                        <div className="management-perms-header-title">
                          <strong>{formatRoleLabel(activePermsUser.role)}</strong>
                          {customRolePerms && (
                            <span className="management-perms-custom-pill">Personalizado</span>
                          )}
                        </div>
                        <span className="management-perms-badge">{countLabel}</span>
                      </div>

                      <div className="management-perms-section">
                        <span className="management-perms-section-title">Módulos del rol</span>
                        <ul className="management-perms-modules">
                          {MODULE_CATALOG.map((mod) => {
                            const allowed = effectiveModules.has(mod.key)
                            return (
                              <li
                                key={mod.key}
                                className={`management-perms-module${allowed ? ' is-allowed' : ' is-restricted'}`}
                              >
                                <span className="management-perms-module-icon" aria-hidden="true">
                                  <SfIcon name={allowed ? 'checkmark' : 'lock'} size={allowed ? 11 : 10} />
                                </span>
                                <span>{mod.label}</span>
                              </li>
                            )
                          })}
                        </ul>
                      </div>

                      <div className="management-perms-section">
                        <span className="management-perms-section-title">Acciones del rol</span>
                        <ul className="management-perms-actions">
                          {actions.map((action) => (
                            <li key={action}>{action}</li>
                          ))}
                        </ul>
                      </div>

                      <div className="management-perms-popover-footer">
                        <button
                          type="button"
                          className="management-perms-edit-link"
                          onClick={() => openRoleInRolesTab(activePermsUser.role)}
                        >
                          <SfIcon name="sliders" size={13} />
                          <span>Configurar en Roles</span>
                        </button>
                      </div>
                    </div>
                  )
                })(),
                document.body,
              )}

              <PaginationBar pagination={usersPagination} ariaLabel="Paginación de usuarios" />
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
