import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  deleteRule,
  getApplication,
  getRuleAssessment,
  getRules,
  loadCsrfToken,
  updateApplication,
} from '../../shared/api/client'
import type {
  RuleCategory,
  RuleThresholds,
  SupervisedApplicationDetail,
} from '../../shared/api/contracts'
import { useResource } from '../../shared/api/useResource'
import { FilterPopover } from '../../shared/ui/FilterPopover'
import { IosSelect } from '../../shared/ui/IosSelect'
import {
  getApiErrorMessage,
  localizeOperationalLabel,
  ResourceMessage,
} from '../../shared/ui/ResourceMessage'
import { OverviewSectionSkeleton, RulesSkeleton } from '../../shared/ui/Skeleton'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { isAdminOrDev, useAuth } from '../auth/AuthContext'
import { useLiveEvents } from '../events/LiveEventsContext'
import { CreateRuleSheet } from './components/CreateRuleSheet'
import { RuleDetailSheet } from './components/RuleDetailSheet'
import { RulesTable } from './components/RulesTable'
import {
  formatRiskScore,
  riskTone,
  SECTION_SKELETON_MS,
  type UnifiedRuleRow,
} from './components/rulesHelpers'

export { RuleSimulatorPanel } from './components/RuleSimulatorPanel'

export function RulesPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { session, csrfToken } = useAuth()
  const { activeApp, refreshMs } = useActiveApplication()
  const { lastEvent } = useLiveEvents()
  const [stateFilter, setStateFilter] = useState<'all' | 'triggered' | 'ok'>('all')
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | RuleCategory>('ALL')
  const [selectedRuleId, setSelectedRuleId] = useState<string | null>(null)
  const [createSheetOpen, setCreateSheetOpen] = useState(false)
  const [initialSkeleton, setInitialSkeleton] = useState(true)
  const [appDetail, setAppDetail] = useState<SupervisedApplicationDetail | null>(null)
  const [savingThreshold, setSavingThreshold] = useState(false)
  const [thresholdFeedback, setThresholdFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [deletingRuleId, setDeletingRuleId] = useState<string | null>(null)
  const [createFeedback, setCreateFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const timerRef = useRef<number | null>(null)
  const isAdmin = isAdminOrDev(session?.role)

  useEffect(() => {
    if (!session || !activeApp?.id) return
    let active = true
    void getApplication(session.accessToken, activeApp.id)
      .then((detail) => { if (active) setAppDetail(detail) })
      .catch(() => { /* non-blocking */ })
    return () => { active = false }
  }, [session, activeApp?.id])

  const loadCatalog = useCallback(() => getRules(session!.accessToken), [session])
  const loadAssessment = useCallback(async () => {
    const data = await getRuleAssessment(session!.accessToken)
    return data
  }, [session])

  const catalog = useResource(loadCatalog)
  const assessment = useResource(loadAssessment, lastEvent, refreshMs)

  const handleSaveThresholds = async (nextThresholds: RuleThresholds) => {
    if (!session || !isAdmin || !appDetail) return
    setSavingThreshold(true)
    setThresholdFeedback(null)
    try {
      const csrf = csrfToken ?? await loadCsrfToken()
      const updated = await updateApplication(session.accessToken, csrf, appDetail.id, {
        slug: appDetail.slug,
        name: appDetail.name,
        description: appDetail.description,
        environment: appDetail.environment,
        enabled: appDetail.enabled,
        accentColor: appDetail.accentColor,
        prometheusBaseUrl: appDetail.prometheusBaseUrl,
        scrapeIntervalSeconds: appDetail.scrapeIntervalSeconds,
        thresholds: nextThresholds,
        services: appDetail.services.map((s) => ({
          serviceKey: s.serviceKey,
          displayName: s.displayName,
          kind: s.kind,
          baseUrl: s.baseUrl,
          healthPath: s.healthPath,
          metricsPath: s.metricsPath,
          dependsOn: s.dependsOn,
        })),
      })
      setAppDetail(updated)
      setThresholdFeedback({ kind: 'success', text: `Umbral guardado para ${updated.name}.` })
      assessment.reload()
    } catch (error) {
      setThresholdFeedback({ kind: 'error', text: getApiErrorMessage(error) })
    } finally {
      setSavingThreshold(false)
    }
  }

  useEffect(() => {
    const t = window.setTimeout(() => setInitialSkeleton(false), SECTION_SKELETON_MS)
    return () => {
      window.clearTimeout(t)
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  useEffect(() => {
    if (!selectedRuleId && !createSheetOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelectedRuleId(null)
        setCreateSheetOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectedRuleId, createSheetOpen])

  const unifiedRules = useMemo<UnifiedRuleRow[]>(() => {
    const matchedList = assessment.status === 'ready' ? assessment.data.matchedRules : []
    const catalogList = catalog.status === 'ready' ? catalog.data.items : []
    const defById = new Map(catalogList.map((def) => [def.id, def]))
    const seen = new Set<string>()
    const rows: UnifiedRuleRow[] = []

    for (const m of matchedList) {
      const def = defById.get(m.ruleId) ?? null
      seen.add(m.ruleId)
      rows.push({
        id: m.ruleId,
        name: m.ruleName,
        category: m.category,
        triggered: m.triggered,
        enabled: def ? def.enabled : true,
        observedValue: m.observedValue,
        threshold: m.threshold,
        matched: m,
        definition: def,
      })
    }
    for (const def of catalogList) {
      if (seen.has(def.id)) continue
      rows.push({
        id: def.id,
        name: def.name,
        category: def.category,
        triggered: null,
        enabled: def.enabled,
        observedValue: null,
        threshold: null,
        matched: null,
        definition: def,
      })
    }
    return rows
  }, [assessment, catalog])

  const filteredRules = useMemo(() => {
    return unifiedRules.filter((rule) => {
      if (stateFilter === 'triggered' && rule.triggered !== true) return false
      if (stateFilter === 'ok' && rule.triggered === true) return false
      if (categoryFilter !== 'ALL' && rule.category !== categoryFilter) return false
      return true
    })
  }, [unifiedRules, stateFilter, categoryFilter])

  const selectedRule = selectedRuleId
    ? unifiedRules.find((item) => item.id === selectedRuleId) ?? null
    : null

  const handleDeleteRule = async (ruleId: string) => {
    if (!session || !isAdmin || deletingRuleId) return
    setDeletingRuleId(ruleId)
    try {
      const csrf = csrfToken ?? await loadCsrfToken()
      await deleteRule(session.accessToken, csrf, ruleId)
      if (selectedRuleId === ruleId) setSelectedRuleId(null)
      catalog.reload()
    } finally {
      setDeletingRuleId(null)
    }
  }

  const riskBadge = assessment.status === 'ready'
    ? {
        scoreText: formatRiskScore(assessment.data.riskScore),
        levelLabel: localizeOperationalLabel(assessment.data.riskLevel),
        tone: riskTone(assessment.data.riskLevel) === 'orange' ? 'amber' : riskTone(assessment.data.riskLevel),
      }
    : null

  return (
    <div className="page-stack">
      {!embedded && (
        <div className="page-heading">
          <div>
            <h2>Reglas</h2>
            <p>Evaluación determinista de salud, diagnóstico y riesgo operativo.</p>
          </div>
        </div>
      )}

      {initialSkeleton ? (
        <RulesSkeleton label="Cargando motor de reglas…" />
      ) : (
        <>
          <div className="rules-unified-toolbar">
            <div className="rules-toolbar-filters">
              <FilterPopover
                activeCount={(stateFilter !== 'all' ? 1 : 0) + (categoryFilter !== 'ALL' ? 1 : 0)}
                onReset={() => {
                  setStateFilter('all')
                  setCategoryFilter('ALL')
                }}
                ariaLabel="Filtros de reglas"
              >
                <div className="filter-popover-field">
                  <label>Estado</label>
                  <IosSelect
                    ariaLabel="Filtrar por estado de disparo"
                    fullWidth
                    value={stateFilter}
                    options={[
                      { value: 'all', label: `Todas (${unifiedRules.length})` },
                      { value: 'triggered', label: `Activadas (${unifiedRules.filter((r) => r.triggered === true).length})` },
                      { value: 'ok', label: `Sin disparo (${unifiedRules.filter((r) => r.triggered !== true).length})` },
                    ]}
                    onChange={setStateFilter}
                  />
                </div>
                <div className="filter-popover-field">
                  <label>Categoría</label>
                  <IosSelect
                    ariaLabel="Filtrar por categoría"
                    fullWidth
                    value={categoryFilter}
                    options={[
                      { value: 'ALL', label: 'Todas las categorías' },
                      { value: 'HEALTH', label: 'Salud' },
                      { value: 'DIAGNOSIS', label: 'Diagnóstico' },
                      { value: 'RISK_ASSESSMENT', label: 'Riesgo' },
                    ]}
                    onChange={setCategoryFilter}
                  />
                </div>
              </FilterPopover>
            </div>

            <div className="rules-toolbar-actions">
              {riskBadge && (
                <span className="rules-risk-badge" title={`Nivel de riesgo: ${riskBadge.levelLabel}`}>
                  <span className={`traffic-dot tone-${riskBadge.tone}`} aria-hidden="true" />
                  <span>Riesgo</span>
                  <strong>{riskBadge.scoreText}</strong>
                </span>
              )}

              {isAdmin && (
                <button
                  type="button"
                  className="training-cfg-save-btn"
                  onClick={() => {
                    setCreateFeedback(null)
                    setCreateSheetOpen(true)
                  }}
                >
                  + Nueva regla
                </button>
              )}
            </div>
          </div>

          {thresholdFeedback && (
            <p
              className={thresholdFeedback.kind === 'error' ? 'field-error' : 'feedback-success'}
              role={thresholdFeedback.kind === 'error' ? 'alert' : 'status'}
            >
              {thresholdFeedback.text}
            </p>
          )}

          {createFeedback && !createSheetOpen && (
            <p
              className={createFeedback.kind === 'error' ? 'field-error' : 'feedback-success'}
              role={createFeedback.kind === 'error' ? 'alert' : 'status'}
            >
              {createFeedback.text}
            </p>
          )}

          <ResourceMessage state={assessment} onRetry={assessment.reload} loadingFallback={<OverviewSectionSkeleton cards={3} charts={0} />}>
            {() => <RulesTable rules={filteredRules} onSelectRule={setSelectedRuleId} />}
          </ResourceMessage>

          {selectedRule && (
            <RuleDetailSheet
              rule={selectedRule}
              isAdmin={isAdmin}
              thresholds={appDetail?.thresholds}
              savingThreshold={savingThreshold}
              deletingRuleId={deletingRuleId}
              onClose={() => setSelectedRuleId(null)}
              onSaveThresholds={handleSaveThresholds}
              onDeleteRule={handleDeleteRule}
            />
          )}

          {createSheetOpen && isAdmin && session && (
            <CreateRuleSheet
              accessToken={session.accessToken}
              csrfToken={csrfToken}
              feedback={createFeedback}
              onFeedback={setCreateFeedback}
              onCreated={catalog.reload}
              onClose={() => setCreateSheetOpen(false)}
            />
          )}
        </>
      )}
    </div>
  )
}
