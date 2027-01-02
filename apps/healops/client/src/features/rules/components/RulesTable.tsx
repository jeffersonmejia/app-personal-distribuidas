import { EmptyState } from '../../../shared/ui/ResourceMessage'
import { SfIcon } from '../../../shared/ui/SfIcon'
import { formatCategory, formatRuleMetricValue, type UnifiedRuleRow } from './rulesHelpers'

interface RulesTableProps {
  rules: UnifiedRuleRow[]
  onSelectRule: (ruleId: string) => void
}

export function RulesTable({ rules, onSelectRule }: RulesTableProps) {
  if (rules.length === 0) {
    return <EmptyState>No hay reglas que coincidan con este filtro.</EmptyState>
  }

  return (
    <div className="rules-matte-card">
      <table className="rules-matte-table" aria-label="Reglas de supervisión">
        <thead>
          <tr>
            <th>Regla</th>
            <th>Categoría</th>
            <th>Estado</th>
            <th>Observado / Umbral</th>
          </tr>
        </thead>
        <tbody>
          {rules.map((rule) => {
            const statusTone = rule.triggered === true
              ? 'tone-red'
              : rule.triggered === false
                ? 'tone-green'
                : rule.enabled
                  ? 'tone-green'
                  : 'tone-gray'
            const statusLabel = rule.triggered === true
              ? 'Activada'
              : rule.triggered === false
                ? 'Sin disparo'
                : rule.enabled
                  ? 'Activa'
                  : 'Inactiva'
            return (
              <tr
                key={rule.id}
                className="rules-matte-row"
                onClick={() => onSelectRule(rule.id)}
              >
                <td><strong>{rule.name}</strong></td>
                <td>
                  <span className="rules-cat-pill">{formatCategory(rule.category)}</span>
                </td>
                <td>
                  <span className="rules-status-inline">
                    <span className={`traffic-dot ${statusTone}`} aria-hidden="true" />
                    <span>{statusLabel}</span>
                  </span>
                </td>
                <td className="rules-metric-cell">
                  <span>
                    {rule.observedValue === null ? '—' : formatRuleMetricValue(rule.observedValue)}
                    {' / '}
                    {rule.threshold === null ? '—' : formatRuleMetricValue(rule.threshold)}
                  </span>
                  <SfIcon name="chevronLeft" size={13} className="rule-row-chevron" aria-hidden="true" />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
