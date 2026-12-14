import { expect, it } from 'vitest'
import { summarize } from './spy-report.mjs'
import { preflight } from './spy-preflight.mjs'

const status = {
  计划: {
    project: 'sample',
    children: [{}],
    credentials: true,
    state: 'disabled',
    clearanceUntil: '2028-01-01',
    uptimeFeed: 'fixture',
  },
}

it.each(['2027-03-14T22:00:00Z', '2027-11-07T23:00:00Z'])('checks the New York reopening at %s', (start) => {
  const opened = Date.parse(start)
  const now = opened + 3600000
  const rows = Array.from({ length: 673 }, (_, i) => {
    const time = now - (672 - i) * 900000
    return JSON.stringify({
      chain: 4663,
      decimals: 8,
      name: 'RHSPY / USD',
      proxy: '0x319724394d3a0e3669269846abe664cd621f9f6a',
      paused: false,
      observed: new Date(time),
      answer: '75000000000',
      overHeartbeat: false,
      round: time < opened ? '18446744073709551996' : '18446744073709551997',
      updated: new Date(time < opened ? Math.min(time, opened - 2 * 86400000) : opened),
    })
  })
  const report = summarize(rows.join('\n'), now)
  expect(report.reopened).toBe(true)
  expect(preflight(status, report, now).待核验).toEqual([])
  rows.splice(-6, 1)
  const missed = summarize(rows.join('\n'), now)
  expect(missed).toMatchObject({ completeSlots: 5, missingSlots: 1, reopened: false })
  expect(preflight(status, missed, now).结论).toBe('暂缓上线')
})

it('does not count future data or permit an incomplete or frozen environment', () => {
  const log = '{"observed":"2099-01-01T00:00:00Z"}'
  const now = Date.parse('2026-12-14T00:00:00Z')
  const report = summarize(log, now)
  expect(report.samples).toBe(0)
  const result = preflight({ 计划: { children: [], frozen: true, state: 'active' } }, report, now)
  expect(result.待核验).toEqual(
    expect.arrayContaining(['恢复副本已冻结', '未找到匹配的自动调度', '最近半小时未执行结算检查']),
  )
})
