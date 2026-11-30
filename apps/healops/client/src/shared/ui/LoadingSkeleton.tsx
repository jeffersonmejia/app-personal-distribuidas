import './loading-skeleton.css'

export function LoadingSkeleton({ section = false, layout = 'panel' }: { section?: boolean; layout?: 'panel' | 'dashboard' | 'recovery' | 'services' | 'network' }) {
  const count = layout === 'recovery' ? 4 : section || layout !== 'panel' ? 3 : 1
  return <div className={`loading-skeleton ${section ? 'loading-section' : ''} loading-${layout}`} role="status" aria-label={section ? 'Cargando sección' : 'Cargando datos'}>
    <span className="sr-only">Cargando…</span>
    {section && <div className="skeleton-heading" aria-hidden="true"><span /><span /></div>}
    {(layout === 'recovery' || layout === 'network') && <div className="skeleton-summary" aria-hidden="true">{[0, 1, 2].map(index => <div className="skeleton-card" key={index}><span className="skeleton-title" /><span className="skeleton-value" /></div>)}</div>}
    <div className="skeleton-grid" aria-hidden="true">{Array.from({ length: count }, (_, index) => <div className="skeleton-card" key={index}><span className="skeleton-title" /><span className="skeleton-value" /><div className="skeleton-bars"><span /><span /><span /></div></div>)}</div>
  </div>
}
