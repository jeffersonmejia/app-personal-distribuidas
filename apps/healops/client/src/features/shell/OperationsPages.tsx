import { SystemIcon } from '../../shared/ui/SystemIcon'
export { SecurityPage } from '../security/SecurityPage'

const stages = [
  { title: 'Monitoreo', icon: 'eye', status: 'Activo' },
  { title: 'Dependencias', icon: 'workflow', status: 'Activo' },
  { title: 'Alertas', icon: 'bell', status: 'Activo' },
  { title: 'Recuperación automática', icon: 'lock', status: 'Desactivada' },
] as const

export function RecoveryOverviewPage() {
  return <div className="page-stack operations-page">
    <header className="page-heading"><h2>Autorrecuperación</h2></header>
    <div className="recovery-stages">{stages.map(stage => <section className="operation-card recovery-stage" key={stage.title}><span className="operation-icon"><SystemIcon name={stage.icon} size={25} /></span><h3>{stage.title}</h3><span className={`recovery-stage-label${stage.status === 'Activo' ? ' stage-active' : ''}`}>{stage.status}</span></section>)}</div>
  </div>
}
