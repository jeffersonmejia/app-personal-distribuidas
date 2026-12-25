import { useMemo, useState } from 'react'
import { IosSelect } from '../../shared/ui/IosSelect'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'

type DocSection = 'quickstart' | 'generator' | 'metrics' | 'endpoints'
type StackKey = 'springboot' | 'quarkus' | 'node' | 'python' | 'rust'
type CodeTab = 'service' | 'prometheus' | 'payload'
type MethodFilter = 'ALL' | 'GET' | 'POST' | 'PUT' | 'DELETE'

interface ApiEndpointDoc {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE'
  path: string
  auth: string
  summary: string
  headers: string[]
  exampleBody?: string
}

const API_ENDPOINTS: ApiEndpointDoc[] = [
  {
    method: 'POST',
    path: '/api/v1/auth/login',
    auth: 'Público + CSRF',
    summary: 'Autentica un usuario y devuelve accessToken (JWT Bearer) en memoria.',
    headers: ['Content-Type: application/json', 'X-CSRF-TOKEN: <token>'],
    exampleBody: '{\n  "username": "admin",\n  "password": "********"\n}',
  },
  {
    method: 'GET',
    path: '/api/v1/auth/csrf',
    auth: 'Público',
    summary: 'Emite la cookie XSRF-TOKEN y el header X-CSRF-TOKEN requerido para escrituras.',
    headers: ['Accept: application/json'],
  },
  {
    method: 'GET',
    path: '/api/v1/applications',
    auth: 'Bearer',
    summary: 'Lista todas las aplicaciones supervisadas, su color y conteo de servicios.',
    headers: ['Authorization: Bearer <accessToken>'],
  },
  {
    method: 'POST',
    path: '/api/v1/applications',
    auth: 'Admin + CSRF',
    summary: 'Registra una aplicación con su URL de Prometheus, servicios y umbrales.',
    headers: ['Authorization: Bearer <accessToken>', 'X-CSRF-TOKEN: <token>', 'Content-Type: application/json'],
    exampleBody: '{\n  "slug": "pagos-app",\n  "name": "Pagos",\n  "environment": "LOCAL",\n  "prometheusBaseUrl": "http://127.0.0.1:9090"\n}',
  },
  {
    method: 'PUT',
    path: '/api/v1/applications/{id}/secrets/{key}',
    auth: 'Admin + CSRF',
    summary: 'Cifra con AES-256-GCM y guarda un secreto asociado a la aplicación.',
    headers: ['Authorization: Bearer <accessToken>', 'X-CSRF-TOKEN: <token>', 'Content-Type: application/json'],
    exampleBody: '{\n  "value": "sk_live_...",\n  "description": "Token de pasarela"\n}',
  },
  {
    method: 'GET',
    path: '/api/v1/observability/topology',
    auth: 'Bearer',
    summary: 'Devuelve nodos supervisados, métricas en vivo y relaciones de dependencia.',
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
    path: '/api/v1/rules',
    auth: 'Admin + CSRF',
    summary: 'Crea una regla personalizada en el catálogo persistido en PostgreSQL.',
    headers: ['Authorization: Bearer <accessToken>', 'X-CSRF-TOKEN: <token>', 'Content-Type: application/json'],
    exampleBody: '{\n  "name": "Latencia crítica",\n  "category": "HEALTH",\n  "severity": "CRITICAL",\n  "conditionSummary": "p95 > 800 ms durante 60 s"\n}',
  },
  {
    method: 'POST',
    path: '/api/v1/rules/evaluate',
    auth: 'Bearer + CSRF',
    summary: 'Simula una muestra de telemetría contra el motor determinista de reglas.',
    headers: ['Authorization: Bearer <accessToken>', 'X-CSRF-TOKEN: <token>', 'Content-Type: application/json'],
  },
  {
    method: 'DELETE',
    path: '/api/v1/rules/{rule_id}',
    auth: 'Admin + CSRF',
    summary: 'Elimina una regla personalizada del catálogo.',
    headers: ['Authorization: Bearer <accessToken>', 'X-CSRF-TOKEN: <token>'],
  },
  {
    method: 'GET',
    path: '/api/v1/incidents',
    auth: 'Bearer',
    summary: 'Consulta incidentes deduplicados con severidad, estado y cronología.',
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
    detail: '1 marca el nodo como Saludable; 0 lo marca Caído y dispara alerta crítica en HealOps y Telegram.',
  },
  {
    name: 'http_server_requests_seconds_count',
    label: 'Tráfico (RPS) y errores 5xx',
    type: 'Counter',
    icon: 'waveform',
    detail: 'Alimenta las gráficas de solicitudes/s y calcula la proporción de respuestas HTTP 5xx.',
  },
  {
    name: 'http_server_requests_seconds_bucket',
    label: 'Latencia p50, p95 y p99',
    type: 'Histogram',
    icon: 'clock',
    detail: 'Calcula percentiles de respuesta para detectar degradación antes de una caída total.',
  },
  {
    name: 'process_cpu_usage / jvm_memory_used_bytes',
    label: 'Uso de CPU y RAM',
    type: 'Gauge',
    icon: 'cpu',
    detail: 'Supervisa saturación de cómputo y presión de memoria en cada tarjeta de servicio.',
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
      application: ${safeKey}`,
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
      <SfIcon name={copied ? 'checkmark' : 'sliders'} size={13} />
      <span>{copied ? 'Copiado' : label}</span>
    </button>
  )
}

export function ApiIntegrationGuide({ onStartCreateApp, isAdmin }: { onStartCreateApp: () => void; isAdmin: boolean }) {
  const [docSection, setDocSection] = useState<DocSection>('quickstart')
  const [stack, setStack] = useState<StackKey>('springboot')
  const [codeTab, setCodeTab] = useState<CodeTab>('service')
  const [serviceKey, setServiceKey] = useState('pagos-api')
  const [port, setPort] = useState('8081')
  const [promUrl, setPromUrl] = useState('http://127.0.0.1:9090')
  const [methodFilter, setMethodFilter] = useState<MethodFilter>('ALL')
  const [expandedEndpoint, setExpandedEndpoint] = useState<string | null>(null)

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

  const activeCode = codeTab === 'service'
    ? { file: stackSnippet.file, lang: stackSnippet.lang, code: stackSnippet.code }
    : codeTab === 'prometheus'
      ? { file: 'prometheus.yml', lang: 'YAML', code: prometheusSnippet }
      : { file: 'POST /api/v1/applications', lang: 'JSON', code: registerPayload }

  const filteredEndpoints = useMemo(
    () => (methodFilter === 'ALL' ? API_ENDPOINTS : API_ENDPOINTS.filter((ep) => ep.method === methodFilter)),
    [methodFilter],
  )

  return (
    <div className="page-stack docc-root">
      <div className="docc-nav-bar">
        <div className="ios-segmented-control" role="tablist" aria-label="Secciones de documentación API">
          <button
            type="button"
            role="tab"
            aria-selected={docSection === 'quickstart'}
            className={`ios-segment${docSection === 'quickstart' ? ' is-active' : ''}`}
            onClick={() => setDocSection('quickstart')}
          >
            Inicio rápido
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={docSection === 'generator'}
            className={`ios-segment${docSection === 'generator' ? ' is-active' : ''}`}
            onClick={() => setDocSection('generator')}
          >
            Generador
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={docSection === 'metrics'}
            className={`ios-segment${docSection === 'metrics' ? ' is-active' : ''}`}
            onClick={() => setDocSection('metrics')}
          >
            Métricas
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={docSection === 'endpoints'}
            className={`ios-segment${docSection === 'endpoints' ? ' is-active' : ''}`}
            onClick={() => setDocSection('endpoints')}
          >
            Endpoints
          </button>
        </div>

        {isAdmin && (
          <button type="button" className="button button-primary profile-save-btn" onClick={onStartCreateApp}>
            + Registrar aplicación
          </button>
        )}
      </div>

      {docSection === 'quickstart' && (
        <section className="detail-card docc-article section-fade-in">
          <div className="docc-hero">
            <span className="docc-hero-icon" aria-hidden="true">
              <SfIcon name="shieldCheck" size={22} />
            </span>
            <div>
              <h3>Conecta tu servicio en 3 pasos</h3>
              <p>HealOps descubre salud, latencia, errores y reglas automáticamente sin instalar agentes propietarios.</p>
            </div>
          </div>

          <div className="api-steps-grid">
            <article className="api-step-card">
              <span className="api-step-badge">1</span>
              <h4>Expón salud y métricas</h4>
              <p>Publica un endpoint <code>/health</code> (<code>200 OK</code>) y métricas Prometheus etiquetadas con <code>application</code>.</p>
            </article>
            <article className="api-step-card">
              <span className="api-step-badge">2</span>
              <h4>Añade el target en Prometheus</h4>
              <p>Apunta Prometheus al puerto local de tu servicio. Desde Docker usa <code>host.docker.internal</code>.</p>
            </article>
            <article className="api-step-card">
              <span className="api-step-badge">3</span>
              <h4>Registra los datos en HealOps</h4>
              <p>Pega la URL de Prometheus y cada servicio en <strong>+ Registrar aplicación</strong> o vía <code>POST /api/v1/applications</code>.</p>
            </article>
          </div>

          <aside className="docc-callout">
            <span className="docc-callout-title">
              <SfIcon name="bolt" size={14} />
              <span>Consejo de integración</span>
            </span>
            <p>
              Usa la subsección <strong>Generador</strong> para obtener el archivo exacto de tu framework, la configuración de <code>prometheus.yml</code> y el JSON listo para copiar.
            </p>
          </aside>
        </section>
      )}

      {docSection === 'generator' && (
        <section className="detail-card docc-article section-fade-in">
          <div>
            <h3>Generador de configuración</h3>
            <p>Personaliza tu stack y copia los fragmentos exactos listos para conectar.</p>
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

          <div className="docc-code-window">
            <div className="docc-code-toolbar">
              <div className="ios-segmented-control docc-code-tabs" role="tablist" aria-label="Archivo generado">
                <button
                  type="button"
                  role="tab"
                  aria-selected={codeTab === 'service'}
                  className={`ios-segment${codeTab === 'service' ? ' is-active' : ''}`}
                  onClick={() => setCodeTab('service')}
                >
                  Servicio
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={codeTab === 'prometheus'}
                  className={`ios-segment${codeTab === 'prometheus' ? ' is-active' : ''}`}
                  onClick={() => setCodeTab('prometheus')}
                >
                  Prometheus
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={codeTab === 'payload'}
                  className={`ios-segment${codeTab === 'payload' ? ' is-active' : ''}`}
                  onClick={() => setCodeTab('payload')}
                >
                  JSON API
                </button>
              </div>
              <div className="docc-code-meta">
                <span className="pill-badge">{activeCode.lang}</span>
                <code className="docc-code-filename">{activeCode.file}</code>
                <CopyButton text={activeCode.code} />
              </div>
            </div>
            <pre className="api-code-block docc-code-pre"><code>{activeCode.code}</code></pre>
          </div>
        </section>
      )}

      {docSection === 'metrics' && (
        <section className="detail-card docc-article section-fade-in">
          <div>
            <h3>Métricas reconocidas automáticamente</h3>
            <p>Cualquier servicio que exporte estas series estándar alimenta Inicio, Reglas, Incidentes y Telegram sin mapeo manual.</p>
          </div>

          <div className="api-metrics-grid">
            {EXPECTED_METRICS.map((item) => (
              <article key={item.name} className="api-metric-card docc-symbol-card">
                <div className="docc-symbol-top">
                  <div className="api-metric-head">
                    <span className="health-icon-badge" aria-hidden="true">
                      <SfIcon name={item.icon} size={14} />
                    </span>
                    <strong>{item.label}</strong>
                  </div>
                  <span className="pill-badge">{item.type}</span>
                </div>
                <code className="api-metric-expr">{item.name}</code>
                <p>{item.detail}</p>
              </article>
            ))}
          </div>

          <aside className="docc-callout">
            <span className="docc-callout-title">
              <SfIcon name="exclamation" size={14} />
              <span>Nota para Quarkus + Docker</span>
            </span>
            <p>
              Si Prometheus corre en contenedor y scrapea un servicio Quarkus local, agrega <code>quarkus.http.host-validation.allowed-hosts=localhost,127.0.0.1,host.docker.internal</code> para evitar respuestas <code>400 Bad Request</code>.
            </p>
          </aside>
        </section>
      )}

      {docSection === 'endpoints' && (
        <section className="detail-card docc-article section-fade-in">
          <div className="docc-endpoints-header">
            <div>
              <h3>Referencia de endpoints</h3>
              <p>Toca cualquier endpoint para ver cabeceras y ejemplo de cuerpo.</p>
            </div>
            <div className="ios-segmented-control" role="tablist" aria-label="Filtrar por método HTTP">
              {(['ALL', 'GET', 'POST', 'PUT', 'DELETE'] as const).map((method) => (
                <button
                  key={method}
                  type="button"
                  role="tab"
                  aria-selected={methodFilter === method}
                  className={`ios-segment${methodFilter === method ? ' is-active' : ''}`}
                  onClick={() => setMethodFilter(method)}
                >
                  {method === 'ALL' ? 'Todos' : method}
                </button>
              ))}
            </div>
          </div>

          <div className="docc-endpoint-list">
            {filteredEndpoints.map((ep) => {
              const key = `${ep.method}:${ep.path}`
              const isOpen = expandedEndpoint === key
              const curlCmd = [
                `curl -X ${ep.method} "http://127.0.0.1:8080${ep.path}"`,
                ...ep.headers.map((h) => `  -H "${h}"`),
                ...(ep.exampleBody ? [`  -d '${ep.exampleBody.replace(/\s+/g, ' ')}'`] : []),
              ].join(' \\\n')

              return (
                <article key={key} className={`docc-endpoint-card${isOpen ? ' is-open' : ''}`}>
                  <button
                    type="button"
                    className="docc-endpoint-trigger"
                    aria-expanded={isOpen}
                    onClick={() => setExpandedEndpoint(isOpen ? null : key)}
                  >
                    <span className={`api-method-badge method-${ep.method.toLowerCase()}`}>{ep.method}</span>
                    <code className="docc-endpoint-path">{ep.path}</code>
                    <span className="pill-badge">{ep.auth}</span>
                    <span className="docc-endpoint-summary">{ep.summary}</span>
                  </button>

                  {isOpen && (
                    <div className="docc-endpoint-detail section-fade-in">
                      <div className="docc-detail-row">
                        <strong>Cabeceras</strong>
                        <div className="docc-header-chips">
                          {ep.headers.map((h) => (
                            <code key={h} className="api-metric-expr">{h}</code>
                          ))}
                        </div>
                      </div>
                      {ep.exampleBody && (
                        <div className="docc-detail-row">
                          <strong>Cuerpo JSON</strong>
                          <pre className="api-code-block"><code>{ep.exampleBody}</code></pre>
                        </div>
                      )}
                      <div className="docc-detail-row">
                        <div className="api-code-header">
                          <strong>Ejemplo cURL</strong>
                          <CopyButton text={curlCmd} label="Copiar cURL" />
                        </div>
                        <pre className="api-code-block"><code>{curlCmd}</code></pre>
                      </div>
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        </section>
      )}
    </div>
  )
}
