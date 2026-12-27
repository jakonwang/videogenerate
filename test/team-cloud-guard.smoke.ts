/**
 * 子账号云端防护：复查时能钻的空子，一条一条照着做一遍，都要被拦住。
 * 每一步出错都接着跑，最后一起报。
 */
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { TEAM_PRESET_ROLES, type TeamShop } from '../src/shared/cloud/team'

const root = mkdtempSync(join(tmpdir(), 'vg-guard-'))
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'desktop')
const P1 = 'password-123'
const P2 = 'password-456'
const DAY = 24 * 3600_000
const HEX = (char: string) => char.repeat(64)
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
let clock = 0

async function main() {
  const { createCloudApp } = await import('../services/cloud/src/app')
  const { createCloudClient } = await import('../src/shared/cloud/client')
  const keyPath = join(root, 'ent.pem')
  writeFileSync(keyPath, generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString())
  const dataDir = join(root, 'cloud')
  const settings = { dataDir, dbPath: join(dataDir, 'cloud.sqlite'), entitlementPrivateKeyPath: keyPath, allowRegistration: true, mockPay: true }
  const app = createCloudApp(settings, { now: () => Date.now() + clock, genLogThumbnailer: null })
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`

  const failed: string[] = []
  const step = async (name: string, fn: () => Promise<void> | void) => {
    try {
      await fn()
      console.log(`  ✓ ${name}`)
    } catch (error) {
      failed.push(name)
      console.log(`  ✗ ${name}\n    ${String((error as Error).stack).slice(0, 600).replace(/\n/g, '\n    ')}`)
    } finally {
      clock = 0
    }
  }
  const session = () => {
    const state = { token: '' }
    return Object.assign(createCloudClient({ getBaseUrl: () => base, getToken: () => state.token }), { state })
  }
  type Client = ReturnType<typeof session>
  const raw = async (client: Client | null, method: string, path: string, body?: unknown, type = 'application/json') => {
    const res = await fetch(`${base}${path.startsWith('/api') ? path : `/api/v1${path}`}`, {
      method,
      headers: { ...(client ? { authorization: `Bearer ${client.state.token}` } : {}), 'content-type': type },
      body: body === undefined ? undefined : Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body),
    })
    const text = await res.text()
    let json: any = null
    try { json = JSON.parse(text) } catch { /* 文件 */ }
    return { status: res.status, json }
  }
  const newOwner = async (account: string) => {
    const client = session()
    client.state.token = (await client.register({ account, password: P1 })).sessionToken
    await client.mockPay((await client.createOrder({ planCode: (await client.listPlans()).plans[0]!.code, channel: 'mock' })).order.orderNo)
    const id = (await client.me()).user.id
    app.repo.updateUser(id, { teamSeats: 100 }, Date.now())
    return Object.assign(client, { id })
  }
  let count = 0
  const newMember = async (manager: Client, roleId: string, extra: { shops?: TeamShop[] | null; dailyPoints?: number | null } = {}) => {
    const name = `m${++count}`
    const account = `${name}@example.com`
    const { member } = await manager.team.addMember({ name, account, password: P1, roleId, shops: extra.shops ?? null, dailyPoints: extra.dailyPoints ?? null })
    const client = session()
    client.state.token = (await client.login({ account, password: P1, client: 'web' })).sessionToken
    await client.changePassword(P1, P2)
    return Object.assign(client, { id: member.id, account, name })
  }
  const push = (client: Client, collection: string, id: string, data: unknown, updatedAt = Date.now(), deleted = false) => raw(client, 'POST', '/sync/push', { changes: [{ collection, id, updatedAt, deleted, data }] })
  const stored = async (client: Client, collection: string, id: string) => (await client.sync.pull(0, [collection])).changes.find((item) => item.id === id) as any

  const S1 = { key: 's1', name: '一店' }
  const S2 = { key: 's2', name: '二店' }
  const boss = await newOwner('boss@example.com')
  const editor = await newMember(boss, 'editor')

  /* ---------------------------------------------------------------- 1 同步时间 */
  await step('1 同步时间：过大的数拒绝，超前太多压到现在，库里已有的坏值也能读能改', async () => {
    for (const at of [2 ** 60, 1e300, Number.MAX_SAFE_INTEGER + 1]) assert.equal((await push(editor, 'assets', 'bomb', { x: 1 }, at)).status, 400)
    const far = (await push(editor, 'assets', 'far', { x: 1 }, 9e15)).json
    assert.ok(Math.abs(far.applied[0].updatedAt - Date.now()) < 60_000)
    assert.equal((await push(boss, 'assets', 'far', { x: 2 }, Date.now() + 1000)).json.applied.length, 1, '店主还能改回来')
    // 几台电脑时钟差几个小时：照旧按各自的时间比
    const ahead = Date.now() + 5 * 3600_000
    assert.equal((await push(boss, 'assets', 'skew', { x: 1 }, ahead)).json.applied[0].updatedAt, ahead)
    assert.equal((await push(boss, 'assets', 'skew', { x: 2 })).json.conflicts.length, 1)
    // 以前就写坏的
    app.db.exec("UPDATE sync_records SET updated_at = 1152921504606846976 WHERE id = 'far'")
    assert.equal((await raw(boss, 'GET', '/sync/changes')).status, 200)
    assert.equal((await push(boss, 'assets', 'far', null, Date.now() + 2000, true)).json.applied.length, 1)
  })

  /* ---------------------------------------------------------------- 2 变相删除 */
  await step('2 把素材写空、去掉文件、移进回收站，都要「导出和删除」', async () => {
    const asset = { name: '原片', kind: 'video', fileId: HEX('a'), createdAt: 1 }
    const work = { kind: 'video', status: 'succeeded', review: 'pending', sourceFileId: HEX('b'), outputFileId: HEX('c'), createdAt: 1 }
    await push(boss, 'assets', 'a1', asset)
    await push(boss, 'generations', 'g0', work)
    await push(boss, 'clone-projects', 'c1', { name: 'x', referenceVideoFileId: HEX('d'), finalFileId: HEX('e') })
    const cases: Array<[string, string, unknown]> = [
      ['assets', 'a1', null], ['assets', 'a1', {}], ['assets', 'a1', []], ['assets', 'a1', 'x'], ['assets', 'a1', { ...asset, fileId: '' }], ['assets', 'a1', { ...asset, fileId: HEX('9') }],
      ['assets', 'a1', { ...asset, trashedAt: 5 }], ['asset-folders', 'new', { path: 'x', trashedAt: 5 }], ['generations', 'g0', { ...work, outputFileId: undefined }], ['clone-projects', 'c1', { name: 'x' }],
    ]
    for (const [collection, id, data] of cases) {
      const res = await push(editor, collection, id, data, Date.now() + 10)
      assert.equal(res.status, 403, `${collection} ${JSON.stringify(data)}`)
      assert.match(res.json.error, /导出和删除/)
    }
    assert.equal((await push(editor, 'assets', 'a1', { ...asset, name: '改名' }, Date.now() + 10)).status, 200, '改名照常')
    assert.equal((await push(editor, 'clone-projects', 'c1', { name: 'x', referenceVideoFileId: HEX('d') }, Date.now() + 10)).status, 200, '重做成片会先清掉旧的')
    assert.equal((await push(boss, 'assets', 'a1', { ...asset, trashedAt: 5 }, Date.now() + 20)).status, 200, '店主不受影响')
    assert.equal((await push(editor, 'assets', 'a1', { ...asset, name: '再改', trashedAt: 5 }, Date.now() + 30)).status, 200, '本来就在回收站的')
    const deputy = await newMember(boss, 'deputy')
    assert.equal((await push(deputy, 'assets', 'a1', { ...asset, fileId: '' }, Date.now() + 40)).status, 200)
    assert.ok((await boss.team.logs({ memberId: deputy.id })).items.some((item) => item.action === '删除素材或成片'))
  })

  /* ---------------------------------------------------------------- 3 密码 */
  await step('3 改密码、登录的同时被重设或停用：旧的都不算数', async () => {
    for (const delay of [0, 40, 90]) {
      const m = await newMember(boss, 'editor')
      const change = raw(m, 'POST', '/me/password', { oldPassword: P2, newPassword: 'attacker-pass' })
      await sleep(delay)
      await boss.team.patchMember(m.id, { password: 'owner-reset-9' })
      await change
      assert.equal((await raw(m, 'GET', '/me')).status, 401, `旧会话 ${delay}`)
      const login = (password: string) => raw(null, 'POST', '/auth/login', { account: m.account, password, client: 'web' })
      assert.deepEqual([(await login('attacker-pass')).status, (await login('owner-reset-9')).status], [401, 200])

      const d = await newMember(boss, 'editor')
      const second = raw(d, 'POST', '/me/password', { oldPassword: P2, newPassword: 'attacker-pass' })
      await sleep(delay)
      await boss.team.patchMember(d.id, { status: 'disabled' })
      await second
      await boss.team.patchMember(d.id, { status: 'active' })
      assert.equal((await raw(d, 'GET', '/me')).status, 401, `停用过的会话 ${delay}`)

      const l = await newMember(boss, 'editor')
      const going = raw(null, 'POST', '/auth/login', { account: l.account, password: P2, client: 'web' })
      await sleep(delay / 3)
      await boss.team.patchMember(l.id, { status: 'disabled' })
      const got = await going
      await boss.team.patchMember(l.id, { status: 'active' })
      if (got.json?.sessionToken) {
        const late = session()
        late.state.token = got.json.sessionToken
        assert.equal((await raw(late, 'GET', '/me')).status, 401, `登录中停用 ${delay}`)
      }
    }
    const one = await newMember(boss, 'editor')
    const other = session()
    other.state.token = (await other.login({ account: one.account, password: P2, client: 'web' })).sessionToken
    await one.changePassword(P2, 'password-789')
    assert.deepEqual([(await raw(one, 'GET', '/me')).status, (await raw(other, 'GET', '/me')).status], [200, 401], '正常改密码：自己留着，别处下线')
  })

  /* ---------------------------------------------------------------- 4 审核结果 */
  await step('4 成片审核结果：没有「批准」的改不了，其他内容照常存', async () => {
    const work = { kind: 'video', status: 'succeeded', review: 'pending', sourceFileId: HEX('b'), outputFileId: HEX('c'), label: '旧', createdAt: 1 }
    await push(boss, 'generations', 'g1', work)
    const res = await push(editor, 'generations', 'g1', { ...work, label: '新', review: 'approved', decision: 'redo', decidedAt: 9 }, Date.now() + 10)
    assert.equal(res.status, 200)
    const now = (await stored(boss, 'generations', 'g1')).data
    assert.deepEqual([now.label, now.review, now.decision, now.decidedAt], ['新', 'pending', undefined, undefined])
    assert.equal(res.json.conflicts[0]?.data.review, 'pending', '让他那边也改回来')
    await push(editor, 'generations', 'g2', { ...work, review: 'approved' })
    assert.equal((await stored(boss, 'generations', 'g2')).data.review, 'pending', '新记录也不能自己批')
    const approver = await newMember(boss, 'deputy')
    await push(approver, 'generations', 'g1', { ...work, review: 'approved', decidedAt: 9 }, Date.now() + 20)
    assert.equal((await stored(boss, 'generations', 'g1')).data.review, 'approved')
    assert.ok((await boss.team.logs({ memberId: approver.id })).items.some((item) => /审核/.test(item.action)))
  })

  /* ---------------------------------------------------------------- 电脑 */
  const files: Record<string, string> = { t1: 'A', t2: 'B' }
  const tasks: any[] = [
    { id: 't1', state: 'ready', videoTitle: '新款', connectionName: '一店账号', connectionUid: 'u1', shops: [S1] },
    { id: 't2', state: 'ready', videoTitle: '第二条', connectionName: '二店账号', connectionUid: 'u2', shops: [S2] },
  ]
  let stamps = true
  let onSubmit: (() => void) | null = null
  const stampOf = (task: any) => `${task.videoTitle}|${task.connectionUid}|${files[task.id]}`
  const submits: any[] = []
  const answer = (call: any) => {
    // 成员来读时，电脑不一定告诉他是哪家店
    if (call.method === 'listTasks') return tasks.map(({ shops, ...task }) => ({ ...task, ...(stamps ? { contentStamp: stampOf(task), contentShops: call.actor ? [] : shops } : {}) }))
    if (call.method === 'submit') {
      onSubmit?.()
      if (call.expect) for (const id of call.args[0]) if (call.expect.stamps[id] !== stampOf(tasks.find((task) => task.id === id))) throw new Error('内容已改，请重新提交')
      submits.push(call)
      return call.args[0].map((id: string) => ({ id, state: 'published' }))
    }
    return { ok: 1 }
  }
  const poll = (owner: Client, team = true) => raw(owner, 'GET', `/relay/next?wait=1000${team ? '&team=1' : ''}`)
  const desktop = async (owner: Client, team = true) => {
    let stop = false
    const done = (async () => {
      while (!stop) {
        for (const call of (await poll(owner, team)).json?.calls ?? []) {
          let reply: any
          try { reply = { ok: true, result: answer(call) } } catch (error) { reply = { ok: false, error: (error as Error).message } }
          await owner.relay.result({ id: call.id, ...reply })
        }
      }
    })()
    while (!(await owner.relay.status()).online) await sleep(20)
    return async () => { stop = true; await done }
  }

  /* ---------------------------------------------------------------- 5 代办 */
  await step('5 代办排着队时被停用或降权：电脑拿不到，结果也不给他；花点数的只给新版电脑', async () => {
    const owner = await newOwner('relay@example.com')
    const change = { ns: 'storeEdits', method: 'changeSkus', args: [{ shopKey: 's1', items: [{ productId: 'p', price: 1 }] }] }
    const waitCalls = async () => (await poll(owner)).json.calls as any[]
    const finish = async (calls: any[]) => { for (const call of calls) await owner.relay.result({ id: call.id, ok: true, result: { secret: 'after' } }) }
    const op = await newMember(owner, 'operator')
    await poll(owner)
    const queued = raw(op, 'POST', '/relay/call', change)
    await sleep(100)
    await owner.team.patchMember(op.id, { status: 'disabled' })
    const got = await waitCalls()
    await finish(got)
    assert.deepEqual([got.length, (await queued).status], [0, 403])

    const op2 = await newMember(owner, 'operator')
    await poll(owner)
    const lowered = raw(op2, 'POST', '/relay/call', change)
    await sleep(100)
    // 不经过成员接口的改动也要在取走时查出来
    app.db.prepare("UPDATE team_members SET role_id = 'editor' WHERE user_id = ?").run(op2.id)
    const got2 = await waitCalls()
    await finish(got2)
    const blocked = await lowered
    assert.deepEqual([got2.length, blocked.status], [0, 403])
    assert.match(blocked.json.error, /权限已变/)

    const op3 = await newMember(owner, 'operator')
    await poll(owner)
    const running = raw(op3, 'POST', '/relay/call', change)
    await sleep(100)
    const taken = await waitCalls()
    assert.equal(taken.length, 1)
    app.repo.updateUser(op3.id, { status: 'disabled' }, Date.now())
    await finish(taken)
    const late = await running
    assert.ok(late.status !== 200 && !JSON.stringify(late.json).includes('after'))

    const old = await newOwner('oldpc@example.com')
    const ed = await newMember(old, 'editor', { dailyPoints: 0 })
    const stop = await desktop(old, false)
    try {
      for (const [ns, method] of [['museCreative', 'createJobs'], ['mixStudio', 'enqueue']]) {
        const res = await raw(ed, 'POST', '/relay/call', { ns, method, args: [{}] })
        assert.deepEqual([res.status, res.json.details?.reason], [409, 'desktop_outdated'], `${ns}.${method}`)
      }
      assert.equal((await raw(old, 'POST', '/relay/call', { ns: 'museCreative', method: 'createJobs', args: [{}] })).status, 200, '店主用旧版电脑照常')
    } finally {
      await stop()
    }
  })

  /* ---------------------------------------------------------------- 6 同步下单 */
  await step('6 同步下单：有每天上限的成员不能写（花费只能算店主）', async () => {
    const limited = await newMember(boss, 'editor', { dailyPoints: 100 })
    for (const collection of ['creative-requests', 'mix-orders', 'mix-pool-imports']) {
      const res = await push(limited, collection, 'j1', { state: 'pending' })
      assert.equal(res.status, 403, collection)
      assert.match(res.json.error, /每天点数上限/)
      assert.equal((await push(editor, collection, `j-${collection}`, { state: 'pending' })).status, 200, `${collection} 不限的照常`)
    }
  })

  /* ---------------------------------------------------------------- 7 副管理员 */
  await step('7a 只看一家店的副管理员：看不到别店的名字和说不清店铺的记录', async () => {
    const owner = await newOwner('deputy@example.com')
    const deputy = await newMember(owner, 'deputy', { shops: [S1] })
    await newMember(owner, 'operator', { shops: [S2] })
    const both = await newMember(owner, 'operator', { shops: [S1, S2] })
    const all = await newMember(owner, 'operator')
    const overview = await deputy.team.overview()
    assert.ok(!JSON.stringify(overview).includes('二店'))
    assert.deepEqual(overview.members.find((item) => item.id === both.id)!.shops!.map((shop) => shop.name), ['一店', '其他店铺'])
    assert.ok(JSON.stringify(await owner.team.overview()).includes('二店'), '店主照常')
    const stop = await desktop(owner)
    try {
      const call = (shop: object) => raw(all, 'POST', '/relay/call', { ns: 'storeEdits', method: 'changeSkus', args: [{ ...shop, items: [{ title: '秘密' }] }] })
      await call({})
      await call({ shopKey: 's2', shopName: '一店' })
      await call({ shopName: '一店' })
      await call({ shopKey: 's1' })
      const seen = (await deputy.team.logs({})).items
      assert.deepEqual(seen.filter((item) => item.memberId === all.id).map((item) => item.shop), ['一店'])
      assert.equal((await owner.team.logs({ memberId: all.id })).total, 4)
    } finally {
      await stop()
    }
  })
  await step('7b 副管理员所建成员的上限加起来，不能超过他自己的', async () => {
    const owner = await newOwner('budget@example.com')
    const deputy = await newMember(owner, 'deputy', { shops: [S1], dailyPoints: 100 })
    const mine = await newMember(owner, 'editor', { shops: [S1], dailyPoints: 10 })
    const add = (points: number | null) => newMember(deputy, 'editor', { shops: [S1], dailyPoints: points })
    const first = await add(60)
    await assert.rejects(add(50), /加起来/)
    await add(40)
    await assert.rejects(deputy.team.patchMember(first.id, { dailyPoints: 70 }), /加起来/)
    await deputy.team.patchMember(first.id, { dailyPoints: 10 })
    await deputy.team.patchMember(first.id, { name: '改名' })
    await deputy.team.patchMember(first.id, { status: 'disabled' })
    await add(60)
    await assert.rejects(deputy.team.patchMember(first.id, { status: 'active' }), /加起来/)
    await assert.rejects(deputy.team.patchMember(mine.id, { dailyPoints: 100 }), /店主/, '不是他建的，不能替他调高')
    await deputy.team.patchMember(mine.id, { dailyPoints: 5 })
    await owner.team.patchMember(deputy.id, { dailyPoints: null })
    await add(500)
  })

  /* ---------------------------------------------------------------- 8 补记 */
  await step('8 操作记录补记：只收新版电脑端的，只收有权限的，3 天内，有频率上限', async () => {
    const m = await newMember(boss, 'operator', { shops: [S1] })
    const row = (extra: object = {}) => ({ channel: 'plugin:tiktokPublisher:removeTask', result: 'ok', at: Date.now(), ...extra })
    assert.equal((await raw(m, 'POST', '/team/logs', { entries: [row()] })).status, 403, '网页不收')
    const pc = session()
    pc.state.token = (await pc.login({ account: m.account, password: P2, client: 'desktop', machineId: 'pc-log', teamGuard: 1 })).sessionToken
    assert.equal((await raw(pc, 'POST', '/team/logs', { entries: [row()] })).status, 403, '没激活的电脑不收')
    await pc.activateDevice({ machineId: 'pc-log', deviceName: 'x', platform: 'win32', appVersion: '1', teamGuard: 1 })
    await raw(pc, 'POST', '/team/logs', { entries: [
      row({ shop: '任意店名' }), row({ shop: 's1' }), row({ shop: 's2' }), row({ at: Date.now() - 4 * DAY }),
      row({ channel: 'plugin:tiktokPublisher:saveCredential' }), row({ channel: 'storeEdits:remove', at: Date.now() - 5 * DAY }),
    ] })
    const items = (await boss.team.logs({ memberId: m.id })).items
    assert.deepEqual(items.map((item) => item.shop).sort(), ['', '', '一店'])
    assert.ok(items.every((item) => item.action === '删除发布任务' && item.details.some((detail) => detail.value === '电脑补记')))
    let status = 200
    for (let i = 0; i < 25 && status === 200; i += 1) status = (await raw(pc, 'POST', '/team/logs', { entries: Array.from({ length: 100 }, () => row()) })).status
    assert.equal(status, 429)
  })

  /* ---------------------------------------------------------------- 9 审批 */
  await step('9 审批：编号去重、形状不对拒绝、指纹交给电脑比、写上真实店铺、重启不重发', async () => {
    const owner = await newOwner('approve@example.com')
    const ed = await newMember(owner, 'editor')
    const dep1 = await newMember(owner, 'deputy', { shops: [S1] })
    const stop = await desktop(owner)
    try {
      const send = (args: unknown[], who: Client = ed) => who.team.submitRequest({ ns: 'tiktokPublisher', method: 'submit', args })
      for (const bad of [[['t1', ['t1']]], [[{ id: 't1' }]], ['t1'], [['t1'], 1], [[]], [[1]], [['']]]) await assert.rejects(send(bad), /选/, JSON.stringify(bad))
      const twice = (await send([['t1', 't1']])).request
      assert.equal(twice.shop, '一店')
      assert.equal((await dep1.team.requests()).requests.length, 1, '是自己店的就能看到')
      assert.equal((await dep1.team.decideRequest(twice.id, true)).request.status, 'approved')
      assert.deepEqual(submits.map((call) => [call.args, call.expect, Boolean(call.actor)]), [[[['t1']], { stamps: { t1: '新款|u1|A' } }, false]])

      const foreign = (await send([['t2']])).request
      assert.equal(foreign.shop, '二店')
      assert.equal((await dep1.team.requests()).requests.some((item) => item.id === foreign.id), false)
      const limited = await newMember(owner, 'editor', { shops: [S1] })
      assert.equal((await send([['t2']], limited)).request.shop, '', '只看一店的人不知道别店名字')
      files.t2 = '换了文件'
      await assert.rejects(owner.team.decideRequest(foreign.id, true), /重新提交/, '文件换了也算内容变了')
      // 核对以后、执行之前改
      submits.length = 0
      const race = (await send([['t2']])).request
      onSubmit = () => { tasks[1].videoTitle = '偷换'; onSubmit = null }
      const result = (await owner.team.decideRequest(race.id, true)).request
      assert.deepEqual([result.status, submits.length], ['failed', 0])
      assert.match(result.reason, /内容已改/)
      // 店主自己发布不带指纹，网页也不能自己塞
      await raw(owner, 'POST', '/relay/call', { ns: 'tiktokPublisher', method: 'submit', args: [['t1']], expect: { stamps: {} } })
      assert.equal('expect' in submits[0], false)
      const waiting = (await send([['t1']])).request
      stamps = false
      await assert.rejects(send([['t2']]), /更新/)
      await assert.rejects(owner.team.decideRequest(waiting.id, true), /更新/)
      assert.ok((await owner.team.requests('waiting')).requests.some((item) => item.id === waiting.id), '电脑更新后还能批')
      stamps = true
      // 批准后服务器断了：重启标成失败，不自动重发
      app.db.prepare("UPDATE team_requests SET status = 'approved', decided_at = 1 WHERE id = ?").run(waiting.id)
      submits.length = 0
      const again = createCloudApp(settings, { genLogThumbnailer: null })
      const stuck = (await owner.team.requests()).requests.find((item) => item.id === waiting.id)!
      assert.deepEqual([stuck.status, submits.length], ['failed', 0])
      assert.match(stuck.reason, /重新提交/)
      assert.equal((await owner.team.requests()).requests.find((item) => item.id === twice.id)!.status, 'approved', '办完的不动')
      again.db.close()
    } finally {
      stamps = true
      await stop()
    }
  })

  /* ---------------------------------------------------------------- 10 文件 */
  await step('10 文件：表格要「导出和删除」；成员的链接 1 小时，停用马上失效；店主不变', async () => {
    const care = await newMember(boss, 'creatorCare')
    const deputy = await newMember(boss, 'deputy')
    const put = async (type: string, text: string) => (await raw(boss, 'PUT', '/files', Buffer.from(text), type)).json.fileId as string
    const sheet = await put('text/csv', '成本,5')
    const image = await put('image/png', 'png')
    assert.deepEqual([(await raw(care, 'GET', `/files/${sheet}`)).status, (await raw(care, 'GET', `/files/${image}`)).status, (await raw(deputy, 'GET', `/files/${sheet}`)).status], [403, 200, 200])
    const links = async (client: Client) => (await raw(client, 'POST', '/sync/file-links', { fileIds: [sheet, image] })).json
    const mine = await links(care)
    assert.deepEqual(Object.keys(mine.links), [image])
    const url = mine.links[image] as string
    assert.equal((await raw(null, 'GET', url)).status, 200)
    assert.equal((await raw(null, 'GET', url.replace(/&m=[^&]+/, ''))).status, 403, '去掉成员编号签名就不对')
    clock = 61 * 60_000
    assert.equal((await raw(null, 'GET', url)).status, 403)
    clock = 0
    await boss.team.patchMember(care.id, { status: 'disabled' })
    assert.equal((await raw(null, 'GET', url)).status, 403)
    const own = await links(boss)
    assert.equal(Object.keys(own.links).length, 2)
    assert.ok(!own.links[image].includes('&m='))
    clock = 11 * 3600_000
    assert.equal((await raw(null, 'GET', own.links[image])).status, 200)
  })

  /* ---------------------------------------------------------------- 11 手机 */
  await step('11 自称手机也拿不到平台设置和代理令牌；手机登记照常', async () => {
    app.repo.upsertConfig({ key: 'software.managedSettings', value: { enabled: true }, scope: 'private', description: '', updatedBy: null, now: Date.now() })
    const phone = { machineId: 'phone', deviceName: 'x', platform: 'android', appVersion: '1' }
    await editor.activateDevice(phone)
    assert.equal((await raw(editor, 'GET', '/client/managed-settings?machineId=phone')).status, 403)
    await boss.activateDevice(phone)
    assert.ok((await raw(boss, 'GET', '/client/managed-settings?machineId=phone')).json.proxyToken, '店主照常')
  })

  /* ---------------------------------------------------------------- 投放摘要 */
  await step('投放摘要：没有利润和改广告权限的，看不到按保本线算的目标回报；其余照给', async () => {
    const { buildGmvDigest } = await import('../src/main/modules/cloud-sync/gmvBridge')
    const rec = (id: string, extra: object) => ({ id, campaignId: 'c1', kind: 'scale_up' as const, actionType: 'roi', status: 'pending', risk: 'low' as const, currentBudget: '100', proposedBudget: '130', currentRoasBid: '2.5', proposedRoasBid: '4.7', reason: '', projectedGmvDelta: '12', confidence: 0.8, createdAt: 1, ...extra })
    const digest = await buildGmvDigest({
      getDashboard: async () => ({
        connection: { name: '广告号', state: 'connected' },
        campaigns: [{ id: 'c1', name: '低成本利润款', campaignType: 'PRODUCT' as const, operationStatus: 'ENABLE', budget: '100', roasBid: '2.5' }],
        dailyMetrics: [{ campaignId: 'c1', statDate: '2026-12-26', cost: '80', grossRevenue: '320', orders: '12' }],
        recommendations: [
          rec('r1', { reason: '近 7 天花费稳定。保本线 2.63，毛利偏低；目标 ROI 要到 4.7。建议今天处理' }),
          rec('r2', { reason: 'Spend is stable. ROI is below break-even and the target ROI is too low; raise the target ROI.' }),
          rec('r3', { actionType: 'budget', proposedRoasBid: '2.5', reason: 'The budget is almost used up and ROI is on target; raise the budget.' }),
          rec('r4', { reason: '建议调到 4.70 试试；花费正常' }),
        ],
      }),
      approveRecommendation: async () => ({}),
      rejectRecommendation: async () => ({}),
    })
    const full = JSON.parse(JSON.stringify(digest))
    // 以后摘要里多了成本利润的数，也不能漏
    const saved = { ...full, breakEvenRoi: '2.63', campaigns: full.campaigns.map((item: object) => ({ ...item, estimatedProfit: 5, contributionMarginRate: '0.38', recommendedRoasBid: '4.7' })) }
    const owner = await newOwner('digest@example.com')
    await push(owner, 'gmv-digest', 'current', saved)
    const base = TEAM_PRESET_ROLES.find((role) => role.id === 'deputy')!
    const read = async (switches: string[], shops: TeamShop[] | null = null) => {
      const { role } = await owner.team.addRole({ name: `投放${++count}`, features: base.features, switches: switches as any })
      return (await stored(await newMember(owner, role.id, { shops }), 'gmv-digest', 'current'))?.data
    }
    const poor = await read([])
    assert.ok(!/4\.7|2\.63|0\.38|estimatedProfit|保本|break-even/.test(JSON.stringify(poor)), JSON.stringify(poor))
    assert.deepEqual(poor.pending.map((item: any) => [item.id, item.currentRoasBid, item.proposedRoasBid, item.proposedBudget, item.projectedGmvDelta]), [['r1', '2.5', '', '130', '12'], ['r2', '2.5', '', '130', '12'], ['r3', '2.5', '2.5', '130', '12'], ['r4', '2.5', '', '130', '12']])
    assert.deepEqual(poor.pending.map((item: any) => item.reason), ['近 7 天花费稳定。建议今天处理', 'Spend is stable.', full.pending[2].reason, '花费正常'])
    assert.deepEqual([poor.totals, poor.campaigns, poor.range, poor.accountName, poor.pendingCount], [full.totals, full.campaigns, full.range, '广告号', 4])
    const ads = await read(['editAds'])
    assert.deepEqual(ads.pending.map((item: any) => item.proposedRoasBid), ['4.7', '4.7', '2.5', '4.7'], '能改广告的要批准，留着')
    assert.ok(!/2\.63|0\.38|estimatedProfit|保本|break-even/.test(JSON.stringify(ads)))
    assert.deepEqual(await read(['seeProfit']), saved)
    assert.equal(await read(['seeProfit', 'editAds'], [S1]), undefined, '限定店铺的不给看')
    assert.deepEqual((await stored(owner, 'gmv-digest', 'current')).data, saved, '店主照旧')
  })

  await app.close()
  if (failed.length) throw new Error(`${failed.length} 步没过：\n${failed.join('\n')}`)
  console.log('team cloud guard smoke: ok')
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error)
  process.exit(1)
})
