import { readFile } from 'node:fs/promises'
import process from 'node:process'
import { admin } from './spy-admin.mjs'
import { summarize } from './spy-report.mjs'

// One uninterrupted observation window is evidence for review, never an activation credential.
export function preflight(status, report, now) {
  const plan = status.计划
  const blockers = []
  const latest = Date.parse(report.latest)
  const quote = report.changes?.at(-1)
  if (plan.frozen) blockers.push('恢复副本已冻结')
  if (!plan.children.length) blockers.push('没有活跃孩子')
  if (report.damaged || !report.samples) blockers.push('采样文件缺失、损坏或为空')
  if (!(latest <= now && now - latest <= 30 * 60000)) blockers.push('最近半小时没有采样')
  if (!(report.completeSlots >= 7 * 96 && latest - Date.parse(report.continuousSince) >= 7 * 86400000)) {
    blockers.push('尚未连续覆盖七天的完整采样时段')
  }
  if (!report.reopened) blockers.push('连续样本中尚未确认周末复市后发布新价')
  if (!report.latestUsable || !quote || now - Date.parse(quote.updated) > 86400000) {
    blockers.push('最近一次报价不完整、暂停或过期')
  }
  if (!plan.clearanceUntil || !plan.uptimeFeed) blockers.push('缺少有效的项目行情验收记录')
  if (plan.project === 'local') blockers.push('开发库仅供演练')
  else if (!plan.credentials) blockers.push('项目地址或调度凭据未就绪')
  if (plan.state === 'disabled' && (plan.scheduled || status.投资账户数 || status.待投USD)) {
    blockers.push('未启用计划已存在任务、账户或待投资金')
  }
  if (plan.state === 'paused') blockers.push('计划处于暂停状态')
  if (plan.state === 'active') {
    if (status.投资账户数 !== plan.children.length) blockers.push('投资账户与活跃人数不符')
    if (status.最近执行?.status !== 'accepted') blockers.push('最近结算检查未接受报价')
    if (!plan.scheduled) blockers.push('未找到匹配的自动调度')
    const started = Date.parse(status.最近执行?.started_at)
    if (!(started <= now && now - started <= 30 * 60000)) blockers.push('最近半小时未执行结算检查')
  }
  return {
    项目: plan.project,
    计划: plan.state,
    最近采样: report.latest,
    缺失时段: report.missingSlots,
    连续完整时段: report.completeSlots,
    最近观测报价发布时间: quote?.updated,
    待核验: blockers,
    结论: blockers.length ? '暂缓上线' : '自动检查通过，仍需人工验收',
  }
}

if (import.meta.main) {
  try {
    const flags = process.argv.slice(2)
    if (flags.length !== 1 || !['--dev', '--production'].includes(flags[0])) throw Error()
    const status = await admin(['status', ...flags], undefined, undefined, undefined, () => {})
    const log = await readFile('.local-spy/observations.jsonl', 'utf8')
    const now = Date.now()
    const result = preflight(status, summarize(log, now), now)
    process.stdout.write(JSON.stringify(result, null, 2) + '\n')
    if (result.待核验.length) process.exitCode = 2
  } catch {
    process.stderr.write('无法完成只读检查，请核对 --dev 或 --production、数据库迁移和采样文件。\n')
    process.exitCode = 1
  }
}
