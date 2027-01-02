import type { RefObject } from 'react'
import type { UserRole } from '../../../shared/api/contracts'
import { SfIcon } from '../../../shared/ui/SfIcon'
import { formatRoleLabel } from '../../auth/AuthContext'
import type { IslandAlert } from './shellTypes'

interface ProfileMenuProps {
  profileMenuRef: RefObject<HTMLDivElement | null>
  pathname: string
  profileMenuOpen: boolean
  displayName: string
  fullName: string
  roleDisplayName: string
  avatarUrl: string | null | undefined
  asideAvatarBroken: boolean
  canSwitchPreviewRole: boolean
  previewRole: UserRole | null
  previewRoleLabel: string | null
  onToggleMenu: () => void
  onCloseMenu: () => void
  onAvatarError: () => void
  onNavigateProfile: () => void
  onSelectPreviewRole: (role: UserRole | null) => void
  onShowIslandAlert: (alert: IslandAlert, durationMs?: number) => void
  onSignOut: () => void
}

export function ProfileMenu({
  profileMenuRef,
  pathname,
  profileMenuOpen,
  displayName,
  fullName,
  roleDisplayName,
  avatarUrl,
  asideAvatarBroken,
  canSwitchPreviewRole,
  previewRole,
  previewRoleLabel,
  onToggleMenu,
  onCloseMenu,
  onAvatarError,
  onNavigateProfile,
  onSelectPreviewRole,
  onShowIslandAlert,
  onSignOut,
}: ProfileMenuProps) {
  return (
    <>
      <div className="aside-profile-divider aside-bottom-divider" role="separator" />
      <div className="aside-account-row" ref={profileMenuRef}>
        <button
          type="button"
          data-tooltip={displayName}
          className={`aside-profile-link${pathname === '/profile' ? ' nav-active' : ''}${profileMenuOpen ? ' is-open' : ''}`}
          aria-haspopup="dialog"
          aria-expanded={profileMenuOpen}
          aria-label={`${fullName || displayName} (${roleDisplayName})`}
          onClick={onToggleMenu}
        >
          <span className="aside-profile-avatar" aria-hidden="true">
            {avatarUrl && !asideAvatarBroken ? (
              <img
                src={avatarUrl}
                alt=""
                className="aside-avatar-img"
                onError={onAvatarError}
              />
            ) : (
              <SfIcon name="personCircle" size={21} />
            )}
          </span>
          <span className="aside-profile-text">
            <strong className="aside-profile-name">{displayName}</strong>
            <small className="aside-profile-role">{roleDisplayName}</small>
          </span>
          {canSwitchPreviewRole && previewRole && (
            <span
              className="aside-viewas-eye is-previewing"
              title={`Como ${previewRoleLabel} (clic para cambiar)`}
              aria-hidden="true"
            >
              <SfIcon name="eye" size={14} />
            </span>
          )}
        </button>

        {profileMenuOpen && (
          <div className="aside-profile-popover" role="dialog" aria-label="Cuenta">
            <button
              type="button"
              className="aside-popover-profile-btn"
              onClick={() => {
                onCloseMenu()
                onNavigateProfile()
              }}
            >
              <span className="aside-popover-profile-copy">
                <strong>{fullName || displayName}</strong>
                <small>Ver perfil</small>
              </span>
              <SfIcon name="chevronLeft" size={13} className="aside-popover-chevron" />
            </button>

            {canSwitchPreviewRole && (
              <>
                <div className="aside-popover-divider" role="separator" />
                <div className="aside-viewas-section" role="group" aria-label="Ver como">
                  <span className="aside-viewas-label">Ver como</span>
                  <div className="aside-viewas-pills">
                    {([
                      { role: null, label: formatRoleLabel('DESARROLLADOR'), reaction: formatRoleLabel('DESARROLLADOR') },
                      { role: 'ADMIN' as const, label: formatRoleLabel('ADMIN'), reaction: `Como ${formatRoleLabel('ADMIN')}` },
                      { role: 'OPERADOR' as const, label: formatRoleLabel('OPERADOR'), reaction: `Como ${formatRoleLabel('OPERADOR')}` },
                    ]).map((opt) => {
                      const active = (previewRole ?? null) === opt.role
                      return (
                        <button
                          key={opt.label}
                          type="button"
                          className={`aside-viewas-pill${active ? ' is-active' : ''}`}
                          aria-pressed={active}
                          onClick={() => {
                            onSelectPreviewRole(opt.role)
                            onCloseMenu()
                            onShowIslandAlert({
                              id: `viewas-${opt.label}-${Date.now()}`,
                              tone: 'accent',
                              icon: 'eye',
                              title: opt.reaction,
                              detail: '',
                            }, 1500)
                          }}
                        >
                          <span>{opt.label}</span>
                          {active && (
                            <SfIcon name="checkmark" size={13} className="aside-viewas-check" />
                          )}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </>
            )}

            <div className="aside-popover-divider" role="separator" />

            <button
              type="button"
              className="aside-popover-logout-btn"
              onClick={() => {
                onCloseMenu()
                onSignOut()
              }}
            >
              <SfIcon name="logout" size={15} />
              <span>Cerrar sesión</span>
            </button>
          </div>
        )}
      </div>
    </>
  )
}
