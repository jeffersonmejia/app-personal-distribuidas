import { useEffect, useState } from 'react'
import { Navigate } from 'react-router'
import { getApplication } from '../../shared/api/client'
import type { SupervisedApplicationDetail } from '../../shared/api/contracts'
import { LabSkeleton } from '../../shared/ui/Skeleton'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { isAdminOrDev, useAuth } from '../auth/AuthContext'
import { FireTestPanel } from '../rules/FireTestPanel'
import './lab.css'

export function LabPage() {
  const { session } = useAuth()
  const { activeApp } = useActiveApplication()
  const canAccessLab = isAdminOrDev(session?.role)
  const [loadedDetail, setLoadedDetail] = useState<{
    appId: string
    detail: SupervisedApplicationDetail | null
  } | null>(null)

  const targetAppId = session && canAccessLab ? (activeApp?.id ?? null) : null
  const loadingDetail = Boolean(targetAppId && loadedDetail?.appId !== targetAppId)
  const appDetail = targetAppId && loadedDetail?.appId === targetAppId ? loadedDetail.detail : null

  useEffect(() => {
    if (!session || !targetAppId) return
    let active = true
    void getApplication(session.accessToken, targetAppId)
      .then((detail) => {
        if (active) setLoadedDetail({ appId: targetAppId, detail })
      })
      .catch(() => {
        if (active) setLoadedDetail({ appId: targetAppId, detail: null })
      })
    return () => {
      active = false
    }
  }, [session, targetAppId])

  if (!canAccessLab) {
    return <Navigate to="/" replace />
  }

  return (
    <div className="page-stack page-top-rhythm">
      <h2 className="sr-only">Laboratorio</h2>

      {loadingDetail ? (
        <LabSkeleton embedded />
      ) : (
        <div className="section-fade-in">
          <FireTestPanel key={appDetail?.id ?? 'default'} thresholds={appDetail?.thresholds ?? null} />
        </div>
      )}
    </div>
  )
}
