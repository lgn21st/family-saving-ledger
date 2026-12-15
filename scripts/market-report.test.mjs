// @vitest-environment node
import { replay } from './market-replay.mjs'
import { it, expect } from 'vitest'
import { report, query } from './market-report.mjs'

it('bounds the read-only window before constructing SQL', () => {
  for (const days of ['0', '46', '1.5', '1; select 1'])
    expect(() => query(days)).toThrow()
  expect(query('45')).toContain('45 * 1440')
})

it('distinguishes downtime, missing samples, and disabled notifications', () => {
  const latest = {
    finished: '2026-12-14T20:08:00Z',
    age: 10,
    health: { reason: 'ok' },
    price: 701.5,
    source: 'rest',
    alerts: { worker: 'sent', market: 'sent' },
  }
  const r = {
    latest,
    start: 0,
    stop: 60,
    samples: 58,
    healthy: 40,
    closed: 6,
    issues: { dex: 12 },
    only_a: 12,
    only_b: 0,
    alarms: 1,
    alarm_minutes: 5,
    disabled: 14,
    unsent: 0,
    last_alarm: {
      reason: 'dex',
      slot: Date.parse('2026-12-14T20:03:00Z') / 60000,
      end: Date.parse(latest.finished) / 60000,
    },
  }
  const result = report(r)
  for (const part of [
    '缺失 2 分钟',
    '新增告警 1 次',
    '5 个采样分钟',
    '04:03 开始',
    '04:08 恢复',
    '未启用 14 分钟',
    '发送未确认 0 分钟',
    '$701.50',
  ])
    expect(result).toContain(part)
  latest.age = 301
  expect(report(r)).toContain('采集可能停跑')
  expect(report(r)).not.toContain('$701.50')
  expect(report({ latest: null })).toContain('暂无样本')
})

const slot = (date) => Date.parse(date + 'Z') / 60000
const quote = (time, price, reason = 'pass', age = 0) => [
  slot(time),
  price,
  slot(time) * 60 - age,
  reason,
]
function compare(start, end, minutes) {
  return replay({ first_slot: slot(start), stop: slot(end), minutes }, 45)
}

it('separates clock changes from pool checks in New York daylight time', () => {
  const r = compare('2027-06-01T13:30', '2027-06-01T20:00', [
    quote('2027-06-01T13:30', 500),
    quote('2027-06-01T14:00', 501, 'pass', 1),
    quote('2027-06-01T14:01', null),
    quote('2027-06-01T14:02', 502, 'dex'),
    quote('2027-06-01T14:03', 503),
  ])
  expect(r).toContain(
    '09:30 / 500.0000 | 10:03 / 503.0000 | 10:02 / 502.0000 | 3.0000 | -1.0000 | 1',
  )
  expect(r).toContain('0 / 3 / 2')
})
it('carries a missing early-close session through Christmas and the weekend', () => {
  const r = compare('2026-12-24T14:30', '2026-12-28T21:00', [
    quote('2026-12-24T18:00', 900),
    quote('2026-12-25T15:00', 900),
    quote('2026-12-28T15:00', 510),
  ])
  expect(r).not.toContain('900.0000')
  expect(r).toContain('覆盖完整时段 2 天')
  expect(r).toContain('5790 / 5760 / 5760')
  expect(r).toContain('整场无价需核查 1 天')
})
it('does not infer morning prices from a late start or count New Year as missing', () => {
  const r = compare('2026-12-31T17:00', '2027-01-02T00:00', [
    quote('2026-12-31T17:01', 505),
  ])
  expect(r).toContain('缺少完整交易时段')
  expect(r).toContain('片段 1 天')
  expect(r).not.toContain('0.0000')
})
it('keeps unresolved waits visible and rejects invalid replay windows', () => {
  expect(compare('2026-12-15T14:30', '2026-12-15T21:00', [])).toContain(
    '390 / 360 / 360',
  )
  expect(() => query('46', true)).toThrow()
  expect(query('45', true)).toContain('45 * 1440')
})
