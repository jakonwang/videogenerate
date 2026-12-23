/** 真走 startViralVariant：参考下不下来时，只有店长自己做的能换一条本机已有的；点过同意的不换 */
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'

async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'reference-swap-'))
  configureAppPathRuntime({ dataDir: root })
  const [{ startViralVariant }, { productsRepo }, { viralShootService }, { aiManager }, creative, daily] = await Promise.all([
    import('../src/main/modules/ai-manager/viralWork'), import('../src/main/modules/products/repo'), import('../src/main/modules/viral-shoot/service'),
    import('../src/main/modules/ai-manager/service'), import('../src/main/modules/content-hub/creativeVideo'), import('../src/main/modules/ai-manager/dailyProduction'),
  ])
  const [wanted, other] = ['7700000000000000001', '7700000000000000002']
  const file = path.join(root, 'have.mp4')
  await writeFile(file, 'x')
  const created: Array<{ referencePath: string; sourceRef?: string }> = []
  productsRepo.list = (async () => [{ id: 'p', name: '耳环 A-1', type: 'earring' }]) as never
  viralShootService.create = (async (input: { referencePath: string; sourceRef?: string }) => { created.push(input); return { id: 'job' } }) as never
  const settings = await aiManager.settings()
  aiManager.settings = (async () => ({ ...settings, production: { ...settings.production, kinds: { ...settings.production.kinds, earring: { ...settings.production.kinds.earring, enabled: true } } } })) as never
  daily.dailyProduction.referencesOf = (async () => [{ creativeId: other, productId: 'p', kind: 'earring', source: 'ad', orders: 9, roi: 3, why: '' }]) as never
  creative.setCreativeVideoTestDependencies({
    handleFor: () => '',
    downloaded: async (id) => (id === other ? { videoId: id, status: 'completed', localVideoPath: file } as never : null),
    importShareUrls: (async () => ({ ok: false, items: [], errors: [{ shareUrl: '', message: '视频已删除' }] })) as never,
  })
  const proposal = { productId: 'p', creativeId: wanted } as never
  await assert.rejects(startViralVariant(proposal, { maySwap: false }), /参考视频没下载下来：视频已删除/)
  assert.equal(created.length, 0, '没有开工，也没换别的')
  const started = await startViralVariant(proposal, { maySwap: true })
  assert.match(started!.note!, /换了一条/)
  assert.deepEqual(created.map((item) => [item.referencePath, item.sourceRef]), [[file, `creative-ad:${other}`]])
  console.log('ai-manager reference swap smoke ok')
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
