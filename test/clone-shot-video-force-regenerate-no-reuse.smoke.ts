import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'vg-shot-video-regenerate-'))
  process.env.VIDEOGENERATE_USER_DATA_DIR = root
  process.env.VIDEOGENERATE_DATA_DIR = join(root, '.videogenerate')
  await mkdir(join(process.env.VIDEOGENERATE_DATA_DIR, 'db'), { recursive: true })

  const { cloneRepo } = await import('../src/main/modules/clone/repo')
  const { cloneService } = await import('../src/main/modules/clone/service')

  const oldVideoPath = join(root, 'old_generated_clip.mp4')
  await writeFile(oldVideoPath, 'old-video')

  const project = await cloneRepo.upsertProject({
    id: 'force-regenerate-project',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    title: 'force-regenerate-project',
    archived: false,
    status: 'ready',
    runMode: 'rewrite',
    locale: 'zh-CN',
    strength: 'medium',
    referenceVideoPath: 'C:\\temp\\ref.mp4',
    referenceVideoName: 'ref.mp4',
    blueprint: {
      shots: [{ id: 'shot_1', index: 0, status: 'done', generatedTaskId: 'veo_3_1:task_old', generatedClipPath: oldVideoPath }],
    },
    shotVideoOutputs: [
      {
        shotId: 'shot_1',
        segmentId: 'shot_1',
        index: 0,
        status: 'done',
        taskId: 'veo_3_1:task_old',
        remoteStatus: 'succeeded',
        videoPath: oldVideoPath,
        localPath: oldVideoPath,
        updatedAt: Date.now(),
      },
    ],
    aiTasks: [],
    reviewDecisions: {},
    sessions: [],
    modelIdentityPacks: [],
    defaultGenerationPolicy: { qualityProfile: 'high', variantStrength: 'medium' },
    policy: {
      qualityPriority: 'high',
      fallbackChain: ['seedance', 'kling', 'grsai'],
      concurrency: 4,
      retries: 2,
      qualityGate: { enabled: true, minDurationRatio: 0.6, maxDurationRatio: 1.6, maxBlackFrameRatio: 0.45, minShortSide: 720, requireAudio: false },
    },
  } as any)

  let threw = false
  try {
    await cloneService.regenerateShotVideo({ cloneProjectId: project.id, shotId: 'shot_1' } as any)
  } catch {
    threw = true
  }
  const latest = await cloneRepo.getProject(project.id)
  assert.ok(threw)
  assert.equal(String(latest?.shotVideoOutputs?.[0]?.videoPath || ''), '')
  assert.equal(String(latest?.shotVideoOutputs?.[0]?.status || ''), 'failed_terminal')

  // 平台说没做成：重新出，旧任务号不留（还在做就接着等的，见 clone-shot-video-stale-frame）
  const hub = { enabled: true, baseUrl: 'http://hub.test', apiKey: 'fake', videoProvider: 'gaorui', videoEndpointStyle: 'openai_video', imageToVideoModel: 'veo_3_1-fl', referenceVideoModel: 'veo_3_1-fl' }
  await cloneRepo.setCredentials({ videoProviderPrimary: 'apifox_hub', videoApifoxHubProfile: 'gaorui', apifoxHubProfile: 'gaorui', gaoruiHub: hub } as any)
  let answer = 'running'
  const posts: string[] = []
  globalThis.fetch = (async (url: any, init?: any) => {
    if (init?.method === 'POST') posts.push(String(url))
    return new Response(JSON.stringify({ id: 'late_task', status: answer }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as any
  const pending = async (id: string) => await cloneRepo.upsertProject({
    ...project,
    id,
    blueprint: { shots: [{ id: 'shot_1', index: 0, status: 'failed', generatedTaskId: 'late_task' }] },
    shotVideoOutputs: [{ shotId: 'shot_1', segmentId: 'shot_1', index: 0, status: 'failed_retryable', taskId: 'late_task', provider: 'gaorui', baseUrl: 'http://hub.test', endpointStyle: 'openai_video', updatedAt: Date.now() }],
  } as any)
  answer = 'failed'
  await pending('late-failed')
  await cloneService.regenerateShotVideo({ cloneProjectId: 'late-failed', shotId: 'shot_1' } as any).catch(() => undefined)
  const dropped = (await cloneRepo.getProject('late-failed'))?.shotVideoOutputs?.[0]
  assert.notEqual(String(dropped?.taskId || ''), 'late_task')
  console.log('clone shot video force regenerate no reuse smoke test passed')
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error)
  process.exit(1)
})
