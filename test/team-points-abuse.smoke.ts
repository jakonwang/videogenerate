/**
 * 成员借店主的 AI：没权限不能用对话 / 转写 / TikHub，次数按人限，看不到平台用量，失败退点次数按人算。
 * 引擎生成、免费试图、视频处理、电商数据金额：单个成员每天最多用店主额度的一半。
 * 真实云端 + 假 AI 平台（不产生真实调用和费用）。
 */
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import http from 'node:http'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { createCloudApp } from '../services/cloud/src/app'
import { createJustoneService } from '../services/cloud/src/justone'
import { withTeamActor } from '../services/cloud/src/teamContext'
import { getFfmpegExecutable } from '../src/main/lib/binariesPath'
import { cloudFileRef } from '../src/shared/cloud/relay'
import { MANAGED_SETTINGS_KEY } from '../services/cloud/src/service'
import { TEAM_MEMBER_HEADER } from '../src/shared/cloud/billing'
import { createDefaultManagedSettings } from '../src/shared/cloud/managedSettings'

const dir = mkdtempSync(join(tmpdir(), 'vg-team-abuse-'))

async function main() {
  let hits = 0
  const platform = http.createServer((req, res) => {
    hits += 1
    req.resume()
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ id: 'c1', status: 'processing', text: 'hi', data: [{ url: 'https://cdn.example.com/a.png' }], choices: [{ message: { content: 'hello' } }] }))
  })
  await new Promise<void>((resolve) => platform.listen(0, '127.0.0.1', resolve))
  const up = `http://127.0.0.1:${(platform.address() as AddressInfo).port}`
  const keyPath = join(dir, 'ent.pem')
  writeFileSync(keyPath, generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString())
  // 店主每天 8 次：每个成员最多用一半
  const app = createCloudApp({ dataDir: dir, dbPath: join(dir, 'cloud.sqlite'), entitlementPrivateKeyPath: keyPath, allowRegistration: true, mockPay: true, port: 0, tikhubBaseUrl: up, aiProxyChatPerDay: 8, aiProxyTikhubPerDay: 8, aiPerDay: 8, aiPerMinute: 100, cloneEnginePerDay: 2, ffmpegPerDay: 4, sceneSwapTrialsPerDay: 4 } as any, {
    generationProviders: { generateImage: async (input: any) => {
      const outputPath = join(input.outDir, 'r.png')
      await sharp({ create: { width: 90, height: 120, channels: 3, background: '#335577' } }).png().toFile(outputPath)
      return { outputPath } as any
    } },
    inspect: async () => '{}',
  })
  const { db, service, repo } = app
  await app.listen()
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  const failed: string[] = []
  // 每条单独记，一次看全哪些没过
  const check = async (name: string, run: () => Promise<void> | void) => {
    try {
      await run()
      console.log(`✓ ${name}`)
    } catch (error) {
      failed.push(name)
      console.log(`✗ ${name}：${(error as Error).message.split('\n').slice(0, 5).join(' ')}`)
    }
  }
  try {
    const settings = createDefaultManagedSettings()
    settings.enabled = true
    settings.tikhubApiKey = 'k'
    settings.platforms.ai666 = { apiKey: 'k', baseUrl: up }
    settings.capabilities.chat = { platform: 'ai666', model: 'gpt-4o' }
    settings.capabilities.image = { platform: 'ai666', model: 'gpt-image-1', quality: 'high' }
    repo.upsertConfig({ key: MANAGED_SETTINGS_KEY, value: settings, scope: 'private', description: '', updatedBy: null, now: Date.now() })
    const plan = db.prepare('SELECT code FROM plans LIMIT 1').get() as { code: string }
    db.prepare('UPDATE plans SET quotas = ? WHERE code = ?').run(JSON.stringify({ image: { mode: 'credits', freePerMonth: 0 }, video: { mode: 'credits', freePerMonth: 0 } }), plan.code)
    const user = (id: string) => repo.insertUser({ id, account: `${id}@example.com`, passwordHash: 'x', displayName: id, role: 'user', now: Date.now() })
    const boss = (id: string) => {
      user(id)
      db.prepare('UPDATE users SET credits = 100000, plan_code = ?, plan_expires_at = ? WHERE id = ?').run(plan.code, Date.now() + 30 * 86_400_000, id)
    }
    const member = (id: string, owner: string, role: string) => {
      user(id)
      db.prepare('INSERT INTO team_members (user_id, owner_id, name, role_id, shops, daily_points, created_at, updated_at) VALUES (?, ?, ?, ?, NULL, NULL, 1, 1)').run(id, owner, id, role)
    }
    boss('boss')
    member('fin', 'boss', 'finance')
    member('adv', 'boss', 'advertiser')
    for (const id of ['ed1', 'ed2', 'ed3']) member(id, 'boss', 'editor')
    boss('boss2')
    for (const id of ['r1', 'r2']) member(id, 'boss2', 'editor')

    const session = (id: string) => service.issueEngineSession(id)
    const send = (token: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
      fetch(`${base}${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
    const tokens = new Map<string, string>()
    const proxy = (id: string, method: string, path: string, body?: unknown, headers?: Record<string, string>) => {
      if (!tokens.has(id)) tokens.set(id, service.issueEngineProxyToken(id, session(id)))
      return send(tokens.get(id)!, method, `/api/v1/ai-proxy/${path}`, body, headers)
    }
    const chat = (id: string, headers?: Record<string, string>) => proxy(id, 'POST', 'ai666/v1/chat/completions', { model: 'gpt-4o', messages: [] }, headers)
    const tikhub = (id: string) => proxy(id, 'GET', 'tikhub/api/v1/tiktok/app/v3/fetch_one_video_by_share_url?share_url=x')

    await check('没有「花点数」的成员不能用对话、转写、向量、上传、TikHub，也没有发到平台', async () => {
      const before = hits
      for (const id of ['fin', 'adv']) {
        assert.equal((await chat(id)).status, 403)
        for (const path of ['audio/transcriptions', 'embeddings', 'files', 'moderations']) assert.equal((await proxy(id, 'POST', `ai666/v1/${path}`, { model: 'whisper-1' })).status, 403, path)
        assert.equal((await tikhub(id)).status, 403)
      }
      assert.equal(hits, before)
    })
    await check('查进度照旧', async () => {
      assert.equal((await proxy('fin', 'GET', 'ai666/v1/video/generations/t1')).status, 200)
      assert.equal((await proxy('fin', 'POST', 'ai666/v1/video/query', { id: 't1' })).status, 200)
    })
    await check('对话次数按人限：成员用完，别的成员和店主还能用', async () => {
      const codes = []
      for (let i = 0; i < 5; i += 1) codes.push((await chat('ed1')).status)
      assert.deepEqual(codes, [200, 200, 200, 200, 403])
      assert.equal((await chat('ed2')).status, 200)
      assert.equal((await chat('boss')).status, 200)
    })
    await check('店主令牌替成员干活（引擎、代办）也算到成员的次数里', async () => {
      assert.equal((await chat('boss', { [TEAM_MEMBER_HEADER]: 'ed1' })).status, 403)
      assert.equal((await chat('boss')).status, 200)
    })
    await check('TikHub 次数按人限', async () => {
      const codes = []
      for (let i = 0; i < 5; i += 1) codes.push((await tikhub('ed1')).status)
      assert.deepEqual(codes, [200, 200, 200, 200, 403])
      assert.equal((await tikhub('boss')).status, 200)
    })
    await check('/ai/chat 次数按人限', async () => {
      const token = session('ed1')
      const codes = []
      for (let i = 0; i < 5; i += 1) codes.push((await send(token, 'POST', '/api/v1/ai/chat', { prompt: 'x' })).status)
      assert.deepEqual(codes, [200, 200, 200, 200, 403])
      assert.equal((await send(session('boss'), 'POST', '/api/v1/ai/chat', { prompt: 'x' })).status, 200)
    })
    await check('失败退点次数按人算，店主和别的成员不受影响', async () => {
      db.prepare("DELETE FROM usage_holds WHERE user_id = 'boss2'").run()
      const limit = service.billing.pricing().defaults.refundPerDay
      const fail = async (token: string) => {
        const hold = ((await (await send(token, 'POST', '/api/v1/usage/hold', { capability: 'image', platform: 'ai666', model: 'gpt-image-1' })).json()) as any).hold
        return ((await (await send(token, 'POST', `/api/v1/usage/holds/${hold.id}/settle`, { ok: false, reason: 'x' })).json()) as any).hold.status as string
      }
      const r1 = session('r1')
      for (let i = 0; i < limit; i += 1) assert.equal(await fail(r1), 'released')
      assert.equal(await fail(r1), 'committed')
      const owner = session('boss2')
      for (let i = 0; i < limit; i += 1) assert.equal(await fail(owner), 'released', `店主第 ${i + 1} 次`)
      assert.equal(await fail(owner), 'committed', '店主自己的上限和原来一样')
      assert.equal(await fail(session('r2')), 'released')
    })
    const act = <T>(id: string, run: () => T) => withTeamActor(service.billing.memberAccess('boss2', id), run)
    const own = <T>(run: () => T) => withTeamActor(null, run)
    const video = join(dir, 'ref.mp4')
    assert.equal(spawnSync(getFfmpegExecutable(), ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=25', '-t', '3', '-pix_fmt', 'yuv420p', video]).status, 0)
    const videoFileId = app.sync.uploadFile('boss2', readFileSync(video), 'video/mp4').fileId
    const refused = (error: any) => error.status === 403 && /你今天的.+已用完（每人每天/.test(error.message)

    await check('视频处理次数：成员最多一半，店主还能用', async () => {
      const make = () => app.generation.create('boss2', { kind: 'frames', videoFileId } as any)
      act('r1', make)
      act('r1', make)
      assert.throws(() => act('r1', make), refused)
      own(make)
      act('r2', make)
      assert.throws(() => own(make), (error: any) => error.status === 429, '店主的总数照旧')
    })
    await check('电商数据金额：成员最多一半，同时点也不能超，店主还能用', async () => {
      const justone = createJustoneService({ db, repo, billing: service.billing, now: Date.now, fetchImpl: (async () => { await new Promise((r) => setTimeout(r, 30)); return new Response(JSON.stringify({ code: 0, data: { ok: 1 } })) }) as any })
      justone.saveSettings({ token: 't', pointsPerYuan: 10, dailyLimitYuan: 0.4 } as any, 'boss2')
      const fen = justone.prices().prices.find((item) => item.path === '/api/1688/search-item-list/v2')!.fen
      justone.saveSettings({ token: 't', pointsPerYuan: 10, dailyLimitYuan: (fen * 4) / 100 } as any, 'boss2')
      const read = (keyword: string) => justone.call('boss2', { path: '/api/1688/search-item-list/v2', params: { keyword } } as any, 'web')
      const results = await act('r1', () => Promise.allSettled(['a', 'b', 'c'].map(read)))
      assert.deepEqual(results.map((item) => item.status), ['fulfilled', 'fulfilled', 'rejected'])
      assert.ok(refused((results[2] as PromiseRejectedResult).reason), String((results[2] as PromiseRejectedResult).reason))
      assert.equal((await act('r1', () => read('a'))).cost.cached, true, '缓存照样能看')
      await own(() => read('d'))
      await own(() => read('e'))
      await assert.rejects(own(() => read('f')), (error: any) => error.status === 429)
    })
    await check('免费试图：成员最多一半，超出的扣点并说明，店主还有', async () => {
      const png = await sharp({ create: { width: 90, height: 120, channels: 3, background: '#aabbcc' } }).png().toBuffer()
      const fileId = app.sync.uploadFile('boss2', png, 'image/png').fileId
      const make = () => app.sceneSwap.create('boss2', { mode: 'blend', images: [{ fileId, name: 'A1-1.jpg' }, { fileId, name: 'A2-1.jpg' }], random: { text: 'x', variants: 1 } } as any)
      const free = (batch: ReturnType<typeof make>) => batch.items.filter((item) => item.trial).length
      assert.equal(act('r1', () => app.sceneSwap.info('boss2')).trialsLeft, 2)
      const first = act('r1', make)
      assert.equal(free(first), 2)
      assert.equal(first.notice, undefined)
      const second = act('r1', make)
      assert.equal(free(second), 0)
      assert.match(String(second.notice), /免费试图每人每天 2 张，你今天的已用完/)
      assert.equal(act('r1', () => app.sceneSwap.info('boss2')).trialsLeft, 0)
      const mine = own(make)
      assert.equal(free(mine), 2)
      assert.equal(mine.notice, undefined)
      await app.sceneSwap.idle()
    })
    await check('服务器复刻引擎：成员最多一半，店主还能用', async () => {
      const calls = (who: string) => Number((db.prepare("SELECT COALESCE(SUM(calls), 0) AS n FROM ai_usage WHERE user_id = ? AND purpose = 'clone-engine'").get(who) as any).n)
      const engine = (method: string, args: any) => app.cloneEngine.call('boss2', 'clone', method, [args]).then((res: any) => res.result)
      const analyze = async () => {
        const made = await engine('createDraftProject', { locale: 'zh-CN', title: 'x' })
        const id = made.project?.id ?? made.id
        const bound = await engine('bindProjectReferenceVideo', { cloneProjectId: id, videoPath: cloudFileRef(videoFileId, 'ref.mp4') })
        const error = await engine('createBlueprint', { cloneProjectId: id, videoPath: String((bound.project ?? bound).referenceVideoPath), locale: 'zh-CN' }).then(() => '', (e) => String(e.message))
        return error + JSON.stringify(await engine('getProject', { cloneProjectId: id }))
      }
      const one = await act('r1', analyze)
      const two = await act('r1', analyze)
      assert.equal(calls('boss2'), 1, '成员只能用掉一半')
      assert.match(one + two, /你今天的服务器复刻生成次数已用完（每人每天 1 次）/)
      await own(analyze)
      assert.equal(calls('boss2'), 2, '店主还能用剩下的')
    })
    await check('店主是超级管理员：成员看不到平台用量，次数照样有上限；店主自己照旧', async () => {
      db.prepare("UPDATE users SET role = 'super_admin' WHERE id = 'boss'").run()
      const before = hits
      for (const id of ['fin', 'ed1']) assert.equal((await proxy(id, 'GET', 'ai666/api/log/token')).status, 403)
      assert.equal((await proxy('boss', 'GET', 'ai666/api/log/token', undefined, { [TEAM_MEMBER_HEADER]: 'ed1' })).status, 403, '替成员干活也不行')
      assert.equal(hits, before)
      assert.equal((await proxy('boss', 'GET', 'ai666/api/log/token')).status, 200)
      assert.equal((await chat('ed1')).status, 403)
      for (let i = 0; i < 10; i += 1) assert.equal((await chat('boss')).status, 200)
    })
    assert.deepEqual(failed, [])
    console.log('team points abuse smoke test passed')
  } finally {
    await app.close()
    platform.close()
  }
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
