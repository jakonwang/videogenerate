/**
 * 单条片子看图花费的上限：到 1 万积分先停下来等用户，付过钱的照样查完；点「再做一次」重新算，软件自己接着做的不重新算。
 * 全是本机假的，不联网、不花钱。运行：npm test -- viral-shoot-look-cap
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'viral-look-cap-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')

async function main() {
  const shared = await import('../src/shared/viralShoot')
  const { noteChatSpend } = await import('../src/main/modules/clone/chatModels')
  const { viralShootService: service, setViralShootTestDependencies, resetViralShootForTest } = await import('../src/main/modules/viral-shoot/service')
  const video = join(root, 'r.mp4')
  const photo = join(root, 'p.jpg')
  writeFileSync(video, 'x')
  writeFileSync(photo, 'x')
  /** gpt-6.2-sol 每百万字读 18000 积分 */
  const spend = (credits: number) => noteChatSpend('gpt-6.2-sol', 'test', JSON.stringify({ usage: { prompt_tokens: Math.ceil((credits * 1e6) / 18_000), completion_tokens: 0 } }), 1)
  const log = { draws: 0, subs: 0, checks: 0 }
  type Over = { image?: () => unknown; video?: () => unknown }
  const setup = (over: Over) => {
    Object.assign(log, { draws: 0, subs: 0, checks: 0 })
    setViralShootTestDependencies({ listProducts: async () => [{ id: 'p', name: 'A-1', type: 'earring', images: [] }] as never, engine: {
      readyProduct: async (product: any) => ({ product, photoSmall: false }), productFiles: async () => [photo], checkCaptions: async (input: any) => ({ ok: true, captions: input.captions, reason: '' }), rewriteCaptions: async () => ['a'],
      readCard: async () => ({ suitable: true, reason: '', summary: '', person: 'p', room: 'r', captions: ['a'], shots: [{ id: 's1', startSec: 0, endSec: 3, frameSec: 1, action: 'touch', setup: 1, framing: 'f', motion: '', faceVisible: false }] }),
      productKit: async () => ({ images: [photo], design: 'd', mm: 10 }),
      makeImage: async (input: any) => {
        if (!input.pay.take()) throw Object.assign(new Error('不许花钱'), { maybePaid: false, noPay: true })
        log.draws += 1
        writeFileSync(input.outPath, 'i')
        return { tooBig: false, images: 1 }
      },
      checkImage: async () => (log.checks += 1, over.image?.() ?? { ok: true, reason: '', bottom: 0.5 }),
      videoModels: async () => ['m'], submitVideo: async () => `t${(log.subs += 1)}`, queryVideo: async () => ({ status: 'succeeded', url: 'u' }), download: async (_: string, path: string) => writeFileSync(path, 'v'),
      checkVideo: async () => over.video?.() ?? { same: true, confidence: 0.9, reason: '' },
      compose: async (input: any) => writeFileSync(input.outPath, 'f'), checkFinal: async () => [], clipSeconds: async () => 5,
    } as never })
  }
  const ended = async (id: string) => {
    for (let i = 0; i < 1500; i += 1) {
      const job = (await service.list()).find((item) => item.id === id)!
      if (!['analyzing', 'running'].includes(job.status)) return job
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    throw new Error('等太久')
  }
  const go = async (over: Over) => (setup(over), ended((await service.create({ referencePath: video, productId: 'p', autoStart: true })).id))
  const again = async (id: string, over: Over, input?: Parameters<typeof service.retry>[1]) => (setup(over), await service.retry(id, input), ended(id))
  const CAP = shared.LOOK_CREDITS_MAX
  const badImage = { ok: false, reason: 'bad' }
  const badVideo = { same: false, confidence: 0.9, reason: '款式变了', goodUntilSec: 1 }

  // 平常的片子：花多少记多少，不拦
  let job = await go({ image: () => void spend(3000) })
  assert.deepEqual([job.status, job.looked, log.subs], ['done', 3000, 1], job.error)

  // 图一直不合格：花到上限就不再画
  job = await go({ image: () => (spend(CAP), badImage) })
  assert.deepEqual([job.status, log.draws, log.subs, job.error], ['failed', 1, 0, shared.LOOK_BUDGET_OUT])
  assert.equal(shared.isFirstImageFailure(job.error), false, '不是款式的错')
  // 不是你点的不让接着花；软件自己接着做的，钱接着算
  await assert.rejects(service.retry(job.id, { notYou: true }), /你自己点/)
  job = await again(job.id, {}, { auto: true })
  assert.deepEqual([job.status, log.draws, job.looked], ['failed', 0, CAP])
  // 你点「再做一次」：重新算，做得完
  job = await again(job.id, { image: () => void spend(100) })
  assert.deepEqual([job.status, job.looked, log.subs], ['done', 100, 1], job.error)

  // 图合格了、钱也到顶：不出视频；再做一次用同一张图接着拍
  job = await go({ image: () => void spend(CAP) })
  assert.deepEqual([job.status, log.subs, job.error], ['failed', 0, shared.LOOK_BUDGET_OUT])
  job = await again(job.id, {})
  assert.deepEqual([job.status, log.draws, log.subs], ['done', 0, 1], job.error)

  // 视频不合格、钱到顶：不再补拍
  job = await go({ video: () => (spend(CAP), badVideo) })
  assert.deepEqual([job.status, log.subs, job.error], ['failed', 1, shared.LOOK_BUDGET_OUT])

  // 最后一次检查才超、片子是好的：照常做完，不算没做成
  job = await go({ video: () => void spend(CAP * 2) })
  assert.deepEqual([job.status, job.error, log.subs], ['done', undefined, 1])

  // 做到一半关了软件：花过的接着算
  setup({ image: () => badImage })
  const { id } = await service.create({ referencePath: video, productId: 'p', autoStart: true })
  await ended(id)
  const { viralJobStore } = await import('../src/main/modules/viral-shoot/jobStore')
  const saved = (await viralJobStore.read()).get(id)!
  Object.assign(saved, { status: 'running', error: undefined, looked: CAP, images: {} })
  await viralJobStore.save(saved)
  resetViralShootForTest()
  setup({})
  await service.list()
  job = await ended(id)
  assert.deepEqual([job.status, log.draws, job.error], ['failed', 0, shared.LOOK_BUDGET_OUT])
  console.log('viral-shoot-look-cap ok')
}

main().then(() => { rmSync(root, { recursive: true, force: true }); process.exit(0) }, (error) => { console.error(error); process.exit(1) })
