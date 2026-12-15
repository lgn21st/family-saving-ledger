import { replay } from './market-replay.mjs'
import { URL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import process from 'node:process'
import { parseArgs } from 'node:util'

const reasons = {
  ok: '正常',
  gift: '赠予未到账',
  tick: '结算停跑',
  calendar: '日历过期',
  missing: '收市未定价',
  closed: '休市',
  dex: '链上核对不足',
  rest: 'REST 异常',
  offline: '行情不可用',
  divergence: '价格偏差',
  critical: '严重异常',
}
const time = (ms) =>
  new Date(ms + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ')
const minute = (slot) => time(slot * 60000)

export function report(r) {
  const l = r.latest
  if (!l) return '# SPY 行情观察报告\n\n生产库暂无样本，请检查采集任务。'
  const expected = r.stop - r.start
  const issues = Object.entries(r.issues ?? {}).map(
    ([k, n]) => (reasons[k] ?? '其他') + ' ' + n + ' 分钟',
  )
  const event = r.last_alarm
  const price =
    l.price && l.age < 300
      ? `，参考价 $${Number(l.price).toFixed(2)}（${l.source === 'rest' ? 'REST' : '双池'}）`
      : ''
  const status =
    l.age >= 300
      ? '采集可能停跑'
      : l.health.down
        ? '告警中'
        : (reasons[l.health.reason] ?? '未知')
  return [
    '# SPY 行情观察报告',
    '',
    `**${status}** · 最新采样 ${time(Date.parse(l.finished))}（新加坡时间，${l.age} 秒前）${price}`,
    '',
    `统计区间 ${minute(r.start)} 至 ${minute(r.stop)}（不含结束分钟）。`,
    '',
    `- 采集 ${r.samples}/${expected} 分钟，缺失 ${expected - r.samples} 分钟。正常 ${r.healthy} 分钟，休市 ${r.closed} 分钟。`,
    `- 异常记录 · ${issues.join('，') || '无'}。`,
    `- 链上核对不足且 REST 正常时，只有 A 池有近期成交 ${r.only_a} 分钟，只有 B 池 ${r.only_b} 分钟。`,
    `- 新增告警 ${r.alarms} 次，处于告警状态 ${r.alarm_minutes} 个采样分钟。`,
    ...(event
      ? [
          `- 最近告警 · ${reasons[event.reason] ?? '其他'}，${minute(event.slot)} 开始，${event.end ? minute(event.end) + ' 恢复' : '尚未恢复'}。`,
        ]
      : []),
    `- 最新心跳 · 服务 ${l.alerts.worker}，行情 ${l.alerts.market}。双心跳未启用 ${r.disabled} 分钟，发送未确认 ${r.unsent} 分钟。`,
    '',
    '近期成交按采样完成前 5 分钟估算。双池异常仅作诊断，sent 仅代表心跳请求成功。',
  ].join('\n')
}

export function query(days, compare = false) {
  if (!/^(?:[1-9]|[1-3][0-9]|4[0-5])$/.test(days))
    throw Error('--days 需为 1 至 45 的整数')
  return readFileSync(
    new URL(
      compare ? './sql/market-replay.sql' : './sql/market-report.sql',
      import.meta.url,
    ),
    'utf8',
  ).replace(':days', days)
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({
      options: {
        replay: { type: 'boolean' },
        days: { type: 'string', default: '7' },
      },
    })
    const sql = query(values.days, values.replay)
    const target = readFileSync('supabase/.temp/project-ref', 'utf8').trim()
    if (!/^[a-z0-9]{20}$/.test(target)) throw Error('请检查项目关联')
    const raw = execFileSync(
      'supabase',
      ['db', 'query', '--remote=' + target, '--read-only', '-o', 'json', sql],
      {
        encoding: 'utf8',
        timeout: 30000,
        maxBuffer: 8 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )
    const result = JSON.parse(raw)
    process.stdout.write(
      (values.replay ? replay : report)(
        (result.rows ?? result)[0],
        Number(values.days),
      ) + '\n',
    )
  } catch (e) {
    process.stderr.write(
      (e.status !== undefined
        ? '查询失败，请检查 Supabase CLI 登录及项目关联。'
        : e.message) + '\n',
    )
    process.exitCode = 1
  }
}
