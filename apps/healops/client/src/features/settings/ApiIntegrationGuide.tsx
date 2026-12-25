import { useMemo, useState } from 'react'
import { IosSelect } from '../../shared/ui/IosSelect'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'

type StackKey = 'springboot' | 'quarkus' | 'node' | 'python' | 'rust'

interface ApiEndpointDoc {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE'
  path: string
  auth: string
  summary: string
}

const API_ENDPOINTS: ApiEndpointDoc[] = [
  { method: 'POST', path: '/api/v1/auth/login', auth: 'Público + CSRF', summary: 'Inicia sesión y devuelve accessToken (JWT Bearer).' },
  { method: 'GET', path: '/api/v1/auth/csrf', auth: 'Público', summary: 'Emite la cookie XSRF-TOKEN y el header X-CSRF-TOKEN para escrituras.' },
  { method: 'GET', path: '/api/v1/applications', auth: 'Bearer', summary: 'Lista las aplicaciones supervisadas y su resumen.' },
  { method: 'POST', path: '/api/v1/applications', auth: 'Admin + CSRF', summary: 'Registra una nueva aplicación con servicios, Prometheus y umbrales.' },
  { method: 'PUT', path: '/api/v1/applications/{id}/secrets/{key}', auth: 'Admin + CSRF', summary: 'Cifra (AES-256-GCM) y guarda un secreto asociado a la aplicación.' },
  { method: 'GET', path: '/api/v1/observability/topology', auth: 'Bearer', summary: 'Devuelve nodos, métricas en vivo y relaciones de dependencia.' },
  { method: 'POST', path: '/api/v1/services/{id}/actions', auth: 'Admin + CSRF', summary: 'Ejecuta acciones START, RESTART o STOP sobre un servicio.' },
  { method: 'POST', path: '/api/v1/rules', auth: 'Admin + CSRF', summary: 'Crea una regla personalizada en el catálogo PostgreSQL.' },
  { method: 'POST', path: '/api/v1/rules/evaluate', auth: 'Bearer + CSRF', summary: 'Evalúa una muestra de telemetría contra el motor determinista.' },
  { method: 'GET', path: '/api/v1/incidents', auth: 'Bearer', summary: 'Consulta incidentes deduplicados, severidad y cronología.' },
]

const EXPECTED_METRICS: Array<{ name: string; label: string; icon: SfIconName; detail: string }> = [
  { name: 'up{job="<servicio>"}', label: 'Disponibilidad', icon: 'checkmarkCircle', detail: '1 = Saludable, 0 = Caído (dispara alerta crítica y Telegram).' },
  { name: 'http_server_requests_seconds_count', label: 'RPS y errores 5xx', icon: 'waveform', detail: 'Calcula tráfico por segundo y proporción de respuestas 5xx.' },
  { name: 'http_server_requests_seconds_bucket', label: 'Latencia p50 / p95 / p99', icon: 'clock', detail: 'Histograma para medir degradación de respuesta.' },
  { name: 'process_cpu_usage / jvm_memory_used_bytes', label: 'CPU y RAM', icon: 'cpu', detail: 'Detecta saturación de cómputo o presión de memoria.' },
]

function buildStackSnippet(stack: StackKey, serviceKey: string, port: string): { title: string; code: string } {
  const safeKey = serviceKey.trim() || 'pagos-api'
  const safePort = port.trim() || '8081'

  switch (stack) {
    case 'springboot':
      return {
        title: 'application.yml (Spring Boot 3/4 + Actuator + Micrometer)',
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
        title: 'application.properties (Quarkus + Micrometer Prometheus)',
        code: `quarkus.application.name=${safeKey}
quarkus.http.port=${safePort}
quarkus.http.host-validation.allowed-hosts=localhost,127.0.0.1,host.docker.internal
quarkus.http.non-application-root-path=/actuator
quarkus.smallrye-health.root-path=health
quarkus.micrometer.export.prometheus.path=/actuator/prometheus`,
      }
    case 'node':
      return {
        title: 'metrics.ts (Node.js / Express + prom-client)',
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
        title: 'main.py (FastAPI + prometheus-fastapi-instrumentator)',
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
        title: 'main.rs (Rust + Axum + metrics-exporter-prometheus)',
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
      <SfIcon name={copied ? 'checkmark' : 'sliders'} size={13} />
      <span>{copied ? 'Copiado' : label}</span>
    </button>
  )
}

export function ApiIntegrationGuide({ onStartCreateApp, isAdmin }: { onStartCreateApp: () => void; isAdmin: boolean }) {
  const [stack, setStack] = useState<StackKey>('springboot')
  const [serviceKey, setServiceKey] = useState('pagos-api')
  const [port, setPort] = useState('8081')
  const [promUrl, setPromUrl] = useState('http://127.0.0.1:9090')

  const safeKey = serviceKey.trim() || 'pagos-api'
  const safePort = port.trim() || '8081'
  const metricsPath = stack === 'springboot' || stack === 'quarkus' ? '/actuator/prometheus' : '/metrics'
  const healthPath = stack === 'springboot' || stack === 'quarkus' ? '/actuator/health' : '/health'

  const stackSnippet = useMemo(() => buildStackSnippet(stack, safeKey, safePort), [stack, safeKey, safePort])

  const prometheusSnippet = useMemo(
    () => `scrape_configs:
  - job_name: ${safeKey}
    metrics_path: ${metricsPath}
    static_configs:
      - targets: [host.docker.internal:${safePort}]`,
    [safeKey, metricsPath, safePort],
  )

  const registerPayload = useMemo(
    () => JSON.stringify({
      slug: `${safeKey}-app`,
      name: `App ${safeKey}`,
      description: 'Aplicación conectada a HealOps',
      environment: 'LOCAL',
      enabled: true,
      accentColor: '#007AFF',
      prometheusBaseUrl: promUrl.trim() || 'http://127.0.0.1:9090',
      scrapeIntervalSeconds: 5,
      thresholds: {
        http5xxRateThreshold: 0.01,
        latencyP95MsThreshold: 500,
        cpuUsageThreshold: 0.85,
        memoryUsageThreshold: 0.85,
        staleAfterSeconds: 15,
      },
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
    }, null, 2),
    [safeKey, safePort, promUrl, healthPath, metricsPath],
  )

  return (
    <div className="page-stack">
      <section className="detail-card">
        <div className="matched-rule-header">
          <div>
            <h3>Cómo conectar cualquier aplicación en 3 pasos</h3>
            <p>Tu servicio solo necesita exponer salud y métricas Prometheus; luego registras sus datos en HealOps y se conecta al instante.</p>
          </div>
          {isAdmin && (
            <button type="button" className="button button-primary profile-save-btn" onClick={onStartCreateApp}>
              + Registrar aplicación ahora
            </button>
          )}
        </div>

        <div className="api-steps-grid">
          <article className="api-step-card">
            <span className="api-step-badge">1</span>
            <h4>Exponer salud y métricas</h4>
            <p>Publica un endpoint de salud (<code>200 OK</code>) y métricas en formato Prometheus con la etiqueta <code>application</code>.</p>
          </article>
          <article className="api-step-card">
            <span className="api-step-badge">2</span>
            <h4>Agregar target en Prometheus</h4>
            <p>Apunta Prometheus al puerto de tu servicio (si Prometheus corre en Docker, usa <code>host.docker.internal</code>).</p>
          </article>
          <article className="api-step-card">
            <span className="api-step-badge">3</span>
            <h4>Registrar en HealOps</h4>
            <p>En <strong>Aplicaciones &rarr; + Nueva aplicación</strong> (o vía <code>POST /api/v1/applications</code>) pega la URL de Prometheus y el servicio.</p>
          </article>
        </div>
      </section>

      <section className="detail-card">
        <div>
          <h3>Generador listo para copiar</h3>
          <p>Elige tu tecnología, nombre de servicio y puerto para generar el código y la configuración exacta.</p>
        </div>

        <div className="form-grid">
          <div className="form-field">
            <label htmlFor="api-doc-stack">Tecnología</label>
            <IosSelect
              id="api-doc-stack"
              ariaLabel="Tecnología del servicio"
              icon="server"
              fullWidth
              value={stack}
              options={[
                { value: 'springboot', label: 'Spring Boot (Java)' },
                { value: 'quarkus', label: 'Quarkus (Java)' },
                { value: 'node', label: 'Node.js / Express' },
                { value: 'python', label: 'FastAPI (Python)' },
                { value: 'rust', label: 'Rust (Axum)' },
              ]}
              onChange={setStack}
            />
          </div>

          <div className="form-field">
            <label htmlFor="api-doc-service">Clave del servicio</label>
            <input
              id="api-doc-service"
              type="text"
              value={serviceKey}
              onChange={(e) => setServiceKey(e.target.value)}
              placeholder="Ej. pagos-api"
            />
          </div>

          <div className="form-field">
            <label htmlFor="api-doc-port">Puerto local</label>
            <input
              id="api-doc-port"
              type="text"
              value={port}
              onChange={(e) => setPort(e.target.value)}
              placeholder="8081"
            />
          </div>

          <div className="form-field">
            <label htmlFor="api-doc-prom">URL de Prometheus</label>
            <input
              id="api-doc-prom"
              type="url"
              value={promUrl}
              onChange={(e) => setPromUrl(e.target.value)}
              placeholder="http://127.0.0.1:9090"
            />
          </div>
        </div>

        <div className="api-code-grid">
          <div className="api-code-card">
            <div className="api-code-header">
              <strong>{stackSnippet.title}</strong>
              <CopyButton text={stackSnippet.code} />
            </div>
            <pre className="api-code-block"><code>{stackSnippet.code}</code></pre>
          </div>

          <div className="api-code-card">
            <div className="api-code-header">
              <strong>prometheus.yml (scrape config)</strong>
              <CopyButton text={prometheusSnippet} />
            </div>
            <pre className="api-code-block"><code>{prometheusSnippet}</code></pre>
          </div>
        </div>

        <div className="api-code-card">
          <div className="api-code-header">
            <strong>Registro vía API — POST /api/v1/applications</strong>
            <CopyButton text={registerPayload} label="Copiar JSON" />
          </div>
          <pre className="api-code-block"><code>{registerPayload}</code></pre>
        </div>
      </section>

      <section className="detail-card">
        <div>
          <h3>Métricas que HealOps interpreta automáticamente</h3>
          <p>Si tu servicio exporta estas series estándar de Micrometer / Prometheus, Inicio, Reglas e Incidentes funcionan sin configuración extra.</p>
        </div>
        <div className="api-metrics-grid">
          {EXPECTED_METRICS.map((item) => (
            <article key={item.name} className="api-metric-card">
              <div className="api-metric-head">
                <span className="health-icon-badge" aria-hidden="true">
                  <SfIcon name={item.icon} size={14} />
                </span>
                <strong>{item.label}</strong>
              </div>
              <code className="api-metric-expr">{item.name}</code>
              <p>{item.detail}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="detail-card">
        <div>
          <h3>Referencia rápida de endpoints HealOps</h3>
          <p>Todas las peticiones autenticadas usan <code>Authorization: Bearer &lt;token&gt;</code>; las escrituras incluyen además <code>X-CSRF-TOKEN</code>.</p>
        </div>
        <div className="table-scroll">
          <table className="crud-table api-ref-table">
            <thead>
              <tr>
                <th>Método</th>
                <th>Endpoint</th>
                <th>Autenticación</th>
                <th>Descripción</th>
              </tr>
            </thead>
            <tbody>
              {API_ENDPOINTS.map((ep) => (
                <tr key={`${ep.method}-${ep.path}`}>
                  <td>
                    <span className={`api-method-badge method-${ep.method.toLowerCase()}`}>{ep.method}</span>
                  </td>
                  <td><code>{ep.path}</code></td>
                  <td><span className="pill-badge">{ep.auth}</span></td>
                  <td>{ep.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
