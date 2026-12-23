/**
 * 飞书通道：卡片翻译和转义、按钮和文字、中文报错、大视频和图片、停止。
 * 不连外网、不用真账号；最后一组用真 SDK 连本机的假服务器。
 */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { copyFile, mkdtemp, readdir, rm, stat, truncate, writeFile } from 'node:fs/promises'
import { rmSync, utimesSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import protobuf from 'protobufjs'
import sharp from 'sharp'
import { WebSocketServer, type WebSocket } from 'ws'
import { createFeishuChannel, explainFeishuError, FeishuError, isPrivateAddress, readyImage, type FeishuDeps, type FeishuSdk } from '../src/main/modules/chat-approval/channels/feishu'
import { CARD_MAX_BYTES, escapeMarkdown, toFeishuCard } from '../src/main/modules/chat-approval/channels/feishuCard'
import { prepareVideo } from '../src/main/modules/chat-approval/channels/shrinkVideo'
import type { Card, ChannelHandlers, InboundClick, InboundText } from '../src/main/modules/chat-approval/types'

const APP = 'cli_0123456789abcdef'
const SECRET = 'test-secret-not-real'
const card = (patch: Partial<Card> = {}): Card => ({ title: '标题', tone: 'info', body: '正文', facts: [], images: [], buttons: [], ...patch })
const ok = (message: string) => console.log(`✓ ${message}`)
async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 300; i += 1) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.fail(`等不到：${what}`)
}

function recorder(patch: Partial<ChannelHandlers> = {}) {
  const states: string[] = []
  const clicks: InboundClick[] = []
  const texts: InboundText[] = []
  const handlers: ChannelHandlers = {
    onClick: async (event) => { clicks.push(event); return { toast: '收到', tone: 'success' } },
    onText: async (event) => { texts.push(event) },
    onState: (state, error) => { states.push(error ? `${state}:${error}` : state) },
    ...patch,
  }
  return { states, clicks, texts, handlers }
}

function stubSdk() {
  const calls: { name: string; payload: any }[] = []
  const fail: Record<string, unknown[]> = {}
  const hooks: Record<string, () => void> = {}
  let handles: Record<string, (data: any) => Promise<any>> = {}
  let ws: any
  let closed = 0
  const api = (name: string, result: any) => async (payload: any) => {
    calls.push({ name, payload })
    hooks[name]?.()
    const error = fail[name]?.shift()
    if (error) throw error
    return result
  }
  const sdk = {
    Client: class {
      request = async (payload: any) => await api(payload.url.includes('bot') ? 'bot' : 'scopes', payload.url.includes('bot') ? { code: 0, bot: { open_id: 'ou_bot' } } : { data: { scopes: scopes.list } })(payload)
      im = {
        message: {
          create: api('create', { code: 0, data: { message_id: 'om_new' } }),
          reply: api('reply', { code: 0, data: { message_id: 'om_reply' } }),
          patch: api('patch', { code: 0 }),
        },
        file: { create: api('file', { file_key: 'file_1' }) },
        image: { create: api('image', { image_key: 'img_1' }) },
      }
    },
    WSClient: class {
      constructor(public options: any) { ws = this }
      async start() { this.options.onReady() }
      close(options: any) { assert.equal(options.force, true); closed += 1 }
    },
    EventDispatcher: class { register(next: any) { handles = next; return this } },
  } as unknown as FeishuSdk
  const scopes = { list: ['im:message:send_as_bot', 'im:resource', 'im:message.p2p_msg:readonly'].map((scope_name) => ({ scope_name, grant_status: 1 })) }
  return { sdk, calls, fail, hooks, scopes, fire: (name: string, data: any) => handles[name](data), ws: () => ws, closed: () => closed, of: (name: string) => calls.filter((item) => item.name === name) }
}

const click = (patch: any = {}) => ({
  event_id: 'ev1', create_time: '1766500000123456', tenant_key: 'tk',
  operator: { open_id: 'ou_me', tenant_key: 'tk' }, context: { open_message_id: 'om_1', open_chat_id: 'oc_1' },
  action: { tag: 'button', value: { rowId: 'r1', op: 'approve', nonce: 'n1' } }, ...patch,
})
const text = (message: any = {}, sender: any = {}) => ({
  event_id: 'ev-changes', tenant_key: 'tk',
  sender: { sender_id: { open_id: 'ou_me' }, sender_type: 'user', tenant_key: 'tk', ...sender },
  message: { message_id: 'om_9', parent_id: 'om_1', root_id: 'om_0', chat_id: 'oc_1', chat_type: 'p2p', message_type: 'text', content: '{"text":"同意 "}', create_time: '1766500000123', ...message },
})

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-smoke-'))
  try {
    // ---- 卡片 ----
    const nasty = '[点我](https://evil.com) <at id=all></at> **粗** www.evil.com\n# 大标题'
    const escaped = escapeMarkdown(nasty)
    for (const bad of ['[', '](', '<', '>', '*', '://', 'www.evil', '\n# ']) assert(!escaped.includes(bad), `没转义：${bad}`)
    const value = { rowId: 'r1', op: 'confirm' as const, nonce: 'n' }
    const json = JSON.parse(toFeishuCard(card({
      title: '<at id=all></at>', tone: 'warning', body: nasty, facts: [{ label: '达人*', value: '<a href=x>' }],
      buttons: [{ text: '确认', style: 'primary', value }, { text: '不要', style: 'danger', value: { rowId: 'r1', op: 'cancel' } }], footer: '编号 1',
    }), [{ key: 'img_a' }, {}]))
    assert.equal(json.schema, '2.0')
    assert.equal(json.config.update_multi, true)
    assert.equal(json.config.enable_forward, false)
    assert.equal(json.header.template, 'orange')
    assert.equal(json.header.title.tag, 'plain_text')
    assert(!JSON.stringify(json.body).includes('<a'))
    const columns = json.body.elements.find((item: any) => item.tag === 'column_set').columns
    assert.deepEqual(columns[0].elements[0].behaviors, [{ type: 'callback', value }])
    assert.deepEqual(columns.map((item: any) => item.elements[0].type), ['primary_filled', 'danger'])
    assert(json.body.elements.some((item: any) => item.img_key === 'img_a'))
    assert(json.body.elements.some((item: any) => /1 张图没发出来/.test(item.content || '')))
    const huge = toFeishuCard(card({ body: '"*'.repeat(9000), facts: Array.from({ length: 12 }, () => ({ label: 'x', value: '['.repeat(2000) })), buttons: [{ text: '好', style: 'primary', value }] }))
    assert(Buffer.byteLength(JSON.stringify(huge)) <= CARD_MAX_BYTES)
    assert(huge.includes('"callback"'), '缩短后按钮还在')
    ok('卡片翻译、转义、按钮原样带回、太长会缩短')

    // ---- 收 ----
    const stub = stubSdk()
    const logs: string[] = []
    const fake: Partial<FeishuDeps> = {
      tmpDir: () => join(dir, 'tmp'),
      sleep: async () => {},
      thumbnail: async () => null,
      probe: async () => ({ durationSec: 60, hasAudio: true, audioStreamIndex: 1, videoCodec: 'h264', audioCodec: 'aac' }),
      runFfmpeg: async () => { throw new Error('不该用到 ffmpeg') },
    }
    const channel = createFeishuChannel({ appId: ` ${APP} `, secret: SECRET, sdk: stub.sdk, deps: fake, logger: (line) => logs.push(line) })
    const seen = recorder()
    await channel.start(seen.handlers)
    await until(() => seen.states.includes('online'), '连上')
    assert.deepEqual(seen.states, ['connecting', 'online'])
    assert.deepEqual(await stub.fire('card.action.trigger', click()), { toast: { type: 'success', content: '收到' } })
    assert.deepEqual(seen.clicks[0], {
      eventId: 'ev1', at: 1766500000123, messageId: 'om_1', value: { rowId: 'r1', op: 'approve', nonce: 'n1' },
      who: { openId: 'ou_me', tenantKey: 'tk', chatId: 'oc_1', chatType: 'p2p' },
    })
    for (const broken of [{ action: { value: 'x' } }, { action: { value: { rowId: 'r1', op: 'delete' } } }, { operator: {} }, { context: {} }]) {
      assert.equal((await stub.fire('card.action.trigger', click(broken))).toast.type, 'error')
    }
    assert.equal(seen.clicks.length, 1)
    ok('按钮：字段对得上，提示能带回去，残缺的不往下传')

    await stub.fire('im.message.receive_v1', text())
    await stub.fire('im.message.receive_v1', text({ message_id: 'om_10', message_type: 'image', content: '{"image_key":"x"}', parent_id: '', root_id: '' }))
    await stub.fire('im.message.receive_v1', text({ message_id: 'om_11' }, { sender_type: 'app' }))
    await stub.fire('im.message.receive_v1', text({ message_id: 'om_12', chat_id: 'oc_g', chat_type: 'group', content: '{"text":"@_user_1 同意"}' }))
    await until(() => seen.texts.length === 3, '三条文字')
    assert.deepEqual(seen.texts[0], {
      eventId: 'om_9', at: 1766500000123, messageId: 'om_9', replyTo: 'om_1', text: '同意',
      who: { openId: 'ou_me', tenantKey: 'tk', chatId: 'oc_1', chatType: 'p2p' },
    })
    assert.equal(seen.texts[1].text, '')
    assert(!('replyTo' in seen.texts[1]))
    assert.equal(seen.texts[2].text, '同意')
    await stub.fire('card.action.trigger', click({ context: { open_message_id: 'om_1', open_chat_id: 'oc_g' } }))
    assert.equal(seen.clicks[1].who.chatType, 'group')
    ok('文字：用 message_id 去重，图片给空字符串，机器人自己发的不理，群聊认得出')

    // ---- 发 ----
    assert.deepEqual(await channel.sendText('oc_1', '你好 <at user_id="all">', 'u'.repeat(80)), { messageId: 'om_new' })
    const sent = stub.of('create')[0].payload
    assert.equal(sent.params.receive_id_type, 'chat_id')
    assert(sent.data.uuid.length <= 50)
    assert(!sent.data.content.includes('<at'))
    assert.deepEqual(await channel.sendCard('oc_1', card(), 'u1', 'om_1'), { messageId: 'om_reply' })
    assert.equal(stub.of('reply')[0].payload.path.message_id, 'om_1')
    await channel.updateCard('om_1', card())
    assert.equal(stub.of('patch')[0].payload.path.message_id, 'om_1')
    ok('发卡、引用回复、改卡、发文字')

    stub.fail.create = [new FeishuError('too fast', 230020, true), new FeishuError('too fast', 99991400, true)]
    await channel.sendText('oc_1', 'x', 'u2')
    assert.equal(stub.of('create').length, 4, '限流后等一会儿重试')
    stub.fail.create = [new FeishuError('', 99991403)]
    await assert.rejects(channel.sendText('oc_1', 'x', 'u3'), /次数用完/)
    stub.fail.image = [new FeishuError('', 99991672)]
    const png = join(dir, 'a.png')
    await sharp({ create: { width: 20, height: 20, channels: 3, background: 'red' } }).png().toFile(png)
    await assert.rejects(channel.sendMedia('oc_1', { type: 'image', path: png }, 'u4'), /im:resource/)
    stub.fail.create = [new Error(`boom ${SECRET} Bearer t-abcdefghijklmnopqrst`)]
    await assert.rejects(channel.sendText('oc_1', 'x', 'u5'), (error: Error) => !error.message.includes(SECRET) && !error.message.includes('t-abcdef'))
    assert.match(explainFeishuError(10014, 'app secret invalid', 'connect'), /App Secret 不对/)
    // 飞书对不存在的 App ID 的真实返回
    assert.match(explainFeishuError(10014, 'app id not exists', 'connect'), /App Secret 不对/)
    assert.match(explainFeishuError(10014, 'app unauthorized', 'connect'), /没启用或没发布/)
    assert.match(explainFeishuError(230006, '', 'send'), /机器人/)
    assert.match(explainFeishuError(99991672, '', 'send'), /im:message:send_as_bot/)
    ok('限流重试、次数用完、缺哪项权限、密钥不漏')

    // ---- 图片 ----
    assert.deepEqual(await channel.sendMedia('oc_1', { type: 'image', path: png }, 'u6'), { messageId: 'om_new' })
    const uploads = stub.of('image').length
    await channel.sendCard('oc_1', card({ images: [{ type: 'image', path: png }] }), 'u7')
    assert.equal(stub.of('image').length, uploads, '同一张图不重复传')
    const webp = await sharp({ create: { width: 30, height: 30, channels: 4, background: '#0000' } }).webp().toBuffer()
    assert.equal((await sharp(await readyImage(webp)).metadata()).format, 'jpeg')
    const noise = await sharp({ create: { width: 2400, height: 2400, channels: 3, background: 'black', noise: { type: 'gaussian', mean: 128, sigma: 60 } } }).png({ compressionLevel: 0 }).toBuffer()
    assert(noise.length > 10_000_000)
    assert((await readyImage(noise)).length <= 10_000_000)
    await channel.sendCard('oc_1', card({ images: [{ type: 'image', path: join(dir, 'gone.png') }] }), 'u8')
    assert.match(stub.of('create').at(-1)!.payload.data.content, /1 张图没发出来/)
    ok('图片：webp 和超大图转 jpg，坏图在卡片上写明')

    for (const address of ['127.0.0.1', '10.1.1.1', '192.168.1.1', '169.254.169.254', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', 'fd00::1', 'not-ip']) assert(isPrivateAddress(address), address)
    for (const address of ['8.8.8.8', '198.18.0.5', '2606:4700::1111']) assert(!isPrivateAddress(address), address)
    const fetched: string[] = []
    let address = '8.8.8.8'
    let body: Buffer = await sharp(png).toBuffer()
    const web = createFeishuChannel({
      appId: APP, secret: SECRET, sdk: stubSdk().sdk,
      deps: { ...fake, lookup: async () => [{ address }], fetch: (async (url: string, init: RequestInit) => { fetched.push(url); assert.equal(init.redirect, 'error'); return new Response(new Uint8Array(body)) }) as typeof fetch },
    })
    await web.start(recorder().handlers)
    await web.sendMedia('oc_1', { type: 'image', url: 'https://cdn.example/a.png' }, 'w1')
    assert.equal(fetched.length, 1)
    await assert.rejects(web.sendMedia('oc_1', { type: 'image', url: 'http://cdn.example/a.png' }, 'w2'), /https/)
    address = '192.168.1.8'
    await assert.rejects(web.sendMedia('oc_1', { type: 'image', url: 'https://nas.example/a.png' }, 'w3'), /内网/)
    assert.equal(fetched.length, 1)
    address = '8.8.8.8'
    body = Buffer.alloc(30_000_001)
    await assert.rejects(web.sendMedia('oc_1', { type: 'image', url: 'https://cdn.example/big.png' }, 'w4'), /太大/)
    await web.stop()
    ok('网上的图：只要 https、不碰内网、限大小')

    // ---- 视频 ----
    const small = join(dir, 'small.mp4')
    await writeFile(small, 'video')
    await channel.sendMedia('oc_1', { type: 'video', path: small }, 'v1')
    assert.equal(stub.of('file').at(-1)!.payload.data.file_type, 'mp4')
    assert.equal(stub.of('file').at(-1)!.payload.data.duration, 60_000)
    assert.equal(stub.of('create').at(-1)!.payload.data.msg_type, 'media')
    const before = stub.of('create').length
    stub.hooks.file = () => utimesSync(small, 1, 1)
    await assert.rejects(channel.sendMedia('oc_1', { type: 'video', path: small }, 'v2'), /变了/)
    stub.hooks.file = () => rmSync(small)
    await assert.rejects(channel.sendMedia('oc_1', { type: 'video', path: small }, 'v3'), /找不到/)
    delete stub.hooks.file
    assert.equal(stub.of('create').length, before, '变了、没了都不发')

    const big = join(dir, 'big.mp4')
    await writeFile(big, '')
    await truncate(big, 40_000_000)
    const mark = await stat(big)
    const runs: string[][] = []
    const sizes = [31_000_000, 20_000_000]
    const deps = {
      tmpDir: () => join(dir, 'tmp'),
      probe: fake.probe!,
      runFfmpeg: async ({ args }: { args: string[] }) => { runs.push(args); await writeFile(args.at(-1)!, ''); await truncate(args.at(-1)!, sizes.shift() ?? 20_000_000) },
    }
    const ready = await prepareVideo(big, deps)
    assert.notEqual(ready.path, big)
    assert.equal(ready.durationMs, 60_000)
    assert.equal(runs.length, 2, '第一次还超，再压小一点')
    const rate = (args: string[]) => Number(args[args.indexOf('-b:v') + 1])
    assert(rate(runs[0]) * 60 / 8 < 27_000_000 && rate(runs[1]) < rate(runs[0]))
    assert(runs[0].includes('libx264') && !runs[0].join(' ').includes('720'))
    await ready.cleanup()
    const long = { ...deps, probe: async () => ({ ...await fake.probe!(''), durationSec: 150 }) }
    await (await prepareVideo(big, long)).cleanup()
    assert(runs.at(-1)!.join(' ').includes('720'), '码率低就降到 720p')
    await assert.rejects(prepareVideo(big, { ...deps, probe: async () => ({ ...await fake.probe!(''), durationSec: 3600 }) }), /太长/)
    await assert.rejects(prepareVideo(big, { ...deps, probe: async (path) => ({ ...await fake.probe!(''), durationSec: path === big ? 60 : 30 }) }), /不完整/)
    const mov = join(dir, 'a.mov')
    await writeFile(mov, 'mov')
    await (await prepareVideo(mov, deps)).cleanup()
    assert(runs.at(-1)!.join(' ').includes('-c copy'), 'h264 的 mov 只换壳')
    assert.deepEqual(await readdir(join(dir, 'tmp')), [], '临时文件都删了')
    assert.equal((await stat(big)).mtimeMs, mark.mtimeMs, '原文件没动')
    ok('视频：超 30MB 压小、长的降 720p、压不全不发、变了不发、临时文件清掉')

    // ---- 停止、报错 ----
    const slow = recorder({ onClick: () => new Promise(() => {}) })
    await channel.start(slow.handlers)
    await until(() => slow.states.includes('online'), '重新连上')
    const began = Date.now()
    assert.equal((await stub.fire('card.action.trigger', click())).toast.type, 'info')
    assert(Date.now() - began < 3000, '3 秒内一定回')
    const count = slow.states.length
    const closedBefore = stub.closed()
    await channel.stop()
    assert.equal(stub.closed(), closedBefore + 1)
    stub.ws().options.onReconnecting()
    stub.ws().options.onReady()
    assert.equal(slow.states.length, count, '停了以后不再报状态')
    assert.equal((await stub.fire('card.action.trigger', click())).toast.type, 'warning')
    await assert.rejects(channel.sendText('oc_1', 'x', 'u9'), /没有连接/)
    assert(!logs.join('\n').includes(SECRET))

    const state = async (setup: (item: ReturnType<typeof stubSdk>) => void, input: { appId?: string } = {}) => {
      const item = stubSdk()
      setup(item)
      const watch = recorder()
      const other = createFeishuChannel({ appId: input.appId ?? APP, secret: SECRET, sdk: item.sdk, deps: fake })
      await other.start(watch.handlers)
      await new Promise((resolve) => setTimeout(resolve, 20))
      await other.stop()
      return watch.states.at(-1)!
    }
    assert.match(await state(() => {}, { appId: 'wrong' }), /error:App ID 不对/)
    assert.match(await state((item) => { item.fail.bot = [new FeishuError('app secret invalid', 10014)] }), /error:App ID 或 App Secret 不对/)
    assert.match(await state((item) => { item.fail.bot = [new FeishuError('app do not have bot', 11205)] }), /error:.*机器人/)
    assert.match(await state((item) => { item.scopes.list[2].grant_status = 2 }), /^online:.*im:message\.p2p_msg:readonly/)
    ok('停止后不再收发；账号错、没开机器人、缺权限都有中文说明')

    await realSdk()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** 真 SDK + 本机假服务器：按钮真的派发、提示真的回到线上、stop 真的断开不重连、令牌和表单走我们的请求器 */
async function realSdk() {
  const header = new protobuf.Type('Header').add(new protobuf.Field('key', 1, 'string')).add(new protobuf.Field('value', 2, 'string'))
  const Frame = new protobuf.Type('Frame').add(header)
    .add(new protobuf.Field('SeqID', 1, 'uint32')).add(new protobuf.Field('LogID', 2, 'uint32'))
    .add(new protobuf.Field('service', 3, 'int32')).add(new protobuf.Field('method', 4, 'int32'))
    .add(new protobuf.Field('headers', 5, 'Header', 'repeated')).add(new protobuf.Field('payload', 8, 'bytes'))
  new protobuf.Root().define('t').add(Frame)

  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await once(server, 'listening')
  let connections = 0
  let socket: WebSocket | undefined
  const replies: any[] = []
  server.on('connection', (next) => {
    connections += 1
    socket = next
    next.on('message', (buffer: Buffer) => {
      const frame: any = Frame.decode(buffer)
      if (frame.method === 1) replies.push(JSON.parse(Buffer.from(frame.payload).toString()))
    })
  })
  const requests: { url: string; init: RequestInit }[] = []
  const fetchStub = (async (url: string, init: RequestInit) => {
    requests.push({ url, init })
    const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } })
    if (url.includes('/tenant_access_token/')) return json({ code: 0, tenant_access_token: 't-fake', expire: 7200 })
    if (url.includes('/bot/v3/info')) return json({ code: 0, bot: { open_id: 'ou_bot' } })
    if (url.includes('/callback/ws/endpoint')) {
      return json({ code: 0, data: {
        URL: `ws://127.0.0.1:${(server.address() as AddressInfo).port}/?device_id=1&service_id=2`,
        ClientConfig: { PingInterval: 120, ReconnectCount: -1, ReconnectInterval: 0.02, ReconnectNonce: 0 },
      } })
    }
    if (url.includes('/im/v1/images')) return json({ code: 0, data: { image_key: 'img_real' } })
    if (url.includes('/im/v1/messages')) return json({ code: 0, data: { message_id: 'om_real' } })
    return json({ code: 99991672, msg: 'no scope' })
  }) as typeof fetch
  const real = await import('@larksuiteoapi/node-sdk')
  // 假服务器是 ws://，用不了 https 的代理 agent
  class LocalWS extends real.WSClient { constructor(options: any) { super({ ...options, agent: undefined }) } }
  const channel = createFeishuChannel({ appId: APP, secret: SECRET, sdk: { ...real, WSClient: LocalWS } as unknown as FeishuSdk, deps: { fetch: fetchStub } })
  const seen = recorder()
  try {
    await channel.start(seen.handlers)
    await until(() => seen.states.includes('online') && !!socket, '真 SDK 连上本机')
    const push = (type: string, id: string, event: any) => socket!.send(Frame.encode(Frame.create({
      SeqID: 0, LogID: 0, service: 2, method: 1,
      headers: Object.entries({ type: 'event', message_id: id, sum: '1', seq: '0', trace_id: id }).map(([key, value]) => ({ key, value })),
      payload: Buffer.from(JSON.stringify({ schema: '2.0', header: { event_id: id, event_type: type, create_time: '1766500000123456', tenant_key: 'tk', app_id: APP, token: '' }, event })),
    })).finish())
    const { operator, context, action } = click()
    push('card.action.trigger', 'ev-real', { operator, context, action, token: 'c-x' })
    await until(() => replies.length === 1, '按钮的回复')
    assert.equal(replies[0].code, 200)
    assert.deepEqual(JSON.parse(Buffer.from(replies[0].data, 'base64').toString()), { toast: { type: 'success', content: '收到' } })
    assert.equal(seen.clicks[0].eventId, 'ev-real')
    assert.equal(seen.clicks[0].who.openId, 'ou_me')
    const { sender, message } = text()
    push('im.message.receive_v1', 'ev-text', { sender, message })
    await until(() => seen.texts.length === 1, '文字')
    assert.equal(seen.texts[0].eventId, 'om_9')

    const image = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } }).png().toBuffer()
    const file = join(await mkdtemp(join(tmpdir(), 'feishu-real-')), 'a.png')
    await writeFile(file, image)
    await copyFile(file, `${file}.copy`)
    assert.deepEqual(await channel.sendMedia('oc_1', { type: 'image', path: file }, 'u1'), { messageId: 'om_real' })
    const form = requests.find((item) => item.url.includes('/im/v1/images'))!.init.body as FormData
    assert.equal(form.get('image_type'), 'message')
    assert.equal((form.get('image') as Blob).size, image.length)
    const send = requests.find((item) => item.url.includes('/im/v1/messages'))!
    assert.match(send.url, /receive_id_type=chat_id/)
    assert.equal((send.init.headers as any).Authorization, 'Bearer t-fake')
    assert.equal(JSON.parse(String(send.init.body)).uuid, 'u1')

    socket!.terminate()
    await until(() => connections === 2 && seen.states.at(-1) === 'online', '断了自己重连')
    const last = socket!
    await channel.stop()
    await until(() => last.readyState === last.CLOSED, 'stop 后断开')
    await new Promise((resolve) => setTimeout(resolve, 150))
    assert.equal(connections, 2, 'stop 后不再重连')
    ok('真 SDK：card.action.trigger 会派发、提示会带回、会重连、stop 真的断开')
    await rm(join(file, '..'), { recursive: true, force: true })
  } finally {
    await channel.stop()
    server.close()
  }
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
