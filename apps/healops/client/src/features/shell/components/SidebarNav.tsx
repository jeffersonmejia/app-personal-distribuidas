import type { RefObject } from 'react'
import { NavLink } from 'react-router'
import type { ObservationState, UserRole } from '../../../shared/api/contracts'
import { SfIcon } from '../../../shared/ui/SfIcon'
import { ProfileMenu } from './ProfileMenu'
import { NAV_GROUPS, type IslandAlert, type NavDestination } from './shellTypes'

interface SidebarNavProps {
  sidebarCollapsed: boolean
  onToggleSidebar: () => void
  visibleDestinations: NavDestination[]
  pathname: string
  incidentBadgeCount: number
  unreadIncidentDot: boolean
  appStatus: ObservationState
  hasSession: boolean
  profileMenuRef: RefObject<HTMLDivElement | null>
  profileMenuOpen: boolean
  displayName: string
  fullName: string
  roleDisplayName: string
  avatarUrl: string | null | undefined
  asideAvatarBroken: boolean
  canSwitchPreviewRole: boolean
  previewRole: UserRole | null
  previewRoleLabel: string | null
  onToggleProfileMenu: () => void
  onCloseProfileMenu: () => void
  onAvatarError: () => void
  onNavigateProfile: () => void
  onSelectPreviewRole: (role: UserRole | null) => void
  onShowIslandAlert: (alert: IslandAlert, durationMs?: number) => void
  onSignOut: () => void
}

export function SidebarNav({
  sidebarCollapsed,
  onToggleSidebar,
  visibleDestinations,
  pathname,
  incidentBadgeCount,
  unreadIncidentDot,
  appStatus,
  hasSession,
  profileMenuRef,
  profileMenuOpen,
  displayName,
  fullName,
  roleDisplayName,
  avatarUrl,
  asideAvatarBroken,
  canSwitchPreviewRole,
  previewRole,
  previewRoleLabel,
  onToggleProfileMenu,
  onCloseProfileMenu,
  onAvatarError,
  onNavigateProfile,
  onSelectPreviewRole,
  onShowIslandAlert,
  onSignOut,
}: SidebarNavProps) {
  return (
    <nav
      className={`primary-nav${sidebarCollapsed ? ' is-collapsed' : ''}`}
      aria-label="Secciones principales"
    >
      <div className="aside-brand-slot">
        <div className="aside-brand-left">
          <span className="brand-mark" aria-hidden="true">
            <SfIcon name="healopsMark" size={17} />
          </span>
          <h1 className="aside-brand-title">HealOps</h1>
        </div>
        <div className="aside-brand-actions">
          <button
            type="button"
            className="aside-collapse-btn"
            data-tooltip={sidebarCollapsed ? 'Expandir' : 'Contraer'}
            title={sidebarCollapsed ? 'Expandir (Ctrl+B)' : 'Contraer (Ctrl+B)'}
            aria-label={sidebarCollapsed ? 'Expandir barra lateral' : 'Contraer barra lateral'}
            aria-expanded={!sidebarCollapsed}
            onClick={onToggleSidebar}
          >
            <SfIcon
              name="chevronLeft"
              size={13}
              className={sidebarCollapsed ? 'is-flipped' : undefined}
            />
          </button>
        </div>
      </div>

      <div className="aside-profile-divider" role="separator" />

      <div className="aside-nav-group">
        {NAV_GROUPS.map((group) => {
          const items = visibleDestinations.filter((item) => item.group === group.key)
          if (items.length === 0) return null
          return { group, items }
        })
          .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
          .map(({ group, items }, groupIndex) => (
            <div key={group.key} className="aside-nav-section">
              {groupIndex > 0 && (
                <div className="aside-section-divider" role="separator" />
              )}
              <span className="aside-section-label" aria-hidden={sidebarCollapsed}>
                {group.label}
              </span>
              {items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  data-tooltip={item.label}
                  aria-label={item.label}
                  className={({ isActive }) => `nav-link${isActive ? ' nav-active' : ''}`}
                >
                  <span className="nav-icon" aria-hidden="true">
                    <SfIcon name={item.icon} size={18} />
                  </span>
                  <span className="nav-link-label">{item.label}</span>
                  {item.to === '/incidents' && !pathname.startsWith('/incidents') && (incidentBadgeCount > 0 || unreadIncidentDot || appStatus === 'DEGRADED' || appStatus === 'DOWN') && (
                    incidentBadgeCount > 0 && !sidebarCollapsed ? (
                      <span
                        className="nav-incident-badge"
                        aria-label={`${incidentBadgeCount} incidentes activos`}
                        title={`${incidentBadgeCount} incidentes activos`}
                      >
                        {incidentBadgeCount > 99 ? '99+' : incidentBadgeCount}
                      </span>
                    ) : (
                      <span
                        className="nav-incident-dot"
                        aria-label="Incidente detectado"
                        title="Incidente detectado"
                      />
                    )
                  )}
                </NavLink>
              ))}
            </div>
          ))}
      </div>

      {hasSession && (
        <ProfileMenu
          profileMenuRef={profileMenuRef}
          pathname={pathname}
          profileMenuOpen={profileMenuOpen}
          displayName={displayName}
          fullName={fullName}
          roleDisplayName={roleDisplayName}
          avatarUrl={avatarUrl}
          asideAvatarBroken={asideAvatarBroken}
          canSwitchPreviewRole={canSwitchPreviewRole}
          previewRole={previewRole}
          previewRoleLabel={previewRoleLabel}
          onToggleMenu={onToggleProfileMenu}
          onCloseMenu={onCloseProfileMenu}
          onAvatarError={onAvatarError}
          onNavigateProfile={onNavigateProfile}
          onSelectPreviewRole={onSelectPreviewRole}
          onShowIslandAlert={onShowIslandAlert}
          onSignOut={onSignOut}
        />
      )}
    </nav>
  )
}
