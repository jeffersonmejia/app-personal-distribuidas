import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { EmptyState, ResourceMessage, StatePill } from './ResourceMessage'

describe('data states', () => {
  it('keeps unavailable collection state explicit instead of treating it as healthy', () => {
    render(<StatePill state="UNKNOWN" />)
    expect(screen.getByText('Sin señal')).toBeTruthy()
    expect(screen.queryByText('Saludable')).toBeNull()
  })

  it('shows a loading state for real API requests', () => {
    render(<ResourceMessage state={{ status: 'loading', data: null, error: null }} onRetry={() => {}}>{() => null}</ResourceMessage>)
    expect(screen.getByRole('status').textContent).toContain('Cargando')
  })

  it('shows a retryable error rather than healthy or empty data', () => {
    render(<ResourceMessage state={{ status: 'error', data: null, error: new Error('offline') }} onRetry={() => {}}>{() => null}</ResourceMessage>)
    expect(screen.getByRole('alert').textContent).toContain('Tuvimos un inconveniente de conexión')
    expect(screen.getByRole('alert').textContent).not.toContain('offline')
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy()
  })

  it('has an explicit empty state for a successful empty response', () => {
    render(<EmptyState>No hay muestras observadas.</EmptyState>)
    expect(screen.getByText('No hay muestras observadas.')).toBeTruthy()
  })
})
