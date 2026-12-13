/* global fetch, AbortSignal */
import { Buffer } from 'node:buffer'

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

export async function sample(sequencer) {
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
    if (sequencer) {
      if (!/^0x[0-9a-f]{40}$/i.test(sequencer)) throw Error('Invalid uptime feed')
      const status = await rpc('eth_call', [{ to: sequencer, data: '0xfeaf968c' }, block.number])
      if (!/^0x[0-9a-f]{320}$/i.test(status)) throw Error('Invalid uptime round')
      const [id, answer, since, updatedAt, answeredIn] = status.slice(2).match(/.{64}/g).map(x => BigInt('0x' + x))
      if (!id || answer > 1n || !since || since > updatedAt || updatedAt > BigInt(block.timestamp) || answeredIn < id)
        throw Error('Invalid uptime state')
      row.sequencerUp = answer === 0n
      row.sequencerSince = new Date(Number(since) * 1000).toISOString()
    }
    const confirmed = await rpc('eth_getBlockByNumber', [block.number, false])
    if (confirmed.hash !== block.hash) throw Error('Block changed during observation')
  } catch (e) {
    row.error = e.message
  }
  row.elapsedMs = Date.now() - start
  return row
}
