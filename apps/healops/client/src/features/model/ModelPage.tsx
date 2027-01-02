import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { isDeveloper, useAuth } from '../auth/AuthContext'
import { TrainingIntegrationsSection } from '../settings/TrainingIntegrationsSection'
import { TrainingPage } from '../training/TrainingPage'
import './model.css'

type ModelTab = 'performance' | 'integration'

const MODEL_TABS: ReadonlyArray<{ id: ModelTab; label: string }> = [
  { id: 'performance', label: 'Rendimiento' },
  { id: 'integration', label: 'Integración' },
]

function parseModelTab(raw: string | null): ModelTab | null {
  if (raw === 'performance') return 'performance'
  if (raw === 'integration' || raw === 'connections') return 'integration'
  return null
}

export function ModelPage() {
  const { session } = useAuth()
  const isDev = isDeveloper(session?.role)
  const [searchParams, setSearchParams] = useSearchParams()
  const [activeTab, setActiveTab] = useState<ModelTab>(
    () => parseModelTab(searchParams.get('tab')) ?? 'performance',
  )
  const [topBarActionsNode, setTopBarActionsNode] = useState<HTMLDivElement | null>(null)

  useEffect(() => {
    const rawTab = searchParams.get('tab')
    if (rawTab === null) return
    const parsed = parseModelTab(rawTab)
    if (parsed) {
      setActiveTab(parsed)
      return
    }
    setActiveTab('performance')
    const next = new URLSearchParams(searchParams)
    next.set('tab', 'performance')
    setSearchParams(next, { replace: true })
  }, [searchParams, setSearchParams])

  const selectTab = (tab: ModelTab) => {
    setActiveTab(tab)
    const next = new URLSearchParams(searchParams)
    next.set('tab', tab)
    setSearchParams(next, { replace: true })
  }

  return (
    <div className="page-stack page-top-rhythm model-page">
      <h2 className="sr-only">Modelo</h2>
      <div className="model-top-bar">
        <div className="ios-segmented-control" role="tablist" aria-label="Secciones del modelo">
          {MODEL_TABS.map((tab) => {
            const active = activeTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`ios-segment${active ? ' is-active' : ''}`}
                onClick={() => selectTab(tab.id)}
              >
                {tab.label}
              </button>
            )
          })}
        </div>
        <div className="model-top-bar-right" ref={setTopBarActionsNode} />
      </div>

      <div className="model-stage section-fade-in">
        {activeTab === 'performance' ? (
          <div className="model-performance-panel">
            <TrainingPage headerActionsContainer={topBarActionsNode} />
          </div>
        ) : (
          <div className="model-integration-panel">
            <TrainingIntegrationsSection isAdmin={isDev} />
          </div>
        )}
      </div>
    </div>
  )
}
