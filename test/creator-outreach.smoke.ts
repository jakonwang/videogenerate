/** 达人邀约 / 私信：店铺和后台页都是假的，不连平台，不会真的发。 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { createBody, createdId, findGroup, roomLeft, searchBody } from '../src/main/modules/creator-outreach/invite'
import { outreachRepo } from '../src/main/modules/creator-outreach/repo'
import { creatorOutreachService as service, setOutreachDepsForTest } from '../src/main/modules/creator-outreach/service'
import type { OutreachPage } from '../src/main/modules/creator-outreach/affiliatePage'
import { applyProductChange, cleanFollow, cleanOutreachSettings, cleanPlan, cleanWindow, estimateSeconds, fillMessage, followDueAt, groupName, groupTab, groupUpdateBody, isStaleGroup, messageProblem, needsFollow, parseGroupList, parsePlatformQuota, planOutreach, platformCap, shortProductName, skipReason, variantFor, windowState } from '../src/shared/creatorOutreach'
import { fillRoom, fillTarget } from '../src/main/modules/creator-outreach/invite'
import type { CreatorHubShop } from '../src/shared/creatorHub'
import { cleanNudge, cleanSampleRules, nextNudgeAt, parseMoneyText, sampleAdvice, sampleVerdict, DEFAULT_SAMPLE_RULES } from '../src/shared/creatorSamples'
import { reviewBody } from '../src/main/modules/creator-outreach/samples'
import { creatorHubRepo } from '../src/main/modules/tiktok-creator-hub/repo'
import { INBOX_AUTO_DEFAULT, cleanAutoSettings, fillReply, inboxView, nextWaiting, pickAutoReplies, ruleCategory, type InboxConversation } from '../src/shared/creatorInbox'
import { inboxService, langOf, setInboxDepsForTest } from '../src/main/modules/creator-outreach/inbox'
import { todayDone, todayItems, todayUnknown } from '../src/shared/creatorToday'
import { creatorHubService } from '../src/main/modules/tiktok-creator-hub/service'
import { inboxRepo } from '../src/main/modules/creator-outreach/repo'

const DAY = 86_400_000
let now = new Date(2026, 11, 17, 9).getTime()
const shop = { id: 'shop-a', name: 'Shop A', region: 'VN', shopId: '77', loginState: 'valid' } as CreatorHubShop
const creators = (count: number, from = 1) => Array.from({ length: count }, (_, index) => ({ creatorId: String(1000 + from + index), handle: `h${from + index}`, nickname: `N${from + index}` }))
const settle = async (until: () => boolean, ms = 4000) => {
  const end = Date.now() + ms
  while (!until()) {
    if (Date.now() > end) { console.log(JSON.stringify(service.list().map((t) => [t.kind, t.status, t.note, t.counts]))); throw new Error("timeout") }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

function testHelpers() {
  assert.equal(fillMessage('Chào {name}, {shop} hoa hồng {commission}', { name: 'Lan', shop: 'S', commission: 15 }), 'Chào Lan, S hoa hồng 15%')
  assert.equal(fillMessage('Hi {name}! {product}', { handle: 'abc' }), 'Hi abc!', 'name falls back to handle; empty vars are dropped')
  assert.equal(messageProblem('xem https://a.b', 500), 'link')
  assert.equal(messageProblem('gọi 0912345678 nhé', 500), 'phone')
  assert.equal(messageProblem('mail a@b.com', 500), 'email')
  assert.equal(messageProblem('ok', 500), undefined)
  assert.equal(messageProblem('', 500), 'empty')
  assert.equal(groupName('Mời', 0, 1), 'Mời')
  assert.equal(groupName('Mời', 1, 3), 'Mời ②')
  assert.equal(variantFor('a', ['b', 'c'], 4), 'b')
  assert.deepEqual(cleanOutreachSettings({ inviteBatch: 500, dailyInvites: -3 }).inviteBatch, 50)
  assert.equal(cleanOutreachSettings({ dailyInvites: -3 }).dailyInvites, 1)
  const settings = cleanOutreachSettings({})
  assert.ok(estimateSeconds('invite', 100, settings) > estimateSeconds('invite', 10, settings))

  assert.equal(skipReason('invite', { creatorId: '1', handle: '', nickname: '', invitedIn90d: true }, undefined, now), 'invited90d')
  assert.equal(skipReason('invite', { creatorId: '1', handle: '', nickname: '' }, { shopId: 's', creatorId: '1', invitedAt: now - 100 * DAY, messages: 0 }, now), undefined, 'old invites expire after 90 days')
  assert.equal(skipReason('message', { creatorId: '1', handle: '', nickname: '' }, { shopId: 's', creatorId: '1', messagedAt: now - 2 * DAY, messages: 5 }, now), 'messageLimit')
  assert.equal(skipReason('message', { creatorId: '1', handle: '', nickname: '', invitedIn90d: true }, undefined, now), undefined, 'DMs ignore past invites')

  const plan = planOutreach({ kind: 'invite', creators: [...creators(3), creators(1)[0], { creatorId: 'bad', handle: '', nickname: '' }, { ...creators(1, 9)[0], blocked: true }], marks: new Map(), busy: new Set([creators(1, 3)[0].creatorId]), leftToday: 1, settings, now })
  assert.deepEqual(plan.ready.map((item) => item.creatorId), ['1001'])
  assert.deepEqual(plan.skipped, { duplicate: 2, dailyLimit: 1, blocked: 1 })

  assert.equal(createBody({ name: 'G', message: 'm', endAt: 1, freeSample: true, autoReview: true, products: [], items: [] }).invitation_group.free_sample_rule.is_free_sample_auto_review, true)
  assert.equal(createBody({ name: 'G', message: 'm', endAt: 1, freeSample: false, autoReview: true, products: [], items: [] }).invitation_group.free_sample_rule.is_free_sample_auto_review, false)
  const body = createBody({ name: 'G', message: 'm', endAt: 123, freeSample: true, products: [{ productId: '9', title: '', commission: 15 }], items: [{ creatorId: '55' }] })
  assert.deepEqual(body.invitation_group.product_list, [{ product_id: '9', target_commission: 1500 }], '15% is sent as 1500; old tasks without an ads commission do not send one')
  assert.equal(body.invitation_group.end_time, '123')
  assert.equal(body.invitation_group.creator_id_list[0].base_info.creator_oec_id, '55')
  assert.equal(searchBody('G').search_params.query_items[0].key, 'G')
  assert.deepEqual(findGroup({ invitation_list: [{ id: 1, name: 'x' }, { id: 7, name: 'G', creator_cnt: 4 }] }, 'G'), { id: '7', count: 4 })
  assert.equal(roomLeft([{ id: '1', name: 'a', count: 45 }]), 5)
  assert.equal(roomLeft([]), 0)
  assert.equal(roomLeft([{ id: '', name: 'a', count: 3 }]), 0)
  assert.equal(createdId({ invitation_group: { id: 9 } }), '9')
  assert.equal(createdId({ group: { group_id: '8' } }), '8')
  assert.equal(createdId({}), '')
}

type Call = { path: string; body: any }
async function testEngine() {
  const calls: Call[] = []
  const sent: Array<{ creatorId: string; text: string }> = []
  let groupSize = 0
  let failNext: string | undefined
  let dmFail: string | undefined
  let pageOpens = 0
  let drops = 0
  let offline = false
  let loginMarks = 0
  const page: OutreachPage = {
    async api(path, body: any) {
      calls.push({ path, body })
      if (failNext) { const error = failNext; failNext = undefined; throw new Error(error) }
      if (path.endsWith('/quota/connection/check')) return { code: 0, data: { is_pass: true, quota: 99 } }
      if (path.endsWith('/invitation_group/create')) { groupSize = body.invitation_group.creator_id_list.length; return { code: 0, data: {} } }
      if (path.endsWith('/invitation_group/search')) return { code: 0, data: { invitation_list: [{ id: '555', name: body.search_params.query_items[0].key, creator_cnt: groupSize }] } }
      if (path.endsWith('/invitation_group/creators_add')) { groupSize += body.creator_ids.length; return { code: 0, data: { success_cnt: body.creator_ids.length, conflict_cnt: 0, invited_cnt: 0 } } }
      throw new Error(`unexpected ${path}`)
    },
    async sendMessage(creatorId, text) {
      if (dmFail) { const error = dmFail; dmFail = undefined; throw new Error(error) }
      sent.push({ creatorId, text })
    },
    close() {},
  }
  setOutreachDepsForTest({
    now: () => now,
    random: () => 0,
    shops: () => [shop],
    page: async () => { if (offline) throw new Error('OUTREACH_PAGE_OFFLINE'); pageOpens += 1; return page },
    release: () => undefined,
    drop: () => { drops += 1 },
    markLogin: () => { loginMarks += 1 },
    presetAdsCommission: async () => 6,
  })
  // 测试里不等：间隔设到最小，假时钟不走真的计时器
  service.saveSettings({ inviteBatch: 10, inviteGapSeconds: 5, messageGapSeconds: 8, jitterSeconds: 0, dailyInvites: 30, dailyMessages: 5 })
  const realSetTimeout = global.setTimeout
  ;(global as any).setTimeout = ((fn: () => void, ms?: number) => realSetTimeout(fn, Math.min(Number(ms) || 0, 5))) as typeof setTimeout

  try {
    // 邀约：25 人，今天上限 30；先建组（10 人），再往组里加（10 + 5）
    const plan = service.plan({ shopId: shop.id, kind: 'invite', creators: [...creators(25), { ...creators(1, 40)[0], collaborated: true }] })
    assert.equal(plan.ready, 25)
    assert.equal(plan.skipped.collaborated, 1)
    assert.equal(plan.groups, 1)
    assert.throws(() => service.create({ shopId: shop.id, kind: 'invite', creators: creators(2), name: 'x', message: 'hi', products: [] }), /PRODUCT_REQUIRED/)
    assert.throws(() => service.create({ shopId: shop.id, kind: 'invite', creators: creators(2), name: 'x', message: 'zalo.me/123', products: [{ productId: '9', title: '', commission: 10 }] }), /MESSAGE_LINK/)
    for (const adsCommission of [0, 81, 'abc' as unknown as number]) assert.throws(() => service.create({ shopId: shop.id, kind: 'invite', creators: creators(2), name: 'x', message: 'hi', products: [{ productId: '9', title: '', commission: 10, adsCommission }] }), /COMMISSION_INVALID/, `ads commission ${adsCommission}`)
    const task = service.create({ shopId: shop.id, kind: 'invite', creators: [...creators(25), { ...creators(1, 40)[0], collaborated: true }], name: 'Mời 12-17', message: 'Shop {shop} mời bạn, hoa hồng {commission}', products: [{ productId: '9', title: 'Nhẫn', commission: 10, adsCommission: 3 }, { productId: '8', title: 'Vòng', commission: 15, adsCommission: 2.5 }], endAt: now + 30 * DAY })
    assert.equal(task.counts.queued + task.counts.running, 25)
    assert.equal(task.counts.skipped, 1)
    await settle(() => service.list()[0].status === 'done')
    const done = service.detail(task.id)
    assert.equal(done.task.counts.done, 25)
    assert.deepEqual(done.task.groups, [{ id: '555', name: 'Mời 12-17', count: 25 }])
    const creates = calls.filter((call) => call.path.endsWith('/create'))
    assert.equal(creates.length, 1)
    assert.equal(creates[0].body.invitation_group.message, 'Shop Shop A mời bạn, hoa hồng 10%')
    assert.deepEqual(creates[0].body.invitation_group.product_list, [{ product_id: '9', target_commission: 1000, target_ads_commission: 300 }, { product_id: '8', target_commission: 1500, target_ads_commission: 250 }])
    assert.equal(calls.filter((call) => call.path.endsWith('/creators_add')).length, 2)
    assert.equal(outreachRepo.usedToday(shop.id, 'invite', new Date(2026, 11, 17).getTime()), 25)
    assert.ok(pageOpens >= 3, 'the page is taken per batch (kept warm by the pool)')

    // 选商品：广告佣金先带出店长设置里的，上次用的也换成它
    const picker = await service.products({ shopId: shop.id })
    assert.equal(picker.adsCommission, 6)
    assert.deepEqual(picker.last.map((item) => [item.productId, item.commission, item.adsCommission]), [['9', 10, 6], ['8', 15, 6]])

    // 同一批人再邀约：都在 90 天内，全部跳过
    assert.equal(service.plan({ shopId: shop.id, kind: 'invite', creators: creators(3) }).ready, 0)
    assert.throws(() => service.create({ shopId: shop.id, kind: 'invite', creators: creators(3), name: 'x', message: 'hi', products: [{ productId: '9', title: '', commission: 10 }] }), /NOBODY_LEFT/)
    // 今天还剩 5 个
    assert.equal(service.plan({ shopId: shop.id, kind: 'invite', creators: creators(8, 100) }).ready, 5)

    // 滑块：这个店暂停，等用户验证完继续
    now += DAY
    failNext = 'OUTREACH_VERIFY'
    const second = service.create({ shopId: shop.id, kind: 'invite', creators: creators(4, 200), name: 'B', message: 'hi', products: [{ productId: '9', title: '', commission: 10 }], endAt: now + 30 * DAY })
    await settle(() => service.list().find((item) => item.id === second.id)?.status === 'verify')
    assert.equal(service.detail(second.id).task.counts.queued, 4, 'items go back to the queue')
    assert.ok(drops >= 1, 'the page is thrown away')
    service.verified(shop.id)
    await settle(() => service.list().find((item) => item.id === second.id)?.status === 'done')

    // 私信：一个个发，带名字；平台说发满了就跳过，不算失败
    dmFail = 'OUTREACH_DM_LIMIT'
    const dm = service.create({ shopId: shop.id, kind: 'message', creators: creators(3, 300), name: '', message: 'Chào {name}!', variants: ['Hello {name}'] })
    await settle(() => service.list().find((item) => item.id === dm.id)?.status === 'done')
    const dmDetail = service.detail(dm.id)
    assert.deepEqual([dm.counts.queued, dm.counts.running], [2, 1], '建好时第一条已经在发：人数要两个加起来')
    assert.equal(dmDetail.task.counts.skipped, 1)
    assert.equal(dmDetail.task.counts.done, 2)
    assert.deepEqual(sent.map((item) => item.text), ['Hello N301', 'Chào N302!'], 'variants rotate and names are filled')
    assert.equal(outreachRepo.marks(shop.id).find((mark) => mark.creatorId === '1301')?.messages, 1)

    // 每位达人各发各的话：前面有人被跳过也不会串
    now += DAY
    const own = creators(3, 350)
    outreachRepo.markMessaged(shop.id, own[0]!.creatorId, now - 1000)
    const before = sent.length
    const each = service.create({ shopId: shop.id, kind: 'message', creators: own, name: '', message: 'x', texts: Object.fromEntries(own.map((item) => [item.creatorId, `Riêng ${item.creatorId} {name}`])) })
    await settle(() => service.list().find((item) => item.id === each.id)?.status === 'done')
    assert.deepEqual(sent.slice(before).map((item) => item.text), own.slice(1).map((item) => `Riêng ${item.creatorId} ${item.nickname}`))
    assert.throws(() => service.create({ shopId: shop.id, kind: 'message', creators: creators(1, 380), name: '', message: 'x', texts: { '1380': 'xem https://a.vn' } }), /OUTREACH_MESSAGE_LINK/)

    // 连着失败 3 次就暂停；重发失败的会重新排队
    dmFail = 'OUTREACH_DM_NO_CHAT_BUTTON'
    const failing = service.create({ shopId: shop.id, kind: 'message', creators: creators(4, 400), name: '', message: 'Chào {name}!' })
    const originalSend = page.sendMessage
    page.sendMessage = async () => { throw new Error('OUTREACH_DM_NO_CHAT_BUTTON') }
    await settle(() => service.list().find((item) => item.id === failing.id)?.status === 'paused')
    const paused = service.detail(failing.id)
    assert.equal(paused.task.note, 'failures')
    assert.equal(paused.task.counts.failed, 3)
    page.sendMessage = originalSend
    dmFail = undefined
    service.retryFailed(failing.id)
    await settle(() => service.list().find((item) => item.id === failing.id)?.status === 'done')
    const retried = service.detail(failing.id).task
    assert.equal(retried.counts.done, 3)
    assert.equal(retried.counts.skipped, 1, 'over the 5-a-day DM limit')

    // 点了发送才弹滑块：可能已经发出去，不放回队列、不重发，按联系过算
    now += DAY
    const sends = sent.length
    dmFail = 'OUTREACH_DM_UNSURE:OUTREACH_VERIFY'
    const unsure = service.create({ shopId: shop.id, kind: 'message', creators: creators(2, 600), name: '', message: 'Chào {name}!' })
    await settle(() => service.list().find((item) => item.id === unsure.id)?.status === 'verify')
    assert.deepEqual(service.detail(unsure.id).items.map((item) => [item.status, item.error]), [['failed', 'OUTREACH_DM_UNSURE'], ['queued', undefined]])
    service.verified(shop.id)
    await settle(() => service.list().find((item) => item.id === unsure.id)?.status === 'done')
    assert.throws(() => service.retryFailed(unsure.id), /OUTREACH_RETRY_NONE/, '没有能重发的要说一声，不能点了没反应')
    assert.equal(service.detail(unsure.id).items[0]!.status, 'failed', '点「重发失败的」也不重发这位')
    assert.equal(sent.length, sends + 1)
    assert.ok(outreachRepo.marks(shop.id).some((mark) => mark.creatorId === '1600' && mark.messagedAt === now))

    // 断网：平台网页都没打开，人不算失败、店铺不标成登录过期；连着 3 次就歇一会儿自己再试（不停下等人点）
    now += DAY
    offline = true
    const drop = service.create({ shopId: shop.id, kind: 'message', creators: creators(2, 700), name: '', message: 'Chào {name}!' })
    await settle(() => service.list().find((item) => item.id === drop.id)?.note === 'offline')
    assert.deepEqual([service.detail(drop.id).task.status, service.detail(drop.id).task.counts.queued, service.detail(drop.id).task.counts.failed], ['running', 2, 0])
    assert.equal(loginMarks, 0)
    offline = false
    now += 11 * 60_000
    await settle(() => service.list().find((item) => item.id === drop.id)?.status === 'done')
    assert.equal(service.detail(drop.id).task.counts.done, 2)

    // 正在发时点了停止、这一个又没发成：不能一直挂着「排队」
    now += DAY
    const halt = service.create({ shopId: shop.id, kind: 'message', creators: creators(2, 720), name: '', message: 'Chào {name}!' })
    page.sendMessage = async () => { service.stop(halt.id); throw new Error('OUTREACH_VERIFY') }
    await settle(() => service.list().find((item) => item.id === halt.id)?.status === 'stopped' && !outreachRepo.itemsWith(halt.id, ['running']).length)
    page.sendMessage = originalSend
    assert.deepEqual([service.detail(halt.id).task.counts.queued, service.detail(halt.id).task.counts.stopped], [0, 2])
    assert.equal(service.detail(halt.id).task.status, 'stopped')

    // 效果：没变就给上次那份，有新邀约就重算
    creatorHubRepo.saveShop({ ...shop, createdAt: now, updatedAt: now } as CreatorHubShop)
    const effect = await service.effect(shop.id)
    assert.equal(await service.effect(shop.id), effect)
    creatorHubRepo.saveProfile({ id: `${shop.id}:1`, shopId: shop.id, creatorId: '1', tags: [], blocked: false, updatedAt: now })
    assert.notEqual(await service.effect(shop.id), effect)

    // 私信发到一半软件关了：不重发
    const cut = { ...outreachRepo.getTask(unsure.id)!, id: 'cut-dm', status: 'paused' as const }
    outreachRepo.saveTask(cut)
    outreachRepo.addItems([{ ...service.detail(unsure.id).items[1]!, id: 'cut-1', taskId: cut.id, creatorId: '1650', status: 'running', at: now }])
    assert.equal(outreachRepo.requeueRunning(), 0)
    assert.deepEqual(outreachRepo.items(cut.id).map((item) => [item.status, item.error]), [['failed', 'OUTREACH_DM_UNSURE']])
    assert.equal(outreachRepo.lastMessaged('1650'), now)

    // 点过「停止」、正在发的那条还没回来软件就关了：重启后是「已停止」，不挂着「排队」；没停的照旧放回队列
    for (const [id, status] of [['cut-stopped', 'stopped'], ['cut-paused', 'paused']] as const) {
      outreachRepo.saveTask({ ...cut, id, kind: 'invite', status })
      outreachRepo.addItems([{ ...service.detail(unsure.id).items[1]!, id: `${id}-1`, taskId: id, creatorId: '1651', status: 'running', error: undefined, at: now }])
    }
    outreachRepo.requeueRunning()
    assert.equal(outreachRepo.items('cut-stopped')[0]!.status, 'stopped')
    assert.equal(outreachRepo.items('cut-paused')[0]!.status, 'queued')
    service.remove('cut-paused')

    // 几个店一起看：别的店今天私信过的，这个店不发；排队期间被别的店发过、或对方找过我们的，轮到时跳过
    outreachRepo.markMessaged('shop-b', '1660', now - 1000)
    assert.equal(service.plan({ shopId: shop.id, kind: 'message', creators: creators(1, 660) }).skipped.messaged, 1)
    const late = service.create({ shopId: shop.id, kind: 'message', creators: creators(3, 670), name: '', message: 'Chào {name}!' })
    outreachRepo.markMessaged('shop-b', '1671', now)
    inboxRepo.saveConversations([{ shopId: shop.id, conversationId: '9', creatorId: '1672', handle: 'h', lastText: 'shop ơi', lastAt: now + 1, creatorAt: now + 1, lastFromMe: false, unread: 1, unreply: true, updatedAt: now }])
    await settle(() => service.list().find((item) => item.id === late.id)?.status === 'done')
    assert.deepEqual(service.detail(late.id).items.map((item) => item.skip || item.status), ['done', 'messaged', 'talked'])
    now += DAY

    // 暂停、停止
    const stopping = service.create({ shopId: shop.id, kind: 'invite', creators: creators(2, 500), name: 'C', message: 'hi', products: [{ productId: '9', title: '', commission: 10 }], endAt: now + 30 * DAY })
    service.stop(stopping.id)
    await settle(() => { const counts = service.detail(stopping.id).task.counts; return counts.running === 0 && counts.queued === 0 })
    assert.equal(service.detail(stopping.id).task.status, 'stopped')
    assert.equal(service.detail(stopping.id).task.counts.stopped + service.detail(stopping.id).task.counts.done, 2)
    service.remove(stopping.id)
    assert.ok(!service.list().some((item) => item.id === stopping.id))

    // 消息页
    const conversations = service.conversations(shop.id)
    assert.ok(conversations.some((item) => item.creatorId === '1301' && item.messages[0].text === 'Hello N301'))
    assert.ok(conversations.some((item) => item.creatorId === '1001' && item.invitedAt))
  } finally {
    ;(global as any).setTimeout = realSetTimeout
  }
}

/** 平台额度：12-18 在卖家中心实录的 quota/info 返回 */
function testQuota() {
  const live = parsePlatformQuota({ code: 0, data: { quota: { quota_type: 3, max_quota: '-1', used_num: '0', is_unlimited: true, is_quota_exempt: true }, limit_rule: { reached_max_follower_cnt: '-1' }, invitation_rate_limit_info: { can_invite: true, reason: 0, effective_group_cnt_limit: 1000, group_cnt_limit_for24: 200, current_group_cnt_for24: 103 } } }, 1)!
  assert.deepEqual(live.invite, { canInvite: true, groupsLimit: 200, groupsUsed: 103, groupsLeft: 97 })
  assert.equal(live.message.unlimited, true)
  assert.equal(live.message.followerCap, undefined)
  assert.equal(platformCap('invite', live, 10), 970, '97 invitations x 10 people')
  assert.equal(platformCap('invite', live, 80), 97 * 50, 'at most 50 people per invitation')
  assert.equal(platformCap('message', live, 10), Infinity)
  const tight = parsePlatformQuota({ code: 0, data: { quota: { max_quota: '20', used_num: '18' }, limit_rule: { reached_max_follower_cnt: '50000' }, invitation_rate_limit_info: { can_invite: false } } })!
  assert.equal(tight.message.left, 2)
  assert.equal(tight.message.followerCap, 50000)
  assert.equal(platformCap('message', tight, 10), 2)
  assert.equal(platformCap('invite', tight, 10), 0, 'platform says no invitations')
  assert.equal(platformCap('invite', null, 10), Infinity, 'no quota read: only our own limit applies')
  assert.equal(parsePlatformQuota({ code: 1 }), null)
}

/* ---------------------------------------------------------- 第二期 */

const invitation = (id: string, creators: Array<[string, boolean]>, extra: Record<string, unknown> = {}) => ({
  id, name: `G${id}`, message: 'm', group_type: 1, start_time: String(now - 20 * DAY), end_time: String(now + 10 * DAY),
  contacts_info: [{ field: 42, value: '0369', title: '', country_code: 'VN#84' }],
  free_sample_rule: { has_free_sample: true, is_free_sample_auto_review: false, sample_setting_type: 0 },
  product_list: [{ product_id: '9', target_commission: 1000, target_ads_commission: 300, title: 'x' }],
  creator_id_list: creators.map(([cid, accepted]) => ({ base_info: { creator_id: cid, nick_name: 'n' + cid, user_name: 'u' + cid, creator_oec_id: cid }, product_add_cnt: accepted ? 1 : 0, group_creator_status: 0 })),
  delivery_requirements: { content_option: 1 },
  ...extra,
})

function testPhase2Helpers() {
  // 搜索接口实录的一行
  const list = parseGroupList({ code: 0, data: { total: 423, invitation_list: [{ id: '77', name: 'A', start_time: String(now - 20 * DAY), end_time: String(now + 3 * DAY), update_time: '1', creator_cnt: 50, creator_added_cnt: 1, creator_posted_cnt: 0, group_status: 1, free_sample_rule: { has_free_sample: true }, product_list: [{ product_id: '9', target_commission: 1500, target_ads_commission: 300 }, { product_id: '8', target_commission: 1000 }], sample_detail: { apply_total: 2, wait_approve_cnt: 1 } }, { id: '78', name: 'B', end_time: String(now - DAY), group_status: 1, creator_cnt: 3 }] } }, 's', new Set(['77']), now)
  assert.equal(list.total, 423)
  assert.equal(list.rows[0].accepted, 1)
  assert.equal(list.rows[0].ours, true)
  assert.deepEqual(list.rows[0].products.map((item) => [item.commission, item.adsCommission]), [[15, 3], [10, undefined]])
  assert.equal(list.rows[0].sampleApply, 2)
  assert.equal(list.rows[1].status, 'ended', 'past end time counts as ended')
  assert.equal(groupTab(list.rows[0], now), 'ending', 'ends within 7 days')
  assert.equal(isStaleGroup({ status: 'ongoing', startAt: now - 20 * DAY, accepted: 0 }, now), true)
  assert.equal(isStaleGroup({ status: 'ongoing', startAt: now - 20 * DAY, accepted: 1 }, now), false)

  const inv = invitation('5', [['1', true], ['2', false], ['3', false]])
  const plan = cleanPlan(inv, { strategy: 'cleanEnd', minDays: 7, protect: new Set(['3']), now })
  assert.deepEqual(plan.keep.map((item) => item.creatorId), ['1', '3'], 'accepted and protected stay')
  assert.deepEqual(plan.remove.map((item) => item.creatorId), ['2'])
  assert.equal(plan.end, false)
  assert.equal(cleanPlan(invitation('6', [['2', false]]), { strategy: 'cleanEnd', minDays: 7, protect: new Set(), now }).end, true)
  assert.equal(cleanPlan(invitation('6', [['2', false]]), { strategy: 'cleanKeep', minDays: 7, protect: new Set(), now }).end, false)
  assert.equal(cleanPlan(invitation('7', [['2', false]], { start_time: String(now - DAY) }), { strategy: 'cleanEnd', minDays: 7, protect: new Set(), now }).tooNew, true)

  const body = groupUpdateBody(inv, { creators: plan.keep }).invitation
  assert.equal(body.id, '5')
  assert.deepEqual(body.creator_id_list.map((item: any) => item.base_info.creator_oec_id), ['1', '3'])
  assert.deepEqual(body.product_list, [{ product_id: '9', target_commission: 1000, target_ads_commission: 300 }])
  assert.equal(body.end_time, inv.end_time)
  assert.deepEqual(body.contacts_info, [{ field: 42, value: '0369', country_code: 'VN#84' }])

  const products = [{ productId: '9', commission: 10, adsCommission: 3 }, { productId: '8', commission: 12 }]
  assert.deepEqual(applyProductChange(products, { addProducts: [{ productId: '7', title: '', commission: 15, adsCommission: 4 }], removeProductIds: ['8'], commissions: { '9': 20 } }), [{ productId: '9', commission: 20, adsCommission: 3 }, { productId: '7', commission: 15, adsCommission: 4 }])
  assert.equal(applyProductChange([{ productId: '9', commission: 10 }], { removeProductIds: ['9'] }), null, 'cannot remove the last product')

  // 定时段：越南 GMT+7，2026-12-17 是周四
  const win = cleanWindow({ from: '9:00', to: '21:00' })!
  assert.deepEqual(win, { from: '09:00', to: '21:00', weekdays: undefined })
  assert.equal(cleanWindow({ from: '09:00', to: '09:00' }), undefined)
  const utc = (h: number, d = 17) => Date.UTC(2026, 11, d, h)
  assert.deepEqual(windowState(win, utc(1), 7), { open: false, nextAt: utc(2) }, '08:00 local: wait for 09:00')
  assert.deepEqual(windowState(win, utc(3), 7), { open: true })
  assert.deepEqual(windowState(win, utc(15), 7), { open: false, nextAt: utc(2, 18) }, '22:00 local: tomorrow 09:00')
  const weekdays = { ...win, weekdays: true }
  assert.deepEqual(windowState(weekdays, utc(3, 19), 7), { open: false, nextAt: utc(2, 21) }, 'Saturday waits for Monday')
  const night = cleanWindow({ from: '20:00', to: '02:00' })!
  assert.equal(windowState(night, utc(18), 7).open, true, '01:00 local is inside 20:00-02:00')

  const follow = cleanFollow({ days: [3, 40, 9], messages: ['a', 'b', 'c'] })!
  assert.deepEqual(follow.days, [3, 14], 'at most 2 rounds, days clamped')
  assert.throws(() => cleanFollow({ days: [3], messages: ['zalo.me/1'] }), /FOLLOW_LINK/)
  assert.equal(cleanFollow({ days: [3], messages: [''] }), undefined)
  assert.equal(followDueAt(0, follow, 1), 17 * DAY)
  assert.equal(needsFollow({ invitedAt: 100, accepted: false, sampled: false }), true)
  assert.equal(needsFollow({ invitedAt: 100, accepted: true, sampled: false }), false)
  assert.equal(needsFollow({ invitedAt: 100, accepted: false, sampled: false, messagedAt: 100 + DAY }), false, 'someone messaged after the invite')
  assert.equal(needsFollow({ invitedAt: 100, accepted: false, sampled: false, messagedAt: 100 + DAY, lastFollowAt: 100 + DAY }), true, 'that message was our own first follow-up')

  assert.equal(shortProductName('$03 Dây chuyền nữ nơ bướm đính đá ngôi sao lấp lánh, thiết kế độc lạ'), 'Dây chuyền nữ nơ bướm đính đá ngôi sao lấp lánh')
  assert.equal(shortProductName('#10 Bông tai zircon thiết kế vòng nhỏ sang trọng – kiểu dáng độc lạ'), 'Bông tai zircon thiết kế vòng nhỏ sang trọng')
  assert.equal(shortProductName('Bông tai ngọc trai mix bạc S925 - Phong cách Hàn nhẹ nhàng'), 'Bông tai ngọc trai mix bạc S925')
  assert.equal(shortProductName('Khuyên tai kẹp hình cánh diều đính zircon thiết kế tối giản thanh lịch cho nữ đi tiệc'), 'Khuyên tai kẹp hình cánh diều đính zircon thiết kế')
  assert.equal(shortProductName('Bông tai bạc 925'), 'Bông tai bạc 925')
  assert.equal(fillMessage('Mời {product}!', { product: '$03 Dây chuyền nơ bướm, thiết kế' }), 'Mời Dây chuyền nơ bướm!')
  assert.equal(fillTarget([{ id: 'a', name: '', count: 50 }, { id: 'b', name: '', count: 47 }]), 1)
  assert.equal(fillRoom([{ id: 'a', name: '', count: 50 }, { id: 'b', name: '', count: 47 }]), 3)
  assert.equal(fillRoom([{ id: 'a', name: '', count: 50 }]), 0)
}

async function testGroupsEngine() {
  const calls: Call[] = []
  const groups = new Map<string, any>([
    ['901', invitation('901', [['11', true], ['12', false], ['13', false]])],
    ['902', invitation('902', [['21', false], ['22', false]])],
    ['903', invitation('903', Array.from({ length: 48 }, (_, i) => [String(3000 + i), false] as [string, boolean]), { start_time: String(now - DAY) })],
  ])
  const listRow = (inv: any) => ({ id: inv.id, name: inv.name, start_time: inv.start_time, end_time: inv.end_time, creator_cnt: inv.creator_id_list.length, creator_added_cnt: inv.creator_id_list.filter((c: any) => c.product_add_cnt).length, group_status: 1, product_list: inv.product_list })
  const page: OutreachPage = {
    async api(path, body: any) {
      calls.push({ path, body })
      if (path.endsWith('/invitation_group/search')) {
        if (body.invitation_group_status === 4) return { code: 0, data: { total: 5823, invitation_list: [] } }
        return { code: 0, data: { total: groups.size, invitation_list: [...groups.values()].map(listRow) } }
      }
      if (path.endsWith('/invitation_group/detail')) return { code: 0, data: { invitation: JSON.parse(JSON.stringify(groups.get(body.invitation_group_id))) } }
      if (path.endsWith('/invitation_group/update')) {
        const current = groups.get(body.invitation.id)
        const keep = new Set(body.invitation.creator_id_list.map((item: any) => item.base_info.creator_oec_id))
        current.creator_id_list = current.creator_id_list.filter((item: any) => keep.has(item.base_info.creator_oec_id))
        current.product_list = body.invitation.product_list
        current.end_time = body.invitation.end_time
        return { code: 0, data: {} }
      }
      if (path.endsWith('/invitation_group/terminate')) { groups.delete(body.invitation_group_id); return { code: 0, data: {} } }
      if (path.endsWith('/quota/connection/check')) return { code: 0, data: { is_pass: true } }
      if (path.endsWith('/invitation_group/creators_add')) {
        const current = groups.get(body.group_id)
        for (const id of body.creator_ids) current.creator_id_list.push({ base_info: { creator_oec_id: id }, product_add_cnt: 0 })
        return { code: 0, data: { success_cnt: body.creator_ids.length } }
      }
      throw new Error(`unexpected ${path}`)
    },
    async sendMessage() {},
    close() {},
  }
  setOutreachDepsForTest({ now: () => now, random: () => 0, shops: () => [shop], page: async () => page, release: () => undefined, drop: () => undefined, markLogin: () => undefined })
  const realSetTimeout = global.setTimeout
  ;(global as any).setTimeout = ((fn: () => void, ms?: number) => realSetTimeout(fn, Math.min(Number(ms) || 0, 5))) as typeof setTimeout
  try {
    service.groupsSync(shop.id)
    await settle(() => !service.groupsSummary(shop.id).syncing)
    const summary = service.groupsSummary(shop.id)
    assert.equal(summary.counts.ongoing, 3)
    assert.equal(summary.counts.ended, 5823)
    assert.equal(summary.stale, 1, '902: 20 days, nobody accepted')
    assert.equal(service.groupsList({ shopId: shop.id, tab: 'ongoing', acceptedOnly: true }).total, 1)
    assert.equal(service.groupsList({ shopId: shop.id, tab: 'ongoing', q: 'g902' }).rows[0].id, '902')

    const preview = service.groupsPreview({ shopId: shop.id, op: 'clean', scope: { tab: 'ongoing' }, options: { strategy: 'cleanEnd', minDays: 7 } })
    assert.deepEqual({ groups: preview.groups, remove: preview.remove, end: preview.endGroups }, { groups: 3, remove: 4, end: 1 }, '903 is too new')

    const clean = service.groupsStart({ shopId: shop.id, op: 'clean', scope: { tab: 'ongoing' }, options: { strategy: 'cleanEnd', minDays: 7 }, name: 'Clean' })
    await settle(() => service.detail(clean.id).task.status === 'done')
    const detail = service.detail(clean.id)
    assert.equal(detail.task.counts.done, 3)
    assert.deepEqual(detail.items.find((item) => item.creatorId === '901')?.result, { removed: 2, kept: 1 })
    assert.deepEqual(detail.items.find((item) => item.creatorId === '902')?.result, { removed: 2, kept: 0, ended: true })
    assert.deepEqual(detail.items.find((item) => item.creatorId === '903')?.result, { removed: 0, kept: 48 })
    assert.equal(groups.get('901').creator_id_list.length, 1)
    assert.ok(!groups.has('902'), 'empty group was ended')
    assert.equal(service.groupsList({ shopId: shop.id, tab: 'ongoing' }).total, 2, 'local list follows the result')
    assert.ok(!service.conversations(shop.id).some((item) => item.creatorId === '901'), 'group tasks are not conversations')

    // 改商品：加一个、改佣金
    const products = service.groupsStart({ shopId: shop.id, op: 'products', scope: { groupIds: ['901'] }, options: { addProducts: [{ productId: '7', title: 'x', commission: 15, adsCommission: 4 }], commissions: { '9': 20 } } })
    await settle(() => service.detail(products.id).task.status === 'done')
    assert.deepEqual(groups.get('901').product_list.map((item: any) => [item.product_id, item.target_commission, item.target_ads_commission]), [['9', 2000, 300], ['7', 1500, 400]], 'changing the commission keeps the ads commission')
    assert.throws(() => service.groupsStart({ shopId: shop.id, op: 'products', scope: { groupIds: ['901'] }, options: {} }), /NOTHING/)

    // 续期：只把到期时间往后推，不建新组、人和商品不变
    const endBefore = Number(groups.get('901').end_time)
    const peopleBefore = groups.get('901').creator_id_list.length
    const renew = service.groupsStart({ shopId: shop.id, op: 'renew', scope: { groupIds: ['901'] }, options: { days: 30 } })
    await settle(() => service.detail(renew.id).task.status === 'done')
    assert.equal(Number(groups.get('901').end_time), Math.max(endBefore, now) + 30 * DAY)
    assert.equal(groups.get('901').creator_id_list.length, peopleBefore)
    assert.equal(service.detail(renew.id).items[0].result?.endAt, Math.max(endBefore, now) + 30 * DAY)
    assert.equal(service.groupsList({ shopId: shop.id, tab: 'ongoing', q: 'g901' }).rows[0].endAt, Math.max(endBefore, now) + 30 * DAY)
    assert.equal(calls.filter((call) => call.path.endsWith('/invitation_group/create')).length, 0, 'renew never creates a group')

    // 续期断在半路：目标日先存进任务，重跑按那天核对，不会多续一次
    const target = Number(groups.get('901').end_time) + 30 * DAY
    const updates = () => calls.filter((call) => call.path.endsWith('/invitation_group/update')).length
    const renewAgain = async (id: string, renewTo: number) => {
      const task = { ...outreachRepo.getTask(renew.id)!, id, status: 'paused' as const }
      outreachRepo.saveTask(task)
      outreachRepo.addItems([{ ...outreachRepo.items(renew.id)[0]!, id: `${id}-1`, taskId: id, status: 'running', renewTo, result: undefined }])
      outreachRepo.requeueRunning()
      service.resume(id)
      await settle(() => service.detail(id).task.status === 'done')
      return service.detail(id).items[0]!
    }
    const cutUpdates = updates()
    assert.equal((await renewAgain('renew-cut', target)).status, 'done')
    assert.equal(Number(groups.get('901').end_time), target, '上次没续成：还是续到原来那天')
    assert.equal((await renewAgain('renew-cut2', target)).result?.endAt, target)
    assert.deepEqual([Number(groups.get('901').end_time), updates()], [target, cutUpdates + 1], '上次其实续成了：不再续')
    groups.get('901').end_time = String(target - 30 * DAY)

    // 补满：903 还能放 2 个
    const fillPlan = service.fillPlan({ shopId: shop.id, groupIds: ['903'], creators: creators(5, 700) })
    assert.equal(fillPlan.room, 2)
    assert.equal(fillPlan.ready, 2)
    assert.equal(fillPlan.skipped.groupFull, 3)
    const fill = service.fillStart({ shopId: shop.id, groupIds: ['903'], creators: creators(5, 700), name: 'Fill' })
    await settle(() => service.detail(fill.id).task.status === 'done')
    assert.equal(groups.get('903').creator_id_list.length, 50)
    assert.equal(calls.filter((call) => call.path.endsWith('/invitation_group/create')).length, 0, 'fill never creates a group')
    assert.equal(service.groupsList({ shopId: shop.id, tab: 'ongoing', notFull: true }).total, 1, '901 has room, 903 is now full')

    // 定时段：不在时段里就等（换一天，私信额度重新算）
    now += DAY
    const later = service.create({ shopId: shop.id, kind: 'message', creators: creators(2, 800), name: 'W', message: 'Chào {name}', window: { from: '23:00', to: '23:30' } })
    await settle(() => service.detail(later.id).task.note === 'window')
    assert.ok(service.list().find((item) => item.id === later.id)?.nextAt, 'shows when it starts')
    service.stop(later.id)

    // 自动跟进：3 个人邀约，1 天后 1 个接受了、1 个已经私信过 → 只跟进 1 个
    groups.clear()
    let created = 0
    const originalApi = page.api
    page.api = async (path, body: any) => {
      if (path.endsWith('/invitation_group/create')) {
        created += 1
        const inv = invitation('950', body.invitation_group.creator_id_list.map((item: any) => [item.base_info.creator_oec_id, false]))
        groups.set('950', inv)
        return { code: 0, data: { invitation_group: { id: '950' } } }
      }
      return originalApi(path, body)
    }
    const invite = service.create({ shopId: shop.id, kind: 'invite', creators: creators(3, 900), name: 'F', message: 'hi', products: [{ productId: '9', title: '', commission: 10 }], endAt: now + 30 * DAY, follow: { days: [1, 2], messages: ['Nhắc {name}', 'Lần cuối {name}'] } })
    await settle(() => service.detail(invite.id).task.status === 'done')
    assert.equal(created, 1)
    await service.checkFollowsNow()
    assert.equal(service.detail(invite.id).task.followTasks, undefined, 'nothing due yet')
    groups.get('950').creator_id_list[0].product_add_cnt = 1
    outreachRepo.markMessaged(shop.id, '1901', now + 3_600_000)
    now += 2 * DAY
    await service.checkFollowsNow()
    const roundId = service.detail(invite.id).task.followTasks?.[0]
    assert.ok(roundId)
    await settle(() => service.detail(roundId!).task.status === 'done')
    const round = service.detail(roundId!)
    assert.deepEqual(round.items.map((item) => [item.creatorId, item.status, item.skip]), [['1900', 'skipped', 'accepted'], ['1901', 'skipped', 'talked'], ['1902', 'done', undefined]])
    assert.equal(round.task.followOf?.round, 0)
    await service.checkFollowsNow()
    assert.equal(service.detail(roundId!).items.length, 3, 'no duplicates on the next check')
    now += 3 * DAY
    await service.checkFollowsNow()
    const round2 = service.detail(invite.id).task.followTasks?.[1]
    assert.ok(round2, 'second round for the one we followed')
    await settle(() => service.detail(round2!).task.status === 'done')
    assert.deepEqual(service.detail(round2!).items.map((item) => item.creatorId), ['1902'])
  } finally {
    ;(global as any).setTimeout = realSetTimeout
  }
}

/** 分几天发、一批里有平台不收的人、没等到答复、一种额度用完、跟进关掉 */
async function testSpread() {
  const HOUR = 3_600_000
  // 换到干净的一天，店铺当地（越南）上午 10 点
  now = Date.UTC(2027, 2, 1, 3)
  const bad = new Set<string>()
  const conflict = new Set<string>()
  const groups = new Map<string, any>()
  const sent: string[] = []
  const creates: number[] = []
  let ends: number[] = []
  let lose = 0
  let silent = false
  let strict = false
  let quota = true
  let serial = 7000
  const page: OutreachPage = {
    async api(path, body: any) {
      if (path.endsWith('/quota/connection/check')) return { code: 0, data: { is_pass: quota } }
      const add = (ids: string[]) => ids.filter((id) => !conflict.has(id)).map((id) => ({ base_info: { creator_oec_id: id }, product_add_cnt: 0 }))
      if (path.endsWith('/invitation_group/create')) {
        const ids: string[] = body.invitation_group.creator_id_list.map((item: any) => item.base_info.creator_oec_id)
        creates.push(ids.length)
        if (ids.some((id) => bad.has(id))) return { code: 50001702, message: 'create target invitation has unavailable creator or product' }
        const joined = add(ids)
        if (strict && joined.length < ids.length) return { code: 0, data: { conflict_list: ids.filter((id) => conflict.has(id)).map((id) => ({ creator_id: id })) } }
        if (silent) return { code: 0, data: {} }
        ends.push(Number(body.invitation_group.end_time))
        const id = String(++serial)
        groups.set(id, { id, name: body.invitation_group.name, creator_id_list: joined })
        // 平台其实建好了，只是没等到答复
        if (lose) { lose -= 1; throw new Error('OUTREACH_HTTP_-1') }
        return { code: 0, data: {} }
      }
      if (path.endsWith('/invitation_group/search')) return { code: 0, data: { invitation_list: [...groups.values()].filter((group) => group.name === body.search_params.query_items[0].key).map((group) => ({ id: group.id, name: group.name, creator_cnt: group.creator_id_list.length })) } }
      if (path.endsWith('/invitation_group/detail')) return { code: 0, data: { invitation: groups.get(body.invitation_group_id) } }
      if (path.endsWith('/invitation_group/creators_add')) {
        if (body.creator_ids.some((id: string) => bad.has(id))) return { code: 50001702, message: 'unavailable creator' }
        const joined = add(body.creator_ids)
        groups.get(body.group_id).creator_id_list.push(...joined)
        return { code: 0, data: { success_cnt: joined.length, conflict_cnt: body.creator_ids.length - joined.length } }
      }
      throw new Error(`unexpected ${path}`)
    },
    async sendMessage(creatorId) { sent.push(creatorId) },
    close() {},
  }
  setOutreachDepsForTest({ now: () => now, random: () => 0, shops: () => [shop], page: async () => page, release: () => undefined, drop: () => undefined, markLogin: () => undefined })
  service.saveSettings({ inviteBatch: 50, inviteGapSeconds: 5, messageGapSeconds: 8, jitterSeconds: 0, dailyInvites: 100, dailyMessages: 5 })
  const realSetTimeout = global.setTimeout
  ;(global as any).setTimeout = ((fn: () => void, ms?: number) => realSetTimeout(fn, Math.min(Number(ms) || 0, 2))) as typeof setTimeout
  const rest = (ms: number) => new Promise((resolve) => realSetTimeout(resolve, ms))
  const task = (id: string) => service.detail(id).task
  const start = (people: ReturnType<typeof creators>, name: string, extra: Record<string, unknown> = {}) => service.create({ shopId: shop.id, kind: 'invite', creators: people, name, message: 'hi', products: [{ productId: '9', title: '', commission: 10 }], endAt: now + 30 * DAY, spread: true, ...extra })
  try {
    // 250 人、每天 100：今天 100，后面 2 天
    const people = creators(250, 10_000)
    const plan = service.plan({ shopId: shop.id, kind: 'invite', creators: people, spread: true })
    assert.deepEqual([plan.ready, plan.today, plan.perDay, plan.laterDays, plan.skipped.dailyLimit], [250, 100, 100, 2, undefined])
    assert.equal(service.plan({ shopId: shop.id, kind: 'invite', creators: people }).ready, 100, '不带 spread 的（AI 店长、补满）还是老样子')
    const big = start(people, 'Big')
    await settle(() => task(big.id).note === 'dailyLimit')
    assert.deepEqual([task(big.id).counts.done, task(big.id).counts.queued, task(big.id).status], [100, 150, 'running'])
    assert.equal(service.list().find((item) => item.id === big.id)?.nextAt, Date.UTC(2027, 2, 2, 2), '明天店铺当地 9 点')

    // 邀约用完了，私信照发；排着的人再选会算重复
    const dm = service.create({ shopId: shop.id, kind: 'message', creators: creators(1, 11_000), name: '', message: 'Chào {name}!' })
    await settle(() => task(dm.id).status === 'done')
    assert.equal(service.plan({ shopId: shop.id, kind: 'invite', creators: people, spread: true }).skipped.duplicate, 150)

    // 半夜不发，到 9 点接着发；这期间拉黑的不发
    creatorHubRepo.saveProfile({ id: `${shop.id}:${people[120]!.creatorId}`, shopId: shop.id, creatorId: people[120]!.creatorId, tags: [], blocked: true, updatedAt: now })
    now = Date.UTC(2027, 2, 1, 17, 5)
    await rest(60)
    assert.equal(task(big.id).counts.done, 100, '店铺当地 0 点 5 分不发')
    now = Date.UTC(2027, 2, 2, 2, 1)
    await settle(() => task(big.id).note === 'dailyLimit' && task(big.id).counts.done >= 199)
    assert.equal(service.detail(big.id).items[120]!.skip, 'blocked')
    now += DAY
    await settle(() => task(big.id).status === 'done')
    assert.deepEqual([task(big.id).counts.done, task(big.id).counts.skipped, task(big.id).counts.failed], [249, 1, 0])
    assert.equal(new Set([...groups.values()].flatMap((group) => group.creator_id_list.map((item: any) => item.base_info.creator_oec_id))).size, 249, '一个不漏')
    assert.equal([...groups.values()].reduce((sum, group) => sum + group.creator_id_list.length, 0), 249, '一个不重')
    assert.equal(ends[ends.length - 1]! - ends[0]!, 2 * DAY, '后面建的组到期日跟着往后推')

    // 一批 50 人里 1 位平台不收：其余 49 位照发
    now += DAY
    const mixed = creators(50, 12_000)
    bad.add(mixed[33]!.creatorId)
    const split = start(mixed, 'Split')
    await settle(() => task(split.id).status === 'done')
    assert.deepEqual([task(split.id).counts.done, task(split.id).counts.failed], [49, 1])
    assert.equal(service.detail(split.id).items.find((item) => item.status === 'failed')?.creatorId, mixed[33]!.creatorId)

    // 商品有问题：谁都不收，拆到底连着 3 位不行就停下，不把 50 人全试一遍
    now += DAY
    const all = creators(50, 13_000)
    for (const item of all) bad.add(item.creatorId)
    const broken = start(all, 'Broken')
    await settle(() => task(broken.id).status === 'paused')
    assert.deepEqual([task(broken.id).note, task(broken.id).counts.failed], ['unavailable', 3])
    // 暂停的任务不占今天的名额
    assert.equal(service.plan({ shopId: shop.id, kind: 'invite', creators: creators(100, 14_000), spread: true }).today, 100)
    service.stop(broken.id)

    // 没等到答复、其实建好了：先核对，认下来，不重发
    now += DAY
    lose = 1
    const before = creates.length
    const lost = start(creators(20, 15_000), 'Lost')
    await settle(() => task(lost.id).status === 'done')
    assert.deepEqual([task(lost.id).counts.done, task(lost.id).counts.failed, creates.length - before], [20, 0, 1])

    // 平台没加进去的人不算成功，也不记成邀约过
    now += DAY
    const some = creators(10, 16_000)
    conflict.add(some[2]!.creatorId)
    const partly = start(some, 'Partly')
    await settle(() => task(partly.id).status === 'done')
    assert.deepEqual([task(partly.id).counts.done, service.detail(partly.id).items[2]!.skip], [9, 'conflict'])
    assert.ok(!outreachRepo.marks(shop.id).some((mark) => mark.creatorId === some[2]!.creatorId))

    // 有人冲突、整组没建：名单上的人跳过，其余的重新建，一共只多建一次
    now += DAY
    strict = true
    const clash = creators(40, 16_500)
    conflict.add(clash[5]!.creatorId).add(clash[20]!.creatorId)
    const once = creates.length
    const clashed = start(clash, 'Clash')
    await settle(() => task(clashed.id).status === 'done')
    strict = false
    assert.deepEqual([task(clashed.id).counts.done, task(clashed.id).counts.skipped, creates.length - once], [38, 2, 2])

    // 平台说建好了却搜不到：不算成功，也不能重发
    now += DAY
    silent = true
    const ghost = start(creators(3, 17_000), 'Ghost')
    await settle(() => task(ghost.id).status === 'done')
    silent = false
    assert.deepEqual([task(ghost.id).counts.done, service.detail(ghost.id).items[0]!.error], [0, 'OUTREACH_INVITE_UNSURE'])
    assert.throws(() => service.retryFailed(ghost.id), /RETRY_NONE/)

    // 平台额度满了：过一小时自己再试
    now += DAY
    quota = false
    const waiting = start(creators(2, 18_000), 'Quota')
    await settle(() => task(waiting.id).note === 'quota')
    assert.equal(task(waiting.id).status, 'running')
    quota = true
    now += HOUR + 1000
    await settle(() => task(waiting.id).status === 'done')
    assert.equal(task(waiting.id).counts.done, 2)

    // 跟进：对方回过话的不催；停了邀约就不再跟进；删掉的跟进不会自己又建出来
    now += DAY
    const follow = { days: [1, 1], messages: ['Nhắc 1', 'Nhắc 2'] }
    const invited = start(creators(3, 19_000), 'Follow', { follow })
    const halted = start(creators(2, 19_100), 'Halted', { follow })
    await settle(() => task(invited.id).status === 'done' && task(halted.id).status === 'done')
    service.stop(halted.id)
    inboxRepo.saveConversations([{ shopId: shop.id, conversationId: '19', creatorId: '20000', handle: 'h', lastText: 'không quan tâm', lastAt: now + HOUR, creatorAt: now + HOUR, lastFromMe: true, unread: 0, unreply: false, updatedAt: now }])
    now += DAY + HOUR
    await service.checkFollowsNow()
    const round = task(invited.id).followTasks![0]!
    await settle(() => task(round).status === 'done')
    assert.deepEqual(service.detail(round).items.map((item) => item.skip || item.status), ['talked', 'done', 'done'])
    assert.equal(task(halted.id).followTasks, undefined, '停了邀约就不跟进')
    service.remove(round)
    assert.equal(task(invited.id).followOff, true)
    now += 3 * DAY
    const count = sent.length
    await service.checkFollowsNow()
    await rest(40)
    assert.equal(sent.length, count, '删掉跟进后不再发')

    // 排着队时对方回话了：轮到时不发；再打开跟进，停下的接着发
    service.setFollow(halted.id, true)
    service.saveSettings({ dailyMessages: 1 })
    outreachRepo.addUsed(shop.id, 'message', now, 1)
    await service.checkFollowsNow()
    const late = task(halted.id).followTasks![0]!
    await settle(() => task(late).note === 'dailyLimit')
    service.setFollow(halted.id, false)
    assert.deepEqual([task(late).status, task(late).counts.stopped], ['stopped', 2])
    inboxRepo.saveConversations([{ shopId: shop.id, conversationId: '20', creatorId: '20100', handle: 'h', lastText: 'ok', lastAt: now, creatorAt: now, lastFromMe: true, unread: 0, unreply: false, updatedAt: now }])
    service.setFollow(halted.id, true)
    now += DAY
    await settle(() => task(late).status === 'done')
    assert.deepEqual(service.detail(late).items.map((item) => item.skip || item.status), ['talked', 'done'])
  } finally {
    ;(global as any).setTimeout = realSetTimeout
  }
}

function testSampleHelpers() {
  assert.equal(parseMoneyText('16.035.248₫'), 16035248)
  assert.equal(parseMoneyText('$1,234.56'), 1234.56)
  assert.equal(parseMoneyText('1.234,5 RM'), 1234.5)
  assert.equal(parseMoneyText('RM 12.5'), 12.5)
  assert.equal(parseMoneyText(''), undefined)
  const rules = cleanSampleRules({ followersMin: 1500, gmvMin: 1_000_000, platformRateMin: 0.7, noVideoMax: 2, costManualAbove: 100 })
  const ctx = { blocked: new Set<string>(), record: new Map<string, { posted: number; missed: number }>(), cost: 50 }
  const ok = { creatorId: '1', followers: 3000, creatorGmvText: '8.200.000₫', platformFulfillmentRate: 0.98 }
  assert.equal(sampleVerdict(ok, rules, ctx).verdict, 'approve')
  assert.deepEqual(sampleVerdict({ ...ok, followers: 900 }, rules, ctx).reasons, [{ code: 'followers', value: 900, min: 1500 }])
  assert.equal(sampleVerdict({ ...ok, creatorGmvText: '0₫' }, rules, ctx).verdict, 'reject')
  assert.equal(sampleVerdict(ok, rules, { ...ctx, blocked: new Set(['1']) }).reasons[0].code, 'blocked')
  const past = (posted: number, missed: number) => ({ ...ctx, record: new Map([['1', { posted, missed }]]) })
  assert.deepEqual(sampleVerdict(ok, rules, past(1, 2)), { verdict: 'reject', reasons: [{ code: 'noVideo', value: 2, max: 2, posted: 1 }] })
  assert.equal(sampleVerdict(ok, rules, past(2, 2)).verdict, 'reject')
  assert.equal(sampleVerdict(ok, rules, past(20, 2)).verdict, 'review', '发过 20 次的老达人漏 2 次，不自动拒')
  assert.equal(sampleVerdict({ ...ok, followers: 900 }, rules, past(5, 0)).verdict, 'review', '合作过的老达人粉丝少也只要人看')
  assert.equal(sampleVerdict({ ...ok, followers: 900 }, rules, { ...past(5, 0), blocked: new Set(['1']) }).verdict, 'reject', '拉黑的照样拒')
  assert.equal(sampleVerdict(ok, rules, { ...ctx, cost: 150 }).verdict, 'review', 'expensive samples need a person')
  assert.equal(sampleVerdict(ok, rules, { ...ctx, cost: undefined }).verdict, 'review', 'unknown cost with a cost cap needs a person')
  assert.equal(sampleVerdict({ ...ok, canApprove: false }, rules, ctx).verdict, 'review')
  assert.equal(sampleVerdict({ ...ok, platformFulfillmentRate: undefined }, rules, ctx).verdict, 'approve', 'no platform rate is not a reason')
  assert.equal(cleanSampleRules({ platformRateMin: 7 }).platformRateMin, 1)
  assert.equal(cleanSampleRules({ followersMin: null }).followersMin, null)
  assert.equal(cleanSampleRules({}).enabled, false)
  assert.deepEqual(reviewBody(['1', '2'], 'approve'), { group_ids: [], apply_ids: ['1', '2'], type: 1, status_type: 10, is_use_cross_regions: false })
  assert.equal(reviewBody(['1'], 'reject', 3).reject_reason, 3)
  assert.equal(reviewBody(['1'], 'reject').reject_reason, 1)
  const nudge = cleanNudge({ days: [5, 0] })
  assert.equal(nextNudgeAt(0, nudge), 5 * DAY)
  assert.equal(nextNudgeAt(0, nudge, { count: 1, lastAt: 6 * DAY }), undefined, 'second nudge off')
  assert.equal(nextNudgeAt(0, cleanNudge({ days: [5, 4] }), { count: 1, lastAt: 6 * DAY }), 10 * DAY)
  assert.equal(nextNudgeAt(0, cleanNudge({ days: [5, 4] }), { count: 2, lastAt: 10 * DAY }), undefined)
  const base = { samplesShipped: 3, fulfilled: 3, overdue: 0, gmv: 1000, sampleCost: 100, blocked: false }
  assert.equal(sampleAdvice(base), 'again')
  assert.equal(sampleAdvice({ ...base, gmv: 300 }), 'wait', 'ROI under 5x')
  assert.equal(sampleAdvice(base, { net: -1, complete: true }), 'wait', 'sold a lot but lost money after every cost')
  assert.equal(sampleAdvice({ ...base, gmv: 300 }, { net: 1, complete: true }), 'again', 'really earned')
  assert.equal(sampleAdvice({ ...base, gmv: 0 }), 'stop', 'posted 3 times, sold nothing')
  assert.equal(sampleAdvice({ ...base, fulfilled: 0, overdue: 2, gmv: 0 }), 'stop')
  assert.equal(sampleAdvice({ ...base, sampleCost: 0 }), 'again', 'no cost recorded: sold something is enough')
  assert.equal(DEFAULT_SAMPLE_RULES.onFail, 'keep')
}

async function testSamplesEngine() {
  const calls: Call[] = []
  const sent: Array<{ creatorId: string; text: string }> = []
  // 平台上的待审申请
  const pending = new Map<string, any>()
  const apply = (id: string, creator: string, followers: number, gmv = '9.000.000₫', rate = '95%') => ({ apply_deatil: {
    apply_info: { apply_id: id, curr_status: 10, product_id: '1738', product_title: '#09 Khuyên tai nơ', sku_id: 's1', create_time: String(now - DAY), expired_in: 5 * DAY, can_be_approved: true },
    creator_info: { creator_id: creator, name: `c${creator}`, nick_name: `C${creator}`, follower_num: String(followers), gmv, fulfillment_rate: rate },
  } })
  for (let i = 1; i <= 7; i += 1) pending.set(`a${i}`, apply(`a${i}`, `90${i}`, 5000))
  pending.set('a8', apply('a8', '908', 300))
  const page: OutreachPage = {
    async api(path, body: any, method) {
      calls.push({ path, body })
      if (path.endsWith('/sample/group/list')) {
        const rows = [...pending.values()]
        const start = (body.cur_page - 1) * body.page_size
        return { code: 0, agg_info: rows.slice(start, start + body.page_size), has_more: start + body.page_size < rows.length, total_count: rows.length }
      }
      if (path.endsWith('/sample/group/action')) {
        assert.ok(body.apply_ids.length <= 5, 'at most 5 per call')
        // 真实平台：通过的先变成 11（已通过、在生成样品单）还留在待审列表里；拒绝的直接没了
        for (const id of body.apply_ids) {
          if (body.type === 1) pending.get(id).apply_deatil.apply_info.curr_status = 11
          else pending.delete(id)
        }
        return { code: 0, data: {} }
      }
      if (path.endsWith('/sample/seller_setting/get')) { assert.equal(method, 'GET'); return { code: 0, data: { auto_approval: { enabled: false } } } }
      throw new Error(`unexpected ${path}`)
    },
    async sendMessage(creatorId, text) { sent.push({ creatorId, text }) },
    close() {},
  }
  // 催之前先更新样品和视频状态
  let synced = 0
  let onSync: () => void = () => undefined
  const syncSamples = async () => {
    synced += 1
    onSync()
    creatorHubRepo.saveShop({ ...creatorHubRepo.getShop(shop.id)!, stageSyncedAt: { samples: now, videos: now } })
  }
  setOutreachDepsForTest({ now: () => now, random: () => 0, shops: () => [shop], page: async () => page, release: () => undefined, drop: () => undefined, markLogin: () => undefined, syncSamples })
  const realSetTimeout = global.setTimeout
  ;(global as any).setTimeout = ((fn: () => void, ms?: number) => realSetTimeout(fn, Math.min(Number(ms) || 0, 5))) as typeof setTimeout
  try {
    // 手动「同步」读待审
    assert.equal((await service.samplesRefresh(shop.id)).pending, 8)
    let review = service.samplesReview(shop.id)
    assert.equal(review.counts.pending, 8)
    assert.equal(review.counts.reject, 1, 'a8 has 300 followers (default rule 1500)')
    assert.equal(review.rows.find((row) => row.sample.applyId === 'a8')?.reasons[0].code, 'followers')
    assert.equal(review.platformAuto, false)

    // 通过 6 个、拒绝 1 个：分成 5 + 1 + 1 三批
    const task = service.samplesStart({ shopId: shop.id, items: [...['a1', 'a2', 'a3', 'a4', 'a5', 'a6'].map((applyId) => ({ applyId, action: 'approve' as const })), { applyId: 'a8', action: 'reject' as const, reason: 1 as const }, { applyId: 'nope', action: 'approve' as const }] })
    assert.equal(service.samplesReview(shop.id).rows.find((row) => row.sample.applyId === 'a1')?.queued, 'approve')
    assert.throws(() => service.samplesStart({ shopId: shop.id, items: [{ applyId: 'a1', action: 'approve' }] }), /OUTREACH_SAMPLE_NOTHING/, 'already queued')
    await settle(() => service.detail(task.id).task.status === 'done')
    const actions = calls.filter((call) => call.path.endsWith('/group/action')).map((call: any) => [call.body.type, call.body.apply_ids.length, call.body.reject_reason])
    assert.deepEqual(actions, [[1, 5, undefined], [1, 1, undefined], [2, 1, 1]])
    assert.deepEqual(service.detail(task.id).items.map((item) => item.status), ['done', 'done', 'done', 'done', 'done', 'done', 'done'])
    assert.equal((await service.samplesRefresh(shop.id)).pending, 1, 'approved rows (status 11) are not pending')
    const local = new Map(creatorHubRepo.listSamples(shop.id).map((sample) => [sample.applyId, sample]))
    assert.equal(local.get('a1')?.stage, 'ready_to_ship')
    assert.equal(local.get('a8')?.stage, 'cancelled')
    assert.equal(local.get('a7')?.stage, 'pending_review')
    review = service.samplesReview(shop.id)
    assert.equal(review.approvedToday, 6)
    assert.equal(review.todo.toShip, 6)

    // 平台没生效（还在待审里）：算失败
    const stubborn = page.api
    page.api = async (path, body: any, method) => path.endsWith('/group/action') ? { code: 0, data: {} } : stubborn(path, body, method)
    const fail = service.samplesStart({ shopId: shop.id, items: [{ applyId: 'a7', action: 'approve' }] })
    await settle(() => service.detail(fail.id).items.every((item) => item.status === 'failed'))
    assert.match(String(service.detail(fail.id).items[0].error), /NOT_APPLIED/)
    page.api = stubborn
    service.stop(fail.id)

    // 自动审核：每天最多 7 个，今天已经通过 6 个 → 只再通过 1 个；粉丝不够的留给人看
    pending.set('a9', apply('a9', '909', 8000))
    pending.set('a10', apply('a10', '910', 200))
    service.saveSamplesRules(shop.id, { enabled: true, dailyMax: 7 })
    const preview = service.samplesRulesPreview(shop.id, { dailyMax: 7 })
    assert.deepEqual([preview.approve, preview.keep], [1, 0], 'locally only a7 is pending; 6 already approved today, cap 7')
    await service.checkSamplesNow()
    const auto = service.list(shop.id).find((row) => row.kind === 'samples' && row.auto === 'review')
    assert.ok(auto, 'auto review task created')
    await settle(() => service.detail(auto!.id).task.status === 'done')
    assert.equal(service.detail(auto!.id).items.length, 1)
    assert.equal(service.samplesReview(shop.id).approvedToday, 7)
    assert.ok(pending.has('a10'), 'a10 stays for a person (onFail keep)')

    // 催视频：到货 6 天还没发视频
    creatorHubRepo.upsertSamples([{ ...local.get('a1')!, applyId: 'z1', id: `${shop.id}:z1`, creatorId: '931', creatorHandle: 'c931', creatorNickname: 'Lan', status: 40, stage: 'awaiting_content', stageSince: now - 6 * DAY, productId: '1739', productTitle: '$03 Dây chuyền nữ nơ bướm, thiết kế', syncedAt: now }])
    let ship = service.samplesShip(shop.id)
    assert.equal(ship.counts.awaiting, 1)
    assert.equal(ship.rows.find((row) => row.sample.applyId === 'z1')?.nextNudgeAt, now - DAY)
    service.saveSamplesRules(shop.id, { enabled: false })
    service.saveSamplesNudge(shop.id, { enabled: true, days: [5, 5] })
    await service.checkSamplesNow()
    const nudgeTask = service.list(shop.id).find((row) => row.kind === 'message' && row.auto === 'nudge')
    assert.ok(nudgeTask, 'nudge DM task created')
    assert.deepEqual(service.detail(nudgeTask!.id).task.window, { from: '09:00', to: '21:00' }, '只在店铺当地白天催')
    await settle(() => service.detail(nudgeTask!.id).task.status === 'done')
    assert.equal(sent.length, 1)
    assert.equal(synced, 1, '发之前先更新过状态')
    assert.match(sent[0].text, /^Chào Lan! Mẫu Dây chuyền nữ nơ bướm đã tới/)
    ship = service.samplesShip(shop.id)
    const z1 = ship.rows.find((row) => row.sample.applyId === 'z1')!
    assert.equal(z1.nudges, 1)
    assert.equal(z1.nextNudgeAt, now + 5 * DAY)
    await service.checkSamplesNow()
    assert.equal(service.list(shop.id).filter((row) => row.auto === 'nudge').length, 1, 'not again before the next date')

    // 手动催
    assert.throws(() => service.samplesNudge({ shopId: shop.id, applyIds: ['z1'], message: 'Hi {name}, {product}?' }), /NOBODY_LEFT/, 'messaged today')
    now += 2 * DAY
    const manual = service.samplesNudge({ shopId: shop.id, applyIds: ['z1'], message: 'Hi {name}, {product}?', window: { from: '00:00', to: '23:59' } })
    assert.deepEqual(service.detail(manual[0].id).task.window, { from: '00:00', to: '23:59' })
    await settle(() => service.detail(manual[0].id).task.status === 'done')
    assert.equal(sent[sent.length - 1].text, 'Hi Lan, Dây chuyền nữ nơ bướm?')
    assert.equal(service.samplesShip(shop.id).rows.find((row) => row.sample.applyId === 'z1')?.nudges, 2)
    assert.throws(() => service.samplesNudge({ shopId: shop.id, applyIds: ['nope'] }), /OUTREACH_SAMPLE_NOTHING/)

    // 排队时对方发了视频：更新状态后发现，不催，也不算催过
    creatorHubRepo.upsertSamples([{ ...local.get('a1')!, applyId: 'z2', id: `${shop.id}:z2`, creatorId: '932', creatorHandle: 'c932', creatorNickname: 'Mai', status: 40, stage: 'awaiting_content', stageSince: now - 9 * DAY, productId: '1740', productTitle: 'Nhẫn', syncedAt: now }])
    now += DAY
    const before = sent.length
    onSync = () => creatorHubRepo.replaceVideos(shop.id, [{ id: `${shop.id}:v9`, shopId: shop.id, itemId: 'v9', title: '', postedAt: now - 60_000, creatorId: '932', creatorHandle: 'c932', productIds: ['1740'], productTitles: [], syncedAt: now } as any])
    const [late] = service.samplesNudge({ shopId: shop.id, applyIds: ['z2'], message: 'Hi {name}', window: { from: '00:00', to: '23:59' } })
    await settle(() => service.detail(late!.id).task.status === 'done')
    assert.deepEqual([service.detail(late!.id).items[0]!.skip, sent.length, service.samplesShip(shop.id).rows.find((row) => row.sample.applyId === 'z2')?.nudges], ['posted', before, 0])
    // 状态更新不成：先不催，样品显示在排队，不能再建一份；停掉后又能催
    onSync = () => { throw new Error('CREATOR_HUB_API_HTTP_-1') }
    creatorHubRepo.replaceVideos(shop.id, [])
    now += DAY
    const [held] = service.samplesNudge({ shopId: shop.id, applyIds: ['z2'], message: 'Hi {name}', window: { from: '00:00', to: '23:59' } })
    await settle(() => service.detail(held!.id).task.note === 'samplesOld')
    const wait2 = service.samplesShip(shop.id).rows.find((row) => row.sample.applyId === 'z2')!
    assert.deepEqual([sent.length, wait2.nudgeQueued, wait2.nudges, wait2.nextNudgeAt], [before, true, 0, undefined])
    assert.throws(() => service.samplesNudge({ shopId: shop.id, applyIds: ['z2'], message: 'Hi' }), /OUTREACH_SAMPLE_NOTHING/, '已经在排队')
    service.stop(held!.id)
    assert.equal(service.samplesShip(shop.id).rows.find((row) => row.sample.applyId === 'z2')?.nudgeQueued, undefined)
    creatorHubRepo.upsertSamples([{ ...local.get('a1')!, applyId: 'z2', id: `${shop.id}:z2`, creatorId: '932', status: 100, stage: 'cancelled', syncedAt: now }])
    onSync = () => undefined

    // 平台还没改状态，但本机已经有他申请后发的同款视频：算已发，不再催；别的商品、申请前的视频不算
    const clip = (id: string, productId: string, postedAt: number) => ({ id: `${shop.id}:${id}`, shopId: shop.id, itemId: id, title: '', postedAt, creatorId: '931', creatorHandle: 'c931', productIds: [productId], productTitles: [], syncedAt: now }) as any
    const appliedAt = local.get('a1')!.createdAt
    creatorHubRepo.replaceVideos(shop.id, [clip('v1', '1800', appliedAt + DAY), clip('v2', '1739', appliedAt - DAY)])
    assert.equal(service.samplesShip(shop.id).counts.awaiting, 1)
    creatorHubRepo.replaceVideos(shop.id, [clip('v3', '1739', appliedAt + DAY)])
    ship = service.samplesShip(shop.id)
    const seen = ship.rows.find((row) => row.sample.applyId === 'z1')!
    assert.deepEqual([ship.counts.awaiting, ship.counts.posted, seen.postedAt, seen.nextNudgeAt, seen.overdue], [0, 1, appliedAt + DAY, undefined, false])
    assert.throws(() => service.samplesNudge({ shopId: shop.id, applyIds: ['z1'] }), /OUTREACH_SAMPLE_NOTHING/)

    // 提交成功、核对时读不出来：算已提交（待核对），不放回队列重发
    service.saveSamplesRules(shop.id, { enabled: false })
    for (const id of ['r1', 'r2', 'r3']) pending.set(id, apply(id, `95${id[1]}`, 5000))
    await service.samplesRefresh(shop.id)
    const submits = () => calls.filter((call: any) => call.path.endsWith('/group/action') && call.body.apply_ids.some((id: string) => /^r/.test(id))).map((call: any) => call.body.apply_ids.join())
    const normal = page.api
    let broken = false
    page.api = async (path, body: any, method) => {
      if (broken && path.endsWith('/group/list')) throw new Error('OUTREACH_VERIFY')
      const result = await normal(path, body, method)
      if (path.endsWith('/group/action')) broken = true
      return result
    }
    const unread = service.samplesStart({ shopId: shop.id, items: [{ applyId: 'r1', action: 'approve' }] })
    await settle(() => service.detail(unread.id).task.status === 'done')
    assert.deepEqual(service.detail(unread.id).items.map((item) => [item.status, item.sampleQueued]), [['done', true]])
    page.api = normal
    // 提交完、记结果前软件关了：r2 平台上已经通过，重启后不再提交；r3 没提交过，接着办
    const crash = { ...outreachRepo.getTask(unread.id)!, id: 'crash-1', status: 'paused' as const }
    outreachRepo.saveTask(crash)
    const half = outreachRepo.items(unread.id)[0]!
    outreachRepo.addItems(['r2', 'r3'].map((applyId) => ({ ...half, id: `half-${applyId}`, taskId: crash.id, applyId, sampleQueued: undefined, status: 'running' as const })))
    pending.get('r2').apply_deatil.apply_info.curr_status = 11
    assert.equal(outreachRepo.requeueRunning(), 2)
    service.resume(crash.id)
    await settle(() => service.detail(crash.id).task.status === 'done')
    assert.deepEqual(service.detail(crash.id).items.map((item) => item.status), ['done', 'done'])
    assert.deepEqual(submits(), ['r1', 'r3'])
    // 样品效果
    assert.ok(Array.isArray((await service.samplesEffect(shop.id)).rows))
  } finally {
    ;(global as any).setTimeout = realSetTimeout
  }
}

function testInboxHelpers() {
  assert.equal(ruleCategory('Cho mình xin sample nhé'), 'sample')
  assert.equal(ruleCategory('hoa hồng bao nhiêu %?'), 'commission')
  assert.equal(ruleCategory('add zalo 0987654321 nhé'), 'offsite')
  assert.equal(ruleCategory('xin chào'), undefined)
  assert.equal(fillReply('Hi {name}, {commission}% for {product}', { name: 'An', commission: 15, product: 'Ring' }), 'Hi An, 15% for Ring')
  assert.equal(langOf({ locale: 'vi' }), 'vi')
  assert.equal(langOf({ locale: '' }, { region: 'TH' }), 'th')
  const off = cleanAutoSettings({ enabled: true, dailyMax: 99999, rules: { sample: { on: true, text: 'x'.repeat(5000) } } as never }, INBOX_AUTO_DEFAULT)
  assert.equal(off.dailyMax, 500)
  assert.ok(off.rules.sample.text.length <= 1000)
  assert.equal(off.rules.commission.on, INBOX_AUTO_DEFAULT.rules.commission.on)
  const base: InboxConversation = { shopId: 's', conversationId: '1', creatorId: 'c1', handle: 'a', lastText: 'sample?', lastAt: 10, lastFromMe: false, unread: 1, unreply: true, category: 'sample', categoryBy: 'ai', classifiedAt: 10, creatorAt: 10, updatedAt: 10 }
  const settings = { ...INBOX_AUTO_DEFAULT, enabled: true }
  const rows: InboxConversation[] = [
    base,
    { ...base, conversationId: '2', categoryBy: 'rule' }, // 关键词分的不自动发
    { ...base, conversationId: '3', autoReplied: ['sample'] }, // 回过了
    { ...base, conversationId: '4', category: 'no' }, // 拒绝不回
    { ...base, conversationId: '5', lastFromMe: true }, // 我最后说的
    { ...base, conversationId: '6', classifiedAt: 5 }, // 分类是旧消息的
    { ...base, conversationId: '7', category: 'yes' }, // 愿意合作默认关
    { ...base, conversationId: '8', category: 'commission' },
  ]
  assert.deepEqual(pickAutoReplies(rows, settings, 0).map((item) => item.conversation.conversationId), ['1', '8'])
  assert.deepEqual(pickAutoReplies(rows, settings, settings.dailyMax - 1).length, 1)
  assert.equal(pickAutoReplies(rows, { ...settings, enabled: false }, 0).length, 0)
  const view = inboxView([...rows, { ...base, conversationId: '9', archived: true }], { shopId: 's', filter: 'unreply', category: 'sample' })
  assert.equal(view.counts.archived, 1)
  assert.ok(view.rows.every((row) => row.category === 'sample' && !row.archived))
}

import { threadMoved } from '../src/main/modules/creator-outreach/inboxPage'
async function testInboxEngine() {
  // 发之前在聊天里再核对：最新一条还是你看过的那条才发
  const said = (at: number, fromMe = false) => ({ id: String(at), text: 'x', at, fromMe, card: false })
  assert.equal(threadMoved([said(5, true), said(10)], 10), null)
  assert.equal(threadMoved([said(10), said(11)], 10), 'INBOX_NEW_MESSAGE')
  assert.equal(threadMoved([said(10), said(11, true)], 10), 'INBOX_ALREADY_REPLIED')
  assert.equal(threadMoved([], 10), 'INBOX_NOT_CHECKED')
  const inboxShop = { id: 'shop-in', name: 'Inbox Shop', region: 'VN', shopId: '99', loginState: 'valid', backend: 'seller' } as CreatorHubShop
  let raw = [
    { conversationId: '101', creatorId: 'c101', handle: 'alpha', locale: 'vi', unread: 1, unreply: true, last: { id: 'm1', text: 'Cho em xin mẫu với ạ', at: 1000, fromMe: false, card: false } },
    { conversationId: '102', creatorId: 'c102', handle: 'beta', locale: 'vi', unread: 0, unreply: false, last: { id: 'm2', text: 'Hello', at: 900, fromMe: true, card: false } },
  ]
  const sent: Array<{ id: string; handle: string; text: string }> = []
  let unsure = ''
  let wrong = ''
  let clock = 5000
  let listed = 0
  let onAi: (() => void) | undefined
  const chats = new Map<string, Array<{ id: string; text: string; at: number; fromMe: boolean; card: boolean }>>()
  const checks: Array<{ ok: boolean; problem?: string }> = []
  const writes: string[] = []
  const pushed: unknown[] = []
  const off = inboxService.onChanged((payload) => pushed.push(payload))
  setInboxDepsForTest({
    now: () => clock,
    shops: () => [inboxShop],
    wait: async () => undefined,
    markLogin: () => undefined,
    use: async (_target, work) => work({
      list: async (max: number) => { listed = max; return { rows: raw, unreply: 7, more: true } },
      thread: async (id: string) => chats.get(id) || [{ id: 'm0', text: 'Plan card', at: 800, fromMe: true, card: true }, { id: 'm1', text: 'Cho em xin mẫu với ạ', at: 1000, fromMe: false, card: false }].filter(() => id === '101').concat(raw.filter((row) => row.conversationId === id && row.last.id !== 'm1').map((row) => row.last)),
      reply: async (id: string, handle: string, text: string) => { if (id === wrong) throw new Error('INBOX_WRONG_CHAT'); if (id === unsure) { sent.push({ id, handle, text }); throw new Error('INBOX_SEND_UNSURE') } sent.push({ id, handle, text }) },
      close: () => undefined,
    } as never),
    ai: async (system: string, prompt: string) => {
      if (system.includes('sort replies')) onAi?.()
      if (system.includes('sort replies')) return JSON.stringify(prompt.split('\n').map((_line, i) => ({ i, category: 'sample', zh: '能给我样品吗', reason: '要样品' })))
      if (system.includes('numbered chat message')) return JSON.stringify(['能给我样品吗'])
      if (system.includes('You check a reply')) return JSON.stringify(checks.shift() ?? { ok: true })
      if (system.includes('You answer TikTok creators')) { writes.push(prompt); return '{"about":"样品","asking":"要样品","sure":true,"zh":"好的，马上审核","text":"Vâng, mình duyệt ngay"}' }
      if (system.includes('Reply with JSON only')) return '{"zh":"好的，马上审核","text":"Vâng, mình duyệt ngay"}'
      return prompt.includes('正在路上') ? 'VI: đang trên đường' : 'VI: chào bạn'
    },
  })
  // 第一次读：分好类，自动回复默认关，什么都不发
  let page = await inboxService.refresh(inboxShop.id)
  assert.equal(page.rows.length, 2)
  assert.equal(page.platformUnreply, 7)
  const alpha = page.rows.find((row) => row.handle === 'alpha')!
  assert.equal(alpha.category, 'sample')
  assert.equal(alpha.categoryBy, 'ai')
  assert.equal(alpha.lastZh, '能给我样品吗')
  assert.equal(sent.length, 0)
  assert.equal(pushed.length, 0) // 第一次读不弹「新回复」
  // 打开会话：存下聊天记录并翻译
  // 这次谈的货：最近一次发成功的邀约；没发成的不算
  const dealTask = (id: string, createdAt: number, status: string) => {
    outreachRepo.saveTask({ id, shopId: inboxShop.id, kind: 'invite', status: 'done', createdAt, products: [{ productId: id, title: `款 ${id}`, commission: 12 }, { productId: 'x', title: 'x', commission: 10 }] } as never)
    outreachRepo.addItems([{ id: `${id}-1`, taskId: id, creatorId: 'c101', handle: 'alpha', shopId: inboxShop.id, status, at: createdAt } as never])
  }
  dealTask('deal-old', 10, 'done')
  dealTask('deal-failed', 20, 'failed')
  const thread = await inboxService.thread({ shopId: inboxShop.id, conversationId: '101' })
  assert.deepEqual(thread.deal, { title: '款 deal-old', thumb: undefined, commission: 12, more: 1, at: 10 })
  assert.equal(thread.messages.length, 2)
  assert.equal(thread.messages[1].zh, '能给我样品吗')
  assert.equal(thread.conversation.unread, 0)
  // 用户改分类、建议回复
  assert.equal(inboxService.setCategory({ shopId: inboxShop.id, conversationId: '102', category: 'other' }).categoryBy, 'user')
  const suggestion = await inboxService.suggest({ shopId: inboxShop.id, conversationId: '101' })
  assert.equal(suggestion.lang, 'vi')
  assert.ok(suggestion.text.includes('duyệt'))
  assert.equal(suggestion.sure, true)
  assert.equal(writes.length, 1)
  // 没答到点子上：带着问题重写一次；还不行就要你看
  checks.push({ ok: false, problem: 'WRONG' }, { ok: true })
  assert.equal((await inboxService.suggest({ shopId: inboxShop.id, conversationId: '101', fresh: true })).sure, true)
  assert.ok(writes[2].includes('WRONG'))
  checks.push({ ok: false }, { ok: false })
  assert.equal((await inboxService.suggest({ shopId: inboxShop.id, conversationId: '101' })).sure, false)
  // 打开自动回复：达人发了新消息 → 回 1 次，再读不重复回
  inboxService.saveAutoSettings(inboxShop.id, { enabled: true, window: null as never })
  raw = [{ ...raw[0], unread: 2, last: { id: 'm3', text: 'Gửi mẫu cho em nhé', at: 2000, fromMe: false, card: false } }, raw[1]]
  page = await inboxService.refresh(inboxShop.id)
  assert.equal(pushed.length, 1)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].handle, 'alpha')
  assert.ok(sent[0].text.startsWith('VI:'))
  const after = inboxRepo.conversation(inboxShop.id, '101')!
  assert.deepEqual(after.autoReplied, ['sample'])
  assert.equal(after.lastFromMe, true)
  assert.equal(inboxService.autoSettings(inboxShop.id).usedToday, 1)
  raw = [{ ...raw[0], last: { id: 'm4', text: 'Mẫu đâu rồi ạ', at: 3000, fromMe: false, card: false } }, raw[1]]
  await inboxService.refresh(inboxShop.id)
  assert.equal(sent.length, 1) // 同一个达人同一类只回 1 次
  // 手动回复
  await inboxService.send({ shopId: inboxShop.id, conversationId: '102', text: 'Cảm ơn bạn', zh: '谢谢' })
  assert.equal(sent.length, 2)
  const summary = inboxService.summary(inboxShop.id)
  assert.equal(summary[0].unreply, 1)
  // 拉去站外的不算「在等你」，数量还照平台的
  assert.equal(summary[0].oldestWaitMs, 2000)
  inboxService.setCategory({ shopId: inboxShop.id, conversationId: '101', category: 'offsite' })
  const spam = inboxService.summary(inboxShop.id)[0]
  assert.equal(spam.unreply, 1)
  assert.ok(!spam.oldestWaitMs)
  // 有一位核对不上是不是他：跳过他，后面的照样回
  wrong = '103'
  raw = ['103', '104'].map((id, index) => ({ conversationId: id, creatorId: `c${id}`, handle: `h${id}`, locale: 'vi', unread: 1, unreply: true, last: { id: `n${id}`, text: 'Gửi mẫu cho em nhé', at: 4000 + index, fromMe: false, card: false } }))
  await inboxService.refresh(inboxShop.id)
  assert.deepEqual(sent.slice(2).map((item) => item.id), ['104'])

  // 往前补读：读得更深；补出来的旧会话不弹「新回复」
  const pushes = pushed.length
  clock = 100 * DAY
  inboxService.saveAutoSettings(inboxShop.id, { enabled: false })
  const row = (id: string, at: number, text: string) => ({ conversationId: id, creatorId: `c${id}`, handle: `h${id}`, locale: 'vi', unread: 1, unreply: true, last: { id: `x${id}-${at}`, text, at, fromMe: false, card: false } })
  raw = [row('200', 90 * DAY, 'Gửi mẫu cho em nhé')]
  await inboxService.refresh(inboxShop.id)
  raw = [...raw, row('201', 10 * DAY, 'Mẫu')]
  page = await inboxService.refresh(inboxShop.id, true)
  assert.deepEqual([listed, page.more, pushed.length - pushes], [320, true, 1])

  // 他回复过：「连发 5 条没回」重新数
  for (let i = 0; i < 5; i += 1) outreachRepo.markMessaged(inboxShop.id, 'c202', clock - DAY)
  raw = [row('202', clock - 1000, 'Dạ')]
  await inboxService.refresh(inboxShop.id)
  assert.equal(outreachRepo.marks(inboxShop.id).find((mark) => mark.creatorId === 'c202')!.messages, 0)

  // AI 分类时你归档、改了分类：以你的为准
  raw = [row('202', clock, 'Dạ')]
  onAi = () => { inboxService.archive({ shopId: inboxShop.id, conversationId: '202', archived: true }) }
  await inboxService.refresh(inboxShop.id)
  onAi = undefined
  assert.equal(inboxRepo.conversation(inboxShop.id, '202')!.archived, true)

  // 中文发不出去；没确认发出去的先核对，平台上有就不重发，没有才许重发
  await assert.rejects(inboxService.send({ shopId: inboxShop.id, conversationId: '200', text: '样品已经通过了' }), /INBOX_CHINESE_TEXT/)
  const inbound = { id: 'x200', text: 'Gửi mẫu cho em nhé', at: 90 * DAY, fromMe: false, card: false }
  chats.set('200', [inbound])
  unsure = '200'
  const tries = sent.length
  let live = await inboxService.send({ shopId: inboxShop.id, conversationId: '200', text: 'Mình gửi nhé' })
  unsure = ''
  assert.equal(live.messages.at(-1)!.state, 'unsure')
  assert.ok(live.conversation.unsureAt)
  await assert.rejects(inboxService.send({ shopId: inboxShop.id, conversationId: '200', text: 'Mình gửi nhé' }), /INBOX_CHECK_FIRST/)
  clock += 61_000
  live = await inboxService.thread({ shopId: inboxShop.id, conversationId: '200' })
  assert.deepEqual([live.messages.at(-1)!.state, live.conversation.unsureAt, live.conversation.unreply, live.conversation.lastFromMe], ['lost', undefined, true, false])
  unsure = '200'
  await inboxService.send({ shopId: inboxShop.id, conversationId: '200', text: 'Mình gửi nhé' })
  unsure = ''
  chats.set('200', [inbound, { id: 'p1', text: 'Mình  gửi nhé', at: clock - 2000, fromMe: true, card: false }])
  await assert.rejects(inboxService.send({ shopId: inboxShop.id, conversationId: '200', text: 'Mình gửi nhé' }), /INBOX_ALREADY_SENT/)
  assert.equal(sent.length - tries, 2)
  const bubbles = (await inboxService.thread({ shopId: inboxShop.id, conversationId: '200', local: true })).messages.filter((item) => item.fromMe && item.state !== 'lost')
  assert.deepEqual(bubbles.map((item) => [item.messageId, item.by]), [['p1', 'app']])

  // 自动回复：样品已寄出的按真实进度回；聊天里还有投诉的留给人；一位发不了接着下一位
  clock += DAY
  inboxService.saveAutoSettings(inboxShop.id, { enabled: true, window: null as never })
  raw = ['301', '302', '303', '304'].map((id, i) => row(id, clock - 10 + i, 'Mẫu của em đâu ạ'))
  for (const item of raw) chats.set(item.conversationId, [item.last])
  chats.set('302', [{ id: 'z', text: 'Hàng bị hỏng rồi shop', at: clock - 5000, fromMe: false, card: false }, raw[1].last])
  wrong = '303'
  const sample = (creatorId: string, stage: 'shipped' | 'awaiting_content') => ({ id: `${inboxShop.id}:${creatorId}`, shopId: inboxShop.id, applyId: creatorId, creatorId, creatorHandle: creatorId, creatorNickname: '', productId: '1', productTitle: 'Khuyên tai', skuId: '', status: 30, stage, hasSampleOrder: true, createdAt: clock - DAY, platformOverdue: false, syncedAt: clock }) as any
  creatorHubRepo.upsertSamples([sample('c301', 'shipped')])
  const base = sent.length
  await inboxService.refresh(inboxShop.id)
  assert.deepEqual(sent.slice(base).map((item) => item.id).sort(), ['301', '304'])
  assert.match(sent.slice(base).find((item) => item.id === '301')!.text, /trên đường/)

  // 关键词猜的「拒绝」不归档；「没收到货」不算拒绝
  assert.equal(ruleCategory('Em không nhận được hàng'), undefined)
  // 回完一位接着往下；到底了从头找跳过的；都回完了就没有
  const ids = (text: string) => [...text].map((conversationId) => ({ conversationId }))
  assert.equal(nextWaiting(ids('abc'), ids('ac'), 'b')?.conversationId, 'c')
  assert.equal(nextWaiting(ids('abc'), ids('ab'), 'c')?.conversationId, 'a')
  assert.equal(nextWaiting(ids('a'), ids('a'), 'a'), undefined)
  // 没回：等最久的在前，超过的在 inboxView 里先出来
  const waits = inboxView([{ ...alpha, conversationId: 'a', archived: false, unreply: true, lastFromMe: false, category: 'other', creatorAt: 5 }, { ...alpha, conversationId: 'b', archived: false, unreply: true, lastFromMe: false, category: 'other', creatorAt: 3 }, { ...alpha, conversationId: 'c', archived: false, unreply: true, lastFromMe: false, category: 'no', creatorAt: 1 }], { shopId: inboxShop.id, filter: 'unreply' })
  assert.deepEqual(waits.rows.map((item) => item.conversationId), ['b', 'a', 'c'])
  off()
}

/** 发邀约做到一半软件被关：重启后先到平台上核对，不重复建组 */
async function testInviteRecovery() {
  type Group = { id: string; name: string; people: string[] }
  let platform: Group[] = []
  let writes: string[] = []
  let broken: '' | 'search' | 'detail' | 'afterCreate' = ''
  const page: OutreachPage = {
    async api(path, body: any) {
      if (path.endsWith('/quota/connection/check')) return { code: 0, data: { is_pass: true } }
      if (path.endsWith('/invitation_group/create')) {
        writes.push('create')
        platform.push({ id: String(700 + platform.length), name: body.invitation_group.name, people: body.invitation_group.creator_id_list.map((row: any) => row.base_info.creator_oec_id) })
        if (broken === 'afterCreate') throw new Error('OUTREACH_HTTP_-1')
        return { code: 0, data: {} }
      }
      if (path.endsWith('/invitation_group/creators_add')) { writes.push('add'); platform.find((row) => row.id === body.group_id)!.people.push(...body.creator_ids); return { code: 0, data: { success_cnt: body.creator_ids.length } } }
      if (path.endsWith('/invitation_group/search')) return broken === 'search' ? { code: 1, message: 'busy' } : { code: 0, data: { invitation_list: platform.filter((row) => row.name.includes(body.search_params.query_items[0].key)).map((row) => ({ id: row.id, name: row.name, creator_cnt: row.people.length })) } }
      if (path.endsWith('/invitation_group/detail')) return { code: 0, data: { invitation: { id: body.invitation_group_id, creator_id_list: broken === 'detail' ? [] : platform.find((row) => row.id === body.invitation_group_id)!.people.map((id) => ({ base_info: { creator_oec_id: id } })) } } }
      throw new Error(`unexpected ${path}`)
    },
    async sendMessage() { throw new Error('unexpected') },
    close() {},
  }
  now += 100 * DAY
  setOutreachDepsForTest({ now: () => now, random: () => 0, shops: () => [shop], page: async () => page, release: () => undefined, drop: () => undefined, markLogin: () => undefined })
  service.saveSettings({ inviteBatch: 3, dailyInvites: 1000 })
  const realSetTimeout = global.setTimeout
  ;(global as any).setTimeout = ((fn: () => void, ms?: number) => realSetTimeout(fn, Math.min(Number(ms) || 0, 5))) as typeof setTimeout
  try {
    let from = 2000
    /** 一批 3 人停在「正在发」，像软件被关掉那样；group 是任务里已有的组 */
    const crashed = (id: string, name: string, extra: { groups?: Array<{ id: string; name: string; count: number }>; inviteName?: string } = {}) => {
      const people = creators(3, (from += 10))
      outreachRepo.saveTask({ id, shopId: shop.id, kind: 'invite', name, message: 'hi', products: [{ productId: '9', title: '', commission: 10 }], endAt: now + 30 * DAY, status: 'paused', groups: extra.groups, createdAt: now, updatedAt: now })
      outreachRepo.addItems(people.map((item, index) => ({ id: `${id}-${index}`, taskId: id, shopId: shop.id, creatorId: item.creatorId, handle: item.handle, nickname: item.nickname, status: 'running' as const, inviteName: extra.inviteName, at: now })))
      return people.map((item) => item.creatorId)
    }
    const run = async (id: string) => {
      writes = []
      assert.equal(outreachRepo.requeueRunning(), 3)
      assert.ok(outreachRepo.items(id).every((item) => item.recheck))
      service.resume(id)
      await settle(() => !outreachRepo.items(id).some((item) => item.status === 'queued' || item.status === 'running'))
      await settle(() => service.detail(id).task.status === 'done')
      return { statuses: [...new Set(outreachRepo.items(id).map((item) => item.status))], groups: outreachRepo.getTask(id)!.groups, items: outreachRepo.items(id) }
    }

    // 组其实建好了：认下，不再建
    platform = [{ id: '1', name: 'R1', people: crashed('r1', 'R1') }]
    let result = await run('r1')
    assert.deepEqual([writes, result.statuses, result.groups], [[], ['done'], [{ id: '1', name: 'R1', count: 3 }]])
    assert.ok(result.items.every((item) => item.groupId === '1' && !item.recheck))

    // 确实没建：接着建，只建一次；同名的老组里没有这批人，不能冒认
    platform = [{ id: '2', name: 'R2', people: ['99'] }]
    crashed('r2', 'R2')
    result = await run('r2')
    assert.deepEqual([writes, result.statuses], [['create'], ['done']])

    // 往已有的组里加人断了：已经在里面就不再加，没在就加
    const inside = crashed('r3', 'R3', { groups: [{ id: '3', name: 'R3', count: 1 }] })
    platform = [{ id: '3', name: 'R3', people: ['98', ...inside] }]
    result = await run('r3')
    assert.deepEqual([writes, result.groups], [[], [{ id: '3', name: 'R3', count: 4 }]])
    crashed('r4', 'R4', { groups: [{ id: '4', name: 'R4', count: 1 }] })
    platform = [{ id: '4', name: 'R4', people: ['97'] }]
    await run('r4')
    assert.deepEqual(writes, ['add'])

    // 搜不清楚：标「不确定」，不建组，「重发失败的」也不重发
    for (const [id, how] of [['r5', 'search'], ['r6', 'detail']] as const) {
      platform = [{ id: '5', name: id, people: crashed(id, id) }]
      broken = how
      result = await run(id)
      assert.deepEqual([writes, result.statuses, result.items[0]!.error], [[], ['failed'], 'OUTREACH_INVITE_UNSURE'])
      broken = ''
      assert.throws(() => service.retryFailed(id), /OUTREACH_RETRY_NONE/)
      assert.ok(outreachRepo.items(id).every((item) => item.status === 'failed'))
    }

    // 没关软件，建组时网络断了：自己先到平台核对，建好了就认下，只建一次
    platform = []
    writes = []
    broken = 'afterCreate'
    const live = service.create({ shopId: shop.id, kind: 'invite', creators: creators(3, 3000), name: 'R7', message: 'hi', products: [{ productId: '9', title: '', commission: 10 }], endAt: now + 30 * DAY })
    await settle(() => outreachRepo.items(live.id).every((item) => item.status === 'done'))
    assert.deepEqual(writes, ['create'])
  } finally {
    ;(global as any).setTimeout = realSetTimeout
  }
}

/** 「今天」：每家店今天要办的事 */
async function testToday() {
  now = Date.UTC(2026, 11, 28, 3) // 店铺当地 10:00
  const make = (id: string, extra: Partial<CreatorHubShop> = {}) => ({ id, name: id, region: 'VN', shopId: id, loginState: 'valid', lastSyncAt: now, createdAt: now, updatedAt: now, ...extra }) as CreatorHubShop
  const shops = [make('t-a'), make('t-b', { loginState: 'expired', lastSyncAt: undefined })]
  for (const item of shops) creatorHubRepo.saveShop(item)
  setOutreachDepsForTest({ now: () => now, random: () => 0, shops: () => shops, page: async () => { throw new Error('不该连平台') }, release: () => undefined, drop: () => undefined, markLogin: () => undefined })
  setInboxDepsForTest({ now: () => now, shops: () => shops } as never)
  const sample = (applyId: string, creatorId: string, stage: string, extra: object = {}) => ({ id: `t-a:${applyId}`, shopId: 't-a', applyId, creatorId, creatorHandle: `c${creatorId}`, creatorNickname: `N${creatorId}`, followers: 1, productId: '1', productTitle: 'P', skuId: '1', status: 0, stage, hasSampleOrder: false, createdAt: now - DAY, firstSeenAt: now, syncedAt: now, ...extra }) as never
  creatorHubRepo.upsertSamples([
    sample('e1', '1', 'pending_review', { reviewExpireAt: now + 6 * 3_600_000 }), sample('e2', '2', 'pending_review', { reviewExpireAt: now + 3 * DAY }), sample('e3', '3', 'pending_review', { reviewExpireAt: now - 1000 }),
    sample('n1', '4', 'awaiting_content', { createdAt: now - 20 * DAY, stageSince: now - 8 * DAY }), sample('n2', '5', 'awaiting_content', { createdAt: now - 20 * DAY, stageSince: now - 6.5 * DAY }),
  ])
  const task = (id: string, status: string, extra: object = {}) => outreachRepo.saveTask({ id, shopId: 't-a', kind: 'invite', name: id, message: 'm', status, createdAt: now, ...extra } as never)
  const item = (id: string, taskId: string) => ({ id, taskId, shopId: 't-a', creatorId: id, handle: id, nickname: id, status: 'queued' }) as never
  task('halt', 'paused', { note: 'failures' })
  task('mine', 'paused', { note: 'user' })
  task('empty', 'paused', { note: 'login' })
  task('go', 'running', { kind: 'message' })
  outreachRepo.addItems([item('x1', 'halt'), item('x2', 'halt'), item('x3', 'mine'), item('x4', 'go')])
  const rows = await service.today()
  const [a, b] = rows
  assert.deepEqual(a!.review, { count: 3, expiring: 1, over: 1, firstAt: now + 6 * 3_600_000 })
  assert.deepEqual(a!.nudge, { count: 1, tomorrow: 1 })
  assert.deepEqual(a!.stopped.map((row) => [row.taskId, row.note, row.left]), [['halt', 'failures', 2]], '自己暂停的、发完了的不算停住')
  assert.deepEqual(a!.sending.map((row) => [row.kind, row.left]), [['message', 1]])
  assert.equal(b!.loginExpired, true)
  assert.equal(b!.samplesKnown, false, '没同步过不能当 0')
  assert.deepEqual((await service.today('t-b')).map((row) => row.shopId), ['t-b'])
  const items = todayItems(rows)
  assert.deepEqual(items.map((row) => [row.kind, row.count, row.extra]), [['review', 3, 1], ['nudge', 1, 0], ['stopped', 1, 2], ['login', 1, 0]], '按急的程度排，0 件的不出现')
  assert.equal(items.find((row) => row.kind === 'stopped')!.stopped!.shopId, 't-a')
  assert.deepEqual(items[0]!.shops, [{ shopId: 't-a', count: 3 }])
  assert.deepEqual(todayDone(rows), { review: 0, reply: 0, nudge: 0 })
  assert.deepEqual(todayUnknown(rows), { samples: ['t-b'], inbox: ['t-a', 't-b'] })
  assert.deepEqual(todayItems([]), [])

  // 跳过了谁、为什么：几家店一起发时要写名字
  creatorHubRepo.saveProfile({ id: 't-a:7', shopId: 't-a', creatorId: '7', tags: [], blocked: true, updatedAt: now })
  const plan = service.plan({ shopId: 't-a', kind: 'message', creators: [{ creatorId: '7', handle: 'a', nickname: 'a', blocked: true }, { creatorId: '8', handle: 'b', nickname: 'b' }], spread: true })
  assert.equal(plan.ready, 1)
  assert.deepEqual(plan.skippedWho, [{ creatorId: '7', skip: 'blocked' }])

  // 只在样品里出现过、没存进达人库的人，也加得进名单；加过的不重复算
  const list = creatorHubService.createList('今天的名单')
  assert.equal(creatorHubService.setListMembers({ ids: ['t-a:4', 't-a:999'], listId: list.id, member: true }).changed, 1, '不认识的人不编一个出来')
  assert.equal(creatorHubService.setListMembers({ ids: ['t-a:4'], listId: list.id, member: true }).changed, 0)
  assert.equal(creatorHubRepo.poolByIds(['t-a:4'])[0]!.handle, 'c4')
  assert.deepEqual(creatorHubRepo.poolByIds(['t-a:4'])[0]!.lists, [list.id])
}

async function main() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'creator-outreach-'))
  configureAppPathRuntime({ dataDir: dir })
  try {
    testHelpers()
    testQuota()
    testPhase2Helpers()
    await testEngine()
    await testGroupsEngine()
    testSampleHelpers()
    await testSamplesEngine()
    await testInviteRecovery()
    testInboxHelpers()
    await testInboxEngine()
    await testSpread()
    await testToday()
    console.log('creator-outreach smoke ok')
  } finally {
    service.shutdown()
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

void main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
