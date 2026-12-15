import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { Buffer } from 'node:buffer'
import { parseArgs } from 'node:util'
import { createInterface } from 'node:readline/promises'
import process from 'node:process'
import { sample } from '../supabase/functions/spy-tick/oracle.mjs'

const plans = ['enable', 'pause', 'resume']
const commands = ['status', ...plans, 'receipt', 'contribute', 'withdraw']
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
export const money = /^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/
// Encode even database-sourced names as data, never as SQL or terminal control sequences.
const json = (value) =>
  value == null
    ? 'null'
    : `convert_from(decode('${
      Buffer.from(JSON.stringify(value)).toString('base64')
    }','base64'),'UTF8')::jsonb`
const show = (value) => process.stdout.write(JSON.stringify(value, null, 2) + '\n')
const check = (ok, message) => {
  if (!ok) throw Error(message)
}

export function connect(production) {
  const run = (cmd, args) =>
    execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  if (production) {
    const target = readFileSync('supabase/.temp/project-ref', 'utf8').trim()
    check(/^[a-z0-9]{20}$/.test(target), '生产项目标识无效')
    return {
      target,
      query(statement, write) {
        const data = JSON.parse(
          run('supabase', [
            'db',
            'query',
            '--remote=' + target,
            '-o',
            'json',
            // CLI --read-only switches roles and cannot execute private ledger functions.
            (write ? '' : 'set transaction read only; ') + 'select (' + statement + ')::text as result',
            '--yes',
          ]),
        )
        const rows = data.rows ?? data
        check(Array.isArray(rows) && rows.length === 1 && Object.hasOwn(rows[0], 'result'), '远端结果异常')
        return JSON.parse(rows[0].result)
      },
    }
  }
  const host = process.env.DOCKER_CONTEXT || !process.env.DOCKER_HOST
    ? run('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'])
    : process.env.DOCKER_HOST
  check(host.startsWith('unix:///'), '仅支持本机 Docker')
  delete process.env.DOCKER_CONTEXT
  process.env.DOCKER_HOST = host
  return {
    target: 'local',
    query(statement) {
      const result = run('docker', [
        'exec',
        'supabase_db_family-saving-ledger',
        'psql',
        '-XqAt',
        '-v',
        'ON_ERROR_STOP=1',
        '-U',
        'postgres',
        '-d',
        'postgres',
        '-c',
        'select ' + statement,
      ])
      return result ? JSON.parse(result) : null
    },
  }
}

async function confirm(word) {
  check(process.stdin.isTTY, '写入须在交互终端确认')
  const io = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return await io.question('输入 ' + word + ' 确认，其他输入取消：') === word
  } finally {
    io.close()
  }
}

export async function admin(args, open = connect, ask = confirm, read = sample, print = show) {
  const [command, ...flags] = args
  check(commands.includes(command), '请选择 ' + commands.join(' / '))
  const movement = ['withdraw', 'contribute'].includes(command)
  const names = movement
    ? ['actor', 'request', 'child', 'account', 'amount', ...(command === 'contribute' ? ['usd'] : [])]
    : command === 'receipt'
    ? ['actor', 'request']
    : []
  const { values: v, tokens } = parseArgs({
    args: flags,
    tokens: true,
    options: {
      dev: { type: 'boolean' },
      production: { type: 'boolean' },
      ...Object.fromEntries(names.map((name) => [name, { type: 'string' }])),
    },
  })
  check(
    Boolean(v.dev) !== Boolean(v.production) && tokens.length === names.length + 1,
    '请选择 --dev 或 --production，参数不能重复',
  )
  for (const name of names) {
    const value = v[name]
    check(
      value && (['amount', 'usd'].includes(name) ? money.test(value) && Number(value) > 0 : uuid.test(value)),
      '请检查 --' + name + '，金额须为正且最多两位小数，ID 须为小写 UUID',
    )
  }
  const { target, query } = open(v.production)
  const project = "'" + target + "'"
  print({ 环境: v.production ? '生产库' : '开发库', 项目: target })
  const actorRequest = `'${v.actor}','${v.request}'`
  if (movement || command === 'receipt') {
    const saved = query(`investment.receipt(${actorRequest})`)
    if (command === 'receipt') return saved ?? { 状态: '未找到回执' }
    if (saved) {
      check(
        saved.child === v.child && saved.account === v.account && saved.local === Number(v.amount) &&
          (command === 'withdraw'
            ? saved.kind === 'payout'
            : saved.kind === 'contribution' && saved.usd === Number(v.usd)),
        '请求 ID 已用于不同操作',
      )
      return saved
    }
  }
  const status = query(`investment.admin_status(${project})`)
  const { accounts, positions, pending, earliest, lastQuote, tick, ...preview } = status
  const count = preview.children.length
  const totals = { 参与人数: count, 每日每人USD: 5, 全年合计USD: { 平年: count * 1825, 闰年: count * 1830 } }
  if (command === 'status') {
    return {
      ...totals,
      投资账户数: positions?.length ?? 0,
      计划: preview,
      储蓄账户: accounts ?? [],
      持仓: positions ?? [],
      待投USD: pending,
      最早到期: earliest,
      最近报价: lastQuote,
      最近执行: tick,
    }
  }
  check(!preview.frozen, '恢复副本已冻结')
  if (plans.includes(command)) {
    if (
      command === 'enable' && preview.state !== 'disabled' ||
      command === 'pause' && preview.state === 'paused' ||
      command === 'resume' && preview.state === 'active'
    ) return { 状态: preview.state, 首次启用: preview.enabledAt, 操作: '无需变更' }
    check(command === 'enable' || preview.state !== 'disabled', '计划尚未启用')
    print({ 操作: command, ...preview, ...totals })
    if (command !== 'pause') {
      check(count > 0, '没有活跃孩子')
      check(!v.production || preview.credentials && preview.clearanceUntil, '生产行情验收或凭据未就绪')
    }
    check(await ask(command.toUpperCase()), '已取消')
    return query(`investment.admin_plan(${project},'${command}',${json(preview)})`, true)
  }
  const isBuy = command === 'contribute'
  check(preview.state === 'active', '计划未运行')
  check(preview.parents?.some((p) => p.id === v.actor), '家长不可用')
  const account = accounts?.find((a) => a.id === v.account && a.child === v.child)
  const child = preview.children.find((c) => c.id === v.child)
  const pos = positions?.find((p) => p.child_id === v.child)
  check(account && child && pos, '孩子或本人储蓄账户不可用')
  check((!v.production && isBuy) || preview.clearanceUntil, '行情验收未就绪')
  const expected = {
    currency: account.currency,
    name: account.name,
    childName: child.name,
    period: pos.period,
    generation: preview.generation,
    day: pos.day,
  }
  const move = async (terms) => {
    let obs = null
    if (!isBuy && preview.uptimeFeed !== null) {
      const row = await read(preview.uptimeFeed)
      check(!row.error, '无法验证行情，请稍后重试')
      obs = { ...row, feed: preview.uptimeFeed }
    }
    return query(
      `investment.admin_move(${project},'${v.actor}','${v.child}','${v.account}',
      '${isBuy ? 'contribution' : 'payout'}',${v.amount},${v.usd ?? 'null'},'${v.request}',
      ${json(expected)},${json(obs)},${json(terms)})`,
      true,
    )
  }
  if (!isBuy && preview.uptimeFeed !== null) {
    print({ 操作: '预览会结算家庭到期款，尚不兑付', 孩子: child, 账户: account, 到账金额: v.amount })
    check(await ask('PREVIEW'), '已取消')
  }
  const terms = isBuy ? null : await move(null)
  if (terms?.transaction) return terms
  print({
    操作: isBuy ? '追加' : '全部转回',
    家长: v.actor,
    孩子: child,
    账户: account,
    期号: pos.period,
    原币金额: v.amount,
    美元金额: v.usd ?? terms.usd,
    请求: v.request,
    清仓预览: terms,
  })
  check(await ask(command.toUpperCase()), '已取消')
  return move(terms)
}

export function reportError(error) {
  const detail = String(error.stderr ?? '')
  const reason = [
    'Preview changed',
    'Not cleared',
    'Insufficient balance',
    'Position not ready',
    'Quote rejected',
    'Fresh verified quotation required',
    'Request mismatch',
    'Investment unavailable',
  ].find((key) => detail.includes(key))
  const messages = {
    'Preview changed': '预览已变化，请重新核对',
    'Not cleared': '行情尚未验收或验收已过期',
    'Insufficient balance': '储蓄余额不足',
    'Position not ready': '没有可转回余额或持仓暂时无法估值',
    'Fresh verified quotation required': '当前没有有效报价，请在交易时段重试',
    'Quote rejected': '报价暂不可用，请核对时段、暂停和恢复状态',
    'Request mismatch': '请求 ID 已用于不同操作',
    'Investment unavailable': '计划未运行或副本已冻结',
  }
  const message = error.stderr
    ? (messages[reason] ?? '数据库操作未确认，请先核对状态或使用原请求 ID 查回执')
    : error.message
  process.stderr.write(message + '\n')
  process.exitCode = 1
}

if (import.meta.main) {
  try {
    show(await admin(process.argv.slice(2)))
  } catch (error) {
    reportError(error)
  }
}
