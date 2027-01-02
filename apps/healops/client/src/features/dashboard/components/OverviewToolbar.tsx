import { useEffect, useRef, useState } from 'react'
import type {
  DatabaseMetricsItem,
  MetricTimeRange,
  ServiceLifecycleAction,
  ServiceNode,
  ServiceRuntimeInfo,
} from '../../../shared/api/contracts'
import { IosSelect } from '../../../shared/ui/IosSelect'
import { SfIcon } from '../../../shared/ui/SfIcon'
import {
  COMPARE_COLORS,
  INTERNAL_CONTROL_PLANE_IDS,
  OVERVIEW_TIME_RANGES,
  statusDotInfo,
  type OverviewScope,
} from './overviewHelpers'
import { ServiceTechGlyph } from './OverviewMetricCards'

function ComparePicker({
  ariaLabel,
  options,
  selectedIds,
  onToggle,
}: {
  ariaLabel: string
  options: Array<{ id: string; label: string }>
  selectedIds: string[]
  onToggle: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [open])

  if (options.length === 0) return null

  return (
    <div className="compare-picker-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`compare-trigger-btn${selectedIds.length > 0 ? ' is-active' : ''}`}
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((v) => !v)}
      >
        <SfIcon name="plus" size={12} />
        <span>{selectedIds.length > 0 ? `Comparar (${selectedIds.length})` : 'Comparar'}</span>
        {selectedIds.length > 0 && (
          <span className="compare-dots-preview" aria-hidden="true">
            {selectedIds.map((id, i) => (
              <i key={id} style={{ background: COMPARE_COLORS[i % COMPARE_COLORS.length] }} />
            ))}
          </span>
        )}
      </button>

      {open && (
        <div className="ios-app-menu compare-menu" role="listbox" aria-multiselectable="true" aria-label={ariaLabel}>
          <div className="ios-app-menu-list">
            {options.map((opt, idx) => {
              const checked = selectedIds.includes(opt.id)
              const dotColor = COMPARE_COLORS[idx % COMPARE_COLORS.length]
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="option"
                  aria-selected={checked}
                  className={`ios-app-menu-item${checked ? ' is-selected' : ''}`}
                  onClick={() => onToggle(opt.id)}
                >
                  <span className="ios-app-menu-check" aria-hidden="true">
                    {checked && <SfIcon name="checkmark" size={14} />}
                  </span>
                  <span className="compare-color-dot" style={{ background: dotColor }} aria-hidden="true" />
                  <span className="ios-app-menu-copy">
                    <strong>{opt.label}</strong>
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

interface OverviewToolbarProps {
  scope: OverviewScope
  onSelectScope: (next: OverviewScope) => void
  supervisedServices: ServiceNode[]
  serviceNodes: ServiceNode[]
  activeService: ServiceNode | null
  onSelectServiceId: (id: string) => void
  compareServiceIds: string[]
  onToggleCompareService: (id: string) => void
  dbItems: DatabaseMetricsItem[]
  activeDb: DatabaseMetricsItem | null
  onSelectDbId: (id: string) => void
  compareDbIds: string[]
  onToggleCompareDb: (id: string) => void
  isServiceScope: boolean
  isDatabaseScope: boolean
  runtimeMap: Record<string, ServiceRuntimeInfo>
  isAdmin: boolean
  serviceBusy: boolean
  onRunServiceLifecycle: (service: ServiceNode, action: ServiceLifecycleAction) => Promise<void>
  onRunServiceProbe: (service: ServiceNode) => Promise<void>
  chartRange: MetricTimeRange
  onChangeChartRange: (range: MetricTimeRange) => void
}

export function OverviewToolbar({
  scope,
  onSelectScope,
  supervisedServices,
  serviceNodes,
  activeService,
  onSelectServiceId,
  compareServiceIds,
  onToggleCompareService,
  dbItems,
  activeDb,
  onSelectDbId,
  compareDbIds,
  onToggleCompareDb,
  isServiceScope,
  isDatabaseScope,
  runtimeMap,
  isAdmin,
  serviceBusy,
  onRunServiceLifecycle,
  onRunServiceProbe,
  chartRange,
  onChangeChartRange,
}: OverviewToolbarProps) {
  return (
    <div className="overview-toolbar">
      <div className="overview-scope-row">
        <div className="ios-segmented-control" role="tablist" aria-label="Alcance de telemetría">
          <button
            type="button"
            role="tab"
            aria-selected={scope === 'app'}
            className={`ios-segment${scope === 'app' ? ' is-active' : ''}`}
            onClick={() => onSelectScope('app')}
          >
            App
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={scope === 'service'}
            className={`ios-segment${scope === 'service' ? ' is-active' : ''}`}
            onClick={() => onSelectScope('service')}
          >
            Servicios
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={scope === 'database'}
            className={`ios-segment${scope === 'database' ? ' is-active' : ''}`}
            onClick={() => onSelectScope('database')}
          >
            Base de datos
          </button>
        </div>

        {scope === 'service' && supervisedServices.length > 0 && (
          <>
            <IosSelect
              ariaLabel="Seleccionar servicio"
              value={activeService?.id ?? ''}
              options={supervisedServices.map((svc) => {
                const dot = statusDotInfo(svc.state)
                return {
                  value: svc.id,
                  label: svc.name,
                  leading: (
                    <span
                      className={`traffic-dot tone-${dot.tone}`}
                      title={dot.label}
                      aria-label={dot.label}
                    />
                  ),
                }
              })}
              onChange={onSelectServiceId}
            />
            {activeService && (
              <ComparePicker
                ariaLabel="Comparar con otros servicios"
                options={supervisedServices
                  .filter((svc) => svc.id !== activeService.id)
                  .map((svc) => ({ id: svc.id, label: svc.name }))}
                selectedIds={compareServiceIds.filter((id) => id !== activeService.id)}
                onToggle={onToggleCompareService}
              />
            )}
          </>
        )}

        {scope === 'database' && dbItems.length > 0 && (
          <>
            <IosSelect
              ariaLabel="Seleccionar base de datos"
              value={activeDb?.serviceId ?? ''}
              options={dbItems.map((db) => {
                const matchedNode = serviceNodes.find(
                  (n) => n.kind === 'DATABASE'
                    && !INTERNAL_CONTROL_PLANE_IDS.has(n.id)
                    && n.id.toLowerCase().includes(db.schema.toLowerCase()),
                )
                const derivedState = matchedNode?.state && matchedNode.state !== 'UNKNOWN'
                  ? matchedNode.state
                  : db.connectionsMax !== null
                    ? 'UP'
                    : 'UNKNOWN'
                const dot = statusDotInfo(derivedState)
                return {
                  value: db.serviceId,
                  label: db.name,
                  leading: (
                    <span
                      className={`traffic-dot tone-${dot.tone}`}
                      title={dot.label}
                      aria-label={dot.label}
                    />
                  ),
                }
              })}
              onChange={onSelectDbId}
            />
            {activeDb && (
              <ComparePicker
                ariaLabel="Comparar con otras bases de datos"
                options={dbItems
                  .filter((db) => db.serviceId !== activeDb.serviceId)
                  .map((db) => ({ id: db.serviceId, label: db.name }))}
                selectedIds={compareDbIds.filter((id) => id !== activeDb.serviceId)}
                onToggle={onToggleCompareDb}
              />
            )}
          </>
        )}
      </div>

      <div className="overview-service-extras">
        {isDatabaseScope && activeDb && (() => {
          const dbNode = serviceNodes.find(
            (n) => n.kind === 'DATABASE'
              && !INTERNAL_CONTROL_PLANE_IDS.has(n.id)
              && n.id.toLowerCase().includes(activeDb.schema.toLowerCase()),
          ) ?? serviceNodes.find(
            (n) => n.kind === 'DATABASE' && !INTERNAL_CONTROL_PLANE_IDS.has(n.id),
          ) ?? null
          const isDbRunning = dbNode ? dbNode.state !== 'DOWN' : (activeDb.connectionsMax !== null)
          return (
            <>
              <div className="overview-tech-pills" aria-label="Información de base de datos">
                <span className="overview-tech-pill">
                  <ServiceTechGlyph name={activeDb.engine} />
                  <span>{activeDb.engine}</span>
                </span>
                <span className="overview-tech-pill">
                  <SfIcon name="bolt" size={12} />
                  <span>:{activeDb.port}</span>
                </span>
                <button
                  type="button"
                  className="overview-tech-pill is-clickable"
                  title={`Ver servicio ${activeDb.schema} en Servicios`}
                  onClick={() => {
                    onSelectServiceId(activeDb.serviceId)
                    onSelectScope('service')
                  }}
                >
                  <SfIcon name="server" size={12} />
                  <span>{activeDb.schema}</span>
                </button>
              </div>

              {isAdmin && dbNode && (
                <div className="overview-service-controls" aria-label={`Controles de ${activeDb.name}`}>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isDbRunning}
                    aria-label={isDbRunning ? `Apagar ${activeDb.name}` : `Encender ${activeDb.name}`}
                    title={isDbRunning ? `Apagar ${activeDb.name}` : `Encender ${activeDb.name}`}
                    disabled={serviceBusy}
                    className={`overview-power-switch${isDbRunning ? ' is-on' : ''}`}
                    onClick={() => void onRunServiceLifecycle(dbNode, isDbRunning ? 'STOP' : 'START')}
                  >
                    <span className="overview-power-thumb" aria-hidden="true">
                      <SfIcon name="power" size={11} />
                    </span>
                  </button>
                  <button
                    type="button"
                    className="overview-ctrl-icon-btn"
                    aria-label={`Reiniciar ${activeDb.name}`}
                    title={`Reiniciar ${activeDb.name}`}
                    disabled={serviceBusy}
                    onClick={() => void onRunServiceLifecycle(dbNode, 'RESTART')}
                  >
                    <SfIcon name="refresh" size={14} />
                  </button>
                  <button
                    type="button"
                    className="overview-ctrl-icon-btn"
                    aria-label={`Probar salud de ${activeDb.name}`}
                    title={`Probar salud de ${activeDb.name}`}
                    disabled={serviceBusy}
                    onClick={() => void onRunServiceProbe(dbNode)}
                  >
                    <SfIcon name="waveform" size={14} />
                  </button>
                </div>
              )}
            </>
          )
        })()}

        {isServiceScope && activeService && (() => {
          const runtime = runtimeMap[activeService.id]
          const isRunning = activeService.state !== 'DOWN'
          return (
            <>
              {runtime && (
                <div className="overview-tech-pills" aria-label="Tecnologías del servicio">
                  <span className="overview-tech-pill" title={`Runtime: ${runtime.runtime}`}>
                    <ServiceTechGlyph name={runtime.runtime} />
                    <span>{runtime.runtime}</span>
                  </span>
                  <span className="overview-tech-pill" title={`Framework: ${runtime.framework}`}>
                    <ServiceTechGlyph name={runtime.framework} />
                    <span>{runtime.framework}</span>
                  </span>
                  {runtime.port !== null && (
                    <span className="overview-tech-pill" title={`Puerto ${runtime.port}`}>
                      <SfIcon name="bolt" size={12} />
                      <span>:{runtime.port}</span>
                    </span>
                  )}
                </div>
              )}

              {isAdmin && (
                <div className="overview-service-controls" aria-label={`Controles de ${activeService.name}`}>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isRunning}
                    aria-label={isRunning ? `Apagar ${activeService.name}` : `Encender ${activeService.name}`}
                    title={isRunning ? `Apagar ${activeService.name}` : `Encender ${activeService.name}`}
                    disabled={serviceBusy}
                    className={`overview-power-switch${isRunning ? ' is-on' : ''}`}
                    onClick={() => void onRunServiceLifecycle(activeService, isRunning ? 'STOP' : 'START')}
                  >
                    <span className="overview-power-thumb" aria-hidden="true">
                      <SfIcon name="power" size={11} />
                    </span>
                  </button>
                  <button
                    type="button"
                    className="overview-ctrl-icon-btn"
                    aria-label={`Reiniciar ${activeService.name}`}
                    title={`Reiniciar ${activeService.name}`}
                    disabled={serviceBusy}
                    onClick={() => void onRunServiceLifecycle(activeService, 'RESTART')}
                  >
                    <SfIcon name="refresh" size={14} />
                  </button>
                  <button
                    type="button"
                    className="overview-ctrl-icon-btn"
                    aria-label={`Probar salud de ${activeService.name}`}
                    title={`Probar salud de ${activeService.name}`}
                    disabled={serviceBusy}
                    onClick={() => void onRunServiceProbe(activeService)}
                  >
                    <SfIcon name="waveform" size={14} />
                  </button>
                </div>
              )}
            </>
          )
        })()}

        <div className="ios-segmented-control" role="tablist" aria-label="Rango temporal">
          {OVERVIEW_TIME_RANGES.map((rangeOption) => (
            <button
              key={rangeOption}
              type="button"
              role="tab"
              aria-selected={chartRange === rangeOption}
              className={`ios-segment${chartRange === rangeOption ? ' is-active' : ''}`}
              onClick={() => onChangeChartRange(rangeOption)}
            >
              {rangeOption}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
