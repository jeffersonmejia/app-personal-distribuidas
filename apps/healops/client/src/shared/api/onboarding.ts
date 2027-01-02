import { loadCsrfToken, request } from './client'
import type {
  BillingCheckoutResponse,
  BillingVerifyResponse,
  OAuthProvidersResponse,
  OnboardingStateResponse,
  PlanQuotaSummary,
  SetupOverviewResponse,
  SetupSectionId,
  SetupSelfTestResponse,
} from './contracts'

const apiBase = ((import.meta.env.VITE_AIOPS_API_BASE_URL as string | undefined) ?? '').replace(/\/$/, '')

export type OAuthProvider = 'google' | 'github'

export interface CreateWorkspaceRequest {
  workspaceName: string
  workspaceSlug?: string
  acceptLegal: boolean
}

export interface SaveSetupSecretsRequest {
  section: SetupSectionId
  provider?: string
  secrets: Record<string, string>
}

export interface VerifyBillingParams {
  subscriptionId?: string | null
  baToken?: string | null
  tokenParam?: string | null
  signal?: AbortSignal
}

async function resolveCsrf(csrf?: string | null): Promise<string> {
  if (csrf) return csrf
  return loadCsrfToken()
}

export function getOAuthProviders(signal?: AbortSignal): Promise<OAuthProvidersResponse> {
  return request<OAuthProvidersResponse>('/api/v1/auth/oauth/providers', {
    ...(signal ? { signal } : {}),
  })
}

export function getOAuthStartUrl(provider: OAuthProvider): string {
  return `${apiBase}/api/v1/auth/oauth/${provider}/start`
}

export function getSetupStatus(options?: {
  token?: string | null
  signal?: AbortSignal
}): Promise<SetupOverviewResponse> {
  return request<SetupOverviewResponse>('/api/v1/setup/status', {
    ...(options?.token ? { token: options.token } : {}),
    ...(options?.signal ? { signal: options.signal } : {}),
  })
}

export async function saveSetupSecrets(
  payload: SaveSetupSecretsRequest,
  options?: { token?: string | null; csrf?: string | null },
): Promise<SetupOverviewResponse> {
  const csrf = await resolveCsrf(options?.csrf)
  return request<SetupOverviewResponse>('/api/v1/setup/secrets', {
    method: 'PUT',
    csrf,
    body: payload,
    ...(options?.token ? { token: options.token } : {}),
  })
}

export async function testSetupSection(
  section: SetupSectionId,
  options?: { token?: string | null; csrf?: string | null; provider?: string },
): Promise<SetupSelfTestResponse> {
  const csrf = await resolveCsrf(options?.csrf)
  return request<SetupSelfTestResponse>(`/api/v1/setup/test/${encodeURIComponent(section)}`, {
    method: 'POST',
    csrf,
    timeoutMs: 30_000,
    ...(options?.token ? { token: options.token } : {}),
    ...(options?.provider ? { body: { provider: options.provider } } : {}),
  })
}

export function getOnboardingState(
  token: string,
  signal?: AbortSignal,
): Promise<OnboardingStateResponse> {
  return request<OnboardingStateResponse>('/api/v1/onboarding/state', {
    token,
    ...(signal ? { signal } : {}),
  })
}

export async function createOnboardingWorkspace(
  token: string,
  csrf: string | null,
  payload: CreateWorkspaceRequest,
): Promise<OnboardingStateResponse> {
  const resolvedCsrf = await resolveCsrf(csrf)
  return request<OnboardingStateResponse>('/api/v1/onboarding/workspace', {
    method: 'POST',
    token,
    csrf: resolvedCsrf,
    body: payload,
  })
}

export async function selectFreePlan(
  token: string,
  csrf: string | null,
): Promise<OnboardingStateResponse> {
  const resolvedCsrf = await resolveCsrf(csrf)
  return request<OnboardingStateResponse>('/api/v1/onboarding/select-free-plan', {
    method: 'POST',
    token,
    csrf: resolvedCsrf,
  })
}

export function getPlanQuota(
  token: string,
  signal?: AbortSignal,
): Promise<PlanQuotaSummary> {
  return request<PlanQuotaSummary>('/api/v1/billing/quota', {
    token,
    ...(signal ? { signal } : {}),
  })
}

export async function createBillingCheckout(
  token: string,
  csrf: string | null,
): Promise<BillingCheckoutResponse> {
  const resolvedCsrf = await resolveCsrf(csrf)
  return request<BillingCheckoutResponse>('/api/v1/billing/subscriptions/checkout', {
    method: 'POST',
    token,
    csrf: resolvedCsrf,
    timeoutMs: 25_000,
  })
}

export function verifyBillingSubscription(
  token: string,
  params?: VerifyBillingParams,
): Promise<BillingVerifyResponse> {
  const search = new URLSearchParams()
  if (params?.subscriptionId?.trim()) search.set('subscription_id', params.subscriptionId.trim())
  if (params?.baToken?.trim()) search.set('ba_token', params.baToken.trim())
  if (params?.tokenParam?.trim()) search.set('token', params.tokenParam.trim())
  const suffix = search.toString() ? `?${search.toString()}` : ''
  return request<BillingVerifyResponse>(`/api/v1/billing/subscriptions/verify${suffix}`, {
    token,
    ...(params?.signal ? { signal: params.signal } : {}),
  })
}

export function slugifyWorkspaceName(raw: string): string {
  const normalized = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '')
  return normalized
}
