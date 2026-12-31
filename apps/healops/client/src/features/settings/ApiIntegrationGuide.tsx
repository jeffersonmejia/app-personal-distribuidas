import { useMemo, useState } from 'react'
import { IosSelect } from '../../shared/ui/IosSelect'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'

type TutorialStep = 1 | 2 | 3 | 4
type StackKey = 'springboot' | 'quarkus' | 'node' | 'python' | 'rust'

const STEP_NUMBERS: TutorialStep[] = [1, 2, 3, 4]

function buildStackSnippet(stack: StackKey, serviceKey: string, port: string): { file: string; code: string } {
  const safeKey = serviceKey.trim() || 'pagos-api'
  const safePort = port.trim() || '8081'

  switch (stack) {
    case 'springboot':
      return {
        file: 'application.yml',
        code: `server:
  port: ${safePort}

spring:
  application:
    name: ${safeKey}

management:
  endpoints:
    web:
      exposure:
        include: health,prometheus
  metrics:
    tags:
      application: ${safeKey}`,
      }
    case 'quarkus':
      return {
        file: 'application.properties',
        code: `quarkus.application.name=${safeKey}
quarkus.http.port=${safePort}
quarkus.http.non-application-root-path=/actuator
quarkus.smallrye-health.root-path=health
quarkus.micrometer.export.prometheus.path=/actuator/prometheus`,
      }
    case 'node':
      return {
        file: 'metrics.ts',
        code: `import express from 'express'
import client from 'prom-client'

const app = express()
const register = new client.Registry()
register.setDefaultLabels({ application: '${safeKey}' })
client.collectDefaultMetrics({ register })

app.get('/health', (_req, res) => res.json({ status: 'UP' }))
app.get('/metrics', async (_req, res) => {
  res.set('Content-Type', register.contentType)
  res.end(await register.metrics())
})

app.listen(${safePort})`,
      }
    case 'python':
      return {
        file: 'main.py',
        code: `from fastapi import FastAPI
from prometheus_fastapi_instrumentator import Instrumentator

app = FastAPI(title="${safeKey}")
Instrumentator().instrument(app).expose(app, endpoint="/metrics")

@app.get("/health")
def health():
    return {"status": "UP"}`,
      }
    case 'rust':
      return {
        file: 'main.rs',
        code: `let handle = metrics_exporter_prometheus::PrometheusBuilder::new()
    .add_global_label("application", "${safeKey}")
    .install_recorder()?;

let app = Router::new()
    .route("/health", get(|| async { "UP" }))
    .route("/metrics", get(move || async move { handle.render() }));`,
      }
  }
}

function CopyIconButton({ text, ariaLabel = 'Copiar' }: { text: string; ariaLabel?: string }) {
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
    }
  }

  return (
    <button
      type="button"
      className={`tutorial-copy-icon-btn${copied ? ' is-copied' : ''}`}
      onClick={() => void handleCopy()}
      aria-label={copied ? 'Copiado' : ariaLabel}
      title={copied ? 'Copiado' : 'Copiar'}
    >
      <SfIcon name={copied ? 'checkmark' : 'copy'} size={15} />
      <span>{copied ? 'Copiado' : 'Copiar'}</span>
    </button>
  )
}

export function ApiIntegrationGuide({ onStartCreateApp, isAdmin }: { onStartCreateApp: () => void; isAdmin: boolean }) {
  const [step, setStep] = useState<TutorialStep>(1)
  const [direction, setDirection] = useState<'forward' | 'back'>('forward')
  const [stack, setStack] = useState<StackKey>('springboot')
  const [serviceKey, setServiceKey] = useState('pagos-api')
  const [port, setPort] = useState('8081')
  const [promUrl, setPromUrl] = useState('http://127.0.0.1:9090')

  const goToStep = (next: TutorialStep) => {
    setDirection(next >= step ? 'forward' : 'back')
    setStep(next)
  }

  const safeKey = serviceKey.trim() || 'pagos-api'
  const safePort = port.trim() || '8081'
  const safeProm = promUrl.trim() || 'http://127.0.0.1:9090'
  const healthPath = stack === 'springboot' || stack === 'quarkus' ? '/actuator/health' : '/health'
  const metricsPath = stack === 'springboot' || stack === 'quarkus' ? '/actuator/prometheus' : '/metrics'

  const stackSnippet = useMemo(() => buildStackSnippet(stack, safeKey, safePort), [stack, safeKey, safePort])

  const prometheusSnippet = useMemo(
    () => `scrape_configs:
  - job_name: ${safeKey}
    metrics_path: ${metricsPath}
    scrape_interval: 5s
    static_configs:
      - targets: ['host.docker.internal:${safePort}']
        labels:
          application: ${safeKey}`,
    [safeKey, metricsPath, safePort],
  )

  const verifyUrl = `http://127.0.0.1:${safePort}${metricsPath}`

  const registerPayload = useMemo(
    () => JSON.stringify(
      {
        slug: safeKey,
        name: safeKey.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
        environment: 'LOCAL',
        prometheusBaseUrl: safeProm,
        scrapeIntervalSeconds: 60,
        services: [
          {
            serviceKey: safeKey,
            displayName: safeKey,
            kind: 'SERVICE',
            baseUrl: `http://127.0.0.1:${safePort}`,
            healthPath,
            metricsPath,
            dependsOn: [],
          },
        ],
      },
      null,
      2,
    ),
    [safeKey, safeProm, safePort, healthPath, metricsPath],
  )

  const requiredEndpoints: Array<{ method: string; path: string; title: string; detail: string; icon: SfIconName }> = [
    {
      method: 'GET',
      path: healthPath,
      title: 'Salud del servicio',
      detail: 'Responde HTTP 200 cuando el servicio está disponible.',
      icon: 'checkmarkCircle',
    },
    {
      method: 'GET',
      path: metricsPath,
      title: 'Métricas Prometheus',
      detail: `Publica CPU, memoria, latencia p95 y errores 5xx con application="${safeKey}".`,
      icon: 'waveform',
    },
  ]

  const stepMeta: Record<TutorialStep, { icon: SfIconName; title: string; subtitle: string }> = {
    1: {
      icon: 'cpu',
      title: 'Define tu servicio',
      subtitle: 'Indica la tecnología y el puerto para preparar tu integración.',
    },
    2: {
      icon: 'waveform',
      title: 'Expón tus endpoints',
      subtitle: 'HealOps solo requiere salud y métricas Prometheus en tu servicio.',
    },
    3: {
      icon: 'bolt',
      title: 'Conecta Prometheus',
      subtitle: 'Agrega este bloque a tu configuración y recarga el recolector.',
    },
    4: {
      icon: 'checkmarkCircle',
      title: 'Listo para registrar',
      subtitle: 'Registra tu aplicación ahora o envía este contrato por API.',
    },
  }
  const activeMeta = stepMeta[step]

  return (
    <div className="api-setup-stage">
      <section className="api-setup-card" aria-label="Asistente de integración API">
        <div className="api-setup-topbar">
          {step > 1 ? (
            <button
              type="button"
              className="api-setup-back"
              onClick={() => goToStep((step - 1) as TutorialStep)}
            >
              <SfIcon name="chevronLeft" size={14} />
              <span>Atrás</span>
            </button>
          ) : (
            <span className="api-setup-topbar-spacer" aria-hidden="true" />
          )}
        </div>

        <div
          key={step}
          className={`api-setup-slide ${direction === 'forward' ? 'is-forward' : 'is-back'}`}
        >
          <header className="api-setup-hero">
            <span className="api-setup-orb" aria-hidden="true">
              <SfIcon name={activeMeta.icon} size={22} />
            </span>
            <div className="api-setup-hero-text">
              <h3>{activeMeta.title}</h3>
              <p>{activeMeta.subtitle}</p>
            </div>
          </header>

          <div className="api-setup-content">
            {step === 1 && (
              <div className="tutorial-minimal-grid">
                <div className="form-field">
                  <label htmlFor="tut-stack">Tecnología</label>
                  <IosSelect
                    id="tut-stack"
                    ariaLabel="Tecnología"
                    icon="cpu"
                    fullWidth
                    value={stack}
                    options={[
                      { value: 'springboot' as const, label: 'Java / Spring Boot' },
                      { value: 'quarkus' as const, label: 'Java / Quarkus' },
                      { value: 'node' as const, label: 'Node.js / Express' },
                      { value: 'python' as const, label: 'Python / FastAPI' },
                      { value: 'rust' as const, label: 'Rust / Axum' },
                    ]}
                    onChange={setStack}
                  />
                </div>

                <div className="form-field">
                  <label htmlFor="tut-key">Nombre del servicio</label>
                  <input
                    id="tut-key"
                    type="text"
                    value={serviceKey}
                    onChange={(e) => setServiceKey(e.target.value)}
                    placeholder="pagos-api"
                  />
                </div>

                <div className="form-field">
                  <label htmlFor="tut-port">Puerto</label>
                  <input
                    id="tut-port"
                    type="text"
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                    placeholder="8081"
                  />
                </div>

                <div className="form-field">
                  <label htmlFor="tut-prom">URL de Prometheus</label>
                  <input
                    id="tut-prom"
                    type="url"
                    value={promUrl}
                    onChange={(e) => setPromUrl(e.target.value)}
                    placeholder="http://127.0.0.1:9090"
                  />
                </div>
              </div>
            )}

            {step === 2 && (
              <>
                <div className="tutorial-endpoint-cards">
                  {requiredEndpoints.map((ep) => (
                    <article key={ep.path} className="metric-card health-card health-tone-accent tutorial-theme-card">
                      <div className="health-card-top">
                        <span className="health-icon-badge" aria-hidden="true">
                          <SfIcon name={ep.icon} size={15} />
                        </span>
                        <p>{ep.title}</p>
                        <span className="status-traffic-pill service-node-pill">
                          <span>{ep.method}</span>
                        </span>
                      </div>
                      <div className="tutorial-theme-card-path">
                        <code>{ep.path}</code>
                        <CopyIconButton text={`http://127.0.0.1:${safePort}${ep.path}`} ariaLabel={`Copiar ${ep.path}`} />
                      </div>
                      <p className="tutorial-theme-card-desc">{ep.detail}</p>
                    </article>
                  ))}
                </div>

                <div className="tutorial-code-box">
                  <div className="tutorial-code-head">
                    <span className="tutorial-code-file">{stackSnippet.file}</span>
                    <CopyIconButton text={stackSnippet.code} ariaLabel={`Copiar ${stackSnippet.file}`} />
                  </div>
                  <pre className="api-code-block tutorial-code-pre"><code>{stackSnippet.code}</code></pre>
                </div>
              </>
            )}

            {step === 3 && (
              <>
                <div className="tutorial-code-box">
                  <div className="tutorial-code-head">
                    <span className="tutorial-code-file">prometheus.yml</span>
                    <CopyIconButton text={prometheusSnippet} ariaLabel="Copiar configuración de Prometheus" />
                  </div>
                  <pre className="api-code-block tutorial-code-pre"><code>{prometheusSnippet}</code></pre>
                </div>

                <div className="metric-card health-card health-tone-accent tutorial-theme-card">
                  <div className="health-card-top">
                    <span className="health-icon-badge" aria-hidden="true">
                      <SfIcon name="checkmarkCircle" size={15} />
                    </span>
                    <p>Comprueba tus métricas</p>
                  </div>
                  <div className="tutorial-theme-card-path">
                    <code>{verifyUrl}</code>
                    <CopyIconButton text={verifyUrl} ariaLabel="Copiar URL de verificación" />
                  </div>
                </div>
              </>
            )}

            {step === 4 && (
              <div className="tutorial-code-box">
                <div className="tutorial-code-head">
                  <span className="tutorial-code-file">POST /api/v1/applications</span>
                  <CopyIconButton text={registerPayload} ariaLabel="Copiar JSON de registro" />
                </div>
                <pre className="api-code-block tutorial-code-pre"><code>{registerPayload}</code></pre>
              </div>
            )}
          </div>
        </div>

        <footer className="api-setup-footer">
          {step < 4 ? (
            <button
              type="button"
              className="button button-primary api-setup-cta"
              onClick={() => goToStep((step + 1) as TutorialStep)}
            >
              Continuar
            </button>
          ) : isAdmin ? (
            <button
              type="button"
              className="button button-primary api-setup-cta"
              onClick={onStartCreateApp}
            >
              Finalizar registro
            </button>
          ) : null}

          <div className="api-setup-dots" aria-label={`Paso ${step} de ${STEP_NUMBERS.length}`}>
            {STEP_NUMBERS.map((n) => (
              <span
                key={n}
                className={`api-setup-dot${n === step ? ' is-current' : ''}`}
                aria-hidden="true"
              />
            ))}
          </div>
        </footer>
      </section>
    </div>
  )
}
