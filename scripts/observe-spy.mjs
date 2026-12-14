// Read-only observation. No database, wallet, trading decision or credentials.
/* global console */
import { sample } from '../supabase/functions/spy-tick/oracle.mjs'
import process from 'node:process'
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
  if (process.argv.length !== 2) throw Error('用法：node scripts/observe-spy.mjs')
  const row = await collect()
  console.log(JSON.stringify(row))
  if (row.error) process.exitCode = 1
}
