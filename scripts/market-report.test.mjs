// @vitest-environment node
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
