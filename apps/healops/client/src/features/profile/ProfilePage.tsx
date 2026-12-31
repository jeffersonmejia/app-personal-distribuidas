import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import {
  deleteProfileAvatar,
  listActiveSessions,
  loadCsrfToken,
  revokeActiveSession,
  updateUserProfile,
  uploadProfileAvatar,
} from '../../shared/api/client'
import type { ActiveSession } from '../../shared/api/contracts'
import { IosSelect } from '../../shared/ui/IosSelect'
import { SfIcon } from '../../shared/ui/SfIcon'
import { useDeviceLocation } from '../../shared/security/useDeviceLocation'
import { ProfileSectionSkeleton } from '../../shared/ui/Skeleton'
import { formatRoleLabel, isAdminOrDev, useAuth } from '../auth/AuthContext'
import { getDisplayFirstName, useUserProfile } from '../auth/useUserProfile'

type ProfileSection = 'personal' | 'security'

type PhoneCountryCode = 'EC' | 'CO' | 'PE' | 'MX' | 'ES' | 'US' | 'AR' | 'CL'

interface PhoneCountrySpec {
  code: PhoneCountryCode
  name: string
  dialCode: string
  maxDigits: number
  groups: number[]
  placeholder: string
}

const PHONE_COUNTRIES: PhoneCountrySpec[] = [
  { code: 'EC', name: 'Ecuador', dialCode: '+593', maxDigits: 9, groups: [2, 3, 4], placeholder: '98 709 1528' },
  { code: 'CO', name: 'Colombia', dialCode: '+57', maxDigits: 10, groups: [3, 3, 4], placeholder: '300 123 4567' },
  { code: 'PE', name: 'Perú', dialCode: '+51', maxDigits: 9, groups: [3, 3, 3], placeholder: '999 123 456' },
  { code: 'MX', name: 'México', dialCode: '+52', maxDigits: 10, groups: [2, 4, 4], placeholder: '55 1234 5678' },
  { code: 'ES', name: 'España', dialCode: '+34', maxDigits: 9, groups: [3, 3, 3], placeholder: '612 345 678' },
  { code: 'US', name: 'Estados Unidos', dialCode: '+1', maxDigits: 10, groups: [3, 3, 4], placeholder: '305 555 0199' },
  { code: 'AR', name: 'Argentina', dialCode: '+54', maxDigits: 10, groups: [2, 4, 4], placeholder: '11 2345 6789' },
  { code: 'CL', name: 'Chile', dialCode: '+56', maxDigits: 9, groups: [1, 4, 4], placeholder: '9 1234 5678' },
]

function CountryFlag({ code }: { code: PhoneCountryCode }) {
  switch (code) {
    case 'EC':
      return (
        <svg className="country-flag-svg" viewBox="0 0 24 16" aria-hidden="true">
          <rect width="24" height="8" fill="#FFD100" />
          <rect y="8" width="24" height="4" fill="#0038A8" />
          <rect y="12" width="24" height="4" fill="#CE1126" />
          <circle cx="12" cy="8" r="1.8" fill="#8C5A2B" />
        </svg>
      )
    case 'CO':
      return (
        <svg className="country-flag-svg" viewBox="0 0 24 16" aria-hidden="true">
          <rect width="24" height="8" fill="#FCD116" />
          <rect y="8" width="24" height="4" fill="#003893" />
          <rect y="12" width="24" height="4" fill="#CE1126" />
        </svg>
      )
    case 'PE':
      return (
        <svg className="country-flag-svg" viewBox="0 0 24 16" aria-hidden="true">
          <rect width="8" height="16" fill="#D91023" />
          <rect x="8" width="8" height="16" fill="#FFFFFF" />
          <rect x="16" width="8" height="16" fill="#D91023" />
        </svg>
      )
    case 'MX':
      return (
        <svg className="country-flag-svg" viewBox="0 0 24 16" aria-hidden="true">
          <rect width="8" height="16" fill="#006847" />
          <rect x="8" width="8" height="16" fill="#FFFFFF" />
          <rect x="16" width="8" height="16" fill="#CE1126" />
          <circle cx="12" cy="8" r="1.6" fill="#7A4B22" />
        </svg>
      )
    case 'ES':
      return (
        <svg className="country-flag-svg" viewBox="0 0 24 16" aria-hidden="true">
          <rect width="24" height="4" fill="#AA151B" />
          <rect y="4" width="24" height="8" fill="#F1BF00" />
          <rect y="12" width="24" height="4" fill="#AA151B" />
        </svg>
      )
    case 'US':
      return (
        <svg className="country-flag-svg" viewBox="0 0 24 16" aria-hidden="true">
          <rect width="24" height="16" fill="#FFFFFF" />
          <rect y="0" width="24" height="2.3" fill="#B22234" />
          <rect y="4.6" width="24" height="2.3" fill="#B22234" />
          <rect y="9.2" width="24" height="2.3" fill="#B22234" />
          <rect y="13.7" width="24" height="2.3" fill="#B22234" />
          <rect width="10.5" height="9.2" fill="#3C3B6E" />
        </svg>
      )
    case 'AR':
      return (
        <svg className="country-flag-svg" viewBox="0 0 24 16" aria-hidden="true">
          <rect width="24" height="5.3" fill="#74ACDF" />
          <rect y="5.3" width="24" height="5.4" fill="#FFFFFF" />
          <rect y="10.7" width="24" height="5.3" fill="#74ACDF" />
          <circle cx="12" cy="8" r="1.7" fill="#F6B40E" />
        </svg>
      )
    case 'CL':
      return (
        <svg className="country-flag-svg" viewBox="0 0 24 16" aria-hidden="true">
          <rect width="24" height="8" fill="#FFFFFF" />
          <rect y="8" width="24" height="8" fill="#D52B1E" />
          <rect width="8" height="8" fill="#0039A6" />
          <circle cx="4" cy="4" r="1.4" fill="#FFFFFF" />
        </svg>
      )
  }
}

function getPhoneCountry(code: PhoneCountryCode): PhoneCountrySpec {
  return PHONE_COUNTRIES.find((c) => c.code === code) ?? PHONE_COUNTRIES[0]
}

function formatNationalDigits(digits: string, groups: number[]): string {
  const clean = digits.replace(/\D/g, '')
  const parts: string[] = []
  let offset = 0
  for (const size of groups) {
    if (offset >= clean.length) break
    parts.push(clean.slice(offset, offset + size))
    offset += size
  }
  if (offset < clean.length) parts.push(clean.slice(offset))
  return parts.join(' ')
}

function parseStoredPhone(raw: string): { countryCode: PhoneCountryCode; nationalDigits: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { countryCode: 'EC', nationalDigits: '' }
  const digitsOnly = trimmed.replace(/\D/g, '')
  const byLongestPrefix = [...PHONE_COUNTRIES].sort((a, b) => b.dialCode.length - a.dialCode.length)
  for (const country of byLongestPrefix) {
    const dialDigits = country.dialCode.slice(1)
    if (trimmed.startsWith(country.dialCode) || (digitsOnly.startsWith(dialDigits) && digitsOnly.length > country.maxDigits)) {
      const rest = digitsOnly.slice(dialDigits.length).slice(0, country.maxDigits)
      return { countryCode: country.code, nationalDigits: rest }
    }
  }
  return { countryCode: 'EC', nationalDigits: digitsOnly.slice(0, PHONE_COUNTRIES[0].maxDigits) }
}

function formatFullPhone(country: PhoneCountrySpec, nationalDigits: string): string {
  const clean = nationalDigits.replace(/\D/g, '').slice(0, country.maxDigits)
  if (!clean) return ''
  return `${country.dialCode} ${formatNationalDigits(clean, country.groups)}`
}

const SECTION_SKELETON_MS = 220
const REMEMBERED_USERNAME_KEY = 'srap.rememberedUsername'
const SESSIONS_PER_PAGE = 4
const SUB_SESSIONS_PER_PAGE = 5

const PROFILE_SKELETON_CONFIG: Record<ProfileSection, { cards: number; withForm: boolean }> = {
  personal: { cards: 3, withForm: true },
  security: { cards: 3, withForm: true },
}

function parseDeviceFromUserAgent(ua: string | null): {
  browser: string
  os: string
  deviceType: string
} {
  const source = ua || navigator.userAgent || ''
  let browser = 'Navegador desconocido'
  if (/Edg\/([\d.]+)/i.test(source)) {
    browser = `Microsoft Edge ${source.match(/Edg\/([\d.]+)/i)?.[1]?.split('.')[0] ?? ''}`.trim()
  } else if (/OPR\/([\d.]+)/i.test(source)) {
    browser = `Opera ${source.match(/OPR\/([\d.]+)/i)?.[1]?.split('.')[0] ?? ''}`.trim()
  } else if (/Firefox\/([\d.]+)/i.test(source)) {
    browser = `Firefox ${source.match(/Firefox\/([\d.]+)/i)?.[1]?.split('.')[0] ?? ''}`.trim()
  } else if (/Chrome\/([\d.]+)/i.test(source) && !/Edg/i.test(source)) {
    browser = `Google Chrome ${source.match(/Chrome\/([\d.]+)/i)?.[1]?.split('.')[0] ?? ''}`.trim()
  } else if (/Safari\/([\d.]+)/i.test(source) && !/Chrome/i.test(source)) {
    browser = 'Safari'
  }

  let os = 'Sistema desconocido'
  if (/Windows NT 10\.0/i.test(source)) os = 'Windows 10 / 11'
  else if (/Windows NT/i.test(source)) os = 'Windows'
  else if (/Mac OS X/i.test(source)) os = 'macOS'
  else if (/Android/i.test(source)) os = 'Android'
  else if (/iPhone|iPad|iPod/i.test(source)) os = 'iOS / iPadOS'
  else if (/Linux/i.test(source)) os = 'Linux'

  const deviceType = /Mobile|iPhone|Android/i.test(source)
    ? 'Móvil'
    : /iPad|Tablet/i.test(source)
      ? 'Tablet'
      : 'Escritorio'

  return { browser, os, deviceType }
}

function formatDisplayIp(raw: string): string {
  const ip = raw.trim()
  if (ip.includes(':') && ip.length > 22) {
    const parts = ip.split(':').filter(Boolean)
    if (parts.length >= 3) {
      return `${parts[0]}:${parts[1]}:…:${parts[parts.length - 1]}`
    }
    return `${ip.slice(0, 10)}…${ip.slice(-5)}`
  }
  return ip
}

function formatRelativeTime(iso: string): string {
  const diffSeconds = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1_000))
  if (!Number.isFinite(diffSeconds)) return 'Reciente'
  if (diffSeconds < 60) return 'Activo ahora'
  const minutes = Math.floor(diffSeconds / 60)
  if (minutes < 60) return `Hace ${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `Hace ${hours} h`
  const days = Math.floor(hours / 24)
  return `Hace ${days} d`
}

interface GroupedDeviceSessions {
  key: string
  browser: string
  os: string
  deviceType: string
  publicIp: string
  isp: string | null
  ipLocationLabel: string | null
  hasCurrent: boolean
  latestActiveAt: string
  earliestStartedAt: string
  sessions: ActiveSession[]
}

function groupSessionsByDevice(sessions: ActiveSession[]): GroupedDeviceSessions[] {
  const map = new Map<string, GroupedDeviceSessions>()
  for (const item of sessions) {
    const parsed = parseDeviceFromUserAgent(item.userAgent)
    const ip = item.publicIp || item.clientIp || '127.0.0.1'
    const key = `${parsed.browser}|${parsed.os}|${parsed.deviceType}|${ip}`
    const existing = map.get(key)
    if (!existing) {
      map.set(key, {
        key,
        browser: parsed.browser,
        os: parsed.os,
        deviceType: parsed.deviceType,
        publicIp: ip,
        isp: item.isp ?? null,
        ipLocationLabel: item.locationLabel ?? null,
        hasCurrent: item.current,
        latestActiveAt: item.lastActiveAt,
        earliestStartedAt: item.startedAt,
        sessions: [item],
      })
    } else {
      existing.sessions.push(item)
      if (!existing.isp && item.isp) existing.isp = item.isp
      if (!existing.ipLocationLabel && item.locationLabel) existing.ipLocationLabel = item.locationLabel
      if (item.current) existing.hasCurrent = true
      if (new Date(item.lastActiveAt).getTime() > new Date(existing.latestActiveAt).getTime()) {
        existing.latestActiveAt = item.lastActiveAt
      }
      if (new Date(item.startedAt).getTime() < new Date(existing.earliestStartedAt).getTime()) {
        existing.earliestStartedAt = item.startedAt
      }
    }
  }
  return Array.from(map.values())
    .map((group) => ({
      ...group,
      sessions: [...group.sessions].sort((a, b) => {
        const activeDiff = new Date(b.lastActiveAt).getTime() - new Date(a.lastActiveAt).getTime()
        if (activeDiff !== 0) return activeDiff
        return new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()
      }),
    }))
    .sort((a, b) => {
      if (a.hasCurrent !== b.hasCurrent) return a.hasCurrent ? -1 : 1
      return new Date(b.latestActiveAt).getTime() - new Date(a.latestActiveAt).getTime()
    })
}

export function ProfilePage() {
  const { session, signOut } = useAuth()
  const { profile, saveProfile } = useUserProfile(session?.userId)
  const { location: deviceLocation, status: locationStatus, requestLocation } = useDeviceLocation(true)
  const [phoneCountry, setPhoneCountry] = useState<PhoneCountryCode>(() => parseStoredPhone(profile.phone).countryCode)
  const [phoneDigits, setPhoneDigits] = useState(() => parseStoredPhone(profile.phone).nationalDigits)
  const selectedPhoneCountry = getPhoneCountry(phoneCountry)
  const formattedPhoneDisplay = formatFullPhone(selectedPhoneCountry, phoneDigits)

  const [section, setSection] = useState<ProfileSection>('personal')
  const [sectionLoading, setSectionLoading] = useState(true)
  const [firstNames, setFirstNames] = useState(profile.firstNames)
  const [lastNames, setLastNames] = useState(profile.lastNames)
  const [email, setEmail] = useState(profile.email)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [rememberedUsername, setRememberedUsername] = useState<string>(() => {
    try {
      return window.localStorage.getItem(REMEMBERED_USERNAME_KEY) ?? ''
    } catch {
      return ''
    }
  })
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const [avatarFeedback, setAvatarFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [avatarBroken, setAvatarBroken] = useState(false)
  const [editingRow, setEditingRow] = useState<'name' | 'email' | 'phone' | null>(null)
  const avatarInputRef = useRef<HTMLInputElement>(null)
  const [sessions, setSessions] = useState<ActiveSession[]>([])
  const [sessionsPage, setSessionsPage] = useState(1)
  const [expandedDevices, setExpandedDevices] = useState<Record<string, boolean>>({})
  const [deviceSubPages, setDeviceSubPages] = useState<Record<string, number>>({})
  const [sessionsError, setSessionsError] = useState<string | null>(null)
  const [revokingId, setRevokingId] = useState<string | null>(null)
  const [copiedIpId, setCopiedIpId] = useState<string | null>(null)
  const timerRef = useRef<number | null>(null)

  const loadSessions = useCallback(async () => {
    if (!session) return
    try {
      const res = await listActiveSessions(session.accessToken)
      setSessions(res.items)
      setSessionsError(null)
    } catch {
      setSessionsError('No se pudieron cargar las sesiones activas.')
    }
  }, [session])

  useEffect(() => {
    setFirstNames(profile.firstNames)
    setLastNames(profile.lastNames)
    setEmail(profile.email)
    const parsed = parseStoredPhone(profile.phone)
    setPhoneCountry(parsed.countryCode)
    setPhoneDigits(parsed.nationalDigits)
  }, [profile.firstNames, profile.lastNames, profile.email, profile.phone])

  useEffect(() => {
    if (!session) return
    void loadSessions()
  }, [session, loadSessions])

  useEffect(() => {
    timerRef.current = window.setTimeout(() => {
      setSectionLoading(false)
      timerRef.current = null
    }, SECTION_SKELETON_MS)
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const selectSection = (next: ProfileSection) => {
    if (next === section) return
    setSection(next)
    setSectionLoading(true)
    if (next === 'security') void loadSessions()
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      setSectionLoading(false)
      timerRef.current = null
    }, SECTION_SKELETON_MS)
  }

  const handleAvatarUpload = async (file: File | null) => {
    if (!file || !session || uploadingAvatar) return
    if (file.size > 2 * 1024 * 1024) {
      setAvatarFeedback({ kind: 'error', text: 'La foto debe pesar máximo 2 MB.' })
      return
    }
    setUploadingAvatar(true)
    setAvatarFeedback(null)
    try {
      const csrf = await loadCsrfToken()
      const res = await uploadProfileAvatar(session.accessToken, csrf, file)
      setAvatarBroken(false)
      saveProfile({ avatarUrl: res.avatarUrl })
      setAvatarFeedback({ kind: 'success', text: 'Foto de perfil guardada en el servidor de archivos.' })
    } catch {
      setAvatarFeedback({ kind: 'error', text: 'No se pudo subir la foto. Usa PNG, JPG o WebP (máx. 2 MB).' })
    } finally {
      setUploadingAvatar(false)
      if (avatarInputRef.current) avatarInputRef.current.value = ''
    }
  }

  const handleAvatarRemove = async () => {
    if (!session || uploadingAvatar) return
    setUploadingAvatar(true)
    setAvatarFeedback(null)
    try {
      const csrf = await loadCsrfToken()
      await deleteProfileAvatar(session.accessToken, csrf)
      saveProfile({ avatarUrl: '' })
      setAvatarFeedback({ kind: 'success', text: 'Foto de perfil eliminada.' })
    } catch {
      setAvatarFeedback({ kind: 'error', text: 'No se pudo eliminar la foto en este momento.' })
    } finally {
      setUploadingAvatar(false)
    }
  }

  const persistProfileToServer = async (next: {
    firstNames: string
    lastNames: string
    email: string
    phone: string
  }) => {
    saveProfile(next)
    if (!session) {
      setFeedback('Datos personales actualizados.')
      return
    }
    try {
      const csrf = await loadCsrfToken()
      const saved = await updateUserProfile(session.accessToken, csrf, next)
      saveProfile(saved)
      setFeedback('Datos personales guardados en el servidor.')
    } catch {
      setFeedback('Datos actualizados localmente; no se pudo sincronizar con el servidor.')
    }
  }

  const handleSavePersonal = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void persistProfileToServer({
      firstNames: firstNames.trim() || 'Jefferson',
      lastNames: lastNames.trim(),
      email: profile.email,
      phone: profile.phone,
    })
  }

  const handleSaveContact = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const nextPhone = formatFullPhone(selectedPhoneCountry, phoneDigits)
    void persistProfileToServer({
      firstNames: profile.firstNames,
      lastNames: profile.lastNames,
      email: email.trim(),
      phone: nextPhone,
    })
  }

  const handleRevokeDeviceGroup = async (group: GroupedDeviceSessions) => {
    if (!session || revokingId) return
    setRevokingId(group.key)
    try {
      const otherSessions = group.sessions.filter((s) => !s.current)
      if (otherSessions.length > 0) {
        const csrf = await loadCsrfToken()
        for (const item of otherSessions) {
          await revokeActiveSession(session.accessToken, csrf, item.id)
        }
        const removedIds = new Set(otherSessions.map((s) => s.id))
        setSessions((prev) => prev.filter((s) => !removedIds.has(s.id)))
      }
      if (group.hasCurrent && otherSessions.length === 0) {
        await signOut()
      }
    } catch {
      setSessionsError('No se pudieron cerrar las sesiones de este dispositivo.')
    } finally {
      setRevokingId(null)
    }
  }

  const handleRevokeSession = async (item: ActiveSession) => {
    if (!session || revokingId) return
    setRevokingId(item.id)
    try {
      if (item.current) {
        await signOut()
        return
      }
      const csrf = await loadCsrfToken()
      await revokeActiveSession(session.accessToken, csrf, item.id)
      setSessions((prev) => prev.filter((s) => s.id !== item.id))
    } catch {
      setSessionsError('No se pudo cerrar la sesión seleccionada.')
    } finally {
      setRevokingId(null)
    }
  }

  const handleClearRemembered = () => {
    try {
      window.localStorage.removeItem(REMEMBERED_USERNAME_KEY)
    } catch {
      // Ignore storage errors.
    }
    setRememberedUsername('')
  }

  const handleCopyIp = (sessionId: string, fullIp: string) => {
    void navigator.clipboard?.writeText(fullIp).catch(() => undefined)
    setCopiedIpId(sessionId)
    window.setTimeout(() => {
      setCopiedIpId((current) => (current === sessionId ? null : current))
    }, 1500)
  }

  const cancelEditing = () => {
    setFirstNames(profile.firstNames)
    setLastNames(profile.lastNames)
    setEmail(profile.email)
    const parsed = parseStoredPhone(profile.phone)
    setPhoneCountry(parsed.countryCode)
    setPhoneDigits(parsed.nationalDigits)
    setEditingRow(null)
  }

  const isNameDirty =
    firstNames.trim() !== profile.firstNames.trim() ||
    lastNames.trim() !== profile.lastNames.trim()
  const isEmailDirty = email.trim() !== profile.email.trim()
  const isPhoneDirty = formattedPhoneDisplay !== profile.phone.trim()

  const displayFirstName = getDisplayFirstName({ firstNames }, session?.username)
  const fullName = [firstNames.trim(), lastNames.trim()].filter(Boolean).join(' ') || displayFirstName
  const roleLabel = formatRoleLabel(session?.role)
  const permissionsLabel =
    session?.role === 'DESARROLLADOR'
      ? 'Lectura, escritura y feedback'
      : isAdminOrDev(session?.role)
        ? 'Lectura y escritura'
        : 'Solo lectura'
  const skeletonConfig = PROFILE_SKELETON_CONFIG[section]
  const currentTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local'

  return (
    <div className="page-stack page-top-rhythm">
      <h2 className="sr-only">Perfil</h2>

      <div className="overview-toolbar">
        <div className="ios-segmented-control" role="tablist" aria-label="Subsecciones de perfil">
          <button
            type="button"
            role="tab"
            aria-selected={section === 'personal'}
            className={`ios-segment${section === 'personal' ? ' is-active' : ''}`}
            onClick={() => selectSection('personal')}
          >
            Datos personales
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={section === 'security'}
            className={`ios-segment${section === 'security' ? ' is-active' : ''}`}
            onClick={() => selectSection('security')}
          >
            Seguridad
          </button>
        </div>
      </div>

      {sectionLoading ? (
        <ProfileSectionSkeleton cards={skeletonConfig.cards} withForm={skeletonConfig.withForm} />
      ) : (
        <div key={section} className="section-fade-in">
          {section === 'personal' && (
            <div className="profile-matte-wrap" aria-label="Información personal">
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                aria-label="Seleccionar foto de perfil"
                onChange={(event) => void handleAvatarUpload(event.target.files?.[0] ?? null)}
              />

              <div className="profile-matte-group">
                <div className="profile-matte-row-wrap">
                  <div className="profile-matte-avatar-row">
                    <button
                      type="button"
                      className="gstack-row profile-matte-row-btn"
                      disabled={uploadingAvatar}
                      onClick={() => avatarInputRef.current?.click()}
                    >
                      <span className="gstack-icon" aria-hidden="true">
                        <SfIcon name="camera" size={18} />
                      </span>
                      <span className="gstack-copy">
                        <strong>Foto de perfil</strong>
                        <span>{uploadingAvatar ? 'Subiendo foto…' : 'Toca para actualizar tu foto'}</span>
                      </span>
                      <span className="profile-avatar-preview gstack-avatar" aria-hidden="true">
                        {profile.avatarUrl && !avatarBroken ? (
                          <img
                            src={profile.avatarUrl}
                            alt=""
                            onError={() => setAvatarBroken(true)}
                          />
                        ) : (
                          <SfIcon name="personCircle" size={38} />
                        )}
                      </span>
                    </button>
                    {profile.avatarUrl && !avatarBroken && (
                      <button
                        type="button"
                        className="training-cfg-ghost-btn profile-remove-photo-btn"
                        disabled={uploadingAvatar}
                        onClick={() => void handleAvatarRemove()}
                      >
                        Quitar
                      </button>
                    )}
                  </div>
                  {avatarFeedback && (
                    <div className="profile-matte-feedback">
                      <p
                        className={avatarFeedback.kind === 'error' ? 'field-error' : 'feedback-success'}
                        role={avatarFeedback.kind === 'error' ? 'alert' : 'status'}
                      >
                        {avatarFeedback.text}
                      </p>
                    </div>
                  )}
                </div>

                <div className="profile-matte-row-wrap">
                  <button
                    type="button"
                    className="gstack-row profile-matte-row-btn"
                    aria-expanded={editingRow === 'name'}
                    onClick={() => (editingRow === 'name' ? cancelEditing() : setEditingRow('name'))}
                  >
                    <span className="gstack-icon" aria-hidden="true">
                      <SfIcon name="person" size={20} />
                    </span>
                    <span className="gstack-copy">
                      <strong>Nombre</strong>
                      <span>{fullName}</span>
                    </span>
                    {editingRow !== 'name' && <span className="gstack-action-hint">Editar</span>}
                  </button>
                  {editingRow === 'name' && (
                    <form
                      className="profile-inline-editor section-fade-in"
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') cancelEditing()
                      }}
                      onSubmit={(event) => {
                        handleSavePersonal(event)
                        setEditingRow(null)
                      }}
                    >
                      <div className="form-grid">
                        <div className="form-field">
                          <label htmlFor="profile-first-names">Nombres completos</label>
                          <input
                            id="profile-first-names"
                            className="profile-matte-input"
                            type="text"
                            required
                            autoFocus
                            placeholder="Tus nombres completos"
                            value={firstNames}
                            onChange={(event) => {
                              setFirstNames(event.target.value)
                              setFeedback(null)
                            }}
                          />
                        </div>
                        <div className="form-field">
                          <label htmlFor="profile-last-names">Apellidos completos</label>
                          <input
                            id="profile-last-names"
                            className="profile-matte-input"
                            type="text"
                            placeholder="Tus apellidos completos"
                            value={lastNames}
                            onChange={(event) => {
                              setLastNames(event.target.value)
                              setFeedback(null)
                            }}
                          />
                        </div>
                      </div>
                      <div className="profile-editor-actions">
                        <button type="button" className="training-cfg-ghost-btn" onClick={cancelEditing}>
                          Cancelar
                        </button>
                        <button
                          type="submit"
                          className="button button-primary profile-save-btn"
                          disabled={!isNameDirty || !firstNames.trim()}
                        >
                          Guardar
                        </button>
                      </div>
                    </form>
                  )}
                </div>

                <div className="profile-matte-row-wrap">
                  <button
                    type="button"
                    className="gstack-row profile-matte-row-btn"
                    aria-expanded={editingRow === 'email'}
                    onClick={() => (editingRow === 'email' ? cancelEditing() : setEditingRow('email'))}
                  >
                    <span className="gstack-icon" aria-hidden="true">
                      <SfIcon name="mail" size={20} />
                    </span>
                    <span className="gstack-copy">
                      <strong>Correo electrónico</strong>
                      <span>{email.trim() || 'No configurado'}</span>
                    </span>
                    {editingRow !== 'email' && <span className="gstack-action-hint">Editar</span>}
                  </button>
                  {editingRow === 'email' && (
                    <form
                      className="profile-inline-editor section-fade-in"
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') cancelEditing()
                      }}
                      onSubmit={(event) => {
                        handleSaveContact(event)
                        setEditingRow(null)
                      }}
                    >
                      <div className="form-field">
                        <label htmlFor="gstack-email">Correo electrónico</label>
                        <input
                          id="gstack-email"
                          className="profile-matte-input"
                          type="email"
                          autoFocus
                          placeholder="tu@correo.com"
                          value={email}
                          onChange={(event) => setEmail(event.target.value)}
                        />
                      </div>
                      <div className="profile-editor-actions">
                        <button type="button" className="training-cfg-ghost-btn" onClick={cancelEditing}>
                          Cancelar
                        </button>
                        <button
                          type="submit"
                          className="button button-primary profile-save-btn"
                          disabled={!isEmailDirty}
                        >
                          Guardar
                        </button>
                      </div>
                    </form>
                  )}
                </div>

                <div className="profile-matte-row-wrap">
                  <button
                    type="button"
                    className="gstack-row profile-matte-row-btn"
                    aria-expanded={editingRow === 'phone'}
                    onClick={() => (editingRow === 'phone' ? cancelEditing() : setEditingRow('phone'))}
                  >
                    <span className="gstack-icon" aria-hidden="true">
                      <SfIcon name="phone" size={20} />
                    </span>
                    <span className="gstack-copy">
                      <strong>Teléfono</strong>
                      <span>{formattedPhoneDisplay || 'No configurado'}</span>
                    </span>
                    {editingRow !== 'phone' && <span className="gstack-action-hint">Editar</span>}
                  </button>
                  {editingRow === 'phone' && (
                    <form
                      className="profile-inline-editor section-fade-in"
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') cancelEditing()
                      }}
                      onSubmit={(event) => {
                        if (phoneDigits.length > 0 && phoneDigits.length < selectedPhoneCountry.maxDigits) {
                          event.preventDefault()
                          return
                        }
                        handleSaveContact(event)
                        setEditingRow(null)
                      }}
                    >
                      <div className="form-grid">
                        <div className="form-field">
                          <label htmlFor="gstack-phone-country">País</label>
                          <IosSelect
                            id="gstack-phone-country"
                            ariaLabel="País del teléfono"
                            fullWidth
                            value={phoneCountry}
                            options={PHONE_COUNTRIES.map((c) => ({
                              value: c.code,
                              label: `${c.name} (${c.dialCode})`,
                              leading: <CountryFlag code={c.code} />,
                            }))}
                            onChange={(nextCode) => {
                              const nextCountry = getPhoneCountry(nextCode)
                              setPhoneCountry(nextCode)
                              setPhoneDigits((prev) => prev.slice(0, nextCountry.maxDigits))
                            }}
                          />
                        </div>
                        <div className="form-field">
                          <label htmlFor="gstack-phone">Número</label>
                          <div className="profile-phone-input-group">
                            <span className="phone-prefix-pill" aria-hidden="true">
                              {selectedPhoneCountry.dialCode}
                            </span>
                            <input
                              id="gstack-phone"
                              className="profile-phone-raw-input"
                              type="tel"
                              inputMode="numeric"
                              autoComplete="tel-national"
                              autoFocus
                              placeholder={selectedPhoneCountry.placeholder}
                              value={formatNationalDigits(phoneDigits, selectedPhoneCountry.groups)}
                              onChange={(event) => {
                                const onlyDigits = event.target.value
                                  .replace(/\D/g, '')
                                  .slice(0, selectedPhoneCountry.maxDigits)
                                setPhoneDigits(onlyDigits)
                              }}
                            />
                          </div>
                        </div>
                      </div>
                      <div className="profile-editor-actions">
                        <button type="button" className="training-cfg-ghost-btn" onClick={cancelEditing}>
                          Cancelar
                        </button>
                        <button
                          type="submit"
                          className="button button-primary profile-save-btn"
                          disabled={
                            !isPhoneDirty ||
                            (phoneDigits.length > 0 && phoneDigits.length < selectedPhoneCountry.maxDigits)
                          }
                        >
                          Guardar
                        </button>
                      </div>
                    </form>
                  )}
                </div>

                <div className="profile-matte-row-wrap">
                  <div className="gstack-row profile-matte-row-btn is-static">
                    <span className="gstack-icon" aria-hidden="true">
                      <SfIcon name="shieldCheck" size={18} />
                    </span>
                    <span className="gstack-copy">
                      <strong>Rol y permisos</strong>
                      <span>{roleLabel}, {permissionsLabel.toLowerCase()}</span>
                    </span>
                  </div>
                </div>

                <div className="profile-matte-row-wrap">
                  <div className="gstack-row profile-matte-row-btn is-static">
                    <span className="gstack-icon" aria-hidden="true">
                      <SfIcon name="lock" size={18} />
                    </span>
                    <span className="gstack-copy">
                      <strong>Usuario de acceso</strong>
                      <span>@{session?.username ?? 'usuario'}</span>
                    </span>
                  </div>
                </div>
              </div>

              {feedback && <p className="feedback-success" role="status">{feedback}</p>}
            </div>
          )}

          {section === 'security' && (() => {
            const groupedDevices = groupSessionsByDevice(sessions)
            const totalDevicePages = Math.max(1, Math.ceil(groupedDevices.length / SESSIONS_PER_PAGE))
            const safePage = Math.min(sessionsPage, totalDevicePages)
            const start = (safePage - 1) * SESSIONS_PER_PAGE
            const pagedDevices = groupedDevices.slice(start, start + SESSIONS_PER_PAGE)

            return (
              <div className="profile-matte-wrap">
                <section className="profile-matte-group" aria-label="Sesiones activas">
                  <div className="profile-sec-head">
                    <div>
                      <h3>Sesiones activas</h3>
                      <p>
                        {groupedDevices.length} {groupedDevices.length === 1 ? 'dispositivo' : 'dispositivos'} · {sessions.length} {sessions.length === 1 ? 'sesión' : 'sesiones'} · {currentTimeZone}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="training-cfg-ghost-btn"
                      disabled={locationStatus === 'requesting'}
                      onClick={() => void requestLocation()}
                    >
                      {locationStatus === 'requesting'
                        ? 'Ubicando…'
                        : deviceLocation
                          ? 'Actualizar ubicación'
                          : 'Permitir ubicación'}
                    </button>
                  </div>

                  {sessionsError && (
                    <div className="profile-matte-feedback">
                      <p className="field-error" role="alert">{sessionsError}</p>
                    </div>
                  )}

                  <ul className="profile-sec-list">
                    {pagedDevices.map((group) => {
                      const otherCount = group.sessions.filter((s) => !s.current).length
                      const expanded = Boolean(expandedDevices[group.key])
                      const hasPrecise = group.hasCurrent && Boolean(deviceLocation?.label)
                      const resolvedLocation = hasPrecise
                        ? deviceLocation!.label
                        : group.ipLocationLabel
                      const summaryParts = [
                        ...(resolvedLocation ? [resolvedLocation] : []),
                        formatRelativeTime(group.latestActiveAt),
                      ]
                      return (
                        <li key={group.key} className="profile-sec-row-wrap">
                          <div className="profile-sec-row">
                            <div className="profile-sec-copy">
                              <div className="profile-sec-title">
                                <strong>{group.browser} en {group.os}</strong>
                                {group.hasCurrent && (
                                  <span className="rules-status-inline profile-current-tag">
                                    <span className="traffic-dot tone-green" aria-hidden="true" />
                                    <span>Este dispositivo</span>
                                  </span>
                                )}
                              </div>
                              <span className="profile-sec-meta">{summaryParts.join(' · ')}</span>
                            </div>

                            <div className="profile-sec-actions">
                              <button
                                type="button"
                                className="training-cfg-ghost-btn"
                                onClick={() => setExpandedDevices((prev) => ({ ...prev, [group.key]: !prev[group.key] }))}
                              >
                                {expanded
                                  ? 'Ocultar'
                                  : group.sessions.length > 1
                                    ? `Ver (${group.sessions.length})`
                                    : 'Ver'}
                              </button>
                              <button
                                type="button"
                                className="training-cfg-ghost-btn profile-danger-ghost"
                                disabled={revokingId === group.key}
                                onClick={() => void handleRevokeDeviceGroup(group)}
                              >
                                {revokingId === group.key
                                  ? 'Cerrando…'
                                  : group.hasCurrent && otherCount > 0
                                    ? `Cerrar otras (${otherCount})`
                                    : group.sessions.length > 1
                                      ? `Cerrar todas (${group.sessions.length})`
                                      : 'Cerrar sesión'}
                              </button>
                            </div>
                          </div>

                          {expanded && (() => {
                            const totalSubPages = Math.max(1, Math.ceil(group.sessions.length / SUB_SESSIONS_PER_PAGE))
                            const currentSubPage = Math.min(deviceSubPages[group.key] ?? 1, totalSubPages)
                            const subStart = (currentSubPage - 1) * SUB_SESSIONS_PER_PAGE
                            const pagedSubSessions = group.sessions.slice(subStart, subStart + SUB_SESSIONS_PER_PAGE)
                            return (
                              <div className="profile-sec-subwrap">
                                <ul className="profile-sec-sublist">
                                  {pagedSubSessions.map((item) => {
                                    const subPrecise = item.current && Boolean(deviceLocation?.label)
                                    const subLoc = subPrecise ? deviceLocation!.label : (item.locationLabel ?? null)
                                    const subSrc = subPrecise ? 'Precisa' : (item.locationLabel ? 'Aprox. por IP' : null)
                                    const subIp = item.publicIp || item.clientIp || group.publicIp
                                    const subIsp = item.isp || group.isp
                                    const isCopied = copiedIpId === item.id
                                    const subMeta = [
                                      ...(subLoc ? [subLoc] : []),
                                      ...(subSrc ? [subSrc] : []),
                                      formatRelativeTime(item.lastActiveAt),
                                    ]
                                    return (
                                      <li key={item.id} className="profile-sec-subitem">
                                        <div className="profile-sec-subcopy">
                                          <strong>{item.current ? 'Sesión actual' : 'Sesión anterior'}</strong>
                                          <span className="profile-sec-meta">{subMeta.join(' · ')}</span>
                                          <span className="profile-sec-network">
                                            <button
                                              type="button"
                                              className="profile-sec-ip-btn"
                                              title={`${subIp} (clic para copiar)`}
                                              aria-label={`Copiar dirección IP ${subIp}`}
                                              onClick={() => handleCopyIp(item.id, subIp)}
                                            >
                                              {isCopied ? 'IP copiada' : formatDisplayIp(subIp)}
                                            </button>
                                            {subIsp && <span>{' · '}{subIsp}</span>}
                                          </span>
                                        </div>
                                        <button
                                          type="button"
                                          className="training-cfg-ghost-btn profile-danger-ghost"
                                          disabled={revokingId === item.id}
                                          onClick={() => void handleRevokeSession(item)}
                                        >
                                          {revokingId === item.id ? 'Cerrando…' : 'Cerrar'}
                                        </button>
                                      </li>
                                    )
                                  })}
                                </ul>
                                {totalSubPages > 1 && (
                                  <div className="pagination">
                                    <span>Página {currentSubPage} de {totalSubPages}</span>
                                    <div>
                                      <button
                                        type="button"
                                        className="button button-secondary"
                                        disabled={currentSubPage <= 1}
                                        onClick={() => setDeviceSubPages((prev) => ({ ...prev, [group.key]: Math.max(1, currentSubPage - 1) }))}
                                      >
                                        Anterior
                                      </button>
                                      <button
                                        type="button"
                                        className="button button-secondary"
                                        disabled={currentSubPage >= totalSubPages}
                                        onClick={() => setDeviceSubPages((prev) => ({ ...prev, [group.key]: Math.min(totalSubPages, currentSubPage + 1) }))}
                                      >
                                        Siguiente
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            )
                          })()}
                        </li>
                      )
                    })}
                  </ul>

                  {totalDevicePages > 1 && (
                    <div className="profile-matte-feedback">
                      <div className="pagination">
                        <span>Página {safePage} de {totalDevicePages}</span>
                        <div>
                          <button
                            type="button"
                            className="button button-secondary"
                            disabled={safePage <= 1}
                            onClick={() => setSessionsPage((p) => Math.max(1, p - 1))}
                          >
                            Anterior
                          </button>
                          <button
                            type="button"
                            className="button button-secondary"
                            disabled={safePage >= totalDevicePages}
                            onClick={() => setSessionsPage((p) => Math.min(totalDevicePages, p + 1))}
                          >
                            Siguiente
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </section>

                <section className="profile-matte-group" aria-label="Recordar usuario en este navegador">
                  <div className="profile-sec-head">
                    <div>
                      <h3>Recordar usuario al iniciar sesión</h3>
                      <p>
                        {rememberedUsername
                          ? `Recordando «${rememberedUsername}» en este navegador.`
                          : 'No hay ningún usuario guardado en este navegador.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="training-cfg-ghost-btn"
                      disabled={!rememberedUsername}
                      onClick={handleClearRemembered}
                    >
                      Olvidar usuario
                    </button>
                  </div>
                </section>
              </div>
            )
          })()}
        </div>
      )}
    </div>
  )
}
