import type { Dispatch, FormEvent, SetStateAction } from 'react'
import { createPortal } from 'react-dom'
import type { SupervisedApplicationDetail } from '../../../shared/api/contracts'
import type { ResourceState } from '../../../shared/api/useResource'
import { getApiErrorMessage } from '../../../shared/ui/ResourceMessage'
import { ApplicationEditorForm } from './ApplicationEditorForm'
import { ApplicationSecretsSection } from './ApplicationSecretsSection'
import {
  detailToDraft,
  emptyApplicationDraft,
  type ApplicationFormDraft,
  type EditorSection,
  type SecretFormDraft,
  type SettingsFeedback,
} from './settingsFormHelpers'

interface ApplicationEditorSheetProps {
  creatingApp: boolean
  effectiveEditorSection: EditorSection
  onChangeSection: (section: EditorSection) => void
  onClose: () => void
  detailResource: ResourceState<SupervisedApplicationDetail | null> & { reload: () => void }
  loadedDetail: SupervisedApplicationDetail | null
  isAdmin: boolean
  savingApp: boolean
  appFeedback: SettingsFeedback | null
  onSaveApplication: (draft: ApplicationFormDraft) => Promise<void>
  onDeleteApplicationById: (targetId: string) => Promise<void>
  secretsPage: number
  onChangeSecretsPage: Dispatch<SetStateAction<number>>
  secretForm: SecretFormDraft
  onChangeSecretForm: Dispatch<SetStateAction<SecretFormDraft>>
  showSecretValue: boolean
  onToggleShowSecretValue: () => void
  savingSecret: boolean
  deletingSecretKey: string | null
  secretFeedback: SettingsFeedback | null
  onClearSecretFeedback: () => void
  onSaveSecret: (event: FormEvent<HTMLFormElement>) => Promise<void>
  onDeleteSecret: (secretKey: string) => Promise<void>
}

export function ApplicationEditorSheet({
  creatingApp,
  effectiveEditorSection,
  onChangeSection,
  onClose,
  detailResource,
  loadedDetail,
  isAdmin,
  savingApp,
  appFeedback,
  onSaveApplication,
  onDeleteApplicationById,
  secretsPage,
  onChangeSecretsPage,
  secretForm,
  onChangeSecretForm,
  showSecretValue,
  onToggleShowSecretValue,
  savingSecret,
  deletingSecretKey,
  secretFeedback,
  onClearSecretFeedback,
  onSaveSecret,
  onDeleteSecret,
}: ApplicationEditorSheetProps) {
  return createPortal(
    <div
      className="settings-sheet-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <aside
        className="settings-sheet-panel"
        role="dialog"
        aria-modal="true"
        aria-label={creatingApp ? 'Nueva aplicación' : (loadedDetail?.name ?? 'Configurar aplicación')}
      >
        <div className="settings-sheet-top">
          <div className="settings-sheet-header">
            <div>
              <h3>{creatingApp ? 'Nueva aplicación' : (loadedDetail?.name ?? 'Aplicación')}</h3>
              {!creatingApp && loadedDetail && (
                <p>{loadedDetail.slug} · {loadedDetail.environment}</p>
              )}
            </div>
            <button
              type="button"
              className="settings-sheet-close-btn"
              onClick={onClose}
              aria-label="Cerrar panel"
            >
              ×
            </button>
          </div>

          <div className="settings-sheet-tabs">
            <div className="ios-segmented-control" role="tablist" aria-label="Secciones de configuración">
              <button
                type="button"
                role="tab"
                aria-selected={effectiveEditorSection === 'general'}
                className={`ios-segment ${effectiveEditorSection === 'general' ? 'is-active' : ''}`}
                onClick={() => onChangeSection('general')}
              >
                Datos generales
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={effectiveEditorSection === 'thresholds'}
                className={`ios-segment ${effectiveEditorSection === 'thresholds' ? 'is-active' : ''}`}
                onClick={() => onChangeSection('thresholds')}
              >
                Umbrales
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={effectiveEditorSection === 'services'}
                className={`ios-segment ${effectiveEditorSection === 'services' ? 'is-active' : ''}`}
                onClick={() => onChangeSection('services')}
              >
                Servicios {!creatingApp && loadedDetail ? `(${loadedDetail.services.length})` : ''}
              </button>
              {!creatingApp && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={effectiveEditorSection === 'secrets'}
                  className={`ios-segment ${effectiveEditorSection === 'secrets' ? 'is-active' : ''}`}
                  onClick={() => onChangeSection('secrets')}
                >
                  Secretos {loadedDetail ? `(${loadedDetail.secrets.length})` : ''}
                </button>
              )}
            </div>
          </div>
        </div>

        <section className={`settings-sheet-body${effectiveEditorSection !== 'secrets' ? ' is-form-host' : ''}`}>
          {!creatingApp && detailResource.status === 'loading' && (
            <p className="notice" role="status">Cargando detalle de la aplicación…</p>
          )}
          {!creatingApp && detailResource.status === 'error' && (
            <div className="notice notice-error" role="alert">
              <p>{getApiErrorMessage(detailResource.error)}</p>
              <button className="button button-secondary" type="button" onClick={detailResource.reload}>
                Reintentar
              </button>
            </div>
          )}

          {effectiveEditorSection !== 'secrets' && (
            creatingApp ? (
              <ApplicationEditorForm
                key="create-new-app"
                initialDraft={emptyApplicationDraft()}
                creatingApp={true}
                activeSection={effectiveEditorSection}
                isAdmin={isAdmin}
                savingApp={savingApp}
                appFeedback={appFeedback}
                onSectionChange={onChangeSection}
                onSave={onSaveApplication}
                onCancel={onClose}
                onDelete={() => Promise.resolve()}
              />
            ) : loadedDetail ? (
              <ApplicationEditorForm
                key={`${loadedDetail.id}-${loadedDetail.updatedAt}`}
                initialDraft={detailToDraft(loadedDetail)}
                creatingApp={false}
                activeSection={effectiveEditorSection}
                isAdmin={isAdmin}
                savingApp={savingApp}
                appFeedback={appFeedback}
                onSectionChange={onChangeSection}
                onSave={onSaveApplication}
                onCancel={onClose}
                onDelete={() => onDeleteApplicationById(loadedDetail.id)}
              />
            ) : null
          )}

          {!creatingApp && effectiveEditorSection === 'secrets' && loadedDetail && (
            <ApplicationSecretsSection
              secretsList={loadedDetail.secrets ?? []}
              isAdmin={isAdmin}
              secretsPage={secretsPage}
              onChangeSecretsPage={onChangeSecretsPage}
              secretForm={secretForm}
              onChangeSecretForm={onChangeSecretForm}
              showSecretValue={showSecretValue}
              onToggleShowSecretValue={onToggleShowSecretValue}
              savingSecret={savingSecret}
              deletingSecretKey={deletingSecretKey}
              secretFeedback={secretFeedback}
              onClearSecretFeedback={onClearSecretFeedback}
              onSaveSecret={onSaveSecret}
              onDeleteSecret={onDeleteSecret}
            />
          )}
        </section>
      </aside>
    </div>,
    document.body,
  )
}
