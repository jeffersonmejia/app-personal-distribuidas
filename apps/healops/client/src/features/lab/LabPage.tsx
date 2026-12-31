import { useEffect, useState } from 'react'
import { Navigate } from 'react-router'
import { getApplication } from '../../shared/api/client'
import type { SupervisedApplicationDetail } from '../../shared/api/contracts'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { isAdminOrDev, useAuth } from '../auth/AuthContext'
import { FireTestPanel } from '../rules/FireTestPanel'
import './lab.css'

export function LabPage() {
  const { session } = useAuth()
  const { activeApp } = useActiveApplication()
  const canAccessLab = isAdminOrDev(session?.role)
  const [appDetail, setAppDetail] = useState<SupervisedApplicationDetail | null>(null)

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

      <div className="section-fade-in">
        <FireTestPanel thresholds={appDetail?.thresholds ?? null} />
      </div>
    </div>
  )
}
