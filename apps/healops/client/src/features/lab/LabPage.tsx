import { useEffect, useState } from 'react'
import { Navigate, useSearchParams } from 'react-router'
import { getApplication } from '../../shared/api/client'
import type { SupervisedApplicationDetail } from '../../shared/api/contracts'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { isAdminOrDev, useAuth } from '../auth/AuthContext'
import { FireTestPanel } from '../rules/FireTestPanel'
import { RuleSimulatorPanel } from '../rules/RulesPage'

type LabTab = 'fire' | 'simulator'

export function LabPage() {
  const { session } = useAuth()
  const { activeApp } = useActiveApplication()
  const [searchParams, setSearchParams] = useSearchParams()
  const canAccessLab = isAdminOrDev(session?.role)
  const [appDetail, setAppDetail] = useState<SupervisedApplicationDetail | null>(null)

  const rawTab = searchParams.get('tab')
  const activeTab: LabTab = rawTab === 'simulator' ? 'simulator' : 'fire'

  const setActiveTab = (tab: LabTab) => {
    const next = new URLSearchParams(searchParams)
    if (tab === 'fire') {
      next.delete('tab')
    } else {
      next.set('tab', tab)
    }
    setSearchParams(next, { replace: true })
  }

  useEffect(() => {
    if (!session || !activeApp?.id || !canAccessLab) {
      setAppDetail(null)
      return
    }
    let active = true
    void getApplication(session.accessToken, activeApp.id)
      .then((detail) => {
        if (active) setAppDetail(detail)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [session, activeApp?.id, canAccessLab])

  if (!canAccessLab) {
    return <Navigate to="/" replace />
  }

  return (
    <div className="page-stack page-top-rhythm">
      <h2 className="sr-only">Laboratorio</h2>

      <div className="overview-toolbar">
        <div className="ios-segmented-control" role="tablist" aria-label="Herramientas de laboratorio">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'fire'}
            className={`ios-segment${activeTab === 'fire' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('fire')}
          >
            Carga y caos (k6)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'simulator'}
            className={`ios-segment${activeTab === 'simulator' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('simulator')}
          >
            Simulador
          </button>
        </div>
      </div>

      {activeTab === 'fire' ? (
        <div className="section-fade-in">
          <FireTestPanel thresholds={appDetail?.thresholds ?? null} />
        </div>
      ) : (
        <div className="section-fade-in">
          <RuleSimulatorPanel />
        </div>
      )}
    </div>
  )
}
