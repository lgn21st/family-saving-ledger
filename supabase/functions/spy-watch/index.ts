import postgres from 'npm:postgres@3.4.7'
import {
  bounded,
  reference,
  collect,
  ping,
  problem,
  transition,
} from './market.mjs'
import { sample } from '../spy-tick/oracle.mjs'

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
    const [{ health: previous, slot: last } = { health: null, slot: null }] =
      await db`select health,slot from spy_watch.samples order by slot desc limit 1`
    const check = slot % 15 === 0 || !last || Number(last) !== slot - 1
    const [data, oracle] = await Promise.all([
      collect(),
      check ? bounded(() => sample(undefined)) : null,
    ])
    const health = transition(
      Number(last) === slot - 1
        ? previous
        : previous?.down
          ? { down: true }
          : null,
      problem(data, Date.now()),
    )
    if (Date.now() / 60000 >= slot + 1)
      return new Response(null, { status: 504 })
    await db.begin(async (tx) => {
      await tx`insert into spy_watch.samples(slot,data,health)
        values(${slot},${db.json({ ...data, oracle, reference: reference(data, health.reason) })}::jsonb,${db.json(health)}::jsonb)`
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
