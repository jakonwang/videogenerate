/**
 * 复刻出视频：尾帧推近、默认提示词（动作优先 + 品类材质）、视频质检与自动重生成。
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'vg-clone-closing-frame-quality-'))
  process.env.VIDEOGENERATE_USER_DATA_DIR = root
  process.env.VIDEOGENERATE_DATA_DIR = join(root, '.videogenerate')
  await mkdir(join(process.env.VIDEOGENERATE_DATA_DIR, 'db'), { recursive: true })

  const sharp = ((await import('sharp')) as any).default
  const { classifyCloneShotCameraIntent, resolveCloneShotClosingFrame, createCloneZoomedClosingFrame } = await import('../src/main/modules/clone/shotClosingFrame')
  const { parseShotVideoDriftVerdict, runShotVideoQualityGate, shotVideoCheckTimestamps } = await import('../src/main/modules/clone/shotVideoQuality')
  const { buildFinalShotVideoPositivePrompt } = await import('../src/main/modules/clone/prompt')
  const { setActiveClonePromptTemplates } = await import('../src/main/modules/clone/promptTemplateRegistry')
  const { cloneRepo } = await import('../src/main/modules/clone/repo')

  const firstFrame = join(root, 'first.png')
  await sharp({ create: { width: 90, height: 160, channels: 3, background: { r: 200, g: 120, b: 40 } } }).png().toFile(firstFrame)
  const otherFrame = join(root, 'other.png')
  await sharp({ create: { width: 90, height: 160, channels: 3, background: { r: 10, g: 10, b: 10 } } }).png().toFile(otherFrame)

  // --- 运镜意图
  assert.equal(classifyCloneShotCameraIntent({ cameraDescription: 'close-up, slow push-in on the ear' } as any), 'push_in')
  assert.equal(classifyCloneShotCameraIntent({ cameraDescription: 'camera pulls back to reveal the outfit' } as any), 'pull_out')
  assert.equal(classifyCloneShotCameraIntent({ cameraDescription: 'static locked-off shot' } as any), 'static')
  assert.equal(classifyCloneShotCameraIntent({ cameraDescription: 'handheld slide left' } as any), 'other')
  assert.equal(classifyCloneShotCameraIntent({ cameraDescription: '', scriptText: '镜头缓慢推近' } as any), 'push_in')

  // --- 尾帧决策
  const project = { id: 'p1', policy: {} } as any
  const shot = { id: 'shot_1', cameraDescription: 'slow push in' } as any
  const zoomCalls: number[] = []
  const makeZoomedFrame = async (_first: string, _dir: string, zoom: number) => {
    zoomCalls.push(zoom)
    return join(root, `zoom-${zoom}.png`)
  }
  const base = { project, shot, firstFramePath: firstFrame, credentials: {} as any, makeZoomedFrame }
  const explicit = await resolveCloneShotClosingFrame({ ...base, candidateLastFramePath: otherFrame, supportsLastFrame: true })
  assert.equal(explicit.strategy, 'explicit')
  assert.equal(explicit.lastFramePath, otherFrame)

  const pushIn = await resolveCloneShotClosingFrame({ ...base, candidateLastFramePath: firstFrame, supportsLastFrame: true })
  assert.equal(pushIn.strategy, 'zoom_push_in')
  assert.equal(pushIn.zoomPercent, 18)
  assert.equal(pushIn.lastFramePath, join(root, 'zoom-18.png'))

  const handheld = await resolveCloneShotClosingFrame({ ...base, shot: { id: 'shot_1', cameraDescription: 'handheld pan' }, supportsLastFrame: true })
  assert.equal(handheld.zoomPercent, 10)

  const unsupported = await resolveCloneShotClosingFrame({ ...base, supportsLastFrame: false })
  assert.equal(unsupported.strategy, 'first_only')
  assert.equal(unsupported.lastFramePath, undefined)

  const pullOut = await resolveCloneShotClosingFrame({ ...base, shot: { id: 'shot_1', cameraDescription: 'zoom out wide' }, supportsLastFrame: true })
  assert.equal(pullOut.strategy, 'first_only')

  const held = await resolveCloneShotClosingFrame({ ...base, shot: { id: 'shot_1', cameraDescription: 'static tripod shot' }, supportsLastFrame: true })
  assert.equal(held.strategy, 'hold')
  assert.equal(held.lastFramePath, firstFrame)

  const continuous = await resolveCloneShotClosingFrame({ ...base, shot: { id: 'shot_1', continuityWithNext: 'continuous' }, supportsLastFrame: true })
  assert.equal(continuous.strategy, 'continuity')
  assert.equal(continuous.lastFramePath, firstFrame)

  const disabled = await resolveCloneShotClosingFrame({ ...base, project: { id: 'p1', policy: { shotVideoTuning: { closingFrame: false } } }, supportsLastFrame: true })
  assert.equal(disabled.strategy, 'disabled')
  assert.equal(disabled.lastFramePath, firstFrame)

  const failedZoom = await resolveCloneShotClosingFrame({
    ...base,
    supportsLastFrame: true,
    makeZoomedFrame: async () => {
      throw new Error('boom')
    },
  })
  assert.equal(failedZoom.strategy, 'disabled')
  assert.equal(failedZoom.lastFramePath, firstFrame)
  assert.match(failedZoom.note, /退回首帧当尾帧/)

  // 真实放大：同一首帧得到同一个文件（提交指纹稳定），尺寸不变
  const zoomA = await createCloneZoomedClosingFrame({ firstFramePath: firstFrame, outputDir: join(root, 'closing'), zoomPercent: 18 })
  const zoomB = await createCloneZoomedClosingFrame({ firstFramePath: firstFrame, outputDir: join(root, 'closing'), zoomPercent: 18 })
  assert.equal(zoomA, zoomB)
  const zoomMeta = await sharp(zoomA).metadata()
  assert.equal(zoomMeta.width, 90)
  assert.equal(zoomMeta.height, 160)

  // --- 默认提示词：动作优先、品类材质、推近尾帧说明
  const promptShot = {
    id: 's',
    index: 0,
    scriptText: '',
    generationPrompt: '',
    productFocus: '',
    materialNeed: '',
    motion: 'static',
    framing: 'closeup',
    compiledPrompt: '',
    actionDescription: 'The model lifts the hem to show the fabric',
    cameraDescription: 'slow push in',
    visualDescription: '',
  } as any
  const clothes = buildFinalShotVideoPositivePrompt({ shot: { ...promptShot, productType: 'clothes', videoClosingFrame: { strategy: 'zoom_push_in' } } })
  assert.match(clothes, /^Shot: Slow push in, continuing the base image/)
  assert.ok(clothes.indexOf('Reference Action') < clothes.indexOf('Product Lock'), '动作要写在锁定之前')
  assert.match(clothes, /- Material: Fabric keeps its exact color/)
  assert.doesNotMatch(clothes, /Metal and stones|sparkle/i)
  assert.match(clothes, /- End Frame: .*push-in/)
  assert.ok(clothes.indexOf('End Frame') < clothes.indexOf('Locked from the base image'))
  const ring = buildFinalShotVideoPositivePrompt({ shot: { ...promptShot, productType: 'ring' } })
  assert.match(ring, /- Material: Metal and stones keep their exact color/)
  assert.doesNotMatch(ring, /End Frame/)
  const general = buildFinalShotVideoPositivePrompt({ shot: { ...promptShot, productType: 'general' } })
  assert.match(general, /printed text and colors stay exactly the same/)
  assert.ok(general.length < 2000, '默认提示词要短')

  // 用户自定义模板照旧生效：不插材质说明
  setActiveClonePromptTemplates([{ kind: 'shot_video', productType: 'all', prompt: 'CUSTOM {{productName}}: {{cameraMovement}}' }])
  assert.equal(buildFinalShotVideoPositivePrompt({ shot: { ...promptShot, productType: 'ring' } }), 'CUSTOM Ring: Slow push in')
  setActiveClonePromptTemplates([])

  // --- 质检结论解析
  assert.equal(parseShotVideoDriftVerdict('{"product_consistent":true,"score":92,"reasons":["一致"]}').status, 'passed')
  const drift = parseShotVideoDriftVerdict('```json\n{"product_consistent":false,"product_deformed":true,"score":40,"reasons":["耳环变大"]}\n```')
  assert.equal(drift.status, 'failed')
  assert.equal(drift.score, 40)
  assert.ok(drift.reasons.some((item) => item.includes('耳环变大')))
  assert.equal(parseShotVideoDriftVerdict('not json at all').status, 'skipped')
  assert.deepEqual(shotVideoCheckTimestamps(8), [0.4, 4, 7.75])

  // --- 质检闸门：不合格自动重生成一次，再不合格保留并标黄；同一视频不重复检查
  const clipPath = join(root, 'shot_1', 'generated_clip.mp4')
  await mkdir(join(root, 'shot_1'), { recursive: true })
  await writeFile(clipPath, 'clip-v1')
  await cloneRepo.upsertProject({
    id: 'quality-project',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    title: 'quality-project',
    archived: false,
    status: 'ready',
    runMode: 'rewrite',
    locale: 'zh-CN',
    strength: 'medium',
    referenceVideoPath: join(root, 'ref.mp4'),
    referenceVideoName: 'ref.mp4',
    blueprint: {
      shots: [
        {
          id: 'shot_1',
          index: 0,
          status: 'done',
          productType: 'earrings',
          generatedClipPath: clipPath,
          gptFirstFramePath: firstFrame,
          gptFrameConfirmed: true,
          qualityReasons: ['旧的检查结果'],
        },
      ],
    },
    shotVideoOutputs: [{ shotId: 'shot_1', segmentId: 'shot_1', index: 0, status: 'done', videoPath: clipPath, localPath: clipPath, updatedAt: Date.now() }],
    aiTasks: [],
    reviewDecisions: {},
    sessions: [],
    modelIdentityPacks: [],
    policy: {
      qualityPriority: 'high',
      fallbackChain: ['seedance', 'kling', 'grsai'],
      concurrency: 4,
      retries: 2,
      qualityGate: { enabled: true, minDurationRatio: 0.6, maxDurationRatio: 1.6, maxBlackFrameRatio: 0.45, minShortSide: 720, requireAudio: false },
      shotVideoTuning: { maxQualityRetries: 1 },
    },
  } as any)

  let judgeCalls = 0
  let judgeAnswer = '{"product_consistent":false,"score":35,"reasons":["耳环形状变了"]}'
  const judge = async (input: any) => {
    judgeCalls += 1
    assert.equal(input.firstFramePath, firstFrame)
    assert.equal(input.productName, 'Earring')
    return judgeAnswer
  }
  const extractFrames = async () => [otherFrame, otherFrame, otherFrame]
  const regenerated: string[] = []
  const regenerate = async (_pid: string, sid: string) => {
    regenerated.push(sid)
  }

  const first = await runShotVideoQualityGate({ projectId: 'quality-project', shotId: 'shot_1', regenerate, judge, extractFrames })
  assert.equal(first.action, 'retry_submitted')
  assert.deepEqual(regenerated, ['shot_1'])
  let saved = await cloneRepo.getProject('quality-project')
  let savedShot: any = saved?.blueprint?.shots.find((item) => item.id === 'shot_1')
  assert.equal(savedShot.videoQualityCheck.autoRetryCount, 1)
  assert.equal(savedShot.qualityStatus, 'warning')
  assert.ok(savedShot.qualityReasons.includes('旧的检查结果'))
  assert.ok(savedShot.qualityReasons.some((item: string) => item.includes('已自动重新生成')))
  assert.equal((saved?.policy as any).shotVideoTuning.maxQualityRetries, 1, 'policy 里的开关要能持久化')

  // 新视频仍然漂移：到上限，不再重生成
  await writeFile(clipPath, 'clip-v2-different-size')
  const second = await runShotVideoQualityGate({ projectId: 'quality-project', shotId: 'shot_1', regenerate, judge, extractFrames })
  assert.equal(second.action, 'failed_kept')
  assert.equal(regenerated.length, 1)
  saved = await cloneRepo.getProject('quality-project')
  savedShot = saved?.blueprint?.shots.find((item) => item.id === 'shot_1')
  assert.equal(savedShot.qualityStatus, 'warning')
  assert.ok(savedShot.qualityReasons.some((item: string) => item.includes('已到自动重试上限')))

  // 同一个视频不重复检查
  const callsBefore = judgeCalls
  const third = await runShotVideoQualityGate({ projectId: 'quality-project', shotId: 'shot_1', regenerate, judge, extractFrames })
  assert.equal(third.action, 'failed_kept')
  assert.equal(judgeCalls, callsBefore)

  // 换了新视频且合格
  judgeAnswer = '{"product_consistent":true,"score":88,"reasons":["商品一致"]}'
  await writeFile(clipPath, 'clip-v3-passes-the-check')
  const fourth = await runShotVideoQualityGate({ projectId: 'quality-project', shotId: 'shot_1', regenerate, judge, extractFrames })
  assert.equal(fourth.action, 'passed')
  saved = await cloneRepo.getProject('quality-project')
  savedShot = saved?.blueprint?.shots.find((item) => item.id === 'shot_1')
  assert.equal(savedShot.qualityStatus, 'passed')
  assert.equal(savedShot.qualityScore, 88)
  assert.ok(!savedShot.qualityReasons.some((item: string) => item.includes('已到自动重试上限')), '旧的质检原因要被替换')

  // 关掉开关：不检查
  await cloneRepo.upsertProject({ ...(saved as any), policy: { ...(saved as any).policy, shotVideoTuning: { qualityCheck: false } } })
  await writeFile(clipPath, 'clip-v4')
  const off = await runShotVideoQualityGate({ projectId: 'quality-project', shotId: 'shot_1', regenerate, judge, extractFrames })
  assert.equal(off.action, 'skipped')
  assert.ok(existsSync(clipPath))

  // 技术质检的 warning 不能被漂移质检「合格」盖掉
  saved = await cloneRepo.getProject('quality-project')
  const reopened = { ...(saved as any), policy: { ...(saved as any).policy, shotVideoTuning: { maxQualityRetries: 1 } } }
  reopened.blueprint.shots = reopened.blueprint.shots.map((item: any) => ({ ...item, qualityStatus: 'warning', qualityScore: 50, qualityReasons: ['视频时长明显短于分镜'] }))
  await cloneRepo.upsertProject(reopened)
  await writeFile(clipPath, 'clip-v5-technical-warning')
  const technical = await runShotVideoQualityGate({ projectId: 'quality-project', shotId: 'shot_1', regenerate, judge, extractFrames })
  assert.equal(technical.action, 'passed')
  saved = await cloneRepo.getProject('quality-project')
  savedShot = saved?.blueprint?.shots.find((item) => item.id === 'shot_1')
  assert.equal(savedShot.qualityStatus, 'warning')
  assert.equal(savedShot.qualityScore, 50)
  assert.ok(savedShot.qualityReasons.includes('视频时长明显短于分镜'))

  // 用户上传替换的视频：不检查，更不自动重新生成
  judgeAnswer = '{"product_consistent":false,"score":20,"reasons":["完全不同"]}'
  const replacedProject = { ...(saved as any) }
  replacedProject.blueprint.shots = replacedProject.blueprint.shots.map((item: any) => ({ ...item, uploadedAssetPath: clipPath, replacementMode: 'local_video' }))
  replacedProject.shotVideoOutputs = replacedProject.shotVideoOutputs.map((item: any) => ({ ...item, source: 'uploaded_replacement' }))
  await cloneRepo.upsertProject(replacedProject)
  await writeFile(clipPath, 'clip-v6-user-upload')
  const replaced = await runShotVideoQualityGate({ projectId: 'quality-project', shotId: 'shot_1', regenerate, judge, extractFrames })
  assert.equal(replaced.action, 'skipped')
  assert.equal(regenerated.length, 1)

  // 质检期间视频被换掉（用户点了重新生成）：放弃这次结论，不自动重新生成
  const swappedProject = { ...(replacedProject as any) }
  swappedProject.blueprint.shots = swappedProject.blueprint.shots.map((item: any) => ({ ...item, uploadedAssetPath: undefined, replacementMode: undefined }))
  swappedProject.shotVideoOutputs = swappedProject.shotVideoOutputs.map((item: any) => ({ ...item, source: undefined }))
  await cloneRepo.upsertProject(swappedProject)
  await writeFile(clipPath, 'clip-v7')
  const swapJudge = async (input: any) => {
    await writeFile(clipPath, 'clip-v8-user-regenerated-while-checking')
    return await judge(input)
  }
  const swapped = await runShotVideoQualityGate({ projectId: 'quality-project', shotId: 'shot_1', regenerate, judge: swapJudge, extractFrames })
  assert.equal(swapped.action, 'skipped')
  assert.equal(regenerated.length, 1)

  console.log('clone shot video closing frame and quality smoke test passed')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
