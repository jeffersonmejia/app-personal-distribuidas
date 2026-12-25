import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ContainerDashboard } from './ContainerDashboard'
import { getContainers, type ContainerSnapshot } from '../../shared/api/client'

const auth = vi.hoisted(() => ({ session: { accessToken: 'test-token' } }))
vi.mock('../auth/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('../../shared/api/client', () => ({ getContainers: vi.fn() }))
afterEach(() => { cleanup(); vi.clearAllMocks() })

function snapshot(state: 'RUNNING' | 'STOPPED' | 'UNKNOWN'): ContainerSnapshot {
  return { mode: 'containers', checkedAt: '2026-11-29T21:00:00Z', items: [
    { name: 'products', label: 'Products', kind: 'service', engine: 'wsl', dependsOn: ['db'], state: 'RUNNING', observedAt: null, changedAt: null, affectedBy: state === 'STOPPED' ? ['db'] : [] },
    { name: 'db', label: 'Microservices database', kind: 'database', engine: 'docker', dependsOn: [], state, observedAt: null, changedAt: null, affectedBy: [] },
  ] }
}

describe('container monitoring dashboard', () => {
  it('alerts on the database container and shows its running dependents as affected', async () => {
    vi.mocked(getContainers).mockResolvedValue(snapshot('STOPPED'))
    render(<ContainerDashboard />)
    expect((await screen.findByRole('alert')).textContent).toContain('Se detectaron contenedores no disponibles')
    expect(screen.getByText(/Dependencia no disponible: Microservices database/)).toBeTruthy()
    expect(screen.getByText('En ejecución', { selector: '.container-state' })).toBeTruthy()
  })
  it('does not interpret a failed engine observation as a confirmed outage', async () => {
    vi.mocked(getContainers).mockResolvedValue(snapshot('UNKNOWN'))
    render(<ContainerDashboard />)
    expect(await screen.findByText('No se pudo consultar el motor de contenedores')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })
  it('clears outage messaging for a healthy snapshot', async () => {
    vi.mocked(getContainers).mockResolvedValue(snapshot('RUNNING'))
    render(<ContainerDashboard />)
    expect(await screen.findByText('Todos los contenedores supervisados están en ejecución.')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
