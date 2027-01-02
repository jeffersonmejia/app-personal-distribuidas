import type { Dispatch, FormEvent, SetStateAction } from 'react'
import type { ApplicationSecretMetadata } from '../../../shared/api/contracts'
import { EmptyState } from '../../../shared/ui/ResourceMessage'
import {
  formatSpanishRelativeDate,
  SECRETS_PER_PAGE,
  type SecretFormDraft,
  type SettingsFeedback,
} from './settingsFormHelpers'

interface ApplicationSecretsSectionProps {
  secretsList: ApplicationSecretMetadata[]
  isAdmin: boolean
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

export function ApplicationSecretsSection({
  secretsList,
  isAdmin,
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
}: ApplicationSecretsSectionProps) {
  const totalSecretPages = Math.max(1, Math.ceil(secretsList.length / SECRETS_PER_PAGE))
  const safeSecretsPage = Math.min(secretsPage, totalSecretPages)
  const secretsStart = (safeSecretsPage - 1) * SECRETS_PER_PAGE
  const pagedSecrets = secretsList.slice(secretsStart, secretsStart + SECRETS_PER_PAGE)

  return (
    <div className="settings-section-panel">
      <p className="settings-helper">
        Los secretos se cifran con AES-256-GCM en el servidor; aquí solo se muestra su vista enmascarada.
      </p>

      {secretFeedback && (
        <p
          className={secretFeedback.kind === 'error' ? 'field-error' : 'feedback-success'}
          role={secretFeedback.kind === 'error' ? 'alert' : 'status'}
        >
          {secretFeedback.text}
        </p>
      )}

      {secretsList.length === 0 ? (
        <EmptyState>Esta aplicación no tiene secretos registrados todavía.</EmptyState>
      ) : (
        <>
          <div className="crud-table-wrap">
            <table className="crud-table" aria-label="Secretos de la aplicación">
              <thead>
                <tr>
                  <th>Clave</th>
                  <th>Descripción</th>
                  <th>Vista enmascarada</th>
                  <th>Versión</th>
                  <th>Actualizado</th>
                  {isAdmin && <th>Acciones</th>}
                </tr>
              </thead>
              <tbody>
                {pagedSecrets.map((secret) => (
                  <tr key={secret.id}>
                    <td><strong><code>{secret.secretKey}</code></strong></td>
                    <td>{secret.description ?? '—'}</td>
                    <td><code>{secret.maskedPreview}</code></td>
                    <td>v{secret.keyVersion}</td>
                    <td className="crud-date" title={formatSpanishRelativeDate(secret.updatedAt).full}>
                      {formatSpanishRelativeDate(secret.updatedAt).label}
                    </td>
                    {isAdmin && (
                      <td className="crud-table-actions">
                        <div className="inline-actions">
                          <button
                            type="button"
                            className="button button-secondary"
                            onClick={() => {
                              onChangeSecretForm({
                                secretKey: secret.secretKey,
                                value: '',
                                description: secret.description ?? '',
                              })
                              onClearSecretFeedback()
                            }}
                          >
                            Rotar
                          </button>
                          <button
                            type="button"
                            className="button button-quiet button-danger"
                            disabled={deletingSecretKey === secret.secretKey}
                            onClick={() => void onDeleteSecret(secret.secretKey)}
                          >
                            {deletingSecretKey === secret.secretKey ? 'Eliminando…' : 'Eliminar secreto'}
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {totalSecretPages > 1 && (
            <div className="pagination">
              <span>
                Mostrando {secretsStart + 1}–{Math.min(secretsStart + SECRETS_PER_PAGE, secretsList.length)} de {secretsList.length} secretos · Página {safeSecretsPage} de {totalSecretPages}
              </span>
              <div>
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={safeSecretsPage <= 1}
                  onClick={() => onChangeSecretsPage((page) => Math.max(1, page - 1))}
                >
                  Anterior
                </button>
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={safeSecretsPage >= totalSecretPages}
                  onClick={() => onChangeSecretsPage((page) => Math.min(totalSecretPages, page + 1))}
                >
                  Siguiente
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {isAdmin && (
        <form className="evaluator-form settings-subcard" onSubmit={(event) => void onSaveSecret(event)}>
          <h4>Agregar o rotar secreto</h4>
          <div className="form-grid">
            <div className="form-field">
              <label htmlFor="secret-key">Clave del secreto</label>
              <input
                id="secret-key"
                type="text"
                required
                placeholder="LAB_AUTH_BOOTSTRAP_KEY"
                value={secretForm.secretKey}
                onChange={(event) => onChangeSecretForm((current) => ({ ...current, secretKey: event.target.value }))}
              />
              <small className="field-hint">Si ya existe esa clave, se rotará a una nueva versión.</small>
            </div>

            <div className="form-field">
              <label htmlFor="secret-value">Valor secreto</label>
              <div className="secret-input-wrap">
                <input
                  id="secret-value"
                  type={showSecretValue ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={secretForm.value}
                  onChange={(event) => onChangeSecretForm((current) => ({ ...current, value: event.target.value }))}
                />
                <button
                  type="button"
                  className="button button-quiet"
                  aria-label={showSecretValue ? 'Ocultar valor secreto' : 'Mostrar valor secreto'}
                  aria-pressed={showSecretValue}
                  onClick={onToggleShowSecretValue}
                >
                  {showSecretValue ? 'Ocultar' : 'Ver'}
                </button>
              </div>
              <small className="field-hint">El campo se limpia automáticamente al guardarlo.</small>
            </div>

            <div className="form-field">
              <label htmlFor="secret-description">Descripción (opcional)</label>
              <input
                id="secret-description"
                type="text"
                placeholder="Para qué usa este secreto la aplicación"
                value={secretForm.description}
                onChange={(event) => onChangeSecretForm((current) => ({ ...current, description: event.target.value }))}
              />
            </div>
          </div>

          <div className="inline-actions">
            <button type="submit" className="button button-primary" disabled={savingSecret}>
              {savingSecret ? 'Guardando secreto…' : 'Guardar secreto'}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
