import { strict as assert } from 'node:assert'
import { createHmac } from 'node:crypto'
import postgres from 'npm:postgres@3.4.7'
import { handle } from '../supabase/functions/spy-tick/handler.ts'

const [db] = Deno.args
if (!/^spy_test_[a-f0-9]{32}$/.test(db)) throw Error('Expected disposable database')
const url = 'postgres://postgres:postgres@127.0.0.1:54322/' + db
const sql = postgres(url, { prepare: false })
const secret = crypto.randomUUID()
Deno.env.set('SUPABASE_DB_URL', url)
Deno.env.set('SPY_TICK_SECRET', secret)
Deno.env.set('SUPABASE_URL', 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co')
const server = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen() {} }, (req) => handle(req))
function headers(token: string, time = String(Math.floor(Date.now() / 1000))) {
  return {
    'x-spy-time': time,
    'x-spy-signature': createHmac('sha256', token).update('spy-tick:' + time).digest('hex'),
  }
}
const post = (token: string, time?: string) =>
  fetch('http://127.0.0.1:' + server.addr.port, {
    method: 'POST',
    headers: headers(token, time),
    body: JSON.stringify({ answer: 1, sequencerUp: true }),
  })
try {
  const [target] =
    await sql`select current_database() as name, (select count(*)::int from app_users) as children`
  assert.equal(target.name, db)
  assert.equal(target.children, 2)
  assert.equal((await post(secret, '1000000000')).status, 403)
  const denied = await post('wrong')
  assert.equal(denied.status, 403)
  await denied.body?.cancel()
  assert.equal((await (await post(secret)).json()).status, 'inactive')
  await sql`select investment.change_plan('enable')`
  // Simulate a missed day without replacing either the database or the oracle clock.
  await sql`delete from investment_entries`
  await sql`update investment_accounts set opened_at = clock_timestamp() - interval '1 day'`
  const result = await (await post(secret)).json()
  console.log('真实 RPC · 隔离数据库', result)
  assert.ok(['paused_or_unknown', 'session_unverified', 'stale', 'closed'].includes(result.status))
  const [row] = await sql`select count(*)::int as pending from investment_entries where shares is null`
  assert.ok(row.pending === 2 || row.pending === 4)
  assert.equal(result.gifts, row.pending)
  assert.equal((await sql`select * from investment_quotes`).length, 0)

  const repeat = await (await post(secret)).json()
  assert.equal(repeat.filled, 0)
  assert.equal(repeat.gifts, 0)
  assert.equal((await sql`select * from investment_quotes`).length, 0)

  // The same handler with an offline, verified fixture. Only the scratch DB clock changes.
  await sql`create or replace function investment.settlement_time() returns timestamptz
    language sql volatile set search_path='' as $$select '2027-01-11T01:00:00Z'::timestamptz$$`
  await sql`do $$begin
    execute replace(pg_get_functiondef('investment.book_gifts()'::regprocedure),'clock_timestamp()', 'investment.settlement_time()');
  end $$`
  await sql`update investment_accounts set opened_at='2027-01-11T00:00:00Z'`
  await sql`delete from investment_entries`
  await sql`insert into investment.clearance(project,reviewed_at,valid_until,uptime_feed,sessions,recovery_seconds)
    values('aaaaaaaaaaaaaaaaaaaa','2027-01-01','2027-01-12','0x'||repeat('a',40),
    '[["2027-01-10T23:00:00Z","2027-01-11T02:00:00Z"]]',3600)`
  await sql`do $$begin
    execute replace(pg_get_functiondef('investment.market_config(text)'::regprocedure),'clock_timestamp()', 'investment.settlement_time()');
  end $$`
  const mock = async () => ({
    chain: 4663,
    name: 'RHSPY / USD',
    proxy: '0x319724394D3A0e3669269846abE664Cd621f9f6A',
    round: '18446744073709551996',
    answer: '75000000000',
    block: 123,
    decimals: 8,
    observed: '2027-01-11T01:00:00Z',
    updated: '2027-01-11T01:00:00Z',
    blockTime: '2027-01-11T01:00:00Z',
    paused: false,
    sequencerUp: true,
    sequencerSince: '2027-01-10T00:00:00Z',
    elapsedMs: 0,
  })
  const request = () => new Request('http://localhost', { method: 'POST', headers: headers(secret) })
  const interrupted = await handle(request(), async () => {
    throw Error('simulated interruption')
  })
  assert.equal(interrupted.status, 503)
  const [pending] = await sql`select count(*)::int as n from investment_entries where shares is null`
  assert.equal(pending.n, 2)
  const rotated = await handle(request(), async () => {
    await sql`update investment.clearance set recovery_seconds=7200`
    return mock()
  })
  assert.equal((await rotated.json()).status, 'session_unverified')
  const paused = await handle(request(), async () => {
    await sql`select investment.change_plan('pause')`
    await sql`select investment.change_plan('resume')`
    return mock()
  })
  assert.equal((await paused.json()).status, 'inactive')
  assert.equal((await sql`select * from investment_quotes`).length, 0)
  for (const filled of [2, 0]) {
    const tick = await (await handle(request(), mock)).json()
    assert.equal(tick.status, 'accepted')
    assert.equal(tick.filled, filled)
  }
  console.log('固定报价 · 双人各成交一次，重放零新增')
} finally {
  await server.shutdown()
  await sql.end()
}
