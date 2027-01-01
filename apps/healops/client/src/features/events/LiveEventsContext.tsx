/* oxlint-disable react/only-export-components */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { createEventTicket, eventWebSocketUrl, parseIncidentEvent, parseTrainingProgressEvent } from '../../shared/api/client'
import type { IncidentStatusEvent, TrainingProgressEvent } from '../../shared/api/contracts'
import { useAuth } from '../auth/AuthContext'

type ConnectionState = 'offline' | 'connecting' | 'connected' | 'reconnecting'
interface LiveEventsValue {
  connection: ConnectionState
  lastEvent: IncidentStatusEvent | null
  lastTrainingEvent: TrainingProgressEvent | null
}
const LiveEventsContext = createContext<LiveEventsValue>({
  connection: 'offline',
  lastEvent: null,
  lastTrainingEvent: null,
})

export function LiveEventsProvider({ children }: { children: ReactNode }) {
  const { session, csrfToken } = useAuth()
  const [connection, setConnection] = useState<ConnectionState>('offline')
  const [lastEvent, setLastEvent] = useState<IncidentStatusEvent | null>(null)
  const [lastTrainingEvent, setLastTrainingEvent] = useState<TrainingProgressEvent | null>(null)

  useEffect(() => {
    if (!session || !csrfToken) {
      return
    }
    let active = true
    let socket: WebSocket | null = null
    let timer: number | undefined
    let stableTimer: number | undefined
    let attempt = 0

    const connect = async () => {
      if (!active) return
      setConnection(attempt === 0 ? 'connecting' : 'reconnecting')
      try {
        const ticket = await createEventTicket(session.accessToken, csrfToken)
        if (!active) return
        const connectionSocket = new WebSocket(eventWebSocketUrl(ticket.webSocketPath), [ticket.subprotocol, `aiops-ticket.${ticket.ticket}`])
        socket = connectionSocket
        connectionSocket.onopen = () => {
          if (!active) return
          setConnection('connected')
          stableTimer = window.setTimeout(() => { attempt = 0; stableTimer = undefined }, 10_000)
        }
        connectionSocket.onmessage = (message) => {
          if (typeof message.data !== 'string') return
          const trainingEvent = parseTrainingProgressEvent(message.data)
          if (trainingEvent && active) {
            setLastTrainingEvent(trainingEvent)
            return
          }
          const event = parseIncidentEvent(message.data)
          if (event && active) setLastEvent(event)
        }
        connectionSocket.onclose = () => {
          if (stableTimer !== undefined) window.clearTimeout(stableTimer)
          stableTimer = undefined
          scheduleReconnect()
        }
        connectionSocket.onerror = () => connectionSocket.close()
      } catch {
        scheduleReconnect()
      }
    }
    const scheduleReconnect = () => {
      if (!active || timer) return
      setConnection('reconnecting')
      attempt += 1
      const delay = Math.min(30_000, 1_000 * 2 ** Math.min(attempt - 1, 5))
      timer = window.setTimeout(() => { timer = undefined; void connect() }, delay)
    }
    void connect()

    return () => {
      active = false
      if (timer) window.clearTimeout(timer)
      if (stableTimer !== undefined) window.clearTimeout(stableTimer)
      socket?.close(1000, 'session-ended')
    }
  }, [session, csrfToken])

  const value = useMemo(
    () => ({
      connection: session ? connection : 'offline',
      lastEvent: session ? lastEvent : null,
      lastTrainingEvent: session ? lastTrainingEvent : null,
    }),
    [connection, lastEvent, lastTrainingEvent, session],
  )
  return <LiveEventsContext.Provider value={value}>{children}</LiveEventsContext.Provider>
}

export function useLiveEvents(): LiveEventsValue {
  return useContext(LiveEventsContext)
}
