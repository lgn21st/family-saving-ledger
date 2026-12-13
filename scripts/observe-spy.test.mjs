import { expect, it, vi, afterEach } from 'vitest'
import { Buffer } from 'node:buffer'
import { collect } from './observe-spy.mjs'
import { sample } from '../supabase/functions/spy-tick/oracle.mjs'
import { summarize } from './spy-report.mjs'

afterEach(() => vi.unstubAllGlobals())

it('retries transient failures and bounds persistent failures', async () => {
  const wait = vi.fn()
  const read = vi.fn().mockResolvedValueOnce({ error: 'HTTP 429' })
    .mockResolvedValueOnce({ error: 'timeout' }).mockResolvedValue({ round: '1' })
  expect(await collect(read, wait)).toEqual({ round: '1', failures: [{ error: 'HTTP 429' }, { error: 'timeout' }] })
  expect(wait.mock.calls).toEqual([[5000], [20000]])
  const offline = vi.fn().mockResolvedValue({ error: 'offline' })
  expect((await collect(offline, wait)).error).toBe('offline')
  expect(offline).toHaveBeenCalledTimes(3)
})

it('separates missing slots, failed reads, stale rounds, retries and duplicate observations', () => {
  const row = { observed: '2026-12-14T00:00:00Z', updated: '2026-12-13T00:00:00Z',
    round: '18446744073709551996', paused: false, overHeartbeat: true }
  const log = [row, row, { observed: '2026-12-14T00:45:00Z', error: 'timeout', failures: [{ error: 'HTTP 429' }] },
    { ...row, observed: '2026-12-14T01:01:00Z', round: '18446744073709551997', paused: true,
      updated: '2026-12-14T01:00:00Z', overHeartbeat: false }].map(r => JSON.stringify(r)).join('\n')
  const report = summarize(log + '\n{', Date.parse('2026-12-14T01:31:00Z'))
  expect(report).toMatchObject({ damaged: 1, missingSlots: 3, failed: 1, readSuccessPercent: 60,
    limited: 1, timeouts: 1, retries: 1, stale: 2, paused: 1 })
  expect(report.changes.map(r => r.intervalSeconds)).toEqual([null, 90000])
})

it('pins all calls to one block and checks pause, recovery and reorgs', async () => {
  const word = n => BigInt(n).toString(16).padStart(64, '0')
  const block = { number: '0x42', hash: '0x' + word(1), timestamp: '0x4' }
  for (const paused of [1, 0, 2]) {
    const results = ['0x1237', block, '0x' + word(32) + word(11) + Buffer.from('RHSPY / USD').toString('hex'),
      '0x8', '0x' + [1, 75000000000, 1, 2, 1].map(word).join(''), '0x' + word(paused === 1 ? 1 : 0),
      '0x' + [1, paused === 1 ? 1 : 0, 1, 2, 1].map(word).join(''),
      paused === 2 ? { ...block, hash: '0x' + word(2) } : block]
    const request = vi.fn(async (_, { body }) => {
      const { method, params } = JSON.parse(body)
      if (method === 'eth_call') expect(params[1]).toBe(block.number)
      return { ok: true, json: async () => ({ result: results.shift() }) }
    })
    vi.stubGlobal('fetch', request)
    const row = await sample('0x' + 'a'.repeat(40))
    if (paused === 2) expect(row.error).toMatch(/Block changed/)
    else expect(row).toMatchObject({ usd: '750.00000000', sequencerUp: paused === 0, paused: Boolean(paused), overHeartbeat: true })
  }
})
