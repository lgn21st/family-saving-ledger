import { it, expect, vi } from 'vitest'
import { mkdtempSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { manage } from './spy-manage.mjs'

it('keeps the same request after a failed submission and rechecks the amount', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'spy-retry-'))
  const actor = '00000000-0000-0000-0000-000000000001'
  const child = '00000000-0000-0000-0000-000000000002'
  const account = '00000000-0000-0000-0000-000000000003'
  const status = {
    state: 'active', parents: [{ id: actor, name: '家长' }], children: [{ id: child, name: '小雨' }],
    accounts: [{ id: account, name: '零用钱', child, currency: 'SGD' }],
    positions: [{ child_id: child, period: 1 }], clearanceUntil: '2027-01-01',
  }
  const writes = []
  const open = production => {
    expect(production).toBe(true)
    return { target: 'aaaaaaaaaaaaaaaaaaaa', query(statement, write) {
      if (statement.includes('admin_status')) return status
      if (statement.includes('get_account_balance')) return [{ id: account, balance: 100 }]
      if (statement.includes('receipt')) return null
      expect(write).toBe(true)
      writes.push(statement)
      if (writes.length === 1) throw Error('offline')
      return { transaction: 'ok', kind: 'contribution', local: 100, usd: 77 }
    } }
  }
  const print = vi.fn()
  const run = (...answers) => manage([], () => answers.shift(), print, open, dir)
  await expect(run('1', '2', '1', '1', '1', '101')).rejects.toThrow('余额不足')
  await expect(run('1', '2', '1', '1', '1', '100', '77', 'y')).rejects.toThrow('offline')
  await expect(run('1', '5', 'RETRY', '')).rejects.toThrow('已取消')
  await run('1', '5', 'RETRY', 'y')
  expect(writes).toHaveLength(2)
  expect(writes[1]).toEqual(writes[0])
  expect(writes[1]).toContain("'contribution',100,77,")
  rmdirSync(dir)
})

it('confirms cash-only repayment once, without a live quote or a PREVIEW prompt', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'spy-cash-'))
  const actor = '00000000-0000-0000-0000-000000000001'
  const child = '00000000-0000-0000-0000-000000000002'
  const account = '00000000-0000-0000-0000-000000000003'
  const status = {
    state: 'active', parents: [{ id: actor, name: '家长' }], children: [{ id: child, name: '小雨' }],
    accounts: [{ id: account, name: '零用钱', child, currency: 'SGD' }],
    positions: [{ child_id: child, period: 1, shares: '0', pending_usd: 5, value_usd: null }],
    clearanceUntil: '2028-01-01', uptimeFeed: null,
  }
  let writes = 0
  const open = () => ({ target: 'aaaaaaaaaaaaaaaaaaaa', query(statement) {
    if (statement.includes('admin_status')) return status
    if (statement.includes('get_account_balance')) return [{ id: account, balance: 0 }]
    if (statement.includes('receipt')) return null
    expect(statement).toContain("'payout',7,null,")
    return ++writes === 1 ? { usd: 5, pending: 5, shares: null } :
      { transaction: 'ok', kind: 'payout', period: 1, usd: 5, local: 7, currency: 'SGD' }
  } })
  const answers = ['1','3','1','1','1','7','y']
  const print = vi.fn()
  await manage([], () => answers.shift(), print, open, dir, () => { throw Error('Unexpected live quote') })
  expect(print).toHaveBeenCalledWith(expect.stringContaining('无需报价'))
  expect(writes).toBe(2)
  rmdirSync(dir)
})
