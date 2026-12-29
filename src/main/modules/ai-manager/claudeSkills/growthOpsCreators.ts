/**
 * Claude 看达人、发私信、发邀约。
 *   - 名单里有一个对不上或不能发，整条不做，不擅自换人
 *   - 私信：30 天内私信过的、7 天内还在聊的、有话没回的不发；和店长自己发的合起来算每天上限；只在当地 9 点到 21 点发
 *   - 真正发送由达人中心排队，它自己的查重、拉黑、每日上限照样生效
 */
import { randomUUID } from 'node:crypto'
import type { AiManagerAction } from '../../../../shared/aiManager'
import { fillMessage, INVITE_MESSAGE_MAX, MESSAGE_LIMIT_BEFORE_REPLY, MESSAGE_MAX, MESSAGE_QUIET_DAYS, messageProblem, type OutreachCreator, type OutreachProduct, type OutreachSkip, type OutreachStartInput } from '../../../../shared/creatorOutreach'
import { plainProblem } from '../../../../shared/managerProblem'
import { brakeFor } from '../brakes'
import { autoUsedToday } from '../creatorGuard'
import { deps, errorText, handleOf, hasCode, hideContacts, list, shopOf, text, when, type ManagerSnapshot, type Shop } from './growthOpsDeps'
import type { ClaudeSkill, ClaudeSkillContext } from './types'

const DAY = 86_400_000
const TALKING_DAYS = 7
const DAYTIME = { from: '09:00', to: '21:00' }
const SEND_WAIT = 8 * 60_000
export const MESSAGE_ONCE = 10
export const INVITE_ONCE = 20
const PROBLEM: Record<string, string> = { empty: '没写内容', tooLong: '太长了', link: '有链接，平台会拒', phone: '有电话号码，平台会拒', email: '有邮箱，平台会拒' }
const SKIP: Record<OutreachSkip, string> = {
  invited90d: '90 天内邀约过', collaborated: '已经合作过', blocked: '拉黑了', messaged: '一天内刚私信过', messageLimit: '连发 5 条没回，平台不让再发', duplicate: '已经在排队，或写重复了',
  dailyLimit: '今天到上限了', accepted: '已经接受了', sampled: '已经申请样品了', talked: '有话还没回他', posted: '已经发视频了', groupFull: '邀约组满了', conflict: '已在同商品的邀约里', taskMax: '一次最多 2000 位', refused: '平台不让再邀约，改发私信',
}

/* ------------------------------------------------------------------ 看 */

async function readCreators(command: any, context: ClaudeSkillContext) {
  const now = context.now()
  const shops = command.shop ? [await shopOf(command.shop)] : await deps.shops()
  const only = handleOf(command.handle)
  const top = Math.min(200, Math.max(1, Math.round(Number(command.top)) || 50))
  const detail = []
  for (const shop of shops) {
    const [ledger, samples, videos, marks, chats] = await Promise.all([deps.ledger(shop.id), deps.samples(shop.id), deps.videos(shop.id), deps.marks(shop.id), deps.conversations(shop.id)])
    const last = new Map<string, number>()
    for (const video of videos) last.set(video.creatorId, Math.max(last.get(video.creatorId) || 0, video.postedAt))
    const mark = new Map(marks.map((item) => [item.creatorId, item]))
    const chat = new Map(chats.map((item) => [item.creatorId, item]))
    const rows = ledger.filter((row) => !only || handleOf(row.handle) === only).sort((a, b) => b.gmv30 - a.gmv30)
    detail.push({
      shop: shop.name, total: rows.length,
      creators: rows.slice(0, top).map((row) => {
        const posted = last.get(row.creatorId)
        const own = samples.filter((item) => item.sample.creatorId === row.creatorId)
        const talk = chat.get(row.creatorId)
        const contacted = Math.max(mark.get(row.creatorId)?.messagedAt || 0, mark.get(row.creatorId)?.invitedAt || 0)
        return {
          handle: row.handle, nickname: hideContacts(row.nickname), level: row.levelManual || row.level, blocked: row.blocked || undefined, suggestBlock: row.blockHint || undefined, followers: row.followers,
          gmv30: row.gmv30, ordersAll: row.orders, lastVideoAt: when(posted), quietDays: posted ? Math.floor((now - posted) / DAY) : '没有视频记录',
          samples: { shipped: row.samplesShipped, noVideoOverdue: row.noVideo, waitingVideo: own.filter((item) => item.sample.stage === 'awaiting_content' && !item.postedAt && !item.overdue).length },
          lastContactAt: when(contacted) || '没有记录', unanswered: Boolean(talk?.unreply && !talk.lastFromMe && !talk.archived),
        }
      }),
    })
  }
  return { do: 'creators', status: 'done' as const, message: `${detail.reduce((sum, item) => sum + item.total, 0)} 位达人，按近 30 天成交排，每家最多列 ${top} 位；金额是各店当地币种`, detail }
}

async function readChat(command: any, context: ClaudeSkillContext) {
  const shop = await shopOf(command.shop)
  const handle = handleOf(command.handle)
  const [person] = await findPeople(shop, [handle])
  if (typeof person === 'string') throw new Error(person)
  const chats = (await deps.conversations(shop.id)).filter((row) => row.creatorId === person!.creatorId)
  const messages = (await Promise.all(chats.map((row) => deps.messages(shop.id, row.conversationId)))).flat().sort((a, b) => a.at - b.at)
  const sent = await deps.sentTo(shop.id, person!.creatorId, context.now() - 180 * DAY)
  return {
    do: 'chat', status: 'done' as const,
    message: `@${handle}：本机存着 ${messages.length} 条聊天，最近发过 ${sent.length} 条私信或邀约。只看本机存的，没去平台读（去读会标成已读）`,
    detail: {
      seenAt: chats[0]?.lastAt, unanswered: chats.some((row) => row.unreply && !row.lastFromMe), last: hideContacts(chats[0]?.lastText),
      messages: messages.slice(-60).map((row) => ({ from: row.fromMe ? '我们' : '达人', text: row.kind === 'card' ? '[卡片]' : hideContacts(row.text), zh: hideContacts(row.zh), at: when(row.at) })),
      sentByUs: sent.map((row) => ({ kind: row.kind === 'invite' ? '邀约' : '私信', text: hideContacts(row.text), at: when(row.at) })),
    },
  }
}

/* ------------------------------------------------------------------ 发 */

type Person = OutreachCreator & { refused?: string }
/** 按用户名在这家店里找人；对不上的位置放原因 */
async function findPeople(shop: Shop, handles: string[]): Promise<Array<Person | string>> {
  const [ledger, pool, chats] = await Promise.all([deps.ledger(shop.id), deps.pool(shop.id), deps.conversations(shop.id)])
  return handles.map((handle) => {
    if (!handle) return '有一位没写用户名'
    const own = ledger.filter((row) => handleOf(row.handle) === handle)
    const known = pool.filter((row) => handleOf(row.handle) === handle)
    const talk = chats.filter((row) => handleOf(row.handle) === handle)
    const all = [...own, ...known, ...talk]
    const ids = new Set(all.map((row) => row.creatorId).filter((id) => /^\d+$/.test(id)))
    if (ids.size !== 1) return `@${handle}：${ids.size ? '对上了好几位' : '这家店的达人里没有这位'}`
    const creatorId = [...ids][0]!
    const level = own.some((row) => (row.levelManual || row.level) === 'C')
    const refused = own.some((row) => row.blocked || row.blockHint) || known.some((row) => row.blocked || row.blockedByShop) ? '拉黑或建议拉黑的达人' : level ? 'C 级达人，不主动联系' : undefined
    return {
      creatorId, handle: all[0]!.handle, nickname: all.find((row) => row.nickname)?.nickname || all[0]!.handle, avatar: all.find((row) => row.avatar)?.avatar, refused,
      blocked: Boolean(refused), invitedIn90d: known.some((row) => row.invitedIn90d), collaborated: known.some((row) => row.collaborated) || own.some((row) => row.samplesShipped > 0 || row.orders > 0),
    }
  })
}

function stopped(snapshot: ManagerSnapshot, tool: 'creator_nudge' | 'creator_invite'): string | undefined {
  if (!snapshot.settings.areas.creators || snapshot.settings.permissions[tool] === 'off') return '店长设置里关了这类达人的事'
  if (snapshot.running) return '店长正在看店，等它看完再发'
  return brakeFor(snapshot.brakes, tool, 'creators')?.reason || snapshot.paused[tool]?.reason
}

/** 平台和达人中心的规则逐个问一遍，再合起来看今天够不够 */
async function planProblems(shop: Shop, kind: 'message' | 'invite', people: Person[]) {
  const wrong: string[] = []
  for (const person of people) {
    const one = await deps.plan({ shopId: shop.id, kind, creators: [person] })
    if (one.ready !== 1) wrong.push(`@${person.handle}：${SKIP[Object.keys(one.skipped)[0] as OutreachSkip] || '现在不能发'}`)
  }
  if (!wrong.length) {
    const all = await deps.plan({ shopId: shop.id, kind, creators: people })
    if (all.ready !== people.length) wrong.push(`今天这家店只还能发 ${all.ready} 位`)
  }
  return wrong
}
const none = (what: string, wrong: string[]) => ({ do: what, status: 'failed' as const, message: `有不能发的，这一条整个没做：${wrong.join('；')}`, detail: { wrong } })

/** 记一笔 → 建任务 → 等一会儿看结果。还在排队的说清楚，免得再发一遍 */
async function send(what: 'message' | 'invite', shop: Shop, input: OutreachStartInput, context: ClaudeSkillContext) {
  const label = what === 'message' ? '发私信' : '发邀约'
  if ((context.stillOn && !await context.stillOn()) || (context.groupOn && !await context.groupOn('creators'))) throw new Error('达人这组开关关掉了，没发')
  const action: AiManagerAction = {
    id: randomUUID(), at: context.now(), key: `creators:${what}:auto:${shop.id}:claude-${context.orderId}`, tool: what === 'message' ? 'creator_nudge' : 'creator_invite', title: `给 ${input.creators.length} 位达人${label}（${shop.name}）`,
    reason: 'Claude 办的，你点过头', by: 'auto', status: 'running', size: input.creators.length, route: '/plugins/tiktok-creator-hub?tab=outreach',
  }
  await deps.recordAction(action)
  let id: string
  try {
    id = (await deps.create(input)).id
  } catch (error) {
    const why = plainProblem(errorText(error))
    await deps.recordAction({ ...action, status: 'failed', result: `没发：${why}` })
    throw new Error(`没发：${why}`)
  }
  await deps.recordAction({ ...action, status: 'done', taskIds: [id], result: '已交给达人中心排队发，在「消息 → 任务」看进度' })
  const deadline = context.now() + SEND_WAIT
  let task = await deps.task(id)
  const open = () => task.items.some((item) => item.status === 'queued' || item.status === 'running')
  while (task.status === 'running' && open() && context.now() < deadline) { await context.wait(3000); task = await deps.task(id) }
  const detail = task.items.map((item) => {
    const unsure = item.unconfirmed || (item.status === 'failed' && /(DM|INVITE)_UNSURE/.test(item.error || ''))
    const state = unsure ? '点了发送但没看到消息，先到平台看一眼' : item.status === 'done' ? '发好了' : item.status === 'skipped' ? `没发：${SKIP[item.skip!] || '跳过了'}` : item.status === 'failed' ? `没发成：${plainProblem(item.error || '')}` : item.status === 'stopped' ? '停掉了，没发' : '还在排队'
    return { handle: item.handle, ok: item.status === 'done' && !unsure, waiting: item.status === 'queued' || item.status === 'running', unsure: Boolean(unsure), state }
  })
  const ok = detail.filter((item) => item.ok).length
  const waiting = detail.filter((item) => item.waiting).length
  const unsure = detail.filter((item) => item.unsure).length
  const notes = [waiting ? `${waiting} 位还在排队，软件会在当地白天接着发，别再下一次${['paused', 'verify'].includes(task.status) ? '（任务停住了，去「消息 → 任务」看）' : ''}` : '', unsure ? `${unsure} 位说不准发没发出去，先到平台看` : ''].filter(Boolean)
  return { do: what, status: ok === input.creators.length ? 'done' as const : ok || waiting || unsure ? 'partial' as const : 'failed' as const, message: [`${shop.name}：${ok}/${input.creators.length} 位发好`, ...notes].join('，'), detail: detail.map(({ handle, state }) => ({ handle, state })) }
}

function textProblem(value: unknown, max: number) {
  const body = typeof value === 'string' ? value : ''
  const problem = messageProblem(body, max)
  if (problem) return PROBLEM[problem] || '内容不能发'
  // 达人中心会填变量、去掉多余空格：会被改动的就不收，保证原文一字不改
  if (/\{\w+\}/.test(body) || fillMessage(body, {}) !== body) return '有 {变量}、连着的空格或首尾空行，发出去会变样，改成最后要发的原话'
  return undefined
}

async function sendMessages(command: any, context: ClaudeSkillContext) {
  const shop = await shopOf(command.shop)
  const now = context.now()
  const snapshot = await deps.manager()
  const stop = stopped(snapshot, 'creator_nudge')
  if (stop) throw new Error(`没发：${stop}`)
  const rows = list(command.to)
  const found = await findPeople(shop, rows.map((row) => handleOf(row?.handle)))
  const wrong = found.filter((item): item is string => typeof item === 'string')
  const people = found.filter((item): item is Person => typeof item !== 'string')
  const contacted = new Map<string, number>()
  const count = new Map<string, number>()
  for (const mark of await deps.marks()) {
    contacted.set(mark.creatorId, Math.max(contacted.get(mark.creatorId) || 0, mark.messagedAt || 0))
    count.set(mark.creatorId, Math.max(count.get(mark.creatorId) || 0, mark.messages))
  }
  // 几个店一起看：别的店刚找过也不打扰
  const talking = new Set<string>()
  const waiting = new Set<string>()
  const queued = new Set<string>()
  for (const { id } of await deps.shops()) {
    for (const row of await deps.conversations(id)) {
      if (row.unreply && !row.lastFromMe && !row.archived) waiting.add(row.creatorId)
      if (now - row.lastAt < TALKING_DAYS * DAY) talking.add(row.creatorId)
    }
    for (const id2 of await deps.queued(id)) queued.add(id2)
  }
  for (const person of people) {
    const id = person.creatorId
    const why = person.refused
      || (waiting.has(id) ? '他有话还没回，先用 reply 回他' : talking.has(id) ? '7 天内还在聊，别群发打扰' : queued.has(id) ? '已经排队等着发了'
        : (contacted.get(id) || 0) > now - MESSAGE_QUIET_DAYS * DAY ? `${MESSAGE_QUIET_DAYS} 天内私信过` : (count.get(id) || 0) >= MESSAGE_LIMIT_BEFORE_REPLY ? SKIP.messageLimit : '')
    if (why) wrong.push(`@${person.handle}：${why}`)
  }
  if (new Set(people.map((item) => item.creatorId)).size !== people.length) wrong.push('有人写重复了')
  const used = autoUsedToday(await deps.withDelivery(snapshot.actions, now), now, shop.id, 'creator_nudge', 'message')
  const left = Math.max(0, Math.min(snapshot.settings.caps.creators.messagesPerDay - used.messages, snapshot.settings.limits.creator_nudge - used.tool))
  if (rows.length > left) wrong.push(`今天和店长合起来只还能发 ${left} 条私信`)
  if (!wrong.length) wrong.push(...await planProblems(shop, 'message', people))
  if (wrong.length) return none('message', wrong)
  const texts = Object.fromEntries(people.map((person, index) => [person.creatorId, rows[index].text as string]))
  return send('message', shop, { shopId: shop.id, kind: 'message', creators: people, name: `Claude 办的 ${context.orderId}`, message: rows[0].text, texts, window: DAYTIME }, context)
}

async function sendInvites(command: any, context: ClaudeSkillContext) {
  const shop = await shopOf(command.shop)
  const now = context.now()
  const snapshot = await deps.manager()
  const stop = stopped(snapshot, 'creator_invite')
  if (stop) throw new Error(`没发：${stop}`)
  const found = await findPeople(shop, list(command.handles).map(handleOf))
  const wrong = found.filter((item): item is string => typeof item === 'string')
  const people = found.filter((item): item is Person => typeof item !== 'string')
  for (const person of people) if (person.refused) wrong.push(`@${person.handle}：${person.refused}`)
  if (new Set(people.map((item) => item.creatorId)).size !== people.length) wrong.push('有人写重复了')
  const own = snapshot.settings.creators
  if (command.freeSample === true && !own.freeSample) wrong.push('店长设置里没开免费样品')
  const products: OutreachProduct[] = []
  for (const row of list(command.products)) {
    const want = text(row?.product, 60)
    const hits = (await deps.goods(shop.id, want)).filter((item) => item.productId === want || hasCode(item.title, want))
    if (Number(row?.commission) > own.commission) wrong.push(`${want}：佣金 ${row.commission}% 超过你设的 ${own.commission}%`)
    if (hits.length !== 1) wrong.push(`${want}：${hits.length ? '对上了好几个商品，写商品编号' : '在售商品里没找到，写商品编号试试'}`)
    else if (!((hits[0]!.stock ?? 0) > 0)) wrong.push(`${want}：没货或查不到库存`)
    else if (products.some((item) => item.productId === hits[0]!.productId)) wrong.push(`${want}：写重复了`)
    else products.push({ productId: hits[0]!.productId, title: hits[0]!.title, thumb: hits[0]!.thumb, price: hits[0]!.price, currency: hits[0]!.currency, commission: Number(row.commission), adsCommission: own.adsCommission })
  }
  const left = Math.max(0, snapshot.settings.limits.creator_invite - autoUsedToday(await deps.withDelivery(snapshot.actions, now), now, shop.id, 'creator_invite', 'invite').tool)
  if (people.length > left) wrong.push(`今天只还能邀约 ${left} 位`)
  if (!wrong.length) wrong.push(...await planProblems(shop, 'invite', people))
  if (wrong.length) return none('invite', wrong)
  return send('invite', shop, { shopId: shop.id, kind: 'invite', creators: people, name: `Claude 办的 ${context.orderId}`, message: command.text, products, endAt: now + 30 * DAY, freeSample: command.freeSample === true, sampleAutoReview: false, window: DAYTIME }, context)
}

export const creatorSkills: ClaudeSkill[] = [
  { do: 'creators', group: 'read', about: '看达人：近 30 天成交、几天没发视频、样品拍了没、上次联系、有没有没回的消息。可写 shop、handle、top（每家列几位）', example: { do: 'creators', shop: 'LUMÉE JEWELRY', top: 30 }, max: 3, run: readCreators },
  { do: 'chat', group: 'read', about: '看和某位达人的聊天，以及我们发过的私信和邀约（只看本机存的）', example: { do: 'chat', shop: 'LUMÉE JEWELRY', handle: 'amy' }, max: 10, check: (command) => { if (!text(command.shop) || !handleOf(command.handle)) throw new Error('要写哪家店（shop）、哪位达人（handle）') }, run: readChat },
  {
    do: 'message', group: 'creators', about: '给指定达人主动发私信，每人写好最后的原话，一字不改。回他刚发来的消息用 reply。30 天内私信过、7 天内聊过的不发',
    example: { do: 'message', shop: 'LUMÉE JEWELRY', to: [{ handle: 'amy', text: 'Chào bạn! Shop có mẫu mới, bạn muốn quay thử không?' }] }, max: MESSAGE_ONCE, count: (command) => list(command.to).length,
    check: (command) => {
      const rows = list(command.to)
      if (!text(command.shop) || !rows.length) throw new Error('要写哪家店（shop）、发给谁（to）')
      if (rows.length > MESSAGE_ONCE) throw new Error(`一次最多 ${MESSAGE_ONCE} 位`)
      for (const row of rows) { const problem = textProblem(row?.text, MESSAGE_MAX); if (!handleOf(row?.handle) || problem) throw new Error(`@${handleOf(row?.handle) || '没写达人'}：${problem || '没写用户名'}`) }
    },
    run: sendMessages,
  },
  {
    do: 'invite', group: 'creators', about: '给名单里的达人发定向邀约。商品写编号或款号，佣金不能超过店长设置里的，广告佣金自动按店长设置填；freeSample 不写就是不送样品',
    example: { do: 'invite', shop: 'LUMÉE JEWELRY', handles: ['amy', 'bob'], text: 'Chào bạn! Shop mời bạn hợp tác nhé.', products: [{ product: 'A-291', commission: 15 }], freeSample: false }, max: INVITE_ONCE, count: (command) => list(command.handles).length,
    check: (command) => {
      const handles = list(command.handles)
      const products = list(command.products)
      if (!text(command.shop) || !handles.length || handles.some((item) => !handleOf(item))) throw new Error('要写哪家店（shop）、邀约谁（handles）')
      if (handles.length > INVITE_ONCE) throw new Error(`一次最多 ${INVITE_ONCE} 位`)
      const problem = textProblem(command.text, INVITE_MESSAGE_MAX)
      if (problem) throw new Error(`邀约的话${problem}`)
      if (!products.length || products.length > 10 || products.some((row) => !text(row?.product) || typeof row.commission !== 'number' || !(row.commission >= 1 && row.commission <= 80))) throw new Error('要写 1 到 10 个商品（products），每个带佣金百分比（commission）')
    },
    run: sendInvites,
  },
]
