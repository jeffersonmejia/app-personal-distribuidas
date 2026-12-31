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
  cards = 3,
  withForm = true,
  label = 'Cargando perfil…',
}: {
  cards?: number
  withForm?: boolean
  label?: string
}) {
  return (
    <div className="page-stack" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="metric-grid" aria-hidden="true">
        {Array.from({ length: cards }).map((_, index) => (
          <div key={index} className="metric-card health-card-skeleton">
            <div className="health-card-top">
              <SkeletonBlock width="1.95rem" height="1.95rem" radius="9999px" />
              <SkeletonBlock width="52%" height="0.82rem" radius="9999px" />
            </div>
            <SkeletonBlock width="62%" height="1.45rem" radius="0.65rem" />
          </div>
        ))}
      </div>
      {withForm && (
        <div className="detail-card" aria-hidden="true">
          <div className="form-grid">
            <SkeletonBlock width="100%" height="3.1rem" radius="9999px" />
            <SkeletonBlock width="100%" height="3.1rem" radius="9999px" />
          </div>
          <SkeletonBlock width="9.5rem" height="2.65rem" radius="9999px" />
        </div>
      )}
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

export function TrainingSkeleton({ label = 'Preparando entrenamiento…' }: { label?: string }) {
  return (
    <div className="setup-stage" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="setup-card setup-card-wide" aria-hidden="true">
        <div className="setup-dots">
          <SkeletonBlock width="0.48rem" height="0.48rem" radius="9999px" />
          <SkeletonBlock width="0.48rem" height="0.48rem" radius="9999px" />
          <SkeletonBlock width="0.48rem" height="0.48rem" radius="9999px" />
          <SkeletonBlock width="0.48rem" height="0.48rem" radius="9999px" />
          <SkeletonBlock width="1.75rem" height="0.48rem" radius="9999px" />
        </div>
        <div className="training-perf-stage">
          <div className="training-perf-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
              <SkeletonBlock width="3rem" height="3rem" radius="9999px" />
              <div style={{ display: 'grid', gap: '0.35rem' }}>
                <SkeletonBlock width="13rem" height="1.4rem" radius="0.5rem" />
                <SkeletonBlock width="18rem" height="0.82rem" radius="9999px" />
              </div>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <SkeletonBlock width="7.2rem" height="1.8rem" radius="9999px" />
              <SkeletonBlock width="7.5rem" height="1.8rem" radius="9999px" />
            </div>
          </div>
          <div className="training-visual-split">
            <div className="training-bars-panel">
              <SkeletonBlock width="5rem" height="0.85rem" radius="9999px" />
              <SkeletonBlock width="100%" height="2.4rem" radius="0.75rem" />
              <SkeletonBlock width="100%" height="2.4rem" radius="0.75rem" />
            </div>
            <div className="training-cm-panel">
              <SkeletonBlock width="8.5rem" height="0.85rem" radius="9999px" />
              <SkeletonBlock width="100%" height="6.2rem" radius="0.85rem" />
            </div>
          </div>
        </div>
      </div>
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
