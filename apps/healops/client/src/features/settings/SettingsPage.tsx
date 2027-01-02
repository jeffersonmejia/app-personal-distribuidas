import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import {
  createApplication,
  deleteApplication,
  deleteApplicationSecret,
  getApplication,
  listApplications,
  loadCsrfToken,
  updateApplication,
  upsertApplicationSecret,
} from '../../shared/api/client'
import { useResource } from '../../shared/api/useResource'
import { getApiErrorMessage } from '../../shared/ui/ResourceMessage'
import { SettingsSkeleton } from '../../shared/ui/Skeleton'
import { isAdminOrDev, isDeveloper, useAuth } from '../auth/AuthContext'
import { RulesPage } from '../rules/RulesPage'
import { ApiIntegrationGuide } from './ApiIntegrationGuide'
import { ApplicationEditorSheet } from './components/ApplicationEditorSheet'
import { ApplicationsTableSection } from './components/ApplicationsTableSection'
import {
  draftToRequest,
  parseSettingsTab,
  SETTINGS_TABS,
  type ApplicationFormDraft,
  type EditorSection,
  type SecretFormDraft,
  type SettingsFeedback,
  type SettingsTab,
} from './components/settingsFormHelpers'

export function SettingsPage() {
  const { session, csrfToken } = useAuth()
  const isAdmin = isAdminOrDev(session?.role)
  const isDev = isDeveloper(session?.role)
  const [initialSkeleton, setInitialSkeleton] = useState(true)
  const skeletonTimerRef = useRef<number | null>(null)

  useEffect(() => {
    skeletonTimerRef.current = window.setTimeout(() => {
      setInitialSkeleton(false)
      skeletonTimerRef.current = null
    }, 220)
    return () => {
      if (skeletonTimerRef.current !== null) window.clearTimeout(skeletonTimerRef.current)
    }
  }, [])

  const loadApps = useCallback(() => listApplications(session!.accessToken), [session])
  const appsResource = useResource(loadApps)

  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [settingsTab, setSettingsTab] = useState<SettingsTab>(
    () => parseSettingsTab(searchParams.get('tab')) ?? 'applications',
  )

  useEffect(() => {
    const requestedTab = searchParams.get('tab')
    if (requestedTab === null) return
    if (requestedTab === 'feedback') {
      if (isDev) {
        navigate('/management?tab=feedback', { replace: true })
        return
      }
      setSettingsTab('applications')
      const next = new URLSearchParams(searchParams)
      next.set('tab', 'applications')
      setSearchParams(next, { replace: true })
      return
    }
    const parsed = parseSettingsTab(requestedTab)
    if (parsed) {
      setSettingsTab(parsed)
      return
    }
    setSettingsTab('applications')
    const next = new URLSearchParams(searchParams)
    next.set('tab', 'applications')
    setSearchParams(next, { replace: true })
  }, [isDev, navigate, searchParams, setSearchParams])

  const [viewMode, setViewMode] = useState<'list' | 'create' | 'edit'>(() => (
    isAdmin && searchParams.get('newApp') === '1' ? 'create' : 'list'
  ))

  useEffect(() => {
    if (isAdmin && searchParams.get('newApp') === '1') {
      setViewMode('create')
      setSelectedAppId(null)
      setActiveSection('general')
      const next = new URLSearchParams(searchParams)
      next.delete('newApp')
      setSearchParams(next, { replace: true })
    }
  }, [isAdmin, searchParams, setSearchParams])

  const [selectedAppId, setSelectedAppId] = useState<string | null>(null)
  const [activeSection, setActiveSection] = useState<EditorSection>('general')
  const [savingApp, setSavingApp] = useState(false)
  const [appFeedback, setAppFeedback] = useState<SettingsFeedback | null>(null)
  const [listFeedback, setListFeedback] = useState<SettingsFeedback | null>(null)

  const [secretsPage, setSecretsPage] = useState(1)
  const [secretForm, setSecretForm] = useState<SecretFormDraft>({ secretKey: '', value: '', description: '' })
  const [showSecretValue, setShowSecretValue] = useState(false)
  const [savingSecret, setSavingSecret] = useState(false)
  const [deletingSecretKey, setDeletingSecretKey] = useState<string | null>(null)
  const [secretFeedback, setSecretFeedback] = useState<SettingsFeedback | null>(null)

  const effectiveSelectedAppId = viewMode === 'edit' ? selectedAppId : null

  const loadDetail = useCallback(() => {
    if (!effectiveSelectedAppId) return Promise.resolve(null)
    return getApplication(session!.accessToken, effectiveSelectedAppId)
  }, [session, effectiveSelectedAppId])

  const detailResource = useResource(loadDetail)

  const resolveCsrf = async () => csrfToken ?? await loadCsrfToken()

  const openList = useCallback(() => {
    setViewMode('list')
    setSelectedAppId(null)
    setActiveSection('general')
    setAppFeedback(null)
    setSecretFeedback(null)
  }, [])

  const startCreateApp = () => {
    setSettingsTab('applications')
    const next = new URLSearchParams(searchParams)
    next.set('tab', 'applications')
    setSearchParams(next, { replace: true })
    setViewMode('create')
    setSelectedAppId(null)
    setActiveSection('general')
    setAppFeedback(null)
    setListFeedback(null)
    setSecretFeedback(null)
  }

  const openAppWorkspace = (id: string, section: EditorSection = 'general') => {
    setViewMode('edit')
    setSelectedAppId(id)
    setActiveSection(section)
    setSecretsPage(1)
    setAppFeedback(null)
    setListFeedback(null)
    setSecretFeedback(null)
  }

  const handleSaveApplication = async (draft: ApplicationFormDraft) => {
    if (!session || !isAdmin) return

    setSavingApp(true)
    setAppFeedback(null)
    try {
      const csrf = await resolveCsrf()
      const payload = draftToRequest(draft)
      if (viewMode === 'create') {
        const created = await createApplication(session.accessToken, csrf, payload)
        setViewMode('edit')
        setSelectedAppId(created.id)
        setActiveSection('general')
        setAppFeedback({
          kind: 'success',
          text: `Aplicación "${created.name}" creada correctamente. Ahora puedes agregar secretos en la pestaña "4. Secretos".`,
        })
      } else if (effectiveSelectedAppId) {
        const updated = await updateApplication(session.accessToken, csrf, effectiveSelectedAppId, payload)
        setAppFeedback({ kind: 'success', text: `Configuración de "${updated.name}" actualizada.` })
      }
      appsResource.reload()
      detailResource.reload()
    } catch (error) {
      setAppFeedback({ kind: 'error', text: getApiErrorMessage(error) })
    } finally {
      setSavingApp(false)
    }
  }

  const handleDeleteApplicationById = async (targetId: string) => {
    if (!session || !isAdmin) return

    setSavingApp(true)
    setAppFeedback(null)
    setListFeedback(null)
    try {
      const csrf = await resolveCsrf()
      await deleteApplication(session.accessToken, csrf, targetId)
      if (effectiveSelectedAppId === targetId) {
        setViewMode('list')
        setSelectedAppId(null)
      }
      setListFeedback({ kind: 'success', text: 'Aplicación eliminada correctamente.' })
      appsResource.reload()
    } catch (error) {
      const message = getApiErrorMessage(error)
      if (viewMode === 'list') {
        setListFeedback({ kind: 'error', text: message })
      } else {
        setAppFeedback({ kind: 'error', text: message })
      }
    } finally {
      setSavingApp(false)
    }
  }

  const handleSaveSecret = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!session || !isAdmin || !effectiveSelectedAppId) return

    const secretKey = secretForm.secretKey.trim()
    const secretValue = secretForm.value
    if (!secretKey || !secretValue) {
      setSecretFeedback({ kind: 'error', text: 'Indica la clave y el valor del secreto.' })
      return
    }

    setSavingSecret(true)
    setSecretFeedback(null)
    try {
      const csrf = await resolveCsrf()
      const saved = await upsertApplicationSecret(session.accessToken, csrf, effectiveSelectedAppId, secretKey, {
        value: secretValue,
        description: secretForm.description.trim() || null,
      })
      setSecretForm({ secretKey: '', value: '', description: '' })
      setShowSecretValue(false)
      setSecretFeedback({
        kind: 'success',
        text: `Secreto "${saved.secretKey}" cifrado y guardado (versión ${saved.keyVersion}, vista ${saved.maskedPreview}).`,
      })
      appsResource.reload()
      detailResource.reload()
    } catch (error) {
      setSecretForm((current) => ({ ...current, value: '' }))
      setSecretFeedback({ kind: 'error', text: getApiErrorMessage(error) })
    } finally {
      setSavingSecret(false)
    }
  }

  const handleDeleteSecret = async (secretKey: string) => {
    if (!session || !isAdmin || !effectiveSelectedAppId) return

    setDeletingSecretKey(secretKey)
    setSecretFeedback(null)
    try {
      const csrf = await resolveCsrf()
      await deleteApplicationSecret(session.accessToken, csrf, effectiveSelectedAppId, secretKey)
      setSecretFeedback({ kind: 'success', text: `Secreto "${secretKey}" eliminado.` })
      appsResource.reload()
      detailResource.reload()
    } catch (error) {
      setSecretFeedback({ kind: 'error', text: getApiErrorMessage(error) })
    } finally {
      setDeletingSecretKey(null)
    }
  }

  const loadedDetail = detailResource.status === 'ready' ? detailResource.data : null
  const creatingApp = viewMode === 'create'
  const sheetOpen = viewMode !== 'list'
  const effectiveEditorSection: EditorSection = creatingApp && activeSection === 'secrets'
    ? 'general'
    : activeSection

  useEffect(() => {
    if (!sheetOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') openList()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [sheetOpen, openList])

  return (
    <div className="page-stack settings-single-col">
      <h2 className="sr-only">Ajustes</h2>
      <div className="settings-top-bar">
        <div className="ios-segmented-control" role="tablist" aria-label="Subsecciones de ajustes">
          {SETTINGS_TABS.map((tab) => {
            const active = settingsTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`ios-segment${active ? ' is-active' : ''}`}
                onClick={() => {
                  setViewMode('list')
                  setSettingsTab(tab.id)
                  const next = new URLSearchParams(searchParams)
                  next.set('tab', tab.id)
                  setSearchParams(next, { replace: true })
                }}
              >
                {tab.label}
              </button>
            )
          })}
        </div>
        {settingsTab === 'applications' && isAdmin && (
          <button type="button" className="button button-primary profile-save-btn" onClick={startCreateApp}>
            + Nueva aplicación
          </button>
        )}
      </div>

      {initialSkeleton ? (
        <SettingsSkeleton label="Cargando aplicaciones…" />
      ) : (
        <div className="settings-stage section-fade-in">
          {!isAdmin && settingsTab === 'applications' && (
            <p className="data-limit" role="note">
              Modo solo lectura (OPERADOR): solo un usuario ADMIN puede crear, editar o eliminar configuraciones y secretos.
            </p>
          )}

          {settingsTab === 'api' && (
            <ApiIntegrationGuide onStartCreateApp={startCreateApp} isAdmin={isAdmin} />
          )}

          {settingsTab === 'rules' && (
            <RulesPage embedded />
          )}

          {settingsTab === 'applications' && (
            <ApplicationsTableSection
              appsResource={appsResource}
              isAdmin={isAdmin}
              savingApp={savingApp}
              listFeedback={listFeedback}
              onOpenAppWorkspace={openAppWorkspace}
              onDeleteApplicationById={handleDeleteApplicationById}
            />
          )}

          {sheetOpen && (
            <ApplicationEditorSheet
              creatingApp={creatingApp}
              effectiveEditorSection={effectiveEditorSection}
              onChangeSection={setActiveSection}
              onClose={openList}
              detailResource={detailResource}
              loadedDetail={loadedDetail}
              isAdmin={isAdmin}
              savingApp={savingApp}
              appFeedback={appFeedback}
              onSaveApplication={handleSaveApplication}
              onDeleteApplicationById={handleDeleteApplicationById}
              secretsPage={secretsPage}
              onChangeSecretsPage={setSecretsPage}
              secretForm={secretForm}
              onChangeSecretForm={setSecretForm}
              showSecretValue={showSecretValue}
              onToggleShowSecretValue={() => setShowSecretValue((current) => !current)}
              savingSecret={savingSecret}
              deletingSecretKey={deletingSecretKey}
              secretFeedback={secretFeedback}
              onClearSecretFeedback={() => setSecretFeedback(null)}
              onSaveSecret={handleSaveSecret}
              onDeleteSecret={handleDeleteSecret}
            />
          )}
        </div>
      )}
    </div>
  )
}
