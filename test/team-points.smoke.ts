/**
 * 成员花点数：从店主扣、记到人、受「花点数」和每日上限约束。
 * 真实云端 + 真实引擎子进程 + 假 AI 平台（不产生真实调用和费用）。
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import http from 'node:http'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import PQueue from 'p-queue'
import sharp from 'sharp'
import type { TeamAccess } from '../src/shared/cloud/team'

const root = mkdtempSync(join(tmpdir(), 'vg-team-points-'))
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'desktop')
const DAY = 86_400_000
const BEIJING = 8 * 3_600_000
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function main() {
  const { createCloudApp } = await import('../services/cloud/src/app')
  const { MANAGED_SETTINGS_KEY } = await import('../services/cloud/src/service')
  const { createJustoneService } = await import('../services/cloud/src/justone')
  const { withTeamActor } = await import('../services/cloud/src/teamContext')
  const { createDefaultManagedSettings } = await import('../src/shared/cloud/managedSettings')
  const { cloudFileRef } = await import('../src/shared/cloud/relay')
  const { TEAM_MEMBER_HEADER } = await import('../src/shared/cloud/billing')
  const { getFfmpegExecutable } = await import('../src/main/lib/binariesPath')
  const tool = await import('../src/main/lib/teamMember')

  const upstreamHeaders: http.IncomingHttpHeaders[] = []
  const platform = http.createServer((req, res) => {
    upstreamHeaders.push(req.headers)
    req.resume()
    // 慢一点，让两个成员的活真的叠在一起
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ id: 'c1', data: [{ url: 'https://cdn.example.com/a.png' }], choices: [{ message: { content: '{} ![i](https://cdn.example.com/a.png)' } }] }))
    }, 150)
  })
  await new Promise<void>((resolve) => platform.listen(0, '127.0.0.1', resolve))
  const up = `http://127.0.0.1:${(platform.address() as AddressInfo).port}`

  const keyPath = join(root, 'ent.pem')
  writeFileSync(keyPath, generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString())
  // 固定在北京时间中午，测试不会跨天
  let shift = Math.floor((Date.now() + BEIJING) / DAY) * DAY - BEIJING + DAY / 2 - Date.now()
  const clock = () => Date.now() + shift
  let holdMatte = false
  const app = createCloudApp(
    { dataDir: join(root, 'cloud'), dbPath: join(root, 'cloud', 'cloud.sqlite'), entitlementPrivateKeyPath: keyPath, allowRegistration: true, mockPay: true, port: 0, cloneEnginePerDay: 100, sceneSwapTrialsPerDay: 0, sceneSwapConcurrency: 1 } as any,
    {
      now: clock,
      generationProviders: {
        generateImage: async (input: any) => {
          const outputPath = join(input.outDir, 'r.png')
          await sharp({ create: { width: 90, height: 120, channels: 3, background: '#335577' } }).png().toFile(outputPath)
          return { outputPath } as any
        },
      },
      matting: { available: () => true, run: async (_in: string, output: string) => {
        while (holdMatte) await sleep(20)
        await sharp({ create: { width: 90, height: 120, channels: 3, background: '#ffffff' } }).extractChannel(0).png().toFile(output)
      } } as any,
      inspect: async () => '{"edge":true,"light":true,"color":true,"pattern":true,"face":true}',
    },
  )
  const { db, service } = app
  const { billing } = service
  try {
    const settings = createDefaultManagedSettings()
    settings.enabled = true
    settings.platforms.ai666 = { apiKey: 'test-key', baseUrl: up }
    // 对话用出图模型：引擎分析一次就是一次按次扣点的出图
    settings.capabilities.chat = { platform: 'ai666', model: 'gpt-4o-image' }
    settings.capabilities.image = { platform: 'ai666', model: 'gpt-image-1', quality: 'high' }
    settings.capabilities.video = { platform: 'ai666', model: 'veo_3_1-fast' }
    app.repo.upsertConfig({ key: MANAGED_SETTINGS_KEY, value: settings, scope: 'private', description: '', updatedBy: null, now: Date.now() })
    await app.listen()
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`

    const plan = db.prepare('SELECT code FROM plans LIMIT 1').get() as { code: string }
    db.prepare('UPDATE plans SET quotas = ? WHERE code = ?').run(JSON.stringify({ image: { mode: 'credits', freePerMonth: 0 }, video: { mode: 'credits', freePerMonth: 0 } }), plan.code)
    const addUser = (id: string, credits = 0) => {
      app.repo.insertUser({ id, account: `${id}@example.com`, passwordHash: 'x', displayName: id, role: 'user', now: Date.now() })
      if (credits) db.prepare('UPDATE users SET credits = ?, plan_code = ?, plan_expires_at = ? WHERE id = ?').run(credits, plan.code, clock() + 30 * DAY, id)
    }
    addUser('boss', 100_000)
    addUser('other', 100_000)
    const addMember = (id: string, owner: string, name: string, role: string, daily: number | null) => {
      addUser(id)
      db.prepare('INSERT INTO team_members (user_id, owner_id, name, role_id, shops, daily_points, created_at, updated_at) VALUES (?, ?, ?, ?, NULL, ?, ?, ?)').run(id, owner, name, role, daily, clock(), clock())
    }
    addMember('m1', 'boss', '小林', 'operator', null)
    addMember('m2', 'boss', '小美', 'editor', null)
    addMember('m3', 'boss', '阿投', 'advertiser', null)
    addMember('x1', 'other', '别家的', 'operator', null)
    const limit = (id: string, n: number | null) => db.prepare('UPDATE team_members SET daily_points = ? WHERE user_id = ?').run(n, id)
    const access = (id: string, owner = 'boss'): TeamAccess => billing.memberAccess(owner, id)!
    const balance = () => billing.balance('boss')
    const image = { capability: 'image', platform: 'ai666', model: 'gpt-image-1' } as any
    const hold = (member: string | null, input = image, owner = 'boss') => withTeamActor(member ? access(member) : null, () => billing.hold(owner, input))
    const lastHold = () => db.prepare('SELECT * FROM usage_holds ORDER BY rowid DESC LIMIT 1').get() as any
    const spent = (id: string) => billing.pointsToday('boss', id)
    const refuse = (run: () => unknown, message: RegExp) => assert.throws(run, (error: any) => error.status === 403 && message.test(error.message))

    // ---- 店主扣点和现在一样
    const before = balance()
    const own = hold(null)
    const price = own.points
    assert.ok(price > 0)
    assert.equal(balance(), before - price)
    assert.equal(lastHold().member_id, null)
    assert.equal(lastHold().member_points, 0)
    billing.settle(null, own.id, false, '失败')
    assert.equal(balance(), before)
    assert.ok(!('memberId' in billing.credits(app.repo.getUserById('boss')!, 1, 20).ledger.items[0]!))
    console.log('✓ 店主扣点、退回和原来一样，不带成员')

    // ---- 上限边界、退回后可再用
    limit('m1', price * 2)
    const a = hold('m1')
    assert.equal(balance(), before - price, '从店主扣')
    assert.equal(spent('m1'), price)
    const b = hold('m1')
    refuse(() => hold('m1'), new RegExp(`^今天的点数上限 ${(price * 2).toLocaleString('en-US')} 已用完$`))
    assert.equal(balance(), before - price * 2, '被拒的不扣')
    billing.settle(null, b.id, false, '失败')
    assert.equal(spent('m1'), price)
    billing.settle(null, hold('m1').id, true)
    refuse(() => hold('m1'), /已用完/)
    const item = billing.credits(app.repo.getUserById('boss')!, 1, 20).ledger.items[0]!
    assert.equal(item.memberId, 'm1')
    assert.equal(item.memberName, '小林')
    limit('m1', price * 3 - 1)
    refuse(() => hold('m1'), /只剩/)
    limit('m1', price * 3)
    assert.ok(hold('m1'), '正好用满可以')
    // 第二天重新算
    shift += DAY
    assert.equal(spent('m1'), 0)
    limit('m1', price)
    assert.ok(hold('m1'))
    shift -= DAY
    limit('m1', null)
    console.log('✓ 每日上限：正好用满能过、超一点不过、失败退回后可再用、第二天重新算')

    // ---- 花点数开关、别家店、停用、替别人结算
    refuse(() => hold('m3'), /需要店主开通「花点数」/)
    refuse(() => withTeamActor(access('x1', 'other'), () => billing.hold('boss', image)), /不属于/)
    db.prepare("UPDATE users SET status = 'disabled' WHERE id = 'm2'").run()
    refuse(() => hold('m2'), /已停用/)
    db.prepare("UPDATE users SET status = 'active' WHERE id = 'm2'").run()
    assert.throws(() => withTeamActor(access('m2'), () => billing.settle('boss', a.id, false, '骗退点')), (error: any) => error.status === 404)
    console.log('✓ 没有「花点数」、别家的成员、停用的成员都不能扣；不能替别人报失败')

    // ---- 不限量店主：不扣店主的点，成员上限照样算
    db.prepare("UPDATE users SET unlimited = 1 WHERE id = 'boss'").run()
    const free = balance()
    const used = spent('m2')
    limit('m2', used + price)
    const u = hold('m2')
    assert.equal(u.points, 0)
    assert.equal(balance(), free)
    assert.equal(spent('m2'), used + price)
    refuse(() => hold('m2'), /已用完/)
    limit('m2', null)
    db.prepare("UPDATE users SET unlimited = 0 WHERE id = 'boss'").run()
    console.log('✓ 店主不限量：不扣点，但成员每日上限照样按点数价算')

    // ---- AI 代理：店主引擎令牌认头，伪造的不认
    const session = service.issueEngineSession('boss')
    const call = (token: string, member?: string) =>
      fetch(`${base}/api/v1/ai-proxy/ai666/v1/images/generations`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(member ? { [TEAM_MEMBER_HEADER]: member } : {}) }, body: JSON.stringify({ model: 'gpt-image-1', prompt: 'x' }) })
    const engineToken = service.issueEngineProxyToken('boss', session)
    assert.equal((await call(engineToken, 'm1')).status, 200)
    assert.equal(lastHold().member_id, 'm1')
    assert.equal((await call(engineToken)).status, 200)
    assert.equal(lastHold().member_id, null)
    assert.equal((await call(engineToken, 'x1')).status, 200)
    assert.equal(lastHold().member_id, null, '别家的成员：算店主')
    const m2Token = service.issueEngineProxyToken('m2', service.issueEngineSession('m2'))
    assert.equal((await call(m2Token, 'm1')).status, 200)
    assert.equal(lastHold().member_id, 'm2', '成员自己的令牌带别人的头不算数')
    const n = upstreamHeaders.length
    assert.equal((await call(engineToken, 'm3')).status, 403, '没有花点数')
    assert.equal(upstreamHeaders.length, n, '被拒的没有发到平台')
    // 并发两次只过一次
    limit('m1', spent('m1') + price)
    assert.deepEqual((await Promise.all([call(engineToken, 'm1'), call(engineToken, 'm1')])).map((res) => res.status).sort(), [200, 403])
    limit('m1', null)
    assert.ok(upstreamHeaders.every((headers) => !(TEAM_MEMBER_HEADER in headers)), '成员 id 不发给 AI 平台')
    console.log('✓ AI 代理：店主令牌按头记到人，成员令牌和别家成员的头无效，并发两次只过一次')

    // ---- 电商数据
    const justone = createJustoneService({ db, repo: app.repo, billing, now: clock, fetchImpl: (async () => { await sleep(30); return new Response(JSON.stringify({ code: 0, data: { ok: 1 } })) }) as any })
    justone.saveSettings({ token: 't', pointsPerYuan: 10, dailyLimitYuan: 0 } as any, 'boss')
    const read = (member: string | null, keyword: string) => withTeamActor(member ? access(member) : null, () => justone.call('boss', { path: '/api/1688/search-item-list/v2', params: { keyword } } as any, 'web'))
    const s0 = spent('m1')
    const cost = (await read('m1', 'a')).cost.points
    assert.ok(cost > 0)
    assert.equal(spent('m1') - s0, cost)
    limit('m1', spent('m1') + cost)
    const results = await Promise.allSettled([read('m1', 'b'), read('m1', 'c')])
    assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected'])
    assert.equal((await read('m1', 'a')).cost.cached, true, '缓存不花点，用满也能看')
    await assert.rejects(read('m3', 'd'), /花点数/)
    await read(null, 'e')
    assert.equal(spent('m1'), s0 + cost * 2)
    limit('m1', null)
    console.log('✓ 电商数据：记到成员，和出图共用上限，并发两次只过一次')

    // ---- 换景：后台才扣点，按放进去的人算
    let fileSeq = 0
    const upload = async (color: string) => {
      fileSeq += 1
      const png = await sharp({ create: { width: 90, height: 120, channels: 3, background: color } }).png().toBuffer()
      return app.sync.uploadFile('boss', Buffer.concat([png, Buffer.from([fileSeq])]), 'image/png').fileId as string
    }
    const scene = app.sceneSwap.addScene('boss', { fileId: await upload('#aabbcc'), name: '档口' })
    const swap = async (member: string | null, color: string) => {
      const fileId = await upload(color)
      return withTeamActor(member ? access(member) : null, () => {
        const batch = app.sceneSwap.create('boss', { mode: 'keep', size: 'original', matchLight: false, images: [{ fileId, name: 'A1-1.jpg' }], sceneIds: [scene.id] } as any)
        app.sceneSwap.run('boss', batch.id)
        return batch.id
      })
    }
    holdMatte = true
    const batches = [await swap('m1', '#111111'), await swap('m2', '#222222'), await swap(null, '#333333')]
    holdMatte = false
    await app.sceneSwap.idle()
    const owners = batches.map((id) => (db.prepare('SELECT h.member_id FROM scene_swap_items i JOIN usage_holds h ON h.id = i.hold_id WHERE i.batch_id = ?').get(id) as any)?.member_id)
    assert.deepEqual(owners, ['m1', 'm2', null])
    assert.throws(() => withTeamActor(access('m3'), () => app.sceneSwap.run('boss', batches[0]!)), /花点数/)
    console.log('✓ 换景排队：每张图记到让它跑的人')

    // ---- 客户端 / 引擎用的小工具：排队不串人，重启后也对
    const queue = new PQueue({ concurrency: 1 })
    const sent: Array<[string, string | null]> = []
    const realFetch = globalThis.fetch
    globalThis.fetch = (async (input: any, init: any) => { sent.push([String(input), new Headers(init?.headers).get(TEAM_MEMBER_HEADER)]); return new Response('{}') }) as any
    tool.installTeamMemberHeader(() => 'https://cloud.test')
    const job = async () => { await sleep(5); await fetch('https://cloud.test/api/v1/ai-proxy/ai666/v1/images/generations', { method: 'POST' }) }
    await Promise.all([tool.withMember('m1', () => queue.add(job)), tool.withMember('m2', () => queue.add(job)), tool.withMember(null, () => queue.add(job)), queue.add(job)])
    assert.deepEqual(sent.splice(0).map(([, who]) => who), ['m1', 'm2', null, null])
    await tool.withMember('m1', async () => {
      await fetch('https://api.example.com/v1/images')
      await fetch('https://cloud.test.evil.com/api/v1/ai-proxy/x/y')
      await fetch('https://cloud.test/api/v1/sync/push')
    })
    assert.ok(sent.splice(0).every(([, who]) => who === null), '只有本云端的扣点接口带头')
    tool.withMember('m1', () => tool.rememberJobMember('t:1'))
    tool.withMember('m2', () => { tool.rememberJobMember('t:2'); assert.equal(tool.withJobMember('t:1', tool.currentMember), 'm1'); assert.equal(tool.withJobMember('t:none', tool.currentMember), null, '没记过算店主') })
    tool.rememberJobMember('t:1')
    assert.equal(tool.withJobMember('t:1', tool.currentMember), 'm1', '后台接着跑不改原来的人')
    tool.withMember(null, () => tool.rememberJobMember('t:2'))
    await sleep(20)
    assert.deepEqual(JSON.parse(readFileSync(join(root, 'desktop', 'db', 'job-members.json'), 'utf8')), { 't:1': 'm1' })
    assert.equal(tool.withRelayMember('contentHub', 'm1', tool.currentMember), null)
    assert.equal(tool.withRelayMember('livePhoto', 'm1', tool.currentMember), 'm1')
    globalThis.fetch = realFetch
    console.log('✓ 排队的活按放进去的人算；重启要用的记录存进文件；别的网站收不到成员 id')

    // ---- 真引擎：两个成员和店主同时分析（每次调用出图模型），各记各的
    const video = join(root, 'ref.mp4')
    assert.equal(spawnSync(getFfmpegExecutable(), ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=25', '-t', '3', '-pix_fmt', 'yuv420p', video]).status, 0)
    const fileId = app.sync.uploadFile('boss', readFileSync(video), 'video/mp4').fileId
    const engine = (member: string | null, method: string, args: any) => withTeamActor(member ? access(member) : null, () => app.cloneEngine.call('boss', 'clone', method, [args]).then((res: any) => res.result))
    const people = ['m1', 'm2', null]
    const projects: Array<{ id: string; path: string }> = []
    for (const who of people) {
      const made = await engine(who, 'createDraftProject', { locale: 'zh-CN', title: '记到人' })
      const id = made.project?.id ?? made.id
      const bound = await engine(who, 'bindProjectReferenceVideo', { cloneProjectId: id, videoPath: cloudFileRef(fileId, 'ref.mp4') })
      projects.push({ id, path: String((bound.project ?? bound).referenceVideoPath) })
    }
    const mark = (db.prepare('SELECT MAX(rowid) AS n FROM usage_holds').get() as any).n
    await Promise.allSettled(people.map((who, i) => engine(who, 'createBlueprint', { cloneProjectId: projects[i]!.id, videoPath: projects[i]!.path, locale: 'zh-CN' })))
    const rows = db.prepare('SELECT COALESCE(member_id, ?) AS who, COUNT(*) AS n FROM usage_holds WHERE rowid > ? GROUP BY who').all('店主', mark) as any[]
    const count = Object.fromEntries(rows.map((row) => [row.who, row.n]))
    console.log('  引擎里各自的扣点次数', count)
    assert.ok(count.m1 > 0)
    assert.deepEqual(count, { m1: count.m1, m2: count.m1, 店主: count.m1 }, '同样的活，各记各的次数一样')
    console.log('✓ 引擎里同时出图，各记各的')
    console.log('team points smoke test passed')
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
