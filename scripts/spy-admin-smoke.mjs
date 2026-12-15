import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { manage } from './spy-manage.mjs'
import { admin } from './spy-admin.mjs'

export async function testAdmin(sql) {
  // Run every statement in a disposable fixture with a deterministic family day.
  const actor = '00000000-0000-0000-0000-000000000001'
  const child = '00000000-0000-0000-0000-000000000002'
  const account = randomUUID()
  const request = randomUUID()
  const payout = randomUUID()
  let now = '2027-01-11T01:00:00Z'
  const run = (statement) => sql(`set simulation.instant='${now}'; ${statement}`)
  const open = (prod) => ({
    target: prod ? 'aaaaaaaaaaaaaaaaaaaa' : 'local',
    query: (statement) => JSON.parse(run('select ' + statement) || 'null'),
  })
  const execute = (command, flags = [], ask = () => true, read = () => assert.fail('unexpected RPC')) =>
    admin([command, '--dev', ...flags], open, ask, read, () => {})
  const args = [
    '--actor',
    actor,
    '--child',
    child,
    '--account',
    account,
    '--amount',
    '40',
    '--request',
    request,
  ]
  const buy = [...args, '--usd', '30']
  const sell = [...args.slice(0, 6), '--amount', '280', '--request', payout]
  assert.equal((await execute('status')).计划.state, 'disabled')
  await assert.rejects(
    admin(['enable', '--production'], open, () => assert.fail(), undefined, () => {}),
    /未就绪/,
  )
  await assert.rejects(execute('enable', [], () => false), /已取消/)
  const first = await execute('enable')
  assert.equal(first.state, 'active')
  assert.equal((await execute('enable')).首次启用, first.enabled_at)
  run(`insert into accounts(id,name,currency,owner_child_id,created_by)
    values('${account}','模拟储蓄','SGD','${child}','${actor}');
    select apply_transaction('${account}','deposit',40,'模拟','${actor}',gen_random_uuid());`)
  await assert.rejects(execute('contribute', buy, () => false), /已取消/)
  assert.equal(Number(run(`select get_account_balance('${account}')`)), 40)
  const dir = mkdtempSync(join(tmpdir(), 'spy-menu-'))
  const output = []
  const menu = (answers, feed, connection = open) => manage(['--dev'], () => {
    assert.ok(answers.length, 'Unexpected prompt')
    return answers.shift()
  }, line => output.push(line), connection, dir, feed)
  const choices = (await execute('status')).储蓄账户.filter(a => a.child === child)
  const index = String(choices.findIndex(a => a.id === account) + 1)
  const input = ['2', '1', '1', index, '40', '30']
  await assert.rejects(menu([...input, '']), /已取消/)
  const interrupted = prod => {
    const db = open(prod)
    return { ...db, query(statement, write) {
      const result = db.query(statement)
      if (write) throw Error('response lost')
      return result
    } }
  }
  await assert.rejects(menu([...input, 'y'], undefined, interrupted), /response lost/)
  await assert.rejects(menu(['2']), /核对上次请求/)
  await menu(['5'])
  assert.match(output.at(-1), /追加投资.*40 SGD.*30.00 USD/)
  buy[buy.indexOf('--request') + 1] = output.at(-1).split(' ').at(-1)
  const debit = await execute('contribute', buy)
  assert.equal(debit.usd, 30)
  assert.equal((await execute('pause')).state, 'paused')
  assert.deepEqual(await execute('contribute', buy), debit)
  await assert.rejects(execute('contribute', [...buy.slice(0, -1), '31']), /不同操作/)
  now = '2027-01-12T01:00:00Z'
  assert.equal((await execute('resume')).state, 'active')
  assert.equal((await execute('status')).待投USD, 50)
  await assert.rejects(execute('withdraw', sell), /未就绪/)
  run(`insert into investment.clearance(project,reviewed_at,valid_until,uptime_feed,sessions,recovery_seconds)
    values('local','2027-01-01','2027-01-13','0x'||repeat('a',40),
      '[["2027-01-11T23:00:00Z","2027-01-12T22:00:00Z"]]',3600)`)
  let calls = 0
  const read = () => ({
    chain: 4663,
    name: 'RHSPY / USD',
    proxy: '0x319724394d3a0e3669269846abe664cd621f9f6a',
    round: '18446744073709551996',
    answer: '75000000000',
    block: 123,
    decimals: 8,
    observed: ++calls === 1 ? '2027-01-12T00:59:59Z' : now,
    updated: '2027-01-12T00:59:00Z',
    blockTime: '2027-01-12T00:59:58Z',
    paused: false,
    sequencerUp: true,
    sequencerSince: '2027-01-10T00:00:00Z',
  })
  await assert.rejects(execute('withdraw', sell, () => false), /已取消/)
  // A round change after preview must not pay out. Retry with the same request.
  const changed = () => {
    const quote = read()
    if (calls === 2) quote.round = '18446744073709551997'
    return quote
  }
  await assert.rejects(execute('withdraw', sell, () => true, changed), /Preview changed/)
  assert.equal(Number(run(`select get_account_balance('${account}')`)), 0)
  calls = 0
  await menu(['3', '1', '1', index, '280', 'PREVIEW', 'y'], read)
  assert.match(output.at(-1), /全部转回.*280 SGD.*40.00 USD/)
  const savedPayout = output.at(-1).split(' ').at(-1)
  sell[sell.indexOf('--request') + 1] = savedPayout
  const credit = await execute('withdraw', sell)
  await menu(['4'])
  assert.match(output.at(-2), /全部转回/)
  assert.match(output.at(-1), /追加投资/)
  rmdirSync(dir)
  assert.equal(calls, 2)
  assert.equal(credit.usd, 40)
  assert.deepEqual(await execute('withdraw', sell), credit)
  assert.deepEqual(await execute('receipt', ['--actor', actor, '--request', savedPayout]), credit)
  assert.equal(Number(run(`select get_account_balance('${account}')`)), 280)
  assert.equal((await execute('status')).持仓[0].period, 2)
  const cards = JSON.parse(run(`select jsonb_agg(read_investment_history('${actor}',id) order by id)
    from app_users where role='child'`))
  assert.equal(cards[0].movements.length, 2)
  assert.equal(cards[0].value, null)
  assert.equal(cards[1].family, 10)
  assert.equal(cards[1].movements.length, 0)
  return cards
}
