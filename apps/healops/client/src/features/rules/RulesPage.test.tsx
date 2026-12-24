import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { evaluateRules, getRuleAssessment, getRules, listApplications } from '../../shared/api/client'
import type {
  RuleAssessmentResponse,
  RuleCatalog,
  RuleEvaluationResult,
  SupervisedApplicationList,
} from '../../shared/api/contracts'
import { RulesPage } from './RulesPage'

const auth = vi.hoisted(() => ({
  session: {
    accessToken: 'memory-token',
    userId: 'admin-1',
    username: 'admin',
    role: 'ADMIN' as const,
    expiresAtMs: 1,
  },
  csrfToken: 'csrf-token-1',
}))

vi.mock('../../shared/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../shared/api/client')>()
  return {
    ...actual,
    getRules: vi.fn(),
    getRuleAssessment: vi.fn(),
    listApplications: vi.fn(),
    evaluateRules: vi.fn(),
  }
})
vi.mock('../auth/AuthContext', () => ({ useAuth: () => auth }))

afterEach(() => {
  cleanup()
})

const sampleCatalog: RuleCatalog = {
  items: [
    {
      id: 'rule-service-down',
      name: 'Servicio caído',
      category: 'HEALTH',
      description: 'Detecta cuando un servicio supervisado deja de responder.',
      severity: 'CRITICAL',
      enabled: true,
      conditionSummary: 'serviceUp == false',
      eligibleForDecision: true,
    },
    {
      id: 'rule-http-5xx-spike',
      name: 'Pico HTTP 5xx',
      category: 'HEALTH',
      description: 'Detecta tasas de error HTTP 5xx por encima del umbral configurado.',
      severity: 'WARNING',
      enabled: true,
      conditionSummary: 'http5xxRate >= http5xxRateThreshold',
      eligibleForDecision: true,
    },
  ],
}

const sampleAssessment: RuleAssessmentResponse = {
  status: 'AVAILABLE',
  riskLevel: 'LOW',
  riskScore: 0.12,
  horizonSeconds: 60,
  eligibleForDecision: true,
  observedAt: '2026-12-24T19:45:00Z',
  summary: 'Todos los servicios se mantienen dentro de los umbrales configurados.',
  matchedRules: [
    {
      ruleId: 'rule-http-5xx-spike',
      ruleName: 'Pico HTTP 5xx',
      category: 'HEALTH',
      severity: 'INFO',
      triggered: false,
      reason: 'Tasa 5xx dentro del rango normal.',
      observedValue: 0.001,
      threshold: 0.01,
    },
  ],
}

const sampleApplications: SupervisedApplicationList = {
  items: [
    {
      id: '11111111-1111-4111-8111-111111111101',
      slug: 'microservices-lab',
      name: 'Microservices Lab',
      description: 'Laboratorio de tres microservicios',
      environment: 'LOCAL',
      enabled: true,
      prometheusBaseUrl: 'http://127.0.0.1:9090',
      scrapeIntervalSeconds: 3,
      serviceCount: 3,
      secretCount: 0,
      updatedAt: '2026-12-24T19:40:00Z',
    },
  ],
}

describe('RulesPage deterministic rule assessment and evaluator', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getRules).mockResolvedValue(sampleCatalog)
    vi.mocked(getRuleAssessment).mockResolvedValue(sampleAssessment)
    vi.mocked(listApplications).mockResolvedValue(sampleApplications)
  })

  it('renders live rule assessment and active rule catalog', async () => {
    render(<RulesPage />)

    expect(await screen.findByText('12.0%')).toBeTruthy()
    expect(screen.getByText('Todos los servicios se mantienen dentro de los umbrales configurados.')).toBeTruthy()
    expect(await screen.findByText('Servicio caído')).toBeTruthy()
    expect(screen.getByText('rule-service-down')).toBeTruthy()
    expect(getRules).toHaveBeenCalledWith('memory-token')
    expect(getRuleAssessment).toHaveBeenCalledWith('memory-token')
  })

  it('applies presets, evaluates deterministic rules, and displays matchedRules', async () => {
    const evalResponse: RuleEvaluationResult = {
      serviceId: 'microservices-orders',
      state: 'DEGRADED',
      severity: 'CRITICAL',
      riskLevel: 'HIGH',
      riskScore: 0.84,
      probableCauseCode: 'HTTP_5XX_SPIKE',
      probableCause: 'Tasa HTTP 5xx (14.0%) supera el umbral permitido.',
      recommendedAction: 'Revisar registros y dependencias de Pedidos.',
      evaluatedAt: '2026-12-24T19:46:00Z',
      thresholdsUsed: {
        http5xxRateThreshold: 0.01,
        latencyP95MsThreshold: 500,
        cpuUsageThreshold: 0.85,
        memoryUsageThreshold: 0.85,
        staleAfterSeconds: 15,
      },
      matchedRules: [
        {
          ruleId: 'rule-http-5xx-spike',
          ruleName: 'Pico HTTP 5xx',
          category: 'HEALTH',
          severity: 'CRITICAL',
          triggered: true,
          reason: 'http5xxRate 0.14 >= 0.01',
          observedValue: 0.14,
          threshold: 0.01,
        },
      ],
    }
    vi.mocked(evaluateRules).mockResolvedValueOnce(evalResponse)

    render(<RulesPage />)

    await screen.findByText('Microservices Lab (microservices-lab)')

    fireEvent.change(screen.getByLabelText('Aplicación objetivo'), {
      target: { value: '11111111-1111-4111-8111-111111111101' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Pico HTTP 5xx' }))
    fireEvent.click(screen.getByRole('button', { name: 'Evaluar reglas' }))

    await waitFor(() => expect(evaluateRules).toHaveBeenCalledTimes(1))
    expect(evaluateRules).toHaveBeenCalledWith(
      'memory-token',
      'csrf-token-1',
      expect.objectContaining({
        applicationId: '11111111-1111-4111-8111-111111111101',
        serviceId: 'microservices-orders',
        serviceUp: true,
        http5xxRate: 0.14,
      }),
    )

    expect(await screen.findByText('HTTP_5XX_SPIKE')).toBeTruthy()
    expect(screen.getByText('Tasa HTTP 5xx (14.0%) supera el umbral permitido.')).toBeTruthy()
    expect(screen.getByText('Revisar registros y dependencias de Pedidos.')).toBeTruthy()
    expect(screen.getByText('84.0%')).toBeTruthy()
    expect(screen.getByText('http5xxRate 0.14 >= 0.01')).toBeTruthy()
  })
})
