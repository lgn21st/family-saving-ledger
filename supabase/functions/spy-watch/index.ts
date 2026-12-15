import postgres from 'npm:postgres@3.4.7'
import {
  reference,
  collect,
  ping,
  dailyHealth,
} from './market.mjs'

Deno.serve(async (request) => {
  const slot = Number(request.headers.get('x-watch-slot'))
  const ticket = request.headers.get('x-watch-token') ?? ''
  if (
    request.method !== 'POST' ||
    slot !== Math.floor(Date.now() / 60000) ||
    !/^[a-f0-9]{64}$/.test(ticket)
  )
    return new Response(null, { status: 403 })
  const db = postgres(Deno.env.get('SUPABASE_DB_URL')!, {
    prepare: false,
    max: 1,
    connect_timeout: 5,
  })
  try {
    const claim = await db`delete from spy_watch.tickets where slot=${slot}
      and digest=encode(extensions.digest(${ticket}::text,'sha256'),'hex') returning slot`
    if (!claim.length) return new Response(null, { status: 403 })
    const data = await collect()
    const [{ health: previous, settlement }] = await db`
      select (select health from spy_watch.samples order by slot desc limit 1) health,
        investment.daily_health() settlement`
    const health = dailyHealth(data, Date.now(), settlement)
    if (Date.now() / 60000 >= slot + 1)
      return new Response(null, { status: 504 })
    await db.begin(async (tx) => {
      await tx`insert into spy_watch.samples(slot,data,health)
        values(${slot},${db.json({ ...data, reference: reference(data, health.diagnostic) })}::jsonb,${db.json(health)}::jsonb)`
      if (previous?.down !== health.down || previous?.reason !== health.reason)
        await tx`insert into spy_watch.events(slot,health) values(${slot},${db.json(health)}::jsonb)`
    })
    const [worker, market] = await Promise.all([
      ping(Deno.env.get('SPY_WORKER_URL'), false),
      ping(Deno.env.get('SPY_MARKET_URL'), health.down),
    ])
    await db`update spy_watch.samples set alerts=${db.json({ worker, market })}::jsonb where slot=${slot}`
    return new Response(null, { status: 204 })
  } catch {
    return new Response(null, { status: 503 })
  } finally {
    await db.end({ timeout: 1 })
  }
})
