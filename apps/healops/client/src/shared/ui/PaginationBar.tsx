import { useMemo, useState } from 'react'
import { IosSelect } from './IosSelect'

/**
 * Global pagination feature flag and defaults for all HealOps tables and lists.
 * - `enabled`: can be toggled globally via `VITE_HEALOPS_PAGINATION_ENABLED=false`
 *   or `localStorage.setItem('healops.pagination.enabled', 'false')`.
 * - `defaultPageSize`: default items per page when a view does not override it.
 * - `pageSizeOptions`: standard customizable page-size choices.
 */
export const GLOBAL_PAGINATION_CONFIG = {
  defaultPageSize: 10,
  pageSizeOptions: [10, 20, 50] as readonly number[],
} as const

export function isGlobalPaginationEnabled(): boolean {
  const envFlag = (import.meta.env.VITE_HEALOPS_PAGINATION_ENABLED as string | undefined)?.trim().toLowerCase()
  if (envFlag === 'false' || envFlag === '0') return false
  try {
    const stored = window.localStorage.getItem('healops.pagination.enabled')?.trim().toLowerCase()
    if (stored === 'false' || stored === '0') return false
  } catch {
    // Ignore storage unavailability
  }
  return true
}

export interface UsePaginationOptions {
  /** Override default page size for a specific view (falls back to GLOBAL_PAGINATION_CONFIG.defaultPageSize). */
  defaultPageSize?: number
  /** Override selectable page size options (falls back to GLOBAL_PAGINATION_CONFIG.pageSizeOptions). */
  pageSizeOptions?: readonly number[]
}

export interface PaginationState {
  enabled: boolean
  page: number
  pageSize: number
  pageSizeOptions: readonly number[]
  totalItems: number
  totalPages: number
  startIndex: number
  endIndex: number
  setPage: (next: number | ((current: number) => number)) => void
  setPageSize: (nextSize: number) => void
  resetPage: () => void
  slice: <T>(items: readonly T[]) => T[]
}

export function usePagination(
  totalItems: number,
  options?: UsePaginationOptions,
): PaginationState {
  const enabled = isGlobalPaginationEnabled()
  const pageSizeOptions = options?.pageSizeOptions ?? GLOBAL_PAGINATION_CONFIG.pageSizeOptions
  const initialSize = options?.defaultPageSize ?? GLOBAL_PAGINATION_CONFIG.defaultPageSize

  const [page, setPage] = useState(1)
  const [pageSize, setPageSizeState] = useState(initialSize)

  const effectiveSize = enabled ? Math.max(1, pageSize) : Math.max(1, totalItems)
  const totalPages = enabled ? Math.max(1, Math.ceil(totalItems / effectiveSize)) : 1
  const safePage = enabled ? Math.min(Math.max(1, page), totalPages) : 1
  const startIndex = enabled ? (safePage - 1) * effectiveSize : 0
  const endIndex = enabled ? Math.min(startIndex + effectiveSize, totalItems) : totalItems

  const setPageSize = (nextSize: number) => {
    setPageSizeState(nextSize)
    setPage(1)
  }

  const resetPage = () => setPage(1)

  const slice = useMemo(
    () =>
      <T,>(items: readonly T[]): T[] =>
        enabled ? items.slice(startIndex, endIndex) : [...items],
    [enabled, startIndex, endIndex],
  )

  return {
    enabled,
    page: safePage,
    pageSize,
    pageSizeOptions,
    totalItems,
    totalPages,
    startIndex,
    endIndex,
    setPage,
    setPageSize,
    resetPage,
    slice,
  }
}

export interface PaginationBarProps {
  pagination: PaginationState
  ariaLabel?: string
  itemLabel?: string
}

export function PaginationBar({
  pagination,
  ariaLabel = 'Paginación',
  itemLabel = 'por página',
}: PaginationBarProps) {
  if (!pagination.enabled || pagination.totalItems === 0) return null

  return (
    <div className="pagination" role="navigation" aria-label={ariaLabel}>
      <span className="muted">
        Mostrando {pagination.startIndex + 1}–{pagination.endIndex} de {pagination.totalItems}
      </span>
      <div>
        <IosSelect
          ariaLabel="Elementos por página"
          value={String(pagination.pageSize)}
          options={pagination.pageSizeOptions.map((size) => ({
            value: String(size),
            label: `${size} ${itemLabel}`,
          }))}
          onChange={(next) => pagination.setPageSize(Number(next))}
        />
        <button
          type="button"
          className="training-cfg-ghost-btn"
          disabled={pagination.page <= 1}
          onClick={() => pagination.setPage((current) => Math.max(1, current - 1))}
        >
          Anterior
        </button>
        <span className="muted">
          Página {pagination.page} de {pagination.totalPages}
        </span>
        <button
          type="button"
          className="training-cfg-ghost-btn"
          disabled={pagination.page >= pagination.totalPages}
          onClick={() =>
            pagination.setPage((current) => Math.min(pagination.totalPages, current + 1))
          }
        >
          Siguiente
        </button>
      </div>
    </div>
  )
}
