import { session } from '../supabase/functions/spy-watch/market.mjs'

const ny = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/New_York',
  dateStyle: 'short',
  timeStyle: 'short',
})
const label = (slot) => ny.format(slot * 60000)
const minute = (slot) => label(slot).slice(-5)

// New York has already switched offsets by the morning of a trading day.
export function replay({ first_slot, stop, minutes }, days) {
  if (first_slot == null) return '暂无采集样本。'
  const start = Math.max(first_slot, stop - days * 1440)
  const slots = new Map(minutes.map(([slot, ...sample]) => [slot, sample]))
  const rows = []
  let partial = 0,
    blocked = 0,
    failures = 0,
    unknown = 0
  const since = [null, null, null]
  const counts = [0, 0, 0],
    waits = [0, 0, 0]
  for (
    let noon = Math.floor(start / 1440) * 1440 + 17 * 60;
    noon < stop + 1440;
    noon += 1440
  ) {
    const open = noon - (Number(minute(noon).slice(0, 2)) * 60 - 570)
    if (open >= stop) break
    const status = session(new Date(open * 60000))
    if (status === 'unknown') {
      unknown++
      continue
    }
    if (status !== 'open') continue
    const close =
      open + (session(new Date((open + 270) * 60000)) === 'open' ? 390 : 210)
    if (close <= start) continue
    const full = open >= start && close <= stop
    const picks = [null, null, null]
    let missing = 0,
      dex = 0
    for (
      let slot = Math.max(open, start);
      slot < Math.min(close, stop);
      slot++
    ) {
      const sample = slots.get(slot)
      if (!sample) {
        missing++
        continue
      }
      const [price, stamp, reason] = sample
      if (!(price > 0 && stamp >= open * 60)) continue
      const quote = { slot, price }
      if (reason === 'pass') picks[0] ??= quote
      if (stamp < (open + 30) * 60 || slot < open + 30) continue
      if (reason === 'pass') picks[1] ??= quote
      if (reason === 'dex') dex++
      picks[2] ??= quote
    }
    blocked += dex
    if (!full) partial++
    else {
      if (!picks[2]) failures++
      picks.forEach((q, i) => {
        since[i] ??= open + (i ? 30 : 0)
        if (q) {
          counts[i]++
          waits[i] = Math.max(waits[i], q.slot - since[i])
          since[i] = null
        }
      })
    }
    const display = (q) =>
      q ? minute(q.slot) + ' / ' + q.price.toFixed(4) : '—'
    const diff = (a, b) => (a && b ? (b.price - a.price).toFixed(4) : '—')
    rows.push(
      '| ' +
        [
          label(open).slice(0, 10) + (full ? '' : '（片段）'),
          missing,
          ...picks.map(display),
          full ? diff(picks[0], picks[1]) : '—',
          full ? diff(picks[1], picks[2]) : '—',
          dex,
        ].join(' | ') +
        ' |',
    )
  }
  const total = rows.length - partial
  return [
    '# SPY 每日参考价回放',
    '',
    '纽约时间 · 每份美元。A 为开盘起双池，B 为 10:00 起双池，C 为 10:00 起仅参考价。均取首次合格样本。',
    '',
    '| 日期 | 缺分钟 | A | B | C | B−A | C−B | 仅链上核对不足分钟 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
    '覆盖完整时段 ' +
      total +
      ' 天，片段 ' +
      partial +
      ' 天，日历未知 ' +
      unknown +
      ' 天。10:00 后参考价合格但链上核对不足 ' +
      blocked +
      ' 分钟（含片段）。',
    total
      ? 'A、B、C 可定价天数分别为 ' +
        counts.join(' / ') +
        '，已定价最长等待（含跨日，分钟）分别为 ' +
        waits.map((n, i) => (counts[i] ? n : '—')).join(' / ') +
        '。C 整场无价需核查 ' +
        failures +
        ' 天。'
      : '缺少完整交易时段，暂不比较定价结果。',
    ...(since.some((x) => x !== null)
      ? [
          '截至窗口末仍在等待（分钟） ' +
            since.map((x) => (x === null ? '—' : stop - x)).join(' / ') +
            '。',
        ]
      : []),
    '片段仅列观察值。缺采样按不可用处理。回放估算报价机会，不代表实际成交或清仓。',
  ].join('\n')
}
