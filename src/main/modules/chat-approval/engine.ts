/**
 * 手机审核的核心：把等店主处理的事发到手机，收到回复后走软件原来的同意 / 拒绝。
 * 三条底线：点了才办；办之前重新核对一遍；「开始办」先存盘再办，一件事绝不办两次。
 */
import { createHash, randomInt, randomUUID } from 'node:crypto'
import type { ChatApprovalSettings } from '../../../shared/chatApproval'
import { isOwner } from './binding'
import { confirmCard, digestCard, itemCard, noticeCard, stateCard } from './cards'
import { parseReply } from './parse'
import { isQuiet, pickToSend, riskOf } from './policy'
import { needsPrune, prune, type ApprovalStore } from './store'
import {
  OPEN_STATUSES,
  type Action, type Card, type Channel, type ChannelHandlers, type Db, type InboundClick, type InboundText,
  type Item, type Notice, type Row, type RowStatus, type RunResult, type Source,
} from './types'

const SECOND = 1000
const MINUTE = 60 * SECOND
const DAY = 24 * 60 * MINUTE
const BACKOFF = [10 * SECOND, MINUTE, 5 * MINUTE, 30 * MINUTE]
const CONFIRM_TTL = 10 * MINUTE
/** 断线后补收到的旧消息：超过这么久，「同意」要再确认 */
const STALE_TEXT = 10 * MINUTE
const DIGEST_GAP = 30 * MINUTE
/** 卡片更新连着失败几次，就改发一条文字 */
const UPDATE_TRIES = 3
const MEDIA_TRIES = 6
const FOLLOW_MAX = 7 * DAY

/** 还能作废、改版的；正在核对和正在办的不动，由办的那一步自己收尾 */
const LOOSE: RowStatus[] = ['queued', 'sending', 'sent', 'confirming']
const BUSY: RowStatus[] = ['deciding', 'executing', 'running']
/** 这几种没真的办过，同一件事又冒出来可以重新发 */
const REOPEN: RowStatus[] = ['superseded', 'handled_elsewhere', 'expired']
const FINAL: RowStatus[] = ['done', 'failed', 'unknown', ...REOPEN]

const CHECK_PC = '请到电脑上的软件里看一下结果，别重复点。'
const TOAST_BUSY = '正在处理，稍等一下'

type Toast = Awaited<ReturnType<ChannelHandlers['onClick']>>
type Deps = {
  store: ApprovalStore
  channel: Channel
  sources: Source[]
  settings(): ChatApprovalSettings
  now(): number
  autoPublishOn?(): Promise<boolean>
  logger?(message: string, error?: unknown): void
}

const errorText = (error: unknown) => String((error as Error)?.message || error || '没说原因').slice(0, 200)
const uuidOf = (...parts: string[]) => createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 32)
const sameKey = (row: Row, item: Item) => row.source === item.source && row.sourceId === item.sourceId && row.version === item.version
const isOver = (item: Item, now: number) => item.expiresAt !== undefined && item.expiresAt <= now
const backoff = (tries: number) => BACKOFF[Math.min(tries, BACKOFF.length) - 1] ?? BACKOFF[0]
const missingVideo = (row: Row) => row.item.media.some((media, index) => media.type === 'video' && !row.mediaMessageIds[index])
const needsVideo = (action: Action) => action === 'approve' || action === 'daily'

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const limit = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('等太久没有反应')), ms) })
  return Promise.race([work, limit]).finally(() => clearTimeout(timer))
}

/** 排队一件一件来；前一件出错不影响后一件 */
function createLane(log: (message: string, error?: unknown) => void) {
  let tail: Promise<unknown> = Promise.resolve()
  return {
    add<T>(work: () => Promise<T>): Promise<T | undefined> {
      const run = tail.then(work).catch((error) => { log('处理出错', error); return undefined })
      tail = run
      return run
    },
    tail: () => tail,
  }
}

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ'
const DIGITS = '23456789'
/** 4 位，字母数字都有，去掉容易看错的 */
function newShortId(rows: Row[]): string {
  const all = LETTERS + DIGITS
  for (;;) {
    const id = Array.from({ length: 4 }, () => all[randomInt(all.length)]).join('')
    if (/\d/.test(id) && /[A-Z]/.test(id) && !rows.some((row) => row.shortId === id)) return id
  }
}

function render(row: Row): Card {
  if (row.status === 'sending' || row.status === 'sent') return itemCard(row)
  return row.status === 'confirming' ? confirmCard(row) : stateCard(row)
}

export function createEngine(deps: Deps) {
  const { store, channel, sources, now } = deps
  const log = deps.logger || (() => undefined)
  const work = createLane(log)
  const cards = createLane(log)
  const replies = createLane(log)
  const noticeLane = createLane(log)
  /** 店主点名要看的、换了新版的：不等名额，马上单独发 */
  const forced = new Set<string>()
  const updateFails = new Map<string, { count: number; next: number }>()
  const held = new Map<string, { notice: Notice; tries: number; next: number }>()
  let digestNext = 0
  let stopped = false
  let ticking: Promise<void> | undefined
  let again = false

  const live = () => !stopped && deps.settings().enabled
  const sourceOf = (name: string) => sources.find((source) => source.name === name)

  async function snapshot(): Promise<Db> {
    return structuredClone(await store.read())
  }
  async function getRow(id: string) {
    const row = (await store.read()).rows.find((entry) => entry.id === id)
    return row && structuredClone(row)
  }
  /** 状态还是 from 里的才改；已经被别处改走就返回 undefined */
  async function move(id: string, from: RowStatus[], patch: Partial<Row>): Promise<Row | undefined> {
    return store.mutate((db) => {
      const row = db.rows.find((entry) => entry.id === id)
      if (!row || !from.includes(row.status)) return undefined
      Object.assign(row, patch, { updatedAt: now() })
      return structuredClone(row)
    })
  }

  // ---------------------------------------------------------------- 对账

  /** 旧版作废、排上新版；同一件事正在办就先不动。返回新排上的编号 */
  function admit(db: Db, item: Item, listed: Set<string>): string | undefined {
    if (db.rows.some((row) => sameKey(row, item) && !REOPEN.includes(row.status))) return undefined
    const related = db.rows.filter((row) => row.source === item.source && OPEN_STATUSES.includes(row.status)
      && (row.sourceId === item.sourceId || (row.topic === item.topic && !listed.has(row.sourceId))))
    if (related.some((row) => BUSY.includes(row.status))) return undefined
    const at = now()
    for (const row of related) Object.assign(row, { status: 'superseded', confirm: undefined, cardDirty: true, updatedAt: at })
    if (!deps.settings().kinds[item.kind] || isOver(item, at)) return undefined
    const row: Row = {
      id: randomUUID(), shortId: newShortId(db.rows), source: item.source, sourceId: item.sourceId, topic: item.topic, version: item.version,
      item: structuredClone(item), status: 'queued', mediaMessageIds: [], mediaSent: false, sendUuid: randomUUID(),
      cardDirty: false, tries: 0, createdAt: at, updatedAt: at,
    }
    db.rows.push(row)
    return row.id
  }

  async function reconcile(source: Source, rows: Row[]) {
    const items = await withTimeout(source.list(), MINUTE)
    // 单独一条读不到只跳过这一条，不当它处理完了
    const look = (sourceId: string) => withTimeout(source.get(sourceId), MINUTE).catch((error) => { log('读不到这一条', error); return undefined })
    const listed = new Set(items.map((item) => item.sourceId))
    const fresh: Item[] = []
    const closing: { id: string; by?: string }[] = []
    for (const item of items) {
      if (isOver(item, now()) || rows.some((row) => sameKey(row, item) && !REOPEN.includes(row.status))) continue
      if (!rows.some((row) => row.sourceId === item.sourceId || row.topic === item.topic)) { fresh.push(item); continue }
      // 名单可能是旧的：以前发过的，再单独读一次才算数
      const state = await look(item.sourceId)
      if (state?.state === 'open') fresh.push(state.item)
    }
    for (const row of rows.filter((entry) => LOOSE.includes(entry.status) && !listed.has(entry.sourceId))) {
      const state = await look(row.sourceId)
      if (!state) continue
      if (state.state !== 'open') closing.push({ id: row.id, by: state.by })
      else if (state.item.version !== row.version) fresh.push(state.item)
    }
    if (!fresh.length && !closing.length) return
    await store.mutate((db) => {
      for (const item of fresh) admit(db, item, listed)
      for (const { id, by } of closing) {
        const row = db.rows.find((entry) => entry.id === id)
        if (row && LOOSE.includes(row.status)) Object.assign(row, { status: 'handled_elsewhere', confirm: undefined, result: by ? `处理的人：${by}` : undefined, cardDirty: true, updatedAt: now() })
      }
    })
  }

  /** 到期的作废；等确认超时的退回去；太旧的清掉 */
  async function sweep() {
    const at = now()
    const over = (row: Row) => LOOSE.includes(row.status) && isOver(row.item, at)
    const timedOut = (row: Row) => row.status === 'confirming' && (!row.confirm || row.confirm.until <= at)
    const db = await store.read()
    if (!needsPrune(db, at) && !db.rows.some((row) => over(row) || timedOut(row))) return
    await store.mutate((next) => {
      for (const row of next.rows) {
        if (over(row)) Object.assign(row, { status: 'expired', confirm: undefined, cardDirty: true, updatedAt: at })
        else if (timedOut(row)) backToSent(row)
      }
      prune(next, at)
    })
  }

  function backToSent(row: Row) {
    Object.assign(row, { status: 'sent', confirm: undefined, decision: undefined, cardDirty: true, updatedAt: now() })
  }

  // ---------------------------------------------------------------- 发出去

  async function owner() {
    return (await store.read()).owner
  }

  /** 发还没发到的视频和图；每发到一个就记下来，重发时跳过 */
  async function sendMedia(row: Row, chatId: string, only: 'video') {
    for (const [index, media] of row.item.media.entries()) {
      if (row.mediaMessageIds[index] || media.type !== only) continue
      let messageId = ''
      try {
        messageId = (await withTimeout(channel.sendMedia(chatId, media, uuidOf(row.sendUuid, 'media', String(index))), 10 * MINUTE)).messageId
      } catch (error) {
        log('视频或图片没发出去', error)
      }
      row.mediaMessageIds[index] = messageId
      if (messageId) {
        await store.mutate((db) => {
          const saved = db.rows.find((entry) => entry.id === row.id)
          if (saved) saved.mediaMessageIds = Array.from(row.mediaMessageIds, (id) => id || '')
        })
      }
    }
  }

  async function sendRow(id: string) {
    const to = await owner()
    if (!to || !live()) return
    const row = await move(id, ['queued'], { status: 'sending' })
    if (!row) return
    // 图已经放在卡片里了，只单独发视频
    await sendMedia(row, to.chatId, 'video')
    // 发视频要一会儿，这中间可能关掉或解绑了
    if (!live()) { await move(id, ['sending'], { status: 'queued' }); return }
    const ready = await move(id, ['sending'], { mediaSent: !missingVideo(row) })
    if (!ready) return
    try {
      const { messageId } = await withTimeout(channel.sendCard(to.chatId, itemCard(ready), uuidOf(ready.sendUuid, 'card')), MINUTE)
      await move(id, ['sending'], { status: 'sent', messageId, tries: 0, nextTryAt: ready.mediaSent ? undefined : now() + BACKOFF[0], cardDirty: false })
      forced.delete(id)
    } catch (error) {
      log('卡片没发出去', error)
      await move(id, ['sending'], { status: 'queued', tries: ready.tries + 1, nextTryAt: now() + backoff(ready.tries + 1) })
    }
  }

  /** 卡先发了、视频没发到的：过会儿补发，补到了再给「通过」 */
  async function retryVideo(row: Row) {
    const to = await owner()
    if (!to || !live()) return
    await sendMedia(row, to.chatId, 'video')
    await store.mutate((db) => {
      const saved = db.rows.find((entry) => entry.id === row.id)
      if (!saved || saved.status !== 'sent') return
      saved.tries += 1
      saved.mediaSent = !missingVideo(row)
      saved.nextTryAt = saved.mediaSent || saved.tries >= MEDIA_TRIES ? undefined : now() + backoff(saved.tries + 1)
      if (saved.mediaSent) saved.cardDirty = true
    })
  }

  async function sendPending() {
    // 只有这里会发；一开始就停在「发送中」的，是上次存盘出错留下的
    if ((await store.read()).rows.some((row) => row.status === 'sending')) {
      await store.mutate((next) => { for (const row of next.rows) if (row.status === 'sending') row.status = 'queued' })
    }
    const db = await snapshot()
    const settings = deps.settings()
    const usable = db.rows.filter((row) => row.status !== 'queued' || settings.kinds[row.item.kind])
    const pick = pickToSend(usable, settings, now())
    const ahead = usable.filter((row) => forced.has(row.id) && row.status === 'queued' && (row.nextTryAt ?? 0) <= now())
    for (const id of forced) if (!db.rows.some((row) => row.id === id && ['queued', 'sending'].includes(row.status))) forced.delete(id)
    for (const row of new Set([...ahead, ...pick.single])) await sendRow(row.id)
    for (const row of db.rows) if (row.status === 'sent' && !row.mediaSent && row.nextTryAt && row.nextTryAt <= now()) await retryVideo(row)
    await sendDigest(pick.digest.filter((row) => !forced.has(row.id)))
  }

  /** 一次发不完的合成一条；同一批只说一次 */
  async function sendDigest(rows: Row[]) {
    const db = await store.read()
    const keyOf = (row: Row) => `digest:${row.id}`
    const told = new Set(db.notices.map((notice) => notice.key))
    if (!db.owner || !live() || now() < digestNext || rows.every((row) => told.has(keyOf(row)))) return
    try {
      await withTimeout(channel.sendCard(db.owner.chatId, digestCard(rows), uuidOf('digest', ...rows.map((row) => row.id))), MINUTE)
      digestNext = now() + DIGEST_GAP
      await store.mutate((next) => { for (const row of rows) if (!told.has(keyOf(row))) next.notices.push({ key: keyOf(row), at: now() }) })
    } catch (error) {
      log('汇总没发出去', error)
      digestNext = now() + MINUTE
    }
  }

  /** 文字回复：尽力发，发不出去不影响已经办的事 */
  function say(text: string, uuid: string, replyTo?: string) {
    return replies.add(async () => {
      const to = await owner()
      if (to && live()) await withTimeout(channel.sendText(to.chatId, text, uuid, replyTo), MINUTE)
    })
  }

  // ---------------------------------------------------------------- 卡片更新

  /** 排队更新，每次都按最新状态画，不会用旧的盖掉新的 */
  function flushCard(id: string) {
    return cards.add(async () => {
      const row = await getRow(id)
      const to = await owner()
      if (!row?.cardDirty || !to || !live()) return
      const fails = updateFails.get(id)
      if (fails && fails.next > now()) return
      const shown = row.messageId ? render(row) : undefined
      const settle = () => store.mutate((db) => {
        const saved = db.rows.find((entry) => entry.id === id)
        // 更新的这会儿状态又变了，就留着下次再更新
        if (saved && (!shown || JSON.stringify(render(saved)) === JSON.stringify(shown))) saved.cardDirty = false
        updateFails.delete(id)
      })
      if (!row.messageId || !shown) {
        // 还在排队的没有卡可更新
        await settle()
        return
      }
      try {
        await withTimeout(channel.updateCard(row.messageId, shown), MINUTE)
        await settle()
      } catch (error) {
        log('卡片没更新成', error)
        const count = (fails?.count || 0) + 1
        updateFails.set(id, { count, next: now() + backoff(count) })
        if (count < UPDATE_TRIES || !FINAL.includes(row.status)) return
        const text = [`${row.shortId} ${shown.title}`, shown.body].filter(Boolean).join('\n').slice(0, 1500)
        await withTimeout(channel.sendText(to.chatId, text, uuidOf(row.sendUuid, 'state', row.status), row.messageId), MINUTE)
        await settle()
      }
    })
  }

  // ---------------------------------------------------------------- 办

  async function putBack(id: string, text: string, from: RowStatus[] = ['deciding']) {
    const row = await store.mutate((db) => {
      const saved = db.rows.find((entry) => entry.id === id)
      if (!saved || !from.includes(saved.status)) return undefined
      backToSent(saved)
      return structuredClone(saved)
    })
    if (row) void say(`${row.shortId} ${text}`, randomUUID(), row.messageId)
  }

  async function decide(id: string, input: { confirmed?: boolean; mustConfirm?: boolean }) {
    try {
      await decideInner(id, input)
    } catch (error) {
      log('核对时出错', error)
      await putBack(id, '刚才出了点问题，没有办。请再试一次。').catch((failure) => log('没能退回', failure))
    }
    await flushCard(id)
    // 打字回复的人不一定会翻回去看卡，结果也用文字说一声（没办成的另外发）
    const row = await getRow(id)
    if (row?.decision?.via !== 'text' || !['confirming', 'done', 'running', ...REOPEN].includes(row.status)) return
    const said = row.status === 'confirming' ? '还没有办。请在卡片上点「确认办理」。' : stateCard(row).body
    void say(`${row.shortId} ${row.item.title}\n${said}`, randomUUID(), row.messageId)
  }

  async function decideInner(id: string, input: { confirmed?: boolean; mustConfirm?: boolean }) {
    const row = await getRow(id)
    if (row?.status !== 'deciding' || !row.decision) return
    const { action, note } = row.decision
    const source = sourceOf(row.source)
    if (!live()) return putBack(id, '手机审核已关闭，没有办。')
    if (!source) return putBack(id, '软件里找不到对应的功能，没有办。')

    let state: Awaited<ReturnType<Source['get']>>
    try {
      state = await withTimeout(source.get(row.sourceId), MINUTE)
    } catch (error) {
      log('核对时读不到', error)
      return putBack(id, '刚才读不到最新情况，没有办。请过一会儿再试。')
    }
    if (state.state !== 'open') {
      await move(id, ['deciding'], { status: 'handled_elsewhere', confirm: undefined, result: state.by ? `处理的人：${state.by}` : undefined, cardDirty: true })
      return
    }
    const item = structuredClone(state.item)
    if (item.version !== row.version) {
      if (!await move(id, ['deciding'], { status: 'superseded', confirm: undefined, cardDirty: true })) return
      const next = await store.mutate((db) => admit(db, item, new Set([item.sourceId])))
      if (next) forced.add(next)
      kick()
      return
    }
    if (isOver(row.item, now()) || isOver(item, now())) {
      await move(id, ['deciding'], { status: 'expired', confirm: undefined, cardDirty: true })
      return
    }
    if (!item.actions.includes(action)) return putBack(id, '这条现在不能这样处理，没有办。')
    if (item.source === 'review' && needsVideo(action) && deps.autoPublishOn && riskOf(item, action) === 'plain') {
      // 读不到就当开着，多问一次
      if (await deps.autoPublishOn().catch(() => true)) item.risk = { ...item.risk, [action]: 'confirm' }
    }
    const risk = riskOf(item, action)
    if (risk === 'desktopOnly') return putBack(id, item.desktopReason || '这件事要在电脑上办。')
    if (needsVideo(action) && !row.mediaSent) return putBack(id, '完整视频没发到手机，不能在这里通过，请到电脑上看。')
    // 确认之后才变成有风险的，要按新的情况再问一次
    const agreed = input.confirmed && (risk !== 'confirm' || riskOf(row.item, action) === 'confirm')
    if (!agreed && (risk === 'confirm' || input.mustConfirm || input.confirmed)) {
      await move(id, ['deciding'], { status: 'confirming', item, confirm: { nonce: randomUUID(), action, note, until: now() + CONFIRM_TTL }, cardDirty: true })
      return
    }

    // 先存盘再办：存不进去就不办，断电重启也不会再办一次
    if (!live()) return putBack(id, '手机审核已关闭，没有办。')
    let started: Row | undefined
    try {
      started = await move(id, ['deciding'], { status: 'executing', confirm: undefined, cardDirty: true })
    } catch (error) {
      log('存不了盘，没有办', error)
      return putBack(id, '电脑存不了记录，没有办。请检查硬盘空间。', ['executing'])
    }
    if (!started) return
    void flushCard(id)
    const result = await execute(source, item, action, note)
    await finish(id, ['executing'], result)
  }

  async function execute(source: Source, item: Item, action: Action, note?: string): Promise<RunResult | { status: 'handled_elsewhere'; message: string }> {
    let slow: ReturnType<typeof setTimeout> | undefined
    try {
      const limit = new Promise<RunResult>((resolve) => {
        slow = setTimeout(() => resolve({ status: 'unknown', message: `等了很久没有结果。${CHECK_PC}` }), 10 * MINUTE)
      })
      const result = await Promise.race([source.run(item, action, { note }), limit])
      if (result.status === 'running' && (!result.followId || !source.follow)) return { status: 'unknown', message: `${result.message}。${CHECK_PC}` }
      return result
    } catch (error) {
      log('办的时候出错', error)
      try {
        const state = await withTimeout(source.get(item.sourceId), MINUTE)
        if (state.state === 'handled') return { status: 'handled_elsewhere', message: state.by ? `处理的人：${state.by}` : '' }
        return { status: 'failed', message: errorText(error) }
      } catch {
        return { status: 'unknown', message: `${errorText(error)}。${CHECK_PC}` }
      }
    } finally {
      clearTimeout(slow)
    }
  }

  async function finish(id: string, from: RowStatus[], result: Awaited<ReturnType<typeof execute>>) {
    const row = await move(id, from, {
      status: result.status, result: result.message, cardDirty: true,
      ...('followId' in result && result.followId ? { followId: result.followId } : {}),
    })
    if (!row) return
    const title = `${row.shortId} ${row.item.title}`
    if (row.status === 'failed') void say(`没办成：${title}\n${result.message}`, uuidOf(row.sendUuid, 'failed'), row.messageId)
    if (row.status === 'unknown') void say(`说不准办没办成：${title}\n${result.message}`, uuidOf(row.sendUuid, 'unknown'), row.messageId)
  }

  async function followRunning() {
    for (const row of (await snapshot()).rows.filter((entry) => entry.status === 'running')) {
      const source = sourceOf(row.source)
      if (!row.followId || !source?.follow || now() - (row.decision?.at ?? row.createdAt) > FOLLOW_MAX) {
        await finish(row.id, ['running'], { status: 'unknown', message: `一直没等到结果。${CHECK_PC}` })
        continue
      }
      try {
        const result = await withTimeout(source.follow(row.followId), MINUTE)
        if (result.status !== 'running' || result.message !== row.result) await finish(row.id, ['running'], result)
      } catch (error) {
        log('跟进结果时读不到，下次再看', error)
      }
    }
  }

  // ---------------------------------------------------------------- 提醒

  function flushNotices() {
    return noticeLane.add(async () => {
      for (const [key, entry] of held) {
        const db = await store.read()
        const settings = deps.settings()
        if (!db.owner || !live() || !settings.kinds.notice || db.notices.some((notice) => notice.key === key)) { held.delete(key); continue }
        if (entry.next > now() || (!entry.notice.urgent && isQuiet(settings, now()))) continue
        try {
          await withTimeout(channel.sendCard(db.owner.chatId, noticeCard(entry.notice), uuidOf('notice', db.owner.chatId, key)), MINUTE)
          await store.mutate((next) => { next.notices.push({ key, at: now() }) })
          held.delete(key)
        } catch (error) {
          log('提醒没发出去', error)
          entry.tries += 1
          entry.next = now() + backoff(entry.tries)
        }
      }
    })
  }

  async function notify(notice: Notice): Promise<void> {
    if (!held.has(notice.key)) held.set(notice.key, { notice, tries: 0, next: 0 })
    await flushNotices()
  }

  // ---------------------------------------------------------------- 收到点击、文字

  /** 事件处理过就返回 false */
  function firstTime(db: Db, eventId: string): boolean {
    if (db.seenEvents.some((event) => event.id === eventId)) return false
    db.seenEvents.push({ id: eventId, at: now() })
    return true
  }

  /** 存不了盘：刚占住的那条退回去，不然会一直停在「正在核对」 */
  async function saveOrUndo<T>(claimed: () => string | undefined, change: (db: Db) => T): Promise<T> {
    try {
      return await store.mutate(change)
    } catch (error) {
      const id = claimed()
      if (id) await store.mutate((db) => { const row = db.rows.find((entry) => entry.id === id); if (row?.status === 'deciding') backToSent(row) }).catch(() => undefined)
      throw error
    }
  }

  async function onClick(event: InboundClick): Promise<Toast> {
    try {
      return await click(event)
    } catch (error) {
      log('点击没处理成', error)
      return { toast: '出错了，没有办，请再点一次', tone: 'error' }
    }
  }

  async function click(event: InboundClick): Promise<Toast> {
    const { rowId, op, nonce } = event.value
    if (!isOwner((await store.read()).owner, event.who)) return { toast: '只有绑定的店主能处理', tone: 'error' }
    if (!live()) return { toast: '手机审核已关闭', tone: 'warning' }
    let next: 'decide' | 'confirmed' | 'flush' | undefined
    const toast = await saveOrUndo(() => (next === 'decide' || next === 'confirmed' ? rowId : undefined), (db): Toast => {
      if (!isOwner(db.owner, event.who)) return { toast: '只有绑定的店主能处理', tone: 'error' }
      if (!firstTime(db, event.eventId)) return { toast: '已经收到了', tone: 'info' }
      const row = db.rows.find((entry) => entry.id === rowId)
      if (!row || !row.messageId || row.messageId !== event.messageId) return { toast: '这张卡已经失效，请看新的一条', tone: 'warning' }
      if (BUSY.includes(row.status)) return { toast: TOAST_BUSY, tone: 'info' }
      if (!LOOSE.includes(row.status)) return { toast: '这条已经处理过或失效了', tone: 'info' }
      if (isOver(row.item, now())) {
        Object.assign(row, { status: 'expired', confirm: undefined, cardDirty: true, updatedAt: now() })
        next = 'flush'
        return { toast: '已经过期，没有办', tone: 'warning' }
      }
      if (op === 'confirm' || op === 'cancel') {
        if (row.status !== 'confirming' || !row.confirm) return { toast: op === 'cancel' ? '已经取消了' : '确认已超时，请重新选', tone: 'warning' }
        if (row.confirm.nonce !== nonce) return { toast: '这张确认卡已经失效', tone: 'warning' }
        const late = row.confirm.until <= now()
        if (op === 'cancel' || late) {
          backToSent(row)
          next = 'flush'
          return late && op === 'confirm' ? { toast: '确认已超时，没有办，请重新选', tone: 'warning' } : { toast: '好，没有办', tone: 'info' }
        }
        Object.assign(row, { status: 'deciding', updatedAt: now() })
        next = 'confirmed'
        return { toast: '收到，正在办', tone: 'success' }
      }
      if (row.status === 'confirming') return { toast: '请先点「确认办理」或「再想想」', tone: 'info' }
      if (row.status !== 'sent') return { toast: TOAST_BUSY, tone: 'info' }
      if (!row.item.actions.includes(op)) return { toast: '这条不能这样处理', tone: 'warning' }
      if (riskOf(row.item, op) === 'desktopOnly') return { toast: '这件事要在电脑上办', tone: 'warning' }
      if (needsVideo(op) && !row.mediaSent) return { toast: '完整视频没发到，请到电脑上看', tone: 'warning' }
      claim(row, op, 'button')
      next = 'decide'
      return { toast: '收到，正在核对', tone: 'success' }
    })
    if (next === 'flush') void flushCard(rowId)
    else if (next) { const confirmed = next === 'confirmed'; void work.add(() => decide(rowId, { confirmed })) }
    return toast
  }

  function claim(row: Row, action: Action, via: 'button' | 'text', note?: string) {
    Object.assign(row, { status: 'deciding', confirm: undefined, decision: { action, ...(note ? { note } : {}), via, at: now() }, cardDirty: true, updatedAt: now() })
  }

  async function onText(event: InboundText): Promise<void> {
    if (!live() || !isOwner((await store.read()).owner, event.who)) return
    type Plan = { text?: string; digest?: Row[]; decide?: { id: string; mustConfirm: boolean }; send?: string }
    let claimed: string | undefined
    const plan = await saveOrUndo(() => claimed, (db): Plan | undefined => {
      if (!isOwner(db.owner, event.who) || !firstTime(db, event.eventId)) return undefined
      const next = readText(db, event)
      claimed = next.decide?.id
      return next
    })
    if (!plan) return
    if (plan.text) void say(plan.text, uuidOf('reply', event.eventId), event.messageId)
    if (plan.digest) {
      const rows = plan.digest
      void replies.add(async () => {
        const to = await owner()
        if (to && live()) await withTimeout(channel.sendCard(to.chatId, digestCard(rows), uuidOf('list', event.eventId)), MINUTE)
      })
    }
    if (plan.send) { forced.add(plan.send); kick() }
    if (plan.decide) { const { id, mustConfirm } = plan.decide; void work.add(() => decide(id, { mustConfirm })) }

    function readText(db: Db, { replyTo, text, at }: InboundText): Plan {
      const { shortId, intent } = parseReply(text)
      const waiting = db.rows.filter((row) => ['sent', 'confirming', 'queued', 'sending'].includes(row.status))
      if (intent.type === 'list') return waiting.length ? { digest: structuredClone(waiting) } : { text: '现在没有等你处理的事。' }
      if (intent.type === 'unclear') return { text: '没看懂，什么都没办。\n可以回「同意」，或「拒绝」加原因；回「待办」看还有哪些。' }

      const replied = replyTo ? db.rows.find((row) => row.messageId === replyTo || row.mediaMessageIds.includes(replyTo)) : undefined
      const named = shortId ? db.rows.find((row) => row.shortId === shortId) : undefined
      if (shortId && !named) return { text: `没找到编号 ${shortId}，什么都没办。回「待办」看还有哪些。` }
      if (replied && named && replied.id !== named.id) return { text: `你回复的那条是 ${replied.shortId}，写的编号是 ${named.shortId}，对不上，什么都没办。请只选一条再回一次。` }
      const onPhone = waiting.filter((row) => row.status === 'sent' || row.status === 'confirming')
      // 回复的是别的消息（汇总、提醒），不能猜是哪一条
      const target = replied || named || (!replyTo && onPhone.length === 1 ? onPhone[0] : undefined)
      if (!target) {
        if (!waiting.length) return { text: '现在没有等你处理的事。' }
        const names = (onPhone.length ? onPhone : waiting).slice(0, 8).map((row) => `${row.shortId} ${row.item.title}`)
        return { text: `你说的是哪一条？还没有办。请带上编号再回一次，比如「${intent.type === 'approve' ? '同意' : '拒绝'} ${names[0].slice(0, 4)}」：\n${names.join('\n')}` }
      }
      const name = `${target.shortId} ${target.item.title}`
      if (target.status === 'queued') return { text: `${name}\n这条还没发给你看，马上发，看完再回。`, send: target.id }
      if (target.status === 'sending' || BUSY.includes(target.status)) return { text: `${name}\n${TOAST_BUSY}。` }
      if (!LOOSE.includes(target.status)) return { text: `${name}\n这条已经处理过或失效了，没有再办。` }
      const { actions } = target.item
      const action: Action = intent.type === 'reject' ? 'reject' : actions.includes('approve') || !actions.includes('ack') ? 'approve' : 'ack'
      if (!actions.includes(action)) return { text: `${name}\n这条不能这样处理，没有办。` }
      if (riskOf(target.item, action) === 'desktopOnly') return { text: `${name}\n${target.item.desktopReason || '这件事要在电脑上办。'}没有办。` }
      if (action === 'approve' && !target.mediaSent) return { text: `${name}\n完整视频没发到手机，不能在这里通过，请到电脑上看。` }
      if (target.status === 'confirming' && action !== 'reject') return { text: `${name}\n请在那张卡上点「确认办理」，还没有办。` }
      const mustConfirm = action === 'approve' && (now() - at > STALE_TEXT || target.createdAt > at)
      claim(target, action, 'text', intent.type === 'reject' ? intent.note : undefined)
      return { decide: { id: target.id, mustConfirm } }
    }
  }

  // ---------------------------------------------------------------- 定时跑

  async function step(name: string, run: () => Promise<unknown>) {
    if (!live()) return
    try { await run() } catch (error) { log(`${name}出错`, error) }
  }

  async function tickOnce() {
    if (!live() || !await owner()) return
    const { rows } = await snapshot()
    // 哪个来源读不到，就当没看过，不动它的卡
    await Promise.all(sources.map((source) => step(`读取 ${source.name} `, () => reconcile(source, rows.filter((row) => row.source === source.name)))))
    await step('清理', sweep)
    await step('跟进结果', followRunning)
    await step('发送', sendPending)
    await step('更新卡片', async () => { for (const row of (await snapshot()).rows) if (row.cardDirty) await flushCard(row.id) })
    await step('提醒', flushNotices)
  }

  /** 有急着要发的：正在跑就等它跑完马上再来一遍 */
  function kick() {
    if (ticking) again = true
    else void tick()
  }

  /** 已经在跑就不重复跑 */
  function tick(): Promise<void> {
    if (ticking) return ticking
    ticking = (async () => {
      do { again = false; await tickOnce() } while (again)
    })().catch((error) => log('这一轮出错', error)).finally(() => { ticking = undefined })
    return ticking
  }

  return {
    /** 收拾上次没做完的。只整理记录，不连通道；要在通道开始收消息之前等它跑完 */
    async start(): Promise<void> {
      await store.mutate((db) => {
        for (const row of db.rows) {
          if (row.status === 'deciding' || row.status === 'confirming') backToSent(row)
          else if (row.status === 'executing') Object.assign(row, { status: 'unknown', result: `办到一半软件关了。${CHECK_PC}`, cardDirty: true, updatedAt: now() })
          else if (row.status === 'sending') {
            Object.assign(row, { status: 'queued', nextTryAt: undefined, updatedAt: now() })
            forced.add(row.id)
          }
        }
      })
      stopped = false
    },
    /** 不再发、不再开始办新的；正在办的那一件会自己存好结果 */
    stop(): void { stopped = true },
    tick,
    notify,
    handlers: { onClick, onText },
    /** 通道连上了就叫一声：之前没发出去的马上重发 */
    async online(): Promise<void> {
      updateFails.clear()
      digestNext = Math.min(digestNext, now() + MINUTE)
      for (const entry of held.values()) entry.next = 0
      await store.mutate((db) => {
        db.lastOnlineAt = now()
        for (const row of db.rows) if (row.status === 'queued') row.nextTryAt = undefined
      })
      kick()
    },
    /** 已发出、还没处理的 */
    async waiting(): Promise<number> {
      return (await store.read()).rows.filter((row) => ['sent', 'deciding', 'confirming'].includes(row.status)).length
    },
    /** 解绑用：手机上的旧消息全部失效，不联系通道 */
    async invalidateAll(): Promise<void> {
      forced.clear()
      held.clear()
      updateFails.clear()
      await store.mutate((db) => {
        for (const row of db.rows) {
          row.cardDirty = false
          if (!OPEN_STATUSES.includes(row.status)) continue
          // 已经开始办的不能当没办过，否则重新绑定后会再发一次
          const begun = row.status === 'executing' || row.status === 'running'
          Object.assign(row, { status: begun ? 'unknown' : 'expired', confirm: undefined, updatedAt: now(), ...(begun ? { result: `解绑时还没办完。${CHECK_PC}` } : {}) })
        }
      })
    },
    /** 测试用：等后台的活都做完 */
    async idle(): Promise<void> {
      for (let round = 0; round < 4; round += 1) {
        await ticking
        await Promise.all([work, cards, replies, noticeLane].map((lane) => lane.tail()))
      }
    },
  }
}

export type Engine = ReturnType<typeof createEngine>
