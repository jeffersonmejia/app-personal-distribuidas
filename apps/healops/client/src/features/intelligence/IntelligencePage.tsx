import { useCallback } from 'react'
import { getModels, getPredictions } from '../../shared/api/client'
import type { ModelMetadata } from '../../shared/api/contracts'
import { useResource } from '../../shared/api/useResource'
import { EmptyState, ResourceMessage, StatePill } from '../../shared/ui/ResourceMessage'
import { useAuth } from '../auth/AuthContext'

function ModelCard({ model }: { model: ModelMetadata }) {
  return <article className="model-card">
    <div><p className="eyebrow">{model.task === 'DIAGNOSIS' ? 'Diagnóstico' : 'Predicción'}</p><h3>{model.id}</h3></div>
    <StatePill state={model.status} />
    <dl><div><dt>Versión</dt><dd>{model.version ?? 'Desconocida'}</dd></div><div><dt>Elegible para decisiones</dt><dd>{model.eligibleForDecision ? 'Sí' : 'No'}</dd></div><div><dt>Checksum</dt><dd className="checksum">{model.checksum ?? 'No disponible'}</dd></div></dl>
    {!model.eligibleForDecision && <p className="data-limit">Este modelo no puede autorizar decisiones operativas.</p>}
  </article>
}

export function IntelligencePage() {
  const { session } = useAuth()
  const loadModels = useCallback(() => getModels(session!.accessToken), [session])
  const loadPrediction = useCallback(() => getPredictions(session!.accessToken), [session])
  const models = useResource(loadModels)
  const prediction = useResource(loadPrediction, undefined, 3_000)

  return <div className="page-stack">
    <div className="page-heading"><div><p className="eyebrow">Modelos y riesgo</p><h2>IA</h2><p>Inferencia local reportada por el backend; el cliente no calcula ni inventa puntuaciones.</p></div></div>
    <section className="detail-card"><h3>Predicción en los próximos 60 segundos</h3>
      <ResourceMessage state={prediction} onRetry={prediction.reload}>{(result) => <div className="prediction-result">
        <StatePill state={result.status} />
        <strong>{result.probability === null ? 'Desconocido' : `${(result.probability * 100).toFixed(1)}%`}</strong>
        <span>Elegible para decisión: {result.eligibleForDecision ? 'Sí' : 'No'}</span>
        <p>{result.observedAt ? `Observado ${new Date(result.observedAt).toLocaleString()}` : 'Sin hora de observación.'}</p>
        {result.status !== 'AVAILABLE' && <p>Sin muestras o modelo validado, el riesgo permanece desconocido/degradado.</p>}
      </div>}</ResourceMessage>
    </section>
    <section className="detail-card"><h3>Modelos instalados</h3>
      <ResourceMessage state={models} onRetry={models.reload}>{(result) => result.items.length === 0
        ? <EmptyState>El backend no tiene modelos registrados.</EmptyState>
        : <div className="model-grid">{result.items.map((model) => <ModelCard key={model.id} model={model} />)}</div>}
      </ResourceMessage>
    </section>
    <p className="data-limit">La activación y el cambio de modelos requieren un contrato administrativo que todavía no está publicado.</p>
  </div>
}
