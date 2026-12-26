/** 授权文件瘦身：去掉接口说明、先留原件、解不开的不动；同时写两条不互相盖掉 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import Module from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => Buffer.from(`v1${value}`),
  decryptString: (value: Buffer) => { const text = value.toString(); if (!text.startsWith('v1')) throw new Error('bad'); return text.slice(2) },
}
const load = (Module as any)._load
;(Module as any)._load = function (id: string, ...rest: unknown[]) { return id === 'electron' ? { safeStorage } : load.call(this, id, ...rest) }

async function main() {
  const { configureAppPathRuntime } = await import('../src/main/lib/paths')
  const { gmvMaxAuthStore: store, resetGmvMaxAuthSlimForTest, slimGmvMaxSecrets } = await import('../src/main/modules/tiktok-gmv-max/authStore')
  const dir = mkdtempSync(join(tmpdir(), 'gmv-auth-'))
  mkdirSync(join(dir, 'db'))
  configureAppPathRuntime({ userDataDir: dir, dataDir: dir })
  const file = join(dir, 'db', 'tiktok-gmv-max-auth.json')
  const seal = (value: unknown) => safeStorage.encryptString(JSON.stringify(value)).toString('base64')
  const toolSchemas = { a: 'x'.repeat(500_000) }
  const own = { authorizationServerUrl: 'https://login.example', resourceMetadataUrl: 'https://meta.example' }
  try {
    const original = JSON.stringify({ entries: [
      { connectionId: 'a', encryptedPayload: seal({ tokens: { access_token: 'A' }, clientInformation: { client_id: 'c' }, discoveryState: { toolSchemas, capabilities: {}, discoveredAt: 1 } }), updatedAt: 1 },
      { connectionId: 'b', encryptedPayload: seal({ tokens: { access_token: 'B' }, discoveryState: { ...own, toolSchemas } }), updatedAt: 2 },
      { connectionId: 'other-pc', encryptedPayload: 'bm9wZQ==', updatedAt: 3 },
    ] })
    writeFileSync(file, original)
    assert.deepEqual(await store.read('a'), { tokens: { access_token: 'A' }, clientInformation: { client_id: 'c' } })
    assert.deepEqual(await store.read('b'), { tokens: { access_token: 'B' }, discoveryState: own }, '登录组件自己的内容要留着')
    await assert.rejects(store.read('other-pc'))
    assert.ok(statSync(file).size < 5000)
    assert.equal(readFileSync(`${file}.before-slim.bak`, 'utf8'), original)
    const saved = JSON.parse(readFileSync(file, 'utf8')).entries
    assert.deepEqual(saved.map((item: any) => [item.connectionId, item.updatedAt]), [['a', 1], ['b', 2], ['other-pc', 3]])
    assert.equal(saved[2].encryptedPayload, 'bm9wZQ==')

    // 同时写：以前各读各的旧文件再写回，后写的会盖掉先写的
    await Promise.all(Array.from({ length: 8 }, (_, index) => store.write(`n${index}`, { tokens: { access_token: `T${index}` }, discoveryState: { toolSchemas } })))
    for (let index = 0; index < 8; index += 1) assert.deepEqual(await store.read(`n${index}`), { tokens: { access_token: `T${index}` } })
    assert.deepEqual((await store.read('a')).tokens, { access_token: 'A' })
    await store.remove('n0')
    assert.deepEqual(await store.read('n0'), {})

    // 已经瘦过的，下次启动不再写，也不动原件
    const before = statSync(file).mtimeMs
    resetGmvMaxAuthSlimForTest()
    await store.read('a')
    assert.equal(statSync(file).mtimeMs, before)
    const plain = { tokens: { access_token: 'x' }, discoveryState: own }
    assert.equal(slimGmvMaxSecrets(plain), plain)
    assert.ok(existsSync(`${file}.before-slim.bak`))
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  }
  console.log('gmv-auth-slim smoke ok')
}
main().catch((error) => { console.error(error); process.exit(1) })
