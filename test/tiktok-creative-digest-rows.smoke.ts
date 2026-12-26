/** 经营摘要取 tk创意室任务：没变化不重读；新建、修改、删除、素材迁移后内容和直接读一样 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'vg-creative-digest-'))
  const dataDir = join(root, 'data')
  configureAppPathRuntime({ dataDir, userDataDir: dataDir })
  await mkdir(join(dataDir, 'db'), { recursive: true })
  const { tiktokCreativeStudioRepo: repo } = await import('../src/main/modules/tiktok-creative-studio/repo')
  const { tiktokCreativeStudioService: service } = await import('../src/main/modules/tiktok-creative-studio/service')
  const { backgroundRecordStore } = await import('../src/main/lib/backgroundRecordStore')
  const { buildBusinessDigest, DEFAULT_BUSINESS_SOURCES } = await import('../src/main/modules/cloud-sync/businessBridge')

  const list = repo.list.bind(repo)
  let reads = 0
  repo.list = async () => {
    reads += 1
    return await list()
  }
  const digest = async (creative: any) => JSON.stringify((await buildBusinessDigest({ creative }, 1)).creative)
  async function check(label: string, expectedReads: number) {
    const before = reads
    const quick = await digest(DEFAULT_BUSINESS_SOURCES.creative)
    assert.equal(reads - before, expectedReads, `${label}: reads`)
    assert.equal(quick, await digest(() => service.listSummary()), label)
  }

  const image = join(root, 'outside.png')
  await writeFile(image, 'png')
  const shot = { shotId: 's1', shotIndex: 0, imagePath: image, prompt: 'p', durationSec: 5, status: 'pending', logs: [], sourceType: 'reference_image' }
  await check('empty', 1)
  const task = await repo.create({ productName: '耳环', status: 'running', shots: [shot] } as never)
  await check('created', 1)
  await check('unchanged', 0)
  await check('unchanged again', 0)
  await repo.upsert({ ...task, status: 'failed', lastError: '出错', shots: [{ ...task.shots[0]!, status: 'failed' }] } as never)
  await check('changed', 1)
  const second = await repo.create({ productName: '手链', status: 'completed', shots: [{ ...shot, status: 'completed' }] } as never)
  await check('second task', 1)
  // 启动时的素材迁移绕过 upsert 直接写库，也要算变过
  await backgroundRecordStore.upsert('tiktok-creative-studio-tasks', { ...second, shots: [{ ...shot, status: 'failed' }] } as never)
  assert.equal((await repo.migrateExternalAssets()).migrated, 1)
  await check('after asset migration', 1)
  await repo.remove(second.id)
  await check('removed', 1)

  // 读的过程中有写入：这次的结果不能被当成最新的留下来
  const slow = DEFAULT_BUSINESS_SOURCES.creative!()
  await Promise.all([slow, repo.upsert({ ...task, productName: '改名' } as never)])
  assert.equal((await service.listDigestRows()).find((row) => row.id === task.id)!.productName, '改名')

  await backgroundRecordStore.close()
  await rm(root, { recursive: true, force: true }).catch(() => undefined)
  console.log('tiktok creative digest rows smoke ok')
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
