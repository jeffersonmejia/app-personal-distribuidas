import { FilterPopover } from '../../../shared/ui/FilterPopover'
import { IosSelect, type IosSelectOption } from '../../../shared/ui/IosSelect'
import { SfIcon } from '../../../shared/ui/SfIcon'
import type {
  DetectionOrigin,
  IncidentCategoryKey,
  StatusFilter,
} from './incidentsTypes'

interface IncidentsToolbarProps {
  searchQuery: string
  onSearchChange: (next: string) => void
  categoryFilter: 'ALL' | IncidentCategoryKey
  categoryFilterOptions: Array<IosSelectOption<'ALL' | IncidentCategoryKey>>
  onCategoryChange: (next: 'ALL' | IncidentCategoryKey) => void
  originFilter: 'ALL' | DetectionOrigin
  originFilterOptions: Array<IosSelectOption<'ALL' | DetectionOrigin>>
  onOriginChange: (next: 'ALL' | DetectionOrigin) => void
  activePopoverFilterCount: number
  onResetPopoverFilters: () => void
  statusFilter: StatusFilter
  onStatusFilterChange: (next: StatusFilter) => void
  statusCounts: { all: number; pending: number; resolved: number }
}

export function IncidentsToolbar({
  searchQuery,
  onSearchChange,
  categoryFilter,
  categoryFilterOptions,
  onCategoryChange,
  originFilter,
  originFilterOptions,
  onOriginChange,
  activePopoverFilterCount,
  onResetPopoverFilters,
  statusFilter,
  onStatusFilterChange,
  statusCounts,
}: IncidentsToolbarProps) {
  return (
    <div className="crud-toolbar settings-glass-toolbar incidents-toolbar">
      <div className="incidents-toolbar-left">
        <span className="crud-search-wrap incidents-search-wrap">
          <SfIcon name="search" size={14} className="navbar-app-icon" />
          <input
            className="glass-input"
            type="search"
            aria-label="Buscar incidentes"
            placeholder="Buscar por ID, servicio o diagnóstico..."
            value={searchQuery}
            onChange={(event) => onSearchChange(event.target.value)}
          />
        </span>

        <FilterPopover
          activeCount={activePopoverFilterCount}
          onReset={onResetPopoverFilters}
          ariaLabel="Filtros de incidentes"
        >
          <div className="filter-popover-field">
            <label>Tipo</label>
            <IosSelect
              ariaLabel="Filtrar por tipo de incidente"
              fullWidth
              value={categoryFilter}
              options={categoryFilterOptions}
              onChange={onCategoryChange}
            />
          </div>
          <div className="filter-popover-field">
            <label>Origen</label>
            <IosSelect
              ariaLabel="Filtrar por origen de detección"
              fullWidth
              value={originFilter}
              options={originFilterOptions}
              onChange={onOriginChange}
            />
          </div>
        </FilterPopover>
      </div>

      <div className="incidents-toolbar-actions">
        <div
          className="incidents-segmented"
          role="tablist"
          aria-label="Filtrar por estado"
        >
          <button
            type="button"
            role="tab"
            aria-selected={statusFilter === 'ALL'}
            className={`incidents-segment-btn${statusFilter === 'ALL' ? ' is-active' : ''}`}
            onClick={() => onStatusFilterChange('ALL')}
          >
            <span>Todos</span>
            <span className="incidents-segment-count">{statusCounts.all}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={statusFilter === 'PENDING'}
            className={`incidents-segment-btn${statusFilter === 'PENDING' ? ' is-active' : ''}`}
            onClick={() => onStatusFilterChange('PENDING')}
          >
            <span>Pendientes</span>
            <span className="incidents-segment-count">{statusCounts.pending}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={statusFilter === 'RESOLVED'}
            className={`incidents-segment-btn${statusFilter === 'RESOLVED' ? ' is-active' : ''}`}
            onClick={() => onStatusFilterChange('RESOLVED')}
          >
            <span>Resueltos</span>
            <span className="incidents-segment-count">{statusCounts.resolved}</span>
          </button>
        </div>
      </div>
    </div>
  )
}
