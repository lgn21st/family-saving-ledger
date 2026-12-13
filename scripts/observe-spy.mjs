// Read-only observation. No database, wallet, trading decision or credentials.
/* global console */
import { sample } from '../supabase/functions/spy-tick/oracle.mjs'
import { execFileSync } from 'node:child_process'
import process from 'node:process'
import { appendFile, mkdir } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'

export async function collect(read = sample, wait = sleep) {
  const failures = []
  for (const delay of [0, 5000, 20000]) {
    if (delay) await wait(delay)
    const row = await read()
    if (!row.error || delay === 20000) return { ...row, failures }
    failures.push({ observed: row.observed, error: row.error })
  }
}

if (import.meta.main) {
  const [mode, end] = process.argv.slice(2)
  if (!mode) console.log(JSON.stringify(await collect()))
  else if (mode === 'record' && Number.isFinite(Date.parse(end))) {
    const until = Date.parse(end)
    if (Date.now() < until) {
      await mkdir('.local-spy', { recursive: true })
      const row = await collect()
      if (Date.parse(row.observed) < until)
        await appendFile('.local-spy/observations.jsonl', JSON.stringify(row) + '\n')
      if (row.error) process.exitCode = 1
    } else if (process.env.XPC_SERVICE_NAME === 'local.homebank.spy-observer') {
      execFileSync('/bin/bash', ['scripts/spy-agent.sh', 'stop'])
    }
  } else throw Error('用法：node scripts/observe-spy.mjs [record ISO截止时间]')
}
