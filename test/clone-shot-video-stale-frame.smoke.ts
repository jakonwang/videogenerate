import assert from 'node:assert/strict'
import { mkdir, mkdtemp, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'

/** 点「重新生成视频」：上次那条还没拿到、什么都没变才接着等；首帧、要求、模型变过，或者拿不到了，就重新出。平台全是假的 */
async function main() {
  const root = await mkdtemp(join(tmpdir(), 'vg-shot-video-stale-'))
  process.env.VIDEOGENERATE_USER_DATA_DIR = root
  process.env.VIDEOGENERATE_DATA_DIR = join(root, '.videogenerate')
  await mkdir(join(process.env.VIDEOGENERATE_DATA_DIR, 'db'), { recursive: true })
  const { cloneRepo } = await import('../src/main/modules/clone/repo')
  const { cloneService } = await import('../src/main/modules/clone/service')
  const paint = async (name: string, background: string) => {
    const path = join(root, name)
    await sharp({ create: { width: 720, height: 1280, channels: 3, background } }).png().toFile(path)
    return path
  }
  const frame = await paint('first_frame.png', '#a87')
  const other = await paint('redrawn.png', '#578')
  const hub = (model: string) => ({ enabled: true, baseUrl: 'http://hub.test', apiKey: 'fake', videoProvider: 'gaorui', videoEndpointStyle: 'openai_video', imageToVideoModel: model, referenceVideoModel: model, startEndVideoModel: model })
  const useModel = (model: string) => cloneRepo.setCredentials({ videoProviderPrimary: 'apifox_hub', videoApifoxHubProfile: 'gaorui', apifoxHubProfile: 'gaorui', gaoruiHub: hub(model), qiniuAccessKey: 'fake', qiniuSecretKey: 'fake', qiniuBucket: 'b', qiniuDomain: 'http://qiniu.test' } as any)
  await useModel('veo_3_1-fl')

  let submits = 0
  let answer: () => Response = () => new Response('{}')
  const running = () => new Response(JSON.stringify({ status: 'running' }), { status: 200 })
  globalThis.fetch = (async (url: any, init?: any) => {
    const at = String(url)
    if (at.includes('hub.test') && init?.method === 'POST') { submits += 1; return new Response(JSON.stringify({ id: `task_${submits}`, status: 'queued' }), { status: 200 }) }
    if (at.includes('hub.test')) return answer()
    if (at.includes('cdn.test')) return new Response('', { status: 404 })
    return new Response(JSON.stringify({ key: 'k' }), { status: 200 })
  }) as any
  answer = running

  const id = 'stale'
  const make = () => cloneRepo.upsertProject({
    id, createdAt: Date.now(), updatedAt: Date.now(), title: id, archived: false, status: 'ready', runMode: 'rewrite', locale: 'zh-CN', strength: 'medium', referenceVideoPath: 'C:\\temp\\ref.mp4', referenceVideoName: 'ref.mp4',
    blueprint: { shots: [{ id: 'shot_1', index: 0, status: 'ready', durationSec: 5, scriptText: 'a', gptFirstFramePath: frame, generatedFirstFramePath: frame, gptFrameConfirmed: true, productIdentityText: 'gold hoop', productMainImage: frame, productReferenceImagePaths: [frame] }] },
    shotVideoOutputs: [], aiTasks: [], reviewDecisions: {}, sessions: [], modelIdentityPacks: [], defaultGenerationPolicy: { qualityProfile: 'high', variantStrength: 'medium' },
    policy: { qualityPriority: 'high', fallbackChain: ['seedance'], concurrency: 4, retries: 2, qualityGate: { enabled: true } },
  } as any)
  const output = async () => (await cloneRepo.getProject(id))!.shotVideoOutputs![0]!
  const again = () => cloneService.regenerateShotVideo({ cloneProjectId: id, shotId: 'shot_1' } as any)
  const change = async (patch: Record<string, unknown>) => {
    const project = (await cloneRepo.getProject(id))!
    await cloneRepo.upsertProject({ ...project, blueprint: { ...project.blueprint!, shots: project.blueprint!.shots.map((shot) => ({ ...shot, ...patch })) } } as any)
  }

  await make()
  await again()
  assert.deepEqual([submits, (await output()).taskId], [1, 'task_1'])
  await again()
  assert.deepEqual([submits, (await output()).taskId], [1, 'task_1'], '什么都没变：接着等，不再买一条')

  await change({ gptFirstFramePath: other, generatedFirstFramePath: other })
  await again()
  assert.deepEqual([submits, (await output()).taskId], [2, 'task_2'], '首帧换过')
  await again()
  assert.equal(submits, 2)

  // 重画的图和原来同一个文件名
  const used = (await cloneRepo.getProject(id))!.blueprint!.shots[0]!.gptFirstFramePath!
  await utimes(used, new Date(Date.now() + 5000), new Date(Date.now() + 5000))
  await again()
  assert.equal(submits, 3, '同名重画')
  await utimes(used, new Date(1e12), new Date(1e12))
  await again()
  assert.equal(submits, 3)

  await change({ scriptText: 'b' })
  await again()
  assert.equal(submits, 4, '要求变了')
  await useModel('veo_3_1')
  await again()
  assert.equal(submits, 5, '模型换了')
  await again()
  assert.equal(submits, 5)

  // 密钥不对：直接报错，任务留着
  answer = () => new Response('{"error":"bad key"}', { status: 401 })
  await assert.rejects(again(), /密钥不对/)
  assert.deepEqual([submits, (await output()).taskId], [5, 'task_5'])
  // 做好了但地址失效：重新出
  answer = () => new Response(JSON.stringify({ status: 'succeeded', output_url: 'http://cdn.test/gone.mp4' }), { status: 200 })
  await again()
  assert.equal(submits, 6)
  console.log('clone shot video stale frame smoke test passed')
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
