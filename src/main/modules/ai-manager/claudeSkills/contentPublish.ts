/**
 * 发布：把通过的成片排到指定的号、时间、商品、音乐。
 * 会马上交给发布平台定时，交出去以后这里取消不了，所以交之前把能查的都查完，一条片子只发一次。
 */
import { existsSync } from 'node:fs'
import { autoPublishTakes, isEmptyDraft, titleAgrees } from '../autoPublish'
import { isGeelarkAccount } from '../../../../shared/geelark'
import { normalizeProductCode } from '../../../../shared/productCode'
import { findBannedWords } from '../../../../shared/productLaunch'
import { normalizeMatrixAccount, planMatrixSchedule, type MatrixAccountSettings } from '../../../../shared/publishMatrix'
import { isStoryRef, wrongLanguage } from '../../content-hub/storyLinks'
import { musicSuits } from '../../../../shared/publishMusic'
import { isPhotoPost } from '../../../../shared/photoPost'
import { isShowcaseRefusal } from '../../tiktok-publisher/showcase'
import type { CreatokPublishTask } from '../../tiktok-publisher/types'
import { codeOfProduct, dayStart, deps, errorText, need, needOn, text, when } from './contentDeps'
import type { ClaudeSkill } from './types'

const MIN_LEAD = 10 * 60_000
const MAX_AHEAD = 7 * 86_400_000
/** 自动发布到点前 20 分钟自己提交：离得这么近就别再动它 */
const AUTO_SUBMIT_NEAR = 30 * 60_000
const SENT: CreatokPublishTask['state'][] = ['published', 'queued', 'scheduled', 'publishing']
const UNSENT: CreatokPublishTask['state'][] = ['draft', 'ready', 'failed']

const timeOf = (value: unknown) => (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(text(value, 40)) ? Date.parse(text(value, 40)) : NaN)
const needTime = (command: any) => need(Number.isFinite(timeOf(command.at)), '时间（at）要写成 2026-12-24 19:30 这样，按这台电脑的时间，不带时区')
const needOne = (command: any) => need(Boolean(text(command.id, 80)) !== Boolean(text(command.ref, 200)), '发布任务编号（id）和成片编号（ref）写一个')
const checkLead = (at: number, now: number) => {
  need(at >= now + MIN_LEAD, '发布时间至少要在 10 分钟以后')
  need(at <= now + MAX_AHEAD, '发布时间最远排到 7 天后')
}

/** 按这个号自己的规则（每天几条、间隔、时段、养号、暂停）看这个时间行不行 */
function checkSlot(tasks: CreatokPublishTask[], known: MatrixAccountSettings[], uid: string, at: number, self?: string) {
  const rules = known.find((item) => item.uid === uid) || normalizeMatrixAccount(uid)
  const existing = tasks
    .filter((task) => task.id !== self && task.connectionUid === uid && !['failed', 'cancelled'].includes(task.state))
    .map((task) => ({ uid, at: Date.parse(task.scheduleAt || '') || (SENT.includes(task.state) ? task.updatedAt : NaN) }))
  const plan = planMatrixSchedule({ items: [{ key: uid, uid }], accounts: [rules], existing, startAt: at, jitterMinutes: 0 })
  need(plan.skipped[0]?.reason !== 'paused', '这个号暂停了，不发')
  need(plan.slots[0], '这个号排不出时间')
  need(plan.slots[0]!.at === at, `这个号那时候不能发（一天最多 ${rules.dailyLimit} 条，隔 ${rules.minGapMinutes} 分钟，${rules.activeStartHour} 点到 ${rules.activeEndHour} 点），最近能发的是 ${when(plan.slots[0]?.at || at)}`)
}

const sameClip = (task: CreatokPublishTask, clip: { ref: string; mediaPath: string; assetId?: string }) =>
  task.sourceRef === clip.ref || task.sourceVideoPath === clip.mediaPath || Boolean(clip.assetId && task.sourceRef === `asset:${clip.assetId}`)
/** 肯定没交出去的才能再发：提交前就失败，或平台明确拒绝。断线、超时、说不清的都不算 */
const refused = (task: CreatokPublishTask) => task.state === 'failed' && !task.remoteJobId && !task.error?.jobId && !task.error?.resultUnknown && Boolean(task.error?.notSent || isShowcaseRefusal(task.error))

/** 可以接着用的那条（自动建的空草稿、当场被退回来的）；已经排过、发过的就不做 */
function reusable(tasks: CreatokPublishTask[], clip: Parameters<typeof sameClip>[1]) {
  const same = tasks.filter((task) => task.state !== 'cancelled' && sameClip(task, clip))
  need(same.every((task) => isEmptyDraft(task) || refused(task)), '这条成片已经有发布任务了，不重复发（还没交出去的，先用 publish_cancel 取消）')
  return same[0]
}

/** 这个号是哪个店的：看它以前发过的带货视频 */
async function shopKeyOf(uid: string, tasks: CreatokPublishTask[]) {
  const sent = tasks.filter((task) => task.connectionUid === uid && task.productId && task.state === 'published').sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 50).map((task) => String(task.productId))
  if (!sent.length) return undefined
  const rows = await deps.storeProducts({ productIds: [...new Set(sent)] })
  return sent.map((id) => rows.find((row) => String(row.productId) === id)?.shopKey).find(Boolean)
}

async function linkOf(command: any, productId: string, uid: string, tasks: CreatokPublishTask[]) {
  const product = (await deps.products()).find((item) => item.id === productId)
  if (!product) throw new Error('这条成片没有对应的商品，挂不了车')
  const code = normalizeProductCode(text(command.product, 40))
  const own = codeOfProduct(product)
  need(!own.conflict, `这个商品登记的款号是 ${own.code}，名字里写的是 ${own.conflict}，对不准，先到商品库改一致`)
  need(own.code && own.code === code, `这条成片拍的是 ${own.code || product.name}，不是 ${code}`)
  const shopKey = await shopKeyOf(uid, tasks)
  need(shopKey, '不知道这个号是哪个店的，先用它手动发一条带货视频')
  const linked = product.tiktokProductIds?.length ? await deps.storeProducts({ productIds: product.tiktokProductIds.map(String) }) : []
  const rows = [...linked, ...await deps.storeProducts({ code })].filter((row) => row.shopKey === shopKey && row.status === 'live' && !row.conflict && titleAgrees(row.title, code))
  need(rows.length, '这个号的店里没有这款的在售商品，挂不了车')
  need(!command.shop || rows[0]!.shopName.trim().toLowerCase() === text(command.shop, 120).toLowerCase(), `这个号是「${rows[0]?.shopName}」的，不是「${text(command.shop, 60)}」`)
  const wanted = text(command.productId, 30)
  const picked = wanted ? rows.filter((row) => String(row.productId) === wanted) : [...rows].sort((a, b) => (b.sold || 0) - (a.sold || 0))
  need(picked.length, `这个号的店里没有在售商品 ${wanted}`)
  const stocked = picked.filter((row) => row.stock !== 0)
  need(stocked.length, '这款没库存了，先不发')
  for (const row of stocked) if (await deps.inShowcase(String(row.productId), uid) !== false) return { id: String(row.productId), title: row.title, shop: row.shopName }
  throw new Error('这个号的橱窗里没有这款，先在 TikTok 加进橱窗')
}

/** 找一条还没交给平台的任务；交出去的、说不清的都不动 */
async function unsentTask(command: any) {
  const id = text(command.id, 80)
  const ref = text(command.ref, 200)
  const hits = (await deps.tasks()).filter((task) => (id ? task.id === id : task.sourceRef === ref && task.state !== 'cancelled'))
  need(hits.length <= 1, '这条成片有好几个发布任务，要写任务编号（id）')
  const task = hits[0]
  if (task) need(UNSENT.includes(task.state) && !task.remoteJobId && !task.error?.resultUnknown, '这条已经交给平台了，这里动不了')
  return task
}

/** 账号名或编号要完全对上，而且只有一个；云手机的号配不了音乐 */
export async function accountOf(value: unknown) {
  const raw = text(value, 80)
  const want = raw.replace(/^@/, '').toLowerCase()
  const hits = (await deps.accounts()).filter((entry) => entry.uid === raw || entry.name.trim().replace(/^@/, '').toLowerCase() === want)
  need(hits.length === 1, hits.length ? `有 ${hits.length} 个号都叫「${raw}」，要写账号编号` : `没找到能用的号「${raw}」`)
  need(!isGeelarkAccount(hits[0]!.uid), '云手机的号配不了音乐编号，要在发布页手动发')
  return hits[0]!
}

export const publishSkills: ClaudeSkill[] = [
  {
    do: 'publish',
    group: 'publish',
    about: '把审核通过的成片发到指定的号：时间（at，按这台电脑的时间）、款号、音乐编号都要写，音乐先用 music 挑（剧情创意里有人说话的不写音乐，会盖住说话）。会马上交给平台定时，交出去就取消不了。caption 不写就用片子自带的字幕文案；同一款在店里有好几个链接时可写 productId；shop 写了就核对店名',
    example: { do: 'publish', ref: 'viral:任务编号', account: '账号名', at: '2026-12-24 19:30', product: 'A-291', musicId: '7300000000000000000', caption: 'Bông tai nhỏ xinh' },
    max: 5,
    check: (command) => {
      need(text(command.ref, 200), '没写成片编号（ref）')
      need(text(command.account, 80), '没写发到哪个号（account）')
      need(text(command.product, 40), '没写款号（product）')
      // 编号有 19 位，写成数字会丢尾数
      need(command.musicId !== undefined || isStoryRef(text(command.ref, 200)), '没写音乐编号（musicId），先用 music 挑一首')
      need(command.musicId === undefined || typeof command.musicId === 'string' && /^\d{8,25}$/.test(command.musicId), '音乐编号（musicId）不对，要照 music 里的写，并加引号')
      need(command.caption === undefined || (text(command.caption, 1000).length > 0 && text(command.caption, 1000).length <= 150), '文案要在 150 字以内')
      needTime(command)
    },
    async run(command, context) {
      const { now } = context
      const ref = text(command.ref, 200)
      const at = timeOf(command.at)
      checkLead(at, now())
      const [settings, item] = await Promise.all([deps.settings(), deps.content(ref)])
      const approved = async () => (await deps.records()).find((row) => row.ref === ref && row.decision === 'approved')
      const record = await approved()
      if (!record) throw new Error('这条成片还没审核通过，不能发')
      if (!item?.mediaPath || item.mediaType !== 'video' || !existsSync(item.mediaPath)) throw new Error('成片文件找不到了')
      const clip = { ref, mediaPath: item.mediaPath, assetId: record.archivedAssetId }
      need(!(await deps.autoSent(ref)), '这条已经发过了，不重复发')

      const account = await accountOf(command.account)

      const latest = async () => {
        const [tasks, rules] = await Promise.all([deps.tasks(), deps.rules()])
        const reuse = reusable(tasks, clip)
        checkSlot(tasks, rules, account.uid, at, reuse?.id)
        const { mode, perDay } = settings.autoPublish
        const sameDay = tasks.filter((task) => task.id !== reuse?.id && task.createdBy === 'ai_producer' && !['failed', 'cancelled'].includes(task.state) && dayStart(Date.parse(task.scheduleAt || '') || 0) === dayStart(at)).length
        need(mode === 'off' || sameDay < perDay, `那天已经排了 ${sameDay} 条，到你定的每天 ${perDay} 条了`)
        return reuse
      }
      // 自动发布开着时这条归它管：先从它那里撤下来，免得两边各发一次
      const post = await deps.autoPost(ref)
      const open = post && (post.status === 'blocked' || post.status === 'scheduled') ? post : undefined
      need(open || post || !autoPublishTakes(settings.autoPublish, record), '自动发布开着，这条它还没收走，10 分钟后再排；要是你以前点过「不发了」，先到审核收件箱重新点通过')
      if (open?.taskId) await unsentTask({ id: open.taskId })
      need(!open?.scheduleAt || Date.parse(open.scheduleAt) - now() > AUTO_SUBMIT_NEAR, '自动发布马上就要发这条了，不动它')

      const tasks = await deps.tasks()
      const others = tasks.filter((task) => task.id !== open?.taskId)
      reusable(others, clip)
      checkSlot(others, await deps.rules(), account.uid, at)
      if (!item.productId) throw new Error('这条成片没有对应的商品，挂不了车')
      const product = await linkOf(command, item.productId, account.uid, tasks)
      const passGuard = async (list: CreatokPublishTask[], self?: string) => {
        const why = await deps.clipBlock({ ref, path: item.mediaPath!, productId: item.productId, assetId: record.archivedAssetId, taskId: self }, account.uid, list, settings)
        need(!why, `${why}。要发得你自己在自动发布的列表里点「照样发」，Claude 不能替你点`)
      }
      await passGuard(others)

      const job = ref.startsWith('viral:') ? (await deps.jobs()).find((entry) => `viral:${entry.id}` === ref) : undefined
      const story = isStoryRef(ref) ? await deps.story(ref) : null
      need(story || !isStoryRef(ref), '剧情创意的任务读不到了，没发')
      const foreign = wrongLanguage(story?.language, settings.launchMarkets[0] || 'VN')
      need(!foreign, foreign || '')
      need(record.by !== 'auto' || !story, '剧情创意要用户自己点过通过才能发')
      need(!story?.speech || command.musicId === undefined, '这条有人说话，配音乐会盖住原声，去掉 musicId')
      need(story?.speech || command.musicId !== undefined, '这条没有人说话，要写音乐编号（musicId），先用 music 挑一首')
      const caption = text(command.caption, 1000) || text(story?.caption || job?.card?.captions[0], 150)
      need(caption, '没有发布文案，要写 caption')
      const banned = findBannedWords(caption, settings.launchMarkets[0] || 'VN')
      need(!banned.length, `文案里有不能用的词：${banned.join('、')}`)

      const [song, media] = await Promise.all([story?.speech ? undefined : deps.song(command.musicId, account.uid), deps.media(item.mediaPath)])
      need(song || media.hasAudio, '这条应该有人说话，但成片没有声音，没发')
      if (song && !song.music) throw new Error(song.later ? '音乐库这会儿查不了，过会儿再排' : '这个号的音乐库里没有这首，用 music 换一首')
      need(!song || musicSuits(song.music!, media.durationSec, true), '这首比片子短，或不适合首饰片子，换一首')

      await needOn(context)
      if (open) await deps.autoCancel(ref)
      // 上面查了好一会儿：动手前再看一遍最新的
      const reuse = await (async () => {
        need(await approved(), '审核刚刚被撤回，没发')
        checkLead(at, now())
        const reuse = await latest()
        await passGuard(await deps.tasks(), reuse?.id)
        return reuse
      })().catch((error) => { throw new Error(`${errorText(error)}${open ? '。它已经从自动发布撤下来了，要用 publish 重新排' : ''}`) })
      const fields: Partial<CreatokPublishTask> = {
        connectionUid: account.uid, connectionName: account.name, productId: product.id, productTitle: product.title, videoTitle: caption, music: song?.music, ...(song ? {} : { speech: true as const }),
        scheduleAt: new Date(at).toISOString(), localProductId: item.productId, sourceRef: ref, aiGenerated: true, createdBy: 'ai_producer',
      }
      if (reuse) await deps.updateTask(reuse.id, { ...fields, sourceVideoPath: item.mediaPath })
      const taskId = reuse?.id || (await deps.createTask(item.mediaPath, fields)).id
      const detail = { taskId, ref, account: account.name, at: when(at), product: product.title, shop: product.shop, music: song?.music ? { id: song.music.id, title: song.music.title } : '不配，保留说话声', caption }
      let sent: CreatokPublishTask | undefined
      let problem = ''
      try { sent = await deps.submit(taskId) } catch (error) { problem = errorText(error) }
      if (sent && SENT.includes(sent.state)) return { do: 'publish', status: 'done', message: `平台收下了，定在 ${when(at)} （这台电脑的时间）用 ${account.name} 发。到点后用 publish_list 核对真发出去没有`, detail }
      if (sent && refused(sent)) return { do: 'publish', status: 'failed', message: `没交出去：${sent.error?.message || '没说原因'}`, detail }
      return { do: 'publish', status: 'partial', message: `不确定平台收下没有（${problem || sent?.error?.message || '没有回音'}），先到 TikTok 和发布页看一眼，别直接重发`, detail }
    },
  },
  {
    do: 'publish_cancel',
    group: 'publish',
    about: '取消还没交给平台的发布，写任务编号 id 或成片编号 ref。已经交给平台的取消不了',
    example: { do: 'publish_cancel', id: '发布任务编号' },
    max: 10,
    check: needOne,
    async run(command) {
      const task = await unsentTask(command)
      const ref = task ? task.sourceRef : text(command.ref, 200)
      const post = ref ? await deps.autoPost(ref) : undefined
      if (post && (post.status === 'blocked' || post.status === 'scheduled') && (!task || post.taskId === task.id)) {
        await deps.autoCancel(ref!)
      } else {
        if (!task) throw new Error('没找到这条发布任务')
        need(task.state !== 'failed', '这条没发成，本来就不会发')
        await deps.updateTask(task.id, { state: 'cancelled' })
      }
      return { do: 'publish_cancel', status: 'done', message: '取消了，不会发出去', detail: { taskId: task?.id || post?.taskId, ref } }
    },
  },
  {
    do: 'publish_move',
    group: 'publish',
    about: '改还没交给平台的发布时间（按这台电脑的时间），照样守每个号的条数和间隔',
    example: { do: 'publish_move', id: '发布任务编号', at: '2026-12-25 20:00' },
    max: 10,
    check: (command) => { needOne(command); needTime(command) },
    async run(command, context) {
      const { now } = context
      const at = timeOf(command.at)
      checkLead(at, now())
      const task = await unsentTask(command)
      if (!task) throw new Error('没找到这条发布任务')
      need(task.state !== 'failed' && task.connectionUid, '这条没发成或还没选号，改时间没用')
      const old = Date.parse(task.scheduleAt || '')
      const [settings, post, tasks, rules] = await Promise.all([deps.settings(), deps.autoPost(task.id), deps.tasks(), deps.rules()])
      const planned = post?.taskId === task.id && post.status === 'scheduled'
      if (planned) {
        need(old - now() > AUTO_SUBMIT_NEAR, '自动发布马上就要发这条了，不动它')
        // 它每 10 分钟看一次、到点前 20 分钟才交，太近会错过
        need(at - now() > AUTO_SUBMIT_NEAR, '自动发布的，时间至少要在半小时以后')
      }
      checkSlot(tasks, rules, task.connectionUid!, at, task.id)
      await needOn(context)
      const scheduleAt = new Date(at).toISOString()
      if (planned) await deps.autoMove(task.id, scheduleAt)
      else await deps.updateTask(task.id, { scheduleAt })
      const { mode, accounts } = settings.autoPublish
      const willSend = planned && settings.enabled && settings.areas.publish && mode !== 'off' && accounts.some((item) => item.uid === task.connectionUid)
      return { do: 'publish_move', status: 'done', message: `改到 ${when(at)}（这台电脑的时间）${willSend ? '，到点前自动交给平台' : '。这条不会自动发，要在发布页点提交'}`, detail: { taskId: task.id, before: old ? when(old) : undefined, kind: isPhotoPost(task) ? 'photo' : 'video', willSend } }
    },
  },
]
