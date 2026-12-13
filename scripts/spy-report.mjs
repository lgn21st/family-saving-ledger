import { readFile } from 'node:fs/promises'
import { argv, stdout } from 'node:process'

const interval = 900000
const iso = time => new Date(time).toISOString()

export function summarize(log, now = Date.now()) {
  const rows = []
  let damaged = 0
  for (const line of log.split('\n')) {
    if (!line.trim()) continue
    try {
      const row = JSON.parse(line)
      if (!Number.isFinite(Date.parse(row.observed))) throw Error()
      rows.push(row)
    } catch { damaged++ }
  }
  rows.sort((a, b) => Date.parse(a.observed) - Date.parse(b.observed))
  if (!rows.length) return { samples: 0, damaged }
  const slots = new Set(rows.map(row => Math.floor(Date.parse(row.observed) / interval)))
  const gaps = []
  // Allow a complete slot for a slow request. Never invent samples after wake.
  for (let slot = Math.min(...slots); slot < Math.floor(now / interval); slot++) {
    if (slots.has(slot)) continue
    const last = gaps.at(-1)
    if (last?.until === iso(slot * interval)) {
      last.until = iso((slot + 1) * interval)
      last.count++
    } else gaps.push({ from: iso(slot * interval), until: iso((slot + 1) * interval), count: 1 })
  }
  const errors = rows.flatMap(r => [...(r.failures ?? []), ...(r.error ? [r] : [])])
  const complete = rows.filter(r => !r.error && typeof r.paused === 'boolean' && r.round && r.updated)
  const changes = []
  let previous
  for (const row of complete) {
    if (row.round === previous?.round) continue
    changes.push({ round: row.round, usd: row.usd, updated: row.updated, firstSeen: row.observed,
      ageSeconds: row.ageSeconds, intervalSeconds: previous ?
        (Date.parse(row.updated) - Date.parse(previous.updated)) / 1000 : null })
    previous = row
  }
  const failed = rows.filter(r => r.error).length
  const retries = errors.length - failed
  return {
    samples: rows.length, damaged, first: rows[0].observed, latest: rows.at(-1).observed,
    complete: complete.length, failed,
    readSuccessPercent: +(100 * (rows.length - failed) / (rows.length + retries)).toFixed(2),
    retries,
    timeouts: errors.filter(r => /timeout|timed out/i.test(r.error)).length,
    limited: errors.filter(r => /429|rate limit/i.test(r.error)).length,
    paused: complete.filter(r => r.paused).length, stale: complete.filter(r => r.overHeartbeat).length,
    missingSlots: gaps.reduce((n, g) => n + g.count, 0), gaps, changes,
  }
}

if (import.meta.main) {
  const log = await readFile('.local-spy/observations.jsonl', 'utf8')
  const end = argv[2] ? Date.parse(argv[2]) : Date.now()
  if (!Number.isFinite(end)) throw Error('需要 ISO 截止时间')
  stdout.write(JSON.stringify(summarize(log, Math.min(Date.now(), end)), null, 2) + '\n')
}
