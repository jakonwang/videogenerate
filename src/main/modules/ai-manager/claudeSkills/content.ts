/** Claude 管「出片 → 审核 → 发布 → 看成绩」：看的在这里，出片在 contentShoot.ts，发布在 contentPublish.ts */
import { existsSync } from 'node:fs'
import { DAILY_MIN_SECONDS } from '../../../../shared/dailyPost'
import { CLIP_CHECK_KEYS, CLIP_CHECKS, clipCheckGap, DAILY_CHECK_KEYS, DAILY_CHECKS, dailyCheckGap } from '../clipChecks'
import { dirname } from 'node:path'
import { postDueAt, postStage } from '../../../../shared/postStage'
import { productCoverPath } from '../../../../shared/productCover'
import { REDO_REASONS } from '../../content-hub/types'
import { OWN_VIDEO_DAYS, ownVideoBoard, type OwnPost } from '../ownVideos'
import { deps, need, needOn, text, when } from './contentDeps'
import { isStoryRef } from '../../content-hub/storyLinks'
import { musicSkills } from './contentMusic'
import { publishSkills } from './contentPublish'
import { shootSkills } from './contentShoot'
import type { ClaudeSkill } from './types'

const DAY = 86_400_000
const ROWS = 100
const STAGE = { handed: '交给平台了，还没到点或刚到点', late: '到点了还没看到作品', seen: '已核对，真发出去了' }

const readSkills: ClaudeSkill[] = [
  {
    do: 'clips',
    group: 'read',
    about: '待审成片清单：成片编号、款号、视频和商品图路径、检查结果、来源任务。decision 写 approved 看近 14 天通过的。审核时把 stamp 原样带回去',
    example: { do: 'clips' },
    max: 5,
    check: (command) => need([undefined, 'pending', 'approved'].includes(command.decision), 'decision 只能写 pending 或 approved'),
    async run(command, { now }) {
      const decision = command.decision || 'pending'
      const [records, products, jobs, tasks] = await Promise.all([deps.records(), deps.products(), deps.jobs(), decision === 'approved' ? deps.tasks() : []])
      const wanted = records.filter((item) => item.decision === decision && (decision === 'pending' || (item.decidedAt || 0) > now() - 14 * DAY)).sort((a, b) => (b.decidedAt || b.firstSeenAt) - (a.decidedAt || a.firstSeenAt))
      const detail = []
      let gone = 0
      for (const record of wanted) {
        if (detail.length >= ROWS) break
        const item = await deps.content(record.ref)
        if (!item?.mediaPath || !existsSync(item.mediaPath)) { gone += 1; continue }
        const product = products.find((entry) => entry.id === item.productId)
        const job = jobs.find((entry) => `viral:${entry.id}` === record.ref)
        detail.push({
          ref: record.ref, product: item.productName, file: item.mediaPath, stamp: await deps.stamp(item.mediaPath), productImage: product ? productCoverPath(product) || undefined : undefined,
          check: job ? (job.status === 'done' ? '自动检查全过' : `检查出问题：${job.problems?.join('；') || '没写原因'}`) : '这类成片没有自动检查',
          captions: job?.card?.captions, claude: record.claude && { ok: record.claude.ok, why: record.claude.why }, from: item.projectRef, madeAt: when(item.updatedAt),
          ...(decision === 'approved' ? { hasPublishTask: tasks.some((task) => task.sourceRef === record.ref && task.state !== 'cancelled') } : {}),
        })
      }
      return { do: 'clips', status: 'done', message: `${decision === 'pending' ? '待审' : '通过的'} ${wanted.length - gone} 条${detail.length < wanted.length - gone ? `，先给最近 ${detail.length} 条` : ''}`, detail }
    },
  },
  {
    do: 'jobs',
    group: 'read',
    about: '爆款复刻任务：做到哪、每个镜头检查结果、出了几张图几条视频、花了多少、失败原因、文件夹。写 job 只看一条',
    example: { do: 'jobs' },
    max: 5,
    async run(command) {
      const id = text(command.job, 80).replace(/^viral:/, '')
      const [jobs, costs] = await Promise.all([deps.jobs(), deps.costs()])
      const all = jobs.filter((job) => !id || job.id === id)
      need(!id || all.length, `没找到复刻任务「${id}」`)
      const detail = all.sort((a, b) => b.createdAt - a.createdAt).slice(0, 40).map((job) => ({
        jobId: job.id, ref: `viral:${job.id}`, product: job.productName, status: job.status, step: job.step, error: job.error, problems: job.problems, captions: job.card?.captions, suitable: job.card?.suitable,
        shots: job.card?.shots.map((shot) => {
          const image = job.images[String(shot.setup)]
          return { id: shot.id, action: shot.action, image: image && { ok: Boolean(image.path), tries: image.tries, reason: image.reason }, videos: (job.takes[shot.id] || []).map((take) => ({ status: take.status, reason: take.reason })) }
        }),
        used: job.usage, cost: costs.get(`viral:${job.id}`) || '还算不出', folder: dirname(job.referencePath), reference: job.referencePath, file: job.finalPath, createdAt: when(job.createdAt), updatedAt: when(job.updatedAt),
      }))
      return { do: 'jobs', status: 'done', message: `${detail.length} 条复刻任务${all.length > detail.length ? `（一共 ${all.length} 条，先给最近的）` : ''}；放久了的任务看不到镜头明细`, detail }
    },
  },
  {
    do: 'publish_list',
    group: 'read',
    about: '发布排期：近 14 天和还没发的，账号、时间、商品、音乐、到哪一步、有没有核对到真发出去；waiting 是自动发布里缺东西发不了的',
    example: { do: 'publish_list' },
    max: 5,
    async run(_command, { now }) {
      const [tasks, posts] = await Promise.all([deps.tasks(), deps.autoPosts()])
      const rows = tasks.filter((task) => !['published', 'failed', 'cancelled'].includes(task.state) || postDueAt(task) > now() - 14 * DAY).sort((a, b) => postDueAt(b) - postDueAt(a))
      const schedule = rows.slice(0, ROWS).map((task) => ({
        id: task.id, ref: task.sourceRef, account: task.connectionName, accountId: task.connectionUid, at: task.scheduleAt ? when(Date.parse(task.scheduleAt)) : undefined, product: task.productTitle, productId: task.productId, caption: task.videoTitle,
        music: task.music && { id: task.music.id, title: task.music.title }, state: task.state,
        stage: task.state === 'published' ? STAGE[postStage(task, now())] : task.state === 'result_unknown' ? '不确定有没有发出去，别重发' : undefined,
        videoId: task.tiktokVideoId, problem: task.error?.message || task.postCheck?.reason,
      }))
      return { do: 'publish_list', status: 'done', message: `${rows.length} 条${rows.length > ROWS ? `，先给 ${ROWS} 条` : ''}`, detail: { schedule, waiting: posts.filter((post) => post.status === 'blocked').map((post) => ({ ref: post.ref, title: post.title, reason: post.reason })) } }
    },
  },
  {
    do: 'results',
    group: 'read',
    about: `自己发的视频近 ${OWN_VIDEO_DAYS} 天的成绩：投放花费、成交、订单、ROI。软件里没有播放量；没有投放数据的只列出来`,
    example: { do: 'results' },
    max: 2,
    async run(_command, { now }) {
      const posts = (await deps.tasks()).filter((task) => task.state === 'published' && postDueAt(task) <= now() && postDueAt(task) > now() - OWN_VIDEO_DAYS * DAY)
      const ids = [...new Set(posts.map((task) => task.tiktokVideoId || '').filter(Boolean))]
      const { creatives, shop, currency } = await deps.ads(ids, now())
      const board = ownVideoBoard({ posts: posts as OwnPost[], creatives, shop, now: now() })
      const sums = new Map(creatives.map((item) => [item.creativeId, item]))
      const verdicts = new Map(board.videos.map((item) => [item.videoId, item.verdict]))
      const videos = posts.map((task) => {
        const sum = sums.get(task.tiktokVideoId || '')
        return {
          videoId: task.tiktokVideoId, ref: task.sourceRef, account: task.connectionName, product: task.productTitle, music: task.music?.title, postedAt: when(postDueAt(task)),
          ads: sum && sum.spend > 0 ? { spend: Math.round(sum.spend), revenue: Math.round(sum.revenue), orders: sum.orders, roi: Number((sum.revenue / sum.spend).toFixed(2)), verdict: verdicts.get(sum.creativeId) } : undefined,
          note: !task.tiktokVideoId ? '还没核对到真发出去' : sum && sum.spend > 0 ? undefined : '还没有投放数据',
        }
      }).sort((a, b) => (b.ads?.orders || 0) - (a.ads?.orders || 0) || (b.ads?.spend || 0) - (a.ads?.spend || 0)).slice(0, ROWS)
      return { do: 'results', status: 'done', message: `发了 ${board.posted} 条，${board.measured} 条有投放数据，${board.sold} 条出过单。播放量还算不出`, detail: { currency, posted: board.posted, identified: board.identified, measured: board.measured, sold: board.sold, lines: board.lines, videos } }
    },
  },
]

const reviewSkill: ClaudeSkill = {
  do: 'review',
  group: 'review',
  about: `审一条待审成片：decision 写 pass、daily 或 redo，都要写看到了什么（why），stamp 用 clips 给的。pass 还要写 parts（商品图上有哪些零件）和 checks（${CLIP_CHECK_KEYS.map((key) => `${key}=${CLIP_CHECKS[key]}`).join('；')}，都看过才写 true）。daily 是款式对不上、不能带货，但能当日常发（不挂车），checks 写 ${DAILY_CHECK_KEYS.map((key) => `${key}=${DAILY_CHECKS[key]}`).join('；')}，至少 ${DAILY_MIN_SECONDS} 秒；中途变款、多手指、闪烁的写 redo。redo 的 reason 可写 ${REDO_REASONS.join(' / ')}。自动发布开着时，通过的会排队发出去。剧情创意（story: 开头）的不能替用户点通过`,
  example: { do: 'review', ref: 'viral:任务编号', stamp: '1766480000000', decision: 'redo', reason: 'product_mismatch', why: '第 2 个镜头耳环多了一颗珠子' },
  max: 20,
  check: (command) => {
    need(text(command.ref, 200), '没写成片编号（ref）')
    need(text(command.stamp, 40), '没写看的是哪个文件（stamp，clips 里有）')
    need(['pass', 'daily', 'redo'].includes(command.decision), 'decision 只能写 pass、daily 或 redo')
    need(command.decision === 'redo' || !isStoryRef(text(command.ref, 200)), '剧情创意（story: 开头）的成片只能由用户自己看过点通过')
    need(text(command.why), '没写看到了什么（why）')
    const gap = command.decision === 'pass' ? clipCheckGap(command) : command.decision === 'daily' ? dailyCheckGap(command) : ''
    need(!gap, `还没核对，不能${command.decision === 'daily' ? '当日常发' : '通过'}：${gap}`)
    need(command.reason === undefined || REDO_REASONS.includes(command.reason), `reason 只能写 ${REDO_REASONS.join('、')}`)
  },
  async run(command, context) {
    const ref = text(command.ref, 200)
    const item = await deps.content(ref)
    if (!item?.mediaPath || !existsSync(item.mediaPath)) throw new Error('成片文件找不到了，没审')
    need(await deps.stamp(item.mediaPath) === text(command.stamp, 40), '这条成片在你看完以后又重新做过，要重新看')
    const record = (await deps.records()).find((entry) => entry.ref === ref)
    need(record, '这条不在审核收件箱里')
    need(record!.decision === 'pending', '这条已经审过了，没有改')
    const pass = command.decision === 'pass'
    const daily = command.decision === 'daily'
    if (daily) {
      const { durationSec } = await deps.media(item.mediaPath)
      need(durationSec >= DAILY_MIN_SECONDS, `这条只有 ${Math.round(durationSec * 10) / 10} 秒，不到 ${DAILY_MIN_SECONDS} 秒，不能当日常发`)
    }
    await needOn(context)
    // 通过记成「不是你亲自看的」：不拿来解锁「检查全过自动发」；打回照样算进合格率
    await deps.decide({ ref, decision: pass ? 'approved' : daily ? 'daily' : 'redo', ...(pass || daily ? { by: 'auto' as const } : { reason: command.reason || 'other' }), note: `Claude 看的：${text(command.why)}` })
    return { do: 'review', status: 'done', message: `${item.productName || item.title} ${pass ? '通过了' : daily ? '只当日常发，不挂车；要在自动发布里打开「日常发」才会发' : '打回了；要再拍一条，用 shoot'}`, detail: { ref } }
  },
}

export const contentSkills: ClaudeSkill[] = [...readSkills, ...musicSkills, ...shootSkills, reviewSkill, ...publishSkills]
