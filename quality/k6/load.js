import http from 'k6/http'
import { check, sleep } from 'k6'

const BASE_URL = __ENV.TARGET_URL || 'http://127.0.0.1:18082/actuator/health'

export const options = {
  stages: [
    { duration: '3s', target: Number(__ENV.VUS || 10) },
    { duration: __ENV.DURATION || '8s', target: Number(__ENV.VUS || 10) },
    { duration: '2s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.02'],
    http_req_duration: ['p(95)<600'],
  },
}

export default function () {
  const res = http.get(BASE_URL)
  check(res, { 'status is 2xx': (r) => r.status >= 200 && r.status < 300 })
  sleep(0.1)
}
