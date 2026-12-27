/**
 * 「提交给店主批」整条路：真云端 + 真的电脑代办 + 真的发布中心，只有平台那一头是假的（不会真发）。
 */
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import Module from 'node:module'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'vg-team-approval-'))
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')
process.env.VIDEOGENERATE_USER_DATA_DIR = join(root, 'user')
const ipcMain = { handle() {}, on() {} }
const electron = { app: { getPath: () => root, getAppPath: () => process.cwd(), isPackaged: false, getVersion: () => '9.9.9', on() {}, whenReady: async () => undefined }, ipcMain, BrowserWindow: { getAllWindows: () => [] }, safeStorage: { isEncryptionAvailable: () => false } }
const load = (Module as any)._load
;(Module as any)._load = function (id: string, ...rest: unknown[]) { return id === 'electron' ? electron : load.call(this, id, ...rest) }

async function main() {
  const { createCloudApp } = await import('../services/cloud/src/app')
  const { createCloudClient } = await import('../src/shared/cloud/client')
  const relayWorker = await import('../src/main/modules/cloud-sync/relayWorker')
  const { creatokPublisherService: publisher, setPublisherTestClient } = await import('../src/main/modules/tiktok-publisher/service')
  const { creatokPublisherRepo: repo } = await import('../src/main/modules/tiktok-publisher/repo')
  const { configureAppPathRuntime, getAppPaths } = await import('../src/main/lib/paths')
  configureAppPathRuntime({ dataDir: join(root, 'data'), userDataDir: root })
  mkdirSync(getAppPaths().dbDir, { recursive: true })

  const keyPath = join(root, 'key.pem')
  writeFileSync(keyPath, generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString())
  const app = createCloudApp({ dataDir: join(root, 'cloud'), dbPath: join(root, 'cloud', 'c.sqlite'), entitlementPrivateKeyPath: keyPath, allowRegistration: true, mockPay: true } as never)
  await new Promise<void>((done) => app.server.listen(0, '127.0.0.1', done))
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  const signIn = async (account: string, password: string, next?: string) => {
    let token = ''
    const client = createCloudClient({ getBaseUrl: () => base, getToken: () => token })
    token = (await client.login({ account, password, client: 'web' } as never)).sessionToken
    if (next) await client.changePassword(password, next)
    return client
  }
  try {
    await createCloudClient({ getBaseUrl: () => base, getToken: () => '' }).register({ account: 'boss@example.com', password: 'password-123' })
    const owner = await signIn('boss@example.com', 'password-123')
    await owner.mockPay((await owner.createOrder({ planCode: (await owner.listPlans()).plans[0]!.code, channel: 'mock' } as never)).order.orderNo)
    const operator = (await owner.team.overview()).roles.find((role) => role.id === 'operator')!
    const { role } = await owner.team.addRole({ name: '要店主批', features: operator.features, switches: operator.switches.filter((item) => item !== 'publishOut') })
    await owner.team.addMember({ name: '小王', account: 'wang@example.com', password: 'password-111', roleId: role.id, shops: null, dailyPoints: null })
    const member = await signIn('wang@example.com', 'password-111', 'password-222')

    // 店主电脑：真的发布中心接在真的代办上；平台那头只记次数
    let sent = 0
    setPublisherTestClient({ asset: async () => ({ data: { asset: { object_key: 'k', file_size: 1, file_name: 'v.mp4', content_type: 'video/mp4' } } }), prepareVideo: async () => ({ file_id: 'f' }), submit: async () => { sent += 1; return { job_id: `j${sent}` } } } as never)
    relayWorker.registerRelayHandler('plugin:tiktokPublisher:listTasks', () => publisher.listTasks())
    relayWorker.registerRelayHandler('plugin:tiktokPublisher:submit', (_event, ids) => publisher.submit(ids as string[]))
    relayWorker.registerRelayHandler('plugin:tiktokPublisher:updateTask', (_event, id, patch) => publisher.updateTask(id as string, patch as never))
    relayWorker.setRelayClientSource(async () => owner.relay)
    relayWorker.startRelayWorker()

    const draft = async (id: string) => {
      const file = join(root, `${id}.mp4`); writeFileSync(file, 'video')
      await repo.upsert({ id, sourceVideoPath: file, connectionUid: 'u1', productId: '1', productTitle: '耳环', videoTitle: `标题-${id}`, scheduleAt: new Date(Date.now() + 3_600_000).toISOString(), operationId: id, idempotencyKey: id, state: 'draft', createdAt: Date.now(), updatedAt: Date.now() } as never)
      return file
    }
    const state = async (id: string) => (await repo.get(id))?.state
    const call = (args: unknown[]) => ({ ns: 'tiktokPublisher', method: 'submit', args })

    let check: () => unknown = () => ({ items: [] })
    relayWorker.registerRelayHandler('plugin:tiktokPublisher:submitCheck', () => check())
    const warning = (request: { details: Array<{ label: string; value: string }> }) => request.details.find((line) => line.label === '检查')?.value

    // 直接发：被拦，一条也没出去
    await draft('a')
    await assert.rejects(member.relay.call('tiktokPublisher', 'submit', [['a']]), /对外发布/)
    assert.deepEqual([sent, await state('a')], [0, 'draft'])

    // 提交 → 店主批准 → 真的执行一次；同时点两下也只有一次
    const { request } = await member.team.submitRequest(call([['a']]))
    assert.equal(request.status, 'waiting')
    assert.match(request.summary, /标题-a/)
    assert.equal(warning(request), undefined)
    await assert.rejects(member.team.decideRequest(request.id, true))
    assert.deepEqual((await owner.team.requests('waiting')).requests.map((item) => item.id), [request.id])
    const both = await Promise.allSettled([owner.team.decideRequest(request.id, true), owner.team.decideRequest(request.id, true)])
    assert.ok(both.some((item) => item.status === 'fulfilled'), JSON.stringify(both))
    assert.equal(sent, 1)
    assert.notEqual(await state('a'), 'draft')
    assert.equal((await member.team.requests()).requests.find((item) => item.id === request.id)?.status, 'approved')

    // 提交后视频文件原地换掉：批准也不发
    const file = await draft('b')
    const swapped = (await member.team.submitRequest(call([['b']]))).request
    writeFileSync(file, 'another video')
    const swapResult = await owner.team.decideRequest(swapped.id, true).then((value) => value.request.status, (error) => String(error.message))
    assert.match(swapResult, /内容已改|内容改过/)
    assert.deepEqual([sent, await state('b')], [1, 'draft'])

    // 提交后改标题：也不发
    await draft('c')
    const edited = (await member.team.submitRequest(call([['c']]))).request
    await member.relay.call('tiktokPublisher', 'updateTask', ['c', { videoTitle: '换了标题' }])
    await owner.team.decideRequest(edited.id, true).catch(() => undefined)
    assert.deepEqual([sent, await state('c')], [1, 'draft'])

    // 退回：带原因，不发
    await draft('d')
    const back = (await member.team.submitRequest(call([['d']]))).request
    await owner.team.decideRequest(back.id, false, '标题太长')
    const seen = (await member.team.requests()).requests.find((item) => item.id === back.id)!
    assert.deepEqual([seen.status, seen.reason, sent, await state('d')], ['rejected', '标题太长', 1, 'draft'])

    // 店主电脑查到的问题写给批的人看；发过的提交不了
    await draft('e')
    check = () => ({ items: [{ id: 'e', reasons: [{ key: 'copy' }] }] })
    assert.match(warning((await member.team.submitRequest(call([['e']]))).request) || '', /1 条可能重复/)
    await draft('f')
    check = () => { throw new Error('坏了') }
    assert.match(warning((await member.team.submitRequest(call([['f']]))).request) || '', /没查出/)
    await draft('g')
    check = () => ({ items: [{ id: 'g', reasons: [], blocked: { key: 'sent' } }] })
    await assert.rejects(member.team.submitRequest(call([['g']])), /已经发过/)
    check = () => ({ items: [] })

    // 店主自己发：不用批
    await owner.relay.call('tiktokPublisher', 'submit', [['d']])
    assert.equal(sent, 2)
    console.log('team-approval ok')
  } finally {
    relayWorker.stopRelayWorker()
    app.server.closeAllConnections?.(); app.server.close()
    try { rmSync(root, { recursive: true, force: true }) } catch { /* 数据库还开着，测试工具会收 */ }
  }
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
