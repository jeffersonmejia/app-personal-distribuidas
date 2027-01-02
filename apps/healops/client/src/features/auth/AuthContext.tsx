/* oxlint-disable react/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ApiError, loadCsrfToken, login as apiLogin, logout as apiLogout, restoreSession } from '../../shared/api/client'
import type {
  AccessTokenResponse,
  AppModuleKey,
  OnboardingStatus,
  PlanTier,
  UserRole,
} from '../../shared/api/contracts'

export const ALL_APP_MODULES: readonly AppModuleKey[] = [
  'overview',
  'topology',
  'incidents',
  'logs',
  'lab',
  'audit',
  'management',
  'model',
  'settings',
] as const

export const DEFAULT_MODULES_BY_ROLE: Record<UserRole, readonly AppModuleKey[]> = {
  DESARROLLADOR: [
    'overview',
    'topology',
    'incidents',
    'logs',
    'lab',
    'audit',
    'management',
    'model',
    'settings',
  ],
  ADMIN: [
    'overview',
    'topology',
    'incidents',
    'logs',
    'lab',
    'audit',
    'settings',
  ],
  OPERADOR: [
    'overview',
    'topology',
    'incidents',
    'logs',
  ],
}

export interface AuthSession {
  accessToken: string
  userId: string
  username: string
  role: UserRole
  modulePermissions?: AppModuleKey[] | null
  workspaceId?: string | null
  workspaceName?: string | null
  workspaceSlug?: string | null
  onboardingStatus?: OnboardingStatus
  planTier?: PlanTier
  avatarUrl?: string | null
  email?: string | null
  expiresAtMs: number
}

export function isAdminOrDev(role?: AuthSession['role'] | null): boolean {
  return role === 'ADMIN' || role === 'DESARROLLADOR'
}

export function isDeveloper(role?: AuthSession['role'] | null): boolean {
  return role === 'DESARROLLADOR'
}

export function getEffectiveAllowedModules(
  session: AuthSession | null,
  viewAsRole?: AuthSession['role'] | null,
): ReadonlySet<AppModuleKey> {
  if (!session) return new Set()
  if (viewAsRole) {
    return new Set(DEFAULT_MODULES_BY_ROLE[viewAsRole])
  }
  if (Array.isArray(session.modulePermissions)) {
    return new Set(session.modulePermissions)
  }
  return new Set(DEFAULT_MODULES_BY_ROLE[session.role])
}

export function canAccessModule(
  session: AuthSession | null,
  viewAsRole: AuthSession['role'] | null | undefined,
  moduleKey: AppModuleKey,
): boolean {
  if (!session) return false
  const effectiveRole = viewAsRole ?? session.role
  if (moduleKey === 'model' && !isDeveloper(effectiveRole)) {
    return false
  }
  if (moduleKey === 'management' && !isAdminOrDev(effectiveRole)) {
    return false
  }
  return getEffectiveAllowedModules(session, viewAsRole).has(moduleKey)
}

const ROLE_LABELS_ES: Record<string, string> = {
  DESARROLLADOR: 'Desarrollador',
  DEVELOPER: 'Desarrollador',
  ADMIN: 'Administrador',
  ADMINISTRATOR: 'Administrador',
  ADMINISTRADOR: 'Administrador',
  OPERADOR: 'Operador',
  OPERATOR: 'Operador',
  VIEWER: 'Visualizador',
  VISUALIZADOR: 'Visualizador',
}

export function formatRoleLabel(role?: string | null): string {
  if (!role) return 'Usuario'
  const key = role.trim().toUpperCase()
  return ROLE_LABELS_ES[key] ?? 'Usuario'
}

interface AuthContextValue {
  session: AuthSession | null
  actualRole: AuthSession['role'] | null
  previewRole: AuthSession['role'] | null
  setPreviewRole: (role: AuthSession['role'] | null) => void
  csrfToken: string | null
  restoring: boolean
  expectingSession: boolean
  restoreError: Error | null
  signIn: (username: string, password: string) => Promise<void>
  signOut: () => Promise<void>
  refreshSession: () => Promise<void>
}

const SESSION_HINT_KEY = 'srap.hasSession'
const PREVIEW_ROLE_KEY = 'healops.previewRole'

function readPreviewRole(): AuthSession['role'] | null {
  try {
    const raw = window.sessionStorage.getItem(PREVIEW_ROLE_KEY)
    if (raw === 'ADMIN' || raw === 'OPERADOR' || raw === 'DESARROLLADOR') return raw
    return null
  } catch {
    return null
  }
}

function writePreviewRole(role: AuthSession['role'] | null): void {
  try {
    if (role) {
      window.sessionStorage.setItem(PREVIEW_ROLE_KEY, role)
    } else {
      window.sessionStorage.removeItem(PREVIEW_ROLE_KEY)
    }
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

function readSessionHint(): boolean {
  try {
    return window.sessionStorage.getItem(SESSION_HINT_KEY) === '1'
  } catch {
    return false
  }
}

function writeSessionHint(active: boolean): void {
  try {
    if (active) {
      window.sessionStorage.setItem(SESSION_HINT_KEY, '1')
    } else {
      window.sessionStorage.removeItem(SESSION_HINT_KEY)
    }
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

const AuthContext = createContext<AuthContextValue | null>(null)

function toSession(value: AccessTokenResponse): AuthSession {
  return {
    accessToken: value.accessToken,
    userId: value.userId,
    username: value.username,
    role: value.role,
    modulePermissions: value.modulePermissions ?? null,
    workspaceId: value.workspaceId ?? null,
    workspaceName: value.workspaceName ?? null,
    workspaceSlug: value.workspaceSlug ?? null,
    onboardingStatus: value.onboardingStatus ?? 'ACTIVE',
    planTier: value.planTier ?? 'FREE',
    avatarUrl: value.avatarUrl ?? null,
    email: value.email ?? null,
    expiresAtMs: Date.now() + value.expiresInSeconds * 1_000,
  }
}

let restorePromise: Promise<{ csrf: string; session: AuthSession | null }> | null = null

function restoreAuthOnce(): Promise<{ csrf: string; session: AuthSession | null }> {
  if (!restorePromise) {
    restorePromise = (async () => {
      const csrf = await loadCsrfToken()
      try {
        return { csrf, session: toSession(await restoreSession(csrf)) }
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return { csrf, session: null }
        throw error
      }
    })().finally(() => { restorePromise = null })
  }
  return restorePromise
}

const MIN_SKELETON_MS = import.meta.env.MODE === 'test' ? 0 : 420

export function AuthProvider({ children }: { children: ReactNode }) {
  const [expectingSession, setExpectingSession] = useState(() => readSessionHint())
  const [session, setSession] = useState<AuthSession | null>(null)
  const [previewRoleState, setPreviewRoleState] = useState<AuthSession['role'] | null>(() => readPreviewRole())
  const [csrfToken, setCsrfToken] = useState<string | null>(null)
  const [restoring, setRestoring] = useState(true)
  const [restoreError, setRestoreError] = useState<Error | null>(null)

  useEffect(() => {
    let active = true
    const startedAt = Date.now()
    const shouldHoldLoginSkeleton = !readSessionHint()
    void (async () => {
      try {
        const restored = await restoreAuthOnce()
        if (active) {
          setCsrfToken(restored.csrf)
          setSession(restored.session)
          const hasSession = Boolean(restored.session)
          writeSessionHint(hasSession)
          setExpectingSession(hasSession)
          setRestoreError(null)
        }
      } catch (error) {
        if (active) {
          setSession(null)
          writeSessionHint(false)
          setExpectingSession(false)
          setRestoreError(error instanceof Error ? error : new Error('Session restoration failed'))
        }
      } finally {
        if (shouldHoldLoginSkeleton) {
          const remaining = MIN_SKELETON_MS - (Date.now() - startedAt)
          if (remaining > 0) {
            await new Promise((resolve) => window.setTimeout(resolve, remaining))
          }
        }
        if (active) setRestoring(false)
      }
    })()
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!session) return
    let active = true
    let timer: number
    const rotate = async () => {
      try {
        const csrf = await loadCsrfToken()
        const nextSession = toSession(await restoreSession(csrf))
        if (active) {
          setCsrfToken(csrf)
          setSession(nextSession)
        }
      } catch (error) {
        if (!active) return
        if ((error instanceof ApiError && error.status === 401) || Date.now() >= session.expiresAtMs) {
          setSession(null)
          return
        }
        timer = window.setTimeout(() => void rotate(), 5_000)
      }
    }
    const delay = Math.max(1_000, session.expiresAtMs - Date.now() - 60_000)
    timer = window.setTimeout(() => void rotate(), delay)
    return () => { active = false; window.clearTimeout(timer) }
  }, [session])

  const signIn = useCallback(async (username: string, password: string) => {
    const csrf = await loadCsrfToken()
    setCsrfToken(csrf)
    const nextSession = toSession(await apiLogin(username, password, csrf))
    setSession(nextSession)
    writeSessionHint(true)
    setExpectingSession(true)
  }, [])

  const setPreviewRole = useCallback(
    (nextRole: AuthSession['role'] | null) => {
      if (session?.role !== 'DESARROLLADOR') return
      const normalized = nextRole && nextRole !== 'DESARROLLADOR' ? nextRole : null
      setPreviewRoleState(normalized)
      writePreviewRole(normalized)
    },
    [session?.role],
  )

  const signOut = useCallback(async () => {
    const csrf = csrfToken ?? await loadCsrfToken()
    try { await apiLogout(csrf) } finally {
      setSession(null)
      setPreviewRoleState(null)
      writePreviewRole(null)
      setCsrfToken(null)
      writeSessionHint(false)
      setExpectingSession(false)
    }
  }, [csrfToken])

  const refreshSession = useCallback(async () => {
    const csrf = await loadCsrfToken()
    const nextSession = toSession(await restoreSession(csrf))
    setCsrfToken(csrf)
    setSession(nextSession)
  }, [])

  const actualRole = session?.role ?? null
  const activePreviewRole = actualRole === 'DESARROLLADOR' ? previewRoleState : null
  const effectiveSession = useMemo(() => {
    if (!session) return null
    if (!activePreviewRole) return session
    return { ...session, role: activePreviewRole }
  }, [session, activePreviewRole])

  const value = useMemo(
    () => ({
      session: effectiveSession,
      actualRole,
      previewRole: activePreviewRole,
      setPreviewRole,
      csrfToken,
      restoring,
      expectingSession,
      restoreError,
      signIn,
      signOut,
      refreshSession,
    }),
    [effectiveSession, actualRole, activePreviewRole, setPreviewRole, csrfToken, restoring, expectingSession, restoreError, signIn, signOut, refreshSession],
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth debe usarse dentro de AuthProvider')
  return context
}
