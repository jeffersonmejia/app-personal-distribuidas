import { SfIcon } from '../../../shared/ui/SfIcon'
import type { ColabWslStatus } from './trainingHelpers'

interface ColabSetupWizardProps {
  wizardStep: 1 | 2 | 3
  error: string
  colabStatus: ColabWslStatus | null
  colabBusy: boolean
  colabAuthStarted: boolean
  colabAuthUrl: string | null
  popupBlocked: boolean
  installProgress: number
  installDetail: string
  installLogs: string[]
  onnxReady: boolean
  onRunPhasedInstall: () => void
  onRefreshColabStatus: () => void
  onRunColabAuth: () => void
  onTriggerColabRun: () => void
  onRunColabRevoke: () => void
  onClose: () => void
}

export function ColabSetupWizard({
  wizardStep,
  error,
  colabStatus,
  colabBusy,
  colabAuthStarted,
  colabAuthUrl,
  popupBlocked,
  installProgress,
  installDetail,
  installLogs,
  onnxReady,
  onRunPhasedInstall,
  onRefreshColabStatus,
  onRunColabAuth,
  onTriggerColabRun,
  onRunColabRevoke,
  onClose,
}: ColabSetupWizardProps) {
  return (
    <section className="setup-stage" aria-label="Asistente de Colab WSL">
      <div className="setup-card">
        <div className="setup-dots" aria-label={`Paso ${wizardStep} de 3`}>
          {[1, 2, 3].map((n) => (
            <span
              key={n}
              className={`setup-dot${wizardStep === n ? ' is-current' : wizardStep > n ? ' is-done' : ''}`}
            />
          ))}
        </div>

        {error && <div className="notice notice-error setup-notice">{error}</div>}

        <div className="setup-split">
          <div className="setup-intro">
            <div className="setup-orb" aria-hidden="true">
              <SfIcon name={wizardStep === 1 ? 'server' : wizardStep === 2 ? 'lock' : 'checkmarkCircle'} size={28} />
            </div>
            <h2 className="setup-title">
              {wizardStep === 1
                ? 'Preparar Ubuntu WSL'
                : wizardStep === 2
                  ? 'Autorizar Google Colab'
                  : 'Colab listo'}
            </h2>
            <p className="setup-subtitle">
              {wizardStep === 1
                ? 'Instala automáticamente las herramientas necesarias dentro de tu Ubuntu WSL.'
                : wizardStep === 2
                  ? 'Aprueba el acceso oficial de Google Colab. Tus credenciales se quedan solo en tu Ubuntu WSL.'
                  : 'El servidor ya puede entrenar automáticamente según tu horario.'}
            </p>
          </div>

          <div className="setup-panel">
            {wizardStep === 1 && (
              <>
                <ol className="setup-phase-list">
                  {[
                    { label: 'Ubuntu WSL', ok: colabStatus?.ubuntuInstalled },
                    { label: 'uv', ok: colabStatus?.uvInstalled },
                    { label: 'Colab CLI', ok: colabStatus?.colabInstalled },
                    { label: 'Google Cloud CLI', ok: colabStatus?.gcloudInstalled },
                  ].map((dep) => (
                    <li key={dep.label} className="setup-phase-row">
                      <span className={`traffic-dot tone-${dep.ok ? 'green' : 'gray'}`} aria-hidden="true" />
                      <span className="setup-phase-name">{dep.label}</span>
                      <span className="setup-phase-step">{dep.ok ? 'Listo' : 'Pendiente'}</span>
                    </li>
                  ))}
                </ol>

                {colabStatus && !colabStatus.wslAvailable && (
                  <p className="incident-ios-note">
                    Activa Subsistema de Windows para Linux en Características de Windows, reinicia tu equipo y vuelve a comprobar.
                  </p>
                )}

                {colabStatus && colabStatus.wslAvailable && !colabStatus.ubuntuInstalled && (
                  <p className="incident-ios-note">
                    Abre la app Ubuntu desde el menú Inicio una primera vez para crear tu usuario y registrarla en WSL, luego pulsa Volver a comprobar.
                  </p>
                )}

                {(colabBusy || installProgress > 0) && (
                  <div className="win-progress-wrap">
                    <div className="win-progress-head">
                      <span>{installDetail || 'Instalando…'}</span>
                      <strong>{installProgress}%</strong>
                    </div>
                    <div className="win-progress-track" role="progressbar" aria-valuenow={installProgress} aria-valuemin={0} aria-valuemax={100}>
                      <div className="win-progress-fill" style={{ width: `${installProgress}%` }} />
                    </div>
                    {installLogs.length > 0 && (
                      <ul className="win-progress-logs">
                        {installLogs.map((line, i) => (
                          <li key={i}>{line}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                <div className="setup-actions">
                  {colabStatus?.ubuntuInstalled ? (
                    <button
                      type="button"
                      className="button button-primary setup-primary-btn"
                      disabled={colabBusy}
                      onClick={onRunPhasedInstall}
                    >
                      {colabBusy ? 'Instalando…' : 'Instalar dependencias'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="button button-primary setup-primary-btn"
                      disabled={colabBusy}
                      onClick={onRefreshColabStatus}
                    >
                      {colabStatus === null ? 'Comprobando entorno…' : 'Volver a comprobar'}
                    </button>
                  )}
                  {onnxReady && (
                    <button type="button" className="setup-text-btn" disabled={colabBusy} onClick={onClose}>
                      Volver al modelo
                    </button>
                  )}
                </div>
              </>
            )}

            {wizardStep === 2 && (
              <div className="setup-actions">
                <button
                  type="button"
                  className="button button-primary setup-primary-btn"
                  disabled={colabBusy}
                  onClick={onRunColabAuth}
                >
                  {colabBusy ? 'Abriendo Google…' : 'Autorizar con Google'}
                </button>
                {popupBlocked && (
                  <p className="incident-ios-note">
                    Tu navegador bloqueó la ventana emergente. Habilita los popups en el ícono a la derecha de la barra de direcciones o usa el botón de abajo.
                  </p>
                )}
                {colabAuthStarted && colabAuthUrl && (
                  <a
                    href={colabAuthUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="button button-secondary setup-secondary-btn"
                  >
                    Abrir pestaña de Google
                  </a>
                )}
                {colabAuthStarted && (
                  <p className="incident-ios-note">Esperando confirmación de Google…</p>
                )}
                {onnxReady && (
                  <button type="button" className="setup-text-btn" disabled={colabBusy} onClick={onClose}>
                    Volver al modelo
                  </button>
                )}
              </div>
            )}

            {wizardStep === 3 && (
              <div className="setup-actions">
                <button
                  type="button"
                  className="button button-primary setup-primary-btn"
                  disabled={colabBusy}
                  onClick={onTriggerColabRun}
                >
                  {colabBusy ? 'Iniciando…' : 'Entrenar en Colab ahora'}
                </button>
                <button
                  type="button"
                  className="setup-text-btn"
                  disabled={colabBusy}
                  onClick={onClose}
                >
                  Finalizar
                </button>
                <button
                  type="button"
                  className="setup-text-btn"
                  disabled={colabBusy}
                  onClick={onRunColabRevoke}
                >
                  Revocar acceso de Google
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
