import { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { listAuditLogs } from '../../shared/api/client'
import type { AuditLogItem } from '../../shared/api/contracts'
import { FilterPopover } from '../../shared/ui/FilterPopover'
import { IosSelect } from '../../shared/ui/IosSelect'
import { describeError, GlassErrorCard } from '../../shared/ui/ErrorState'
import { PaginationBar, usePagination } from '../../shared/ui/PaginationBar'
import { EmptyState } from '../../shared/ui/ResourceMessage'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'
import { SkeletonBlock } from '../../shared/ui/Skeleton'
import { formatRoleLabel, isAdminOrDev, useAuth } from '../auth/AuthContext'
import './logs.css'

function getUserInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
}

function getRoleTierClass(role: string): 'role-dev' | 'role-admin' | 'role-operator' {
  const upper = role.trim().toUpperCase()
  if (upper === 'DESARROLLADOR' || upper === 'DEVELOPER') return 'role-dev'
  if (upper === 'ADMIN' || upper === 'ADMINISTRADOR') return 'role-admin'
  return 'role-operator'
}

function getActionBadgeMeta(action: string): {
  icon: SfIconName
  tone: 'is-create' | 'is-delete' | 'is-security' | 'is-update'
} {
  const upper = action.trim().toUpperCase()
  if (upper.includes('DELETE') || upper.includes('REMOVE') || upper.includes('REVOKE')) {
    return { icon: 'trash', tone: 'is-delete' }
  }
  if (
    upper.startsWith('AUTH_')
    || upper.includes('_ROLE_')
    || upper.includes('_ACTIVE_')
    || upper.includes('_SECRET_')
  ) {
    const icon: SfIconName =
      upper.includes('LOGIN') || upper.includes('LOGOUT') || upper.includes('SECRET')
        ? 'lock'
        : 'shieldCheck'
    return { icon, tone: 'is-security' }
  }
  if (upper.includes('CREATE') || upper.includes('ADD') || upper.includes('SUBMIT')) {
    return { icon: 'plus', tone: 'is-create' }
  }
  const icon: SfIconName =
    upper.startsWith('RECOVERY_') || upper.startsWith('SERVICE_') ? 'bolt' : 'sliders'
  return { icon, tone: 'is-update' }
}

type AuditDateRange = '24h' | '7d' | '30d' | 'all'
type AuditModuleFilter = 'ALL' | 'AUTH' | 'APPLICATIONS' | 'RULES' | 'USERS' | 'FEEDBACK' | 'SERVICES'

interface AuditActionMeta {
  label: string
  module: Exclude<AuditModuleFilter, 'ALL'>
}

interface ParsedAuditDetails {
  method: string | null
  path: string | null
  status: number | null
  userAgent: string | null
  summary: string | null
  rawText: string | null
}

const SPANISH_SHORT_MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'] as const

const MODULE_LABELS: Record<Exclude<AuditModuleFilter, 'ALL'>, string> = {
  AUTH: 'Autenticación',
  APPLICATIONS: 'Aplicaciones',
  RULES: 'Reglas',
  USERS: 'Usuarios',
  FEEDBACK: 'Feedback',
  SERVICES: 'Servicios',
}

const ACTION_DICTIONARY: Record<string, AuditActionMeta> = {
  AUTH_LOGIN: { label: 'Inicio de sesión', module: 'AUTH' },
  AUTH_LOGOUT: { label: 'Cierre de sesión', module: 'AUTH' },
  AUTH_PROFILE_UPDATED: { label: 'Perfil actualizado', module: 'AUTH' },
  AUTH_AVATAR_UPDATED: { label: 'Foto de perfil actualizada', module: 'AUTH' },
  AUTH_AVATAR_DELETED: { label: 'Foto de perfil eliminada', module: 'AUTH' },
  AUTH_SESSION_REVOKED: { label: 'Sesión revocada', module: 'AUTH' },
  USER_CREATED: { label: 'Usuario creado', module: 'USERS' },
  USER_ROLE_UPDATED: { label: 'Rol actualizado', module: 'USERS' },
  USER_STATUS_UPDATED: { label: 'Estado de usuario actualizado', module: 'USERS' },
  USER_DEACTIVATED: { label: 'Usuario desactivado', module: 'USERS' },
  APPLICATION_CREATED: { label: 'Aplicación creada', module: 'APPLICATIONS' },
  APPLICATION_UPDATED: { label: 'Aplicación actualizada', module: 'APPLICATIONS' },
  APPLICATION_DELETED: { label: 'Aplicación eliminada', module: 'APPLICATIONS' },
  APPLICATION_ACCENT_UPDATED: { label: 'Color de acento actualizado', module: 'APPLICATIONS' },
  APPLICATION_INTERVAL_UPDATED: { label: 'Intervalo de refresco actualizado', module: 'APPLICATIONS' },
  APPLICATION_SECRET_UPDATED: { label: 'Secreto de aplicación actualizado', module: 'APPLICATIONS' },
  APPLICATION_SECRET_DELETED: { label: 'Secreto de aplicación eliminado', module: 'APPLICATIONS' },
  RULE_CREATED: { label: 'Regla creada', module: 'RULES' },
  RULE_UPDATED: { label: 'Regla actualizada', module: 'RULES' },
  RULE_DELETED: { label: 'Regla eliminada', module: 'RULES' },
  RULE_FIRE_TEST_EXECUTED: { label: 'Prueba de carga ejecutada', module: 'RULES' },
  FEEDBACK_CREATED: { label: 'Feedback enviado', module: 'FEEDBACK' },
  FEEDBACK_STATUS_UPDATED: { label: 'Estado de feedback actualizado', module: 'FEEDBACK' },
  FEEDBACK_DELETED: { label: 'Feedback eliminado', module: 'FEEDBACK' },
  SERVICE_ACTION_EXECUTED: { label: 'Acción en servicio', module: 'SERVICES' },
  SERVICE_PROBED: { label: 'Verificación de servicio', module: 'SERVICES' },
  RECOVERY_ACTION_EXECUTED: { label: 'Recuperación ejecutada', module: 'SERVICES' },
}

const HTTP_STATUS_LABELS: Record<number, string> = {
  200: 'OK',
  201: 'Creado',
  202: 'Aceptado',
  204: 'Sin contenido',
}

function inferModuleFromAction(action: string): Exclude<AuditModuleFilter, 'ALL'> {
  const upper = action.trim().toUpperCase()
  const known = ACTION_DICTIONARY[upper]
  if (known) return known.module
  if (upper.startsWith('AUTH_')) return 'AUTH'
  if (upper.startsWith('APPLICATION_')) return 'APPLICATIONS'
  if (upper.startsWith('RULE_')) return 'RULES'
  if (upper.startsWith('USER_')) return 'USERS'
  if (upper.startsWith('FEEDBACK_')) return 'FEEDBACK'
  return 'SERVICES'
}

function formatActionLabel(action: string): string {
  const upper = action.trim().toUpperCase()
  const known = ACTION_DICTIONARY[upper]
  if (known) return known.label
  const readable = upper
    .replace(/^(AUTH|USER|APPLICATION|RULE|FEEDBACK|SERVICE|RECOVERY)_/, '')
    .toLowerCase()
    .replace(/_/g, ' ')
    .trim()
  if (!readable) return 'Evento de auditoría'
  return readable.charAt(0).toUpperCase() + readable.slice(1)
}

function formatModuleLabel(action: string): string {
  return MODULE_LABELS[inferModuleFromAction(action)]
}

function parseAuditDetails(raw: string | null): ParsedAuditDetails {
  if (!raw || !raw.trim()) {
    return { method: null, path: null, status: null, userAgent: null, summary: null, rawText: null }
  }
  const trimmed = raw.trim()
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>
      return {
        method: typeof parsed.method === 'string' ? parsed.method : null,
        path: typeof parsed.path === 'string' ? parsed.path : null,
        status: typeof parsed.status === 'number' ? parsed.status : null,
        userAgent: typeof parsed.userAgent === 'string' ? parsed.userAgent : null,
        summary: typeof parsed.summary === 'string' ? parsed.summary : null,
        rawText: null,
      }
    } catch {
      // Fall back to plain text below.
    }
  }
  const httpLine = /^(GET|POST|PUT|PATCH|DELETE)\s+(\/\S+)$/.exec(trimmed)
  if (httpLine) {
    return {
      method: httpLine[1],
      path: httpLine[2],
      status: null,
      userAgent: null,
      summary: null,
      rawText: null,
    }
  }
  return {
    method: null,
    path: null,
    status: null,
    userAgent: null,
    summary: trimmed,
    rawText: trimmed,
  }
}

function formatResourceSummary(item: AuditLogItem, parsed: ParsedAuditDetails): {
  primary: string
  secondary: string | null
  technicalPath: string
} {
  const path = (parsed.path || item.resource || '').trim()
  const lower = path.toLowerCase()

  if (lower.startsWith('/api/v1/applications')) {
    if (lower.endsWith('/accent-color')) {
      return { primary: 'Color de acento', secondary: 'Apariencia de aplicación', technicalPath: path }
    }
    if (lower.endsWith('/refresh-interval')) {
      return { primary: 'Intervalo de monitoreo', secondary: 'Frecuencia de recolección', technicalPath: path }
    }
    const secretMatch = /\/secrets\/([^/]+)$/i.exec(path)
    if (secretMatch) {
      const keyName = decodeURIComponent(secretMatch[1])
      return { primary: 'Secretos de aplicación', secondary: `Clave ${keyName}`, technicalPath: path }
    }
    if (lower.includes('/secrets')) {
      return { primary: 'Secretos de aplicación', secondary: null, technicalPath: path }
    }
    return { primary: 'Configuración de aplicación', secondary: null, technicalPath: path }
  }

  if (lower.startsWith('/api/v1/auth/users')) {
    if (lower.endsWith('/role')) {
      return { primary: 'Permisos de usuario', secondary: 'Cambio de rol', technicalPath: path }
    }
    if (lower.endsWith('/active')) {
      return { primary: 'Cuenta de usuario', secondary: 'Estado de acceso', technicalPath: path }
    }
    return { primary: 'Cuenta de usuario', secondary: null, technicalPath: path }
  }

  if (lower.startsWith('/api/v1/auth/profile/avatar')) {
    return { primary: 'Foto de perfil', secondary: 'Cuenta personal', technicalPath: path }
  }
  if (lower.startsWith('/api/v1/auth/profile')) {
    return { primary: 'Perfil de usuario', secondary: 'Datos personales', technicalPath: path }
  }
  if (lower.startsWith('/api/v1/auth/sessions')) {
    return { primary: 'Sesión activa', secondary: 'Control de acceso', technicalPath: path }
  }
  if (lower.startsWith('/api/v1/auth/')) {
    return {
      primary: 'Sesión de usuario',
      secondary: parsed.summary || null,
      technicalPath: path,
    }
  }

  if (lower.startsWith('/api/v1/rules/fire-test')) {
    return { primary: 'Prueba de carga', secondary: 'Evaluación controlada', technicalPath: path }
  }
  if (lower.startsWith('/api/v1/rules')) {
    return { primary: 'Regla de alerta', secondary: null, technicalPath: path }
  }

  if (lower.startsWith('/api/feedback')) {
    return {
      primary: 'Reporte de feedback',
      secondary: parsed.summary || null,
      technicalPath: path,
    }
  }

  const serviceMatch = /^\/api\/v1\/services\/([^/]+)\/(actions|probe)$/i.exec(path)
  if (serviceMatch) {
    const serviceName = decodeURIComponent(serviceMatch[1])
    const kind = serviceMatch[2].toLowerCase() === 'probe' ? 'Comprobación de conectividad' : 'Control de ciclo de vida'
    return { primary: `Servicio ${serviceName}`, secondary: kind, technicalPath: path }
  }

  if (lower.startsWith('/api/v1/container-recovery') || lower.startsWith('/api/v1/recovery')) {
    return { primary: 'Recuperación de servicio', secondary: 'Flujo de resiliencia', technicalPath: path }
  }

  // Fallback: never leak raw /api/ paths or UUIDs in the main table.
  const moduleLabel = formatModuleLabel(item.action)
  return {
    primary: `Recurso de ${moduleLabel.toLowerCase()}`,
    secondary: parsed.summary || null,
    technicalPath: path || '—',
  }
}

function shortenIpAddress(ip: string): string {
  const trimmed = ip.trim()
  if (trimmed.length <= 18 || !trimmed.includes(':')) return trimmed
  const parts = trimmed.split(':').filter(Boolean)
  if (parts.length <= 3) return trimmed
  return `${parts[0]}:${parts[1]}:…:${parts[parts.length - 1]}`
}

function formatUserAgentSummary(ua: string | null): string {
  if (!ua) return 'No registrado'
  let browser = 'Navegador web'
  if (/Edg\//i.test(ua)) browser = 'Microsoft Edge'
  else if (/OPR\//i.test(ua)) browser = 'Opera'
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = 'Google Chrome'
  else if (/Firefox\//i.test(ua)) browser = 'Mozilla Firefox'
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari'
  else if (/curl\//i.test(ua)) browser = 'cURL'

  let os = ''
  if (/Windows NT/i.test(ua)) os = 'Windows'
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS'
  else if (/Android/i.test(ua)) os = 'Android'
  else if (/iPhone|iPad/i.test(ua)) os = 'iOS'
  else if (/Linux/i.test(ua)) os = 'Linux'

  return os ? `${browser} en ${os}` : browser
}

function formatSpanishTime(date: Date): string {
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

function formatSpanishRelativeDate(iso: string): { label: string; full: string } {
  const date = new Date(iso)
  const ts = date.getTime()
  if (!Number.isFinite(ts)) return { label: '—', full: iso }

  const full = new Intl.DateTimeFormat('es', {
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(date)

  const now = new Date()
  const diffSec = Math.floor((now.getTime() - ts) / 1000)

  if (diffSec >= 0 && diffSec < 60) {
    return { label: 'Hace un momento', full }
  }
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
  if (date.getFullYear() === now.getFullYear()) {
    return { label: `${day} ${month}, ${hhmm}`, full }
  }
  return { label: `${day} ${month} ${date.getFullYear()}, ${hhmm}`, full }
}

function computeAuditFromIso(range: AuditDateRange): string | undefined {
  if (range === 'all') return undefined
  const now = Date.now()
  const msMap: Record<Exclude<AuditDateRange, 'all'>, number> = {
    '24h': 24 * 60 * 60 * 1000,
    '7d': 7 * 24 * 60 * 60 * 1000,
    '30d': 30 * 24 * 60 * 60 * 1000,
  }
  return new Date(now - msMap[range]).toISOString()
}

function escapeCsvCell(value: string): string {
  const safe = value.replace(/\r?\n/g, ' ').replace(/"/g, '""')
  return `"${safe}"`
}

function exportAuditCsv(items: AuditLogItem[]) {
  const headers = [
    'Fecha',
    'Usuario',
    'Alias',
    'Rol',
    'Módulo',
    'Acción',
    'Recurso',
    'Dirección IP',
    'Ubicación',
    'Ruta técnica',
    'ID de evento',
  ]
  const rows = items.map((item) => {
    const parsed = parseAuditDetails(item.details)
    const resource = formatResourceSummary(item, parsed)
    const dateFull = formatSpanishRelativeDate(item.createdAt).full
    return [
      dateFull,
      item.actorName?.trim() || item.actorUsername,
      `@${item.actorUsername}`,
      formatRoleLabel(item.actorRole),
      formatModuleLabel(item.action),
      formatActionLabel(item.action),
      resource.primary,
      item.clientIp || '',
      item.locationLabel || '',
      resource.technicalPath,
      item.id,
    ]
      .map(escapeCsvCell)
      .join(',')
  })

  const csvContent = `\uFEFF${[headers.map(escapeCsvCell).join(','), ...rows].join('\r\n')}`
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  const stamp = new Date().toISOString().slice(0, 10)
  link.href = url
  link.download = `healops-auditoria-${stamp}.csv`
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

type AuditViewMode = 'table' | 'timeline'

interface AuditTimelineBurst {
  groupId: string
  lead: AuditLogItem
  items: AuditLogItem[]
}

interface AuditTimelineDay {
  dayKey: string
  label: string
  totalEvents: number
  bursts: AuditTimelineBurst[]
}

function getLocalDayKey(isoDate: string): string {
  const date = new Date(isoDate)
  if (Number.isNaN(date.getTime())) return 'unknown'
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function formatTimelineDayLabel(isoDate: string): string {
  const date = new Date(isoDate)
  if (Number.isNaN(date.getTime())) return 'Sin fecha'
  const now = new Date()
  const todayKey = getLocalDayKey(now.toISOString())
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  const yesterdayKey = getLocalDayKey(yesterday.toISOString())
  const targetKey = getLocalDayKey(isoDate)
  if (targetKey === todayKey) return 'Hoy'
  if (targetKey === yesterdayKey) return 'Ayer'
  return new Intl.DateTimeFormat('es-EC', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date)
}

function formatExactClockTime(isoDate: string): string {
  const date = new Date(isoDate)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat('es-EC', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date)
}

function buildAuditTimelineDays(items: AuditLogItem[]): AuditTimelineDay[] {
  const days: AuditTimelineDay[] = []

  for (const item of items) {
    const dayKey = getLocalDayKey(item.createdAt)
    let day = days[days.length - 1]
    if (!day || day.dayKey !== dayKey) {
      day = {
        dayKey,
        label: formatTimelineDayLabel(item.createdAt),
        totalEvents: 0,
        bursts: [],
      }
      days.push(day)
    }

    day.totalEvents += 1
    const actorKey = `${item.actorId ?? ''}|${item.actorUsername.toLowerCase()}`
    const prevBurst = day.bursts[day.bursts.length - 1]
    const prevActorKey = prevBurst
      ? `${prevBurst.lead.actorId ?? ''}|${prevBurst.lead.actorUsername.toLowerCase()}`
      : null

    if (prevBurst && prevActorKey === actorKey && prevBurst.lead.action === item.action) {
      prevBurst.items.push(item)
    } else {
      day.bursts.push({
        groupId: item.id,
        lead: item,
        items: [item],
      })
    }
  }

  return days
}

export function AuditPage() {
  const { session } = useAuth()
  const canViewAudit = isAdminOrDev(session?.role)

  const [viewMode, setViewMode] = useState<AuditViewMode>('table')
  const [expandedTimelineGroups, setExpandedTimelineGroups] = useState<Record<string, boolean>>({})
  const [auditQuery, setAuditQuery] = useState('')
  const [debouncedAuditQuery, setDebouncedAuditQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('ALL')
  const [moduleFilter, setModuleFilter] = useState<AuditModuleFilter>('ALL')
  const [actorFilter, setActorFilter] = useState('ALL')
  const [actionFilter, setActionFilter] = useState('ALL')
  const [auditDateRange, setAuditDateRange] = useState<AuditDateRange>('7d')
  const [auditItems, setAuditItems] = useState<AuditLogItem[]>([])
  const [auditActors, setAuditActors] = useState<string[]>([])
  const [auditActions, setAuditActions] = useState<string[]>([])
  const [auditLoading, setAuditLoading] = useState(true)
  const [auditError, setAuditError] = useState<unknown>(null)
  const [selectedAuditId, setSelectedAuditId] = useState<string | null>(null)
  const [brokenAvatars, setBrokenAvatars] = useState<Record<string, boolean>>({})

  const activeSecondaryFilters =
    (roleFilter !== 'ALL' ? 1 : 0)
    + (moduleFilter !== 'ALL' ? 1 : 0)
    + (actorFilter !== 'ALL' ? 1 : 0)
    + (actionFilter !== 'ALL' ? 1 : 0)

  const resetSecondaryFilters = () => {
    setRoleFilter('ALL')
    setModuleFilter('ALL')
    setActorFilter('ALL')
    setActionFilter('ALL')
    auditPagination.resetPage()
  }

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedAuditQuery(auditQuery), 220)
    return () => window.clearTimeout(timer)
  }, [auditQuery])

  const fetchAudit = useCallback(async () => {
    if (!session || !canViewAudit) return
    setAuditLoading(true)
    try {
      const startedAt = Date.now()
      const response = await listAuditLogs(session.accessToken, {
        q: debouncedAuditQuery.trim() || undefined,
        actor: actorFilter !== 'ALL' ? actorFilter : undefined,
        role: roleFilter !== 'ALL' ? roleFilter : undefined,
        module: moduleFilter !== 'ALL' ? moduleFilter : undefined,
        action: actionFilter !== 'ALL' ? actionFilter : undefined,
        from: computeAuditFromIso(auditDateRange),
        limit: 200,
      })
      const remaining = Math.max(0, 150 - (Date.now() - startedAt))
      if (remaining > 0) await new Promise((resolve) => window.setTimeout(resolve, remaining))
      setAuditItems(response.items)
      setAuditActors(response.actors)
      setAuditActions(response.actions)
      setAuditError(null)
    } catch (error) {
      setAuditError(error)
    } finally {
      setAuditLoading(false)
    }
  }, [
    session,
    canViewAudit,
    debouncedAuditQuery,
    actorFilter,
    roleFilter,
    moduleFilter,
    actionFilter,
    auditDateRange,
  ])

  useEffect(() => {
    void fetchAudit()
  }, [fetchAudit])

  const selectedItem = useMemo(
    () => auditItems.find((item) => item.id === selectedAuditId) ?? null,
    [auditItems, selectedAuditId],
  )

  useEffect(() => {
    if (!selectedItem) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelectedAuditId(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectedItem])

  const actorDisplayMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const item of auditItems) {
      const name = item.actorName?.trim()
      if (name && name !== item.actorUsername && !map.has(item.actorUsername)) {
        map.set(item.actorUsername, name)
      }
    }
    return map
  }, [auditItems])

  const actorOptions = useMemo(
    () => [
      { value: 'ALL', label: 'Todos los usuarios' },
      ...auditActors.map((actor) => {
        const displayName = actorDisplayMap.get(actor)
        const selfSuffix = session?.username === actor ? ' (Tú)' : ''
        return {
          value: actor,
          label: displayName ? `${displayName}${selfSuffix}` : `@${actor}${selfSuffix}`,
        }
      }),
    ],
    [auditActors, actorDisplayMap, session?.username],
  )

  const actionOptions = useMemo(
    () => [
      { value: 'ALL', label: 'Todas las acciones' },
      ...auditActions.map((action) => ({
        value: action,
        label: formatActionLabel(action),
      })),
    ],
    [auditActions],
  )

  const isCurrentUser = useCallback(
    (item: AuditLogItem): boolean => {
      if (!session) return false
      if (item.actorId && item.actorId === session.userId) return true
      return item.actorUsername.toLowerCase() === session.username.toLowerCase()
    },
    [session],
  )

  const resolveActorDisplayName = useCallback((item: AuditLogItem): string => {
    const trimmed = item.actorName?.trim()
    if (trimmed) return trimmed
    return item.actorUsername
  }, [])

  const auditPagination = usePagination(auditItems.length)
  const pagedAuditItems = auditPagination.slice(auditItems)

  const timelineDays = useMemo(
    () => buildAuditTimelineDays(pagedAuditItems),
    [pagedAuditItems],
  )

  const toggleTimelineGroup = (groupId: string) => {
    setExpandedTimelineGroups((prev) => ({
      ...prev,
      [groupId]: !prev[groupId],
    }))
  }

  const hasAuditFilters =
    Boolean(auditQuery.trim())
    || roleFilter !== 'ALL'
    || moduleFilter !== 'ALL'
    || actorFilter !== 'ALL'
    || actionFilter !== 'ALL'
    || auditDateRange !== 'all'

  const selectedParsedDetails = useMemo(
    () => (selectedItem ? parseAuditDetails(selectedItem.details) : null),
    [selectedItem],
  )

  const selectedResource = useMemo(
    () => (selectedItem && selectedParsedDetails ? formatResourceSummary(selectedItem, selectedParsedDetails) : null),
    [selectedItem, selectedParsedDetails],
  )

  return (
    <div className="page-stack page-top-rhythm logs-page">
      <h2 className="sr-only">Auditoría</h2>

      <section className="page-stack section-fade-in" aria-label="Registro de auditoría">
        <div className="crud-toolbar settings-glass-toolbar logs-audit-toolbar">
          <span className="crud-search-wrap logs-search-wrap">
            <SfIcon name="search" size={14} className="navbar-app-icon" />
            <input
              className="glass-input"
              type="search"
              aria-label="Buscar en auditoría"
              placeholder="Buscar por usuario, recurso o detalle"
              value={auditQuery}
              onChange={(event) => {
                setAuditQuery(event.target.value)
                auditPagination.resetPage()
              }}
            />
          </span>

          <FilterPopover
            activeCount={activeSecondaryFilters}
            onReset={resetSecondaryFilters}
            ariaLabel="Filtros de auditoría"
          >
            <div className="filter-popover-field">
              <label>Rol</label>
              <IosSelect
                ariaLabel="Filtrar por rol"
                fullWidth
                value={roleFilter}
                options={[
                  { value: 'ALL', label: 'Todos los roles' },
                  { value: 'DESARROLLADOR', label: 'Desarrollador' },
                  { value: 'ADMIN', label: 'Administrador' },
                  { value: 'OPERADOR', label: 'Operador' },
                ]}
                onChange={(next) => {
                  setRoleFilter(next)
                  auditPagination.resetPage()
                }}
              />
            </div>

            <div className="filter-popover-field">
              <label>Módulo</label>
              <IosSelect
                ariaLabel="Filtrar por módulo"
                fullWidth
                value={moduleFilter}
                options={[
                  { value: 'ALL', label: 'Todos los módulos' },
                  { value: 'AUTH', label: 'Autenticación' },
                  { value: 'APPLICATIONS', label: 'Aplicaciones' },
                  { value: 'RULES', label: 'Reglas' },
                  { value: 'USERS', label: 'Usuarios' },
                  { value: 'FEEDBACK', label: 'Feedback' },
                  { value: 'SERVICES', label: 'Servicios' },
                ]}
                onChange={(next) => {
                  setModuleFilter(next as AuditModuleFilter)
                  auditPagination.resetPage()
                }}
              />
            </div>

            <div className="filter-popover-field">
              <label>Usuario</label>
              <IosSelect
                ariaLabel="Filtrar por usuario"
                fullWidth
                value={actorFilter}
                options={actorOptions}
                onChange={(next) => {
                  setActorFilter(next)
                  auditPagination.resetPage()
                }}
              />
            </div>

            <div className="filter-popover-field">
              <label>Acción</label>
              <IosSelect
                ariaLabel="Filtrar por acción"
                fullWidth
                value={actionFilter}
                options={actionOptions}
                onChange={(next) => {
                  setActionFilter(next)
                  auditPagination.resetPage()
                }}
              />
            </div>
          </FilterPopover>

          <IosSelect
            ariaLabel="Filtrar por rango de fechas"
            value={auditDateRange}
            options={[
              { value: '24h', label: 'Últimas 24 h' },
              { value: '7d', label: 'Últimos 7 días' },
              { value: '30d', label: 'Últimos 30 días' },
              { value: 'all', label: 'Todo' },
            ]}
            onChange={(next) => {
              setAuditDateRange(next)
              auditPagination.resetPage()
            }}
          />

          <div className="logs-audit-toolbar-right">
            <div
              className="audit-view-segmented"
              role="tablist"
              aria-label="Modo de visualización de auditoría"
            >
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'table'}
                className={`audit-view-segment-btn${viewMode === 'table' ? ' is-active' : ''}`}
                onClick={() => setViewMode('table')}
              >
                Tabla
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'timeline'}
                className={`audit-view-segment-btn${viewMode === 'timeline' ? ' is-active' : ''}`}
                onClick={() => setViewMode('timeline')}
              >
                Cronología
              </button>
            </div>

            <button
              type="button"
              className="logs-audit-export-btn"
              disabled={auditItems.length === 0}
              title="Descargar historial filtrado en formato CSV"
              onClick={() => exportAuditCsv(auditItems)}
            >
              <SfIcon name="docText" size={14} />
              <span>Exportar CSV</span>
            </button>
          </div>
        </div>

        {auditLoading ? (
          <div className="settings-clean-table-wrap" role="status" aria-busy="true">
            <span className="sr-only">Cargando eventos de auditoría</span>
            <div className="logs-skeleton-list" aria-hidden="true">
              {Array.from({ length: 5 }).map((_, index) => (
                <div key={index} className="logs-skeleton-row">
                  <SkeletonBlock width="80%" height="0.88rem" radius="999px" />
                  <SkeletonBlock width="70%" height="0.88rem" radius="999px" />
                  <SkeletonBlock width="90%" height="0.88rem" radius="999px" />
                  <SkeletonBlock width="65%" height="0.88rem" radius="999px" />
                </div>
              ))}
            </div>
          </div>
        ) : auditError ? (
          <GlassErrorCard
            {...describeError(auditError)}
            onAction={() => void fetchAudit()}
          />
        ) : auditItems.length === 0 ? (
          <EmptyState>
            {hasAuditFilters
              ? 'No se encontraron eventos de auditoría con los filtros actuales.'
              : 'Todavía no hay eventos de auditoría registrados.'}
          </EmptyState>
        ) : viewMode === 'timeline' ? (
          <div className="settings-clean-table-wrap audit-timeline-wrap" aria-label="Cronología de auditoría">
            {timelineDays.map((day) => (
              <section key={day.dayKey} className="audit-timeline-day" aria-label={`Eventos de ${day.label}`}>
                <header className="audit-timeline-day-header">
                  <h3 className="audit-timeline-day-title">{day.label}</h3>
                  <span className="audit-timeline-day-count">
                    {day.totalEvents} {day.totalEvents === 1 ? 'evento' : 'eventos'}
                  </span>
                </header>

                <ol className="audit-timeline-list">
                  {day.bursts.map((burst) => {
                    const item = burst.lead
                    const isGrouped = burst.items.length > 1
                    const isExpanded = Boolean(expandedTimelineGroups[burst.groupId])
                    const dateInfo = formatSpanishRelativeDate(item.createdAt)
                    const parsed = parseAuditDetails(item.details)
                    const resource = formatResourceSummary(item, parsed)
                    const self = isCurrentUser(item)
                    const displayName = resolveActorDisplayName(item)
                    const initials = getUserInitials(displayName)
                    const roleTier = getRoleTierClass(item.actorRole)
                    const actionMeta = getActionBadgeMeta(item.action)
                    const hasOrigin = Boolean(item.clientIp || item.locationLabel)

                    return (
                      <li key={burst.groupId} className="audit-timeline-entry">
                        <span className={`logs-audit-action-icon audit-timeline-node ${actionMeta.tone}`} aria-hidden="true">
                          <SfIcon name={actionMeta.icon} size={13} />
                        </span>

                        <div className="audit-timeline-body">
                          <div
                            className={`audit-timeline-card${isGrouped ? ' is-grouped' : ''}`}
                            role={isGrouped ? undefined : 'button'}
                            tabIndex={isGrouped ? undefined : 0}
                            onClick={() => {
                              if (isGrouped) {
                                toggleTimelineGroup(burst.groupId)
                              } else {
                                setSelectedAuditId(item.id)
                              }
                            }}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault()
                                if (isGrouped) {
                                  toggleTimelineGroup(burst.groupId)
                                } else {
                                  setSelectedAuditId(item.id)
                                }
                              }
                            }}
                          >
                            <div className="audit-timeline-head">
                              <div className="audit-timeline-title-group">
                                <span className="logs-audit-action-label">{formatActionLabel(item.action)}</span>
                                {isGrouped && (
                                  <span className="audit-timeline-burst-pill" aria-label={`${burst.items.length} registros consecutivos`}>
                                    ×{burst.items.length}
                                  </span>
                                )}
                                <span className="logs-audit-module-pill">{formatModuleLabel(item.action)}</span>
                              </div>
                              <span className="audit-timeline-time" title={dateInfo.full}>
                                {dateInfo.label}
                              </span>
                            </div>

                            <div className="audit-timeline-meta">
                              <div className="audit-timeline-actor">
                                <span className={`logs-audit-avatar audit-timeline-avatar ${roleTier}`} aria-hidden="true">
                                  {item.actorId && !brokenAvatars[item.actorId] ? (
                                    <img
                                      src={`/api/v1/auth/profile/avatar/${item.actorId}`}
                                      alt=""
                                      className="logs-audit-avatar-img"
                                      loading="lazy"
                                      onError={() => {
                                        if (!item.actorId) return
                                        setBrokenAvatars((prev) =>
                                          prev[item.actorId!] ? prev : { ...prev, [item.actorId!]: true },
                                        )
                                      }}
                                    />
                                  ) : (
                                    initials
                                  )}
                                </span>
                                <strong className="audit-timeline-actor-name">
                                  {displayName}
                                  {self && <span className="logs-audit-self-tag"> (Tú)</span>}
                                </strong>
                                <span className={`logs-audit-role-chip ${roleTier}`}>
                                  {formatRoleLabel(item.actorRole)}
                                </span>
                              </div>

                              <div className="audit-timeline-resource" title={resource.technicalPath}>
                                <span className="logs-audit-resource-main">{resource.primary}</span>
                                {resource.secondary && (
                                  <span className="logs-audit-details">{resource.secondary}</span>
                                )}
                              </div>
                            </div>

                            <div className="audit-timeline-foot">
                              {hasOrigin ? (
                                <div className="audit-timeline-origin">
                                  {item.clientIp && (
                                    <span className="logs-audit-ip" title={item.clientIp}>
                                      {shortenIpAddress(item.clientIp)}
                                    </span>
                                  )}
                                  {item.locationLabel && (
                                    <span className="logs-audit-location">
                                      <SfIcon name="pin" size={11} className="logs-audit-loc-icon" />
                                      <span>{item.locationLabel}</span>
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="muted">Sin datos de origen</span>
                              )}

                              {isGrouped && (
                                <button
                                  type="button"
                                  className="audit-timeline-expand-btn"
                                  aria-expanded={isExpanded}
                                  onClick={(event) => {
                                    event.stopPropagation()
                                    toggleTimelineGroup(burst.groupId)
                                  }}
                                >
                                  <span>
                                    {isExpanded
                                      ? 'Ocultar registros'
                                      : `Ver ${burst.items.length} registros`}
                                  </span>
                                  <SfIcon
                                    name="chevronLeft"
                                    size={11}
                                    className={`audit-timeline-expand-chevron${isExpanded ? ' is-expanded' : ''}`}
                                  />
                                </button>
                              )}
                            </div>
                          </div>

                          {isGrouped && isExpanded && (
                            <ul className="audit-timeline-sublist" aria-label="Registros individuales del grupo">
                              {burst.items.map((subItem) => {
                                const subDate = formatSpanishRelativeDate(subItem.createdAt)
                                const subParsed = parseAuditDetails(subItem.details)
                                const subResource = formatResourceSummary(subItem, subParsed)
                                return (
                                  <li key={subItem.id}>
                                    <button
                                      type="button"
                                      className="audit-timeline-subitem"
                                      onClick={() => setSelectedAuditId(subItem.id)}
                                    >
                                      <span className="audit-timeline-subtime" title={subDate.full}>
                                        {formatExactClockTime(subItem.createdAt)}
                                      </span>
                                      <span className="audit-timeline-subresource">
                                        {subResource.primary}
                                        {subResource.secondary ? ` — ${subResource.secondary}` : ''}
                                      </span>
                                      <span className="audit-timeline-suborigin">
                                        {subItem.clientIp && (
                                          <span className="logs-audit-ip" title={subItem.clientIp}>
                                            {shortenIpAddress(subItem.clientIp)}
                                          </span>
                                        )}
                                        {subItem.locationLabel && (
                                          <span className="logs-audit-location">
                                            <SfIcon name="pin" size={11} className="logs-audit-loc-icon" />
                                            <span>{subItem.locationLabel}</span>
                                          </span>
                                        )}
                                      </span>
                                    </button>
                                  </li>
                                )
                              })}
                            </ul>
                          )}
                        </div>
                      </li>
                    )
                  })}
                </ol>
              </section>
            ))}
          </div>
        ) : (
          <div className="settings-clean-table-wrap">
            <table className="crud-table settings-clean-table logs-audit-table" aria-label="Registro de auditoría">
              <thead>
                <tr>
                  <th>Usuario</th>
                  <th>Acción</th>
                  <th>Recurso</th>
                  <th>IP / Ubicación</th>
                  <th>Tiempo</th>
                </tr>
              </thead>
              <tbody>
                {pagedAuditItems.map((item) => {
                  const dateInfo = formatSpanishRelativeDate(item.createdAt)
                  const parsed = parseAuditDetails(item.details)
                  const resource = formatResourceSummary(item, parsed)
                  const self = isCurrentUser(item)
                  const hasOrigin = Boolean(item.clientIp || item.locationLabel)
                  const displayName = resolveActorDisplayName(item)
                  const initials = getUserInitials(displayName)
                  const roleTier = getRoleTierClass(item.actorRole)
                  const actionMeta = getActionBadgeMeta(item.action)
                  return (
                    <tr
                      key={item.id}
                      className="settings-app-row"
                      tabIndex={0}
                      onClick={() => setSelectedAuditId(item.id)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          setSelectedAuditId(item.id)
                        }
                      }}
                    >
                      <td>
                        <div className="logs-audit-user-row">
                          <span className={`logs-audit-avatar ${roleTier}`} aria-hidden="true">
                            {item.actorId && !brokenAvatars[item.actorId] ? (
                              <img
                                src={`/api/v1/auth/profile/avatar/${item.actorId}`}
                                alt=""
                                className="logs-audit-avatar-img"
                                loading="lazy"
                                onError={() => {
                                  if (!item.actorId) return
                                  setBrokenAvatars((prev) =>
                                    prev[item.actorId!] ? prev : { ...prev, [item.actorId!]: true },
                                  )
                                }}
                              />
                            ) : (
                              initials
                            )}
                          </span>
                          <div className="logs-audit-user">
                            <strong>
                              {displayName}
                              {self && <span className="logs-audit-self-tag"> (Tú)</span>}
                            </strong>
                            <span className="logs-audit-role">
                              <span className={`logs-audit-role-chip ${roleTier}`}>
                                {formatRoleLabel(item.actorRole)}
                              </span>
                            </span>
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="logs-audit-action-cell">
                          <span className={`logs-audit-action-icon ${actionMeta.tone}`} aria-hidden="true">
                            <SfIcon name={actionMeta.icon} size={13} />
                          </span>
                          <div className="logs-audit-action-stack">
                            <span className="logs-audit-action-label">{formatActionLabel(item.action)}</span>
                            <span className="logs-audit-module-pill">{formatModuleLabel(item.action)}</span>
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="logs-audit-resource" title={resource.technicalPath}>
                          <span className="logs-audit-resource-main">{resource.primary}</span>
                          {resource.secondary && (
                            <span className="logs-audit-details">{resource.secondary}</span>
                          )}
                        </div>
                      </td>
                      <td>
                        {hasOrigin ? (
                          <div className="logs-audit-origin">
                            {item.clientIp && (
                              <span className="logs-audit-ip" title={item.clientIp}>
                                {shortenIpAddress(item.clientIp)}
                              </span>
                            )}
                            {item.locationLabel && (
                              <span className="logs-audit-location">
                                <SfIcon name="pin" size={11} className="logs-audit-loc-icon" />
                                <span>{item.locationLabel}</span>
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="muted">Sin datos</span>
                        )}
                      </td>
                      <td className="crud-date" title={dateInfo.full}>
                        {dateInfo.label}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        {!auditLoading && !auditError && (
          <PaginationBar pagination={auditPagination} ariaLabel="Paginación de auditoría" />
        )}
      </section>

      {selectedItem && selectedParsedDetails && selectedResource && createPortal(
        <div
          className="feedback-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSelectedAuditId(null)
          }}
        >
          <div
            className="feedback-modal-card feedback-detail-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="audit-detail-title"
          >
            <div className="feedback-modal-header feedback-detail-header">
              <div className="feedback-detail-heading">
                <h2 id="audit-detail-title" className="feedback-modal-title">
                  {formatActionLabel(selectedItem.action)}
                </h2>
                <div className="feedback-detail-subtitle">
                  <span className="feedback-detail-author">
                    {resolveActorDisplayName(selectedItem)}
                    {isCurrentUser(selectedItem) && ' (Tú)'}
                  </span>
                  <span className="feedback-detail-handle">@{selectedItem.actorUsername}</span>
                  <span className="feedback-detail-sep" aria-hidden="true">—</span>
                  <span>{formatRoleLabel(selectedItem.actorRole)}</span>
                  <span className="feedback-detail-sep" aria-hidden="true">—</span>
                  <span className="feedback-detail-date">
                    {formatSpanishRelativeDate(selectedItem.createdAt).full}
                  </span>
                </div>
              </div>
              <div className="feedback-detail-header-actions">
                <button
                  type="button"
                  className="feedback-modal-close"
                  aria-label="Cerrar detalle de auditoría"
                  onClick={() => setSelectedAuditId(null)}
                >
                  ×
                </button>
              </div>
            </div>

            <div className="feedback-detail-body">
              {selectedParsedDetails.summary && (
                <p className="feedback-detail-message">{selectedParsedDetails.summary}</p>
              )}

              <dl className="feedback-inspector" aria-label="Detalle del evento de auditoría">
                <div className="feedback-inspector-row">
                  <dt>Módulo</dt>
                  <dd>
                    <span className="logs-audit-module-pill">{formatModuleLabel(selectedItem.action)}</span>
                  </dd>
                </div>

                <div className="feedback-inspector-row">
                  <dt>Recurso</dt>
                  <dd>
                    {selectedResource.primary}
                    {selectedResource.secondary ? ` (${selectedResource.secondary})` : ''}
                  </dd>
                </div>

                {selectedParsedDetails.status !== null && (
                  <div className="feedback-inspector-row">
                    <dt>Resultado</dt>
                    <dd>
                      <span className="logs-audit-http-status is-ok">
                        {selectedParsedDetails.status}
                        {HTTP_STATUS_LABELS[selectedParsedDetails.status]
                          ? ` ${HTTP_STATUS_LABELS[selectedParsedDetails.status]}`
                          : ''}
                      </span>
                    </dd>
                  </div>
                )}

                <div className="feedback-inspector-row">
                  <dt>Dispositivo</dt>
                  <dd title={selectedParsedDetails.userAgent || undefined}>
                    {formatUserAgentSummary(selectedParsedDetails.userAgent)}
                  </dd>
                </div>

                <div className="feedback-inspector-row">
                  <dt>Dirección IP</dt>
                  <dd>
                    {selectedItem.clientIp ? (
                      <code>{selectedItem.clientIp}</code>
                    ) : (
                      <span>No disponible</span>
                    )}
                  </dd>
                </div>

                <div className="feedback-inspector-row">
                  <dt>Ubicación</dt>
                  <dd>{selectedItem.locationLabel || 'No disponible'}</dd>
                </div>

                <div className="feedback-inspector-row">
                  <dt>Referencia</dt>
                  <dd>
                    <code title={selectedResource.technicalPath}>
                      {selectedParsedDetails.method
                        ? `${selectedParsedDetails.method} ${selectedResource.technicalPath}`
                        : selectedItem.id}
                    </code>
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
