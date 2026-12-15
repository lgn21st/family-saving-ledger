import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import process from 'node:process'
import { createInterface } from 'node:readline/promises'
import { admin, connect, money, reportError } from './spy-admin.mjs'

const safe = (s) => JSON.stringify(String(s)).slice(1, -1).replace(/[\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, '')
const usd = (v) => v == null ? '暂无估值' : Number(v).toFixed(2) + ' USD'
const receipt = (r) => `${r.kind === 'payout' ? '全部转回' : '追加投资'} · 第 ${r.period} 期 · ${r.local} ${safe(r.currency)} · ${usd(r.usd)} · 请求 ${safe(r.request)}`

export async function manage(args, question, print = s => process.stdout.write(s + "\n"), open = connect, dir = '.local-spy', read) {
  if (args.length > 1 || (args.length && !['--production', '--dev'].includes(args[0])))
    throw Error('用法：pnpm investment:manage [--production | --dev]')
  const ask = async (prompt) => (await question(prompt + ' ')).trim()
  async function choose(title, items, label = String) {
    if (!items.length) throw Error('没有可用选项 · ' + title)
    print(title)
    items.forEach((item, i) => print(`${i + 1}. ${label(item)}`))
    const n = await ask('输入序号，回车取消')
    if (!/^[1-9]\d*$/.test(n) || !items[Number(n) - 1]) throw Error('已取消')
    return items[Number(n) - 1]
  }
  const env = args[0] ?? await choose('选择环境', ['--production', '--dev'], e => e === '--production' ? '生产库' : '开发库')
  const db = open(env === '--production')
  const { target, query } = db
  print(`Home Bank · ${env === '--production' ? '生产库' : '开发库'} · ${target}`)
  const file = `${dir}/pending-${target}.json`
  const status = await admin(['status', env], () => db, undefined, read, () => {})
  const { 计划: plan, 持仓: positions } = status
  const position = id => positions.find(p => p.child_id === id)
  const name = item => safe(item.name) + ' · ' + item.id.slice(-6)
  const summary = c => {
    const p = position(c.id)
    return p ? `${name(c)} · 第 ${p.period} 期 · 已投 ${usd(p.invested_usd)} · 待投 ${usd(p.pending_usd)} · 可转回 ${usd(p.value_usd == null && Number(p.shares) > 0 ? null : Number(p.value_usd) + Number(p.pending_usd))} · 报价 ${safe(p.published_at ?? '无')}` : name(c) + ' · 尚未开户'
  }
  print(`计划${plan.frozen ? '已冻结' : plan.state === 'active' ? '运行中' : '未运行'}`)
  const loadRequest = () => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
  const pending = loadRequest()
  const clear = request => {
    if (loadRequest()?.request === request) unlinkSync(file)
  }
  if (pending) print('有未核实的请求，选择第 5 项查回执或按原请求重试。')
  const [action] = await choose('选择操作', [
    ['status', '查看投资账户'], ['contribute', '追加投资'], ['withdraw', '全额清仓'],
    ['history', '查询历史回执'], ...(pending ? [['retry', '核对上次请求']] : []),
  ], item => item[1])
  if (action === 'status') return plan.children.forEach(c => print(summary(c)))
  if (action === 'history') {
    const rows = query(`(select coalesce(jsonb_agg(
      investment.receipt(t.created_by,t.request_id) || jsonb_build_object(
        'time',t.created_at,'parent',p.name,'name',c.name,'savings',a.name)
      order by t.created_at desc), '[]')
      from public.transactions t join public.investment_entries e on e.transaction_id=t.id
      join public.accounts a on a.id=t.account_id join public.app_users p on p.id=t.created_by
      join public.app_users c on c.id=e.child_id)`)
    if (!rows.length) print('暂无回执')
    for (const r of rows) print(`${safe(r.time)} · ${safe(r.parent)} → ${safe(r.name)} · ${safe(r.savings)} · ${receipt(r)}`)
    return
  }
  const retry = action === 'retry'
  if (pending && !retry) throw Error('请先核对上次请求，避免重复记账')
  if (retry) {
    const saved = await admin(['receipt', env, '--actor', pending.actor, '--request', pending.request], () => db, undefined, read, () => {})
    if (saved.transaction) {
      print(receipt(saved))
      clear(pending.request)
      return
    }
    print('未找到回执 · 请求 ' + safe(pending.request))
    const next = await ask('回车保留，输入 RETRY 按原金额重试，确认原操作已失败后可输入 CLEAR 清除本地记录')
    if (next === 'CLEAR') {
      clear(pending.request)
      return print('已清除本地请求记录，未改动账本。')
    }
    if (next !== 'RETRY') return
  }
  if (plan.frozen || plan.state !== 'active') throw Error('计划未运行或副本已冻结')
  const amount = async title => {
    const v = await ask(title)
    if (!money.test(v) || Number(v) <= 0) throw Error('金额须为正，最多两位小数，已取消')
    return v
  }
  let op = pending
  if (!retry) {
    const parent = await choose('选择家长', plan.parents ?? [], name)
    const child = await choose('选择孩子', plan.children, name)
    print(summary(child))
    const accounts = query(`(select coalesce(jsonb_agg(jsonb_build_object('id',id,'balance',public.get_account_balance(id))), '[]')
      from public.accounts where is_active)`)
    const account = await choose('选择孩子的储蓄账户', status.储蓄账户.filter(a => a.child === child.id),
      a => `${name(a)} · ${accounts.find(b => b.id === a.id)?.balance ?? '未知'} ${safe(a.currency)}`)
    const buy = action === 'contribute'
    const local = await amount(`${buy ? '扣款' : '全额转回到账'}金额（${safe(account.currency)}）`)
    if (buy && Number(local) > accounts.find(b => b.id === account.id)?.balance) throw Error('储蓄余额不足')
    op = { command: action, actor: parent.id, child: child.id, account: account.id, currency: account.currency,
      period: position(child.id)?.period, amount: local, request: randomUUID() }
    if (buy) op.usd = await amount('换算后的投资金额（USD）')
  }
  const parent = plan.parents?.find(p => p.id === op.actor)
  const child = plan.children.find(c => c.id === op.child)
  const account = status.储蓄账户.find(a => a.id === op.account && a.child === op.child)
  if (!parent || !child || !account || account.currency !== op.currency || position(op.child)?.period !== op.period)
    throw Error('账户或期号已变化，请核查历史回执')
  const buy = op.command === 'contribute'
  if (!buy && op.command !== 'withdraw') throw Error('请求类型无效')
  const flags = ['--actor', op.actor, '--child', op.child, '--account', op.account,
    '--amount', op.amount, '--request', op.request, ...(buy ? ['--usd', op.usd] : [])]
  const preview = data => {
    if (!data.操作) return
    if (data.期号 !== undefined && data.期号 !== op.period || data.账户.currency !== op.currency ||
      data.账户.name !== account.name || data.孩子.name !== child.name) throw Error('账户已变化，请重新核对')
    print(`${name(parent)} → ${name(child)} · ${name(account)} · ${buy ? '扣款' : '到账'} ${op.amount} ${safe(op.currency)}`)
    if (!data.期号) return print('预览会结算全家到期资金，取消清仓也会保留这些成交。')
    print(`第 ${op.period} 期 · ${buy ? '追加' : '全额清仓'} ${usd(data.美元金额)} · 请求 ${op.request}`)
    const q = data.清仓预览
    if (q?.pending) print(`待买入 ${usd(q.pending)} 按原金额转回，已包含在总额中。`)
    if (q && !q.shares) print('本期尚未买入，无需报价。清仓后继续每日定投。')
    else if (q) print(`${q.shares} 份 · 每份 ${q.price} USD · ${q.published} · 清仓后继续每日定投`)
    else print('确认后立即扣款，下一家庭日 08:00 起等待买入。')
  }
  const confirm = async word => {
    if (word === 'PREVIEW') return await ask('输入 PREVIEW 获取清仓报价，回车取消') === word
    if ((await ask('确认提交？[y/N]')).toLowerCase() !== 'y') return false
    if (retry && loadRequest()?.request !== op.request) throw Error('请求已变化，请重新核对')
    if (!retry) {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      writeFileSync(file, JSON.stringify(op), { flag: 'wx', mode: 0o600, flush: true })
    }
    return true
  }
  const result = await admin([op.command, env, ...flags], () => db, confirm, read, preview)
  print(receipt(result))
  clear(op.request)
}

if (import.meta.main) {
  if (!process.stdin.isTTY) throw Error('请使用交互终端')
  const io = createInterface({ input: process.stdin, output: process.stdout })
  try {
    await manage(process.argv.slice(2), prompt => io.question(prompt))
  } catch (error) {
    reportError(error)
  } finally {
    io.close()
  }
}
