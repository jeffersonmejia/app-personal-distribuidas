import http from 'k6/http'
import { check } from 'k6'

const BASE_URL = __ENV.TARGET_URL || 'http://127.0.0.1:18082/actuator/health'
const PEAK = Number(__ENV.VUS || 25)

export const options = {
  stages: [
    { duration: '3s', target: Math.ceil(PEAK * 0.4) },
    { duration: '4s', target: Math.ceil(PEAK * 0.8) },
    { duration: '5s', target: PEAK },
    { duration: '2s', target: 0 },
  ],
}

export default function () {
  const res = http.get(BASE_URL)
  check(res, { 'responded': (r) => r.status > 0 })
}
