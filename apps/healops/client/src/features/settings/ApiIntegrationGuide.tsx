import { useMemo, useState } from 'react'
import { IosSelect } from '../../shared/ui/IosSelect'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'

type TutorialStep = 1 | 2 | 3 | 4
type StackKey = 'springboot' | 'quarkus' | 'node' | 'python' | 'rust'
type MethodFilter = 'ALL' | 'GET' | 'POST' | 'PUT' | 'DELETE'

interface ApiEndpointDoc {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE'
  path: string
  auth: string
  summary: string
  headers: string[]
  exampleBody?: string
}

const TUTORIAL_STEPS: Array<{ step: TutorialStep; title: string; subtitle: string; icon: SfIconName }> = [
  { step: 1, title: 'Define tu servicio', subtitle: 'Tecnología y puerto', icon: 'sliders' },
  { step: 2, title: 'Salud y métricas', subtitle: 'Código listo para copiar', icon: 'waveform' },
  { step: 3, title: 'Conecta Prometheus', subtitle: 'Recolección automática', icon: 'server' },
  { step: 4, title: 'Registra en HealOps', subtitle: 'Alta y endpoints REST', icon: 'checkmarkCircle' },
]

const API_ENDPOINTS: ApiEndpointDoc[] = [
  {
    method: 'POST',
    path: '/api/v1/auth/login',
    auth: 'Público + CSRF',
    summary: 'Autentica un usuario y devuelve accessToken en memoria.',
    headers: ['Content-Type: application/json', 'X-CSRF-TOKEN: <token>'],
    exampleBody: '{\n  "username": "admin",\n  "password": "********"\n}',
  },
  {
    method: 'GET',
    path: '/api/v1/auth/csrf',
    auth: 'Público',
    summary: 'Emite el token CSRF requerido para solicitudes de escritura.',
    headers: ['Accept: application/json'],
  },
  {
    method: 'GET',
    path: '/api/v1/applications',
    auth: 'Bearer',
    summary: 'Lista todas las aplicaciones supervisadas y su estado.',
    headers: ['Authorization: Bearer <accessToken>'],
  },
  {
    method: 'POST',
    path: '/api/v1/applications',
    auth: 'Admin + CSRF',
    summary: 'Registra una aplicación con Prometheus, servicios y umbrales.',
    headers: ['Authorization: Bearer <accessToken>', 'X-CSRF-TOKEN: <token>', 'Content-Type: application/json'],
    exampleBody: '{\n  "slug": "pagos-app",\n  "name": "Pagos",\n  "environment": "LOCAL",\n  "prometheusBaseUrl": "http://127.0.0.1:9090"\n}',
  },
  {
    method: 'GET',
    path: '/api/v1/observability/topology',
    auth: 'Bearer',
    summary: 'Devuelve nodos supervisados, métricas en vivo y dependencias.',
    headers: ['Authorization: Bearer <accessToken>'],
  },
  {
    method: 'POST',
    path: '/api/v1/services/{id}/actions',
    auth: 'Admin + CSRF',
    summary: 'Ejecuta START, RESTART o STOP sobre un servicio supervisado.',
    headers: ['Authorization: Bearer <accessToken>', 'X-CSRF-TOKEN: <token>', 'Content-Type: application/json'],
    exampleBody: '{\n  "action": "RESTART"\n}',
  },
  {
    method: 'POST',
    path: '/api/v1/rules/evaluate',
    auth: 'Bearer + CSRF',
    summary: 'Evalúa una muestra contra el motor determinista de reglas.',
    headers: ['Authorization: Bearer <accessToken>', 'X-CSRF-TOKEN: <token>', 'Content-Type: application/json'],
  },
  {
    method: 'GET',
    path: '/api/v1/incidents',
    auth: 'Bearer',
    summary: 'Consulta incidentes deduplicados con severidad y cronología.',
    headers: ['Authorization: Bearer <accessToken>'],
  },
]

const EXPECTED_METRICS: Array<{
  name: string
  label: string
  type: 'Gauge' | 'Counter' | 'Histogram'
  icon: SfIconName
  detail: string
}> = [
  {
    name: 'up{job="<servicio>"}',
    label: 'Disponibilidad del servicio',
    type: 'Gauge',
    icon: 'checkmarkCircle',
    detail: '1 marca el servicio Saludable y 0 dispara incidente crítico y notificación.',
  },
  {
    name: 'http_server_requests_seconds_count',
    label: 'Tráfico y errores 5xx',
    type: 'Counter',
    icon: 'waveform',
    detail: 'Calcula solicitudes por segundo y tasa de errores internos del servidor.',
  },
  {
    name: 'http_server_requests_seconds_bucket',
    label: 'Latencia percentil p95',
    type: 'Histogram',
    icon: 'clock',
    detail: 'Permite calcular percentiles reales de respuesta y detectar degradación temprana.',
  },
  {
    name: 'process_cpu_usage / jvm_memory_used_bytes',
    label: 'CPU y memoria',
    type: 'Gauge',
    icon: 'cpu',
    detail: 'Alimenta los indicadores de recursos y las estimaciones de capacidad del servicio.',
  },
]

function buildStackSnippet(stack: StackKey, serviceKey: string, port: string): { file: string; lang: string; code: string } {
  const safeKey = serviceKey.trim() || 'pagos-api'
  const safePort = port.trim() || '8081'

  switch (stack) {
    case 'springboot':
      return {
        file: 'application.yml',
        lang: 'Spring Boot',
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
      application: ${safeKey}
    distribution:
      percentiles-histogram:
        http.server.requests: true`,
      }
    case 'quarkus':
      return {
        file: 'application.properties',
        lang: 'Quarkus',
        code: `quarkus.application.name=${safeKey}
quarkus.http.port=${safePort}
quarkus.http.host-validation.allowed-hosts=localhost,127.0.0.1,host.docker.internal
quarkus.http.non-application-root-path=/actuator
quarkus.smallrye-health.root-path=health
quarkus.micrometer.export.prometheus.path=/actuator/prometheus`,
      }
    case 'node':
      return {
        file: 'metrics.ts',
        lang: 'Node.js',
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
        lang: 'FastAPI',
        code: `from fastapi import FastAPI
from prometheus_fastapi_instrumentator import Instrumentator

app = FastAPI(title="${safeKey}")
Instrumentator().instrument(app).expose(app, endpoint="/metrics")

@app.get("/health")
def health():
    return {"status": "UP", "service": "${safeKey}"}`,
      }
    case 'rust':
      return {
        file: 'main.rs',
        lang: 'Rust / Axum',
        code: `use axum::{routing::get, Json, Router};
use serde_json::json;

let handle = metrics_exporter_prometheus::PrometheusBuilder::new()
    .add_global_label("application", "${safeKey}")
    .install_recorder()?;

let app = Router::new()
    .route("/health", get(|| async { Json(json!({ "status": "UP" })) }))
    .route("/metrics", get(move || async move { handle.render() }));`,
      }
  }
}

function CopyButton({ text, label = 'Copiar' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }

  return (
    <button type="button" className="button button-secondary api-copy-btn" onClick={() => void handleCopy()}>
      <SfIcon name={copied ? 'checkmark' : 'copy'} size={13} />
      <span>{copied ? 'Copiado' : label}</span>
    </button>
  )
}

export function ApiIntegrationGuide({ onStartCreateApp, isAdmin }: { onStartCreateApp: () => void; isAdmin: boolean }) {
  const [step, setStep] = useState<TutorialStep>(1)
  const [stack, setStack] = useState<StackKey>('springboot')
  const [serviceKey, setServiceKey] = useState('pagos-api')
  const [port, setPort] = useState('8081')
  const [promUrl, setPromUrl] = useState('http://127.0.0.1:9090')
  const [methodFilter, setMethodFilter] = useState<MethodFilter>('ALL')
  const [expandedEndpoint, setExpandedEndpoint] = useState<string | null>(null)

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

  const filteredEndpoints = useMemo(
    () => (methodFilter === 'ALL' ? API_ENDPOINTS : API_ENDPOINTS.filter((e) => e.method === methodFilter)),
    [methodFilter],
  )

  return (
    <div className="page-stack">
      <section className="fire-diagnosis-card tutorial-stepper-shell" aria-label="Progreso del tutorial de integración">
        <div className="matched-rule-header">
          <div>
            <h3>Guía paso a paso para conectar tu servicio</h3>
            <p className="fire-diagnosis-source">
              Paso {step} de {TUTORIAL_STEPS.length} — configura tus datos una vez y copia cada bloque listo para usar.
            </p>
          </div>
          {isAdmin && (
            <button type="button" className="button button-primary profile-save-btn" onClick={onStartCreateApp}>
              <SfIcon name="plus" size={14} />
              <span>Registrar aplicación</span>
            </button>
          )}
        </div>

        <div className="tutorial-stepper" role="tablist" aria-label="Pasos de integración">
          {TUTORIAL_STEPS.map((item) => {
            const isCurrent = item.step === step
            const isDone = item.step < step
            return (
              <button
                key={item.step}
                type="button"
                role="tab"
                aria-selected={isCurrent}
                className={`tutorial-step-btn${isCurrent ? ' is-active' : ''}${isDone ? ' is-done' : ''}`}
                onClick={() => setStep(item.step)}
              >
                <span className="tutorial-step-badge" aria-hidden="true">
                  {isDone ? <SfIcon name="checkmark" size={13} /> : item.step}
                </span>
                <span className="tutorial-step-copy">
                  <strong>{item.title}</strong>
                  <small>{item.subtitle}</small>
                </span>
              </button>
            )
          })}
        </div>
      </section>

      {step === 1 && (
        <section className="fire-diagnosis-card tutorial-step-card section-fade-in">
          <div className="fire-chart-head">
            <span className="health-icon-badge" aria-hidden="true"><SfIcon name="sliders" size={15} /></span>
            <div>
              <h4>Paso 1. Indica cómo corre tu servicio</h4>
              <span className="fire-chart-sub">
                HealOps no requiere agentes propietarios: solo necesita saber en qué puerto corre tu servicio y dónde está tu Prometheus.
              </span>
            </div>
          </div>

          <div className="form-grid">
            <div className="form-field">
              <label htmlFor="tut-stack">Tecnología del servicio</label>
              <IosSelect
                id="tut-stack"
                ariaLabel="Tecnología del servicio"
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
              <small className="field-hint">Adaptará el archivo de configuración del Paso 2.</small>
            </div>

            <div className="form-field">
              <label htmlFor="tut-key">Identificador del servicio</label>
              <input
                id="tut-key"
                type="text"
                value={serviceKey}
                onChange={(e) => setServiceKey(e.target.value)}
                placeholder="pagos-api"
              />
              <small className="field-hint">Se usará como etiqueta <code>application</code> en Prometheus.</small>
            </div>

            <div className="form-field">
              <label htmlFor="tut-port">Puerto HTTP local</label>
              <input
                id="tut-port"
                type="text"
                value={port}
                onChange={(e) => setPort(e.target.value)}
                placeholder="8081"
              />
              <small className="field-hint">Puerto donde escucha tu API (ej. 8081).</small>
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
              <small className="field-hint">Dirección donde HealOps consultará tus métricas.</small>
            </div>
          </div>

          <div className="fire-resource-strip">
            <div className="fire-resource-cell">
              <span>Ruta de salud detectada</span>
              <strong><code>{healthPath}</code></strong>
              <small>Debe responder HTTP 200</small>
            </div>
            <div className="fire-resource-cell">
              <span>Ruta de métricas</span>
              <strong><code>{metricsPath}</code></strong>
              <small>Formato estándar Prometheus</small>
            </div>
            <div className="fire-resource-cell">
              <span>URL del servicio</span>
              <strong><code>127.0.0.1:{safePort}</code></strong>
              <small>Destino que raspará Prometheus</small>
            </div>
            <div className="fire-resource-cell">
              <span>Etiqueta clave</span>
              <strong><code>{safeKey}</code></strong>
              <small>Identifica el nodo en HealOps</small>
            </div>
          </div>

          <div className="tutorial-nav-row">
            <span className="field-hint">Todos los ejemplos de los siguientes pasos ya están personalizados con estos valores.</span>
            <button type="button" className="button button-primary profile-save-btn" onClick={() => setStep(2)}>
              Siguiente paso
            </button>
          </div>
        </section>
      )}

      {step === 2 && (
        <section className="fire-diagnosis-card tutorial-step-card section-fade-in">
          <div className="fire-chart-head">
            <span className="health-icon-badge" aria-hidden="true"><SfIcon name="waveform" size={15} /></span>
            <div>
              <h4>Paso 2. Expón salud y métricas en tu código ({stackSnippet.lang})</h4>
              <span className="fire-chart-sub">
                Copia este bloque en <code>{stackSnippet.file}</code> para publicar el estado de salud y las métricas con la etiqueta <code>application="{safeKey}"</code>.
              </span>
            </div>
          </div>

          <div className="tutorial-code-box">
            <div className="tutorial-code-head">
              <div className="inline-pills">
                <span className="pill-badge">{stackSnippet.lang}</span>
                <span className="pill-badge"><code>{stackSnippet.file}</code></span>
              </div>
              <CopyButton text={stackSnippet.code} />
            </div>
            <pre className="api-code-block"><code>{stackSnippet.code}</code></pre>
          </div>

          <div className="fire-basis-section">
            <h5 className="fire-basis-title">Qué métricas leerá HealOps automáticamente</h5>
            <div className="fire-checks-grid">
              {EXPECTED_METRICS.map((metric) => (
                <div key={metric.name} className="fire-check-tile fire-check-ok">
                  <div className="fire-check-top">
                    <SfIcon name={metric.icon} size={14} />
                    <strong>{metric.label}</strong>
                    <code className="fire-check-code">{metric.type}</code>
                  </div>
                  <p className="fire-check-basis"><code>{metric.name}</code> — {metric.detail}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="tutorial-nav-row">
            <button type="button" className="button button-secondary" onClick={() => setStep(1)}>
              Anterior
            </button>
            <button type="button" className="button button-primary profile-save-btn" onClick={() => setStep(3)}>
              Siguiente paso
            </button>
          </div>
        </section>
      )}

      {step === 3 && (
        <section className="fire-diagnosis-card tutorial-step-card section-fade-in">
          <div className="fire-chart-head">
            <span className="health-icon-badge" aria-hidden="true"><SfIcon name="server" size={15} /></span>
            <div>
              <h4>Paso 3. Añade tu servicio en Prometheus</h4>
              <span className="fire-chart-sub">
                Agrega este bloque en tu archivo <code>prometheus.yml</code> y recarga Prometheus. Si Prometheus corre en Docker y tu servicio corre en tu equipo, deja <code>host.docker.internal</code>; si ambos corren en el mismo host, cambia a <code>127.0.0.1</code>.
              </span>
            </div>
          </div>

          <div className="tutorial-code-box">
            <div className="tutorial-code-head">
              <div className="inline-pills">
                <span className="pill-badge"><code>prometheus.yml</code></span>
                <span className="pill-badge">Scrape cada 5 s</span>
              </div>
              <CopyButton text={prometheusSnippet} />
            </div>
            <pre className="api-code-block"><code>{prometheusSnippet}</code></pre>
          </div>

          <div className="fire-resource-strip" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
            <div className="fire-resource-cell">
              <span>Comprobación rápida del servicio</span>
              <strong><code>http://127.0.0.1:{safePort}{metricsPath}</code></strong>
              <small>Debe mostrar líneas de texto con <code>application="{safeKey}"</code></small>
            </div>
            <div className="fire-resource-cell">
              <span>Comprobación en Prometheus</span>
              <strong><code>{safeProm}/targets</code></strong>
              <small>El target <code>{safeKey}</code> debe aparecer en estado <strong>UP</strong></small>
            </div>
          </div>

          <div className="tutorial-nav-row">
            <button type="button" className="button button-secondary" onClick={() => setStep(2)}>
              Anterior
            </button>
            <button type="button" className="button button-primary profile-save-btn" onClick={() => setStep(4)}>
              Siguiente paso
            </button>
          </div>
        </section>
      )}

      {step === 4 && (
        <section className="fire-diagnosis-card tutorial-step-card section-fade-in">
          <div className="fire-chart-head">
            <span className="health-icon-badge" aria-hidden="true"><SfIcon name="checkmarkCircle" size={15} /></span>
            <div>
              <h4>Paso 4. Registra la aplicación en HealOps</h4>
              <span className="fire-chart-sub">
                Puedes registrarla desde la interfaz tocando el botón de alta o enviando este JSON a <code>POST /api/v1/applications</code> con tu token Bearer y header <code>X-CSRF-TOKEN</code>.
              </span>
            </div>
          </div>

          <div className="tutorial-code-box">
            <div className="tutorial-code-head">
              <div className="inline-pills">
                <span className="pill-badge">POST /api/v1/applications</span>
                <span className="pill-badge">JSON</span>
              </div>
              <CopyButton text={registerPayload} />
            </div>
            <pre className="api-code-block"><code>{registerPayload}</code></pre>
          </div>

          <div className="fire-basis-section">
            <div className="matched-rule-header">
              <h5 className="fire-basis-title">Referencia rápida de endpoints</h5>
              <div className="ios-segmented-control ios-segmented-control-sub" role="tablist" aria-label="Filtrar endpoints por método">
                {(['ALL', 'GET', 'POST'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="tab"
                    aria-selected={methodFilter === m}
                    className={`ios-segment${methodFilter === m ? ' is-active' : ''}`}
                    onClick={() => setMethodFilter(m)}
                  >
                    {m === 'ALL' ? 'Todos' : m}
                  </button>
                ))}
              </div>
            </div>

            <div className="tutorial-endpoints-list">
              {filteredEndpoints.map((ep) => {
                const key = `${ep.method}:${ep.path}`
                const isOpen = expandedEndpoint === key
                return (
                  <div key={key} className="fire-check-tile tutorial-endpoint-row">
                    <button
                      type="button"
                      className="tutorial-endpoint-toggle"
                      aria-expanded={isOpen}
                      onClick={() => setExpandedEndpoint(isOpen ? null : key)}
                    >
                      <span className={`api-method-badge api-method-${ep.method.toLowerCase()}`}>{ep.method}</span>
                      <code>{ep.path}</code>
                      <span className="tutorial-endpoint-auth">{ep.auth}</span>
                    </button>
                    <p className="fire-check-basis">{ep.summary}</p>
                    {isOpen && (
                      <div className="tutorial-endpoint-detail section-fade-in">
                        <div className="inline-pills">
                          {ep.headers.map((h) => (
                            <span key={h} className="pill-badge"><code>{h}</code></span>
                          ))}
                        </div>
                        {ep.exampleBody && (
                          <pre className="api-code-block" style={{ marginTop: '0.45rem' }}><code>{ep.exampleBody}</code></pre>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>

          <div className="tutorial-nav-row">
            <button type="button" className="button button-secondary" onClick={() => setStep(3)}>
              Anterior
            </button>
            {isAdmin && (
              <button type="button" className="button button-primary profile-save-btn" onClick={onStartCreateApp}>
                <SfIcon name="plus" size={14} />
                <span>Registrar aplicación ahora</span>
              </button>
            )}
          </div>
        </section>
      )}
    </div>
  )
}
