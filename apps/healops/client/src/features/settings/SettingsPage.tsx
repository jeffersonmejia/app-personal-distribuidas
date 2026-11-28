import { useAuth } from '../auth/AuthContext'

export function SettingsPage() {
  const { session } = useAuth()
  return <div className="page-stack">
    <div className="page-heading"><div><p className="eyebrow">Cuenta y configuración</p><h2>Ajustes</h2><p>Disponibilidad según contratos HealOps publicados.</p></div></div>
    <section className="detail-card"><h3>Cuenta actual</h3><dl className="account-facts">
      <div><dt>Usuario</dt><dd>{session?.username}</dd></div><div><dt>Rol</dt><dd>{session?.role}</dd></div><div><dt>Identificador</dt><dd><code>{session?.userId}</code></dd></div>
    </dl></section>
    <section className="settings-grid">
      <article className="unavailable-card"><span className="availability">No disponible</span><h3>Administración de usuarios</h3><p>El contrato permite crear y desactivar cuentas, pero no consultar la lista; no se puede mostrar una administración completa.</p><small>Requiere una operación GET de listado publicada.</small></article>
      <article className="unavailable-card"><span className="availability">No disponible</span><h3>Políticas</h3><p>El contrato de políticas y su auditoría todavía no está publicado.</p></article>
      <article className="unavailable-card"><span className="availability">No disponible</span><h3>Evaluaciones</h3><p>No hay contrato de ejecución/seguimiento de evaluaciones ni de límites configurables.</p></article>
    </section>
  </div>
}
