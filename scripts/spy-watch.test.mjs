import { it, expect, vi, afterEach } from 'vitest'
import {
  retry,
  ping,
  dailyHealth,
  session,
  problem,
  restQuote,
} from '../supabase/functions/spy-watch/market.mjs'

afterEach(() => vi.unstubAllGlobals())

it('handles NY holidays, half days, DST and expired calendar', () => {
  for (const [time, status] of [
    ['2026-12-24T17:59Z', 'open'],
    ['2026-12-24T18:00Z', 'closed'],
    ['2026-12-25T16:00Z', 'closed'],
    ['2027-07-06T13:30Z', 'open'],
    ['2027-01-01T16:00Z', 'closed'],
    ['2028-01-01T16:00Z', 'unknown'],
  ])
    expect(session(new Date(time))).toBe(status)
})

it('rejects stale REST, stale swaps and price divergence', () => {
  const now = Date.parse('2026-12-14T16:00Z')
  const q = {
    tokenSymbol: 'SPY',
    currency: 'USD',
    deployments: [
      {
        chainId: 4663,
        contractAddress: '0x117cc2133c37b721f49de2a7a74833232b3b4c0c',
      },
    ],
    generatedAt: new Date(now).toISOString(),
    bid: 699,
    ask: 700,
    tokenBid: 699,
    tokenAsk: 700,
    isTradingHalt: false,
  }
  const rest = restQuote(q, now)
  expect(restQuote(q, now + 61000).error).toBeTruthy()
  const pool = { price: 700, at: now / 1000 }
  const dex = {
    pools: [pool, { ...pool }],
    valid: true,
    usd: 1,
    updated: now / 1000,
  }
  expect(problem({ rest, dex }, now)).toBe('ok')
  expect(problem({ rest, dex }, now + 301000)).toBe('dex')
  pool.price = 690
  expect(problem({ rest, dex }, now)).toBe('divergence')
})

it('keeps diagnostics separate from daily settlement alarms', async () => {
  const fn = vi.fn().mockRejectedValueOnce(Error()).mockResolvedValue(4)
  expect(await retry(fn, vi.fn())).toBe(4)
  const data = { rest: { error: 'halt' }, dex: { error: 'chain' } }
  for (const reason of ['ok', 'closed', 'tick', 'gift', 'missing', 'calendar']) {
    const health = dailyHealth(data, Date.now(), reason)
    expect(health.diagnostic).toBe('critical')
    expect(health.down).toBe(!['ok','closed'].includes(reason))
  }
})

it('reports down and recovery without redirecting or leaking missing credentials', async () => {
  const fetch = vi.fn().mockResolvedValue({ ok: true })
  vi.stubGlobal('fetch', fetch)
  expect(await ping(undefined, true)).toBe('disabled')
  expect(await ping('https://example.org', true)).toBe('invalid')
  expect(fetch).not.toHaveBeenCalled()
  const url = 'https://hc-ping.com/00000000-0000-0000-0000-000000000000'
  await ping(url, true)
  await ping(url, false)
  expect(fetch.mock.calls.map((a) => a[0])).toEqual([url + '/fail', url])
})

it('allows a diagnostic fallback only with two fresh aligned pools and USDG', async () => {
  const { reference } =
    await import('../supabase/functions/spy-watch/market.mjs')
  const at = Math.floor(Date.now() / 1000)
  const data = {
    rest: { error: 'timeout' },
    dex: {
      valid: true,
      updated: at,
      usd: 1,
      pools: [
        { at, price: 700 },
        { at, price: 701 },
      ],
    },
  }
  expect(reference(data, 'rest')).toEqual({ source: 'pools', usd: 700.5 })
  data.dex.pools[1].at -= 301
  expect(reference(data, 'rest')).toBeNull()
})
