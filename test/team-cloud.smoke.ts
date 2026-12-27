/**
 * 子账号与角色权限（云端）：真的起一个云端服务，用店主、成员的账号直接打接口。
 * 规则表本身由 team-rules.smoke.ts 查，这里查接口有没有真的照规则拦。
 */
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { TEAM_PRESET_ROLES, TEAM_SWITCHES, checkTeamRule, type TeamShop } from '../src/shared/cloud/team'
import { PROFIT_STRIPPED, SHOP_SCOPED } from '../src/shared/cloud/teamScope'

const root = mkdtempSync(join(tmpdir(), 'vg-team-'))
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'desktop')

const PASSWORD = 'password-123'
const NEXT = 'password-456'
const reasonOf = (error: any) => error?.details?.reason
let clock = 0

async function main() {
  const { createCloudApp } = await import('../services/cloud/src/app')
  const { createCloudClient } = await import('../src/shared/cloud/client')
  const { scrubSecrets, describeArgs } = await import('../services/cloud/src/team')
  const { verifyEntitlementToken } = await import('../src/shared/cloud/entitlementToken')
  const keyPath = join(root, 'ent.pem')
  const keys = generateKeyPairSync('ed25519')
  writeFileSync(keyPath, keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString())
  const dataDir = join(root, 'cloud')
  const app = createCloudApp({ dataDir, dbPath: join(dataDir, 'cloud.sqlite'), entitlementPrivateKeyPath: keyPath, allowRegistration: true, mockPay: true }, { now: () => Date.now() + clock, genLogThumbnailer: null })
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  let stopDesktops = false
  const step = async (name: string, fn: () => Promise<void> | void) => {
    await fn()
    console.log(`  ✓ ${name}`)
  }
  const session = () => {
    const state = { token: '' }
    return Object.assign(createCloudClient({ getBaseUrl: () => base, getToken: () => state.token }), { state })
  }
  type Client = ReturnType<typeof session>
  const raw = async (client: Client | null, method: string, path: string, body?: unknown) => {
    const res = await fetch(`${base}${path}`, { method, headers: { ...(client ? { authorization: `Bearer ${client.state.token}` } : {}), 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: res.status, json: (await res.json().catch(() => null)) as any }
  }
  const newOwner = async (account: string) => {
    const client = session()
    client.state.token = (await client.register({ account, password: PASSWORD })).sessionToken
    const plan = (await client.listPlans()).plans[0]!
    await client.mockPay((await client.createOrder({ planCode: plan.code, channel: 'mock' })).order.orderNo)
    return client
  }
  /** 加成员 → 首次登录 → 改密码 */
  const newMember = async (manager: Client, account: string, roleId: string, extra: { shops?: TeamShop[] | null; dailyPoints?: number | null } = {}) => {
    const { member } = await manager.team.addMember({ name: account.split('@')[0]!, account, password: PASSWORD, roleId, shops: extra.shops ?? null, dailyPoints: extra.dailyPoints ?? null })
    const client = session()
    client.state.token = (await client.login({ account, password: PASSWORD, client: 'web' })).sessionToken
    await client.changePassword(PASSWORD, NEXT)
    return Object.assign(client, { id: member.id })
  }
  /** 假的店主电脑：长轮询取请求，照 handler 回答 */
  const calls: any[] = []
  const desktop = (client: Client, handler: (call: any) => unknown, team = true) => {
    let stopped = false
    void (async () => {
      while (!stopped && !stopDesktops) {
        const next = await raw(client, 'GET', `/api/v1/relay/next?wait=1000${team ? '&team=1' : ''}`).catch(() => null)
        for (const call of next?.json?.calls ?? []) {
          calls.push(call)
          try {
            await client.relay.result({ id: call.id, ok: true, result: await handler(call) })
          } catch (error) {
            await client.relay.result({ id: call.id, ok: false, error: (error as Error).message }).catch(() => undefined)
          }
        }
      }
    })()
    return () => { stopped = true }
  }
  const online = async (client: Client) => {
    for (let i = 0; i < 100 && !(await client.relay.status()).online; i += 1) await new Promise((resolve) => setTimeout(resolve, 50))
  }

  try {
    const owner = await newOwner('boss@example.com')
    const rival = await newOwner('rival@example.com')
    const ownerId = (await owner.me()).user.id
    app.db.prepare('UPDATE users SET credits = 1000 WHERE id = ?').run(ownerId)

    await step('所有路由都登记了规则；要处理函数自己查的只有这几条', () => {
      assert.ok(app.routes.length > 80)
      const loose = app.routes.filter(({ team }) => !team || (typeof team === 'object' && checkTeamRule({ ...TEAM_PRESET_ROLES[0]!, features: { research: 'none', create: 'none', publish: 'none', products: 'none', ads: 'none', creators: 'none', business: 'none' }, switches: [], manageMembers: false } as any, team).ok))
      assert.deepEqual(loose.map((item) => `${item.method} ${item.path}`), [], '什么权限都没有的成员，不能从按规则的接口进来')
      assert.deepEqual(app.routes.filter(({ path, team }) => path.startsWith('/api/v1/admin/') !== (team === 'admin')), [])
      const pick = (kind: string) => app.routes.filter(({ team }) => team === kind).map((item) => `${item.method} ${item.path.replace('/api/v1', '')}`).sort()
      assert.deepEqual(pick('handler'), ['GET /sync/changes', 'GET /team', 'GET /team/logs', 'GET /team/requests', 'PATCH /team/members/:id', 'POST /relay/call', 'POST /sync/push', 'POST /team/members', 'POST /team/requests', 'POST /team/requests/:id/approve', 'POST /team/requests/:id/reject'])
      assert.deepEqual(pick('account'), ['GET /me', 'POST /auth/logout', 'POST /me/password'])
      assert.deepEqual(pick('self'), ['DELETE /devices/:id', 'GET /ai/usage', 'GET /client/managed-settings', 'GET /relay/status', 'GET /sync/usage', 'POST /devices/activate', 'POST /team/logs'])
      assert.deepEqual(pick('public'), ['GET /client/config', 'GET /health', 'GET /plans', 'GET /pricing', 'GET /public-files/:id', 'POST /auth/login', 'POST /auth/register', 'POST /pay/notify/alipay', 'POST /pay/notify/wechat'])
      // 云端拉同步记录时没有按店过滤、也没有去掉利润
      assert.deepEqual([...SHOP_SCOPED, ...PROFIT_STRIPPED].filter((key) => key.startsWith('sync:')), [])
    })

    await step('店主：身份和以前一样', async () => {
      const me = await owner.me()
      assert.deepEqual(me.team, { access: null, dataUserId: ownerId })
      assert.equal(me.entitlement.active, true)
      const overview = await owner.team.overview()
      assert.deepEqual([overview.members.length, overview.roles.length, overview.seats, overview.canEditRoles], [0, 6, { used: 0, total: 5 }, true])
    })

    await step('首次登录要先改密码；改完不删总后台的初始密码文件', async () => {
      const file = join(dataDir, 'initial-admin-password.txt')
      writeFileSync(file, '管理后台初始账号\n账号：admin@tiktokcut.local\n密码：x\n')
      const { member } = await owner.team.addMember({ name: '小林', account: 'lin@example.com', password: PASSWORD, roleId: 'operator', shops: null, dailyPoints: 100 })
      assert.equal(member.status, 'pending')
      const lin = session()
      const login = await lin.login({ account: 'lin@example.com', password: PASSWORD, client: 'web' })
      lin.state.token = login.sessionToken
      assert.equal(login.entitlement.active, true, '会员用店主的')
      const me = await lin.me()
      assert.equal(me.team!.dataUserId, ownerId)
      assert.equal(me.team!.access!.roleId, 'operator')
      for (const [method, path] of [['GET', '/sync/changes'], ['GET', '/relay/status'], ['GET', '/ai/usage'], ['GET', '/team/requests']]) {
        const blocked = await raw(lin, method!, `/api/v1${path}`)
        assert.deepEqual([blocked.status, blocked.json.details?.reason], [403, 'password_change_required'], path)
      }
      await lin.changePassword(PASSWORD, NEXT)
      assert.equal(existsSync(file), true)
      await lin.sync.pull(0)
      assert.equal((await owner.team.overview()).members[0]!.status, 'active')
      await assert.rejects(owner.team.addMember({ name: 'x', account: 'rival@example.com', password: PASSWORD, roleId: 'editor', shops: null, dailyPoints: null }), /已经注册过/)
      await assert.rejects(session().register({ account: 'lin@example.com', password: PASSWORD }), /已注册/)
    })

    await step('两个店主互相看不到、动不了', async () => {
      const lin = (await owner.team.overview()).members[0]!
      const { role } = await owner.team.addRole({ name: '拍摄', features: { ...TEAM_PRESET_ROLES[2]!.features }, switches: [] })
      assert.equal((await rival.team.overview()).members.length, 0)
      await assert.rejects(rival.team.patchMember(lin.id, { status: 'disabled' }), /不存在/)
      await assert.rejects(rival.team.saveRole(role.id, { features: role.features, switches: [] }), /不存在/)
      await assert.rejects(rival.team.addMember({ name: 'x', account: 'x1@example.com', password: PASSWORD, roleId: role.id, shops: null, dailyPoints: null }), /请选择角色/)
      assert.equal((await rival.team.logs()).total, 0)
      await owner.sync.push([{ collection: 'products', id: 'p1', updatedAt: Date.now(), deleted: false, data: { name: '耳环' } }] as any)
      const helper = await newMember(rival, 'rival-op@example.com', 'operator')
      assert.deepEqual((await helper.sync.pull(0)).changes, [])
      await owner.team.removeRole(role.id)
    })

    const ids: Record<string, Awaited<ReturnType<typeof newMember>>> = {}
    await step('六个内置角色直接打接口', async () => {
      await assert.rejects(owner.team.patchMember('nobody', {}), /不存在/)
      app.repo.updateUser(ownerId, { teamSeats: 20 }, Date.now())
      for (const role of TEAM_PRESET_ROLES) ids[role.id] = await newMember(owner, `${role.id.toLowerCase()}@example.com`, role.id)
      await owner.sync.push(['products', 'clone-projects', 'gmv-digest', 'business-digest', 'producer-chats', 'something-new'].map((collection) => ({ collection, id: 'r1', updatedAt: Date.now(), deleted: false, data: { x: 1 } })) as any)
      const cursor = (await owner.sync.pull(0)).cursor
      const sees = async (id: string) => {
        const pulled = await ids[id]!.sync.pull(0)
        // 略过没权限的以后，游标接着走就能到头
        const rest = await ids[id]!.sync.pull(pulled.cursor)
        assert.equal(rest.cursor, cursor, id)
        return [...new Set(pulled.changes.map((item) => item.collection))].sort()
      }
      assert.deepEqual(await sees('deputy'), ['business-digest', 'clone-projects', 'gmv-digest', 'products'])
      assert.deepEqual(await sees('editor'), ['clone-projects', 'products'])
      assert.deepEqual(await sees('finance'), ['business-digest', 'gmv-digest', 'products'])
      assert.ok(!(await sees('operator')).includes('business-digest'), '看不到利润的不给经营摘要')

      const status = async (id: string, method: string, path: string, body?: unknown) => (await raw(ids[id]!, method, `/api/v1${path}`, body)).status
      for (const role of TEAM_PRESET_ROLES) {
        for (const [method, path] of [['GET', '/me/api-keys'], ['POST', '/me/api-keys'], ['POST', '/orders'], ['GET', '/orders'], ['POST', '/redeem'], ['GET', '/relay/next?wait=1000'], ['POST', '/relay/result'], ['GET', '/publish/accounts'], ['POST', '/publish/posts'], ['POST', '/team/roles'], ['PUT', '/team/roles/editor'], ['DELETE', '/team/roles/editor'], ['GET', '/admin/users'], ['GET', '/admin/stats']]) {
          assert.equal(await status(role.id, method!, path!, method === 'GET' ? undefined : {}), 403, `${role.id} ${method} ${path}`)
        }
        assert.equal(await status(role.id, 'GET', '/team'), role.id === 'deputy' ? 200 : 403)
        assert.equal(await status(role.id, 'GET', '/team/logs'), role.id === 'deputy' ? 200 : 403)
        const spends = role.switches.includes('spendPoints')
        assert.equal(await status(role.id, 'GET', '/credits'), spends ? 200 : 403)
        // 过了权限才会查内容对不对（400 / 402 / 404）
        for (const path of ['/ai/jobs', '/usage/hold', '/client/product-cutout', '/scene-swap/batches', '/ai/chat']) {
          const code = await status(role.id, 'POST', path, {})
          assert.equal(code === 403, !spends, `${role.id} ${path} → ${code}`)
        }
        assert.equal((await status(role.id, 'DELETE', '/scene-swap/batches/none')) === 403, role.id !== 'deputy', '删成片要「导出和删除」+ 素材操作')
      }
      assert.deepEqual((await ids.operator!.credits()).ledger.items, [], '成员看不到店主的流水')
      // 改数据的写在店主名下
      await ids.operator!.sync.push([{ collection: 'products', id: 'p2', updatedAt: Date.now(), deleted: false, data: { name: '成员加的' } }] as any)
      assert.ok((await owner.sync.pull(0)).changes.some((item) => item.id === 'p2'))
      for (const collection of ['gmv-decisions', 'gmv-digest', 'business-digest', 'desktop-status', 'something-new']) {
        const blocked = await raw(ids.editor!, 'POST', '/api/v1/sync/push', { changes: [{ collection, id: 'z', updatedAt: Date.now(), data: {} }] })
        assert.equal(blocked.status, 403, collection)
      }
    })

    await step('成员电脑端：没权限的记录略过并说明，不会整批卡住；旧版电脑端不让用', async () => {
      const editor = session()
      const login = { account: 'editor@example.com', password: NEXT, client: 'desktop' as const, machineId: 'pc-editor' }
      await assert.rejects(editor.login(login), (error: any) => error.status === 403 && /这个版本的 KLIPMILL 太旧/.test(error.message))
      editor.state.token = (await editor.login({ ...login, teamGuard: 1 })).sessionToken
      const pushed = await editor.sync.push([
        { collection: 'business-digest', id: 'main', updatedAt: Date.now(), deleted: false, data: {} },
        { collection: 'clone-projects', id: 'c9', updatedAt: Date.now(), deleted: false, data: { name: 'x' } },
      ] as any)
      assert.deepEqual(pushed.applied.map((item) => item.id), ['c9'])
      assert.deepEqual(pushed.denied!.map((item) => item.collection), ['business-digest'])
      const device = { machineId: 'pc-editor', deviceName: 'PC', platform: 'win32', appVersion: '1' }
      await assert.rejects(editor.activateDevice(device), /太旧/)
      const activated = await editor.activateDevice({ ...device, teamGuard: 1 })
      assert.equal(verifyEntitlementToken(activated.entitlementToken, keys.publicKey)?.own, ownerId)
      assert.equal((await owner.me()).devices.length, 0, '成员的设备算在自己名下')
      assert.equal((await editor.me()).devices.length, 1)

      app.repo.upsertConfig({ key: 'software.managedSettings', value: { enabled: true }, scope: 'private', description: '', updatedBy: null, now: Date.now() })
      const settings = (await raw(editor, 'GET', '/api/v1/client/managed-settings?machineId=pc-editor')).json
      const identity = app.service.verifyAiProxyToken(settings.proxyToken)
      assert.deepEqual([identity.userId, identity.access?.memberId], [ownerId, ids.editor!.id])
      // 换回旧版激活一次：设置和代理令牌都不能再用
      await assert.rejects(editor.activateDevice(device), /太旧/)
      assert.throws(() => app.service.verifyAiProxyToken(settings.proxyToken), /太旧/)
      assert.equal((await raw(editor, 'GET', '/api/v1/client/managed-settings?machineId=pc-editor')).status, 403)
      await editor.activateDevice({ ...device, teamGuard: 1 })
      app.service.verifyAiProxyToken(settings.proxyToken)
      // 停用后令牌、会话马上失效
      await owner.team.patchMember(ids.editor!.id, { status: 'disabled' })
      assert.throws(() => app.service.verifyAiProxyToken(settings.proxyToken))
      assert.equal((await raw(editor, 'GET', '/api/v1/me')).status, 401)
      assert.equal((await raw(ids.editor!, 'GET', '/api/v1/sync/changes')).status, 401)
      await assert.rejects(session().login({ account: 'editor@example.com', password: NEXT, client: 'web' }), /请联系店主/)
      await owner.team.patchMember(ids.editor!.id, { status: 'active' })
      ids.editor!.state.token = (await ids.editor!.login({ account: 'editor@example.com', password: NEXT, client: 'web' })).sessionToken
      // 店主用旧版电脑端照常；令牌里没有 own
      const pc = session()
      pc.state.token = (await pc.login({ account: 'boss@example.com', password: PASSWORD, client: 'desktop', machineId: 'pc-boss' })).sessionToken
      const own = await pc.activateDevice({ ...device, machineId: 'pc-boss' })
      assert.equal('own' in verifyEntitlementToken(own.entitlementToken, keys.publicKey)!, false)
    })

    await step('改角色：下一次请求就生效；内置可恢复，有人在用的自建角色不能删', async () => {
      const operator = TEAM_PRESET_ROLES[1]!
      await owner.team.saveRole('operator', { features: { ...operator.features, research: 'none', products: 'view' }, switches: [] })
      assert.equal((await raw(ids.operator!, 'POST', '/api/v1/ai/chat', {})).status, 403)
      assert.equal((await owner.team.overview()).roles.find((role) => role.id === 'operator')!.changed, true)
      await owner.team.removeRole('operator')
      const back = (await owner.team.overview()).roles.find((role) => role.id === 'operator')!
      assert.deepEqual([back.changed, back.switches], [false, operator.switches])
      const { role } = await owner.team.addRole({ name: '助理', features: { ...operator.features }, switches: [], manageMembers: true } as any)
      assert.equal(role.manageMembers, false, '自建角色不能管成员')
      await owner.team.patchMember(ids.finance!.id, { roleId: role.id })
      await assert.rejects(owner.team.removeRole(role.id), /1 个成员在用/)
      await owner.team.patchMember(ids.finance!.id, { roleId: 'finance' })
      await owner.team.removeRole(role.id)
    })

    await step('副管理员不能越权', async () => {
      const deputy = ids.deputy!
      const second = await newMember(owner, 'deputy2@example.com', 'deputy')
      await assert.rejects(deputy.team.addRole({ name: 'x', features: TEAM_PRESET_ROLES[0]!.features, switches: [...TEAM_SWITCHES] }), /只有店主/)
      await assert.rejects(deputy.team.patchMember(deputy.id, { dailyPoints: 5 }), /不能改自己/)
      await assert.rejects(deputy.team.patchMember(second.id, { status: 'disabled' }), /只有店主能改/)
      await assert.rejects(deputy.team.patchMember(second.id, { password: PASSWORD }), /只有店主能改/)
      await assert.rejects(deputy.team.patchMember(ids.editor!.id, { roleId: 'deputy' }), /只能由店主设置/)
      await assert.rejects(deputy.team.patchMember(ownerId, { status: 'disabled' }), /不存在/)
      await deputy.team.patchMember(ids.editor!.id, { dailyPoints: 50 })
      // 店主收窄副管理员以后：给不出自己没有的，也不能靠重设密码拿到别人更大的权限
      const deputyRole = TEAM_PRESET_ROLES[0]!
      const shop = { key: 'tiktok:1', name: '一店' }
      await owner.team.saveRole('deputy', { features: deputyRole.features, switches: deputyRole.switches.filter((item) => item !== 'editAds') })
      await owner.team.patchMember(deputy.id, { shops: [shop], dailyPoints: 40 })
      await assert.rejects(deputy.team.patchMember(ids.editor!.id, { roleId: 'advertiser' }), /权限比你的多|只能分配|每日点数/)
      await assert.rejects(deputy.team.patchMember(ids.advertiser!.id, { password: PASSWORD }), /权限比你的多/)
      const input = { name: 'n', account: 'new1@example.com', password: PASSWORD, roleId: 'editor' }
      await assert.rejects(deputy.team.addMember({ ...input, shops: null, dailyPoints: 10 }), /自己能看的店铺/)
      await assert.rejects(deputy.team.addMember({ ...input, shops: [{ key: 'tiktok:2', name: '二店' }], dailyPoints: 10 }), /自己能看的店铺/)
      await assert.rejects(deputy.team.addMember({ ...input, shops: [shop], dailyPoints: null }), /不能超过你自己/)
      await assert.rejects(deputy.team.addMember({ ...input, shops: [shop], dailyPoints: 10, roleId: 'advertiser' }), /权限比你的多/)
      await deputy.team.addMember({ ...input, shops: [shop], dailyPoints: 10 })
      await deputy.team.patchMember(ids.advertiser!.id, { status: 'disabled' })
      await assert.rejects(deputy.team.patchMember(ids.advertiser!.id, { status: 'active' }), /权限比你的多/)
      await owner.team.patchMember(ids.advertiser!.id, { status: 'active' })
      await owner.team.removeRole('deputy')
      await owner.team.patchMember(deputy.id, { shops: null, dailyPoints: null })
    })

    await step('名额：停用的不占；默认值看公开配置；总后台能改', async () => {
      const used = (await owner.team.overview()).seats.used
      app.repo.updateUser(ownerId, { teamSeats: used }, Date.now())
      const input = { name: 'n', account: 'new2@example.com', password: PASSWORD, roleId: 'editor', shops: null, dailyPoints: null }
      await assert.rejects(owner.team.addMember(input), /名额已满/)
      await owner.team.patchMember(ids.finance!.id, { status: 'disabled' })
      app.repo.updateUser(ownerId, { teamSeats: used }, Date.now())
      const both = await Promise.allSettled([owner.team.addMember(input), owner.team.addMember({ ...input, account: 'new3@example.com' })])
      assert.equal(both.filter((item) => item.status === 'fulfilled').length, 1, '同时加两个也不会超')
      await assert.rejects(owner.team.patchMember(ids.finance!.id, { status: 'active' }), /名额已满/)
      app.repo.updateUser(ownerId, { teamSeats: null }, Date.now())
      app.repo.upsertConfig({ key: 'team.defaultSeats', value: 30, scope: 'public', description: '', updatedBy: null, now: Date.now() })
      assert.equal((await owner.team.overview()).seats.total, 30)
      await owner.team.patchMember(ids.finance!.id, { status: 'active' })
      const boss = await app.service.createUser({ account: 'root@example.com', password: PASSWORD, role: 'super_admin' })
      const detail = await app.service.admin.patchUser({ user: boss, ip: '' }, ownerId, { teamSeats: 25 })
      assert.equal(detail.user.teamSeats, 25)
      await assert.rejects(app.service.admin.patchUser({ user: boss, ip: '' }, ids.editor!.id, { role: 'admin' }), /成员账号/)
    })

    // 店主电脑上的发布任务
    const tasks = [
      { id: 't1', state: 'ready', sourceVideoPath: 'D:/a.mp4', connectionUid: 'u1', connectionName: 'lumee.vn', videoTitle: '新款耳环', productTitle: '珍珠耳环', updatedAt: 1 },
      { id: 't2', state: 'ready', sourceVideoPath: 'D:/b.mp4', connectionUid: 'u1', connectionName: 'lumee.vn', videoTitle: '第二条', updatedAt: 1 },
    ] as any[]
    const answer = async (call: any) => {
      if (call.method === 'listTasks') return tasks.map((task) => ({ ...task, contentStamp: `${task.videoTitle}|${task.connectionUid}|${task.sourceVideoPath}`, contentShops: [{ key: 'tiktok:1', name: '一店' }] }))
      if (call.method === 'submit') {
        await new Promise((resolve) => setTimeout(resolve, 100))
        return call.args[0].map((id: string) => Object.assign(tasks.find((task) => task.id === id), { state: 'published' }))
      }
      if (call.method === 'updateTask') throw new Error('改不了：token=abc123secret 失效')
      return { ok: true, method: call.method }
    }
    const stopOld = desktop(owner, answer, false)
    await online(owner)

    await step('电脑代办：按规则拦、带上是谁；旧版电脑不接要过滤的', async () => {
      calls.length = 0
      await ids.operator!.relay.call('tiktokPublisher', 'photoShots', [])
      assert.equal(calls[0].actor.memberId, ids.operator!.id)
      await owner.relay.call('tiktokPublisher', 'photoShots', [])
      assert.equal('actor' in calls[1], false, '店主自己操作时和以前一样')
      await assert.rejects(ids.editor!.relay.call('tiktokPublisher', 'submit', [['t1']]), (error: any) => error.status === 403 && reasonOf(error) === 'team_denied' && error.details.requestable === true)
      await assert.rejects(ids.operator!.relay.call('tiktokPublisher', 'saveCredential', [{ apiKey: 'x' }]), /只有店主/)
      await assert.rejects(ids.operator!.relay.call('tiktokPublisher', 'noSuchThing', []), /没有对成员开放/)
      await assert.rejects(ids.creatorCare!.relay.call('tiktokPublisher', 'listTasks', []), /需要店主开通/)
      assert.equal(calls.length, 2, '被拦的不会到电脑上')
      // 直接测排队：要过滤的只给新版电脑
      const { createRelay } = await import('../services/cloud/src/relay')
      const relay = createRelay()
      const access = (await ids.operator!.me()).team!.access!
      const old = relay.next('o', 1000)
      await assert.rejects(relay.call('o', { ns: 'tiktokPublisher', method: 'listTasks', args: [] }, { member: access, scoped: true }), (error: any) => /要更新/.test(error.message))
      const fresh = relay.next('o', 1000, true)
      const pending = relay.call('o', { ns: 'tiktokPublisher', method: 'listTasks', args: [] }, { member: access, scoped: true })
      const [call] = (await fresh).calls
      assert.equal((await old).calls.length, 0)
      assert.equal(call!.actor!.name, access.name)
      relay.result('o', { id: call!.id, ok: true, result: 1 })
      assert.deepEqual(await pending, { result: 1 })
      const waitingOld = relay.next('o', 1000)
      const again = relay.call('o', { ns: 'tiktokPublisher', method: 'listTasks', args: [] }, { member: access, scoped: true })
      assert.equal((await waitingOld).calls.length, 0, '旧版在等也不给它')
      const [second] = (await relay.next('o', 1000, true)).calls
      relay.result('o', { id: second!.id, ok: true, result: 2 })
      assert.deepEqual(await again, { result: 2 })
    })
    stopOld()
    await new Promise((resolve) => setTimeout(resolve, 1200))
    desktop(owner, answer)
    await online(owner)

    await step('操作记录：成功、被拦、失败都有，不带密钥；补记不信客户端的文字', async () => {
      await ids.operator!.relay.call('tiktokPublisher', 'removeTask', ['zzz'])
      await assert.rejects(ids.operator!.relay.call('tiktokPublisher', 'updateTask', ['t1', { videoTitle: 'x' }]))
      const all = await owner.team.logs({ memberId: ids.operator!.id })
      const failed = all.items.find((item) => item.result === 'failed')!
      assert.match(failed.reason, /改不了/)
      assert.ok(!JSON.stringify(all).includes('abc123secret'))
      assert.ok(all.items.some((item) => item.result === 'ok' && item.action === '删除发布任务'))
      const denied = await owner.team.logs({ result: 'denied', memberId: ids.editor!.id })
      assert.ok(denied.items.some((item) => item.action === '提交视频发布' && item.kind === 'publish'))
      assert.equal(denied.total, denied.counts.denied)
      assert.equal(denied.counts.all, denied.counts.ok + denied.counts.denied + denied.counts.failed)
      const before = (await owner.team.logs({ memberId: ids.operator!.id })).total
      const pc = session()
      pc.state.token = (await pc.login({ account: 'operator@example.com', password: NEXT, client: 'desktop', machineId: 'pc-operator', teamGuard: 1 })).sessionToken
      await pc.activateDevice({ machineId: 'pc-operator', deviceName: 'PC', platform: 'win32', appVersion: '1', teamGuard: 1 })
      await raw(pc, 'POST', '/api/v1/team/logs', { entries: [
        { channel: 'plugin:tiktokPublisher:removeTask', result: 'ok', at: Date.now(), action: '假的', memberName: '别人' },
        { channel: 'plugin:tiktokPublisher:listTasks', result: 'ok', at: Date.now() },
        { channel: 'no:such', result: 'ok', at: Date.now() },
      ] })
      const after = await owner.team.logs({ memberId: ids.operator!.id })
      assert.equal(after.total, before + 1)
      assert.ok(!JSON.stringify(after).includes('假的') && !JSON.stringify(after).includes('别人'))
      const text = JSON.stringify(describeArgs([{ shopKey: 's1', password: 'p@ss', cookie: 'sid=1', skus: [{ name: '银色', from: 100, to: 90 }] }]))
      assert.ok(/银色 改前/.test(text) && !/p@ss|sid=1/.test(text))
      assert.equal(scrubSecrets('Cookie: a=b; c=d 过期').includes('a=b'), false)
      assert.equal(scrubSecrets('Authorization: Bearer abcdefg').includes('abcdefg'), false)
    })

    await step('提交给店主批：内容变了拒绝，同时批两次只执行一次，不能批自己的', async () => {
      const editor = ids.editor!
      await assert.rejects(editor.team.submitRequest({ ns: 'tiktokPublisher', method: 'removeTask', args: ['t1'] }), /不能提交/)
      await assert.rejects(ids.creatorCare!.team.submitRequest({ ns: 'tiktokPublisher', method: 'submit', args: [['t1']] }), /看不到/)
      await assert.rejects(editor.team.submitRequest({ ns: 'tiktokPublisher', method: 'submit', args: [['gone']] }), /已经被删除/)
      const { request } = await editor.team.submitRequest({ ns: 'tiktokPublisher', method: 'submit', args: [['t1']] })
      assert.deepEqual([request.status, request.summary], ['waiting', '发布：新款耳环'])
      assert.equal((await editor.team.submitRequest({ ns: 'tiktokPublisher', method: 'submit', args: [['t1']] })).request.id, request.id, '重复点不会变成两条')
      assert.equal((await ids.operator!.team.requests()).requests.length, 0, '没有「批准」的看不到别人的')
      await assert.rejects(ids.operator!.team.decideRequest(request.id, true), /批准/)
      await assert.rejects(editor.team.decideRequest(request.id, true), /自己提交/)
      await assert.rejects(rival.team.decideRequest(request.id, true), /不存在/)

      tasks[0].videoTitle = '换了标题'
      calls.length = 0
      await assert.rejects(owner.team.decideRequest(request.id, true), /重新提交/)
      assert.equal((await owner.team.requests('failed')).requests[0]!.id, request.id)
      assert.ok(!calls.some((call) => call.method === 'submit'))

      const again = (await editor.team.submitRequest({ ns: 'tiktokPublisher', method: 'submit', args: [['t1']] })).request
      const results = await Promise.allSettled([owner.team.decideRequest(again.id, true), ids.deputy!.team.decideRequest(again.id, true), owner.team.decideRequest(again.id, false)])
      assert.equal(results.filter((item) => item.status === 'fulfilled').length, 1)
      const submits = calls.filter((call) => call.method === 'submit')
      const decided = (await owner.team.requests()).requests.find((item) => item.id === again.id)!
      assert.equal(submits.length, decided.status === 'approved' ? 1 : 0)
      assert.ok(submits.every((call) => !call.actor), '以店主身份执行')

      tasks[1].state = 'ready'
      const second = (await editor.team.submitRequest({ ns: 'tiktokPublisher', method: 'submit', args: [['t2']] })).request
      assert.equal((await ids.deputy!.team.decideRequest(second.id, true)).request.status, 'approved', '有批准 + 对外发布的成员能批')
      await assert.rejects(owner.team.decideRequest(second.id, true), /已经处理过/)
      assert.ok((await owner.team.logs({ memberId: editor.id, result: 'ok' })).items.some((item) => item.details.some((detail) => detail.label === '批准人')))

      Object.assign(tasks[1], { state: 'ready', videoTitle: '第三条' })
      const late = (await editor.team.submitRequest({ ns: 'tiktokPublisher', method: 'submit', args: [['t2']] })).request
      clock = 8 * 24 * 3600_000
      await assert.rejects(owner.team.decideRequest(late.id, true), /过期|处理过/)
      clock = 0
    })

    await step('限定店铺：没接好过滤的直接拒绝', async () => {
      await owner.team.patchMember(ids.advertiser!.id, { shops: [{ key: 'tiktok:1', name: '一店' }] })
      // 前面停用过一次，要重新登录
      ids.advertiser!.state.token = (await ids.advertiser!.login({ account: 'advertiser@example.com', password: NEXT, client: 'web' })).sessionToken
      const pulled = await ids.advertiser!.sync.pull(0)
      assert.ok(!pulled.changes.some((item) => ['business-digest', 'gmv-digest'].includes(item.collection)))
      await assert.rejects(ids.advertiser!.relay.call('contentHub', 'aiManagerState', []), (error: any) => error.status === 403)
    })

    await step('AI 店长摘要里的飞书地址和密钥，成员怎么读都拿不到', async () => {
      const alarm = { webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/HOOKID', secret: 'FEISHUSECRET', dailyHour: 9, tzOffsetMinutes: -480 }
      await owner.sync.push([{ collection: 'ai-manager-digest', id: 'current', updatedAt: Date.now(), deleted: false, data: { at: 1, cards: [{ id: 'k1' }], alarm } }] as any)
      const leaks = (value: unknown) => /HOOKID|FEISHUSECRET/.test(JSON.stringify(value))
      for (const id of ['deputy', 'editor']) {
        assert.equal(leaks(await ids[id]!.sync.pull(0)), false, id)
        assert.equal(leaks((await raw(ids[id]!, 'GET', '/api/v1/sync/changes?since=0&collections=ai-manager-digest')).json), false, id)
        assert.equal((await raw(ids[id]!, 'POST', '/api/v1/sync/push', { changes: [{ collection: 'ai-manager-digest', id: 'current', updatedAt: 1, data: {} }] })).status, 403)
      }
      // 就算以后规则放开，返回前也去掉了；存着的和店主读到的不变
      const opened = app.sync.pull(ownerId, { since: 0, collections: 'ai-manager-digest' }, () => true)
      assert.deepEqual(opened.changes.map((item) => item.data), [{ at: 1, cards: [{ id: 'k1' }] }])
      assert.deepEqual(((await owner.sync.pull(0, ['ai-manager-digest'])).changes[0]!.data as any).alarm, alarm)
    })

    await step('重设密码：旧会话下线、再次要求改密码；店主停用则成员也进不来；记录留 180 天', async () => {
      await owner.team.patchMember(ids.operator!.id, { password: 'password-789' })
      assert.equal((await raw(ids.operator!, 'GET', '/api/v1/me')).status, 401)
      ids.operator!.state.token = (await ids.operator!.login({ account: 'operator@example.com', password: 'password-789', client: 'web' })).sessionToken
      assert.equal((await raw(ids.operator!, 'GET', '/api/v1/sync/changes')).json.details.reason, 'password_change_required')
      app.repo.updateUser(ownerId, { status: 'disabled' }, Date.now())
      const out = await raw(ids.editor!, 'GET', '/api/v1/me')
      assert.deepEqual([out.status, out.json.code], [403, 'ACCOUNT_DISABLED'])
      await assert.rejects(session().login({ account: 'editor@example.com', password: NEXT, client: 'web' }), /店主账号已停用/)
      app.repo.updateUser(ownerId, { status: 'active' }, Date.now())
      assert.equal((await raw(ids.editor!, 'GET', '/api/v1/me')).status, 200)
      clock = 181 * 24 * 3600_000
      app.service.team.sweep()
      clock = 0
      assert.equal(Number((app.db.prepare('SELECT COUNT(*) AS n FROM team_logs').get() as any).n), 0)
    })
    console.log('team cloud smoke: ok')
  } finally {
    stopDesktops = true
    await app.close()
  }
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error)
  process.exit(1)
})
