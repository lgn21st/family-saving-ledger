/* global fetch, AbortSignal, setTimeout, clearTimeout */
const token = '0x117cc2133c37b721f49de2a7a74833232b3b4c0c'
const pools = [
  '0xe1ae6a4c6ccc9f037389a8d50a4f577bde1a9fe01d85d88ecbbd39955ce53288',
  '0xe5923c8a8be481ec89a2ca784a2bbfa4235de6d88f92260fd66b660c4babf907',
]
const swap =
  '0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f'
const hex = (n) => '0x' + n.toString(16)
const gap = (a, b) => Math.abs(a / b - 1)
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function retry(read, sleep = wait) {
  for (const delay of [1000, 3000, 0]) {
    try {
      return await read()
    } catch (error) {
      if (!delay || error.permanent) throw error
      await sleep(delay)
    }
  }
}

async function request(url, body) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(5000),
    redirect: 'error',
    ...(body && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  })
  if (!response.ok)
    throw Object.assign(Error('http_' + response.status), {
      permanent: response.status === 429,
    })
  return response.json()
}

export function restQuote(q, now) {
  if (
    q?.tokenSymbol !== 'SPY' ||
    q.currency !== 'USD' ||
    !q.deployments?.some(
      (d) => d.chainId === 4663 && d.contractAddress.toLowerCase() === token,
    )
  )
    return { error: 'identity' }
  const bid = Number(q.tokenBid),
    ask = Number(q.tokenAsk)
  const age = now - Date.parse(q.generatedAt)
  if (!(
    bid > 0 &&
    ask >= bid &&
    Number.isFinite(ask) &&
    age >= -5000 &&
    age <= 60000 &&
    Number(q.bid) > 0 &&
    Number(q.ask) >= Number(q.bid) &&
    gap(bid / q.bid, ask / q.ask) < 0.000001
  ))
    return { error: 'invalid_quote' }
  return {
    price: (bid + ask) / 2,
    bid,
    ask,
    rawBid: q.bid,
    rawAsk: q.ask,
    generated: q.generatedAt,
    error:
      q.isTradingHalt !== false
        ? 'halt'
        : gap(ask, bid) > 0.002
          ? 'spread'
          : null,
  }
}

async function rpc(method, ...params) {
  const r = await request('https://rpc.mainnet.chain.robinhood.com', {
    jsonrpc: '2.0',
    method,
    params,
    id: 1,
  })
  if (!r.result) throw Error('rpc')
  return r.result
}

async function chain() {
  const block = (h) => rpc('eth_getBlockByNumber', h, false)
  const [head, id] = await Promise.all([block('latest'), rpc('eth_chainId')])
  const age = Date.now() / 1000 - Number(head.timestamp)
  if (Number(id) !== 4663 || !(age >= -5 && age < 60)) return { error: 'chain' }
  const call = async (to, data, count) => {
    const raw = await rpc('eth_call', { to, data }, head.number)
    if (!/^0x[0-9a-f]+$/i.test(raw) || raw.length !== 2 + 64 * count)
      throw Error('abi')
    return raw
      .slice(2)
      .match(/.{64}/g)
      .map((x) => BigInt('0x' + x))
  }
  const [logs, slots, fx, paused] = await Promise.all([
    rpc('eth_getLogs', {
      address: '0x8366a39cc670b4001a1121b8f6a443a643e40951',
      topics: [swap, pools],
      fromBlock: hex(Number(head.number) - 3600),
      toBlock: head.number,
    }),
    Promise.all(
      pools.map((p) =>
        call(
          '0xf3334192d15450cdd385c8b70e03f9a6bd9e673b',
          '0xc815641c' + p.slice(2),
          4,
        ),
      ),
    ),
    call('0x61B7e5650328764B076A108EFF5fa7282a1B9aD2', '0xfeaf968c', 5),
    call(token, '0x7706ba52', 1),
  ])
  const quotes = await Promise.all(
    pools.map(async (p, i) => {
      const last = logs.findLast((x) => !x.removed && x.topics[1] === p)
      const at = last ? Number((await block(last.blockNumber)).timestamp) : null
      return {
        price: 1e12 * (Number(slots[i][0]) / 2 ** 96) ** 2,
        at,
        tx: last?.transactionHash,
        index: last?.logIndex,
      }
    }),
  )
  if ((await block(head.number)).hash !== head.hash) throw Error('reorg')
  return {
    height: Number(head.number),
    hash: head.hash,
    pools: quotes,
    paused: paused[0] !== 0n,
    usd: Number(fx[1]) / 1e8,
    updated: Number(fx[3]),
    valid: fx[0] > 0n && fx[4] >= fx[0],
  }
}

export async function bounded(read) {
  let timer
  try {
    return await Promise.race([
      read(),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve({ error: 'timeout' }), 30000)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function safe(read) {
  try {
    return await bounded(() => retry(read))
  } catch (e) {
    return { error: /^http_\d+$/.test(e.message) ? e.message : 'unavailable' }
  }
}

export async function collect() {
  const [rest, dex] = await Promise.all([
    safe(async () =>
      restQuote(
        (await request('https://api.robinhood.com/rhj/prices/SPY')).quotes?.[0],
        Date.now(),
      ),
    ),
    safe(chain),
  ])
  return { rest, dex }
}

// NYSE core session for monitoring only. Never authorizes a trade.
export function session(date) {
  const local = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/New_York',
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(date)
  const day = local.slice(0, 10),
    time = local.slice(-5)
  if (day < '2026-12-01' || day > '2027-12-31') return 'unknown'
  const early = ['2026-12-24', '2027-11-26'].includes(day)
  const closed = [
    '2026-12-25',
    '2027-01-01',
    '2027-01-18',
    '2027-02-15',
    '2027-03-26',
    '2027-05-31',
    '2027-06-18',
    '2027-07-05',
    '2027-09-06',
    '2027-11-25',
    '2027-12-24',
  ]
  return !closed.includes(day) &&
    ![0, 6].includes(new Date(day).getUTCDay()) &&
    time >= '09:30' &&
    time < (early ? '13:00' : '16:00')
    ? 'open'
    : 'closed'
}

export function problem({ rest, dex }, now) {
  if (rest.error === 'identity' || dex.paused || dex.error === 'chain')
    return 'critical'
  if (rest.error && dex.error) return 'offline'
  const market = session(new Date(now))
  if (market !== 'open') return market === 'closed' ? 'closed' : 'critical'
  const fresh = (t) => t > 0 && now / 1000 - t >= -5 && now / 1000 - t <= 300
  const usable = dex.pools?.filter((p) => p.price > 0 && fresh(p.at)) ?? []
  if (rest.error && !usable.length) return 'offline'
  if (rest.error) return 'rest'
  if (
    !usable.length ||
    !dex.valid ||
    !(dex.updated <= now / 1000 + 5 && now / 1000 - dex.updated <= 86400)
  )
    return 'dex'
  if (!(gap(dex.usd, 1) < 0.01)) return 'critical'
  if (
    usable.some((p) => gap(p.price * dex.usd, rest.price) > 0.005) ||
    (usable.length === 2 && gap(usable[0].price, usable[1].price) > 0.003)
  )
    return 'divergence'
  return usable.length === 2 ? 'ok' : 'dex'
}

export function transition(prev, reason) {
  const good = reason === 'ok' || reason === 'closed'
  const count = prev?.reason === reason ? Math.min(prev.count + 1, 100) : 1
  const bad = good ? 0 : (prev?.bad ?? 0) + 1
  const limit = { critical: 1, offline: 3, rest: 5, dex: 10, divergence: 3 }[
    reason
  ]
  const down = good
    ? Boolean(prev?.down && count < 3)
    : Boolean(prev?.down || count >= limit || bad >= 10)
  return { reason, count, bad, down }
}

export async function ping(url, down) {
  if (!url) return 'disabled'
  if (!/^https:\/\/hc-ping\.com\/[\da-f-]{36}$/i.test(url)) return 'invalid'
  try {
    const r = await fetch(url + (down ? '/fail' : ''), {
      redirect: 'error',
      signal: AbortSignal.timeout(4000),
    })
    return r.ok ? 'sent' : 'failed'
  } catch {
    return 'failed'
  }
}

// Diagnostic estimate only. Never use it to authorize an investment.
export function reference({ rest, dex }, reason) {
  if (['critical', 'offline', 'divergence', 'closed'].includes(reason))
    return null
  if (!rest.error) return { source: 'rest', usd: rest.price }
  if (!dex.valid || !(gap(dex.usd, 1) < 0.01)) return null
  const [a, b] = dex.pools
  const now = Date.now() / 1000
  if (!(
    now >= dex.updated &&
    now - dex.updated <= 86400 &&
    [a, b].every((p) => p.at <= now && now - p.at <= 300 && p.price > 0) &&
    gap(a.price, b.price) <= 0.003
  ))
    return null
  return { source: 'pools', usd: ((a.price + b.price) * dex.usd) / 2 }
}
