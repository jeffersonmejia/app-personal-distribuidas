import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import {
  listActiveSessions,
  listApplications,
  loadCsrfToken,
  revokeActiveSession,
  updateApplicationAccentColor,
} from '../../shared/api/client'
import type { ActiveSession, SupervisedApplicationSummary } from '../../shared/api/contracts'
import {
  APP_ACCENT_COLORS,
  applyAccentColor,
  applyAccentColorWithCircle,
  DEFAULT_ACCENT_COLOR,
  toggleColorSchemeWithCircle,
  type ColorScheme,
} from '../../shared/theme/initializeTheme'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'
import { ProfileSectionSkeleton } from '../../shared/ui/Skeleton'
import { useAuth } from '../auth/AuthContext'
import { getDisplayFirstName, useUserProfile } from '../auth/useUserProfile'

type ProfileSection = 'personal' | 'contact' | 'security' | 'account' | 'preferences'
type HealthTone = 'blue' | 'indigo' | 'green' | 'orange' | 'purple' | 'teal' | 'red'

const SECTION_SKELETON_MS = 220
const REMEMBERED_USERNAME_KEY = 'srap.rememberedUsername'
const SESSIONS_PER_PAGE = 4

const PROFILE_SKELETON_CONFIG: Record<ProfileSection, { cards: number; withForm: boolean }> = {
  personal: { cards: 3, withForm: true },
  contact: { cards: 2, withForm: true },
  security: { cards: 3, withForm: true },
  account: { cards: 3, withForm: false },
  preferences: { cards: 2, withForm: true },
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
  const [section, setSection] = useState<ProfileSection>('personal')
  const [sectionLoading, setSectionLoading] = useState(true)
  const [firstNames, setFirstNames] = useState(profile.firstNames)
  const [lastNames, setLastNames] = useState(profile.lastNames)
  const [email, setEmail] = useState(profile.email)
  const [phone, setPhone] = useState(profile.phone)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [contactFeedback, setContactFeedback] = useState<string | null>(null)
  const [scheme, setScheme] = useState<ColorScheme>(() =>
    document.documentElement.dataset.colorScheme === 'dark' ? 'dark' : 'light',
  )
  const [rememberedUsername, setRememberedUsername] = useState<string>(() => {
    try {
      return window.localStorage.getItem(REMEMBERED_USERNAME_KEY) ?? ''
    } catch {
      return ''
    }
  })
  const [apps, setApps] = useState<SupervisedApplicationSummary[]>([])
  const [savingColorId, setSavingColorId] = useState<string | null>(null)
  const [sessions, setSessions] = useState<ActiveSession[]>([])
  const [sessionsPage, setSessionsPage] = useState(1)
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
    setPhone(profile.phone)
  }, [profile.firstNames, profile.lastNames, profile.email, profile.phone])

  useEffect(() => {
    if (!session) return
    let active = true
    void listApplications(session.accessToken)
      .then((res) => { if (active) setApps(res.items) })
      .catch(() => { /* ignore */ })
    void loadSessions()
    return () => { active = false }
  }, [session, loadSessions])

  useEffect(() => {
    const onThemeChanged = (event: Event) => {
      const next = (event as CustomEvent<ColorScheme>).detail
      if (next === 'light' || next === 'dark') setScheme(next)
    }
    const onAccentUpdated = (event: Event) => {
      const updated = (event as CustomEvent<SupervisedApplicationSummary>).detail
      if (!updated?.id) return
      setApps((prev) => prev.map((item) => (item.id === updated.id ? { ...item, accentColor: updated.accentColor } : item)))
    }
    window.addEventListener('srap:theme-changed', onThemeChanged)
    window.addEventListener('srap:app-accent-updated', onAccentUpdated)
    return () => {
      window.removeEventListener('srap:theme-changed', onThemeChanged)
      window.removeEventListener('srap:app-accent-updated', onAccentUpdated)
    }
  }, [])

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

  const handleSavePersonal = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    saveProfile({
      firstNames: firstNames.trim() || 'Jefferson',
      lastNames: lastNames.trim(),
    })
    setFeedback('Datos personales actualizados.')
  }

  const handleSaveContact = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    saveProfile({
      email: email.trim(),
      phone: phone.trim(),
    })
    setContactFeedback('Datos de contacto guardados.')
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

  const handleThemeChange = (next: ColorScheme, origin?: HTMLElement | null) => {
    if (next === scheme) return
    setScheme(next)
    toggleColorSchemeWithCircle(next, origin)
  }

  const handleAppColorChange = async (app: SupervisedApplicationSummary, hex: string, origin?: HTMLElement | null) => {
    if (!session || session.role !== 'ADMIN' || savingColorId) return
    const previousColor = app.accentColor
    const selectedAppId = window.localStorage.getItem('srap.selectedAppId')
    if (!selectedAppId || selectedAppId === app.id) {
      applyAccentColorWithCircle(hex, origin)
    }
    setApps((prev) => prev.map((item) => (item.id === app.id ? { ...item, accentColor: hex } : item)))
    setSavingColorId(app.id)
    try {
      const csrf = await loadCsrfToken()
      const updated = await updateApplicationAccentColor(session.accessToken, csrf, app.id, hex)
      setApps((prev) => prev.map((item) => (item.id === updated.id ? updated : item)))
      window.dispatchEvent(new CustomEvent('srap:app-accent-updated', { detail: updated }))
    } catch {
      if (!selectedAppId || selectedAppId === app.id) {
        applyAccentColor(previousColor)
      }
      setApps((prev) => prev.map((item) => (item.id === app.id ? { ...item, accentColor: previousColor } : item)))
    } finally {
      setSavingColorId(null)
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
  const roleLabel = session?.role === 'ADMIN' ? 'Admin' : 'Operador'
  const permissionsLabel = session?.role === 'ADMIN' ? 'Lectura y escritura' : 'Solo lectura'
  const skeletonConfig = PROFILE_SKELETON_CONFIG[section]
  const currentTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local'
  const currentScreen = `${window.screen.width}×${window.screen.height}`
  const localDevice = parseDeviceFromUserAgent(navigator.userAgent)

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <h2>Perfil</h2>
          <p>Identidad, contacto, seguridad y preferencias de tu cuenta.</p>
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
            aria-selected={section === 'contact'}
            className={`ios-segment${section === 'contact' ? ' is-active' : ''}`}
            onClick={() => selectSection('contact')}
          >
            Contacto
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
          <button
            type="button"
            role="tab"
            aria-selected={section === 'account'}
            className={`ios-segment${section === 'account' ? ' is-active' : ''}`}
            onClick={() => selectSection('account')}
          >
            Cuenta y rol
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={section === 'preferences'}
            className={`ios-segment${section === 'preferences' ? ' is-active' : ''}`}
            onClick={() => selectSection('preferences')}
          >
            Preferencias
          </button>
        </div>
      </div>

      {sectionLoading ? (
        <ProfileSectionSkeleton cards={skeletonConfig.cards} withForm={skeletonConfig.withForm} />
      ) : (
        <div key={section} className="section-fade-in">
          {section === 'personal' && (
            <>
              <section className="health-section" aria-label="Resumen de identidad">
                <div className="metric-grid">
                  <ProfileStatCard label="Nombre en barra lateral" value={displayFirstName} icon="personCircle" tone="blue" />
                  <ProfileStatCard label="Nombre completo" value={fullName} icon="person" tone="indigo" />
                  <ProfileStatCard label="Rol asignado" value={roleLabel} icon="shieldCheck" tone="green" />
                </div>
              </section>

              <section className="detail-card profile-glass-card" aria-label="Editar nombres">
                <form className="evaluator-form" onSubmit={handleSavePersonal}>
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
                      <small className="field-hint">
                        En la barra lateral se muestra solo: <strong>{displayFirstName}</strong>
                      </small>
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

                  {feedback && (
                    <p className="feedback-success" role="status">{feedback}</p>
                  )}

                  <div className="inline-actions">
                    <button type="submit" className="button button-primary profile-save-btn">
                      Guardar cambios
                    </button>
                  </div>
                </form>
              </section>
            </>
          )}

          {section === 'contact' && (
            <>
              <section className="health-section" aria-label="Resumen de contacto">
                <div className="metric-grid">
                  <ProfileStatCard label="Correo electrónico" value={email || 'Sin registrar'} icon="bell" tone="blue" />
                  <ProfileStatCard label="Teléfono" value={phone || 'Sin registrar'} icon="waveform" tone="teal" />
                </div>
              </section>

              <section className="detail-card profile-glass-card" aria-label="Editar datos de contacto">
                <form className="evaluator-form" onSubmit={handleSaveContact}>
                  <div className="form-grid">
                    <div className="form-field">
                      <label htmlFor="profile-email">Correo electrónico</label>
                      <span className="profile-input-wrap">
                        <SfIcon name="bell" size={16} className="login-input-icon" />
                        <input
                          id="profile-email"
                          className="glass-input"
                          type="email"
                          placeholder="nombre@empresa.com"
                          value={email}
                          onChange={(event) => {
                            setEmail(event.target.value)
                            setContactFeedback(null)
                          }}
                        />
                      </span>
                    </div>

                    <div className="form-field">
                      <label htmlFor="profile-phone">Teléfono</label>
                      <span className="profile-input-wrap">
                        <SfIcon name="waveform" size={16} className="login-input-icon" />
                        <input
                          id="profile-phone"
                          className="glass-input"
                          type="tel"
                          placeholder="+593 99 000 0000"
                          value={phone}
                          onChange={(event) => {
                            setPhone(event.target.value)
                            setContactFeedback(null)
                          }}
                        />
                      </span>
                    </div>
                  </div>

                  {contactFeedback && (
                    <p className="feedback-success" role="status">{contactFeedback}</p>
                  )}

                  <div className="inline-actions">
                    <button type="submit" className="button button-primary profile-save-btn">
                      Guardar contacto
                    </button>
                  </div>
                </form>
              </section>
            </>
          )}

          {section === 'security' && (
            <>
              <section className="health-section" aria-label="Resumen de sesiones">
                <div className="metric-grid">
                  <ProfileStatCard label="Sesiones activas" value={String(sessions.length)} icon="shieldCheck" tone="green" />
                  <ProfileStatCard label="Este dispositivo" value={`${localDevice.os} (${localDevice.deviceType})`} icon="server" tone="blue" />
                  <ProfileStatCard label="Zona horaria" value={currentTimeZone} icon="clock" tone="indigo" />
                </div>
              </section>

              <section className="detail-card profile-glass-card" aria-label="Dónde iniciaste sesión">
                <div className="security-sessions-head">
                  <div>
                    <h3>Dónde iniciaste sesión</h3>
                    <p className="settings-helper">
                      Dispositivos y navegadores con sesión activa. Puedes cerrar el acceso de cualquiera al instante.
                    </p>
                  </div>
                </div>

                {sessionsError && (
                  <p className="field-error" role="alert">{sessionsError}</p>
                )}

                {(() => {
                  const totalSessionPages = Math.max(1, Math.ceil(sessions.length / SESSIONS_PER_PAGE))
                  const safePage = Math.min(sessionsPage, totalSessionPages)
                  const start = (safePage - 1) * SESSIONS_PER_PAGE
                  const pagedSessions = sessions.slice(start, start + SESSIONS_PER_PAGE)
                  return (
                    <>
                      <ul className="session-device-list">
                        {pagedSessions.map((item) => {
                          const parsed = parseDeviceFromUserAgent(item.userAgent)
                          return (
                            <li key={item.id} className={`session-device-row${item.current ? ' is-current' : ''}`}>
                              <div className="session-device-icon" aria-hidden="true">
                                <SfIcon name={item.current ? 'shieldCheck' : 'server'} size={18} />
                              </div>
                              <div className="session-device-info">
                                <div className="session-device-title">
                                  <strong>{parsed.browser} en {parsed.os}</strong>
                                  {item.current && (
                                    <span className="status-traffic-pill service-node-pill tone-green">
                                      <i className="traffic-dot" aria-hidden="true" />
                                      <span>Este dispositivo</span>
                                    </span>
                                  )}
                                </div>
                                <div className="session-device-meta">
                                  <span>{parsed.deviceType}</span>
                                  <span>IP {item.clientIp || '127.0.0.1'}</span>
                                  <span>{formatRelativeTime(item.lastActiveAt)}</span>
                                  <span>Inicio {new Date(item.startedAt).toLocaleString()}</span>
                                  {item.current && <span>Pantalla {currentScreen}</span>}
                                  {item.current && <span>{navigator.language}</span>}
                                </div>
                              </div>
                              <button
                                type="button"
                                className="button button-secondary button-danger session-revoke-btn"
                                disabled={revokingId === item.id}
                                onClick={() => void handleRevokeSession(item)}
                              >
                                {revokingId === item.id ? 'Cerrando…' : 'Cerrar sesión'}
                              </button>
                            </li>
                          )
                        })}
                      </ul>

                      {totalSessionPages > 1 && (
                        <div className="pagination">
                          <span>
                            Mostrando {start + 1}–{Math.min(start + SESSIONS_PER_PAGE, sessions.length)} de {sessions.length} sesiones, página {safePage} de {totalSessionPages}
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
                              disabled={safePage >= totalSessionPages}
                              onClick={() => setSessionsPage((p) => Math.min(totalSessionPages, p + 1))}
                            >
                              Siguiente
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  )
                })()}
              </section>
            </>
          )}

          {section === 'account' && (
            <section className="health-section" aria-label="Información de cuenta">
              <div className="metric-grid">
                <ProfileStatCard label="Usuario de acceso" value={session?.username ?? '—'} icon="person" tone="blue" />
                <ProfileStatCard label="Rol asignado" value={roleLabel} icon="shieldCheck" tone="green" />
                <ProfileStatCard label="Permisos" value={permissionsLabel} icon="lock" tone="purple" />
              </div>
            </section>
          )}

          {section === 'preferences' && (
            <>
              <section className="health-section" aria-label="Preferencias activas">
                <div className="metric-grid">
                  <ProfileStatCard
                    label="Apariencia"
                    value={scheme === 'dark' ? 'Modo oscuro' : 'Modo claro'}
                    icon={scheme === 'dark' ? 'moon' : 'sun'}
                    tone="orange"
                  />
                  <ProfileStatCard
                    label="Usuario recordado"
                    value={rememberedUsername || 'Ninguno'}
                    icon="lock"
                    tone="teal"
                  />
                </div>
              </section>

              <section className="detail-card profile-glass-card" aria-label="Ajustes de apariencia y acceso">
                <div className="profile-pref-row">
                  <div>
                    <strong>Tema de la interfaz</strong>
                    <p className="settings-helper">Elige entre modo claro y modo oscuro Liquid Glass.</p>
                  </div>
                  <div className="ios-segmented-control" role="group" aria-label="Seleccionar tema">
                    <button
                      type="button"
                      className={`ios-segment${scheme === 'light' ? ' is-active' : ''}`}
                      onClick={(event) => handleThemeChange('light', event.currentTarget)}
                    >
                      Claro
                    </button>
                    <button
                      type="button"
                      className={`ios-segment${scheme === 'dark' ? ' is-active' : ''}`}
                      onClick={(event) => handleThemeChange('dark', event.currentTarget)}
                    >
                      Oscuro
                    </button>
                  </div>
                </div>

                {session?.role === 'ADMIN' && apps.length > 0 && (
                  <>
                    <div className="ios-app-menu-divider" />
                    <div className="profile-apps-colors">
                      <div>
                        <strong>Colores de tus aplicaciones</strong>
                        <p className="settings-helper">Cada aplicación conserva su propio color en la base de datos.</p>
                      </div>
                      <div className="profile-app-color-list">
                        {apps.map((app) => (
                          <div key={app.id} className="profile-app-color-row">
                            <div className="profile-app-color-info">
                              <span
                                className="app-color-dot"
                                style={{ background: app.accentColor || DEFAULT_ACCENT_COLOR }}
                                aria-hidden="true"
                              />
                              <strong>{app.name}</strong>
                              <small>{app.environment}</small>
                            </div>
                            <div className="app-color-swatches" role="group" aria-label={`Color de ${app.name}`}>
                              {APP_ACCENT_COLORS.map((swatch) => {
                                const active = (app.accentColor || DEFAULT_ACCENT_COLOR).toUpperCase() === swatch.hex
                                return (
                                  <button
                                    key={swatch.hex}
                                    type="button"
                                    className={`app-color-swatch${active ? ' is-active' : ''}`}
                                    style={{ '--swatch-color': swatch.hex } as CSSProperties}
                                    title={swatch.label}
                                    aria-label={`${app.name}: ${swatch.label}`}
                                    aria-pressed={active}
                                    disabled={savingColorId === app.id}
                                    onClick={(event) => void handleAppColorChange(app, swatch.hex, event.currentTarget)}
                                  />
                                )
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                )}

                <div className="ios-app-menu-divider" />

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
          )}
        </div>
      )}
    </div>
  )
}
