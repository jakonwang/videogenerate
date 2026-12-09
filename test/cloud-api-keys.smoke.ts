/**
 * 服务器对接 API Key 冒烟测试：真实 HTTP 服务 + 假视频平台。
 * 覆盖：用登录会话创建 / 列出 / 删除 Key；Key 只返回一次、只存哈希；
 * Key 能上传图片、建图生视频任务、查任务、下载结果；Key 不能管 Key、不能进后台、不能调白名单外的接口；
 * 删除后、账号停用后立即失效；别人的任务查不到。
 * 运行：npx tsx test/cloud-api-keys.smoke.ts
 */
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { createCloudApp } from '../services/cloud/src/app'
import { MANAGED_SETTINGS_KEY } from '../services/cloud/src/service'
import { createCloudClient } from '../src/shared/cloud/client'
import { createDefaultManagedSettings } from '../src/shared/cloud/managedSettings'

const PNG = Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==', 'base64'), Buffer.from([9])])
const MP4 = Buffer.from('0000001866747970', 'hex')

async function main() {
  const dir = mkdtempSync(join(tmpdir(), 'vg-cloud-apikey-'))
  const keyPath = join(dir, 'ent.pem')
  writeFileSync(keyPath, generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString())
  const seen: Record<string, any> = {}
  const app = createCloudApp(
    { dataDir: dir, dbPath: join(dir, 'cloud.sqlite'), entitlementPrivateKeyPath: keyPath, allowRegistration: true, mockPay: true, aiPerDay: 50, publicBaseUrl: 'PLACEHOLDER' },
    {
      generationProviders: {
        generateVideo: async (input) => {
          seen.video = { durationSec: input.durationSec, aspectRatio: input.aspectRatio }
          const outputPath = join(input.outDir, 'result.mp4')
          writeFileSync(outputPath, MP4)
          return { outputPath } as any
        },
      },
    },
  )
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  // 视频平台要从云端对外地址下载首帧图
  ;(app.config as any).publicBaseUrl = base
  const call = async (token: string, method: string, path: string, body?: unknown, contentType = 'application/json') => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': contentType } : {}) },
      body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body),
    })
    const type = res.headers.get('content-type') || ''
    return { status: res.status, json: type.includes('json') ? ((await res.json()) as any) : null, bytes: type.includes('json') ? null : Buffer.from(await res.arrayBuffer()) }
  }

  try {
    const settings = createDefaultManagedSettings()
    settings.enabled = true
    settings.platforms.ai666 = { apiKey: 'sk-ve', baseUrl: 'https://ve.example.com' }
    settings.capabilities.video = { platform: 'ai666', model: 'veo_3_1-fast' }
    app.repo.upsertConfig({ key: MANAGED_SETTINGS_KEY, value: settings, scope: 'private', description: '', updatedBy: null, now: Date.now() })

    const makeUser = async (name: string) => {
      let token = ''
      const client = createCloudClient({ getBaseUrl: () => base, getToken: () => token })
      await client.register({ account: `${name}@example.com`, password: 'password-123' })
      token = (await client.login({ account: `${name}@example.com`, password: 'password-123', client: 'web' })).sessionToken
      const plans = await client.listPlans()
      const order = await client.createOrder({ planCode: plans.plans[0].code, channel: 'mock' })
      await client.mockPay(order.order.orderNo)
      return token
    }
    const alice = await makeUser('alice')
    const bob = await makeUser('bob')

    // 创建：明文只给一次，列表里只有前缀
    const created = await call(alice, 'POST', '/api/v1/me/api-keys', { name: 'Lumee' })
    assert.equal(created.status, 200, JSON.stringify(created.json))
    const secret: string = created.json.secret
    assert.match(secret, /^kmk_[A-Za-z0-9_-]{40,}$/)
    assert.equal(created.json.key.name, 'Lumee')
    const listed = await call(alice, 'GET', '/api/v1/me/api-keys')
    assert.equal(listed.json.keys.length, 1)
    assert.ok(secret.startsWith(listed.json.keys[0].prefix))
    assert.ok(!JSON.stringify(listed.json).includes(secret), '列表不能带明文')
    const stored = app.db.prepare('SELECT key_hash FROM api_keys').get() as { key_hash: string }
    assert.notEqual(stored.key_hash, secret)

    // Key 能做的：看账号、传图、图生视频、查任务、下载结果
    assert.equal((await call(secret, 'GET', '/api/v1/me')).status, 200)
    const upload = await call(secret, 'PUT', '/api/v1/files', PNG, 'image/png')
    assert.equal(upload.status, 200, JSON.stringify(upload.json))
    const job = await call(secret, 'POST', '/api/v1/ai/jobs', { kind: 'video', prompt: 'slow orbit around the ring', imageFileIds: [upload.json.fileId], aspectRatio: '9:16', durationSec: 5, purpose: 'lumee-social' })
    assert.equal(job.status, 200, JSON.stringify(job.json))
    await app.generation.idle()
    const done = await call(secret, 'GET', `/api/v1/ai/jobs/${job.json.job.id}`)
    assert.equal(done.json.job.status, 'succeeded', JSON.stringify(done.json))
    assert.deepEqual(seen.video, { durationSec: 5, aspectRatio: '9:16' })
    const file = await call(secret, 'GET', `/api/v1/files/${done.json.job.outputFileId}`)
    assert.equal(file.status, 200)
    assert.deepEqual(file.bytes, MP4)
    // 用 Key 建的任务，登录会话也看得到（同一个账号）
    assert.equal((await call(alice, 'GET', `/api/v1/ai/jobs/${job.json.job.id}`)).status, 200)
    // 别人查不到
    assert.equal((await call(bob, 'GET', `/api/v1/ai/jobs/${job.json.job.id}`)).status, 404)

    // Key 不能做的
    assert.equal((await call(secret, 'GET', '/api/v1/me/api-keys')).status, 403, 'Key 不能管 Key')
    assert.equal((await call(secret, 'POST', '/api/v1/me/api-keys', { name: 'x' })).status, 403)
    assert.equal((await call(secret, 'POST', '/api/v1/me/password', { oldPassword: 'password-123', newPassword: 'password-456' })).status, 403)
    assert.equal((await call(secret, 'POST', '/api/v1/sync/push', {})).status, 403)
    assert.equal((await call(secret, 'POST', '/api/v1/relay/call', { ns: 'tasks', method: 'list' })).status, 403)
    assert.equal((await call(secret, 'GET', '/api/v1/admin/users')).status, 403)
    assert.equal((await call('kmk_not-a-real-key', 'GET', '/api/v1/me')).status, 401)

    // 别人删不掉我的 Key
    const keyId = created.json.key.id
    assert.equal((await call(bob, 'DELETE', `/api/v1/me/api-keys/${keyId}`)).status, 404)
    assert.equal((await call(secret, 'GET', '/api/v1/me')).status, 200)

    // 账号停用后立即失效
    app.db.prepare("UPDATE users SET status = 'disabled' WHERE account = 'alice@example.com'").run()
    assert.equal((await call(secret, 'GET', '/api/v1/me')).status, 403)
    app.db.prepare("UPDATE users SET status = 'active' WHERE account = 'alice@example.com'").run()

    // 删除后立即失效
    assert.equal((await call(alice, 'DELETE', `/api/v1/me/api-keys/${keyId}`)).status, 200)
    assert.equal((await call(secret, 'GET', '/api/v1/me')).status, 401)
    assert.equal((await call(alice, 'GET', '/api/v1/me/api-keys')).json.keys.length, 0)

    console.log('cloud-api-keys smoke ok')
  } finally {
    app.server.close()
    app.db.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
