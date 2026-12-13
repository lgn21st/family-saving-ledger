import postgres from 'npm:postgres@3.4.7'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { sample } from './oracle.mjs'

export async function handle(request: Request, read = sample) {
  const secret = Deno.env.get('SPY_TICK_SECRET') ?? ''
  const stamp = request.headers.get('x-spy-time') ?? ''
  const supplied = Buffer.from(request.headers.get('x-spy-signature') ?? '')
  const expected = Buffer.from(createHmac('sha256', secret).update('spy-tick:' + stamp).digest('hex'))
  if (
    request.method !== 'POST' || secret.length < 32 || !/^\d{10}$/.test(stamp) ||
    Math.abs(Date.now() / 1000 - Number(stamp)) > 90 ||
    supplied.length !== expected.length || !timingSafeEqual(supplied, expected)
  ) {
    return new Response(null, { status: 403 })
  }
  // No request body or URL parameters participate in pricing or account selection.
  const url = Deno.env.get('SUPABASE_DB_URL')
  if (!url) return new Response(null, { status: 503 })
  const sql = postgres(url, { prepare: false, max: 1, connect_timeout: 5 })
  try {
    const [{ tick }] = await sql`select investment.begin_tick() as tick`
    if (!tick.generation) return Response.json(tick)
    const project = Deno.env.get('SUPABASE_URL')?.match(/^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/)?.[1]
    const [{ config }] = await sql`select to_jsonb(investment.market_config(${project ?? null})) as config`
    const observation = await read(config?.uptime_feed)
    // A changed or expired review while fetching must not authorize this observation.
    const [{ result }] = await sql`select investment.finish_tick(
      ${tick.generation}::bigint, ${sql.json(observation)}::jsonb,
      case when to_jsonb(investment.market_config(${project ?? null})) = ${sql.json(config)}::jsonb
        then ${sql.json(config?.sessions ?? [])}::jsonb else '[]'::jsonb end,
      ${config?.recovery_seconds ?? null}::integer) as result`
    return Response.json({ ...tick, ...result })
  } catch {
    return Response.json({ status: 'tick_failed' }, { status: 503 })
  } finally {
    await sql.end({ timeout: 1 })
  }
}
