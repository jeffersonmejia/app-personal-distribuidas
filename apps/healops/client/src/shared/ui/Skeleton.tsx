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
            className={`metric-card health-card-skeleton${expressive ? ' health-card-expressive' : ''}`}
            style={expressive && index === 0 ? { flexGrow: 1.55 } : undefined}
          >
            <div className="health-card-top">
              <SkeletonBlock width="1.95rem" height="1.95rem" radius="9999px" />
              <SkeletonBlock width="58%" height="0.82rem" radius="9999px" />
            </div>
            <SkeletonBlock width="46%" height="1.75rem" radius="0.65rem" />
          </div>
        ))}
      </div>
      {charts > 0 && (
        <div className={`chart-grid${charts === 2 ? ' chart-grid-2 overview-expressive-charts' : ''}`} aria-hidden="true">
          {Array.from({ length: charts }).map((_, index) => (
            <div key={index} className="chart-card">
              <SkeletonBlock width="40%" height="0.95rem" radius="9999px" />
              <SkeletonBlock width="100%" height="7.5rem" radius="1rem" />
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

export function ServicesTopologySkeleton({ label = 'Cargando topología…' }: { label?: string }) {
  return (
    <div className="topology-layout topology-layout-full" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="detail-card" aria-hidden="true">
        <SkeletonBlock width="100%" height="26rem" radius="1.45rem" />
      </div>
    </div>
  )
}

export function OverviewSkeleton({ label = 'Cargando información del servicio…' }: { label?: string }) {
  return (
    <div className="page-stack" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="overview-toolbar" aria-hidden="true">
        <SkeletonBlock width="12.5rem" height="2.75rem" radius="9999px" />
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
        <SkeletonBlock width="19.5rem" height="2.8rem" radius="9999px" />
      </div>
      <div className="incident-recent-section" aria-hidden="true">
        <div className="incident-recent-header">
          <div style={{ display: 'grid', gap: '0.35rem' }}>
            <SkeletonBlock width="12rem" height="1.05rem" radius="9999px" />
            <SkeletonBlock width="19rem" height="0.78rem" radius="9999px" />
          </div>
          <div className="incident-recent-controls">
            <SkeletonBlock width="8.2rem" height="2.2rem" radius="9999px" />
            <SkeletonBlock width="5.5rem" height="1.85rem" radius="9999px" />
          </div>
        </div>
        <div style={{ display: 'grid', gap: '0.55rem' }}>
          <SkeletonBlock width="100%" height="1.35rem" radius="0.5rem" />
          <SkeletonBlock width="100%" height="3.2rem" radius="0.95rem" />
          <SkeletonBlock width="100%" height="3.2rem" radius="0.95rem" />
          <SkeletonBlock width="100%" height="3.2rem" radius="0.95rem" />
        </div>
      </div>
    </div>
  )
}

export function ServicesSkeleton({ label = 'Cargando servicios…' }: { label?: string }) {
  return (
    <div className="page-stack" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="overview-toolbar" aria-hidden="true">
        <SkeletonBlock width="21rem" height="2.8rem" radius="9999px" />
        <div className="overview-inline-status">
          <SkeletonBlock width="7.2rem" height="2.5rem" radius="9999px" />
          <SkeletonBlock width="12rem" height="2.8rem" radius="9999px" />
        </div>
      </div>
      <div className="metric-grid" aria-hidden="true">
        {Array.from({ length: 3 }).map((_, index) => (
          <div key={index} className="metric-card health-card-skeleton" style={{ minHeight: '11.5rem' }}>
            <div className="health-card-top">
              <SkeletonBlock width="1.95rem" height="1.95rem" radius="9999px" />
              <SkeletonBlock width="48%" height="0.9rem" radius="9999px" />
              <SkeletonBlock width="4.5rem" height="1.65rem" radius="9999px" />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '0.5rem', marginTop: '0.65rem' }}>
              <SkeletonBlock width="100%" height="3.1rem" radius="0.9rem" />
              <SkeletonBlock width="100%" height="3.1rem" radius="0.9rem" />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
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
    <div className="meta-settings-grid" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="meta-settings-rail" aria-hidden="true">
        <div className="meta-account-hero">
          <SkeletonBlock width="2.4rem" height="2.4rem" radius="9999px" />
          <div style={{ display: 'grid', gap: '0.3rem', flex: 1 }}>
            <SkeletonBlock width="68%" height="0.92rem" radius="9999px" />
            <SkeletonBlock width="52%" height="0.72rem" radius="9999px" />
          </div>
        </div>
        <div className="meta-menu-card" style={{ padding: '0.6rem', gap: '0.45rem' }}>
          <SkeletonBlock width="100%" height="3.1rem" radius="0.95rem" />
          <SkeletonBlock width="100%" height="3.1rem" radius="0.95rem" />
          <SkeletonBlock width="100%" height="3.1rem" radius="0.95rem" />
          <SkeletonBlock width="100%" height="3.1rem" radius="0.95rem" />
        </div>
      </div>
      <div className="meta-settings-content" aria-hidden="true">
        <OverviewSectionSkeleton cards={3} charts={0} label={label} />
        <SkeletonBlock width="100%" height="2.75rem" radius="9999px" />
        <div className="metric-grid">
          <div className="metric-card health-card-skeleton" style={{ minHeight: '8.5rem' }}>
            <SkeletonBlock width="52%" height="1.05rem" radius="9999px" />
            <SkeletonBlock width="78%" height="0.82rem" radius="9999px" />
          </div>
          <div className="metric-card health-card-skeleton" style={{ minHeight: '8.5rem' }}>
            <SkeletonBlock width="52%" height="1.05rem" radius="9999px" />
            <SkeletonBlock width="78%" height="0.82rem" radius="9999px" />
          </div>
        </div>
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
