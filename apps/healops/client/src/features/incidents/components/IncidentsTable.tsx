import { PaginationBar, type PaginationState } from '../../../shared/ui/PaginationBar'
import { SfIcon } from '../../../shared/ui/SfIcon'
import {
  formatRelativeTime,
  formatResolutionDuration,
  originMeta,
} from './incidentsHelpers'
import type {
  GroupedIncidentDecision,
  SortColumn,
  SortDirection,
  UnifiedIncidentRow,
} from './incidentsTypes'

function SortIndicator({ active, direction }: { active: boolean; direction: SortDirection }) {
  if (!active) {
    return (
      <svg
        className="incidents-sort-icon"
        width="10"
        height="12"
        viewBox="0 0 10 12"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M2.5 4.4 5 1.9l2.5 2.5" />
        <path d="M2.5 7.6 5 10.1l2.5-2.5" />
      </svg>
    )
  }

  return (
    <svg
      className="incidents-sort-icon is-active"
      width="10"
      height="12"
      viewBox="0 0 10 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {direction === 'asc' ? (
        <path d="M2.25 7.5 5 4.5l2.75 3" />
      ) : (
        <path d="M2.25 4.5 5 7.5l2.75-3" />
      )}
    </svg>
  )
}

interface IncidentsTableProps {
  pagedRows: UnifiedIncidentRow[]
  pagination: PaginationState
  sortColumn: SortColumn
  sortDirection: SortDirection
  onSort: (column: SortColumn) => void
  nowTickMs: number
  isAdmin: boolean
  decidingId: string | null
  hasAnyActiveFilter: boolean
  onResetAllFilters: () => void
  onOpenApproveModal: (group: GroupedIncidentDecision) => void
  onOpenRowDrawer: (row: UnifiedIncidentRow) => void
}

export function IncidentsTable({
  pagedRows,
  pagination,
  sortColumn,
  sortDirection,
  onSort,
  nowTickMs,
  isAdmin,
  decidingId,
  hasAnyActiveFilter,
  onResetAllFilters,
  onOpenApproveModal,
  onOpenRowDrawer,
}: IncidentsTableProps) {
  const getAriaSort = (column: SortColumn): 'ascending' | 'descending' | 'none' => {
    if (sortColumn !== column) return 'none'
    return sortDirection === 'asc' ? 'ascending' : 'descending'
  }

  if (pagedRows.length === 0) {
    return (
      <div className="incidents-empty-card" role="status">
        <span className="incidents-empty-icon" aria-hidden="true">
          <SfIcon name="search" size={18} />
        </span>
        <h3 className="incidents-empty-title">Sin coincidencias</h3>
        <p className="incidents-empty-subtitle">
          No hay incidentes que coincidan con la búsqueda o los filtros activos.
        </p>
        {hasAnyActiveFilter && (
          <button
            type="button"
            className="incidents-empty-reset-btn"
            onClick={onResetAllFilters}
          >
            Limpiar filtros
          </button>
        )}
      </div>
    )
  }

  return (
    <>
      <div className="settings-clean-table-wrap incidents-table-wrap">
        <table className="crud-table settings-clean-table incidents-table" aria-label="Incidentes">
          <thead>
            <tr>
              <th>ID</th>
              <th aria-sort={getAriaSort('category')}>
                <button
                  type="button"
                  className={`incidents-sort-btn${sortColumn === 'category' ? ' is-active' : ''}`}
                  onClick={() => onSort('category')}
                >
                  <span>Tipo</span>
                  <SortIndicator active={sortColumn === 'category'} direction={sortDirection} />
                </button>
              </th>
              <th aria-sort={getAriaSort('service')}>
                <button
                  type="button"
                  className={`incidents-sort-btn${sortColumn === 'service' ? ' is-active' : ''}`}
                  onClick={() => onSort('service')}
                >
                  <span>Servicio</span>
                  <SortIndicator active={sortColumn === 'service'} direction={sortDirection} />
                </button>
              </th>
              <th aria-sort={getAriaSort('origin')}>
                <button
                  type="button"
                  className={`incidents-sort-btn${sortColumn === 'origin' ? ' is-active' : ''}`}
                  onClick={() => onSort('origin')}
                >
                  <span>Origen</span>
                  <SortIndicator active={sortColumn === 'origin'} direction={sortDirection} />
                </button>
              </th>
              <th>Diagnóstico</th>
              <th aria-sort={getAriaSort('status')}>
                <button
                  type="button"
                  className={`incidents-sort-btn${sortColumn === 'status' ? ' is-active' : ''}`}
                  onClick={() => onSort('status')}
                >
                  <span>Estado</span>
                  <SortIndicator active={sortColumn === 'status'} direction={sortDirection} />
                </button>
              </th>
              <th aria-sort={getAriaSort('time')}>
                <button
                  type="button"
                  className={`incidents-sort-btn${sortColumn === 'time' ? ' is-active' : ''}`}
                  onClick={() => onSort('time')}
                >
                  <span>Tiempo</span>
                  <SortIndicator active={sortColumn === 'time'} direction={sortDirection} />
                </button>
              </th>
              <th>Resolución</th>
              <th className="is-actions-col">Acciones</th>
            </tr>
          </thead>
          <tbody>
            {pagedRows.map((row) => {
              const originInfo = originMeta(row.origin)

              return (
                <tr key={row.rowKey}>
                  <td>
                    <code className="incidents-id-code" title={row.rawId}>
                      {row.hashId}
                    </code>
                  </td>
                  <td>
                    <span className="incidents-meta-inline">
                      <SfIcon name={row.category.icon} size={13} />
                      <span>{row.category.label}</span>
                    </span>
                  </td>
                  <td>
                    <span className="incidents-service-name">{row.serviceName}</span>
                  </td>
                  <td>
                    <span className="incidents-meta-inline is-muted">
                      <SfIcon name={originInfo.icon} size={13} />
                      <span>{originInfo.label}</span>
                    </span>
                  </td>
                  <td className="incidents-diagnosis-cell">{row.diagnosis}</td>
                  <td>
                    <div className="incidents-status-stack">
                      <span className={`incidents-status-pill tone-${row.statusTone}`}>
                        <SfIcon name={row.statusIcon} size={13} className="incidents-status-icon" />
                        <span>{row.statusText}</span>
                      </span>
                      {row.kind === 'decision' && row.actionsCount > 1 && (
                        <span className="incidents-actions-sub">
                          {row.actionsCount} acciones
                        </span>
                      )}
                    </div>
                  </td>
                  <td
                    className="incidents-time-cell"
                    title={row.timestampIso ? new Date(row.timestampIso).toLocaleString('es-EC') : undefined}
                  >
                    {formatRelativeTime(row.timestampIso, nowTickMs)}
                  </td>
                  <td className="incidents-time-cell">
                    {formatResolutionDuration(row.startedAt, row.endedAt, row.isPending)}
                  </td>
                  <td>
                    <div className="incidents-actions-cell">
                      {row.kind === 'decision' ? (() => {
                        const grp = row.group
                        const pendingAction = grp.pendingAction
                        const isDeciding = Boolean(pendingAction && decidingId === pendingAction.id)
                        return (
                          <>
                            {pendingAction && (
                              <button
                                type="button"
                                className="incidents-approve-btn"
                                aria-label={`Aprobar acción en ${grp.serviceName}`}
                                aria-busy={isDeciding || undefined}
                                title={isAdmin ? 'Aprobar y ejecutar' : 'Solo administradores pueden aprobar'}
                                disabled={!isAdmin || isDeciding}
                                onClick={() => onOpenApproveModal(grp)}
                              >
                                {isDeciding ? 'Aprobando…' : 'Aprobar'}
                              </button>
                            )}
                            <button
                              type="button"
                              className="incident-eye-btn"
                              aria-label={`Ver detalle del incidente ${grp.hashId}`}
                              title="Ver detalle"
                              onClick={() => onOpenRowDrawer(row)}
                            >
                              <SfIcon name="eye" size={14} />
                            </button>
                          </>
                        )
                      })() : (
                        <button
                          type="button"
                          className="incident-eye-btn"
                          aria-label={`Ver detalle del incidente ${row.hashId}`}
                          title="Ver detalle"
                          onClick={() => onOpenRowDrawer(row)}
                        >
                          <SfIcon name="eye" size={14} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <PaginationBar
        pagination={pagination}
        ariaLabel="Paginación de incidentes"
      />
    </>
  )
}
