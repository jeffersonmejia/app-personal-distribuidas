import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createApplication,
  deleteApplication,
  deleteApplicationSecret,
  getApplication,
  listApplications,
  updateApplication,
  upsertApplicationSecret,
} from '../../shared/api/client'
import type {
  SupervisedApplicationDetail,
  SupervisedApplicationList,
} from '../../shared/api/contracts'
import { SettingsPage } from './SettingsPage'

const auth = vi.hoisted(() => ({
  session: {
    accessToken: 'memory-token',
    userId: 'admin-1',
    username: 'admin',
    role: 'ADMIN' as 'ADMIN' | 'OPERADOR',
    expiresAtMs: 1,
  },
  csrfToken: 'csrf-token-1',
}))

vi.mock('../../shared/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../shared/api/client')>()
  return {
    ...actual,
    listApplications: vi.fn(),
    getApplication: vi.fn(),
    createApplication: vi.fn(),
    updateApplication: vi.fn(),
    deleteApplication: vi.fn(),
    upsertApplicationSecret: vi.fn(),
    deleteApplicationSecret: vi.fn(),
  }
})
vi.mock('../auth/AuthContext', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../auth/AuthContext')>()
  return { ...actual, useAuth: () => auth }
})

afterEach(() => {
  cleanup()
})

const labAppId = '11111111-1111-4111-8111-111111111101'

const labDetail: SupervisedApplicationDetail = {
  id: labAppId,
  slug: 'microservices-lab',
  name: 'Microservices Lab',
  description: 'Laboratorio de 3 microservicios',
  environment: 'LOCAL',
  enabled: true,
  accentColor: '#007AFF',
  prometheusBaseUrl: 'http://127.0.0.1:9090',
  scrapeIntervalSeconds: 3,
  thresholds: {
    http5xxRateThreshold: 0.01,
    latencyP95MsThreshold: 500,
    cpuUsageThreshold: 0.85,
    memoryUsageThreshold: 0.85,
    staleAfterSeconds: 15,
  },
  services: [
    {
      id: '44444444-4444-4444-8444-444444444401',
      serviceKey: 'microservices-auth',
      displayName: 'Auth',
      kind: 'SERVICE',
      baseUrl: 'http://127.0.0.1:18084',
      healthPath: '/actuator/health/readiness',
      metricsPath: '/actuator/prometheus',
      dependsOn: [],
    },
    {
      id: '44444444-4444-4444-8444-444444444402',
      serviceKey: 'microservices-products',
      displayName: 'Productos',
      kind: 'SERVICE',
      baseUrl: 'http://127.0.0.1:18082',
      healthPath: '/actuator/health/readiness',
      metricsPath: '/actuator/prometheus',
      dependsOn: [],
    },
    {
      id: '44444444-4444-4444-8444-444444444403',
      serviceKey: 'microservices-orders',
      displayName: 'Pedidos',
      kind: 'SERVICE',
      baseUrl: 'http://127.0.0.1:18083',
      healthPath: '/actuator/health/readiness',
      metricsPath: '/actuator/prometheus',
      dependsOn: ['microservices-products'],
    },
  ],
  secrets: [
    {
      id: '22222222-2222-4222-8222-222222222201',
      secretKey: 'LAB_AUTH_BOOTSTRAP_KEY',
      description: 'Llave de bootstrap de Auth',
      maskedPreview: '••••wxyz',
      keyVersion: 1,
      createdAt: '2026-12-24T19:40:00Z',
      updatedAt: '2026-12-24T19:40:00Z',
    },
  ],
  createdAt: '2026-12-24T19:40:00Z',
  updatedAt: '2026-12-24T19:40:00Z',
}

const labSummaryList: SupervisedApplicationList = {
  items: [
    {
      id: labAppId,
      slug: labDetail.slug,
      name: labDetail.name,
      description: labDetail.description,
      environment: labDetail.environment,
      enabled: labDetail.enabled,
      accentColor: labDetail.accentColor,
      prometheusBaseUrl: labDetail.prometheusBaseUrl,
      scrapeIntervalSeconds: labDetail.scrapeIntervalSeconds,
      serviceCount: 3,
      secretCount: 1,
      updatedAt: labDetail.updatedAt,
    },
  ],
}

describe('SettingsPage multi-app configuration and encrypted secrets', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    auth.session.role = 'ADMIN'
    vi.mocked(listApplications).mockResolvedValue(labSummaryList)
    vi.mocked(getApplication).mockResolvedValue(labDetail)
  })

  it('loads Microservices Lab, its services, thresholds, and masked secret preview', async () => {
    render(<MemoryRouter><SettingsPage /></MemoryRouter>)

    expect(await screen.findByText('Microservices Lab')).toBeTruthy()
    fireEvent.click(screen.getByText('Microservices Lab'))
    fireEvent.click(await screen.findByRole('tab', { name: /Servicios/ }))
    expect(await screen.findByText('microservices-auth')).toBeTruthy()
    expect(screen.getAllByText('microservices-products')).toHaveLength(2)
    expect(screen.getByText('microservices-orders')).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: /Secretos/ }))
    expect(await screen.findByText('LAB_AUTH_BOOTSTRAP_KEY')).toBeTruthy()
    expect(screen.getByText('••••wxyz')).toBeTruthy()
  })

  it('creates a new application and supports updating/deleting applications as ADMIN', async () => {
    const secondApp: SupervisedApplicationDetail = {
      id: '33333333-3333-4333-8333-333333333301',
      slug: 'billing-suite',
      name: 'Billing Suite',
      description: 'Facturación',
      environment: 'DEVELOPMENT',
      enabled: true,
      accentColor: '#28CD41',
      prometheusBaseUrl: 'http://127.0.0.1:9090',
      scrapeIntervalSeconds: 5,
      thresholds: {
        http5xxRateThreshold: 0.02,
        latencyP95MsThreshold: 400,
        cpuUsageThreshold: 0.8,
        memoryUsageThreshold: 0.8,
        staleAfterSeconds: 20,
      },
      services: [
        {
          id: '44444444-4444-4444-8444-444444444404',
          serviceKey: 'billing-api',
          displayName: 'Billing API',
          kind: 'SERVICE',
          baseUrl: 'http://127.0.0.1:18090',
          healthPath: '/health',
          metricsPath: '/metrics',
          dependsOn: [],
        },
      ],
      secrets: [],
      createdAt: '2026-12-24T19:45:00Z',
      updatedAt: '2026-12-24T19:45:00Z',
    }
    const withSecondApp: SupervisedApplicationList = {
      items: [
        ...labSummaryList.items,
        {
          id: secondApp.id,
          slug: secondApp.slug,
          name: secondApp.name,
          description: secondApp.description,
          environment: secondApp.environment,
          enabled: secondApp.enabled,
          accentColor: secondApp.accentColor,
          prometheusBaseUrl: secondApp.prometheusBaseUrl,
          scrapeIntervalSeconds: secondApp.scrapeIntervalSeconds,
          serviceCount: 1,
          secretCount: 0,
          updatedAt: secondApp.updatedAt,
        },
      ],
    }
    vi.mocked(listApplications)
      .mockResolvedValueOnce(labSummaryList)
      .mockResolvedValue(withSecondApp)
    vi.mocked(createApplication).mockResolvedValueOnce(secondApp)
    vi.mocked(updateApplication).mockResolvedValueOnce({ ...secondApp, name: 'Billing Suite v2' })
    vi.mocked(deleteApplication).mockResolvedValueOnce(undefined)

    render(<MemoryRouter><SettingsPage /></MemoryRouter>)
    await screen.findByText('Microservices Lab')

    fireEvent.click(screen.getByRole('button', { name: '+ Nueva aplicación' }))
    fireEvent.change(screen.getByLabelText('Slug'), { target: { value: 'billing-suite' } })
    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Billing Suite' } })
    fireEvent.change(screen.getByLabelText('Entorno'), { target: { value: 'DEVELOPMENT' } })
    fireEvent.click(screen.getByRole('tab', { name: /Servicios/ }))
    fireEvent.change(screen.getByLabelText('Clave de servicio'), { target: { value: 'billing-api' } })
    fireEvent.change(screen.getByLabelText('Nombre visible'), { target: { value: 'Billing API' } })
    fireEvent.change(screen.getByLabelText('URL base'), { target: { value: 'http://127.0.0.1:18090' } })
    fireEvent.click(screen.getByRole('button', { name: 'Añadir a la lista' }))
    vi.mocked(getApplication).mockResolvedValue(secondApp)
    fireEvent.click(screen.getByRole('button', { name: 'Crear aplicación' }))

    await waitFor(() => expect(createApplication).toHaveBeenCalledTimes(1))
    expect(createApplication).toHaveBeenCalledWith(
      'memory-token',
      'csrf-token-1',
      expect.objectContaining({
        slug: 'billing-suite',
        name: 'Billing Suite',
        services: [
          expect.objectContaining({
            serviceKey: 'billing-api',
            displayName: 'Billing API',
          }),
        ],
      }),
    )
    const sentPayload = vi.mocked(createApplication).mock.calls[0][2]
    expect('id' in sentPayload.services[0]).toBe(false)
    expect(await screen.findByText(/Aplicación "Billing Suite" creada correctamente/)).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Billing Suite v2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() => expect(updateApplication).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('Configuración de "Billing Suite v2" actualizada.')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Eliminar aplicación' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar eliminación' }))
    await waitFor(() => expect(deleteApplication).toHaveBeenCalledWith('memory-token', 'csrf-token-1', secondApp.id))
  })

  it('adds and deletes encrypted secrets without retaining or rendering plaintext', async () => {
    vi.mocked(upsertApplicationSecret).mockResolvedValueOnce({
      id: '22222222-2222-4222-8222-222222222202',
      secretKey: 'PAYMENT_SIGNING_SECRET',
      description: 'Firma interna',
      maskedPreview: '••••9999',
      keyVersion: 1,
      createdAt: '2026-12-24T19:46:00Z',
      updatedAt: '2026-12-24T19:46:00Z',
    })
    vi.mocked(deleteApplicationSecret).mockResolvedValueOnce(undefined)

    const { container } = render(<MemoryRouter><SettingsPage /></MemoryRouter>)
    await screen.findByText('Microservices Lab')
    fireEvent.click(screen.getByRole('button', { name: 'Acciones de Microservices Lab' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /Secretos \(1\)/ }))
    await screen.findByText('LAB_AUTH_BOOTSTRAP_KEY')

    const secretInput = screen.getByLabelText('Valor secreto') as HTMLInputElement
    expect(secretInput.type).toBe('password')

    fireEvent.change(screen.getByLabelText('Clave del secreto'), { target: { value: 'PAYMENT_SIGNING_SECRET' } })
    fireEvent.change(secretInput, { target: { value: 'ultra-secret-value-9999' } })
    fireEvent.change(screen.getByLabelText('Descripción (opcional)'), { target: { value: 'Firma interna' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar secreto' }))

    await waitFor(() => expect(upsertApplicationSecret).toHaveBeenCalledWith(
      'memory-token',
      'csrf-token-1',
      labAppId,
      'PAYMENT_SIGNING_SECRET',
      { value: 'ultra-secret-value-9999', description: 'Firma interna' },
    ))

    expect(secretInput.value).toBe('')
    expect(container.textContent).not.toContain('ultra-secret-value-9999')
    expect(await screen.findByText(/vista ••••9999/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Eliminar secreto' }))
    await waitFor(() => expect(deleteApplicationSecret).toHaveBeenCalledWith(
      'memory-token',
      'csrf-token-1',
      labAppId,
      'LAB_AUTH_BOOTSTRAP_KEY',
    ))
  })

  it('enforces read-only mode for OPERADOR role', async () => {
    auth.session.role = 'OPERADOR'

    render(<MemoryRouter><SettingsPage /></MemoryRouter>)

    expect(await screen.findByText(/Modo solo lectura \(OPERADOR\)/)).toBeTruthy()
    expect(await screen.findByText('Microservices Lab')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '+ Nueva aplicación' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Acciones de Microservices Lab' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Ver' }))
    expect(screen.queryByRole('button', { name: 'Guardar cambios' })).toBeNull()
    expect((await screen.findByLabelText('Slug') as HTMLInputElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('tab', { name: /Secretos/ }))
    expect(screen.queryByRole('button', { name: 'Guardar secreto' })).toBeNull()
  })
})
