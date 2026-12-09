/**
 * 发布接口（服务器对接）冒烟测试：真实云端 + 电脑代办 worker，电脑端发布中心的处理函数是假的。
 * 覆盖：电脑不在线；只列 GeeLark 云手机账号；云端视频交给电脑（下载到本地再建草稿）并提交；
 * 定时太近改成马上发；只能发 GeeLark 账号、只能用云端文件 id；查状态只返回问的那几条；Key 仍不能调电脑代办本身。
 * 运行：npx tsx test/cloud-publish-api.smoke.ts
 */
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'

const root = mkdtempSync(join(tmpdir(), 'vg-publish-api-'))
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'desktop')

async function main() {
  const { createCloudApp } = await import('../services/cloud/src/app')
  const { createCloudClient } = await import('../src/shared/cloud/client')
  const worker = await import('../src/main/modules/cloud-sync/relayWorker')

  const keyPath = join(root, 'ent.pem')
  writeFileSync(keyPath, generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString())
  const app = createCloudApp({ dataDir: join(root, 'cloud'), dbPath: join(root, 'cloud', 'cloud.sqlite'), entitlementPrivateKeyPath: keyPath, allowRegistration: true, mockPay: true })
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  const call = async (token: string, method: string, path: string, body?: unknown, contentType = 'application/json') => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': contentType } : {}) },
      body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body),
    })
    return { status: res.status, json: (await res.json()) as any }
  }

  try {
    let desktopToken = ''
    const desktop = createCloudClient({ getBaseUrl: () => base, getToken: () => desktopToken })
    await desktop.register({ account: 'pub@example.com', password: 'password-123' })
    desktopToken = (await desktop.login({ account: 'pub@example.com', password: 'password-123', client: 'desktop', machineId: 'pc' })).sessionToken
    const plans = await desktop.listPlans()
    await desktop.mockPay((await desktop.createOrder({ planCode: plans.plans[0].code, channel: 'mock' })).order.orderNo)
    const key = (await desktop.createApiKey('lumee')).secret
    assert.ok(key.startsWith('kmk_'))

    // Computer offline: no accounts, posting says so
    assert.deepEqual((await call(key, 'GET', '/api/v1/publish/accounts')).json, { ok: true, online: false, accounts: [] })
    const upload = await call(key, 'PUT', '/api/v1/files', Buffer.from('0000001866747970', 'hex'), 'video/mp4')
    assert.equal(upload.status, 200, JSON.stringify(upload.json))
    const fileId = upload.json.fileId
    const offline = await call(key, 'POST', '/api/v1/publish/posts', { fileId, accountUid: 'geelark:p1:tiktok', caption: 'Hi' })
    assert.equal(offline.status, 503)
    assert.match(offline.json.error, /电脑端不在线/)

    // The computer: fake publish center
    const drafts: any[] = []
    const downloaded: string[] = []
    worker.setCloudFileDownloaderForTest(async (id, name) => {
      downloaded.push(`${id}/${name}`)
      return join(root, 'desktop', name)
    })
    worker.registerRelayHandlerForTest('plugin:tiktokPublisher:connections', async () => [
      { uid: 'creatok-shop-1', name: 'Shop account' },
      { uid: 'geelark:p1:tiktok', name: '☁ Phone 1 · TikTok', channel: 'geelark', platform: 'tiktok', phoneId: 'p1', group: 'US' },
      { uid: 'geelark:p1:instagram', name: '☁ Phone 1 · Instagram', channel: 'geelark', platform: 'instagram', phoneId: 'p1' },
    ])
    worker.registerRelayHandlerForTest('plugin:tiktokPublisher:createDraftsFromPaths', async (_e, input: any) => {
      const task = { id: `t${drafts.length + 1}`, sourceVideoPath: input.paths[0], state: 'draft', ...input.defaults }
      drafts.push(task)
      return [task]
    })
    worker.registerRelayHandlerForTest('plugin:tiktokPublisher:submit', async (_e, ids: string[]) => ids.map((id) => Object.assign(drafts.find((d) => d.id === id), { state: 'scheduled', remoteJobId: 'gl-1' })))
    worker.registerRelayHandlerForTest('plugin:tiktokPublisher:refresh', async () => {
      drafts[0].state = 'published'
      drafts[0].geelarkShareLink = 'https://www.tiktok.com/@shop/video/1'
      return [...drafts, { id: 'someone-else', state: 'failed', error: { message: 'x' } }]
    })
    worker.setRelayClientSource(async () => desktop.relay)
    worker.startRelayWorker()
    await new Promise((resolve) => setTimeout(resolve, 300))

    const accounts = await call(key, 'GET', '/api/v1/publish/accounts')
    assert.equal(accounts.json.online, true)
    assert.deepEqual(accounts.json.accounts, [
      { uid: 'geelark:p1:tiktok', name: '☁ Phone 1 · TikTok', platform: 'tiktok', group: 'US' },
      { uid: 'geelark:p1:instagram', name: '☁ Phone 1 · Instagram', platform: 'instagram' },
    ], 'only GeeLark phones: CreatOK needs a TikTok Shop product')

    // Post now: the cloud video is downloaded on the computer, then drafted and submitted
    const posted = await call(key, 'POST', '/api/v1/publish/posts', { fileId, fileName: 'hoops.mp4', accountUid: 'geelark:p1:tiktok', caption: 'Gold hoops\n\n#hoops', scheduleAt: new Date(Date.now() + 60_000).toISOString(), sourceRef: 'lumee:7' })
    assert.equal(posted.status, 200, JSON.stringify(posted.json))
    assert.deepEqual(posted.json.post, { id: 't1', state: 'scheduled' })
    assert.deepEqual(downloaded, [`${fileId}/hoops.mp4`])
    assert.equal(drafts[0].sourceVideoPath, join(root, 'desktop', 'hoops.mp4'))
    assert.equal(drafts[0].connectionUid, 'geelark:p1:tiktok')
    assert.equal(drafts[0].videoTitle, 'Gold hoops\n\n#hoops')
    assert.equal(drafts[0].scheduleAt, undefined, 'a time under 3 minutes away posts now')
    assert.equal(drafts[0].aiGenerated, true)

    // Scheduled later: GeeLark keeps the time
    const later = new Date(Date.now() + 3600_000).toISOString()
    const scheduled = await call(key, 'POST', '/api/v1/publish/posts', { fileId, accountUid: 'geelark:p1:instagram', caption: 'Later', scheduleAt: later })
    assert.equal(scheduled.json.post.scheduleAt, later)

    // Refused: other account kinds, local paths, empty caption
    for (const body of [
      { fileId, accountUid: 'creatok-shop-1', caption: 'x' },
      { fileId: '../../etc/passwd', accountUid: 'geelark:p1:tiktok', caption: 'x' },
      { fileId: 'C:\\Users\\a.mp4', accountUid: 'geelark:p1:tiktok', caption: 'x' },
      { fileId, accountUid: 'geelark:p1:tiktok', caption: '  ' },
      { fileId, accountUid: 'geelark:p1:tiktok', caption: 'x', scheduleAt: 'tomorrow' },
    ]) assert.equal((await call(key, 'POST', '/api/v1/publish/posts', body)).status, 400, JSON.stringify(body))
    assert.equal(drafts.length, 2)

    // Status: only the posts asked for
    const status = await call(key, 'GET', '/api/v1/publish/posts?ids=t1,t2')
    assert.deepEqual(status.json.posts, [
      { id: 't1', state: 'published', link: 'https://www.tiktok.com/@shop/video/1' },
      { id: 't2', state: 'scheduled', scheduleAt: later },
    ])

    // The key still can't drive the computer directly
    assert.equal((await call(key, 'POST', '/api/v1/relay/call', { ns: 'tiktokPublisher', method: 'saveCredential', args: ['x'] })).status, 403)
    worker.stopRelayWorker()
    console.log('cloud publish api smoke ok')
  } finally {
    app.server.close()
    app.db.close()
  }
}

main().then(() => process.exit(0), (error) => {
  console.error(error)
  process.exit(1)
})
