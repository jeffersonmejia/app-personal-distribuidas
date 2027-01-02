export function SkeletonBlock({
  width = '100%',
  height = '1rem',
  radius = '0.75rem',
  className = '',
}: {
  width?: string
  height?: string
  radius?: string
  className?: string
}) {
  return (
    <span
      className={`skeleton-block ${className}`.trim()}
      style={{ width, height, borderRadius: radius }}
      aria-hidden="true"
    />
  )
}

export function LoginSkeletonOverlay({ label, active }: { label: string; active: boolean }) {
  return (
    <div className="login-skeleton-card" role={active ? 'status' : undefined} aria-busy={active}>
      {active && <span className="sr-only">{label}</span>}
      <div className="icloud-cluster" aria-hidden="true">
        <SkeletonBlock width="3rem" height="3rem" radius="999px" className="icloud-orb icloud-orb-top" />
        <SkeletonBlock width="2.35rem" height="2.35rem" radius="999px" className="icloud-orb icloud-orb-top-right" />
        <SkeletonBlock width="3.6rem" height="3.6rem" radius="999px" className="icloud-orb icloud-orb-right" />
        <SkeletonBlock width="3.45rem" height="3.45rem" radius="999px" className="icloud-orb icloud-orb-left" />
        <SkeletonBlock width="2.6rem" height="2.6rem" radius="999px" className="icloud-orb icloud-orb-bottom-left" />
        <SkeletonBlock width="2.85rem" height="2.85rem" radius="999px" className="icloud-orb icloud-orb-bottom-right" />
        <SkeletonBlock width="5.15rem" height="5.15rem" radius="999px" className="icloud-orb icloud-orb-center" />
      </div>
      <div className="login-skeleton-header" aria-hidden="true">
        <SkeletonBlock width="10.5rem" height="1.65rem" radius="999px" />
        <SkeletonBlock width="16.5rem" height="0.85rem" radius="999px" />
      </div>
      <div className="login-skeleton-fields" aria-hidden="true">
        <SkeletonBlock width="4.5rem" height="0.8rem" radius="999px" />
        <SkeletonBlock width="100%" height="3.05rem" radius="9999px" />
        <SkeletonBlock width="5.5rem" height="0.8rem" radius="999px" />
        <SkeletonBlock width="100%" height="3.05rem" radius="9999px" />
        <SkeletonBlock width="8.5rem" height="0.95rem" radius="999px" />
        <SkeletonBlock width="100%" height="3.15rem" radius="9999px" />
      </div>
    </div>
  )
}

export function SectionSkeleton({ label = 'Cargando información del servicio…' }: { label?: string }) {
  return (
    <div className="section-skeleton" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="section-skeleton-grid" aria-hidden="true">
        <div className="section-skeleton-card">
          <SkeletonBlock width="42%" height="0.8rem" radius="999px" />
          <SkeletonBlock width="65%" height="1.65rem" radius="0.6rem" />
        </div>
        <div className="section-skeleton-card">
          <SkeletonBlock width="48%" height="0.8rem" radius="999px" />
          <SkeletonBlock width="58%" height="1.65rem" radius="0.6rem" />
        </div>
        <div className="section-skeleton-card">
          <SkeletonBlock width="38%" height="0.8rem" radius="999px" />
          <SkeletonBlock width="70%" height="1.65rem" radius="0.6rem" />
        </div>
      </div>
      <div className="section-skeleton-panel" aria-hidden="true">
        <SkeletonBlock width="32%" height="1.05rem" radius="0.5rem" />
        <SkeletonBlock width="100%" height="2.6rem" radius="0.85rem" />
        <SkeletonBlock width="100%" height="2.6rem" radius="0.85rem" />
        <SkeletonBlock width="82%" height="2.6rem" radius="0.85rem" />
      </div>
    </div>
  )
}

export function OverviewSectionSkeleton({
  cards = 5,
  charts = 2,
  label = 'Cargando sección…',
}: {
  cards?: number
  charts?: number
  label?: string
}) {
  const expressive = cards >= 5
  return (
    <div className="page-stack" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className={expressive ? 'overview-expressive-strip' : 'metric-grid'} aria-hidden="true">
        {Array.from({ length: cards }).map((_, index) => (
          <div
            key={index}
            className={`metric-card health-card health-card-skeleton${expressive ? ' health-card-expressive' : ''}${expressive && index === 0 ? ' health-card-resources-cluster' : ''}`}
            style={expressive && index === 0 ? { flexGrow: 1.55 } : undefined}
          >
            <div className="health-card-top">
              <SkeletonBlock width="1.95rem" height="1.95rem" radius="9999px" />
              <SkeletonBlock width={expressive && index === 0 ? '42%' : '54%'} height="0.82rem" radius="9999px" />
              <SkeletonBlock width="0.6rem" height="0.6rem" radius="9999px" className="skeleton-push-end" />
            </div>
            {expressive && index === 0 ? (
              <div className="mini-rings-row">
                <div className="skeleton-ring-col">
                  <SkeletonBlock width="3.15rem" height="3.15rem" radius="9999px" />
                  <SkeletonBlock width="2.1rem" height="0.62rem" radius="9999px" />
                </div>
                <div className="skeleton-ring-col">
                  <SkeletonBlock width="3.15rem" height="3.15rem" radius="9999px" />
                  <SkeletonBlock width="2.2rem" height="0.62rem" radius="9999px" />
                </div>
                <div className="skeleton-ring-col">
                  <SkeletonBlock width="3.15rem" height="3.15rem" radius="9999px" />
                  <SkeletonBlock width="3.8rem" height="0.62rem" radius="9999px" />
                </div>
              </div>
            ) : (
              <>
                <SkeletonBlock width="48%" height="1.85rem" radius="0.6rem" />
                {expressive && (index === 2 || index === 3) && (
                  <SkeletonBlock width="100%" height="1.6rem" radius="0.55rem" />
                )}
              </>
            )}
            <div className="skeleton-threshold-footer">
              <SkeletonBlock width="38%" height="0.65rem" radius="9999px" />
              <SkeletonBlock width="100%" height="0.34rem" radius="9999px" />
            </div>
          </div>
        ))}
      </div>
      {charts > 0 && (
        <div className={`chart-grid${charts === 2 ? ' chart-grid-2 overview-expressive-charts' : ''}`} aria-hidden="true">
          {Array.from({ length: charts }).map((_, index) => (
            <div key={index} className="chart-card skeleton-chart-card">
              <div className="skeleton-chart-head">
                <div className="skeleton-stack-xs">
                  <SkeletonBlock width="10.5rem" height="0.95rem" radius="9999px" />
                  <SkeletonBlock width="6.5rem" height="0.72rem" radius="9999px" />
                </div>
                <SkeletonBlock width="4.8rem" height="1.55rem" radius="9999px" />
              </div>
              <SkeletonBlock width="100%" height="11rem" radius="1rem" />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function ProfileSectionSkeleton({
  section = 'personal',
  label = 'Cargando perfil…',
}: {
  section?: 'personal' | 'security'
  label?: string
}) {
  if (section === 'security') {
    return (
      <div className="profile-matte-wrap" role="status" aria-busy="true">
        <span className="sr-only">{label}</span>
        <div className="profile-matte-group" aria-hidden="true">
          <div className="profile-sec-head skeleton-profile-sec-head">
            <div className="skeleton-stack-xs" style={{ flex: 1 }}>
              <SkeletonBlock width="9.5rem" height="1rem" radius="9999px" />
              <SkeletonBlock width="16.5rem" height="0.78rem" radius="9999px" />
            </div>
            <SkeletonBlock width="9.2rem" height="2.2rem" radius="9999px" />
          </div>
          <div className="skeleton-profile-sec-list">
            {Array.from({ length: 3 }).map((_, index) => (
              <div key={index} className="profile-sec-row-wrap skeleton-profile-sec-row">
                <div className="skeleton-stack-xs" style={{ flex: 1 }}>
                  <div className="skeleton-profile-sec-title-row">
                    <SkeletonBlock width={index === 0 ? '13.5rem' : '11.5rem'} height="0.92rem" radius="9999px" />
                    {index === 0 && <SkeletonBlock width="6.8rem" height="1.25rem" radius="9999px" />}
                  </div>
                  <SkeletonBlock width={index === 0 ? '11rem' : '9.5rem'} height="0.74rem" radius="9999px" />
                </div>
                <div className="skeleton-profile-sec-actions">
                  <SkeletonBlock width="4.4rem" height="2rem" radius="9999px" />
                  <SkeletonBlock width="7.2rem" height="2rem" radius="9999px" />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="profile-matte-group" aria-hidden="true">
          <div className="profile-sec-head skeleton-profile-sec-head">
            <div className="skeleton-stack-xs" style={{ flex: 1 }}>
              <SkeletonBlock width="14.5rem" height="1rem" radius="9999px" />
              <SkeletonBlock width="18rem" height="0.78rem" radius="9999px" />
            </div>
            <SkeletonBlock width="7.8rem" height="2.2rem" radius="9999px" />
          </div>
        </div>
      </div>
    )
  }

  const rows: ReadonlyArray<{ titleWidth: string; valueWidth: string; avatar?: boolean; editable?: boolean }> = [
    { titleWidth: '6.8rem', valueWidth: '12.5rem', avatar: true },
    { titleWidth: '4.6rem', valueWidth: '11rem', editable: true },
    { titleWidth: '8.2rem', valueWidth: '13.5rem', editable: true },
    { titleWidth: '4.8rem', valueWidth: '8.5rem', editable: true },
    { titleWidth: '6.8rem', valueWidth: '14rem' },
    { titleWidth: '7.6rem', valueWidth: '7.2rem' },
  ]

  return (
    <div className="profile-matte-wrap" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="profile-matte-group" aria-hidden="true">
        {rows.map((row, index) => (
          <div key={index} className="profile-matte-row-wrap skeleton-profile-row">
            <SkeletonBlock width="2.25rem" height="2.25rem" radius="9999px" className="skeleton-no-shrink" />
            <div className="skeleton-stack-xs" style={{ flex: 1, minWidth: 0 }}>
              <SkeletonBlock width={row.titleWidth} height="0.88rem" radius="9999px" />
              <SkeletonBlock width={row.valueWidth} height="0.76rem" radius="9999px" />
            </div>
            {row.avatar && (
              <SkeletonBlock width="2.55rem" height="2.55rem" radius="9999px" className="skeleton-no-shrink" />
            )}
            {row.editable && (
              <SkeletonBlock width="3.1rem" height="0.8rem" radius="9999px" className="skeleton-no-shrink" />
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

export function ProfilePageSkeleton({ label = 'Cargando perfil…' }: { label?: string }) {
  return (
    <div className="page-stack page-top-rhythm" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="overview-toolbar" aria-hidden="true">
        <div className="skeleton-segmented-shell" style={{ width: '15.2rem' }}>
          <SkeletonBlock width="8.6rem" height="2.1rem" radius="9999px" />
          <SkeletonBlock width="5.6rem" height="2.1rem" radius="9999px" />
        </div>
      </div>
      <ProfileSectionSkeleton section="personal" label={label} />
    </div>
  )
}

function TopologyNodeSkeleton({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`skeleton-topo-node${compact ? ' is-compact' : ''}`}>
      <div className="skeleton-topo-head">
        <SkeletonBlock width="2rem" height="2rem" radius="9999px" />
        <div className="skeleton-stack-xs" style={{ flex: 1 }}>
          <SkeletonBlock width="56%" height="0.86rem" radius="9999px" />
          <SkeletonBlock width="38%" height="0.66rem" radius="9999px" />
        </div>
        <SkeletonBlock width="0.56rem" height="0.56rem" radius="9999px" />
      </div>
      <div className="skeleton-topo-chips">
        <SkeletonBlock width="4.4rem" height="1.35rem" radius="9999px" />
        <SkeletonBlock width="5.2rem" height="1.35rem" radius="9999px" />
      </div>
      <div className="skeleton-topo-stats">
        <SkeletonBlock width="100%" height="1.75rem" radius="0.5rem" />
        <SkeletonBlock width="100%" height="1.75rem" radius="0.5rem" />
        <SkeletonBlock width="100%" height="1.75rem" radius="0.5rem" />
      </div>
      {!compact && (
        <div className="skeleton-topo-controls">
          <SkeletonBlock width="7.2rem" height="1.85rem" radius="9999px" />
        </div>
      )}
    </div>
  )
}

export function ServicesTopologySkeleton({ label = 'Cargando topología…' }: { label?: string }) {
  return (
    <div className="topology-layout topology-layout-full" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="flow-wrap flow-wrap-full skeleton-topo-canvas" aria-hidden="true">
        <div className="skeleton-topo-tier-center">
          <TopologyNodeSkeleton compact />
        </div>
        <div className="skeleton-topo-tier-grid">
          <TopologyNodeSkeleton />
          <TopologyNodeSkeleton />
          <TopologyNodeSkeleton />
        </div>
        <div className="skeleton-topo-tier-grid">
          <TopologyNodeSkeleton compact />
          <TopologyNodeSkeleton compact />
          <TopologyNodeSkeleton compact />
        </div>
      </div>
    </div>
  )
}

export function OverviewSkeleton({ label = 'Cargando información del servicio…' }: { label?: string }) {
  return (
    <div className="page-stack" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="overview-toolbar" aria-hidden="true">
        <div className="skeleton-segmented-shell" style={{ width: '17.5rem' }}>
          <SkeletonBlock width="3.8rem" height="2.1rem" radius="9999px" />
          <SkeletonBlock width="5.2rem" height="2.1rem" radius="9999px" />
          <SkeletonBlock width="7.1rem" height="2.1rem" radius="9999px" />
        </div>
      </div>
      <OverviewSectionSkeleton cards={5} charts={2} label={label} />
    </div>
  )
}

export function TrainingSkeleton({ label = 'Cargando métricas del modelo…' }: { label?: string }) {
  return (
    <section className="training-full-stage" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="training-bento-grid" aria-hidden="true">
        <div className="training-metric-card training-skeleton-card">
          <div className="training-skeleton-head">
            <SkeletonBlock width="7.8rem" height="0.95rem" radius="9999px" />
          </div>
          <div className="training-skeleton-bars">
            <div className="training-skeleton-bar-col">
              <SkeletonBlock width="2.4rem" height="0.72rem" radius="9999px" />
              <SkeletonBlock width="2.75rem" height="5.6rem" radius="0.65rem" />
              <SkeletonBlock width="4.4rem" height="0.68rem" radius="9999px" />
            </div>
            <div className="training-skeleton-bar-col">
              <SkeletonBlock width="2.4rem" height="0.72rem" radius="9999px" />
              <SkeletonBlock width="2.75rem" height="4.8rem" radius="0.65rem" />
              <SkeletonBlock width="4.8rem" height="0.68rem" radius="9999px" />
            </div>
          </div>
          <div className="training-skeleton-footer is-sliders">
            <div className="training-skeleton-slider">
              <div className="training-skeleton-slider-head">
                <SkeletonBlock width="6.8rem" height="0.68rem" radius="9999px" />
                <SkeletonBlock width="2.6rem" height="0.7rem" radius="9999px" />
              </div>
              <SkeletonBlock width="100%" height="0.34rem" radius="9999px" />
            </div>
            <div className="training-skeleton-slider">
              <div className="training-skeleton-slider-head">
                <SkeletonBlock width="6.5rem" height="0.68rem" radius="9999px" />
                <SkeletonBlock width="2.6rem" height="0.7rem" radius="9999px" />
              </div>
              <SkeletonBlock width="100%" height="0.34rem" radius="9999px" />
            </div>
          </div>
        </div>

        <div className="training-metric-card training-skeleton-card">
          <div className="training-skeleton-head">
            <SkeletonBlock width="9.5rem" height="0.95rem" radius="9999px" />
          </div>
          <div className="training-skeleton-rings">
            <div className="training-skeleton-ring-col">
              <SkeletonBlock width="5.25rem" height="5.25rem" radius="9999px" />
              <SkeletonBlock width="4.4rem" height="0.68rem" radius="9999px" />
            </div>
            <div className="training-skeleton-ring-col">
              <SkeletonBlock width="5.25rem" height="5.25rem" radius="9999px" />
              <SkeletonBlock width="5rem" height="0.68rem" radius="9999px" />
            </div>
          </div>
          <div className="training-skeleton-footer is-sliders">
            <div className="training-skeleton-slider">
              <div className="training-skeleton-slider-head">
                <SkeletonBlock width="6.4rem" height="0.68rem" radius="9999px" />
                <SkeletonBlock width="3.1rem" height="0.7rem" radius="9999px" />
              </div>
              <SkeletonBlock width="100%" height="0.34rem" radius="9999px" />
            </div>
          </div>
        </div>

        <div className="training-metric-card training-skeleton-card">
          <div className="training-skeleton-head">
            <SkeletonBlock width="8.5rem" height="0.95rem" radius="9999px" />
            <SkeletonBlock width="7.2rem" height="1.7rem" radius="9999px" />
          </div>
          <div className="training-skeleton-matrix">
            <SkeletonBlock width="100%" height="2.85rem" radius="0.6rem" />
            <SkeletonBlock width="100%" height="2.85rem" radius="0.6rem" />
            <SkeletonBlock width="100%" height="2.85rem" radius="0.6rem" />
            <SkeletonBlock width="100%" height="2.85rem" radius="0.6rem" />
          </div>
          <div className="training-skeleton-footer is-stats">
            <div className="training-skeleton-stat">
              <SkeletonBlock width="0.9rem" height="0.9rem" radius="9999px" />
              <SkeletonBlock width="5.4rem" height="0.72rem" radius="9999px" />
            </div>
            <div className="training-skeleton-stat">
              <SkeletonBlock width="0.9rem" height="0.9rem" radius="9999px" />
              <SkeletonBlock width="4.8rem" height="0.72rem" radius="9999px" />
            </div>
          </div>
        </div>
      </div>

      <div className="training-usage-card training-skeleton-usage" aria-hidden="true">
        <div className="training-usage-head">
          <div className="skeleton-stack-xs">
            <SkeletonBlock width="7.5rem" height="0.95rem" radius="9999px" />
            <SkeletonBlock width="5.6rem" height="0.7rem" radius="9999px" />
          </div>
          <SkeletonBlock width="13.5rem" height="2rem" radius="9999px" />
        </div>
        <SkeletonBlock width="100%" height="11.5rem" radius="1rem" />
      </div>
    </section>
  )
}

export function ModelIntegrationSkeleton({ label = 'Cargando integración…' }: { label?: string }) {
  return (
    <div className="model-integration-form" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <section className="model-integration-card skeleton-model-integration-card" aria-hidden="true">
        <div className="model-integration-step skeleton-model-step">
          <SkeletonBlock width="1.9rem" height="1.9rem" radius="9999px" className="skeleton-no-shrink" />
          <div className="model-step-content skeleton-model-step-content">
            <div className="skeleton-stack-xs">
              <SkeletonBlock width="10.5rem" height="1.02rem" radius="9999px" />
              <SkeletonBlock width="24rem" height="0.78rem" radius="9999px" className="skeleton-max-full" />
            </div>
            <div className="model-readonly-grid skeleton-model-readonly-grid">
              {Array.from({ length: 2 }).map((_, index) => (
                <div key={index} className="model-readonly-item skeleton-model-readonly-box">
                  <SkeletonBlock width="2.1rem" height="2.1rem" radius="0.65rem" className="skeleton-no-shrink" />
                  <div className="skeleton-stack-xs" style={{ flex: 1, minWidth: 0 }}>
                    <SkeletonBlock width={index === 0 ? '7.2rem' : '6.6rem'} height="0.7rem" radius="9999px" />
                    <SkeletonBlock width={index === 0 ? '11.5rem' : '4.5rem'} height="0.88rem" radius="9999px" className="skeleton-max-full" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="model-integration-divider skeleton-model-divider" />

        <div className="model-integration-step skeleton-model-step">
          <SkeletonBlock width="1.9rem" height="1.9rem" radius="9999px" className="skeleton-no-shrink" />
          <div className="model-step-content skeleton-model-step-content">
            <div className="skeleton-stack-xs">
              <SkeletonBlock width="11rem" height="1.02rem" radius="9999px" />
              <SkeletonBlock width="27rem" height="0.78rem" radius="9999px" className="skeleton-max-full" />
            </div>
            <div className="model-readonly-mode skeleton-model-readonly-box">
              <SkeletonBlock width="2.1rem" height="2.1rem" radius="0.65rem" className="skeleton-no-shrink" />
              <div className="skeleton-stack-xs" style={{ flex: 1, minWidth: 0 }}>
                <SkeletonBlock width="7.8rem" height="0.88rem" radius="9999px" />
                <SkeletonBlock width="23rem" height="0.76rem" radius="9999px" className="skeleton-max-full" />
              </div>
            </div>
          </div>
        </div>

        <footer className="model-integration-footer is-actions-only skeleton-model-footer">
          <SkeletonBlock width="6.4rem" height="2.45rem" radius="9999px" />
        </footer>
      </section>
    </div>
  )
}

export function ModelPageSkeleton({ label = 'Cargando modelo…' }: { label?: string }) {
  return (
    <div className="page-stack page-top-rhythm model-page" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="model-top-bar skeleton-page-top-bar" aria-hidden="true">
        <div className="skeleton-segmented-shell" style={{ width: '13.6rem' }}>
          <SkeletonBlock width="6.6rem" height="2.1rem" radius="9999px" />
          <SkeletonBlock width="6rem" height="2.1rem" radius="9999px" />
        </div>
        <div className="skeleton-top-bar-actions">
          <SkeletonBlock width="5.8rem" height="1.75rem" radius="9999px" />
          <SkeletonBlock width="7.2rem" height="2.15rem" radius="9999px" />
          <SkeletonBlock width="3.8rem" height="2.15rem" radius="9999px" />
        </div>
      </div>
      <TrainingSkeleton label={label} />
    </div>
  )
}

export function ManagementTableSkeleton({
  rows = 6,
  label = 'Cargando usuarios…',
}: {
  rows?: number
  label?: string
}) {
  return (
    <div className="settings-clean-table-wrap management-users-table-wrap skeleton-management-table" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="skeleton-management-head" aria-hidden="true">
        <SkeletonBlock width="4.4rem" height="0.68rem" radius="9999px" />
        <SkeletonBlock width="2.4rem" height="0.68rem" radius="9999px" />
        <SkeletonBlock width="4.8rem" height="0.68rem" radius="9999px" />
        <SkeletonBlock width="3.8rem" height="0.68rem" radius="9999px" />
        <SkeletonBlock width="4.2rem" height="0.68rem" radius="9999px" />
      </div>
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="skeleton-management-row" aria-hidden="true">
          <div className="skeleton-management-user">
            <SkeletonBlock width="2.05rem" height="2.05rem" radius="9999px" className="skeleton-no-shrink" />
            <div className="skeleton-stack-xs" style={{ flex: 1, minWidth: 0 }}>
              <SkeletonBlock width={index % 2 === 0 ? '8.5rem' : '7.2rem'} height="0.86rem" radius="9999px" className="skeleton-max-full" />
              <SkeletonBlock width={index % 2 === 0 ? '5.8rem' : '6.6rem'} height="0.7rem" radius="9999px" className="skeleton-max-full" />
            </div>
          </div>
          <SkeletonBlock width={index % 3 === 0 ? '6.2rem' : '5.4rem'} height="1.55rem" radius="9999px" />
          <SkeletonBlock width={index % 2 === 0 ? '7.2rem' : '6.4rem'} height="1.65rem" radius="9999px" />
          <div className="skeleton-management-status">
            <SkeletonBlock width="44px" height="26px" radius="9999px" className="skeleton-no-shrink" />
            <SkeletonBlock width="3.1rem" height="0.78rem" radius="9999px" />
          </div>
          <SkeletonBlock width="2rem" height="2rem" radius="9999px" className="skeleton-push-end" />
        </div>
      ))}
    </div>
  )
}

export function ManagementSkeleton({ label = 'Cargando gestión…' }: { label?: string }) {
  return (
    <div className="page-stack page-top-rhythm management-page" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="management-top-bar skeleton-page-top-bar" aria-hidden="true">
        <div className="skeleton-segmented-shell" style={{ width: '16.5rem' }}>
          <SkeletonBlock width="5rem" height="2.1rem" radius="9999px" />
          <SkeletonBlock width="4.2rem" height="2.1rem" radius="9999px" />
          <SkeletonBlock width="5.8rem" height="2.1rem" radius="9999px" />
        </div>
        <SkeletonBlock width="9.2rem" height="2.5rem" radius="9999px" />
      </div>
      <div className="crud-toolbar settings-glass-toolbar" aria-hidden="true">
        <SkeletonBlock width="21rem" height="2.55rem" radius="9999px" className="skeleton-max-full" />
        <SkeletonBlock width="10.5rem" height="2.55rem" radius="9999px" />
      </div>
      <ManagementTableSkeleton rows={6} label={label} />
    </div>
  )
}

export function LabSkeleton({
  embedded = false,
  label = 'Cargando laboratorio…',
}: {
  embedded?: boolean
  label?: string
}) {
  const workspace = (
    <div className="lab-workspace-wrap skeleton-lab-wrap" aria-hidden="true">
      <section className="training-cfg-card lab-panel-card lab-unified-card skeleton-lab-unified">
        <div className="lab-unified-body skeleton-lab-body">
          <div className="lab-unified-main skeleton-lab-main">
            <div className="skeleton-stack-xs">
              <SkeletonBlock width="11.5rem" height="1.05rem" radius="9999px" />
              <SkeletonBlock width="92%" height="0.78rem" radius="9999px" />
              <SkeletonBlock width="66%" height="0.78rem" radius="9999px" />
            </div>
            <div className="skeleton-lab-grid-3">
              {Array.from({ length: 3 }).map((_, index) => (
                <div key={index} className="skeleton-lab-field">
                  <SkeletonBlock width="6.2rem" height="0.74rem" radius="9999px" />
                  <SkeletonBlock width="100%" height="2.65rem" radius="0.85rem" />
                </div>
              ))}
            </div>
            <div className="skeleton-lab-grid-2">
              {Array.from({ length: 2 }).map((_, index) => (
                <div key={index} className="skeleton-lab-field">
                  <SkeletonBlock width="6.8rem" height="0.74rem" radius="9999px" />
                  <SkeletonBlock width="100%" height="2.65rem" radius="0.85rem" />
                </div>
              ))}
            </div>
            <SkeletonBlock width="100%" height="2.5rem" radius="0.85rem" />
          </div>

          <div className="lab-unified-divider skeleton-lab-divider" />

          <div className="lab-unified-side skeleton-lab-side">
            <div className="skeleton-stack-xs">
              <SkeletonBlock width="9.2rem" height="1.05rem" radius="9999px" />
              <SkeletonBlock width="86%" height="0.78rem" radius="9999px" />
            </div>
            <div className="skeleton-lab-side-fields">
              {Array.from({ length: 2 }).map((_, index) => (
                <div key={index} className="skeleton-lab-field">
                  <SkeletonBlock width="8.6rem" height="0.74rem" radius="9999px" />
                  <SkeletonBlock width="100%" height="2.65rem" radius="0.85rem" />
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="lab-unified-footer skeleton-lab-footer">
          <SkeletonBlock width="6.8rem" height="2.55rem" radius="9999px" />
        </div>
      </section>
    </div>
  )

  if (embedded) {
    return (
      <div role="status" aria-busy="true">
        <span className="sr-only">{label}</span>
        {workspace}
      </div>
    )
  }

  return (
    <div className="page-stack page-top-rhythm" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      {workspace}
    </div>
  )
}

export function IncidentsSkeleton({ label = 'Cargando incidentes…' }: { label?: string }) {
  return (
    <div className="page-stack" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="overview-toolbar" aria-hidden="true">
        <div className="skeleton-segmented-shell" style={{ width: '20.5rem' }}>
          <SkeletonBlock width="11.5rem" height="2.1rem" radius="9999px" />
          <SkeletonBlock width="7.6rem" height="2.1rem" radius="9999px" />
        </div>
      </div>
      <div className="incident-recent-section skeleton-table-surface" aria-hidden="true">
        <div className="incident-recent-header">
          <div className="skeleton-stack-xs">
            <SkeletonBlock width="12.5rem" height="1rem" radius="9999px" />
            <SkeletonBlock width="19rem" height="0.76rem" radius="9999px" />
          </div>
          <div className="incident-recent-controls">
            <SkeletonBlock width="10.5rem" height="2.35rem" radius="9999px" />
            <SkeletonBlock width="7.2rem" height="2.35rem" radius="9999px" />
          </div>
        </div>
        <div className="skeleton-incidents-table">
          <div className="skeleton-incidents-head">
            <SkeletonBlock width="3.5rem" height="0.68rem" radius="9999px" />
            <SkeletonBlock width="4.5rem" height="0.68rem" radius="9999px" />
            <SkeletonBlock width="5rem" height="0.68rem" radius="9999px" />
            <SkeletonBlock width="6.5rem" height="0.68rem" radius="9999px" />
            <SkeletonBlock width="4.5rem" height="0.68rem" radius="9999px" />
            <SkeletonBlock width="3.5rem" height="0.68rem" radius="9999px" />
          </div>
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="skeleton-incidents-row">
              <SkeletonBlock width="4.5rem" height="1.4rem" radius="0.5rem" />
              <SkeletonBlock width="5.2rem" height="0.88rem" radius="9999px" />
              <SkeletonBlock width="5.8rem" height="1.45rem" radius="9999px" />
              <SkeletonBlock width="82%" height="0.86rem" radius="9999px" />
              <SkeletonBlock width="6.4rem" height="1.55rem" radius="9999px" />
              <SkeletonBlock width="4.4rem" height="0.82rem" radius="9999px" />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

export function ServicesSkeleton({ label = 'Cargando servicios…' }: { label?: string }) {
  return <ServicesTopologySkeleton label={label} />
}

export function RulesSkeleton({ label = 'Cargando motor de reglas…' }: { label?: string }) {
  return (
    <div className="page-stack" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="overview-toolbar" aria-hidden="true">
        <SkeletonBlock width="20rem" height="2.8rem" radius="9999px" />
        <SkeletonBlock width="11.5rem" height="2.8rem" radius="9999px" />
      </div>
      <OverviewSectionSkeleton cards={3} charts={0} label={label} />
      <div className="metric-grid" aria-hidden="true">
        {Array.from({ length: 3 }).map((_, index) => (
          <div key={index} className="metric-card health-card-skeleton" style={{ minHeight: '7.2rem' }}>
            <SkeletonBlock width="58%" height="0.95rem" radius="9999px" />
            <SkeletonBlock width="88%" height="0.8rem" radius="9999px" />
            <SkeletonBlock width="42%" height="0.78rem" radius="9999px" />
          </div>
        ))}
      </div>
    </div>
  )
}

export function SettingsSkeleton({ label = 'Cargando ajustes…' }: { label?: string }) {
  return (
    <div className="settings-stage" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="crud-toolbar settings-glass-toolbar" aria-hidden="true">
        <SkeletonBlock width="24rem" height="2.55rem" radius="9999px" />
        <SkeletonBlock width="12rem" height="2.55rem" radius="9999px" />
      </div>
      <div className="settings-clean-table-wrap skeleton-settings-table" aria-hidden="true">
        <div className="skeleton-settings-head">
          <SkeletonBlock width="5.5rem" height="0.68rem" radius="9999px" />
          <SkeletonBlock width="4.2rem" height="0.68rem" radius="9999px" />
          <SkeletonBlock width="3.8rem" height="0.68rem" radius="9999px" />
          <SkeletonBlock width="4.2rem" height="0.68rem" radius="9999px" />
          <SkeletonBlock width="4.2rem" height="0.68rem" radius="9999px" />
          <SkeletonBlock width="5.2rem" height="0.68rem" radius="9999px" />
          <SkeletonBlock width="3.6rem" height="0.68rem" radius="9999px" />
        </div>
        {Array.from({ length: 3 }).map((_, index) => (
          <div key={index} className="skeleton-settings-row">
            <div className="skeleton-settings-app-cell">
              <SkeletonBlock width="0.62rem" height="0.62rem" radius="9999px" />
              <div className="skeleton-stack-xs" style={{ flex: 1 }}>
                <SkeletonBlock width="9.5rem" height="0.88rem" radius="9999px" />
                <SkeletonBlock width="12.5rem" height="0.72rem" radius="9999px" />
              </div>
            </div>
            <SkeletonBlock width="4.2rem" height="1.5rem" radius="9999px" />
            <SkeletonBlock width="4.8rem" height="1.65rem" radius="9999px" />
            <SkeletonBlock width="2.2rem" height="0.88rem" radius="9999px" />
            <SkeletonBlock width="2.2rem" height="0.88rem" radius="9999px" />
            <SkeletonBlock width="5.8rem" height="0.82rem" radius="9999px" />
            <SkeletonBlock width="2rem" height="2rem" radius="9999px" />
          </div>
        ))}
      </div>
    </div>
  )
}

export function AppShellSkeleton({ label = 'Restaurando sesión…' }: { label?: string }) {
  return (
    <div className="app-frame" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="app-bg-image" aria-hidden="true" />
      <header className="app-header" aria-hidden="true">
        <div className="brand-lockup">
          <SkeletonBlock width="2.25rem" height="2.25rem" radius="9999px" />
          <SkeletonBlock width="4.8rem" height="1rem" radius="9999px" />
        </div>
        <div className="header-actions">
          <SkeletonBlock width="3.15rem" height="1.85rem" radius="9999px" />
          <SkeletonBlock width="2.25rem" height="2.25rem" radius="9999px" />
        </div>
      </header>
      <div className="workspace" aria-hidden="true">
        <nav className="primary-nav">
          {Array.from({ length: 5 }).map((_, index) => (
            <SkeletonBlock key={index} width="100%" height="2.8rem" radius="9999px" />
          ))}
          <div className="aside-profile-divider" />
          <SkeletonBlock width="100%" height="2.45rem" radius="9999px" />
          <SkeletonBlock width="100%" height="3.2rem" radius="1.25rem" />
        </nav>
        <main className="main-content">
          <OverviewSkeleton label={label} />
        </main>
      </div>
    </div>
  )
}
