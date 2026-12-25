import http from 'k6/http'
import { check, sleep } from 'k6'

const BASE_URL = __ENV.TARGET_URL || 'http://127.0.0.1:18082/actuator/health'
const DURATION = __ENV.DURATION || '5s'
const VUS = Number(__ENV.VUS || 2)

export const options = {
  vus: VUS,
  duration: DURATION,
  thresholds: {
    http_req_failed: ['rate<0.05'],
    http_req_duration: ['p(95)<500'],
  },
}

export default function () {
  const res = http.get(BASE_URL)
  check(res, { 'status is 2xx': (r) => r.status >= 200 && r.status < 300 })
  sleep(0.2)
}
