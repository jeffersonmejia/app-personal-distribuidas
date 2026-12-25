import { useCallback, useEffect, useState } from 'react'
import { getUserProfile } from '../../shared/api/client'
import { useAuth } from './AuthContext'

export interface UserProfile {
  firstNames: string
  lastNames: string
  email: string
  phone: string
  avatarUrl: string
}

const PROFILE_EVENT = 'srap:profile-updated'
const DEFAULT_PROFILE: UserProfile = {
  firstNames: 'Jefferson',
  lastNames: '',
  email: '',
  phone: '',
  avatarUrl: '',
}

function storageKey(userId: string): string {
  return `srap.userProfile.${userId}`
}

function defaultAvatarUrl(userId: string): string {
  return `/api/v1/auth/profile/avatar/${userId}`
}

export function readUserProfile(userId?: string | null): UserProfile {
  if (!userId) return DEFAULT_PROFILE
  const fallbackAvatar = defaultAvatarUrl(userId)
  try {
    const raw = window.localStorage.getItem(storageKey(userId))
    if (!raw) return { ...DEFAULT_PROFILE, avatarUrl: fallbackAvatar }
    const parsed = JSON.parse(raw) as Partial<UserProfile>
    return {
      firstNames: typeof parsed.firstNames === 'string' && parsed.firstNames.trim()
        ? parsed.firstNames
        : DEFAULT_PROFILE.firstNames,
      lastNames: typeof parsed.lastNames === 'string' ? parsed.lastNames : '',
      email: typeof parsed.email === 'string' ? parsed.email : '',
      phone: typeof parsed.phone === 'string' ? parsed.phone : '',
      avatarUrl: typeof parsed.avatarUrl === 'string' ? parsed.avatarUrl : fallbackAvatar,
    }
  } catch {
    return { ...DEFAULT_PROFILE, avatarUrl: fallbackAvatar }
  }
}

export function saveUserProfile(userId: string, profile: Partial<UserProfile>): UserProfile {
  const existing = readUserProfile(userId)
  const normalized: UserProfile = {
    firstNames: (profile.firstNames ?? existing.firstNames).trim() || DEFAULT_PROFILE.firstNames,
    lastNames: (profile.lastNames ?? existing.lastNames).trim(),
    email: (profile.email ?? existing.email).trim(),
    phone: (profile.phone ?? existing.phone).trim(),
    avatarUrl: (profile.avatarUrl ?? existing.avatarUrl).trim(),
  }
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(normalized))
    window.dispatchEvent(new CustomEvent(PROFILE_EVENT, { detail: { userId, profile: normalized } }))
  } catch {
    // Ignore storage quota errors.
  }
  return normalized
}

export function getDisplayFirstName(profile: Pick<UserProfile, 'firstNames'>, fallbackUsername?: string): string {
  const firstToken = profile.firstNames.trim().split(/\s+/)[0]
  return firstToken || fallbackUsername || 'Usuario'
}

export function useUserProfile(userId?: string | null) {
  const { session } = useAuth()
  const [profile, setProfile] = useState<UserProfile>(() => readUserProfile(userId))

  useEffect(() => {
    setProfile(readUserProfile(userId))
  }, [userId])

  useEffect(() => {
    const token = session?.accessToken
    if (!userId || !token || session.userId !== userId) return
    let active = true
    void getUserProfile(token)
      .then((remote) => {
        if (!active) return
        const hasRemoteData = Boolean(
          remote.firstNames.trim()
          || remote.lastNames.trim()
          || remote.email.trim()
          || remote.phone.trim(),
        )
        if (!hasRemoteData) return
        const merged = saveUserProfile(userId, {
          firstNames: remote.firstNames || undefined,
          lastNames: remote.lastNames,
          email: remote.email,
          phone: remote.phone,
        })
        setProfile(merged)
      })
      .catch(() => {
        // Keep local cache if profile endpoint is temporarily unreachable.
      })
    return () => {
      active = false
    }
  }, [userId, session?.accessToken, session?.userId])

  useEffect(() => {
    if (!userId) return
    const onUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ userId: string; profile: UserProfile }>).detail
      if (detail?.userId === userId) {
        setProfile(detail.profile)
      }
    }
    window.addEventListener(PROFILE_EVENT, onUpdated)
    return () => window.removeEventListener(PROFILE_EVENT, onUpdated)
  }, [userId])

  const saveProfile = useCallback((next: Partial<UserProfile>) => {
    if (!userId) return readUserProfile(userId)
    const saved = saveUserProfile(userId, next)
    setProfile(saved)
    return saved
  }, [userId])

  return { profile, saveProfile, updateProfile: saveProfile }
}
