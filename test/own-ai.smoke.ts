/**
 * 「用自己的 AI 账号优先」：有额度先用订阅；没额度、断网、超时、空结果都自动走平台；内容不合规不换平台。
 * 用假的 Codex / Claude 程序，不联网，不花额度。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { generateScopedGptShotFrameImage } from '../src/main/modules/clone/gptImage'
import { OwnAiError, setOwnAiRoute } from '../src/main/modules/clone/ownAiRoute'
import { generateChatCompletion } from '../src/main/modules/clone/unifiedChat'
import { parseClaudeOutput } from '../src/main/modules/own-ai/claude'
import { CODEX_ARGS, classifyTurnError, parseLimits } from '../src/main/modules/own-ai/codex'
import { createOwnAiRouter, type OwnAiSource } from '../src/main/modules/own-ai/router'
import { createOwnAiService } from '../src/main/modules/own-ai/service'

const FAKE_CODEX = `
const fs = require('fs')
const mode = () => fs.readFileSync(process.env.FAKE_DIR + '/mode', 'utf8')
const log = (x) => fs.appendFileSync(process.env.FAKE_DIR + '/codex.log', JSON.stringify(x) + '\\n')
const send = (x) => process.stdout.write(JSON.stringify(x) + '\\n')
let n = 0, loggedIn = fs.existsSync(process.env.FAKE_DIR + '/in')
log({ start: true, home: process.env.CODEX_HOME, key: process.env.OPENAI_API_KEY || '' })
require('readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line), p = m.params || {}, ok = (result) => send({ id: m.id, result })
  const now = mode()
  if (!m.method || m.method === 'initialized') return log(m)
  if (m.method === 'initialize') return ok({})
  if (m.method === 'mcpServerStatus/list') return ok({ data: now === 'mcp' ? [{ name: 'node_repl' }] : [] })
  if (m.method === 'account/read') return ok({ account: loggedIn ? { type: 'chatgpt', email: 'x', planType: 'plus' } : null })
  if (m.method === 'account/login/start') {
    ok({ type: 'chatgpt', loginId: 'L', authUrl: now === 'badurl' ? 'https://evil.example/login' : 'https://auth.openai.com/oauth' })
    return setTimeout(() => { loggedIn = true; fs.writeFileSync(process.env.FAKE_DIR + '/in', ''); send({ method: 'account/login/completed', params: { loginId: 'L', success: true } }) }, 100)
  }
  if (m.method === 'account/logout') { loggedIn = false; fs.unlinkSync(process.env.FAKE_DIR + '/in'); return ok({}) }
  if (m.method === 'account/rateLimits/read') {
    const full = now === 'full'
    return ok({ ordinaryUsageAllowed: !full, rateLimits: { primary: { usedPercent: full ? 100 : 12, resetsAt: Math.floor(Date.now() / 1000) + 3600 }, secondary: { usedPercent: 20, resetsAt: Math.floor(Date.now() / 1000) + 99999 } } })
  }
  if (m.method === 'thread/start') { log({ thread: p }); return ok({ thread: { id: 'T' + ++n } }) }
  if (m.method === 'turn/interrupt') return log({ interrupt: p })
  if (m.method === 'turn/start') {
    const threadId = p.threadId
    log({ turn: p.input.map((i) => i.type + ':' + (i.text || i.path || (i.url || '').slice(0, 30))) })
    ok({ turn: { id: 'U' } })
    const item = (x) => send({ method: 'item/completed', params: { threadId, item: x } })
    const done = (error) => send({ method: 'turn/completed', params: { threadId, turn: { status: error ? 'failed' : 'completed', error } } })
    if (now === 'crash') return process.exit(3)
    if (now === 'hang') return
    if (now === 'quota') return done({ message: 'limit', codexErrorInfo: 'usageLimitExceeded' })
    if (now === 'offline') return done({ message: 'net', codexErrorInfo: { httpConnectionFailed: {} } })
    if (now === 'policy') return done({ message: 'no', codexErrorInfo: 'cyberPolicy' })
    if (now === 'shell') return send({ id: 900, method: 'item/commandExecution/requestApproval', params: { threadId } })
    if (now === 'tool') return send({ method: 'item/started', params: { threadId, item: { type: 'mcpToolCall' } } })
    if (now === 'empty') return done()
    const wantsImage = p.input[0].text.includes('image generation tool')
    if (wantsImage) item({ type: 'imageGeneration', status: 'completed', result: fs.readFileSync(process.env.FAKE_DIR + '/own.png').toString('base64') })
    item({ type: 'agentMessage', text: wantsImage ? 'done' : '{"from":"chatgpt"}' })
    done()
  }
})
`
const FAKE_CLAUDE = `
const fs = require('fs')
const mode = fs.readFileSync(process.env.FAKE_DIR + '/claude-mode', 'utf8')
if (process.argv.includes('auth')) { const own = process.argv.includes('--setting-sources'); console.log(JSON.stringify({ loggedIn: mode !== 'out', authMethod: !own ? 'oauth_token' : mode === 'console' ? 'console' : 'claude.ai', subscriptionType: 'max' })); process.exit(0) }
let body = ''
process.stdin.on('data', (d) => (body += d)).on('end', () => {
  fs.appendFileSync(process.env.FAKE_DIR + '/claude.log', JSON.stringify({ args: process.argv.slice(2), body: JSON.parse(body), key: process.env.ANTHROPIC_API_KEY || '' }) + '\\n')
  console.log(JSON.stringify({ type: 'system', subtype: 'init', tools: [], mcp_servers: [], model: 'claude-opus-5-5' }))
  if (mode === 'limit') {
    console.log(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: Math.floor(Date.now() / 1000) + 600 } }))
    console.log(JSON.stringify({ type: 'assistant', error: 'rate_limit', message: {} }))
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: 'limit' }))
  } else console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '{"from":"claude"}' }))
})
`

const credentials = { ai666Hub: { enabled: true, baseUrl: 'https://ai.example', apiKey: 'k', chatModel: 'gpt-4.1', chatEndpointStyle: 'openai_compatible' } } as never
const minute = 60_000

async function until(check: () => Promise<boolean>, what: string) {
  for (let i = 0; i < 100; i += 1) {
    if (await check()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.fail(`等不到：${what}`)
}

async function testRouter() {
  let now = 1_000_000
  let fail: OwnAiError | null = null
  let calls = 0
  const source: OwnAiSource = {
    id: 'chatgpt',
    enabled: () => true,
    concurrency: { chat: 1 },
    check: async () => undefined,
    chat: async () => {
      calls += 1
      if (fail) throw fail
      return { model: 'm', content: 'ok' }
    },
  }
  const router = createOwnAiRouter({ sources: [source], now: () => now })
  const ask = () => router.chat({ prompt: 'x', images: [] })
  const rests = async (error: OwnAiError, ms: number) => {
    fail = error
    assert.equal(await ask(), null)
    const before = calls
    now += ms - 1
    assert.equal(await ask(), null)
    assert.equal(calls, before, '休息期间不再去试')
    now += 1
    fail = null
    assert.equal((await ask())?.content, 'ok', '到点后自动恢复')
  }
  await rests(new OwnAiError('quota', 'q', now + 5 * minute), 5 * minute)
  await rests(new OwnAiError('quota', '没有恢复时间'), 30 * minute)
  await rests(new OwnAiError('busy', 'b'), minute)
  // 连续失败逐步加长：1、2、5、15、15 分钟
  fail = new OwnAiError('busy', 'b')
  for (const step of [1, 2, 5, 15, 15]) {
    await ask()
    assert.equal(router.state('chatgpt').until, now + step * minute)
    now += step * minute
  }
  fail = new OwnAiError('auth', 'a')
  await ask()
  now += 1000 * minute
  assert.equal(router.state('chatgpt').reason, 'auth', '登录失效要等用户处理')
  router.reset('chatgpt')
  fail = null
  assert.ok(await ask())

  // 排队太久改走平台，名额不会漏
  let finish = () => {}
  const slow = createOwnAiRouter({ queueLimitMs: 30, sources: [{ ...source, chat: () => new Promise((resolve) => (finish = () => resolve({ model: 'm', content: 'slow' }))) }] })
  const first = slow.chat({ prompt: '1', images: [] })
  assert.equal(await slow.chat({ prompt: '2', images: [] }), null)
  assert.equal(slow.state('chatgpt').usable, true, '排队超时不影响后面的')
  finish()
  assert.equal((await first)?.content, 'slow')
  const third = slow.chat({ prompt: '3', images: [] })
  await new Promise((resolve) => setTimeout(resolve, 5))
  finish()
  assert.equal((await third)?.content, 'slow')
  console.log('✓ 切换规则：额度、忙、登录失效、排队')
}

function testParsing() {
  assert.equal(parseLimits({ ordinaryUsageAllowed: null, rateLimits: { primary: { usedPercent: 99 } } }).exhausted, false, '未知不拦')
  assert.deepEqual(parseLimits({ rateLimits: { primary: { usedPercent: 100, resetsAt: 50 }, secondary: { usedPercent: 100, resetsAt: 90 } } }).until, 90_000, '两个都满，等晚的那个')
  assert.equal(classifyTurnError({ codexErrorInfo: 'unauthorized' }).reason, 'auth')
  assert.equal(classifyTurnError({ codexErrorInfo: { responseStreamDisconnected: {} } }).reason, 'busy')
  assert.equal(classifyTurnError({ message: 'unexpected status 401 Unauthorized: x', codexErrorInfo: { httpConnectionFailed: {} } }).reason, 'auth')
  assert.equal(classifyTurnError(null).reason, 'unavailable')
  const line = (...items: object[]) => items.map((item) => JSON.stringify(item)).join('\n')
  const reason = (text: string) => {
    try {
      parseClaudeOutput(text)
      return 'ok'
    } catch (error) {
      return (error as OwnAiError).reason
    }
  }
  const bad = { type: 'result', subtype: 'success', is_error: true, result: 'x' }
  assert.equal(reason(line({ type: 'assistant', error: 'authentication_failed' }, bad)), 'auth')
  assert.equal(reason(line({ type: 'assistant', error: 'overloaded' }, bad)), 'busy')
  assert.equal(reason(line({ type: 'assistant', error: 'billing_error' }, bad)), 'quota')
  assert.equal(reason(line({ type: 'result', subtype: 'success', stop_reason: 'refusal', result: '' })), 'refused')
  assert.equal(reason(line({ type: 'result', subtype: 'success', result: ' ' })), 'empty')
  assert.equal(reason(line({ type: 'system', subtype: 'init', tools: ['Bash'] }, { type: 'result', subtype: 'success', result: 'hi' })), 'unsafe')
  assert.equal(reason('not json'), 'unavailable')
  for (const name of ['shell_tool', 'unified_exec', 'view_image', 'plugins', 'apps']) assert.ok(CODEX_ARGS.includes(name), `必须关掉 ${name}`)
  console.log('✓ 额度和错误分类')
}

async function main() {
  testParsing()
  await testRouter()

  const dir = await mkdtemp(join(tmpdir(), 'own-ai-'))
  const color = (background: string, file: string) => sharp({ create: { width: 90, height: 160, channels: 3, background } }).png().toFile(join(dir, file))
  await color('#ff0000', 'own.png')
  await color('#00ff00', 'ref.png')
  await writeFile(join(dir, 'codex.cjs'), FAKE_CODEX)
  await writeFile(join(dir, 'claude.cjs'), FAKE_CLAUDE)
  const mode = (value: string) => writeFile(join(dir, 'mode'), value)
  const claudeMode = (value: string) => writeFile(join(dir, 'claude-mode'), value)
  const log = async (file: string) => (await readFile(join(dir, file), 'utf8')).trim().split('\n').map((item) => JSON.parse(item))
  await mode('ok')
  await claudeMode('out')
  process.env.FAKE_DIR = dir
  process.env.OPENAI_API_KEY = 'should-not-leak'
  process.env.ANTHROPIC_API_KEY = 'should-not-leak'

  // 平台接口：数一数真正走了几次
  let platform = 0
  globalThis.fetch = (async () => {
    platform += 1
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"from":"platform"}' } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  const opened: string[] = []
  const make = () =>
    createOwnAiService({
      dir: join(dir, 'data'),
      version: '0',
      fetch: globalThis.fetch,
      openExternal: async (url) => opened.push(url),
      codexCommand: () => ({ file: process.execPath, args: [join(dir, 'codex.cjs')] }),
      claudeCommand: () => ({ file: process.execPath, args: [join(dir, 'claude.cjs')] }),
    })
  let service = make()
  await service.init()
  const ask = async (timeoutMs?: number) => (await generateChatCompletion({ credentials, system: 'SYS', prompt: 'hi', timeoutMs })).content
  const recheck = () => service.status(true)

  try {
    assert.match(await ask(), /platform/)
    console.log('✓ 没打开开关：和以前一样走平台')

    // 登录地址不是官方的：不打开浏览器、不启用
    await mode('badurl')
    await service.setChatgpt(true)
    await until(async () => (await service.status()).chatgpt.phase === 'idle', '检查登录地址')
    assert.equal(opened.length, 0)
    assert.equal((await service.status()).chatgpt.enabled, false)

    await rm(join(dir, 'in'), { force: true })
    service.stop()
    service = make()
    await service.init()
    await mode('ok')
    await service.setChatgpt(true)
    await until(async () => (await service.status()).chatgpt.loginUrl === 'https://auth.openai.com/oauth', '等登录时能复制链接')
    await until(async () => (await service.status()).chatgpt.enabled, '登录完成后打开')
    assert.equal((await service.status()).chatgpt.loginUrl, '', '登录好就清掉链接')
    await until(async () => Boolean((await service.status()).chatgpt.primary), '读到额度')
    assert.deepEqual(opened, ['https://auth.openai.com/oauth'])
    const before = platform
    assert.match(await ask(), /chatgpt/)
    assert.equal(platform, before, '没有花平台的钱')
    const status = await service.status()
    assert.equal(status.chatgpt.plan, 'plus')
    assert.equal(status.chatgpt.today.chat, 1)
    const records = await log('codex.log')
    assert.ok(records.every((item) => !item.start || (item.key === '' && item.home.includes('codex-home'))), '独立目录，不带 API Key')
    const thread = records.filter((item) => item.thread).at(-1).thread
    assert.equal(thread.sandbox, 'read-only')
    assert.equal(thread.approvalPolicy, 'never')
    assert.match(thread.baseInstructions, /SYS/)
    console.log('✓ 登录、对话走订阅、读到额度')

    const draw = (extra: object = {}) =>
      generateScopedGptShotFrameImage({ credentials: {} as never, prompt: 'P', imagePaths: [join(dir, 'ref.png')], outDir: join(dir, 'out'), filePrefix: 'x', normalizeOutput: 'preserve', ...extra })
    const pixel = async (file: string) => (await sharp(file).raw().toBuffer()).subarray(0, 3).toString('hex')
    assert.equal(await pixel(await draw()), 'ff0000', '保存的是订阅出的图')
    const turn = (await log('codex.log')).filter((item) => item.turn).at(-1).turn
    assert.ok(turn[1].startsWith('localImage:') && turn[1].endsWith('ref.png'), '参考图传过去了')
    console.log('✓ 出图走订阅')

    const turns = async () => (await log('codex.log')).filter((item) => item.turn).length
    for (const [name, reason] of [['quota', 'quota'], ['offline', 'busy'], ['crash', 'unavailable'], ['shell', 'unsafe'], ['tool', 'unsafe'], ['mcp', 'unsafe']] as const) {
      await mode(name)
      if (name === 'mcp') {
        service.stop()
        service = make()
        await service.init()
      }
      assert.match(await ask(), /platform/, `${name} 自动走平台`)
      const state = (await service.status()).chatgpt.state
      assert.equal(state.reason, reason, name)
      const count = await turns()
      assert.match(await ask(), /platform/)
      assert.equal(await turns(), count, `${name} 之后先不再试订阅`)
      await mode('ok')
      if (name === 'mcp') service.stop(), (service = make()), await service.init()
      await recheck()
      assert.match(await ask(), /chatgpt/, `${name} 恢复后又用回订阅`)
    }

    await mode('full')
    await recheck()
    const count = await turns()
    assert.match(await ask(), /platform/)
    assert.equal(await turns(), count, '额度已满就不发请求')
    const full = (await service.status()).chatgpt.state
    assert.equal(full.reason, 'quota')
    assert.ok(full.until! > Date.now() + 50 * minute, '记住恢复时间')

    await mode('empty')
    await recheck()
    assert.match(await ask(), /platform/)
    assert.equal((await service.status()).chatgpt.state.usable, true, '一次空结果不停用')

    await mode('hang')
    assert.match(await ask(300), /platform/)
    await until(async () => (await log('codex.log')).some((item) => item.interrupt), '超时先取消')
    assert.equal((await service.status()).chatgpt.state.reason, 'timeout')

    await mode('policy')
    await recheck()
    const paid = platform
    await assert.rejects(ask(), /内容不合规/)
    assert.equal(platform, paid, '不合规不换平台')
    console.log('✓ 额度用完、断网、崩溃、越权、超时、空结果都自动走平台；不合规直接说明')

    // Claude：没登录打不开；打开后对话先用它，图片不受影响
    await mode('ok')
    await recheck()
    assert.equal((await service.setClaude({ enabled: true })).claude.enabled, false)
    await claudeMode('console')
    assert.equal((await service.setClaude({ enabled: true })).claude.enabled, false, '按 API 收费的登录不算')
    await claudeMode('ok')
    assert.equal((await service.setClaude({ enabled: true, dailyLimit: 2 })).claude.enabled, true)
    assert.match(await ask(), /claude/)
    const call = (await log('claude.log')).at(-1)
    assert.equal(call.key, '')
    assert.equal(call.args[call.args.indexOf('--tools') + 1], '', '不带任何工具')
    assert.match(JSON.stringify(call.body), /SYS/)
    assert.equal(await pixel(await draw()), 'ff0000')
    await claudeMode('limit')
    assert.match(await ask(), /chatgpt/, 'Claude 没额度 → ChatGPT')
    assert.equal((await service.status()).claude.state.reason, 'quota')
    await mode('quota')
    assert.match(await ask(), /platform/, '两个都没额度 → 平台')
    await claudeMode('ok')
    await mode('ok')
    await recheck()
    assert.match(await ask(), /claude/)
    assert.match(await ask(), /chatgpt/, '到了每天上限')
    assert.equal((await service.status()).claude.state.reason, 'daily_limit')
    console.log('✓ Claude → ChatGPT → 平台')

    // 重启后记得开关；退出登录后关掉
    service.stop()
    service = make()
    await service.init()
    const restored = await service.status()
    assert.ok(restored.chatgpt.enabled && restored.claude.enabled && restored.claude.today.chat === 2)
    await service.setClaude({ enabled: false })
    const out = await service.logoutChatgpt()
    assert.ok(!out.chatgpt.enabled && !out.chatgpt.loggedIn)
    assert.match(await ask(), /platform/)
    console.log('✓ 重启保留设置，退出登录后走平台')

    setOwnAiRoute({ chat: async () => { throw new Error('boom') }, image: async () => null })
    assert.match(await ask(), /platform/, '内部出任何意外也不影响平台')
  } finally {
    service.stop()
    setOwnAiRoute(null)
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}

void main().catch((error) => {
  console.error(error)
  process.exit(1)
})
