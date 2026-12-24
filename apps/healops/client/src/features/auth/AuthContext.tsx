/* oxlint-disable react/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ApiError, loadCsrfToken, login as apiLogin, logout as apiLogout, restoreSession } from '../../shared/api/client'
import type { AccessTokenResponse } from '../../shared/api/contracts'

export interface AuthSession {
  accessToken: string
  userId: string
  username: string
  role: 'ADMIN' | 'OPERADOR'
  expiresAtMs: number
}

interface AuthContextValue {
  session: AuthSession | null
  csrfToken: string | null
  restoring: boolean
  expectingSession: boolean
  restoreError: Error | null
  signIn: (username: string, password: string) => Promise<void>
  signOut: () => Promise<void>
}

const SESSION_HINT_KEY = 'srap.hasSession'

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

  const signOut = useCallback(async () => {
    const csrf = csrfToken ?? await loadCsrfToken()
    try { await apiLogout(csrf) } finally {
      setSession(null)
      setCsrfToken(null)
      writeSessionHint(false)
      setExpectingSession(false)
    }
  }, [csrfToken])

  const value = useMemo(() => ({ session, csrfToken, restoring, expectingSession, restoreError, signIn, signOut }), [session, csrfToken, restoring, expectingSession, restoreError, signIn, signOut])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth debe usarse dentro de AuthProvider')
  return context
}
