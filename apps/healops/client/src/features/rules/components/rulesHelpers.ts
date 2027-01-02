import type {
  MatchedRuleResult,
  RuleCategory,
  RuleDefinition,
} from '../../../shared/api/contracts'

export const SECTION_SKELETON_MS = 220

export function formatRuleMetricValue(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return 'Sin dato'
  const abs = Math.abs(value)
  if (abs === 0) return '0'
  if (abs >= 100) return String(Math.round(value))
  if (abs >= 10) return String(Number(value.toFixed(1)))
  if (abs >= 1) return String(Number(value.toFixed(2)))
  return String(Number(value.toFixed(3)))
}

export interface UnifiedRuleRow {
  id: string
  name: string
  category: RuleCategory
  triggered: boolean | null
  enabled: boolean
  observedValue: number | null
  threshold: number | null
  matched: MatchedRuleResult | null
  definition: RuleDefinition | null
}

export interface EvaluatorFormState {
  applicationId: string
  serviceId: string
  serviceUp: 'true' | 'false' | 'null'
  requestsPerSecond: string
  http5xxRate: string
  httpP95Milliseconds: string
  cpuUsageRatio: string
  memoryUsageRatio: string
  dependencyFailureRatio: string
  upstreamDownServices: string
  sampleAgeSeconds: string
}

export type PresetCategoryKey = 'normal' | 'availability' | 'performance' | 'resources' | 'dependencies'

export interface PresetScenario {
  id: string
  category: PresetCategoryKey
  label: string
  explanation: string
  values: Omit<EvaluatorFormState, 'applicationId'>
}

export const PRESET_CATEGORIES: Array<{ value: PresetCategoryKey; label: string }> = [
  { value: 'normal', label: 'Operación normal' },
  { value: 'availability', label: 'Disponibilidad y telemetría' },
  { value: 'performance', label: 'Errores y latencia' },
  { value: 'resources', label: 'Recursos del servidor' },
  { value: 'dependencies', label: 'Dependencias y cascada' },
]

export const PRESETS: PresetScenario[] = [
  {
    id: 'healthy',
    category: 'normal',
    label: 'Servicio saludable',
    explanation: 'Este caso representa un servicio funcionando con normalidad absoluta, atendiendo peticiones de usuarios de forma rápida, sin fallos internos y con un consumo moderado de procesador y memoria.',
    values: {
      serviceId: 'microservices-orders',
      serviceUp: 'true',
      requestsPerSecond: '24',
      http5xxRate: '0.001',
      httpP95Milliseconds: '85',
      cpuUsageRatio: '0.25',
      memoryUsageRatio: '0.42',
      dependencyFailureRatio: '0',
      upstreamDownServices: '',
      sampleAgeSeconds: '2',
    },
  },
  {
    id: 'high-traffic-ok',
    category: 'normal',
    label: 'Tráfico alto estable',
    explanation: 'Este caso simula una hora pico con muchas personas usando el sistema al mismo tiempo, donde el servicio soporta la carga sin volverse lento ni generar errores para los clientes.',
    values: {
      serviceId: 'microservices-products',
      serviceUp: 'true',
      requestsPerSecond: '180',
      http5xxRate: '0.002',
      httpP95Milliseconds: '165',
      cpuUsageRatio: '0.62',
      memoryUsageRatio: '0.64',
      dependencyFailureRatio: '0',
      upstreamDownServices: '',
      sampleAgeSeconds: '1',
    },
  },
  {
    id: 'down',
    category: 'availability',
    label: 'Servicio caído',
    explanation: 'Este caso simula que el programa dejó de responder por completo ante un cierre inesperado o fallo de arranque, impidiendo que cualquier usuario pueda completar operaciones.',
    values: {
      serviceId: 'microservices-auth',
      serviceUp: 'false',
      requestsPerSecond: '0',
      http5xxRate: '1',
      httpP95Milliseconds: '0',
      cpuUsageRatio: '0',
      memoryUsageRatio: '0',
      dependencyFailureRatio: '0',
      upstreamDownServices: '',
      sampleAgeSeconds: '1',
    },
  },
  {
    id: 'stale-telemetry',
    category: 'availability',
    label: 'Telemetría obsoleta',
    explanation: 'Este caso representa una pérdida temporal de comunicación con el sistema de monitoreo, donde los últimos datos recibidos son demasiado antiguos y ya no permiten confirmar si el servicio sigue operando bien.',
    values: {
      serviceId: 'microservices-orders',
      serviceUp: 'true',
      requestsPerSecond: '14',
      http5xxRate: '0.004',
      httpP95Milliseconds: '130',
      cpuUsageRatio: '0.35',
      memoryUsageRatio: '0.49',
      dependencyFailureRatio: '0',
      upstreamDownServices: '',
      sampleAgeSeconds: '45',
    },
  },
  {
    id: 'unknown-state',
    category: 'availability',
    label: 'Sin reporte de estado',
    explanation: 'Este caso simula que el servicio está encendido pero no logra reportar su estado de salud, lo que obliga a la plataforma a advertir al operador antes de asumir que todo marcha bien.',
    values: {
      serviceId: 'microservices-auth',
      serviceUp: 'null',
      requestsPerSecond: '5',
      http5xxRate: '0',
      httpP95Milliseconds: '95',
      cpuUsageRatio: '0.20',
      memoryUsageRatio: '0.38',
      dependencyFailureRatio: '0',
      upstreamDownServices: '',
      sampleAgeSeconds: '18',
    },
  },
  {
    id: 'http5xx',
    category: 'performance',
    label: 'Pico de errores internos',
    explanation: 'Este caso simula que una proporción importante de las solicitudes falla dentro del servidor debido a un defecto de código o base de datos, haciendo que los usuarios reciban mensajes de error.',
    values: {
      serviceId: 'microservices-orders',
      serviceUp: 'true',
      requestsPerSecond: '40',
      http5xxRate: '0.14',
      httpP95Milliseconds: '210',
      cpuUsageRatio: '0.45',
      memoryUsageRatio: '0.50',
      dependencyFailureRatio: '0',
      upstreamDownServices: '',
      sampleAgeSeconds: '1',
    },
  },
  {
    id: 'latency',
    category: 'performance',
    label: 'Latencia p95 elevada',
    explanation: 'Este caso simula que el servicio sigue respondiendo sin arrojar errores pero tarda demasiado en contestar a la mayoría de los usuarios, generando una experiencia lenta que puede anticipar un colapso.',
    values: {
      serviceId: 'microservices-products',
      serviceUp: 'true',
      requestsPerSecond: '30',
      http5xxRate: '0.002',
      httpP95Milliseconds: '920',
      cpuUsageRatio: '0.52',
      memoryUsageRatio: '0.58',
      dependencyFailureRatio: '0',
      upstreamDownServices: '',
      sampleAgeSeconds: '1',
    },
  },
  {
    id: 'storm',
    category: 'performance',
    label: 'Tormenta de latencia y errores',
    explanation: 'Este caso combina respuestas extremadamente lentas con una tasa alta de fallos internos al mismo tiempo, escenario típico cuando un cuello de botella satura las colas de atención del servidor.',
    values: {
      serviceId: 'microservices-orders',
      serviceUp: 'true',
      requestsPerSecond: '95',
      http5xxRate: '0.22',
      httpP95Milliseconds: '1450',
      cpuUsageRatio: '0.78',
      memoryUsageRatio: '0.74',
      dependencyFailureRatio: '0.10',
      upstreamDownServices: '',
      sampleAgeSeconds: '1',
    },
  },
  {
    id: 'cpu-saturation',
    category: 'resources',
    label: 'Saturación de CPU',
    explanation: 'Este caso simula que el procesador del servidor trabaja casi al cien por ciento de su capacidad por cálculos pesados o bucles ineficientes, provocando retrasos progresivos en todas las solicitudes.',
    values: {
      serviceId: 'microservices-products',
      serviceUp: 'true',
      requestsPerSecond: '65',
      http5xxRate: '0.008',
      httpP95Milliseconds: '480',
      cpuUsageRatio: '0.94',
      memoryUsageRatio: '0.55',
      dependencyFailureRatio: '0',
      upstreamDownServices: '',
      sampleAgeSeconds: '2',
    },
  },
  {
    id: 'memory-pressure',
    category: 'resources',
    label: 'Presión crítica de memoria',
    explanation: 'Este caso representa un consumo peligroso de memoria RAM cercano al límite disponible, situación que suele preceder a congelamientos bruscos o reinicios forzados del servicio.',
    values: {
      serviceId: 'microservices-orders',
      serviceUp: 'true',
      requestsPerSecond: '34',
      http5xxRate: '0.006',
      httpP95Milliseconds: '390',
      cpuUsageRatio: '0.48',
      memoryUsageRatio: '0.93',
      dependencyFailureRatio: '0',
      upstreamDownServices: '',
      sampleAgeSeconds: '2',
    },
  },
  {
    id: 'resource-exhaustion',
    category: 'resources',
    label: 'Agotamiento total de recursos',
    explanation: 'Este caso simula que tanto el procesador como la memoria llegaron a su límite al mismo tiempo, dejando al servicio al borde de quedar completamente inaccesible si no se interviene de inmediato.',
    values: {
      serviceId: 'microservices-products',
      serviceUp: 'true',
      requestsPerSecond: '110',
      http5xxRate: '0.09',
      httpP95Milliseconds: '1120',
      cpuUsageRatio: '0.96',
      memoryUsageRatio: '0.95',
      dependencyFailureRatio: '0',
      upstreamDownServices: '',
      sampleAgeSeconds: '1',
    },
  },
  {
    id: 'dependency',
    category: 'dependencies',
    label: 'Caída de dependencia upstream',
    explanation: 'Este caso simula un fallo en cascada donde Pedidos está sano pero no logra comunicarse con Productos porque ese servicio externo dejó de responder, propagando errores hacia el usuario final.',
    values: {
      serviceId: 'microservices-orders',
      serviceUp: 'true',
      requestsPerSecond: '12',
      http5xxRate: '0.05',
      httpP95Milliseconds: '640',
      cpuUsageRatio: '0.30',
      memoryUsageRatio: '0.48',
      dependencyFailureRatio: '0.75',
      upstreamDownServices: 'microservices-products',
      sampleAgeSeconds: '1',
    },
  },
  {
    id: 'dependency-partial',
    category: 'dependencies',
    label: 'Fallo intermitente de dependencias',
    explanation: 'Este caso simula inestabilidad parcial en la comunicación entre microservicios, donde algunas consultas internas fallan y disparan reintentos que elevan el tiempo total de respuesta.',
    values: {
      serviceId: 'microservices-orders',
      serviceUp: 'true',
      requestsPerSecond: '28',
      http5xxRate: '0.025',
      httpP95Milliseconds: '540',
      cpuUsageRatio: '0.40',
      memoryUsageRatio: '0.52',
      dependencyFailureRatio: '0.35',
      upstreamDownServices: 'microservices-products',
      sampleAgeSeconds: '2',
    },
  },
]

export const SIMULATOR_SERVICE_OPTIONS = [
  { value: 'microservices-orders', label: 'Pedidos' },
  { value: 'microservices-products', label: 'Productos' },
  { value: 'microservices-auth', label: 'Auth' },
]

export const SIMULATOR_UPSTREAM_OPTIONS = [
  { value: '', label: 'Ninguna dependencia caída' },
  { value: 'microservices-products', label: 'Productos caído' },
  { value: 'microservices-auth', label: 'Auth caído' },
  { value: 'microservices-orders', label: 'Pedidos caído' },
  { value: 'microservices-products, microservices-auth', label: 'Productos y Auth caídos' },
]

export const initialFormState: EvaluatorFormState = {
  applicationId: '',
  ...PRESETS[0].values,
}

export function parseNullableNumber(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : null
}

export function formatCategory(category: RuleDefinition['category']): string {
  switch (category) {
    case 'HEALTH': return 'Salud'
    case 'DIAGNOSIS': return 'Diagnóstico'
    case 'RISK_ASSESSMENT': return 'Riesgo'
  }
}

export function formatRiskScore(score: number | null): string {
  return score === null ? 'Desconocido' : `${(score * 100).toFixed(1)}%`
}

export function riskTone(level: string): 'green' | 'orange' | 'red' | 'indigo' {
  if (level === 'LOW') return 'green'
  if (level === 'MEDIUM') return 'orange'
  if (level === 'HIGH' || level === 'CRITICAL') return 'red'
  return 'indigo'
}

export function humanRuleExplanation(rule: MatchedRuleResult): string {
  switch (rule.ruleId) {
    case 'rule-telemetry-stale':
      return rule.triggered
        ? 'Prometheus dejó de entregar muestras recientes; revisa que el recolector y los servicios estén activos.'
        : 'Las métricas llegan al día dentro del límite de tiempo configurado.'
    case 'rule-service-down':
      return rule.triggered
        ? 'Al menos un servicio no responde en su puerto de salud; puedes reiniciarlo o levantarlo desde Servicios.'
        : 'Todos los servicios evaluados están respondiendo correctamente.'
    case 'rule-dependency-cascade':
      return rule.triggered
        ? 'Un servicio falla porque una dependencia aguas arriba dejó de responder.'
        : 'Las dependencias entre servicios están operando sin fallos en cascada.'
    case 'rule-http-5xx-spike':
      return rule.triggered
        ? 'El porcentaje de errores internos del servidor (5xx) superó el límite tolerado.'
        : 'Las respuestas HTTP 5xx se mantienen por debajo del umbral permitido.'
    case 'rule-latency-p95-high':
      return rule.triggered
        ? 'El tiempo de respuesta p95 es más lento de lo esperado y afecta la experiencia.'
        : 'Los tiempos de respuesta están dentro del rango saludable.'
    case 'rule-resource-saturation':
      return rule.triggered
        ? 'El consumo de CPU o memoria superó el límite configurado y puede degradar el rendimiento.'
        : 'El uso de CPU y memoria se mantiene en niveles estables.'
    default:
      return rule.triggered
        ? 'Esta regla detectó una anomalía que requiere atención operativa.'
        : 'Condición verificada dentro de los parámetros normales.'
  }
}

export function isEditableRule(ruleId: string): boolean {
  return [
    'rule-telemetry-stale',
    'rule-http-5xx-spike',
    'rule-latency-p95-high',
    'rule-resource-saturation',
  ].includes(ruleId)
}

export type ConditionMetricKey = 'p95' | 'http5xx' | 'cpu' | 'ram' | 'serviceUp' | 'dependencies' | 'stale' | 'rps'
export type ConditionOperator = '>' | '>=' | '<' | '<=' | '=='

export interface ConditionMetricSpec {
  key: ConditionMetricKey
  label: string
  token: string
  unit: string
  kind: 'number' | 'boolean'
  defaultOperator: ConditionOperator
  defaultValue: string
  presets: Array<{ value: string; label: string }>
}

export const CONDITION_METRICS: ConditionMetricSpec[] = [
  {
    key: 'p95',
    label: 'Latencia p95',
    token: 'p95',
    unit: 'ms',
    kind: 'number',
    defaultOperator: '>',
    defaultValue: '500',
    presets: [
      { value: '250', label: '250 ms' },
      { value: '500', label: '500 ms' },
      { value: '800', label: '800 ms' },
      { value: '1000', label: '1000 ms (1 s)' },
      { value: '2000', label: '2000 ms (2 s)' },
    ],
  },
  {
    key: 'http5xx',
    label: 'Errores HTTP 5xx',
    token: 'http5xx',
    unit: '%',
    kind: 'number',
    defaultOperator: '>',
    defaultValue: '5',
    presets: [
      { value: '1', label: '1%' },
      { value: '2', label: '2%' },
      { value: '5', label: '5%' },
      { value: '10', label: '10%' },
      { value: '25', label: '25%' },
    ],
  },
  {
    key: 'cpu',
    label: 'Uso de CPU',
    token: 'cpu',
    unit: '%',
    kind: 'number',
    defaultOperator: '>',
    defaultValue: '85',
    presets: [
      { value: '70', label: '70%' },
      { value: '80', label: '80%' },
      { value: '85', label: '85%' },
      { value: '90', label: '90%' },
      { value: '95', label: '95%' },
    ],
  },
  {
    key: 'ram',
    label: 'Uso de memoria RAM',
    token: 'ram',
    unit: '%',
    kind: 'number',
    defaultOperator: '>',
    defaultValue: '85',
    presets: [
      { value: '70', label: '70%' },
      { value: '80', label: '80%' },
      { value: '85', label: '85%' },
      { value: '90', label: '90%' },
      { value: '95', label: '95%' },
    ],
  },
  {
    key: 'serviceUp',
    label: 'Estado del servicio',
    token: 'serviceUp',
    unit: '',
    kind: 'boolean',
    defaultOperator: '==',
    defaultValue: 'false',
    presets: [
      { value: 'false', label: 'Caído (false)' },
      { value: 'true', label: 'Activo (true)' },
    ],
  },
  {
    key: 'dependencies',
    label: 'Fallo de dependencias',
    token: 'dependencyFailure',
    unit: '%',
    kind: 'number',
    defaultOperator: '>=',
    defaultValue: '50',
    presets: [
      { value: '25', label: '25%' },
      { value: '50', label: '50%' },
      { value: '75', label: '75%' },
      { value: '100', label: '100%' },
    ],
  },
  {
    key: 'stale',
    label: 'Antigüedad de telemetría',
    token: 'sampleAge',
    unit: 's',
    kind: 'number',
    defaultOperator: '>',
    defaultValue: '15',
    presets: [
      { value: '10', label: '10 s' },
      { value: '15', label: '15 s' },
      { value: '30', label: '30 s' },
      { value: '60', label: '60 s' },
      { value: '120', label: '120 s' },
    ],
  },
  {
    key: 'rps',
    label: 'Solicitudes por segundo',
    token: 'rps',
    unit: 'req/s',
    kind: 'number',
    defaultOperator: '>',
    defaultValue: '100',
    presets: [
      { value: '10', label: '10 req/s' },
      { value: '50', label: '50 req/s' },
      { value: '100', label: '100 req/s' },
      { value: '250', label: '250 req/s' },
      { value: '500', label: '500 req/s' },
    ],
  },
]

export const NUMERIC_OPERATORS: Array<{ value: ConditionOperator; label: string }> = [
  { value: '>', label: 'Mayor que (>)' },
  { value: '>=', label: 'Mayor o igual (>=)' },
  { value: '<', label: 'Menor que (<)' },
  { value: '<=', label: 'Menor o igual (<=)' },
  { value: '==', label: 'Igual a (==)' },
]

export const CONDITION_WINDOWS = [
  { value: '', label: 'Inmediato' },
  { value: 'durante 15 s', label: 'Durante 15 s' },
  { value: 'durante 30 s', label: 'Durante 30 s' },
  { value: 'durante 60 s', label: 'Durante 60 s' },
  { value: 'durante 5 min', label: 'Durante 5 min' },
]

export function buildConditionSummary(
  metric: ConditionMetricSpec,
  operator: ConditionOperator,
  value: string,
  windowText: string,
): string {
  const cleanVal = value.trim() || metric.defaultValue
  const unitPart = metric.unit ? ` ${metric.unit}` : ''
  const windowPart = windowText ? ` ${windowText}` : ''
  return `${metric.token} ${operator} ${cleanVal}${unitPart}${windowPart}`
}
