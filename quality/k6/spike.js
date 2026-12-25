import http from 'k6/http'
import { check } from 'k6'

const BASE_URL = __ENV.TARGET_URL || 'http://127.0.0.1:18082/actuator/health'
const SPIKE = Number(__ENV.VUS || 40)

export const options = {
  stages: [
    { duration: '1s', target: 2 },
    { duration: '2s', target: SPIKE },
    { duration: '5s', target: SPIKE },
    { duration: '2s', target: 0 },
  ],
}

export default function () {
  const res = http.get(BASE_URL)
  check(res, { 'responded': (r) => r.status > 0 })
}
