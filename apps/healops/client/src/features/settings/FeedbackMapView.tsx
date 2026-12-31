import { useMemo, useState } from 'react'
import { geoMercator, geoNaturalEarth1, geoPath, type GeoPermissibleObjects } from 'd3-geo'
import { feature as topojsonFeature } from 'topojson-client'
import worldAtlasRaw from 'world-atlas/countries-110m.json'
import {
  parseFeedbackCategory,
  type AppFeedbackItem,
  type AppFeedbackStatus,
} from '../../shared/api/contracts'
import { SfIcon } from '../../shared/ui/SfIcon'
import ecuadorGeoRaw from './ecuador-provinces.geo.json'
import './feedback-map.css'

export interface FeedbackMapViewProps {
  items: AppFeedbackItem[]
  mode?: 'feedback' | 'services'
  onSelectItem: (item: AppFeedbackItem) => void
  onOpenQuickLook: (src: string) => void
}

interface CountryProps {
  name?: string
}

interface EcuadorProvinceProps {
  dpa_despro?: string
  dpa_provin?: string
  name?: string
}

interface GeoFeature<P> {
  type: 'Feature'
  id?: string | number
  properties?: P
  geometry: GeoPermissibleObjects
}

interface GeoCollection<P> {
  type: 'FeatureCollection'
  features: GeoFeature<P>[]
}

interface ProvinceMeta {
  id: string
  dpaKey: string
  name: string
  aliases: string[]
  defaultCity: string
  lat: number
  lon: number
}

const ECUADOR_ISO_ID = '218'
const INSPECTOR_PAGE_SIZE = 5

const COUNTRY_NAME_ES: Record<string, string> = {
  '218': 'Ecuador',
  '170': 'Colombia',
  '604': 'Perú',
  '840': 'Estados Unidos',
  '484': 'México',
  '724': 'España',
  '032': 'Argentina',
  '152': 'Chile',
  '076': 'Brasil',
  '862': 'Venezuela',
  '068': 'Bolivia',
  '600': 'Paraguay',
  '858': 'Uruguay',
  '591': 'Panamá',
  '188': 'Costa Rica',
  '124': 'Canadá',
  '826': 'Reino Unido',
  '250': 'Francia',
  '276': 'Alemania',
  '380': 'Italia',
  '620': 'Portugal',
  '392': 'Japón',
  '036': 'Australia',
}

const COUNTRY_MATCHERS: Array<{ isoId: string; keywords: string[] }> = [
  { isoId: '218', keywords: ['ecuador'] },
  { isoId: '170', keywords: ['colombia', 'bogota', 'medellin', 'cali'] },
  { isoId: '604', keywords: ['peru', 'lima', 'arequipa', 'cusco'] },
  { isoId: '840', keywords: ['estados unidos', 'united states', 'usa', 'miami', 'new york', 'california'] },
  { isoId: '484', keywords: ['mexico', 'ciudad de mexico', 'guadalajara', 'monterrey'] },
  { isoId: '724', keywords: ['espana', 'spain', 'madrid', 'barcelona', 'valencia'] },
  { isoId: '032', keywords: ['argentina', 'buenos aires', 'cordoba', 'rosario'] },
  { isoId: '152', keywords: ['chile', 'santiago', 'valparaiso'] },
  { isoId: '076', keywords: ['brasil', 'brazil', 'sao paulo', 'rio de janeiro'] },
  { isoId: '862', keywords: ['venezuela', 'caracas'] },
  { isoId: '068', keywords: ['bolivia', 'la paz', 'santa cruz'] },
  { isoId: '600', keywords: ['paraguay', 'asuncion'] },
  { isoId: '858', keywords: ['uruguay', 'montevideo'] },
  { isoId: '591', keywords: ['panama'] },
  { isoId: '188', keywords: ['costa rica', 'san jose'] },
  { isoId: '124', keywords: ['canada', 'toronto', 'vancouver', 'montreal'] },
  { isoId: '826', keywords: ['reino unido', 'united kingdom', 'london', 'londres'] },
  { isoId: '250', keywords: ['francia', 'france', 'paris'] },
  { isoId: '276', keywords: ['alemania', 'germany', 'berlin'] },
  { isoId: '380', keywords: ['italia', 'italy', 'roma', 'milan'] },
  { isoId: '620', keywords: ['portugal', 'lisboa'] },
]

const ECUADOR_PROVINCES: ProvinceMeta[] = [
  { id: 'esmeraldas', dpaKey: 'ESMERALDAS', name: 'Esmeraldas', aliases: ['esmeraldas', 'atacames', 'quininde', 'san lorenzo'], defaultCity: 'Esmeraldas', lat: 0.96, lon: -79.65 },
  { id: 'carchi', dpaKey: 'CARCHI', name: 'Carchi', aliases: ['carchi', 'tulcan', 'montufar', 'san gabriel'], defaultCity: 'Tulcán', lat: 0.81, lon: -77.72 },
  { id: 'imbabura', dpaKey: 'IMBABURA', name: 'Imbabura', aliases: ['imbabura', 'ibarra', 'otavalo', 'cotacachi', 'atuntaqui'], defaultCity: 'Ibarra', lat: 0.35, lon: -78.12 },
  { id: 'sucumbios', dpaKey: 'SUCUMBIOS', name: 'Sucumbíos', aliases: ['sucumbios', 'nueva loja', 'lago agrio', 'shushufindi'], defaultCity: 'Nueva Loja', lat: 0.08, lon: -76.89 },
  { id: 'pichincha', dpaKey: 'PICHINCHA', name: 'Pichincha', aliases: ['pichincha', 'quito', 'cayambe', 'sangolqui', 'ruminahui', 'mejia', 'machachi', 'cumbaya', 'tumbaco'], defaultCity: 'Quito', lat: -0.18, lon: -78.47 },
  { id: 'santo-domingo', dpaKey: 'SANTO DOMINGO DE LOS TSACHILAS', name: 'Santo Domingo de los Tsáchilas', aliases: ['santo domingo de los tsachilas', 'santo domingo', 'la concordia', 'tsachilas'], defaultCity: 'Santo Domingo', lat: -0.25, lon: -79.17 },
  { id: 'manabi', dpaKey: 'MANABI', name: 'Manabí', aliases: ['manabi', 'portoviejo', 'manta', 'chone', 'jipijapa', 'montecristi', 'bahia de caraquez', 'pedernales', 'el carmen'], defaultCity: 'Portoviejo', lat: -1.05, lon: -80.45 },
  { id: 'napo', dpaKey: 'NAPO', name: 'Napo', aliases: ['napo', 'tena', 'archidona', 'el chaco', 'baeza'], defaultCity: 'Tena', lat: -0.99, lon: -77.81 },
  { id: 'orellana', dpaKey: 'ORELLANA', name: 'Orellana', aliases: ['orellana', 'puerto francisco de orellana', 'el coca', 'coca', 'joya de los sachas'], defaultCity: 'El Coca', lat: -0.46, lon: -76.99 },
  { id: 'cotopaxi', dpaKey: 'COTOPAXI', name: 'Cotopaxi', aliases: ['cotopaxi', 'latacunga', 'salcedo', 'pujili', 'la mana', 'saquisili'], defaultCity: 'Latacunga', lat: -0.93, lon: -78.61 },
  { id: 'los-rios', dpaKey: 'LOS RIOS', name: 'Los Ríos', aliases: ['los rios', 'babahoyo', 'quevedo', 'vinces', 'ventanas', 'buena fe', 'baba'], defaultCity: 'Babahoyo', lat: -1.42, lon: -79.48 },
  { id: 'tungurahua', dpaKey: 'TUNGURAHUA', name: 'Tungurahua', aliases: ['tungurahua', 'ambato', 'banos', 'banos de agua santa', 'pelileo', 'pillaro'], defaultCity: 'Ambato', lat: -1.25, lon: -78.62 },
  { id: 'pastaza', dpaKey: 'PASTAZA', name: 'Pastaza', aliases: ['pastaza', 'puyo', 'mera', 'shell'], defaultCity: 'Puyo', lat: -1.49, lon: -77.99 },
  { id: 'bolivar', dpaKey: 'BOLIVAR', name: 'Bolívar', aliases: ['bolivar', 'guaranda', 'san miguel', 'chimbo', 'caluma'], defaultCity: 'Guaranda', lat: -1.59, lon: -79.0 },
  { id: 'guayas', dpaKey: 'GUAYAS', name: 'Guayas', aliases: ['guayas', 'guayaquil', 'duran', 'samborondon', 'milagro', 'daule', 'playas', 'naranjal', 'el triunfo'], defaultCity: 'Guayaquil', lat: -2.17, lon: -79.92 },
  { id: 'santa-elena', dpaKey: 'SANTA ELENA', name: 'Santa Elena', aliases: ['santa elena', 'salinas', 'la libertad', 'montanita'], defaultCity: 'Santa Elena', lat: -2.23, lon: -80.86 },
  { id: 'chimborazo', dpaKey: 'CHIMBORAZO', name: 'Chimborazo', aliases: ['chimborazo', 'riobamba', 'alausi', 'guano', 'chambo', 'colta'], defaultCity: 'Riobamba', lat: -1.67, lon: -78.65 },
  { id: 'canar', dpaKey: 'CAÑAR', name: 'Cañar', aliases: ['canar', 'azogues', 'la troncal', 'biblian'], defaultCity: 'Azogues', lat: -2.74, lon: -78.85 },
  { id: 'morona-santiago', dpaKey: 'MORONA SANTIAGO', name: 'Morona Santiago', aliases: ['morona santiago', 'macas', 'sucua', 'gualaquiza', 'mendez'], defaultCity: 'Macas', lat: -2.31, lon: -78.12 },
  { id: 'azuay', dpaKey: 'AZUAY', name: 'Azuay', aliases: ['azuay', 'cuenca', 'gualaceo', 'paute', 'giron', 'santo isabel', 'santa isabel'], defaultCity: 'Cuenca', lat: -2.9, lon: -79.0 },
  { id: 'el-oro', dpaKey: 'EL ORO', name: 'El Oro', aliases: ['el oro', 'machala', 'pasaje', 'santa rosa', 'huaquillas', 'zaruma', 'pinas'], defaultCity: 'Machala', lat: -3.26, lon: -79.96 },
  { id: 'loja', dpaKey: 'LOJA', name: 'Loja', aliases: ['loja', 'catamayo', 'macara', 'cariamanga', 'vilcabamba', 'saraguro'], defaultCity: 'Loja', lat: -3.99, lon: -79.2 },
  { id: 'zamora-chinchipe', dpaKey: 'ZAMORA CHINCHIPE', name: 'Zamora Chinchipe', aliases: ['zamora chinchipe', 'zamora', 'yantzaza', 'el pangui', 'zumba'], defaultCity: 'Zamora', lat: -4.07, lon: -78.95 },
  { id: 'galapagos', dpaKey: 'GALAPAGOS', name: 'Galápagos', aliases: ['galapagos', 'puerto ayora', 'puerto baquerizo moreno', 'santa cruz', 'san cristobal', 'isabela'], defaultCity: 'Puerto Ayora', lat: -0.74, lon: -90.31 },
]

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

function provinceByDpa(rawDpa: string): ProvinceMeta | null {
  const norm = normalizeText(rawDpa)
  return ECUADOR_PROVINCES.find((p) => normalizeText(p.dpaKey) === norm || normalizeText(p.name) === norm) ?? null
}

function nearestEcuadorProvince(lat: number, lon: number): ProvinceMeta {
  let best = ECUADOR_PROVINCES[4] // Pichincha fallback
  let bestDist = Number.POSITIVE_INFINITY
  for (const province of ECUADOR_PROVINCES) {
    const dLat = lat - province.lat
    const dLon = lon - province.lon
    const dist = dLat * dLat + dLon * dLon
    if (dist < bestDist) {
      bestDist = dist
      best = province
    }
  }
  return best
}

interface ResolvedGeo {
  countryIsoId: string | null
  countryName: string | null
  province: ProvinceMeta | null
  city: string | null
}

function resolveFeedbackGeo(item: AppFeedbackItem): ResolvedGeo {
  const rawLabel = item.locationLabel?.trim() ?? ''
  const normLabel = normalizeText(rawLabel)
  const parts = rawLabel.split(',').map((p) => p.trim()).filter(Boolean)

  // 1. Direct match against Ecuador provinces / cities
  if (normLabel) {
    for (const province of ECUADOR_PROVINCES) {
      if (province.aliases.some((alias) => normLabel.includes(alias))) {
        const candidateCity = parts[0] && normalizeText(parts[0]) !== 'ecuador' ? parts[0] : province.defaultCity
        return {
          countryIsoId: ECUADOR_ISO_ID,
          countryName: 'Ecuador',
          province,
          city: candidateCity,
        }
      }
    }
  }

  // 2. Coordinate bounding box for Ecuador (including Galápagos)
  if (
    item.latitude !== null
    && item.longitude !== null
    && item.latitude >= -5.2
    && item.latitude <= 1.7
    && item.longitude >= -92.2
    && item.longitude <= -75.0
  ) {
    const province = nearestEcuadorProvince(item.latitude, item.longitude)
    const candidateCity = parts[0] && normalizeText(parts[0]) !== 'ecuador' ? parts[0] : province.defaultCity
    return {
      countryIsoId: ECUADOR_ISO_ID,
      countryName: 'Ecuador',
      province,
      city: candidateCity,
    }
  }

  // 3. Other countries by keyword
  if (normLabel) {
    for (const matcher of COUNTRY_MATCHERS) {
      if (matcher.keywords.some((kw) => normLabel.includes(kw))) {
        return {
          countryIsoId: matcher.isoId,
          countryName: COUNTRY_NAME_ES[matcher.isoId] ?? parts[parts.length - 1] ?? 'Otro país',
          province: null,
          city: parts[0] ?? null,
        }
      }
    }
  }

  return { countryIsoId: null, countryName: null, province: null, city: null }
}

function choroplethFill(count: number, maxCount: number): string | undefined {
  if (count <= 0 || maxCount <= 0) return undefined
  const ratio = count / maxCount
  if (ratio >= 0.75) return 'color-mix(in srgb, var(--app-accent, #007AFF) 88%, transparent)'
  if (ratio >= 0.45) return 'color-mix(in srgb, var(--app-accent, #007AFF) 66%, transparent)'
  if (ratio >= 0.2) return 'color-mix(in srgb, var(--app-accent, #007AFF) 46%, transparent)'
  return 'color-mix(in srgb, var(--app-accent, #007AFF) 30%, transparent)'
}

function statusTone(status: AppFeedbackStatus): string {
  switch (status) {
    case 'Nuevo':
      return 'tone-amber'
    case 'En revisión':
      return 'tone-gray'
    case 'Resuelto':
      return 'tone-green'
  }
}

export function FeedbackMapView({
  items,
  mode = 'feedback',
  onSelectItem,
  onOpenQuickLook,
}: FeedbackMapViewProps) {
  const unitSingular = mode === 'services' ? 'servicio' : 'reporte'
  const unitPlural = mode === 'services' ? 'servicios' : 'reportes'
  const [mapLevel, setMapLevel] = useState<'world' | 'ecuador'>('world')
  const [selectedCountryId, setSelectedCountryId] = useState<string | null>(null)
  const [selectedProvinceId, setSelectedProvinceId] = useState<string | null>(null)
  const [selectedCity, setSelectedCity] = useState<string | null>(null)
  const [serviceGroupFilter, setServiceGroupFilter] = useState<'all' | 'services' | 'databases'>('all')
  const [showUnlocated, setShowUnlocated] = useState(false)
  const [inspectorPage, setInspectorPage] = useState(1)
  const [hoverTip, setHoverTip] = useState<{ label: string; count: number; x: number; y: number } | null>(null)

  // Precompute Natural Earth 110m world country SVG paths
  const worldPaths = useMemo(() => {
    const topology = worldAtlasRaw as unknown as Parameters<typeof topojsonFeature>[0] & {
      objects: { countries: Parameters<typeof topojsonFeature>[1] }
    }
    const rawCollection = topojsonFeature(
      topology,
      topology.objects.countries,
    ) as unknown as GeoCollection<CountryProps>
    const filteredFeatures = rawCollection.features.filter((f) => String(f.id ?? '') !== '010')
    const collection: GeoCollection<CountryProps> = {
      type: 'FeatureCollection',
      features: filteredFeatures,
    }
    const projection = geoNaturalEarth1().fitExtent(
      [[14, 14], [946, 466]],
      collection as unknown as GeoPermissibleObjects,
    )
    const pathGen = geoPath(projection)

    return filteredFeatures
      .map((feat) => {
        const isoId = String(feat.id ?? '').padStart(3, '0')
        const d = pathGen(feat as unknown as GeoPermissibleObjects)
        if (!d) return null
        const centroid = pathGen.centroid(feat as unknown as GeoPermissibleObjects)
        const name = COUNTRY_NAME_ES[isoId] ?? feat.properties?.name ?? isoId
        return { isoId, name, d, centroid }
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
  }, [])

  // Precompute official INEC Ecuador 24-provinces SVG paths (mainland + Galápagos inset)
  const ecuadorPaths = useMemo(() => {
    const raw = ecuadorGeoRaw as unknown as GeoCollection<EcuadorProvinceProps>
    const mainlandFeatures: GeoFeature<EcuadorProvinceProps>[] = []
    const galapagosFeatures: GeoFeature<EcuadorProvinceProps>[] = []

    for (const feat of raw.features) {
      const dpa = feat.properties?.dpa_despro ?? feat.properties?.name ?? ''
      const norm = normalizeText(dpa)
      if (!norm || norm.includes('no delimitada')) continue
      if (norm === 'galapagos') {
        galapagosFeatures.push(feat)
      } else {
        mainlandFeatures.push(feat)
      }
    }

    const mainlandCollection: GeoCollection<EcuadorProvinceProps> = {
      type: 'FeatureCollection',
      features: mainlandFeatures,
    }
    const galapagosCollection: GeoCollection<EcuadorProvinceProps> = {
      type: 'FeatureCollection',
      features: galapagosFeatures,
    }

    const mainlandProj = geoMercator().fitExtent(
      [[252, 20], [886, 520]],
      mainlandCollection as unknown as GeoPermissibleObjects,
    )
    const mainlandGen = geoPath(mainlandProj)

    const galapagosProj = geoMercator().fitExtent(
      [[32, 54], [204, 212]],
      galapagosCollection as unknown as GeoPermissibleObjects,
    )
    const galapagosGen = geoPath(galapagosProj)

    const mainland = mainlandFeatures
      .map((feat) => {
        const rawName = feat.properties?.dpa_despro ?? feat.properties?.name ?? ''
        const meta = provinceByDpa(rawName)
        const d = mainlandGen(feat as unknown as GeoPermissibleObjects)
        if (!meta || !d) return null
        const centroid = mainlandGen.centroid(feat as unknown as GeoPermissibleObjects)
        return { meta, d, centroid }
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null)

    const galapagos = galapagosFeatures
      .map((feat) => {
        const meta = provinceByDpa('GALAPAGOS')
        const d = galapagosGen(feat as unknown as GeoPermissibleObjects)
        if (!meta || !d) return null
        const centroid = galapagosGen.centroid(feat as unknown as GeoPermissibleObjects)
        return { meta, d, centroid }
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null)

    return { mainland, galapagos }
  }, [])

  // Aggregate feedback by country, Ecuador province, city, and unlocated
  const geoStats = useMemo(() => {
    const byCountry = new Map<string, { isoId: string; name: string; items: AppFeedbackItem[] }>()
    const byProvince = new Map<
      string,
      { meta: ProvinceMeta; items: AppFeedbackItem[]; byCity: Map<string, AppFeedbackItem[]> }
    >()
    const unlocated: AppFeedbackItem[] = []

    for (const item of items) {
      const resolved = resolveFeedbackGeo(item)
      if (!resolved.countryIsoId || !resolved.countryName) {
        unlocated.push(item)
        continue
      }
      const cEntry = byCountry.get(resolved.countryIsoId) ?? {
        isoId: resolved.countryIsoId,
        name: resolved.countryName,
        items: [],
      }
      cEntry.items.push(item)
      byCountry.set(resolved.countryIsoId, cEntry)

      if (resolved.countryIsoId === ECUADOR_ISO_ID && resolved.province) {
        const pEntry = byProvince.get(resolved.province.id) ?? {
          meta: resolved.province,
          items: [],
          byCity: new Map<string, AppFeedbackItem[]>(),
        }
        pEntry.items.push(item)
        const cityName = resolved.city || resolved.province.defaultCity
        const cityItems = pEntry.byCity.get(cityName) ?? []
        cityItems.push(item)
        pEntry.byCity.set(cityName, cityItems)
        byProvince.set(resolved.province.id, pEntry)
      }
    }

    const countryList = Array.from(byCountry.values()).sort((a, b) => b.items.length - a.items.length)
    const provinceList = Array.from(byProvince.values()).sort((a, b) => b.items.length - a.items.length)
    const maxCountryCount = countryList[0]?.items.length ?? 0
    const maxProvinceCount = provinceList[0]?.items.length ?? 0
    const ecuadorTotal = byCountry.get(ECUADOR_ISO_ID)?.items.length ?? 0

    return {
      byCountry,
      byProvince,
      countryList,
      provinceList,
      unlocated,
      maxCountryCount,
      maxProvinceCount,
      ecuadorTotal,
    }
  }, [items])

  const selectedProvince = selectedProvinceId ? geoStats.byProvince.get(selectedProvinceId) ?? null : null
  const selectedCountry = selectedCountryId ? geoStats.byCountry.get(selectedCountryId) ?? null : null

  const activeProvinceCities = useMemo(() => {
    if (!selectedProvince) return []
    return Array.from(selectedProvince.byCity.entries())
      .map(([city, cityItems]) => ({ city, items: cityItems }))
      .sort((a, b) => b.items.length - a.items.length)
  }, [selectedProvince])

  const inspectorItems = useMemo(() => {
    if (showUnlocated) return geoStats.unlocated
    if (mapLevel === 'ecuador' && selectedProvince) {
      if (selectedCity) return selectedProvince.byCity.get(selectedCity) ?? []
      return selectedProvince.items
    }
    if (mapLevel === 'world' && selectedCountry) {
      return selectedCountry.items
    }
    return []
  }, [showUnlocated, geoStats.unlocated, mapLevel, selectedProvince, selectedCity, selectedCountry])

  const openEcuadorView = () => {
    setShowUnlocated(false)
    setSelectedCountryId(null)
    setInspectorPage(1)
    setMapLevel('ecuador')
    if (geoStats.provinceList.length === 1) {
      setSelectedProvinceId(geoStats.provinceList[0].meta.id)
      setSelectedCity(null)
    }
  }

  const returnToWorld = () => {
    setShowUnlocated(false)
    setMapLevel('world')
    setSelectedProvinceId(null)
    setSelectedCity(null)
    setInspectorPage(1)
    setHoverTip(null)
  }

  const handleProvinceClick = (meta: ProvinceMeta) => {
    setShowUnlocated(false)
    setSelectedProvinceId(meta.id)
    setSelectedCity(null)
    setInspectorPage(1)
  }

  const paginate = <T,>(list: T[]) => {
    const totalPages = Math.max(1, Math.ceil(list.length / INSPECTOR_PAGE_SIZE))
    const safePage = Math.min(inspectorPage, totalPages)
    const start = (safePage - 1) * INSPECTOR_PAGE_SIZE
    return {
      slice: list.slice(start, start + INSPECTOR_PAGE_SIZE),
      totalPages,
      safePage,
      total: list.length,
    }
  }

  const renderInspectorPager = (safePage: number, totalPages: number) => {
    if (totalPages <= 1) return null
    return (
      <div className="fmap-pager" role="navigation" aria-label="Paginación del panel">
        <button
          type="button"
          className="fmap-pager-btn"
          disabled={safePage <= 1}
          onClick={() => setInspectorPage((p) => Math.max(1, p - 1))}
        >
          Anterior
        </button>
        <span className="fmap-pager-meta">
          {safePage} / {totalPages}
        </span>
        <button
          type="button"
          className="fmap-pager-btn"
          disabled={safePage >= totalPages}
          onClick={() => setInspectorPage((p) => Math.min(totalPages, p + 1))}
        >
          Siguiente
        </button>
      </div>
    )
  }

  const renderReportCard = (item: AppFeedbackItem) => {
    const parsed = parseFeedbackCategory(item.category || 'General')
    return (
      <li key={item.id} className="fmap-report-card">
        <button
          type="button"
          className="fmap-report-main"
          onClick={() => onSelectItem(item)}
        >
          <div className="fmap-report-top">
            <span className="fmap-report-type">{mode === 'services' ? item.category : item.type}</span>
            <span className={`status-traffic-pill service-node-pill ${statusTone(item.status)}`}>
              <i className="traffic-dot" aria-hidden="true" />
              <span>
                {mode === 'services'
                  ? item.status === 'Resuelto'
                    ? 'Saludable'
                    : item.status === 'En revisión'
                      ? 'Degradado'
                      : 'Caído'
                  : item.status}
              </span>
            </span>
          </div>
          <p className="fmap-report-msg">{item.message}</p>
          <div className="fmap-report-meta">
            <span>{item.authorName}</span>
            <span>{mode === 'services' ? item.authorUsername : parsed.section}</span>
          </div>
        </button>
        {item.screenshot && (
          <button
            type="button"
            className="fmap-report-shot-btn"
            title="Ver captura en Quick Look"
            aria-label="Ver captura de pantalla"
            onClick={(event) => {
              event.stopPropagation()
              onOpenQuickLook(item.screenshot!)
            }}
          >
            <SfIcon name="camera" size={14} />
          </button>
        )}
      </li>
    )
  }

  return (
    <div className="fmap-layout">
      <div className="fmap-canvas-card">
        <div className="fmap-toolbar">
          <nav className="fmap-breadcrumb" aria-label="Navegación del mapa">
            <button
              type="button"
              className={`fmap-crumb${mapLevel === 'world' ? ' is-current' : ''}`}
              onClick={returnToWorld}
            >
              Mundo
            </button>
            {mapLevel === 'ecuador' && (
              <>
                <span className="fmap-crumb-sep" aria-hidden="true">›</span>
                <button
                  type="button"
                  className={`fmap-crumb${!selectedProvinceId ? ' is-current' : ''}`}
                  onClick={() => {
                    setSelectedProvinceId(null)
                    setSelectedCity(null)
                  }}
                >
                  Ecuador
                </button>
              </>
            )}
            {mapLevel === 'ecuador' && selectedProvince && (
              <>
                <span className="fmap-crumb-sep" aria-hidden="true">›</span>
                <span className="fmap-crumb is-current">{selectedProvince.meta.name}</span>
              </>
            )}
          </nav>

          <div className="fmap-toolbar-right">
            {mapLevel === 'world' && (
              <button
                type="button"
                className="fmap-ecuador-btn"
                onClick={openEcuadorView}
              >
                <SfIcon name="pin" size={13} />
                <span>
                  Ver Ecuador{geoStats.ecuadorTotal > 0 ? ` (${geoStats.ecuadorTotal})` : ''}
                </span>
              </button>
            )}
            {geoStats.unlocated.length > 0 && (
              <button
                type="button"
                className={`fmap-unlocated-pill${showUnlocated ? ' is-active' : ''}`}
                onClick={() => {
                  setShowUnlocated((v) => !v)
                  setInspectorPage(1)
                }}
              >
                Sin ubicación: {geoStats.unlocated.length}
              </button>
            )}
          </div>
        </div>

        <div
          className="fmap-svg-stage"
          onMouseLeave={() => setHoverTip(null)}
        >
          {mapLevel === 'world' ? (
            <svg
              viewBox="0 0 960 480"
              className="fmap-svg"
              role="img"
              aria-label="Mapa mundial de reportes de feedback"
            >
              {worldPaths.map((country) => {
                const count = geoStats.byCountry.get(country.isoId)?.items.length ?? 0
                const isEcuador = country.isoId === ECUADOR_ISO_ID
                const isSelected = selectedCountryId === country.isoId
                const fill = choroplethFill(count, geoStats.maxCountryCount)
                const interactive = isEcuador || count > 0
                return (
                  <path
                    key={country.isoId}
                    d={country.d}
                    className={`fmap-region${count > 0 ? ' is-active' : ''}${isEcuador ? ' is-ecuador' : ''}${isSelected ? ' is-selected' : ''}${interactive ? ' is-interactive' : ''}`}
                    style={fill ? { fill } : undefined}
                    onMouseMove={(event) => {
                      const rect = event.currentTarget.ownerSVGElement?.getBoundingClientRect()
                      if (!rect) return
                      setHoverTip({
                        label: country.name,
                        count,
                        x: event.clientX - rect.left,
                        y: event.clientY - rect.top,
                      })
                    }}
                    onClick={() => {
                      if (isEcuador) {
                        openEcuadorView()
                      } else if (count > 0) {
                        setShowUnlocated(false)
                        setSelectedCountryId(country.isoId)
                      }
                    }}
                  />
                )
              })}

              {/* Highlight ring on Ecuador for easy clicking on the world map */}
              {(() => {
                const ec = worldPaths.find((c) => c.isoId === ECUADOR_ISO_ID)
                if (!ec || Number.isNaN(ec.centroid[0])) return null
                return (
                  <g
                    className="fmap-ecuador-beacon"
                    transform={`translate(${ec.centroid[0]}, ${ec.centroid[1]})`}
                    onClick={openEcuadorView}
                  >
                    <circle r="13" className="fmap-beacon-ring" />
                    <circle r="3.5" className="fmap-beacon-dot" />
                  </g>
                )
              })()}
            </svg>
          ) : (
            <svg
              viewBox="0 0 920 540"
              className="fmap-svg"
              role="img"
              aria-label="Mapa de las 24 provincias de Ecuador"
            >
              {/* Galápagos cartographic inset frame */}
              <g className="fmap-inset-box">
                <rect x="20" y="34" width="198" height="194" rx="14" className="fmap-inset-rect" />
                <text x="34" y="54" className="fmap-inset-title">Galápagos</text>
              </g>

              {[...ecuadorPaths.mainland, ...ecuadorPaths.galapagos].map(({ meta, d }) => {
                const count = geoStats.byProvince.get(meta.id)?.items.length ?? 0
                const isSelected = selectedProvinceId === meta.id
                const fill = choroplethFill(count, geoStats.maxProvinceCount)
                return (
                  <path
                    key={meta.id}
                    d={d}
                    className={`fmap-region is-interactive${count > 0 ? ' is-active' : ''}${isSelected ? ' is-selected' : ''}`}
                    style={fill ? { fill } : undefined}
                    onMouseMove={(event) => {
                      const rect = event.currentTarget.ownerSVGElement?.getBoundingClientRect()
                      if (!rect) return
                      setHoverTip({
                        label: meta.name,
                        count,
                        x: event.clientX - rect.left,
                        y: event.clientY - rect.top,
                      })
                    }}
                    onClick={() => handleProvinceClick(meta)}
                  />
                )
              })}

              {/* Clean count badges ONLY on provinces that have reports */}
              {[...ecuadorPaths.mainland, ...ecuadorPaths.galapagos].map(({ meta, centroid }) => {
                const count = geoStats.byProvince.get(meta.id)?.items.length ?? 0
                if (count <= 0 || Number.isNaN(centroid[0])) return null
                return (
                  <g
                    key={`badge-${meta.id}`}
                    transform={`translate(${centroid[0]}, ${centroid[1]})`}
                    className="fmap-count-badge"
                    onClick={() => handleProvinceClick(meta)}
                  >
                    <circle r="11.5" className="fmap-count-circle" />
                    <text textAnchor="middle" dy="0.35em" className="fmap-count-text">
                      {count > 99 ? '99+' : count}
                    </text>
                  </g>
                )
              })}
            </svg>
          )}

          {hoverTip && (
            <div
              className="fmap-tooltip"
              style={{
                left: `${Math.min(Math.max(hoverTip.x + 12, 12), 680)}px`,
                top: `${Math.max(hoverTip.y - 36, 10)}px`,
              }}
            >
              <strong>{hoverTip.label}</strong>
              <span>
                {hoverTip.count === 0
                  ? `Sin ${unitPlural}`
                  : `${hoverTip.count} ${hoverTip.count === 1 ? unitSingular : unitPlural}`}
              </span>
            </div>
          )}
        </div>

        {mode !== 'services' && (
          <div className="fmap-footer">
            <div className="fmap-legend" aria-label="Escala de intensidad">
              <span>Menor</span>
              <i className="fmap-swatch s0" />
              <i className="fmap-swatch s1" />
              <i className="fmap-swatch s2" />
              <i className="fmap-swatch s3" />
              <i className="fmap-swatch s4" />
              <span>Mayor</span>
            </div>
            <span className="fmap-footnote">
              {mapLevel === 'world'
                ? 'Natural Earth · Detalle provincial disponible para Ecuador'
                : 'INEC Ecuador · 24 provincias'}
            </span>
          </div>
        )}
      </div>

      <aside className="fmap-inspector-card" aria-label="Detalle geográfico de feedback">
        {showUnlocated ? (() => {
          const paged = paginate(geoStats.unlocated)
          return (
            <>
              <div className="fmap-inspector-head">
                <h3>Sin ubicación</h3>
                <p>
                  {geoStats.unlocated.length}{' '}
                  {geoStats.unlocated.length === 1 ? 'reporte sin coordenadas' : 'reportes sin coordenadas'}
                </p>
              </div>
              <ul className="fmap-report-list">
                {paged.slice.map(renderReportCard)}
              </ul>
              {renderInspectorPager(paged.safePage, paged.totalPages)}
            </>
          )
        })() : mapLevel === 'world' ? (
          selectedCountry ? (() => {
            const isDb = (it: AppFeedbackItem) => it.authorName.toLowerCase().includes('base de datos')
            const serviceOnly = inspectorItems.filter((it) => !isDb(it))
            const dbOnly = inspectorItems.filter((it) => isDb(it))
            const filteredItems =
              mode === 'services'
                ? serviceGroupFilter === 'services'
                  ? serviceOnly
                  : serviceGroupFilter === 'databases'
                    ? dbOnly
                    : inspectorItems
                : inspectorItems
            const paged = paginate(filteredItems)
            const showServiceGroups = mode === 'services' && serviceGroupFilter === 'all' && serviceOnly.length > 0 && dbOnly.length > 0
            return (
              <>
                <div className="fmap-inspector-head">
                  <div className="fmap-inspector-title-row">
                    <h3>{selectedCountry.name}</h3>
                    <button
                      type="button"
                      className="fmap-back-link"
                      onClick={() => {
                        setSelectedCountryId(null)
                        setServiceGroupFilter('all')
                        setInspectorPage(1)
                      }}
                    >
                      Todos
                    </button>
                  </div>
                  <p>
                    {selectedCountry.items.length}{' '}
                    {selectedCountry.items.length === 1 ? unitSingular : unitPlural}
                  </p>
                </div>
                {mode === 'services' && (serviceOnly.length > 0 || dbOnly.length > 0) && (
                  <div className="fmap-city-chips" role="group" aria-label="Tipo de componente">
                    <button
                      type="button"
                      className={`fmap-city-chip${serviceGroupFilter === 'all' ? ' is-active' : ''}`}
                      onClick={() => {
                        setServiceGroupFilter('all')
                        setInspectorPage(1)
                      }}
                    >
                      Todos ({inspectorItems.length})
                    </button>
                    {serviceOnly.length > 0 && (
                      <button
                        type="button"
                        className={`fmap-city-chip${serviceGroupFilter === 'services' ? ' is-active' : ''}`}
                        onClick={() => {
                          setServiceGroupFilter('services')
                          setInspectorPage(1)
                        }}
                      >
                        Servicios ({serviceOnly.length})
                      </button>
                    )}
                    {dbOnly.length > 0 && (
                      <button
                        type="button"
                        className={`fmap-city-chip${serviceGroupFilter === 'databases' ? ' is-active' : ''}`}
                        onClick={() => {
                          setServiceGroupFilter('databases')
                          setInspectorPage(1)
                        }}
                      >
                        Bases de datos ({dbOnly.length})
                      </button>
                    )}
                  </div>
                )}
                {showServiceGroups ? (
                  <div className="fmap-grouped-lists">
                    <div className="fmap-group-section">
                      <span className="fmap-group-heading">Servicios ({serviceOnly.length})</span>
                      <ul className="fmap-report-list">
                        {serviceOnly.map(renderReportCard)}
                      </ul>
                    </div>
                    <div className="fmap-group-section">
                      <span className="fmap-group-heading">Bases de datos ({dbOnly.length})</span>
                      <ul className="fmap-report-list">
                        {dbOnly.map(renderReportCard)}
                      </ul>
                    </div>
                  </div>
                ) : (
                  <>
                    <ul className="fmap-report-list">
                      {paged.slice.map(renderReportCard)}
                    </ul>
                    {renderInspectorPager(paged.safePage, paged.totalPages)}
                  </>
                )}
              </>
            )
          })() : (() => {
            const paged = paginate(geoStats.countryList)
            return (
              <>
                <div className="fmap-inspector-head">
                  <h3>{mode === 'services' ? 'Países con servicios' : 'Países con actividad'}</h3>
                  <p>
                    {geoStats.countryList.length}{' '}
                    {geoStats.countryList.length === 1 ? `país con ${unitPlural}` : `países con ${unitPlural}`}
                  </p>
                </div>
                {geoStats.countryList.length === 0 ? (
                  <p className="fmap-empty">
                    {mode === 'services'
                      ? 'No hay servicios con ubicación registrada todavía.'
                      : 'No hay reportes con ubicación registrada todavía.'}
                  </p>
                ) : (
                  <>
                    <ul className="fmap-area-list">
                      {paged.slice.map((entry) => (
                        <li key={entry.isoId}>
                          <button
                            type="button"
                            className="fmap-area-row"
                            onClick={() => {
                              setInspectorPage(1)
                              if (entry.isoId === ECUADOR_ISO_ID) {
                                openEcuadorView()
                              } else {
                                setSelectedCountryId(entry.isoId)
                              }
                            }}
                          >
                            <span className="fmap-area-copy">
                              <strong>{entry.name}</strong>
                              <small>
                                {entry.isoId === ECUADOR_ISO_ID
                                  ? 'Ver detalle por provincia y ciudad'
                                  : mode === 'services'
                                    ? 'Ver servicios del país'
                                    : 'Ver reportes del país'}
                              </small>
                            </span>
                            <span className="fmap-area-count">{entry.items.length}</span>
                            <span className="fmap-area-chevron" aria-hidden="true">›</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                    {renderInspectorPager(paged.safePage, paged.totalPages)}
                  </>
                )}
              </>
            )
          })()
        ) : selectedProvince ? (() => {
          const isDb = (it: AppFeedbackItem) => it.authorName.toLowerCase().includes('base de datos')
          const serviceOnly = inspectorItems.filter((it) => !isDb(it))
          const dbOnly = inspectorItems.filter((it) => isDb(it))
          const filteredItems =
            mode === 'services'
              ? serviceGroupFilter === 'services'
                ? serviceOnly
                : serviceGroupFilter === 'databases'
                  ? dbOnly
                  : inspectorItems
              : inspectorItems
          const paged = paginate(filteredItems)
          const showServiceGroups = mode === 'services' && serviceGroupFilter === 'all' && serviceOnly.length > 0 && dbOnly.length > 0
          return (
            <>
              <div className="fmap-inspector-head">
                <div className="fmap-inspector-title-row">
                  <h3>{selectedProvince.meta.name}</h3>
                  <button
                    type="button"
                    className="fmap-back-link"
                    onClick={() => {
                      setSelectedProvinceId(null)
                      setSelectedCity(null)
                      setServiceGroupFilter('all')
                      setInspectorPage(1)
                    }}
                  >
                    Provincias
                  </button>
                </div>
                <p>
                  {selectedProvince.items.length}{' '}
                  {selectedProvince.items.length === 1 ? unitSingular : unitPlural}
                  {activeProvinceCities.length > 1
                    ? ` en ${activeProvinceCities.length} ciudades`
                    : activeProvinceCities.length === 1
                      ? ` en ${activeProvinceCities[0].city}`
                      : ''}
                </p>
              </div>

              {activeProvinceCities.length > 1 && (
                <div className="fmap-city-chips" role="group" aria-label="Ciudades de la provincia">
                  <button
                    type="button"
                    className={`fmap-city-chip${selectedCity === null ? ' is-active' : ''}`}
                    onClick={() => {
                      setSelectedCity(null)
                      setInspectorPage(1)
                    }}
                  >
                    Todas ({selectedProvince.items.length})
                  </button>
                  {activeProvinceCities.map(({ city, items: cityItems }) => (
                    <button
                      key={city}
                      type="button"
                      className={`fmap-city-chip${selectedCity === city ? ' is-active' : ''}`}
                      onClick={() => {
                        setSelectedCity(city)
                        setInspectorPage(1)
                      }}
                    >
                      {city} ({cityItems.length})
                    </button>
                  ))}
                </div>
              )}

              {mode === 'services' && (serviceOnly.length > 0 || dbOnly.length > 0) && (
                <div className="fmap-city-chips" role="group" aria-label="Tipo de componente">
                  <button
                    type="button"
                    className={`fmap-city-chip${serviceGroupFilter === 'all' ? ' is-active' : ''}`}
                    onClick={() => {
                      setServiceGroupFilter('all')
                      setInspectorPage(1)
                    }}
                  >
                    Todos ({inspectorItems.length})
                  </button>
                  {serviceOnly.length > 0 && (
                    <button
                      type="button"
                      className={`fmap-city-chip${serviceGroupFilter === 'services' ? ' is-active' : ''}`}
                      onClick={() => {
                        setServiceGroupFilter('services')
                        setInspectorPage(1)
                      }}
                    >
                      Servicios ({serviceOnly.length})
                    </button>
                  )}
                  {dbOnly.length > 0 && (
                    <button
                      type="button"
                      className={`fmap-city-chip${serviceGroupFilter === 'databases' ? ' is-active' : ''}`}
                      onClick={() => {
                        setServiceGroupFilter('databases')
                        setInspectorPage(1)
                      }}
                    >
                      Bases de datos ({dbOnly.length})
                    </button>
                  )}
                </div>
              )}

              {showServiceGroups ? (
                <div className="fmap-grouped-lists">
                  <div className="fmap-group-section">
                    <span className="fmap-group-heading">Servicios ({serviceOnly.length})</span>
                    <ul className="fmap-report-list">
                      {serviceOnly.map(renderReportCard)}
                    </ul>
                  </div>
                  <div className="fmap-group-section">
                    <span className="fmap-group-heading">Bases de datos ({dbOnly.length})</span>
                    <ul className="fmap-report-list">
                      {dbOnly.map(renderReportCard)}
                    </ul>
                  </div>
                </div>
              ) : (
                <>
                  <ul className="fmap-report-list">
                    {paged.slice.map(renderReportCard)}
                  </ul>
                  {renderInspectorPager(paged.safePage, paged.totalPages)}
                </>
              )}
            </>
          )
        })() : (() => {
          const paged = paginate(geoStats.provinceList)
          return (
            <>
              <div className="fmap-inspector-head">
                <h3>Ecuador por provincia</h3>
                <p>
                  {geoStats.provinceList.length}{' '}
                  {geoStats.provinceList.length === 1 ? 'provincia con actividad' : 'provincias con actividad'}
                </p>
              </div>
              {geoStats.provinceList.length === 0 ? (
                <p className="fmap-empty">
                  Haz clic en cualquier provincia del mapa o espera nuevos reportes desde Ecuador.
                </p>
              ) : (
                <>
                  <ul className="fmap-area-list">
                    {paged.slice.map(({ meta, items: pItems, byCity }) => (
                      <li key={meta.id}>
                        <button
                          type="button"
                          className="fmap-area-row"
                          onClick={() => handleProvinceClick(meta)}
                        >
                          <span className="fmap-area-copy">
                            <strong>{meta.name}</strong>
                            <small>
                              {byCity.size} {byCity.size === 1 ? 'ciudad' : 'ciudades'}
                            </small>
                          </span>
                          <span className="fmap-area-count">{pItems.length}</span>
                          <span className="fmap-area-chevron" aria-hidden="true">›</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  {renderInspectorPager(paged.safePage, paged.totalPages)}
                </>
              )}
            </>
          )
        })()}
      </aside>
    </div>
  )
}
