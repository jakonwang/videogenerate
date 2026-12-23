/** 投放后台线程：闲够了关掉还内存，再用自动重开；正在干活时不关 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { configureGmvMaxAuthRuntime } from '../src/main/modules/tiktok-gmv-max/authStore'
import { gmvMaxWorkerClient as client, setGmvWorkerIdleForTest } from '../src/main/modules/tiktok-gmv-max/workerClient'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function main() {
  const dir = mkdtempSync(join(tmpdir(), 'gmv-idle-'))
  mkdirSync(join(dir, 'db'))
  configureAppPathRuntime({ userDataDir: dir, dataDir: dir })
  configureGmvMaxAuthRuntime({ encryptionAvailable: () => false, read: async () => ({}) as never, write: async () => undefined, remove: async () => undefined })
  setGmvWorkerIdleForTest(400)
  try {
    // 开线程本身就要一秒多，比闲置时限久：没干完不会被关
    const first = await client.call<unknown>('getAlerts')
    assert.equal(client.running(), true)
    await sleep(900)
    assert.equal(client.running(), false, '闲够了就关')
    assert.deepEqual(await client.call('getAlerts'), first, '再用自动重开')
    // 刚关掉就来活：旧线程退出不能把新活当失败
    await sleep(410)
    const [a, b] = await Promise.all([client.call('getAlerts'), client.call<{ creativeVideos: unknown[]; instances: number }>('getMixCreatives')])
    assert.deepEqual([a, b.creativeVideos.length, b.instances], [first, 0, 0])
  } finally {
    await client.close()
    await sleep(200)
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  }
  console.log('gmv-max-worker-idle smoke ok')
}
main().catch((error) => { console.error(error); process.exit(1) })
