import { useState, type ReactNode } from 'react'
import { getOAuthStartUrl } from '../../shared/api/onboarding'
import { SfIcon } from '../../shared/ui/SfIcon'
import '../onboarding/onboarding.css'

export interface FederatedLoginPanelProps {
  googleEnabled?: boolean
  githubEnabled?: boolean
  localFallbackEnabled?: boolean
  disabled?: boolean
  oauthError?: string | null
  localFormSlot?: ReactNode
  defaultShowLocalForm?: boolean
}

function GoogleBrandMark() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true" className="fed-oauth-mark">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.63v3.01h3.88c2.27-2.09 3.54-5.17 3.54-8.88Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.94-2.91l-3.88-3.01c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.96H1.28v3.11A11.99 11.99 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.27A7.18 7.18 0 0 1 4.9 12c0-.79.14-1.55.38-2.27V6.62H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.38l4-3.11Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A11.99 11.99 0 0 0 1.28 6.62l4 3.11C6.23 6.88 8.88 4.77 12 4.77Z"
      />
    </svg>
  )
}

function GitHubBrandMark() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="fed-oauth-mark">
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M12 2C6.48 2 2 6.58 2 12.23c0 4.52 2.87 8.35 6.84 9.7.5.1.68-.22.68-.49 0-.24-.01-1.04-.01-1.88-2.78.62-3.37-1.21-3.37-1.21-.45-1.18-1.11-1.5-1.11-1.5-.91-.64.07-.63.07-.63 1 .07 1.53 1.06 1.53 1.06.89 1.56 2.34 1.11 2.91.85.09-.66.35-1.11.63-1.36-2.22-.26-4.56-1.14-4.56-5.07 0-1.12.39-2.03 1.03-2.75-.1-.26-.45-1.3.1-2.71 0 0 .84-.28 2.75 1.05A9.38 9.38 0 0 1 12 6.84c.85 0 1.71.12 2.51.35 1.91-1.33 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.63 1.03 2.75 0 3.94-2.34 4.81-4.57 5.06.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.82 0 .27.18.6.69.49A10.22 10.22 0 0 0 22 12.23C22 6.58 17.52 2 12 2Z"
      />
    </svg>
  )
}

export function FederatedLoginPanel({
  googleEnabled = true,
  githubEnabled = true,
  localFallbackEnabled = false,
  disabled = false,
  oauthError = null,
  localFormSlot,
  defaultShowLocalForm = false,
}: FederatedLoginPanelProps) {
  const hasOAuth = googleEnabled || githubEnabled
  const [showLocalForm, setShowLocalForm] = useState(
    () => defaultShowLocalForm || (!hasOAuth && localFallbackEnabled),
  )

  const handleOAuthRedirect = (provider: 'google' | 'github') => {
    if (disabled) return
    window.location.assign(getOAuthStartUrl(provider))
  }

  return (
    <div className="fed-login-panel">
      {oauthError && (
        <div className="fed-login-alert" role="alert" aria-live="polite">
          <SfIcon name="exclamation" size={16} className="fed-login-alert-icon" />
          <span>{oauthError}</span>
        </div>
      )}

      {hasOAuth && (
        <div className="fed-oauth-stack">
          {googleEnabled && (
            <button
              type="button"
              className="fed-oauth-btn fed-oauth-btn-google"
              disabled={disabled}
              onClick={() => handleOAuthRedirect('google')}
            >
              <GoogleBrandMark />
              <span>Continuar con Google</span>
            </button>
          )}
          {githubEnabled && (
            <button
              type="button"
              className="fed-oauth-btn fed-oauth-btn-github"
              disabled={disabled}
              onClick={() => handleOAuthRedirect('github')}
            >
              <GitHubBrandMark />
              <span>Continuar con GitHub</span>
            </button>
          )}
        </div>
      )}

      {!hasOAuth && !localFallbackEnabled && (
        <div className="fed-login-empty" role="status">
          <SfIcon name="shieldCheck" size={18} />
          <span>No hay proveedores de acceso configurados en este entorno.</span>
        </div>
      )}

      {localFallbackEnabled && localFormSlot && (
        <div className="fed-local-section">
          {hasOAuth && (
            <div className="fed-divider" role="separator">
              <span className="fed-divider-line" aria-hidden="true" />
              <button
                type="button"
                className="fed-local-toggle"
                aria-expanded={showLocalForm}
                onClick={() => setShowLocalForm((current) => !current)}
              >
                <SfIcon name="lock" size={13} />
                <span>{showLocalForm ? 'Ocultar acceso administrativo' : 'Acceso administrativo local'}</span>
              </button>
              <span className="fed-divider-line" aria-hidden="true" />
            </div>
          )}

          {showLocalForm && <div className="fed-local-slot">{localFormSlot}</div>}
        </div>
      )}
    </div>
  )
}
