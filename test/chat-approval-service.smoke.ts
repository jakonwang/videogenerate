import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { createFakeChannel, type FakeChannel } from '../src/main/modules/chat-approval/channels/fake'
import { createChatApprovalService } from '../src/main/modules/chat-approval/service'
import type { InboundWho, Item, Notice, Source } from '../src/main/modules/chat-approval/types'

const me: InboundWho = { openId: 'ou_me', tenantKey: 't1', chatId: 'oc_me', chatType: 'p2p', name: '店主' }
const other: InboundWho = { ...me, openId: 'ou_x', chatId: 'oc_x' }
const until = async (check: () => boolean | Promise<boolean>, what: string) => {
  for (let i = 0; i < 200; i += 1) { if (await check()) return; await new Promise((done) => setTimeout(done, 15)) }
  assert.fail(`等不到：${what}`)
}

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'chat-approval-service-'))
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  let saved = { appId: '', secret: '' }
  const channels: FakeChannel[] = []
  const runs: string[] = []
  const items: Item[] = [{ source: 'manager', sourceId: 'a1', kind: 'manager', topic: 'a1', version: 'v1', title: '上新一款', facts: [], media: [], actions: ['approve', 'reject'], risk: {}, urgent: true }]
  const notices: Notice[] = [{ key: 'n1', title: '要拖滑块', body: '到电脑上拖', tone: 'warning', urgent: true }]
  const source: Source = {
    name: 'manager',
    list: async () => structuredClone(items),
    get: async (id) => { const item = items.find((entry) => entry.sourceId === id); return item ? { state: 'open', item: structuredClone(item) } : { state: 'gone' } },
    run: async (item, action) => { runs.push(`${item.sourceId}:${action}`); items.splice(0); return { status: 'done', message: '办好了' } },
  }
  const make = () => createChatApprovalService({
    createChannel: () => { const channel = createFakeChannel(); channels.push(channel); return channel },
    sources: [source],
    collectNotices: async () => notices,
    secrets: {
      read: async () => ({ ...saved }),
      save: async (input) => { saved = { appId: input.appId, secret: input.secret || saved.secret } },
      clear: async () => { saved = { appId: '', secret: '' } },
    },
    logger: () => undefined,
  })
  const service = make()
  const say = (who: InboundWho, text: string, eventId: string) => channels.at(-1)!.handlers!.onText({ eventId, at: Date.now(), who, messageId: eventId, text })
  try {
    await service.init()
    let status = await service.status()
    assert.equal(status.link, 'off')
    assert.equal(channels.length, 0, '没打开就不连飞书')

    status = await service.connect({ appId: 'cli_a', secret: 'top-secret' })
    assert.equal(status.link, 'online')
    assert.equal(status.settings.enabled, true)
    assert.equal(status.secretSet, true)
    assert.ok(!JSON.stringify(status).includes('top-secret'), '密钥不能给界面')
    await assert.rejects(service.sendTest(), /还没绑定/)

    // 没绑定：谁说话都不理，也不往外发
    await say(other, '同意', 'e0')
    assert.equal(channels[0].calls.length, 0)

    const { pairing } = await service.startPairing()
    await say(other, pairing!.code === '000000' ? '111111' : '000000', 'e1')
    assert.match(channels[0].of('text').at(-1)!.text!, /配对码不对/)
    assert.equal((await service.status()).owner, undefined)
    await say(me, pairing!.code, 'e2')
    assert.equal((await service.status()).owner?.name, '店主')
    await until(() => channels[0].of('card').length >= 2, '绑好后发出待办和提醒')
    assert.ok(channels[0].of('card').every((call) => call.chatId === 'oc_me'))

    // 不是店主的不办；店主的照办
    await say(other, '同意', 'e3')
    assert.deepEqual(runs, [])
    await say(me, '同意', 'e4')
    await until(() => runs.length === 1, '店主同意后执行')
    assert.deepEqual(runs, ['a1:approve'])

    // 等「办好了」那条先发完，不然后面数消息会乱
    await until(() => channels[0].of('text').some((call) => /办好了/.test(call.text!)), '办完后回一句')
    await service.sendTest()
    assert.ok(channels[0].of('text').some((call) => /测试消息/.test(call.text!)))
    channels[0].fail('text')
    await assert.rejects(service.sendTest())
    assert.ok((await service.status()).lastError)
    channels[0].fail('text', 0)

    // 关掉再打开：绑定还在
    status = await service.saveSettings({ enabled: false, quietFrom: 99 } as never)
    assert.equal(status.link, 'off')
    assert.equal(status.settings.quietFrom, 23, '乱填的时间不收')
    assert.equal(channels[0].handlers, undefined, '关掉就断开')
    status = await service.saveSettings({ enabled: true })
    assert.equal(status.link, 'online')
    assert.ok(status.owner)

    // 重启后自己连上
    await service.stop()
    const again = make()
    await again.init()
    status = await again.status()
    assert.equal(status.link, 'online')
    assert.ok(status.owner)

    // 换应用：旧绑定不能用
    status = await again.connect({ appId: 'cli_b', secret: 's2' })
    assert.equal(status.owner, undefined)

    status = await again.disconnect()
    assert.deepEqual([status.link, status.appId, status.secretSet, status.settings.enabled], ['off', '', false, false])
    await again.stop()
    console.log('chat-approval-service ok')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
main().catch((error) => { console.error(error); process.exit(1) })
