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
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'
import { useDeviceLocation } from '../../shared/security/useDeviceLocation'
import { ProfileSectionSkeleton } from '../../shared/ui/Skeleton'
import { useAuth } from '../auth/AuthContext'
import { getDisplayFirstName, useUserProfile } from '../auth/useUserProfile'

type ProfileSection = 'personal' | 'security'
type HealthTone = 'accent' | 'blue' | 'indigo' | 'green' | 'orange' | 'purple' | 'teal' | 'red'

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
  clientIp: string
  hasCurrent: boolean
  latestActiveAt: string
  earliestStartedAt: string
  sessions: ActiveSession[]
}

function groupSessionsByDevice(sessions: ActiveSession[]): GroupedDeviceSessions[] {
  const map = new Map<string, GroupedDeviceSessions>()
  for (const item of sessions) {
    const parsed = parseDeviceFromUserAgent(item.userAgent)
    const ip = item.clientIp || '127.0.0.1'
    const key = `${parsed.browser}|${parsed.os}|${parsed.deviceType}|${ip}`
    const existing = map.get(key)
    if (!existing) {
      map.set(key, {
        key,
        browser: parsed.browser,
        os: parsed.os,
        deviceType: parsed.deviceType,
        clientIp: ip,
        hasCurrent: item.current,
        latestActiveAt: item.lastActiveAt,
        earliestStartedAt: item.startedAt,
        sessions: [item],
      })
    } else {
      existing.sessions.push(item)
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

function ProfileStatCard({
  label,
  value,
  icon,
  tone,
}: {
  label: string
  value: string
  icon: SfIconName
  tone: HealthTone
}) {
  return (
    <article className={`metric-card health-card health-tone-${tone}`}>
      <div className="health-card-top">
        <span className="health-icon-badge" aria-hidden="true">
          <SfIcon name={icon} size={15} />
        </span>
        <p>{label}</p>
      </div>
      <strong className="health-value profile-stat-value">{value}</strong>
    </article>
  )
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

  const displayFirstName = getDisplayFirstName({ firstNames }, session?.username)
  const fullName = [firstNames.trim(), lastNames.trim()].filter(Boolean).join(' ') || displayFirstName
  const roleLabel = session?.role === 'ADMIN' ? 'Administrador' : 'Operador'
  const permissionsLabel = session?.role === 'ADMIN' ? 'Lectura y escritura' : 'Solo lectura'
  const skeletonConfig = PROFILE_SKELETON_CONFIG[section]
  const currentTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local'
  const currentScreen = `${window.screen.width}×${window.screen.height}`

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <h2>Perfil</h2>
          <p>Información personal y seguridad de tu cuenta.</p>
        </div>
      </div>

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
            <div className="gstack-wrap" aria-label="Información personal">
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                aria-label="Seleccionar foto de perfil"
                onChange={(event) => void handleAvatarUpload(event.target.files?.[0] ?? null)}
              />

              <div className="gstack-list">
                <div className="gstack-item">
                  <button
                    type="button"
                    className="gstack-row"
                    disabled={uploadingAvatar}
                    onClick={() => avatarInputRef.current?.click()}
                  >
                    <span className="gstack-icon" aria-hidden="true">
                      <SfIcon name="camera" size={20} />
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
                  {((profile.avatarUrl && !avatarBroken) || avatarFeedback) && (
                    <div className="gstack-subbar">
                      {avatarFeedback && (
                        <p
                          className={avatarFeedback.kind === 'error' ? 'field-error' : 'feedback-success'}
                          role={avatarFeedback.kind === 'error' ? 'alert' : 'status'}
                        >
                          {avatarFeedback.text}
                        </p>
                      )}
                      {profile.avatarUrl && !avatarBroken && (
                        <button
                          type="button"
                          className="button button-secondary gstack-mini-btn"
                          disabled={uploadingAvatar}
                          onClick={() => void handleAvatarRemove()}
                        >
                          Quitar foto
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="gstack-item">
                  <button
                    type="button"
                    className="gstack-row"
                    aria-expanded={editingRow === 'name'}
                    onClick={() => setEditingRow((cur) => (cur === 'name' ? null : 'name'))}
                  >
                    <span className="gstack-icon" aria-hidden="true">
                      <SfIcon name="person" size={20} />
                    </span>
                    <span className="gstack-copy">
                      <strong>Nombre</strong>
                      <span>{fullName}</span>
                    </span>
                    <span className="gstack-action-hint">{editingRow === 'name' ? 'Cerrar' : 'Editar'}</span>
                  </button>
                  {editingRow === 'name' && (
                    <form
                      className="gstack-editor section-fade-in"
                      onSubmit={(event) => {
                        handleSavePersonal(event)
                        setEditingRow(null)
                      }}
                    >
                      <div className="form-grid">
                        <div className="form-field">
                          <label htmlFor="profile-first-names">Nombres completos</label>
                          <span className="profile-input-wrap">
                            <SfIcon name="person" size={16} className="login-input-icon" />
                            <input
                              id="profile-first-names"
                              className="glass-input"
                              type="text"
                              required
                              placeholder="Tus nombres completos"
                              value={firstNames}
                              onChange={(event) => {
                                setFirstNames(event.target.value)
                                setFeedback(null)
                              }}
                            />
                          </span>
                        </div>
                        <div className="form-field">
                          <label htmlFor="profile-last-names">Apellidos completos</label>
                          <span className="profile-input-wrap">
                            <SfIcon name="person" size={16} className="login-input-icon" />
                            <input
                              id="profile-last-names"
                              className="glass-input"
                              type="text"
                              placeholder="Tus apellidos completos"
                              value={lastNames}
                              onChange={(event) => {
                                setLastNames(event.target.value)
                                setFeedback(null)
                              }}
                            />
                          </span>
                        </div>
                      </div>
                      <div className="inline-actions">
                        <button type="submit" className="button button-primary profile-save-btn">
                          Guardar
                        </button>
                        <button type="button" className="button button-secondary" onClick={() => setEditingRow(null)}>
                          Cancelar
                        </button>
                      </div>
                    </form>
                  )}
                </div>

                <div className="gstack-item">
                  <button
                    type="button"
                    className="gstack-row"
                    aria-expanded={editingRow === 'email'}
                    onClick={() => setEditingRow((cur) => (cur === 'email' ? null : 'email'))}
                  >
                    <span className="gstack-icon" aria-hidden="true">
                      <SfIcon name="mail" size={20} />
                    </span>
                    <span className="gstack-copy">
                      <strong>Correo electrónico</strong>
                      <span>{email.trim() || 'No configurado'}</span>
                    </span>
                    <span className="gstack-action-hint">{editingRow === 'email' ? 'Cerrar' : 'Editar'}</span>
                  </button>
                  {editingRow === 'email' && (
                    <form
                      className="gstack-editor section-fade-in"
                      onSubmit={(event) => {
                        handleSaveContact(event)
                        setEditingRow(null)
                      }}
                    >
                      <div className="form-field">
                        <label htmlFor="gstack-email">Correo electrónico</label>
                        <span className="profile-input-wrap">
                          <SfIcon name="mail" size={16} className="login-input-icon" />
                          <input
                            id="gstack-email"
                            className="glass-input"
                            type="email"
                            placeholder="tu@correo.com"
                            value={email}
                            onChange={(event) => setEmail(event.target.value)}
                          />
                        </span>
                      </div>
                      <div className="inline-actions">
                        <button type="submit" className="button button-primary profile-save-btn">Guardar</button>
                        <button type="button" className="button button-secondary" onClick={() => setEditingRow(null)}>Cancelar</button>
                      </div>
                    </form>
                  )}
                </div>

                <div className="gstack-item">
                  <button
                    type="button"
                    className="gstack-row"
                    aria-expanded={editingRow === 'phone'}
                    onClick={() => setEditingRow((cur) => (cur === 'phone' ? null : 'phone'))}
                  >
                    <span className="gstack-icon" aria-hidden="true">
                      <SfIcon name="phone" size={20} />
                    </span>
                    <span className="gstack-copy">
                      <strong>Teléfono</strong>
                      <span>{formattedPhoneDisplay || 'No configurado'}</span>
                    </span>
                    <span className="gstack-action-hint">{editingRow === 'phone' ? 'Cerrar' : 'Editar'}</span>
                  </button>
                  {editingRow === 'phone' && (
                    <form
                      className="gstack-editor section-fade-in"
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
                          <span className="profile-input-wrap phone-input-wrap">
                            <span className="phone-prefix-pill" aria-hidden="true">
                              {selectedPhoneCountry.dialCode}
                            </span>
                            <input
                              id="gstack-phone"
                              className="glass-input phone-number-input"
                              type="tel"
                              inputMode="numeric"
                              autoComplete="tel-national"
                              placeholder={selectedPhoneCountry.placeholder}
                              value={formatNationalDigits(phoneDigits, selectedPhoneCountry.groups)}
                              onChange={(event) => {
                                const onlyDigits = event.target.value
                                  .replace(/\D/g, '')
                                  .slice(0, selectedPhoneCountry.maxDigits)
                                setPhoneDigits(onlyDigits)
                              }}
                            />
                          </span>
                        </div>
                      </div>
                      <div className="inline-actions">
                        <button
                          type="submit"
                          className="button button-primary profile-save-btn"
                          disabled={phoneDigits.length > 0 && phoneDigits.length < selectedPhoneCountry.maxDigits}
                        >
                          Guardar
                        </button>
                        <button type="button" className="button button-secondary" onClick={() => setEditingRow(null)}>Cancelar</button>
                      </div>
                    </form>
                  )}
                </div>

                <div className="gstack-item">
                  <div className="gstack-row is-static">
                    <span className="gstack-icon" aria-hidden="true">
                      <SfIcon name="shieldCheck" size={20} />
                    </span>
                    <span className="gstack-copy">
                      <strong>Rol y permisos</strong>
                      <span>{roleLabel}, {permissionsLabel.toLowerCase()}</span>
                    </span>
                  </div>
                </div>

                <div className="gstack-item">
                  <div className="gstack-row is-static">
                    <span className="gstack-icon" aria-hidden="true">
                      <SfIcon name="lock" size={20} />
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
              <>
                <section className="health-section" aria-label="Resumen de sesiones">
                  <div className="metric-grid">
                    <ProfileStatCard label="Dispositivos activos" value={String(groupedDevices.length)} icon="shieldCheck" tone="accent" />
                    <ProfileStatCard label="Sesiones totales" value={String(sessions.length)} icon="server" tone="accent" />
                    <ProfileStatCard label="Zona horaria" value={currentTimeZone} icon="clock" tone="accent" />
                  </div>
                </section>

                <section className="detail-card profile-glass-card" aria-label="Dónde iniciaste sesión">
                  <div className="security-sessions-head" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '0.65rem' }}>
                    <div>
                      <h3>Dónde iniciaste sesión</h3>
                      <p className="settings-helper">
                        Sesiones agrupadas por dispositivo, navegador, IP y ubicación autorizada.
                      </p>
                    </div>
                    <button
                      type="button"
                      className="button button-secondary session-revoke-btn"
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
                    <p className="field-error" role="alert">{sessionsError}</p>
                  )}

                  <ul className="session-device-list">
                    {pagedDevices.map((group) => {
                      const otherCount = group.sessions.filter((s) => !s.current).length
                      const expanded = Boolean(expandedDevices[group.key])
                      return (
                        <li key={group.key} className={`session-device-group${group.hasCurrent ? ' is-current' : ''}`}>
                          <div className="session-device-row-main">
                            <div className="session-device-icon" aria-hidden="true">
                              <SfIcon name={group.hasCurrent ? 'shieldCheck' : 'server'} size={18} />
                            </div>
                            <div className="session-device-info">
                              <div className="session-device-title">
                                <strong>{group.browser} en {group.os}</strong>
                                {group.hasCurrent && (
                                  <span className="status-traffic-pill service-node-pill tone-green">
                                    <i className="traffic-dot" aria-hidden="true" />
                                    <span>Este dispositivo</span>
                                  </span>
                                )}
                                {group.sessions.length > 1 && (
                                  <span className="pill-tag">{group.sessions.length} sesiones</span>
                                )}
                              </div>
                              <div className="session-meta-grid">
                                <span className="session-meta-tile">
                                  <SfIcon name="server" size={13} />
                                  <span>
                                    <small>Dispositivo</small>
                                    <strong>
                                      {group.deviceType}
                                      {group.hasCurrent ? `, ${currentScreen}, ${navigator.language}` : ''}
                                    </strong>
                                  </span>
                                </span>
                                <span className="session-meta-tile">
                                  <SfIcon name="waveform" size={13} />
                                  <span>
                                    <small>Red</small>
                                    <strong>IP {group.clientIp}</strong>
                                  </span>
                                </span>
                                <span className="session-meta-tile">
                                  <SfIcon name="pin" size={13} />
                                  <span>
                                    <small>Ubicación</small>
                                    <strong>
                                      {group.hasCurrent && deviceLocation
                                        ? `${deviceLocation.label}${deviceLocation.accuracyMeters ? ` (±${deviceLocation.accuracyMeters} m)` : ''}`
                                        : group.hasCurrent && locationStatus === 'denied'
                                          ? 'No autorizada'
                                          : 'Sin registro'}
                                    </strong>
                                  </span>
                                </span>
                                <span className="session-meta-tile">
                                  <SfIcon name="clock" size={13} />
                                  <span>
                                    <small>Actividad</small>
                                    <strong>{formatRelativeTime(group.latestActiveAt)}</strong>
                                  </span>
                                </span>
                              </div>
                            </div>
                            <div className="inline-actions">
                              {group.sessions.length > 1 && (
                                <button
                                  type="button"
                                  className="button button-secondary session-revoke-btn"
                                  onClick={() => setExpandedDevices((prev) => ({ ...prev, [group.key]: !prev[group.key] }))}
                                >
                                  {expanded ? 'Ocultar' : `Ver (${group.sessions.length})`}
                                </button>
                              )}
                              <button
                                type="button"
                                className="button button-secondary button-danger session-revoke-btn"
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

                          {expanded && group.sessions.length > 1 && (() => {
                            const totalSubPages = Math.max(1, Math.ceil(group.sessions.length / SUB_SESSIONS_PER_PAGE))
                            const currentSubPage = Math.min(deviceSubPages[group.key] ?? 1, totalSubPages)
                            const subStart = (currentSubPage - 1) * SUB_SESSIONS_PER_PAGE
                            const pagedSubSessions = group.sessions.slice(subStart, subStart + SUB_SESSIONS_PER_PAGE)
                            return (
                              <>
                                <ul className="session-sublist">
                                  {pagedSubSessions.map((item) => (
                                    <li key={item.id} className="session-subitem">
                                      <div className="session-device-meta">
                                        <strong>{item.current ? 'Sesión actual' : 'Sesión anterior'}</strong>
                                        <span>Inicio {new Date(item.startedAt).toLocaleString()}</span>
                                        <span>{formatRelativeTime(item.lastActiveAt)}</span>
                                      </div>
                                      <button
                                        type="button"
                                        className="button button-quiet button-danger session-revoke-btn"
                                        disabled={revokingId === item.id}
                                        onClick={() => void handleRevokeSession(item)}
                                      >
                                        {revokingId === item.id ? 'Cerrando…' : 'Cerrar'}
                                      </button>
                                    </li>
                                  ))}
                                </ul>
                                {totalSubPages > 1 && (
                                  <div className="pagination">
                                    <span>
                                      Mostrando {subStart + 1}–{Math.min(subStart + SUB_SESSIONS_PER_PAGE, group.sessions.length)} de {group.sessions.length} sesiones, página {currentSubPage} de {totalSubPages}
                                    </span>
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
                              </>
                            )
                          })()}
                        </li>
                      )
                    })}
                  </ul>

                  {totalDevicePages > 1 && (
                    <div className="pagination">
                      <span>
                        Mostrando {start + 1}–{Math.min(start + SESSIONS_PER_PAGE, groupedDevices.length)} de {groupedDevices.length} dispositivos, página {safePage} de {totalDevicePages}
                      </span>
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
                  )}
                </section>

                <section className="detail-card profile-glass-card" aria-label="Recordar usuario en este navegador">
                  <div className="profile-pref-row">
                    <div>
                      <strong>Recordar usuario al iniciar sesión</strong>
                      <p className="settings-helper">
                        {rememberedUsername
                          ? `Actualmente se recuerda «${rememberedUsername}» en este navegador.`
                          : 'No hay ningún usuario guardado en este navegador.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="button button-secondary"
                      disabled={!rememberedUsername}
                      onClick={handleClearRemembered}
                    >
                      Olvidar usuario
                    </button>
                  </div>
                </section>
              </>
            )
          })()}
        </div>
      )}
    </div>
  )
}
