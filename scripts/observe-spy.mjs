// Read-only observation. No database, wallet, trading decision or credentials.
/* global fetch, AbortSignal, console */
import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import process from 'node:process'
import { appendFile, mkdir } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'

const proxy = '0x319724394D3A0e3669269846abE664Cd621f9f6A'
async function rpc(method, params = []) {
  const response = await fetch('https://rpc.mainnet.chain.robinhood.com', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) throw Error('HTTP ' + response.status)
  const { result, error } = await response.json()
  if (!result) throw Error(error?.message ?? 'Missing result')
  return result
}

export async function sample() {
  const start = Date.now()
  const row = { observed: new Date(start).toISOString(), proxy }
  try {
    row.chain = Number(await rpc('eth_chainId'))
    if (row.chain !== 4663) throw Error('Unexpected chain')
    const block = await rpc('eth_getBlockByNumber', ['latest', false])
    if (!/^0x[0-9a-f]{64}$/i.test(block.hash) || !/^0x[0-9a-f]+$/i.test(block.number))
      throw Error('Invalid block')
    row.block = Number(block.number)
    row.hash = block.hash
    row.blockTime = new Date(Number(block.timestamp) * 1000).toISOString()
    const read = data => rpc('eth_call', [{ to: proxy, data }, block.number])
    const name = await read('0x7284e416')
    row.name = Buffer.from(name.slice(130), 'hex').toString().replace(/\0+$/, '')
    row.decimals = Number(await read('0x313ce567'))
    if (row.name !== 'RHSPY / USD' || row.decimals !== 8) throw Error('Unexpected feed')
    const data = await read('0xfeaf968c')
    if (!/^0x[0-9a-f]{320}$/i.test(data)) throw Error('Malformed round')
    const [round, raw, started, updated, answered] = data.slice(2).match(/.{64}/g).map(x => BigInt('0x' + x))
    row.round = String(round)
    row.answer = String(BigInt.asIntN(256, raw))
    row.updated = new Date(Number(updated) * 1000).toISOString()
    row.ageSeconds = Math.floor(Date.now()/1000) - Number(updated)
    if (raw === 0n || raw >= 2n**255n || !round || !updated || started > updated || answered < round || row.ageSeconds < 0)
      throw Error('Invalid round')
    row.usd = String(raw / 100000000n) + '.' + String(raw % 100000000n).padStart(8, '0')
    row.overHeartbeat = row.ageSeconds > 86400
    // oraclePaused() on the token, not the price proxy.
    const paused = await rpc('eth_call', [{
      to: '0x117cc2133c37B721F49dE2A7a74833232B3B4C0C', data: '0x7706ba52',
    }, block.number])
    if (!/^0x0{63}[01]$/i.test(paused)) throw Error('Unknown pause status')
    row.paused = BigInt(paused) === 1n
    const confirmed = await rpc('eth_getBlockByNumber', [block.number, false])
    if (confirmed.hash !== block.hash) throw Error('Block changed during observation')
  } catch (e) {
    row.error = e.message
  }
  row.elapsedMs = Date.now() - start
  return row
}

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
