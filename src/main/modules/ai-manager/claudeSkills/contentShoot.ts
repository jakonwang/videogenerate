/** 出片：照参考视频新建复刻、开拍、停、接着做，和每天出片条数。开拍要花点数，照店长现有的上限管 */
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { extname, isAbsolute } from 'node:path'
import type { AiManagerAction } from '../../../../shared/aiManager'
import { DAILY_PRODUCTION_MAX, productionKindLimits, productionReviewLimit, productionStartLimit, productionTries, productShare } from '../../../../shared/dailyProduction'
import { findBannedWords } from '../../../../shared/productLaunch'
import { shootKindOf } from '../../../../shared/viralKinds'
import type { ViralShootJob } from '../../../../shared/viralShoot'
import type { ClaudeDoResult } from '../claudeDo'
import { VIRAL_AUTO_PER_DAY } from '../viralWork'
import { dayStart, deps, errorText, need, needOn, productOf, text } from './contentDeps'
import type { ClaudeSkill, ClaudeSkillContext } from './types'

/** 接着做也花点数：一天最多几次、同一条最多几次 */
export const RECHECK_PER_DAY = 5
export const RECHECK_PER_JOB = 2
const CARD_WAIT = 5 * 60_000

async function jobOf(id: unknown): Promise<ViralShootJob> {
  const want = text(id, 80).replace(/^viral:/, '')
  const job = (await deps.jobs()).find((item) => item.id === want)
  if (!job) throw new Error(`没找到复刻任务「${want || '没写编号'}」`)
  return job
}
const needJob = (command: any) => need(text(command.job, 80), '没写任务编号（job）')

/** 花点数之前过一遍现有的上限；有一项过不去就不做。mine：自己已经占了一个「正在开」的名额 */
async function room(productId: string, now: number, self?: ViralShootJob, mine = 0) {
  const [settings, today, products, guard, pending, wait] = await Promise.all([deps.settings(), deps.usedToday(now), deps.products(), deps.guard(), deps.pendingReviews(), deps.waiting(productId)])
  const { production, goals } = settings
  need(settings.enabled, 'AI 店长没打开，不开拍')
  // 从图库取图的那条接着做不会重画，可以
  need(!production.pickFirst || self?.stock, '「先挑图再拍」开着，只能拍图库里挑过的图，不能直接照参考开拍。图库有合格的图，软件会自己拍；要直接拍，先在「每天出片」里关掉它')
  need(!guard.unknown, '店长的上限这会儿读不出来，先不开拍')
  // 「只建议」只管店长自己做，你点过头的可以；其他停下的原因都照听
  need(!guard.hold || guard.hold.kind === 'permission', `现在不能开拍：${guard.hold?.reason}`)
  need(guard.monthTasks < goals.monthlyTaskCap, `这个月已经做了 ${guard.monthTasks} 条，到每月上限了`)
  const backlog = productionReviewLimit(production.perDay)
  need(pending < backlog, `审核收件箱里压着 ${pending} 条没看，先审完再拍`)
  if (production.maxCredits) {
    const spent = await deps.spentToday()
    need(spent !== null && spent < production.maxCredits, spent === null ? '今天花了多少读不出来，先不开拍' : '今天的花费到上限了')
  }
  need(wait !== 'need_size', '这款还没填真实尺寸，拍出来大小会不对，先到商品库填上')
  need(wait !== 'photo_small', '这款没有一张够清楚的商品图，先补一张')
  // 按真开拍的时间算，不按任务哪天建的；店长开的和 Claude 开的一起数
  const others = today.starting - mine
  const used = today.taken.filter((work) => work.ref !== `viral:${self?.id}`)
  const limit = production.enabled ? production.perDay : VIRAL_AUTO_PER_DAY
  need(used.length + others < limit, `今天已经拍了 ${used.length + others} 条，到每天上限 ${limit} 条了`)
  need(productionTries(today.works, limit) + others < productionStartLimit(limit), '今天开工数到上限了（没做成的也算），明天再拍')
  const same = used.filter((work) => work.productId === productId).length
  const kinds = new Map(products.map((item) => [item.id, shootKindOf(item)]))
  const able = production.productIds.length || [...kinds.values()].filter((kind) => kind && production.kinds[kind].enabled).length
  const share = productShare({ ...production, perDay: limit }, able)
  need(same < share, `这款今天已经拍了 ${same} 条，到每款上限 ${share} 条了，换一款或明天再拍`)
  const kind = kinds.get(productId)
  need(!kind || production.kinds[kind].enabled, '这个品类的出片没打开，不开拍；要拍先在「每天出片」里打开它')
  const kindLimit = kind ? productionKindLimits(production.kinds)[kind] : undefined
  need(kindLimit === undefined || used.filter((work) => kinds.get(work.productId) === kind).length < kindLimit, `这个品类今天到上限 ${kindLimit} 条了`)
}

/** 开拍、重做都走这里：先占名额再看上限，记下来再动手，月上限和每天上限都算得到 */
async function spend<T>(job: ViralShootJob, title: string, context: ClaudeSkillContext, run: () => Promise<T>): Promise<T> {
  return await deps.starting(async () => {
    const at = context.now()
    await room(job.productId, at, job, 1)
    await needOn(context)
    const ref = `viral:${job.id}`
    const action: AiManagerAction = { id: randomUUID(), at, key: `claude_shoot:${job.productId}:${job.sourceRef || job.id}`, tool: 'variants', title, reason: 'Claude 办的', by: 'auto', status: 'running', route: '/clone', cloneProjectId: ref, result: '已开工，每步自动检查，做完进审核收件箱' }
    await deps.recordAction(action)
    await deps.markStart(ref, at)
    try {
      return await run()
    } catch (error) {
      await deps.recordAction({ ...action, status: 'failed', result: `没开成：${errorText(error)}` })
      throw error
    }
  })
}

const cardOf = (job: ViralShootJob) => ({
  jobId: job.id,
  status: job.status,
  suitable: job.card?.suitable,
  reason: job.card?.reason,
  summary: job.card?.summary,
  captions: job.card?.captions,
  shots: job.card?.shots.map((shot) => ({ id: shot.id, from: shot.startSec, to: shot.endSec, action: shot.action, framing: shot.framing, motion: shot.motion })),
  error: job.error,
})

async function recheckedToday(now: number) {
  return (await deps.orders()).filter((order) => order.at >= dayStart(now)).flatMap((order) => order.results).filter((item) => item.do === 'shoot_recheck' && item.status === 'done').map((item) => String((item.detail as any)?.jobId || ''))
}

export const shootSkills: ClaudeSkill[] = [
  {
    do: 'shoot',
    group: 'make',
    about: '用参考视频给一款商品新建爆款复刻，只分析拍法，不出图不出视频；看过 detail 里的镜头和字幕，再用 shoot_start 开拍。reference 写本机视频路径，或用 fromJob 写已有任务编号，照它那条参考',
    example: { do: 'shoot', product: 'A-291', reference: 'D:/videos/hit.mp4' },
    max: 5,
    check: (command) => {
      need(text(command.product, 40), '没写款号（product）')
      need(Boolean(text(command.reference, 500)) !== Boolean(text(command.fromJob, 80)), '参考视频路径（reference）和已有任务（fromJob）写一个，也只能写一个')
    },
    async run(command, context): Promise<ClaudeDoResult> {
      const { now, wait, update } = context
      const product = await productOf(command.product)
      const from = command.fromJob ? await jobOf(command.fromJob) : undefined
      const reference = from?.referencePath || text(command.reference, 500)
      need(isAbsolute(reference) && /^\.(mp4|mov|webm|m4v)$/i.test(extname(reference)) && existsSync(reference), '找不到这条参考视频，要写本机视频文件的完整路径')
      await room(product.id, now())
      const lessons = await deps.lessons(product)
      await needOn(context)
      const { id } = await deps.createJob({ referencePath: reference, productId: product.id, ...(from?.sourceRef ? { sourceRef: from.sourceRef } : {}), ...(lessons.length ? { lessons } : {}) })
      await update({ do: 'shoot', status: 'running', message: '正在看这条参考怎么拍', detail: { jobId: id } })
      const deadline = now() + CARD_WAIT
      let job = await jobOf(id)
      while (job.status === 'analyzing' && now() < deadline) { await wait(3000); job = await jobOf(id) }
      if (job.status === 'analyzing') return { do: 'shoot', status: 'partial', message: '任务建好了，拍法还在看，过会儿用 jobs 看结果，别再建一条', detail: { jobId: id } }
      if (job.status !== 'ready') return { do: 'shoot', status: 'failed', message: `拍法没看成：${job.error || '没说原因'}`, detail: cardOf(job) }
      return { do: 'shoot', status: 'done', message: job.card?.suitable === false ? `这条参考不合适：${job.card.reason}` : '拍法看好了，还没开拍，没花出图出视频的点数', detail: cardOf(job) }
    },
  },
  {
    do: 'shoot_start',
    group: 'make',
    about: '拍法看好的任务开拍，会花点数；captions 可改字幕，最多 2 句、每句 80 字以内。做完进审核收件箱',
    example: { do: 'shoot_start', job: '任务编号', captions: ['Nhỏ xinh mỗi ngày'] },
    max: 5,
    check: (command) => {
      needJob(command)
      if (command.captions === undefined) return
      const lines = Array.isArray(command.captions) ? command.captions : []
      need(lines.length >= 1 && lines.length <= 2 && lines.every((line: unknown) => typeof line === 'string' && line.trim() && line.trim().length <= 80), '字幕要 1 到 2 句，每句 80 字以内')
    },
    async run(command, context) {
      const job = await jobOf(command.job)
      need(job.status === 'ready', '这条不在「等开拍」，没有动它')
      need(job.card?.suitable !== false, `这条参考不合适（${job.card?.reason || ''}），换一条参考`)
      const captions: string[] | undefined = command.captions?.map((line: string) => line.trim())
      const banned = findBannedWords((captions || job.card?.captions || []).join('\n'), (await deps.settings()).launchMarkets[0] || 'VN')
      need(!banned.length, `字幕里有不能用的词：${banned.join('、')}`)
      await spend(job, `给「${job.productName}」拍一条`, context, () => deps.startJob(job.id, captions))
      return { do: 'shoot_start', status: 'done', message: `${job.productName} 开拍了，用 jobs 看进度`, detail: { jobId: job.id } }
    },
  },
  {
    do: 'shoot_stop',
    group: 'make',
    about: '停掉正在分析、等开拍或正在拍的复刻任务；已经交给平台的那几条可能照样扣点数',
    example: { do: 'shoot_stop', job: '任务编号' },
    max: 10,
    check: needJob,
    async run(command) {
      const job = await jobOf(command.job)
      need(['analyzing', 'ready', 'running'].includes(job.status), '这条已经结束了，不用停')
      await deps.stopJob(job.id)
      return { do: 'shoot_stop', status: 'done', message: `${job.productName} 停下了，做好的都留着`, detail: { jobId: job.id } }
    },
  },
  {
    do: 'shoot_recheck',
    group: 'make',
    about: `没做成、停下或检查出问题的任务接着做：做好的留着重新检查，没过的镜头会重拍，会花点数。一天最多 ${RECHECK_PER_DAY} 次，同一条最多 ${RECHECK_PER_JOB} 次`,
    example: { do: 'shoot_recheck', job: '任务编号' },
    max: 3,
    check: needJob,
    async run(command, context) {
      const job = await jobOf(command.job)
      need(['failed', 'stopped', 'review'].includes(job.status), '只有没做成、停下、检查出问题的才能接着做')
      const { now } = context
      const review = (await deps.records()).find((item) => item.ref === `viral:${job.id}`)
      need(review?.decision !== 'approved', '这条成片已经通过了，不能重做')
      const done = await recheckedToday(now())
      need(done.length < RECHECK_PER_DAY, `今天已经接着做过 ${done.length} 次，到上限了`)
      need(done.filter((id) => id === job.id).length < RECHECK_PER_JOB, '这条今天试过几次了还没成，换一条参考更省')
      const next = await spend(job, `「${job.productName}」没做成的接着做`, context, () => deps.retryJob(job.id))
      return { do: 'shoot_recheck', status: 'done', message: next.status === 'ready' ? '参考可能不合适，先停在看拍法，没花点数' : `${job.productName} 接着做了，用 jobs 看进度`, detail: { jobId: job.id } }
    },
  },
  {
    do: 'production',
    group: 'make',
    about: `每天出片：perDay 改条数（1 到 ${DAILY_PRODUCTION_MAX}），pause: true 暂停。往大改时，这个数字必须在你点头的原话里；重新打开只能在电脑上点`,
    example: { do: 'production', perDay: 10 },
    max: 1,
    check: (command) => {
      need(command.pause === undefined || command.pause === true, 'pause 只能写 true；重新打开要在电脑上点')
      need((command.pause === true) !== (command.perDay !== undefined), '改条数（perDay）和暂停（pause）写一个')
      need(command.perDay === undefined || (Number.isInteger(command.perDay) && command.perDay >= 1 && command.perDay <= DAILY_PRODUCTION_MAX), `每天条数要在 1 到 ${DAILY_PRODUCTION_MAX} 之间`)
    },
    async run(command, { orderId }) {
      const { production } = await deps.settings()
      const before = { enabled: production.enabled, perDay: production.perDay }
      if (command.pause) {
        if (production.enabled) await deps.saveProduction({ ...production, enabled: false })
        return { do: 'production', status: 'done', message: production.enabled ? '每天出片暂停了，正在做的会做完' : '每天出片本来就没开', detail: { before } }
      }
      const perDay = command.perDay as number
      if (perDay > production.perDay) {
        const said = (await deps.orders()).find((item) => item.id === orderId)?.userSaid || ''
        need(new RegExp(`(?<![\\d.])${perDay}(?![\\d.]*\\d)`).test(said), `你的原话里没有「${perDay}」，不能往大改`)
      }
      await deps.saveProduction({ ...production, perDay })
      return { do: 'production', status: 'done', message: `每天出片从 ${before.perDay} 条改成 ${perDay} 条${production.enabled ? '' : '；现在没打开，要在电脑上打开才会做'}`, detail: { before } }
    },
  },
]
