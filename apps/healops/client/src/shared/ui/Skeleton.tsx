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
