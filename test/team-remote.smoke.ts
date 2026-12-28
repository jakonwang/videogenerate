/**
 * 成员的电脑端看店铺、商品、达人、投放：真起云端，店主电脑用同一套 relayWorker 执行，成员用真的 runMemberIpc。
 * 两台电脑在一个进程里，靠不同的文件夹和各自的令牌分开。
 */
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'vg-team-remote-'))
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'owner-data')
process.env.VIDEOGENERATE_USER_DATA_DIR = join(root, 'owner-user')
const PASSWORD = 'password-123'

async function main() {
  const { createCloudApp } = await import('../services/cloud/src/app')
  const { createCloudClient } = await import('../src/shared/cloud/client')
  const { createTeamRemote } = await import('../src/main/lib/teamRemote')
  const { runMemberIpc } = await import('../src/main/lib/teamIpc')
  const worker = await import('../src/main/modules/cloud-sync/relayWorker')
  const { publishLocalMedia } = await import('../src/main/modules/cloud-sync/relayMedia')

  const keys = generateKeyPairSync('ed25519')
  writeFileSync(join(root, 'ent.pem'), keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString())
  const cloudDir = join(root, 'cloud')
  const app = createCloudApp({ dataDir: cloudDir, dbPath: join(cloudDir, 'cloud.sqlite'), entitlementPrivateKeyPath: join(root, 'ent.pem'), allowRegistration: true, mockPay: true }, { genLogThumbnailer: null })
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  const session = () => {
    const state = { token: '' }
    return Object.assign(createCloudClient({ getBaseUrl: () => base, getToken: () => state.token }), { state })
  }
  try {
    const owner = session()
    owner.state.token = (await owner.register({ account: 'boss@example.com', password: PASSWORD })).sessionToken
    const plan = (await owner.listPlans()).plans[0]!
    await owner.mockPay((await owner.createOrder({ planCode: plan.code, channel: 'mock' })).order.orderNo)
    const { member } = await owner.team.addMember({ name: '小南', account: 'nan@example.com', password: PASSWORD, roleId: 'operator', shops: null, dailyPoints: null })
    const staff = session()
    const first = await staff.login({ account: 'nan@example.com', password: PASSWORD, client: 'desktop', machineId: 'pc-2', deviceName: 'pc-2', platform: 'win32-x64', appVersion: '9.9.9', teamGuard: 1 } as never)
    staff.state.token = first.sessionToken
    const changed = await staff.changePassword(PASSWORD, 'password-456') as { sessionToken?: string }
    if (changed?.sessionToken) staff.state.token = changed.sessionToken
    const access = (await staff.me()).team!.access!
    assert.equal(access.memberId, member.id)

    /* ---------------- 店主的电脑 */
    const ownerFiles = join(root, 'owner-data', 'pics')
    mkdirSync(ownerFiles, { recursive: true })
    const picture = join(ownerFiles, 'only-on-owner.png')
    writeFileSync(picture, 'owner-picture')
    const sheet = join(ownerFiles, 'export.xlsx')
    writeFileSync(sheet, 'sheet')
    const seen: Array<{ channel: string; args: any[] }> = []
    const serve = (channel: string, run: (...args: any[]) => unknown) => worker.registerRelayHandlerForTest(channel, (_event, ...args: any[]) => { seen.push({ channel, args }); return run(...args) })
    serve('plugin:sellerInventory:listShops', () => [{ shopKey: 's1', name: '越南一店', region: 'VN', state: {} }])
    serve('plugin:sellerInventory:getProgress', () => [])
    serve('plugin:tiktokCreatorHub:listShops', () => [{ id: 's1', name: '越南一店', region: 'VN' }])
    serve('storeProducts:list', () => ({ rows: [], total: 0 }))
    serve('listingDrafts:addImages', (input) => ({ got: input.paths }))
    serve('productLaunch:create', (input) => ({ got: input.items }))
    serve('productCodes:archive', () => ({ productId: 'owner-9', created: false, image: true }))
    serve('productCodes:board', () => ({ items: [{ code: 'A-1', productId: 'c1' }, { code: 'A-2', productId: 'not-here' }, { code: 'A-3' }] }))
    serve('products:cloudIdOf', (id) => (Array.isArray(id) ? id.map((item) => (item === 'owner-1' ? 'c1' : item)) : 'c9'))
    const tasks: any[] = []
    serve('plugin:tiktokPublisher:createDraftsFromPaths', (input) => input.paths.map((path: string) => {
      if (readFileSync(path, 'utf8') === 'broken') throw new Error('坏的')
      const task = { id: `t${tasks.length + 1}`, state: 'draft', sourceVideoPath: path, ...input.defaults, ...(input.defaults?.localProductId ? { localProductId: 'owner-1' } : {}) }
      tasks.push(task)
      return task
    }))
    serve('plugin:tiktokPublisher:listTasks', () => tasks)
    serve('plugin:tiktokPublisher:updateTask', (id, patch) => Object.assign(tasks.find((task) => task.id === id), patch))
    serve('plugin:tiktokPublisher:connections', () => [{ uid: 'u1', name: '一号' }])
    serve('plugin:liveAccounts:overview', () => ({ accounts: [{ id: 'l1' }], rooms: [] }))
    serve('contentHub:insights', () => ({ topProducts: [{ productId: 'owner-1', productName: '款' }] }))
    serve('contentHub:overview', () => ({ productRoi: { 'owner-1': 2 }, signals: [{ route: '/products/owner-1' }] }))
    serve('contentHub:latestBriefs', () => ({ daily: { id: 'b1' }, weekly: null, settings: { feishu: { secret: 'hush' } } }))
    serve('productWatermark:listTemplates', () => [{ id: 'owner-template' }])
    serve('storeEdits:exportSheetFile', () => ({ count: 1, name: '商品.xlsx', path: sheet }))
    serve('plugin:sellerInventory:getDashboard', () => { throw new Error('店铺没登录') })
    serve('relayMedia:publish', (input) => publishLocalMedia({
      roots: () => [join(root, 'owner-data')], upload: async (body, mime) => await owner.sync.uploadFile(new Uint8Array(body), mime),
      readFile: async (path) => readFileSync(path), imageThumb: async () => null, videoPoster: async () => null,
    }, input))
    worker.setCloudFileDownloaderForTest(async (fileId, name) => {
      const path = join(root, 'owner-data', 'web-files', name)
      mkdirSync(join(path, '..'), { recursive: true })
      writeFileSync(path, Buffer.from(await (await owner.sync.downloadFile(fileId)).arrayBuffer()))
      return path
    })

    /* ---------------- 成员的电脑 */
    const mine = join(root, 'staff')
    mkdirSync(mine, { recursive: true })
    const upload = join(mine, 'new.jpg')
    writeFileSync(upload, 'staff-picture')
    let who: string | null = access.memberId
    let saveTo: string | null = join(mine, 'saved.xlsx')
    const remote = createTeamRemote({
      memberId: () => who, cacheDir: () => join(mine, 'cache'),
      call: async (ns, method, args, target) => await staff.relay.call(ns, method, args, target),
      upload: async (body, mime) => await staff.sync.uploadFile(body, mime),
      download: async (id) => new Uint8Array(await (await staff.sync.downloadFile(id)).arrayBuffer()),
      pickFile: async () => null, pickFolder: async () => null, savePath: async () => saveTo, openFolder: () => undefined,
      productToCloud: async (id) => (id === 'mine-1' ? 'c1' : id), productFromCloud: async (id) => (id === 'c1' ? 'mine-1' : id === 'c9' ? 'mine-9' : id),
      stateDir: () => join(mine, 'db'),
      describeDraft: async (path, defaults) => (path.includes('story') ? { ...defaults, sourceRef: 'story:1', videoTitle: '剧情' } : defaults),
      creativeShot: async ({ shotId }) => ({ path: join(mine, `${shotId}.mp4`), productId: 'mine-1' }),
      hasProduct: async (id) => ['mine-1', 'mine-9'].includes(id),
    })
    const logs: any[] = []
    const local: string[] = []
    const ipc = (channel: string, ...args: unknown[]) => runMemberIpc({
      access, channel, args, log: (row) => logs.push(row), scope: async () => ({ runScoped: async (_a, _n, _m, input, invoke) => await invoke(...input) }),
      run: async (next) => { const ready = await remote.localArgs(channel, next); local.push(channel); return ready }, remote: (name, input) => remote.handle({}, name, input),
    }) as Promise<any>

    // 店主电脑没开：说清楚原因，不显示成「没有店铺」
    await assert.rejects(ipc('plugin:sellerInventory:listShops'), /店主的电脑不在线/)
    console.log('  ✓ 店主电脑不在线：报错说清楚')

    worker.setRelayClientSource(async () => owner.relay)
    worker.startRelayWorker()
    for (let i = 0; i < 100 && !(await staff.relay.status()).online; i += 1) await new Promise((resolve) => setTimeout(resolve, 50))

    assert.equal((await ipc('plugin:sellerInventory:listShops'))[0].name, '越南一店')
    assert.equal((await ipc('plugin:tiktokCreatorHub:listShops'))[0].id, 's1')
    assert.deepEqual(await ipc('storeProducts:list', {}), { rows: [], total: 0 })
    assert.deepEqual(local, [], '一次都没在成员自己的电脑上读')
    console.log('  ✓ 店铺、达人、商品读的是店主电脑')

    const before = seen.length
    await Promise.all([ipc('plugin:sellerInventory:getProgress'), ipc('plugin:sellerInventory:getProgress')])
    assert.equal(seen.length, before + 1, '进度共用一次')

    const calls = seen.length
    await assert.rejects(ipc('plugin:tiktokCreatorHub:outreachCreate', {}), /需要店主开通/)
    await assert.rejects(ipc('plugin:sellerInventory:getRealProfit', {}))
    await assert.rejects(ipc('plugin:tiktokCreatorHub:importCookies', {}))
    assert.equal(seen.length, calls, '没权限的到不了店主电脑')
    console.log('  ✓ 没权限的照样拦')

    // 成员电脑上的图先传过去；店主电脑上的路径原样带回
    const added = await ipc('listingDrafts:addImages', { id: 'd1', paths: [upload, picture.replace('pics', 'gone')] })
    assert.equal(readFileSync(added.got[0], 'utf8'), 'staff-picture')
    assert.ok(added.got[0].startsWith(join(root, 'owner-data')))
    assert.equal(added.got[1], picture.replace('pics', 'gone'))
    const launch = await ipc('productLaunch:create', { markets: [], options: {}, items: [{ source: 'library', productId: 'mine-1' }, { source: 'upload', imagePath: upload }] })
    assert.equal(launch.got[0].productId, 'c1', '换成云端商品编号')
    assert.equal(readFileSync(launch.got[1].imagePath, 'utf8'), 'staff-picture')
    console.log('  ✓ 成员选的图和款式能带过去')

    // 图片在店主电脑上：取来显示、另存
    const cached = await remote.ownerFile(picture)
    assert.equal(readFileSync(cached, 'utf8'), 'owner-picture')
    assert.ok(cached.startsWith(mine))
    await assert.rejects(remote.ownerFile(join(root, 'ent.png')), /数据目录/)
    const [saved] = await remote.localArgs('fs:saveFileAs', [{ sourcePath: join(ownerFiles, 'only-on-owner.png').replace(/\.png$/, '.png') }]) as any[]
    assert.ok(existsSync(saved.sourcePath))
    console.log('  ✓ 店主电脑上的图片能显示')

    const board = await ipc('productCodes:board')
    assert.deepEqual(board.items.map((item: any) => item.productId), ['mine-1', undefined, undefined])
    assert.equal((await ipc('productCodes:archive', 'A-1')).productId, 'mine-9')
    assert.equal((await ipc('productWatermark:listTemplates', { ownerComputer: true }))[0].id, 'owner-template')
    await ipc('productWatermark:listTemplates')
    assert.deepEqual(local, ['productWatermark:listTemplates'], '水印页面还是用本机的')
    console.log('  ✓ 款式编号、水印模板对得上')

    /* ---------------- 视频发布：视频在成员电脑，任务在店主电脑 */
    for (const name of ['a', 'story', 'shot', 'bad']) writeFileSync(join(mine, `${name}.mp4`), name === 'bad' ? 'broken' : `video-${name}`)
    const P = 'plugin:tiktokPublisher:'
    const [draft] = await ipc(`${P}createDraftsFromPaths`, { paths: [join(mine, 'a.mp4')], defaults: { videoTitle: '标题', localProductId: 'mine-1' } })
    assert.equal(readFileSync(tasks[0].sourceVideoPath, 'utf8'), 'video-a')
    assert.ok(tasks[0].sourceVideoPath.startsWith(join(root, 'owner-data')), '店主电脑拿到自己的一份')
    assert.equal(seen.filter((item) => item.channel.endsWith('createDraftsFromPaths')).at(-1)!.args[0].defaults.localProductId, 'c1', '款式带的是云端编号')
    assert.equal(draft.sourceVideoPath, join(mine, 'a.mp4'), '成员这边看到的还是自己的原片')
    assert.equal(draft.localProductId, 'mine-1')
    await ipc(`${P}createDraftsFromPaths`, { paths: [join(mine, 'story.mp4')] })
    assert.equal(tasks[1].sourceRef, 'story:1', '剧情创意的来源在成员电脑上认')
    const [shot] = await ipc(`${P}createDrafts`, { items: [{ taskId: 'job-1', shotId: 'shot' }], defaults: { videoTitle: 'x' } })
    assert.equal(shot.sourceShotId, 'shot', '记得是哪条成片，发过的才不会再列出来')
    const listed = await ipc(`${P}listTasks`)
    assert.deepEqual(listed.map((task: any) => task.id), ['t1', 't2', 't3'])
    assert.equal(listed[2].sourceTaskId, 'job-1')
    assert.equal((await ipc(`${P}updateTask`, 't1', { localProductId: 'mine-1', videoTitle: '新' })).localProductId === 'owner-1', false)
    assert.equal((await ipc(`${P}connections`))[0].name, '一号')
    // 一起来的几条排队做；建到一半失败要说清楚已经有几条
    await assert.rejects(ipc(`${P}createDraftsFromPaths`, { paths: [join(mine, 'a.mp4'), join(mine, 'bad.mp4')] }), /前 1 条已经建好.*坏的/)
    assert.equal((await remote.publisher()!.createDraftsFromPaths({ paths: [join(mine, 'a.mp4')] })).length, 1, '失败过一次后面的照常')
    // 重开软件还认得；原片删了就用店主电脑上的
    rmSync(join(mine, 'a.mp4'))
    assert.equal((await ipc(`${P}listTasks`))[0].sourceVideoPath, tasks[0].sourceVideoPath)
    assert.ok(existsSync(join(mine, 'db', 'team-sent-videos.json')))
    await assert.rejects(ipc(`${P}saveCredential`, 'k'))
    assert.ok(!local.some((name) => name.startsWith(P)), '发布任务一条都没留在成员电脑')
    console.log('  ✓ 视频发布：草稿建在店主电脑')

    assert.equal((await ipc('plugin:liveAccounts:overview', {})).accounts[0].id, 'l1')
    await assert.rejects(ipc('plugin:liveAccounts:importCookies', {}))
    await assert.rejects(ipc('contentHub:insights', 7), /成本和利润/)
    const boss: any = { ...access, features: { ...access.features, business: 'edit' }, switches: [...access.switches, 'seeProfit'] }
    await owner.team.saveRole('operator', { features: boss.features, switches: boss.switches } as never)
    const asManager = (channel: string, ...args: unknown[]) => runMemberIpc({ access: boss, channel, args, log: () => undefined, run: async () => { throw new Error('不该在本机读') }, scope: async () => { throw new Error('不该') }, remote: (name, input) => remote.handle({}, name, input) }) as Promise<any>
    assert.equal((await asManager('contentHub:insights', 7)).topProducts[0].productId, 'mine-1')
    assert.deepEqual(await asManager('contentHub:overview', 7), { productRoi: { 'mine-1': 2 }, signals: [{ route: '/products/mine-1' }] })
    assert.deepEqual(await asManager('contentHub:latestBriefs'), { daily: { id: 'b1' }, weekly: null }, '飞书密钥不给成员')
    console.log('  ✓ 直播账号、经营数据')

    // 没有「导出和删除」：导出表格不行
    await assert.rejects(ipc('storeEdits:exportSheet', {}), /导出和删除/)
    assert.equal(existsSync(saveTo), false)

    // 店主电脑报的错原样给成员；云端已经记过，本机不重复记
    logs.length = 0
    await assert.rejects(ipc('plugin:sellerInventory:getDashboard', {}), /店铺没登录/)
    assert.deepEqual(logs, [])
    const history = JSON.stringify(await owner.team.logs({}))
    assert.equal(history.split('新建一键上新').length - 1, 1, '云端记了一次')

    // 等结果时换了人
    const pending = ipc('plugin:sellerInventory:listShops')
    who = 'other'
    await assert.rejects(pending, /换了账号/)
    who = access.memberId

    // 停用后马上不行
    await owner.team.patchMember(member.id, { status: 'disabled' } as never)
    await assert.rejects(ipc('plugin:sellerInventory:listShops'))
    console.log('  ✓ 出错、换人、停用')
    console.log('team-remote smoke ok')
  } finally {
    worker.stopRelayWorker()
    app.server.closeAllConnections?.()
    app.server.close()
  }
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
