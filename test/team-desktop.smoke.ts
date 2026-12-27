/**
 * 成员在电脑端：身份判断、通道检查、自动任务停和恢复、操作记录补传、同步。
 * 用真的 cloudLicense.ts（Electron 换成假的）和真起的云端服务。
 */
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import Module from 'node:module'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TeamAccess } from '../src/shared/cloud/team'

const root = mkdtempSync(join(tmpdir(), 'vg-team-desktop-'))
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')
process.env.VIDEOGENERATE_USER_DATA_DIR = join(root, 'user')
const userData = join(root, 'electron')
mkdirSync(userData, { recursive: true })

/* ---------------------------------------------------------------- 假的 Electron */
let handlers = new Map<string, (event: unknown, ...args: any[]) => any>()
const electron = {
  app: { getPath: () => userData, getAppPath: () => process.cwd(), isPackaged: false, getVersion: () => '9.9.9', on() {}, whenReady: async () => undefined },
  ipcMain: { handle: (channel: string, run: any) => void handlers.set(channel, run), on() {} },
  BrowserWindow: { getAllWindows: () => [] },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(`enc:${value}`),
    decryptString: (value: Buffer) => { const text = value.toString(); if (!text.startsWith('enc:')) throw new Error('bad'); return text.slice(4) },
  },
}
const load = (Module as any)._load
;(Module as any)._load = function (id: string, ...rest: unknown[]) { return id === 'electron' ? electron : load.call(this, id, ...rest) }

const PASSWORD = 'password-123'
const NEXT = 'password-456'
const HOUR = 3_600_000
const access = (over: Partial<TeamAccess> = {}): TeamAccess => ({
  ownerId: 'boss', memberId: 'm1', name: '小林', roleId: 'r', roleName: '运营', shops: null,
  features: { research: 'edit', create: 'edit', publish: 'edit', products: 'edit', ads: 'edit', creators: 'edit', business: 'edit' } as TeamAccess['features'],
  switches: [], ...over,
} as TeamAccess)
/** 一步不过也接着跑后面的，最后一起报 */
const failed: string[] = []
const step = async (name: string, run: () => unknown) => {
  try { await run(); console.log(`  ✓ ${name}`) } catch (error) { failed.push(name); console.error(`  ✗ ${name}\n`, error) }
}

async function main() {
  const { resolveIdentity, confirmTeam, MEMBER_OFFLINE_MS } = await import('../src/main/lib/teamIdentity')
  const { runMemberIpc, memberEvent } = await import('../src/main/lib/teamIpc')
  const { createTeamLog } = await import('../src/main/lib/teamLog')
  const now = Date.now()
  const user = { id: 'u1', role: 'user' as const }
  const team = (over = {}) => ({ access: access(), dataUserId: 'boss', confirmedAt: now, since: now, offlineMs: 0, ...over })
  const who = (over: object) => resolveIdentity({ session: null, trusted: true, token: null, lock: null, now, ...over } as never)
  const kind = (over: object) => { const id = who(over); return id.kind === 'blocked' ? id.reason : id.kind }

  await step('没确认身份不当店主；旧版本店主升级后离线照常用', () => {
    const token = { sub: 'u1' } as never
    assert.equal(kind({}), 'none')
    assert.equal(kind({ session: { user, lastSeenAt: now }, token }), 'owner', '旧版本存的、有签名令牌')
    assert.equal(kind({ session: { user, lastSeenAt: now, tokenMissing: true } }), 'owner', '旧版本存的、没买过会员')
    assert.equal(kind({ session: { user, lastSeenAt: now, tokenMissing: true }, trusted: false }), 'identity_unconfirmed')
    assert.equal(kind({ session: { user, lastSeenAt: now } }), 'identity_unconfirmed', '有令牌但对不上')
    assert.equal(kind({ session: { user, lastSeenAt: now }, token: { sub: 'u1', own: 'boss' } as never }), 'identity_unconfirmed', '令牌写着是成员')
    assert.equal(kind({ session: { user, lastSeenAt: now }, token, trusted: false }), 'identity_unconfirmed', '明文文件')
    assert.equal(kind({ session: { user, lastSeenAt: now, format: 2 }, token }), 'identity_unconfirmed', '新格式把 team 删了')
    assert.equal(kind({ session: { user, lastSeenAt: now, format: 2, team: team({ access: null }) } }), 'owner')
    const lock = { userId: 'u1', dataUserId: 'boss', since: now }
    assert.equal(kind({ lock }), 'signed_out', '成员退出后不变回店主')
    assert.equal(kind({ lock, session: { user, lastSeenAt: now }, token }), 'identity_unconfirmed')
    const kept = confirmTeam({ userId: 'u1', team: undefined, before: team(), lock, now })
    assert.ok(kept.access, '回话里没有 team，成员不能因此变成店主')
  })

  await step('成员断网 2 小时、调系统时间', () => {
    const at = (over: object, time = now, last = now) => who({ session: { user, format: 2, team: team(over), lastSeenAt: last }, now: time }) as any
    assert.equal(at({}, now + MEMBER_OFFLINE_MS - 1000).kind, 'member')
    assert.equal(at({}, now + MEMBER_OFFLINE_MS + 1000).reason, 'offline_too_long')
    assert.equal(at({}, now - HOUR).reason, 'offline_too_long', '时间往回调')
    assert.equal(at({ offlineMs: MEMBER_OFFLINE_MS + 1 }).reason, 'offline_too_long', '开着的时间照样累计')
  })

  await step('推给窗口的消息按店铺和功能过滤', () => {
    const limited = access({ shops: [{ key: 's1', name: 'A' }] as never })
    assert.equal(memberEvent(null, 'contentHub:changed', [{}]), null)
    assert.ok(memberEvent(null, 'cloud:statusChanged', [{}]))
    assert.equal(memberEvent(access(), 'nothing:registered', [{}]), null)
    assert.equal(memberEvent(limited, 'plugin:tiktokCreatorHub:inboxChanged', [{ shopId: 's2' }]), null)
    assert.deepEqual(memberEvent(limited, 'plugin:tiktokCreatorHub:outreachChanged', [{ shopIds: ['s1', 's2'], taskIds: ['x'] }]), [{ shopIds: ['s1'], taskIds: [] }])
  })

  await step('不限店、能看利润、能改广告的成员保存投放规则：自动执行字段不变', async () => {
    const editor = access({ switches: ['editAds', 'seeProfit'] as never })
    const saved = { campaignId: 'c1', automationEnabled: false, statusPermission: 'off', minRoi: '2' } as Record<string, unknown>
    const auto = ['automationEnabled', 'promotionAutoExecutionEnabled', 'budgetPermission', 'roiPermission', 'statusPermission', 'creativePermission', 'sessionPermission', 'shadowMode', 'pilotEnabled', 'pauseOnZeroOrders']
    const got: Array<Record<string, unknown>> = []
    const save = (input: object) => runMemberIpc({
      access: editor, channel: 'plugin:tiktokGmvMax:savePolicy', args: [input], log: () => undefined,
      scope: () => import('../src/main/modules/cloud-sync/teamScope'),
      run: ([next]) => { got.push(next as never); return Object.assign(saved, next) },
    })
    await save({ campaignId: 'c1', minRoi: '3', automationEnabledX: true })
    assert.equal(got.length, 1)
    assert.deepEqual(got[0], { campaignId: 'c1', minRoi: '3' }, '只剩允许的字段：说明确实走了 runScoped')
    // 规则表放开前会被拒绝，放开后会去掉字段：两种都不能传到保存那里
    await save({ campaignId: 'c1', minRoi: '4', ...Object.fromEntries(auto.map((key) => [key, true])) }).catch(() => undefined)
    for (const input of got) for (const key of auto) assert.ok(!(key in input), key)
    assert.equal(saved.automationEnabled, false)
    assert.equal(saved.statusPermission, 'off')
  })

  await step('操作记录：断网留在本机，恢复后补传，不记到别人头上', async () => {
    const sent: unknown[] = []
    let online = false
    const file = join(root, 'log.json')
    const make = () => createTeamLog({ file: () => file, delayMs: 60_000, retryable: () => true, sender: (id) => (id === 'm1' ? async (rows) => { if (!online) throw new Error('offline'); sent.push(...rows) } : null) })
    const log = make()
    await log.add('m1', { channel: 'a', result: 'ok', at: 1 })
    await log.add('m2', { channel: 'b', result: 'ok', at: 2 })
    await log.flush('m1')
    assert.equal(await log.pending('m1'), 1)
    online = true
    const again = make()
    await again.flush('m1')
    await again.flush('m2')
    assert.deepEqual(sent, [{ channel: 'a', result: 'ok', at: 1 }])
    assert.equal(await again.pending('m2'), 1)
  })

  /* -------------------------------------------------------------- 真的云端 */
  const { createCloudApp } = await import('../services/cloud/src/app')
  const { createCloudClient } = await import('../src/shared/cloud/client')
  const keys = generateKeyPairSync('ed25519')
  writeFileSync(join(root, 'ent.pem'), keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString())
  const cloudDir = join(root, 'cloud')
  const server = createCloudApp({ dataDir: cloudDir, dbPath: join(cloudDir, 'cloud.sqlite'), entitlementPrivateKeyPath: join(root, 'ent.pem'), allowRegistration: true, mockPay: true }, { genLogThumbnailer: null })
  await new Promise<void>((resolve) => server.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.server.address() as AddressInfo).port}`
  process.env.VG_CLOUD_API_BASE = base
  process.env.VG_ENTITLEMENT_PUBLIC_KEY_PEM = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString()

  const session = () => {
    const state = { token: '' }
    return Object.assign(createCloudClient({ getBaseUrl: () => base, getToken: () => state.token }), { state })
  }
  const newOwner = async (account: string) => {
    const client = session()
    client.state.token = (await client.register({ account, password: PASSWORD })).sessionToken
    const plan = (await client.listPlans()).plans[0]!
    await client.mockPay((await client.createOrder({ planCode: plan.code, channel: 'mock' })).order.orderNo)
    return client
  }
  let running: typeof import('../src/main/lib/cloudLicense') | null = null
  /** 上一次打开的在后台刷新完：真的关掉软件时它已经不在了，不能让它盖掉测试写的文件 */
  const idle = async () => { await running?.refreshCloudLicense() }
  /** 关掉软件再打开：主进程的模块全部重新加载 */
  const boot = async (mode: 'off' | 'enforced') => {
    ;(globalThis as any).__VG_LICENSE_MODE__ = mode
    for (const key of Object.keys(require.cache)) if (/[\\/]src[\\/]main[\\/]/.test(key)) delete require.cache[key]
    handlers = new Map()
    const handle = (channel: string, run: any) => void handlers.set(channel, run)
    electron.ipcMain.handle = handle
    const license = require('../src/main/lib/cloudLicense') as typeof import('../src/main/lib/cloudLicense')
    const gate = require('../src/main/lib/teamGate') as typeof import('../src/main/lib/teamGate')
    running = license
    license.installIpcLicenseGuard()
    await license.initCloudLicense()
    license.registerCloudLicenseIpc()
    const ran: string[] = []
    for (const channel of ['products:list', 'contentHub:aiManagerSaveSettings', 'app:openPath', 'nobody:registered']) electron.ipcMain.handle(channel, () => { ran.push(channel); return 'ran' })
    const call = async (channel: string, ...args: unknown[]) => handlers.get(channel)!({}, ...args)
    return { license, gate, call, ran }
  }

  try {
    const owner = await newOwner('boss@example.com')
    const rival = await newOwner('rival@example.com')
    const { member } = await owner.team.addMember({ name: '小林', account: 'lin@example.com', password: PASSWORD, roleId: 'editor', shops: null, dailyPoints: null })
    const sessionFile = join(userData, 'cloud-session.dat')

    await step('内部版没登录：照旧；登录成员后也拦', async () => {
      const app = await boot('off')
      assert.equal(app.gate.automationAllowed(), true)
      assert.equal(await app.call('nobody:registered'), 'ran')
      const done = await app.call('cloud:login', { account: 'lin@example.com', password: PASSWORD })
      assert.equal(done.ok, true, JSON.stringify(done))
      assert.equal(done.status.mustChangePassword, true)
      await assert.rejects(app.call('products:list'), /改密码/)
      const bad = await app.call('cloud:changePassword', 'wrong-old-1', NEXT)
      assert.equal(bad.ok, false)
      const changed = await app.call('cloud:changePassword', PASSWORD, NEXT)
      assert.equal(changed.ok, true, JSON.stringify(changed))
      assert.equal(changed.status.mustChangePassword, false)
      assert.equal(changed.status.team.memberId, member.id)
      assert.equal(changed.status.dataUserId, (await owner.me()).user.id)
      assert.equal(await app.call('products:list'), 'ran')
      await assert.rejects(app.call('nobody:registered'))
      await assert.rejects(app.call('contentHub:aiManagerSaveSettings', {}))
      assert.ok(!app.ran.slice(1).includes('nobody:registered'))
      assert.equal(app.license.isLocalApiAllowed(), false)
    })

    await step('切换账号：自动任务停，店主回来自动恢复', async () => {
      const app = await boot('enforced')
      assert.equal(app.license.getCloudLicenseStatus().team?.memberId, member.id, '重开还是成员')
      assert.equal(app.gate.automationAllowed(), false)
      let resumed = 0
      let back = 0
      app.gate.whenAutomationAllowed(() => { resumed += 1 })
      app.gate.onAutomationBack(() => { back += 1 })
      const since = (app.gate.teamGate() as any).since
      assert.equal(app.gate.mayStartJob({ createdAt: since - 1 }), false, '店主排的不做')
      assert.equal(app.gate.mayStartJob({ createdAt: since + 1 }), true, '自己点的能做')
      assert.equal(app.gate.mayStartJob({ createdAt: since + 1 }, ['editAds']), false, '开关没有')
      await app.call('cloud:logout')
      assert.equal(app.gate.automationAllowed(), false, '成员退出后不变回店主')
      await assert.rejects(app.call('products:list'), /LICENSE_REQUIRED/)
      assert.equal((await app.call('cloud:login', { account: 'boss@example.com', password: PASSWORD })).ok, true)
      assert.equal(app.gate.automationAllowed(), true)
      assert.equal(app.gate.mayStartJob({ createdAt: 1 }), true)
      assert.deepEqual([resumed, back], [1, 1])
      assert.equal(await app.call('nobody:registered'), 'ran')
      const still = app.gate.sameActor()
      assert.equal((await app.call('cloud:login', { account: 'lin@example.com', password: NEXT })).ok, true)
      assert.equal(app.gate.automationAllowed(), false)
      assert.equal(still(), true, '店主点的没有标记，不误停')
      assert.equal((await app.call('cloud:login', { account: 'boss@example.com', password: PASSWORD })).ok, true)
      assert.equal(back, 2)
    })

    const lockFile = join(userData, 'cloud-team.json')
    const syncFile = join(process.env.VIDEOGENERATE_DATA_DIR!, 'db', 'cloud-sync.json')
    const { member: mei } = await owner.team.addMember({ name: '小梅', account: 'mei@example.com', password: PASSWORD, roleId: 'editor', shops: null, dailyPoints: null })
    await rival.team.addMember({ name: '对手的人', account: 'rivalman@example.com', password: PASSWORD, roleId: 'editor', shops: null, dailyPoints: null })

    await step('成员用过的电脑：别的店主账号解不开，原店主登录一次才行', async () => {
      for (const mode of ['off', 'enforced'] as const) {
        let app = await boot(mode)
        const login = (account: string, password = PASSWORD) => app.call('cloud:login', { account, password })
        const locked = async (label: string) => {
          assert.equal(app.gate.teamGate().kind, 'blocked', label)
          await assert.rejects(app.call('products:list'), /LICENSE_REQUIRED/, label)
          assert.ok(existsSync(lockFile), label)
        }
        assert.equal((await login('lin@example.com', NEXT)).ok, true)
        await app.call('cloud:logout')
        const fresh = await app.call('cloud:register', { account: `fresh-${mode}@example.com`, password: PASSWORD })
        assert.equal(fresh.ok, false, '新注册的账号不能当店主')
        assert.match(fresh.error, /请原店主先登录一次/)
        await locked('注册新账号后')
        await app.call('cloud:logout')
        await locked('再退出')
        assert.match((await login('rival@example.com')).error, /请原店主先登录一次/)
        assert.match((await login('rivalman@example.com')).error, /请原店主先登录一次/, '别家的成员也不能把锁换成他家的')
        assert.match((await login('rival@example.com')).error, /请原店主先登录一次/)
        app = await boot(mode)
        await locked('重开以后')
        assert.equal((await login('mei@example.com')).ok, true, '同一店主的成员之间照常换')
        assert.equal((app.gate.teamGate() as any).kind, 'blocked', '还没改密码')
        assert.match((await login('rival@example.com')).error, /请原店主先登录一次/)
        assert.equal(app.license.getCloudLicenseStatus().team?.memberId, mei.id, '没换成，原来的人还登录着')
        // 锁坏了、没写归谁：只认这台电脑上同步过的店主
        for (const broken of ['{oops', JSON.stringify({ userId: 'x' })]) {
          await app.call('cloud:logout')
          await idle()
          rmSync(syncFile, { force: true })
          writeFileSync(lockFile, broken)
          app = await boot(mode)
          assert.match((await login('boss@example.com')).error, /请原店主先登录一次/, '查不到记录')
          assert.match((await login('rivalman@example.com')).error, /请原店主先登录一次/)
          mkdirSync(join(syncFile, '..'), { recursive: true })
          writeFileSync(syncFile, JSON.stringify({ userId: (await owner.me()).user.id, cursor: 0 }))
          assert.match((await login('rival@example.com')).error, /请原店主先登录一次/)
          await locked('锁坏了')
          assert.equal((await login('boss@example.com')).ok, true)
          assert.equal(await app.call('nobody:registered'), 'ran')
          assert.equal(existsSync(lockFile), false)
          assert.equal((await login('lin@example.com', NEXT)).ok, true)
        }
        rmSync(syncFile, { force: true })
        assert.equal((await login('boss@example.com')).ok, true)
        // 没有成员用过：换别的店主照旧，只说一声商品不会传过去
        writeFileSync(syncFile, JSON.stringify({ userId: (await owner.me()).user.id, cursor: 0 }))
        const other = await login('rival@example.com')
        assert.equal(other.ok, true)
        assert.match(other.status.announcement, /原来的商品不会传到新账号/)
        assert.equal(app.gate.automationAllowed(), true)
        const own = await login('boss@example.com')
        assert.doesNotMatch(own.status.announcement, /不会传到/)
        await app.call('cloud:logout')
        assert.doesNotMatch((await login('boss@example.com')).status.announcement, /不会传到/, '同一店主退出再登录')
        rmSync(syncFile, { force: true })
      }
    })

    await step('店主的活做到一半换人：数据接口、抠图、传图、冻结点数都停下', async () => {
      const app = await boot('off')
      const { AI_PROXY_PATH } = await import('../src/shared/cloud/managedSettings')
      const { withMember, currentMember } = require('../src/main/lib/teamMember') as typeof import('../src/main/lib/teamMember')
      const { justoneCall } = require('../src/main/modules/justone/client') as typeof import('../src/main/modules/justone/client')
      const real = globalThis.fetch
      const seen: string[] = []
      globalThis.fetch = (async (url: any, init: any) => { seen.push(String(url?.url ?? url)); return real(url, init) }) as typeof fetch
      try {
        app.gate.installTeamSpendGuard((url) => app.license.isSpendUrl(url))
        await app.call('cloud:login', { account: 'boss@example.com', password: PASSWORD })
        let inside: Promise<string>[] = []
        const after = (start: Promise<void>, run: () => unknown) => start.then(run).then(() => '做成了', (error) => String(error.message))
        let go!: () => void
        const wait = new Promise<void>((resolve) => { go = resolve })
        // 店主从窗口点的
        electron.ipcMain.handle('test:job', () => { inside = [after(wait, () => justoneCall({ path: '/api/x', params: {} } as never)), after(wait, () => app.license.cloudForSpend().productCutout({ image: 'x' })), after(wait, () => app.license.cloudForSpend().qiniuUploadGrant({ fileName: 'a.jpg' } as never))]; return currentMember() })
        assert.equal(await app.call('test:job'), null)
        await app.call('cloud:login', { account: 'lin@example.com', password: NEXT })
        seen.length = 0
        go()
        for (const job of inside) assert.match(await job, /换了账号/)
        for (const path of ['/api/v1/usage/hold', '/api/v1/justone/call', `${AI_PROXY_PATH}/grsai/v1/draw`]) await assert.rejects(withMember(null, () => fetch(`${base}${path}`, { method: 'POST', body: '{}' })), /换了账号/, path)
        assert.deepEqual(seen, [], '一条都没发出去')
        // 成员自己点的照常；取消、退点这些不拦
        await withMember(member.id, () => fetch(`${base}/api/v1/justone/call`, { method: 'POST', body: '{}' }))
        await withMember(null, () => fetch(`${base}/api/v1/usage/holds/hold_1/settle`, { method: 'POST', body: '{}' }))
        assert.equal(seen.length, 2)
        // 换成另一个店主：前一个店主的活也不能花他的点数
        await app.call('cloud:login', { account: 'boss@example.com', password: PASSWORD })
        let next!: () => void
        const later = new Promise<void>((resolve) => { next = resolve })
        electron.ipcMain.handle('test:job2', () => { inside = [after(later, () => justoneCall({ path: '/api/x', params: {} } as never))] })
        await app.call('test:job2')
        await app.call('cloud:login', { account: 'rival@example.com', password: PASSWORD })
        seen.length = 0
        next()
        assert.match(await inside[0]!, /换了账号/)
        assert.deepEqual(seen, [])
        await app.call('cloud:login', { account: 'boss@example.com', password: PASSWORD })
      } finally {
        globalThis.fetch = real
      }
    })

    await step('待命小窗口：登录的是成员也能显示、退出、换账号，不能接手', async () => {
      const app = await boot('off')
      for (const channel of ['moving:getView', 'moving:quit', 'moving:takeOver']) electron.ipcMain.handle(channel, () => 'ran')
      await app.call('cloud:login', { account: 'lin@example.com', password: NEXT })
      assert.equal(await app.call('moving:getView'), 'ran')
      assert.equal(await app.call('moving:quit'), 'ran')
      await assert.rejects(app.call('moving:takeOver'))
      await app.call('cloud:logout')
      assert.equal(await app.call('moving:getView'), 'ran')
      await assert.rejects(app.call('moving:takeOver'))
      await app.call('cloud:login', { account: 'boss@example.com', password: PASSWORD })
      assert.equal(await app.call('moving:takeOver'), 'ran')
    })

    await step('旧版本的店主登录：升级后离线照常用；删掉身份、换成明文不行', async () => {
      const read = () => JSON.parse(Buffer.from(readFileSync(sessionFile, 'utf8'), 'base64').toString().slice(4))
      const write = async (value: object) => { await idle(); writeFileSync(sessionFile, Buffer.from(`enc:${JSON.stringify(value)}`).toString('base64')) }
      await idle()
      const current = read()
      assert.ok(current.entitlementToken)
      const { team: _team, format: _format, ...old } = current
      process.env.VG_CLOUD_API_BASE = 'http://127.0.0.1:9'
      await write(old)
      let app = await boot('enforced')
      assert.equal(app.gate.automationAllowed(), true)
      assert.equal(await app.call('nobody:registered'), 'ran')
      await write({ ...old, entitlementToken: null })
      app = await boot('off')
      assert.equal(await app.call('products:list'), 'ran', '内部版没买会员：旧文件里没有令牌，断网也能用')
      writeFileSync(lockFile, JSON.stringify({ userId: member.id, dataUserId: (await owner.me()).user.id, since: 1 }))
      app = await boot('off')
      await assert.rejects(app.call('products:list'), /联网一次就好/, '成员用过就不行')
      rmSync(lockFile)
      await write({ ...old, entitlementToken: `${old.entitlementToken}x` })
      app = await boot('off')
      assert.equal(app.gate.teamGate().kind, 'blocked', '令牌不对')
      await write({ ...old, format: 2, entitlementToken: null })
      app = await boot('off')
      assert.equal(app.gate.teamGate().kind, 'blocked', '新格式把成员标记删了')
      await idle()
      writeFileSync(sessionFile, `plain:${JSON.stringify(old)}`)
      app = await boot('off')
      assert.equal(app.gate.teamGate().kind, 'blocked', '明文文件谁都能写')
      process.env.VG_CLOUD_API_BASE = base
      await write(current)
    })

    await step('停用成员：下次刷新就退出；退出后店主能登录', async () => {
      const app = await boot('enforced')
      assert.equal((await app.call('cloud:login', { account: 'lin@example.com', password: NEXT })).ok, true)
      await owner.team.patchMember(member.id, { status: 'disabled' })
      const status = await app.call('cloud:refresh')
      assert.equal(status.loggedIn, false)
      assert.ok(['account_disabled', 'not_logged_in'].includes(status.reason))
      await assert.rejects(app.call('products:list'), /LICENSE_REQUIRED/)
      await owner.team.patchMember(member.id, { status: 'active' })
      const refused = await app.call('cloud:login', { account: 'lin@example.com', password: 'wrong-password' })
      assert.equal(refused.ok, false)
      assert.ok('details' in refused, '云端的原因原样给页面')
    })

    /* ---------------------------------------------------------- 同步 */
    const sync = await import('../src/main/modules/cloud-sync/service')
    const { productsRepo } = await import('../src/main/modules/products/repo')
    sync.setCloudSyncGmvSource(async () => { throw new Error('成员的电脑不该做摘要') })
    sync.setCloudSyncBusinessSources({})
    const lin = session()
    lin.state.token = (await lin.login({ account: 'lin@example.com', password: NEXT, client: 'desktop', machineId: 'pc-2', teamGuard: 1 })).sessionToken
    const ownerId = (await owner.me()).user.id
    const rivalId = (await rival.me()).user.id
    let current: any
    const pushed: any[] = []
    const as = (client: ReturnType<typeof session>, userId: string, team: TeamAccess | null, since = 0, canWrite = true) => {
      const real = client.sync.push
      current = { client: { ...client, sync: { ...client.sync, push: async (changes: any[]) => { pushed.push(...changes); return real(changes) } } }, userId, canWrite, access: team, since }
    }
    const round = async () => {
      pushed.length = 0
      const result = await sync.runCloudSync()
      assert.equal(result.lastError, '', result.lastError)
      return [...pushed]
    }
    const names = async () => (await productsRepo.list()).map((item) => item.name).sort()
    const cloudNames = async (client: ReturnType<typeof session>) => (await client.sync.pull(0, ['products'])).changes.filter((item) => !item.deleted).map((item) => (item.data as any).name).sort()
    const wait = () => new Promise((resolve) => setTimeout(resolve, 15))
    sync.setCloudSyncSessionSource(() => current)
    const linAccess = async () => (await lin.me()).team!.access!

    await step('成员同步：没权限的不传、不反复推、不误删；命令和摘要不碰', async () => {
      await productsRepo.upsert({ name: '店主的戒指', type: 'ring', images: [] } as any)
      sync.setCloudSyncGmvSource(async () => null)
      as(owner, ownerId, null)
      await round()
      assert.deepEqual(await cloudNames(owner), ['店主的戒指'])
      await owner.sync.push([{ collection: 'ai-manager-decisions', id: 'd1', updatedAt: Date.now(), deleted: false, data: { decidedAt: Date.now(), kind: 'runDaily' } as any }])
      let applied = 0
      sync.setCloudSyncAiManagerSource(async () => ({ apply: async () => { applied += 1 }, state: async () => { throw new Error('no') } }) as any)

      const mine = await linAccess()
      assert.equal(mine.features.products === 'edit' && mine.features.research === 'edit', false, '剪辑这个角色不能改款式')
      as(lin, ownerId, mine, Date.now())
      await wait()
      const ring = (await productsRepo.list())[0]!
      await productsRepo.upsert({ ...ring, name: '成员改的' } as any)
      const sent = await round()
      assert.ok(!sent.some((item) => item.collection === 'products' || /digest|status/.test(item.collection)), JSON.stringify(sent))
      assert.equal((await round()).length, 0, '不反复推')
      assert.equal(applied, 0, '成员的电脑不执行命令')
      assert.deepEqual(await cloudNames(owner), ['店主的戒指'])
      assert.equal((await names()).length, 1, '本机没被删')
      as(owner, ownerId, null)
      await round()
      assert.equal(applied, 1, '店主回来，命令没有漏')
    })

    await step('服务器拒绝的也算处理过；拒绝删除会从云端取回', async () => {
      // 本机还以为能改，服务器说不行
      const stale = access({ memberId: 'stale', switches: ['editShopProducts', 'deleteData', 'exportData'] as never })
      as(lin, ownerId, stale, Date.now())
      await round()
      const ring = (await productsRepo.list())[0]!
      const cloudName = (await cloudNames(owner))[0]
      await wait()
      await productsRepo.upsert({ ...ring, name: '又改了' } as any)
      assert.equal((await round()).filter((item) => item.collection === 'products').length, 1)
      assert.equal((await round()).filter((item) => item.collection === 'products').length, 0, '同一版本不再推')
      assert.deepEqual(await names(), ['又改了'])
      assert.deepEqual(await cloudNames(owner), [cloudName])
      await productsRepo.upsert({ name: '另一个', type: 'ring', images: [] } as any)
      await round()
      await productsRepo.remove(ring.id)
      await round()
      await round()
      assert.ok((await names()).includes(cloudName!), '删不掉的取回来了')
      assert.deepEqual(await cloudNames(owner), [cloudName])
    })

    await step('权限变大从头拉；变小只清同步来的副本，店主从不清', async () => {
      const at = Date.now()
      await owner.sync.push([
        { collection: 'templates', id: 'tpl_cloud', updatedAt: at, deleted: false, data: { name: '云端模板', structure: ['hook'], bgmFileIds: [], createdAt: at } as any },
        { collection: 'products', id: 'prod_late', updatedAt: at, deleted: false, data: { name: '后来加的款', type: 'ring', remark: '', images: [], createdAt: at } as any },
        { collection: 'products', id: 'prod_edit', updatedAt: at, deleted: false, data: { name: '成员要改的款', type: 'ring', remark: '', images: [], createdAt: at } as any },
      ])
      const none = { research: 'none', create: 'none', publish: 'none', products: 'none', ads: 'none', creators: 'none', business: 'none' } as never
      const small = access({ memberId: 'grow', features: none })
      as(lin, ownerId, small, Date.now())
      await round()
      assert.ok(!(await names()).includes('后来加的款'), '还看不到')
      as(lin, ownerId, access({ memberId: 'grow', features: { ...(none as object), create: 'edit' } as never }), Date.now())
      await round()
      assert.ok((await names()).includes('后来加的款'), '放开后以前略过的也有了')
      const local = (await productsRepo.list()).find((item) => item.name === '成员要改的款')!
      await wait()
      await productsRepo.upsert({ ...local, name: '没传上去的改动' } as any)
      const before = await names()
      as(lin, ownerId, small, Date.now())
      const sent = await round()
      assert.ok(!sent.some((item) => item.deleted), '不把删除推到云端')
      assert.deepEqual(await names(), before.filter((name) => name !== '后来加的款'), '只清了同步来的、没改过的')
      assert.ok((await cloudNames(owner)).includes('后来加的款'))
      as(owner, ownerId, null)
      const back = await round()
      assert.ok(!back.some((item) => item.deleted), JSON.stringify(back))
      assert.ok((await names()).includes('后来加的款'), '店主回来又有了')
      const all = await names()
      await round()
      assert.deepEqual(await names(), all)
    })

    await step('换到另一个店主：不推前一个人的；换回来不当成删除', async () => {
      as(owner, ownerId, null)
      await round()
      await wait()
      await productsRepo.upsert({ name: '店主没同步的', type: 'ring', images: [] } as any)
      await wait()
      as(rival, rivalId, null)
      assert.deepEqual((await round()).filter((item) => item.collection === 'products'), [])
      assert.deepEqual(await cloudNames(rival), [])
      await wait()
      await productsRepo.upsert({ name: '对手自己的', type: 'ring', images: [] } as any)
      await round()
      assert.deepEqual(await cloudNames(rival), ['对手自己的'])
      const victim = (await productsRepo.list()).find((item) => item.name === '后来加的款')!
      await productsRepo.remove(victim.id)
      await round()
      await wait()
      as(owner, ownerId, null)
      const sent = await round()
      assert.ok(!sent.some((item) => item.deleted))
      assert.ok(sent.some((item) => item.data?.name === '店主没同步的'), '自己没传的回来接着传')
      const cloud = await cloudNames(owner)
      assert.ok(!cloud.includes('对手自己的'))
      assert.ok(cloud.includes('后来加的款') && (await names()).includes('后来加的款'), '少掉的取回来')
    })

    await step('换店主期间少掉的：会员到期、续费、来回换、成员没权限，都不删店主云端的', async () => {
      const templates: any[] = []
      sync.setCloudSyncTemplateSource(async () => ({
        list: async () => structuredClone(templates),
        upsert: async (item: any, options: any) => { const at = templates.findIndex((one) => one.id === item.id); const next = { ...item, id: at >= 0 ? item.id : options?.createId || `t${Date.now()}${Math.random()}`, updatedAt: Date.now() }; if (at >= 0) templates[at] = next; else templates.push(next); return next },
        remove: async (id: string) => { templates.splice(templates.findIndex((one) => one.id === id), 1) },
      }) as any)
      const cloudTemplates = async () => (await owner.sync.pull(0, ['templates'])).changes.filter((item) => !item.deleted).map((item) => (item.data as any).name).sort()
      const add = async (name: string) => { await wait(); return await productsRepo.upsert({ name, type: 'ring', images: [] } as any) }
      const noDelete = (sent: any[], label: string) => assert.deepEqual(sent.filter((item) => item.deleted).map((item) => `${item.collection}/${item.id}`), [], label)
      const swap = async (names: string[]) => {
        await wait()
        as(rival, rivalId, null)
        await round()
        for (const item of await productsRepo.list()) if (names.includes(item.name)) await productsRepo.remove(item.id)
        templates.length = 0
        await round()
        await wait()
      }
      as(owner, ownerId, null)
      for (const name of ['甲', '乙', '丙']) await add(name)
      templates.push({ id: 'local_t', name: '店主的模板', structure: ['hook'], createdAt: Date.now(), updatedAt: Date.now() })
      await round()
      const full = await cloudNames(owner)
      const fullTemplates = await cloudTemplates()
      assert.ok(fullTemplates.includes('店主的模板'))

      // 到期时回来 → 续费
      await swap(['甲'])
      as(owner, ownerId, null, 0, false)
      noDelete(await round(), '到期')
      await round()
      as(owner, ownerId, null)
      noDelete(await round(), '续费后')
      noDelete(await round(), '续费后第二轮')
      assert.deepEqual(await cloudNames(owner), full)
      assert.deepEqual(await cloudTemplates(), fullTemplates)
      assert.ok((await names()).includes('甲'), '到期期间也取回来了')

      // 到期时回来，还没续费又换走，再回来
      await swap(['乙'])
      as(owner, ownerId, null, 0, false)
      await round()
      await swap(['甲'])
      as(owner, ownerId, null)
      noDelete(await round(), '来回换')
      noDelete(await round(), '来回换第二轮')
      assert.deepEqual(await cloudNames(owner), full)

      // 先回来的是没有写权限的成员，后来给了他权限；然后店主回来
      const canEdit = (level: string) => access({ memberId: member.id, features: { ...linFeatures, products: level, create: level } as never, switches: ['editShopProducts', 'deleteData'] as never })
      const linFeatures = (await linAccess()).features
      await swap(['丙'])
      as(lin, ownerId, canEdit('view'), Date.now())
      noDelete(await round(), '成员没有写权限')
      as(lin, ownerId, canEdit('edit'), Date.now())
      noDelete(await round(), '成员有了权限')
      as(owner, ownerId, null)
      noDelete(await round(), '店主最后回来')
      noDelete(await round(), '店主第二轮')
      assert.deepEqual(await cloudNames(owner), full)
      assert.deepEqual(await cloudTemplates(), fullTemplates)

      // 店主自己删的照样传，不会被取回
      const mine = (await productsRepo.list()).find((item) => item.name === '乙')!
      await productsRepo.remove(mine.id)
      assert.equal((await round()).filter((item) => item.deleted).length, 1)
      await round()
      assert.deepEqual(await cloudNames(owner), full.filter((name) => name !== '乙'))
      assert.ok(!(await names()).includes('乙'))
    })

    await step('复刻项目：到期时回来也先核对，续费后不删云端', async () => {
      const { syncCloneWorkspaces } = await import('../src/main/modules/cloud-sync/cloneBridge')
      const projects = new Map<string, any>()
      const put = (id: string) => projects.set(id, { id, title: id, status: 'draft', createdAt: Date.now(), updatedAt: Date.now() })
      const store: any = {
        listProjects: async (wanted: any) => [...projects.values()].map((item) => ({ id: item.id, updatedAt: item.updatedAt, ...(wanted(item) ? { project: structuredClone(item) } : {}) })),
        getProject: async (id: string) => projects.get(id) ?? null,
        importProject: async (item: any) => { projects.set(item.id, item); return item },
        removeProject: async (id: string) => void projects.delete(id),
        summary: async () => ({}), listGroups: async () => [], createGroup: async (name: string) => ({ id: name, name }),
      }
      const options: any = { origin: 'desktop', store, ids: { productToCloud: () => undefined, productToLocal: () => undefined, modelToCloud: () => undefined, modelToLocal: () => undefined } }
      const go = (client: any, userId: string, canWrite = true) => syncCloneWorkspaces({ client, userId, canWrite } as never, options)
      const cloud = async () => (await owner.sync.pull(0, ['clone-workspaces'])).changes.filter((item) => !item.deleted).map((item) => item.id).sort()
      put('p1'); put('p2')
      await go(owner, ownerId)
      assert.deepEqual(await cloud(), ['p1', 'p2'])
      await wait()
      await go(rival, rivalId)
      projects.delete('p1')
      await wait()
      await go(owner, ownerId, false)
      await go(owner, ownerId, true)
      await go(owner, ownerId, true)
      assert.deepEqual(await cloud(), ['p1', 'p2'])
      assert.ok(projects.has('p1'))
    })

    await step('换到另一个店主：经营、投放、店长、公式、选品不带前一个店主的；同一店主退出再登录不受影响', async () => {
      const DIGESTS = ['gmv-digest', 'business-digest', 'ai-manager-digest', 'mix-formulas', 'pr-schemes', 'pr-tasks', 'pr-results']
      const born = Date.now()
      const data: any = {
        shops: [{ id: 'sa', createdAt: born }], connections: [{ id: 'ca', state: 'connected', name: '店主的广告', createdAt: born }],
        formulas: [{ id: 'fa', name: '店主的公式', source: 'custom', createdAt: born, updatedAt: born }],
        schemes: [{ id: 'xa', name: '店主的方案', createdAt: born, updatedAt: born }],
        tasks: [{ id: 'ta', keyword: 'k', status: 'completed', collectedCount: 1, createdAt: born }],
        results: [{ id: 'ra', taskId: 'ta', title: '店主采的', capturedAt: born }],
        devices: [{ id: 'da', name: '店主的手机', connected: true, pairedAt: born, lastSeenAt: born }],
        actions: [{ id: 'aa', at: born, title: '店主店长做的' }],
      }
      const shopRow = (shop: any) => ({ shopKey: shop.id, name: `店-${shop.id}`, region: 'VN', currency: '', loginExpired: false, gmv7: 1, healthFailing: 0, urgentShip: 0, findings: [] })
      sync.setCloudSyncBusinessSources({
        origins: async () => data.shops,
        shops: async () => ({ shops: data.shops.map(shopRow) }),
        insights: async () => ({ rangeDays: 7, lines: [], topProducts: [{ productName: '店主的爆款', produced: 1, approved: 1, published: 1 }], topRedoReasons: [], publish: { total: 3, published: 3, failed: 0, draft: 0 }, recommendations: [] }),
      } as any)
      sync.setCloudSyncAiManagerSource(async () => ({
        state: async () => ({ settings: { enabled: true, hour: 9 }, stats: { month: 'm', adGmv: 5 }, latestRun: null, runsToday: [], pending: [], recentDecided: [], actions: data.actions, running: false, alerts: [], checksToday: [], paused: {}, latestReview: null, lessons: ['店主的经验'], chat: [], asking: false, delegationTips: [] }),
        dailyRanOn: async () => '', apply: async () => undefined, alarm: async () => ({ webhookUrl: 'https://owner-webhook', secret: 's', dailyHour: 9, tzOffsetMinutes: 0 }),
      }) as any)
      sync.setCloudSyncProductionSource(async () => ({ pool: async () => ({ sources: [], clips: [], busy: false }), formulas: async () => data.formulas, updateClip: async () => 0, importFiles: async () => 0, enqueue: async () => ({ enqueued: 0, skipped: 0 }), tasks: () => [] }) as any)
      sync.setCloudSyncResearchSource(async () => ({
        exportForSync: async () => ({ schemes: data.schemes, schemeStates: {}, tasks: data.tasks, results: data.results, devices: data.devices, serverRunning: true, endpoint: '' }),
        applySchemeFromSync: async (scheme: any) => { data.schemes = [...data.schemes.filter((item: any) => item.id !== scheme.id), scheme] }, deleteScheme: async (id: string) => { data.schemes = data.schemes.filter((item: any) => item.id !== id) },
      }) as any)
      const gmv = () => sync.setCloudSyncGmvSource(async () => ({ getDashboard: async () => ({ connection: data.connections[0], connections: data.connections, campaigns: [{ id: 'c', name: '店主的计划', campaignType: 'PRODUCT', operationStatus: '', budget: '1', roasBid: '1' }], dailyMetrics: [], recommendations: [] }) }) as any)
      const digests = (sent: any[]) => [...new Set(sent.filter((item) => DIGESTS.includes(item.collection)).map((item) => item.collection))].sort()
      const turn = async () => { gmv(); return await round() }

      await wait()
      as(owner, ownerId, null)
      const history = (foreign: unknown) => writeFileSync(syncFile, JSON.stringify({ ...JSON.parse(readFileSync(syncFile, 'utf8')), foreign }))
      history([])
      const before = await turn()
      assert.deepEqual(digests(before), [...DIGESTS].sort(), '店主自己的都传')
      assert.equal(before.find((item) => item.collection === 'ai-manager-digest').data.alarm.webhookUrl, 'https://owner-webhook')

      // 十天前这台电脑换过别的店主，早就换回来了；同一店主退出再登录
      history([[born - 20 * 86_400_000, born - 10 * 86_400_000]])
      current = null
      await sync.runCloudSync()
      await wait()
      data.formulas = [...data.formulas, { id: 'fb', name: '退出时加的', source: 'custom', createdAt: Date.now(), updatedAt: Date.now() }]
      data.actions = [{ id: 'ab', at: Date.now(), title: '退出时做的' }, ...data.actions]
      as(owner, ownerId, null)
      const again = await turn()
      assert.deepEqual(digests(again), ['ai-manager-digest', 'mix-formulas'], '退出期间的照传')
      const digest = again.find((item) => item.collection === 'ai-manager-digest').data
      assert.deepEqual([digest.alarm.webhookUrl, digest.actions.length, digest.lessons.length], ['https://owner-webhook', 2, 1])

      await wait()
      as(rival, rivalId, null)
      const theirs = await turn()
      assert.deepEqual(digests(theirs), [], JSON.stringify(theirs.map((item) => item.collection)))
      assert.ok(!JSON.stringify(theirs).includes('店主'), JSON.stringify(theirs))

      // 他自己重新连了店、投放、建了公式、采了品：只传他的
      await wait()
      const later = Date.now()
      data.connections = [{ id: 'cb', state: 'connected', name: '对手的广告', createdAt: later }]
      data.shops = [...data.shops, { id: 'sb', createdAt: later }]
      data.formulas = [...data.formulas, { id: 'fr', name: '对手公式', source: 'custom', createdAt: later, updatedAt: later }]
      data.schemes = [...data.schemes, { id: 'xr', name: '对手方案', createdAt: later, updatedAt: later }]
      data.tasks = [...data.tasks, { id: 'tr', keyword: 'r', status: 'completed', collectedCount: 1, createdAt: later }]
      data.results = [...data.results, { id: 'rr', taskId: 'tr', title: '对手采的', capturedAt: later }]
      const own = await turn()
      assert.deepEqual(digests(own), ['business-digest', 'gmv-digest', 'mix-formulas', 'pr-results', 'pr-schemes', 'pr-tasks'])
      assert.ok(!/店主的(公式|方案|手机|爆款|广告|经验)|店主采的|店-sa/.test(JSON.stringify(own)), JSON.stringify(own))
      data.schemes = data.schemes.filter((item: any) => item.id !== 'xa')
      data.formulas = data.formulas.filter((item: any) => item.id !== 'fa')
      data.results = data.results.filter((item: any) => item.id !== 'ra')
      data.tasks = data.tasks.filter((item: any) => item.id !== 'ta')
      await turn()

      // 换回来：对手的不带过来，对手删掉的不当成店主删的
      await wait()
      data.connections = [{ id: 'ca', state: 'connected', name: '店主的广告', createdAt: born }]
      as(owner, ownerId, null)
      const back = [...await turn(), ...await turn()]
      assert.ok(!/对手/.test(JSON.stringify(back)), JSON.stringify(back))
      assert.deepEqual(back.filter((item) => item.deleted), [])
      const formulas = (await owner.sync.pull(0, ['mix-formulas'])).changes[0]!.data as any
      assert.deepEqual(formulas.formulas.map((item: any) => item.id).sort(), ['fa', 'fb'])
      assert.ok(data.schemes.some((item: any) => item.id === 'xa'), '方案取回来了')
    })

    await step('同步到一半换人：停下，不拿后一个人的身份接着做', async () => {
      const { tenantClient, SyncSwitched } = await import('../src/main/modules/cloud-sync/tenantState')
      let same = true
      let sent = 0
      const client = tenantClient({ sync: { pull: async () => ({ changes: [], cursor: 0, hasMore: false }), push: async () => { sent += 1; return { applied: [], conflicts: [], cursor: 0 } } } }, null, async () => same, {}) as any
      await client.sync.push([])
      same = false
      await assert.rejects(client.sync.push([]), SyncSwitched)
      assert.equal(sent, 1)
    })
    await step('换人后：拆图、视频下载、手机采集、挑货源、竞店、批量字幕都停在当前这步，店主回来自动接着做', async () => {
      const gate = require('../src/main/lib/teamGate') as typeof import('../src/main/lib/teamGate')
      const { withMember } = require('../src/main/lib/teamMember') as typeof import('../src/main/lib/teamMember')
      const tickOnce = () => new Promise((resolve) => setTimeout(resolve, 20))
      let now: any = { kind: 'owner' }
      const turn = (next: any) => { now = next; gate.teamGateChanged() }
      gate.setTeamGateSource(() => now)
      const member1 = (level = 'edit') => ({ kind: 'member', since: Date.now(), access: access({ features: { research: level, create: level } as never }) })

      // 一步一步的活
      const flag = withMember(null, () => gate.pausable())
      const auto = gate.pausable()
      const mine = withMember('m1', () => gate.pausable())
      assert.equal(flag.cancel || auto.cancel || mine.cancel, false)
      turn(member1())
      assert.deepEqual([flag.cancel, auto.cancel, mine.cancel], [true, true, false])
      let resumed = 0
      withMember(null, () => gate.resumeWhenBack(() => { resumed += 1 }))
      assert.equal(resumed, 0)
      turn({ kind: 'owner' })
      assert.equal(resumed, 1)
      assert.deepEqual([flag.cancel, flag.paused], [true, true], '停下了就等重新开始，不会又偷偷接着跑')

      // 手机采集入口
      turn(member1('view'))
      assert.equal(gate.lanEntryOpen('research'), true)
      assert.equal(gate.lanEntryOpen('research', 'edit'), false, '只看的成员不能用手机采集')
      turn(member1())
      assert.equal(gate.lanEntryOpen('research', 'edit'), true)

      // 拆图
      const { ProductImageMaterialsQueue } = require('../src/main/modules/product-image-materials/queue') as typeof import('../src/main/modules/product-image-materials/queue')
      const queue = new ProductImageMaterialsQueue()
      const ran: string[] = []
      let paused = true
      queue.setProcessor(async (id) => { ran.push(id); if (id === 'half' && paused) { turn(member1()); return 'paused' } })
      turn({ kind: 'owner' })
      const before = Date.now() - 1000
      queue.schedule('half', before)
      queue.schedule('next', before)
      await tickOnce()
      assert.deepEqual(ran, ['half'], '换了人，下一批不开始')
      queue.schedule('mine', Date.now() + 5)
      await tickOnce()
      assert.deepEqual(ran, ['half', 'mine'], '成员自己新建的照做')
      paused = false
      turn({ kind: 'owner' })
      await tickOnce()
      assert.deepEqual([...ran].sort(), ['half', 'half', 'mine', 'next'])

      // 视频下载
      const { videoParserDownloadService, waitForVideoParserQueue } = require('../src/main/modules/video-parser-download/service') as typeof import('../src/main/modules/video-parser-download/service')
      // 测试里没有解析接口：一开始下就会变成「失败」，还在「下载中」就是没开始
      videoParserDownloadService.setTestDependencies({ fetchImpl: (async () => { throw new Error('不联网') }) as never })
      const status = async () => (await videoParserDownloadService.listItems('u'))[0]?.status
      turn({ kind: 'blocked', reason: '' })
      await videoParserDownloadService.importShareUrls({ userId: 'u', shareUrls: ['https://www.tiktok.com/@a/video/7300000000000000001'] })
      await tickOnce()
      assert.equal(await status(), 'processing', '没人登录时不开始下')
      turn({ kind: 'owner' })
      await waitForVideoParserQueue()
      assert.equal(await status(), 'failed', '店主回来接着下')

      // 手机采集：排队的不发给手机
      const { productResearchService } = require('../src/main/modules/product-research/service') as typeof import('../src/main/modules/product-research/service')
      const inner = productResearchService as any
      const sent: string[] = []
      inner.state.tasks = [{ id: 'old', status: 'queued', createdAt: 1 }]
      inner.sockets.set('phone', { readyState: 1, send: (text: string) => sent.push(JSON.parse(text).task.id) })
      turn(member1())
      inner.pump()
      assert.deepEqual(sent, [])
      inner.state.tasks.push({ id: 'new', status: 'queued', createdAt: Date.now() + 5 })
      inner.pump()
      assert.deepEqual(sent, ['new'])
      inner.sockets.clear()
      inner.state.tasks = []
      turn({ kind: 'owner' })

      // 挑货源：读到一半换人
      const { sourcingPickService } = require('../src/main/modules/sourcing-pick/service') as typeof import('../src/main/modules/sourcing-pick/service')
      const pick = sourcingPickService as any
      const pickRun: any = { id: 'r1', status: 'reading', stageText: '', source: {}, profile: {}, total: 0, picked: 0 }
      await pick.ensureLoaded()
      pick.runs = [pickRun]
      pick.loadItems = async () => []
      pick.saveItems = pick.saveRuns = async () => undefined
      let reads = 0
      pick.readSourceRows = async () => { reads += 1; if (reads === 1) turn(member1()); else throw new Error('第二次读'); return { label: '', rows: [] } }
      await withMember(null, () => pick.execute('r1'))
      assert.deepEqual([reads, pickRun.status, /换了账号/.test(pickRun.stageText)], [1, 'cancelled', true])
      turn({ kind: 'owner' })
      await tickOnce()
      assert.equal(reads, 2, '店主回来自动接着挑')

      // 竞店分析
      const { shopBattleService } = require('../src/main/modules/shop-battle/service') as typeof import('../src/main/modules/shop-battle/service')
      const battle = shopBattleService as any
      const battleRun: any = { id: 'b1', status: 'running', stageText: '', shops: [{ sellerId: 's', name: '店', status: 'pending' }], createdAt: 1 }
      battle.runs = [battleRun]
      battle.touch = async (run: any, patch = {}) => Object.assign(run, patch)
      const resumedRuns: string[] = []
      battle.resume = async (id: string) => { resumedRuns.push(id) }
      turn(member1())
      await withMember(null, () => battle.process(battleRun))
      assert.deepEqual([battleRun.status, /换了账号/.test(battleRun.stageText), battleRun.shops[0].status, resumedRuns.length], ['cancelled', true, 'pending', 0])
      turn({ kind: 'owner' })
      assert.deepEqual(resumedRuns, ['b1'])

      // 批量字幕：识别到第一条换人，第二条等店主回来
      const { createServer } = require('node:http') as typeof import('node:http')
      let asr = 0
      const whisper = createServer((req, res) => { req.resume(); req.on('end', () => { asr += 1; if (asr === 1) turn(member1()); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ segments: [{ id: 0, start: 0, end: 1, text: `第${asr}条` }] })) }) })
      await new Promise<void>((resolve) => whisper.listen(0, '127.0.0.1', () => resolve()))
      try {
        const { webPlatformRepo } = require('../src/main/modules/web-platform/repo') as typeof import('../src/main/modules/web-platform/repo')
        const subtitle = require('../src/main/modules/web-platform/batchSubtitle') as typeof import('../src/main/modules/web-platform/batchSubtitle')
        const plugin = await webPlatformRepo.ensurePluginRecord('u', 'video-batch-subtitle')
        await webPlatformRepo.upsertPluginRecord({ ...plugin, config: { whisperBaseUrl: `http://127.0.0.1:${(whisper.address() as any).port}` } } as never)
        const sourceItems = ['one', 'two'].map((id) => { const sourceVideoPath = join(root, `${id}.mp4`); writeFileSync(sourceVideoPath, id); return { id, sourceVideoPath, name: id } })
        await webPlatformRepo.upsertBatchSubtitleJob({ id: 'j', userId: 'u', name: 'j', sourceItems, subtitleTracks: [], outputs: [], status: 'queued', progress: 0, outputCount: 0, createdAt: 1, updatedAt: 1 } as never)
        await withMember(null, () => subtitle.transcribeBatchSubtitleJob({ userId: 'u', jobId: 'j' }))
        await tickOnce()
        assert.equal(asr, 1, '换了人，第二条不识别')
        turn({ kind: 'owner' })
        const texts = async () => (await webPlatformRepo.getBatchSubtitleJob('u', 'j'))!.subtitleTracks.map((track) => track.cues[0]?.text)
        for (let i = 0; i < 100 && (await texts())[1] !== '第2条'; i += 1) await tickOnce()
        assert.deepEqual([asr, await texts()], [2, ['第1条', '第2条']])
      } finally {
        whisper.closeAllConnections()
        whisper.close()
      }
    })
    assert.ok(existsSync(join(process.env.VIDEOGENERATE_DATA_DIR!, 'db', 'cloud-sync.json')))
    assert.deepEqual(failed, [])
    console.log('team-desktop ok')
  } finally {
    await new Promise<void>((resolve) => { server.server.closeAllConnections?.(); server.server.close(() => resolve()) })
  }
}

main().then(() => { try { rmSync(root, { recursive: true, force: true }) } catch { /* 临时目录由测试入口清 */ } process.exit(0) }, (error) => { console.error(error); process.exit(1) })
