import { request } from '../../shared/api/client'

export interface RecoveryPolicy { service: string; enabled: boolean; failures: number; maxAttempts: number; cooldownSeconds: number; version: number }
export type IncidentState = 'PENDING' | 'BLOCKED' | 'RECOVERING' | 'VERIFYING' | 'FAILED' | 'EXHAUSTED' | 'REVIEW' | 'RESOLVED' | 'REPLACED'
export type AttemptState = 'RESERVED' | 'VERIFYING' | 'SUCCEEDED' | 'FAILED' | 'SKIPPED' | 'UNKNOWN'
export interface RecoveryAttempt { id: string; requestId: string; state: AttemptState; approvedBy: string; actorId: string; startedAt: number; finishedAt: number | null; result: string }
export interface RecoveryIncident { id: string; service: string; containerId: string; state: IncidentState; detectedAt: number; updatedAt: number; failedChecks: number; reason: string; attempts: RecoveryAttempt[] }
export interface RecoverySnapshot {
  mode: 'manual' | 'disabled'; checkedAt: number | null; observerAvailable: boolean; storageAvailable: boolean
  verificationSeconds: number; hourlyLimit: number; policies: RecoveryPolicy[]
  services: { service: string; container: string | null; state: 'HEALTHY' | 'FAILED' | 'STARTING' | 'UNKNOWN'; failedChecks: number; blockedBy: string[] }[]
  incidents: RecoveryIncident[]
}

async function call<T>(token: string, path: string, method: 'GET' | 'POST' | 'PUT' = 'GET', body?: unknown, csrf?: string): Promise<T> {
  return request<T>(`/api/v1/container-recovery${path}`, { token, method, body, csrf })
}
export const getRecovery = (token: string) => call<RecoverySnapshot>(token, '')
export const savePolicy = (token: string, policy: RecoveryPolicy, csrf: string) => {
  const { service, ...body } = policy
  return call<RecoveryPolicy>(token, `/policies/${encodeURIComponent(service)}`, 'PUT', body, csrf)
}
export const approveRecovery = (token: string, id: string, requestId: string, csrf: string) => call<{status: string; attemptId?: string}>(token, `/incidents/${encodeURIComponent(id)}/approve`, 'POST', { requestId }, csrf)
