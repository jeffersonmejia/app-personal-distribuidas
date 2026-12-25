import { useCallback, useEffect, useState } from 'react'

export interface DeviceLocation {
  latitude: number
  longitude: number
  accuracyMeters: number | null
  label: string
  capturedAt: string
}

export type LocationStatus = 'idle' | 'requesting' | 'granted' | 'denied' | 'unavailable'

const STORAGE_KEY = 'srap.deviceLocation'
const LOCATION_EVENT = 'srap:location-updated'

export function readStoredLocation(): DeviceLocation | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<DeviceLocation>
    if (typeof parsed.latitude === 'number' && typeof parsed.longitude === 'number' && typeof parsed.label === 'string') {
      return {
        latitude: parsed.latitude,
        longitude: parsed.longitude,
        accuracyMeters: typeof parsed.accuracyMeters === 'number' ? parsed.accuracyMeters : null,
        label: parsed.label,
        capturedAt: typeof parsed.capturedAt === 'string' ? parsed.capturedAt : new Date().toISOString(),
      }
    }
    return null
  } catch {
    return null
  }
}

function writeStoredLocation(loc: DeviceLocation) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(loc))
    window.dispatchEvent(new CustomEvent(LOCATION_EVENT, { detail: loc }))
  } catch {
    // Ignore storage errors.
  }
}

async function reverseGeocode(lat: number, lon: number): Promise<string> {
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&accept-language=es`,
      { headers: { Accept: 'application/json' } },
    )
    if (!res.ok) throw new Error('geocode failed')
    const data = (await res.json()) as {
      address?: {
        city?: string
        town?: string
        village?: string
        municipality?: string
        state?: string
        country?: string
      }
    }
    const addr = data.address
    const locality = addr?.city || addr?.town || addr?.village || addr?.municipality || ''
    const normalizeKey = (value: string) =>
      value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()
    const seen = new Set<string>()
    const parts: string[] = []
    for (const candidate of [locality, addr?.state, addr?.country]) {
      if (!candidate) continue
      const key = normalizeKey(candidate)
      if (!seen.has(key)) {
        seen.add(key)
        parts.push(candidate.trim())
      }
    }
    if (parts.length > 0) return parts.join(', ')
  } catch {
    // Fall back to coordinates when offline or blocked.
  }
  return `${lat.toFixed(4)}, ${lon.toFixed(4)}`
}

let inFlightRequest: Promise<DeviceLocation | null> | null = null

export function requestBrowserLocation(): Promise<{ status: LocationStatus; location: DeviceLocation | null }> {
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
    return Promise.resolve({ status: 'unavailable', location: readStoredLocation() })
  }
  if (inFlightRequest) {
    return inFlightRequest.then((loc) => ({ status: loc ? 'granted' : 'denied', location: loc }))
  }

  let resolvedStatus: LocationStatus = 'denied'
  inFlightRequest = new Promise<DeviceLocation | null>((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = position.coords.latitude
        const lon = position.coords.longitude
        const accuracy = Number.isFinite(position.coords.accuracy) ? Math.round(position.coords.accuracy) : null
        resolvedStatus = 'granted'
        void reverseGeocode(lat, lon).then((label) => {
          const record: DeviceLocation = {
            latitude: lat,
            longitude: lon,
            accuracyMeters: accuracy,
            label,
            capturedAt: new Date().toISOString(),
          }
          writeStoredLocation(record)
          resolve(record)
        })
      },
      () => {
        resolvedStatus = 'denied'
        resolve(null)
      },
      {
        enableHighAccuracy: false,
        timeout: 10_000,
        maximumAge: 300_000,
      },
    )
  }).finally(() => {
    inFlightRequest = null
  })

  return inFlightRequest.then((location) => ({ status: resolvedStatus, location }))
}

export function useDeviceLocation(autoRequest = false) {
  const [location, setLocation] = useState<DeviceLocation | null>(() => readStoredLocation())
  const [status, setStatus] = useState<LocationStatus>(() => (readStoredLocation() ? 'granted' : 'idle'))

  const requestLocation = useCallback(async () => {
    setStatus('requesting')
    const result = await requestBrowserLocation()
    setStatus(result.status)
    if (result.location) setLocation(result.location)
    return result
  }, [])

  useEffect(() => {
    const onUpdated = (event: Event) => {
      const detail = (event as CustomEvent<DeviceLocation>).detail
      if (detail) {
        setLocation(detail)
        setStatus('granted')
      }
    }
    window.addEventListener(LOCATION_EVENT, onUpdated)
    return () => window.removeEventListener(LOCATION_EVENT, onUpdated)
  }, [])

  useEffect(() => {
    if (!autoRequest) return
    void requestLocation()
  }, [autoRequest, requestLocation])

  return { location, status, requestLocation }
}
