/**
 * 「脚本分析 / 对话」备用模型：首选平台没答成，云端自动换后台设的备用平台和模型。
 * 运行：npx tsx test/cloud-chat-failover.smoke.ts
 */
import assert from 'node:assert/strict'
import { chatFailure, createChatFailover } from '../services/cloud/src/chatFailover'
import { chatServedBy } from '../src/main/modules/clone/chatModels'
import { createDefaultManagedSettings, normalizeManagedSettings } from '../src/shared/cloud/managedSettings'

const reply = (status: number, body: unknown, type = 'application/json') => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': type } })
const answer = (text: string) => reply(200, { choices: [{ message: { content: text } }] })
const BODY = JSON.stringify({ model: 'gpt-6.2-sol', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,aGk=' } }] }] })
const primary = { platform: 'grsai', model: 'gpt-6.2-sol' } as const

function setup(first: (signal: AbortSignal) => Promise<Response>, second: () => Response = () => answer('备用答的')) {
  const settings = createDefaultManagedSettings()
  settings.enabled = true
  settings.platforms.grsai = { apiKey: 'grs', baseUrl: '' }
  settings.platforms.gaorui = { apiKey: 'gao', baseUrl: 'https://gaorui.test' }
  settings.capabilities.chat = { platform: 'grsai', model: 'gpt-6.2-sol', backup: { platform: 'gaorui', model: 'gemini-3.1-pro' } }
  const calls: string[] = []
  const sent: Array<{ url: string; auth: string; body: any }> = []
  const clock = { now: 1_000_000 }
  const failover = createChatFailover({
    readManagedSettings: () => settings,
    now: () => clock.now,
    fetchImpl: (async (url: string, init: RequestInit) => {
      calls.push('备用')
      sent.push({ url: String(url), auth: (init.headers as any).Authorization, body: JSON.parse(String(init.body)) })
      return second()
    }) as unknown as typeof fetch,
  })
  const ask = (extra: { body?: string; signal?: AbortSignal; timeoutMs?: number } = {}) =>
    failover.send({ primary, body: BODY, ...extra, sendPrimary: (signal) => { calls.push('首选'); return first(signal) } })
  return { settings, calls, sent, clock, ask }
}

async function main() {
  // 设置：保存、清洗、旧数据
  const clean = (backup: unknown) => normalizeManagedSettings({ capabilities: { chat: { platform: 'grsai', model: 'x', backup } } }).capabilities.chat.backup
  assert.deepEqual(clean({ platform: 'gaorui', model: ' gemini-3.1-pro ' }), { platform: 'gaorui', model: 'gemini-3.1-pro' })
  for (const bad of [undefined, null, { platform: 'gaorui', model: '' }, { platform: 'nope', model: 'x' }]) assert.equal(clean(bad), null)

  // 首选正常：不碰备用
  const good = setup(async () => answer('首选答的'))
  const ok = await good.ask()
  assert.match(await ok!.response.text(), /首选答的/)
  assert.deepEqual([ok!.usedBackup, good.calls], [false, ['首选']])

  // 各种没答成都换备用：换了平台、Key、模型，图片原样带上
  const bads: Array<() => Promise<Response>> = [
    async () => reply(500, 'boom'), async () => reply(429, { error: { message: 'saturated' } }), async () => reply(401, 'bad key'), async () => reply(403, '余额不足'),
    async () => reply(400, { error: { message: '该模型维护中' } }), async () => reply(200, { code: -1, msg: 'credits not enough' }), async () => reply(200, '<html>502</html>', 'text/html'),
    async () => answer(''), async () => { throw new TypeError('fetch failed') },
  ]
  for (const bad of bads) {
    const t = setup(bad)
    const res = await t.ask()
    assert.match(await res!.response.text(), /备用答的/)
    assert.deepEqual([res!.usedBackup, res!.platform, res!.model, t.calls.length], [true, 'gaorui', 'gemini-3.1-pro', 2])
    assert.equal(t.sent[0].url, 'https://gaorui.test/v1/chat/completions')
    assert.equal(t.sent[0].auth, 'Bearer gao')
    assert.equal(t.sent[0].body.model, 'gemini-3.1-pro')
    assert.deepEqual(t.sent[0].body.messages, JSON.parse(BODY).messages)
  }

  // 请求本身写错：不换
  const wrong = setup(async () => reply(400, { error: { message: 'messages is invalid' } }))
  assert.equal((await wrong.ask())!.response.status, 400)
  assert.deepEqual(wrong.calls, ['首选'])

  // 两个都不行：给回首选的报错；备用的 400 不当成结果
  const both = setup(async () => reply(503, 'first down'), () => reply(400, 'image not accepted'))
  const down = await both.ask()
  assert.deepEqual([down!.response.status, await down!.response.text(), down!.usedBackup], [503, 'first down', false])

  // 首选卡住：到时间换备用
  const hang = setup((signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))))
  assert.equal((await hang.ask({ timeoutMs: 20 }))!.usedBackup, true)
  hang.calls.length = 0
  await hang.ask({ timeoutMs: 20 })
  assert.deepEqual(hang.calls, ['备用'], '卡过一次，接下来先用备用')

  // 用户自己马上取消：不换，也不算平台坏；等很久才断开：算卡住
  for (const [waited, next] of [[1000, '首选'], [60_000, '备用']] as const) {
    let stuck = true
    const t = setup((signal) => (stuck ? new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))) : Promise.resolve(answer('好了'))))
    const user = new AbortController()
    const pending = t.ask({ signal: user.signal })
    t.clock.now += waited
    user.abort()
    await assert.rejects(pending)
    assert.deepEqual(t.calls, ['首选'])
    stuck = false
    await t.ask()
    assert.equal(t.calls[1], next)
  }

  // 连着失败 2 次：3 分钟内先用备用，过后再试首选
  const flaky = setup(async () => reply(500, 'x'))
  await flaky.ask()
  await flaky.ask()
  flaky.calls.length = 0
  await flaky.ask()
  assert.deepEqual(flaky.calls, ['备用'])
  flaky.clock.now += 3 * 60_000 + 1
  flaky.calls.length = 0
  await flaky.ask()
  assert.deepEqual(flaky.calls, ['首选', '备用'])

  // 没有可用的备用、带声音的请求：返回 null，照原来的方式发
  for (const change of [
    (s: any) => (s.capabilities.chat.backup = null),
    (s: any) => (s.platforms.gaorui.apiKey = ''),
    (s: any) => (s.capabilities.chat.backup = { ...primary }),
  ]) {
    const t = setup(async () => reply(500, 'x'))
    change(t.settings)
    assert.equal(await t.ask(), null)
  }
  const audio = JSON.stringify({ model: 'm', messages: [{ role: 'user', content: [{ type: 'input_audio', input_audio: { data: 'aa' } }] }] })
  assert.equal(await setup(async () => reply(500, 'x')).ask({ body: audio }), null)

  // 流式：成功就原样往下传
  const stream = setup(async () => reply(200, 'data: {"choices":[]}\n\n', 'text/event-stream; charset=utf-8'))
  assert.match(await (await stream.ask())!.response.text(), /^data:/)
  assert.equal(chatFailure(200, '{"choices":[{"message":{"content":[{"type":"text","text":"x"}]}}]}'), '')

  // 电脑端记账认得是谁答的
  assert.deepEqual(chatServedBy(new Response('', { headers: { 'x-klipmill-chat-served-by': encodeURIComponent('gaorui|gemini-3.1-pro') } }), 'a', 'grsai'), { platform: 'gaorui', model: 'gemini-3.1-pro' })
  assert.deepEqual(chatServedBy(new Response(''), 'a', 'grsai'), { platform: 'grsai', model: 'a' })
  console.log('cloud chat failover smoke test passed')
}

main().catch((error) => { console.error(error); process.exit(1) })
