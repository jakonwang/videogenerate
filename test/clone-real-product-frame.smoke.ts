/**
 * 复刻分镜首帧：贴真实商品 + 融合、退回 AI 合成时的参考图顺序 / 提示词、出图质检与自动重出。
 * 不联网：贴图流程、看图检查、读图尺寸都换成假的；全局 fetch 直接报错。
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'vg-clone-real-product-frame-'))
  process.env.VIDEOGENERATE_USER_DATA_DIR = root
  process.env.VIDEOGENERATE_DATA_DIR = join(root, '.videogenerate')
  await mkdir(join(process.env.VIDEOGENERATE_DATA_DIR, 'db'), { recursive: true })
  ;(globalThis as any).fetch = async () => {
    throw new Error('offline in smoke test')
  }

  const files = {
    board: join(root, 'analysis_board.png'),
    canonical: join(root, 'canonical.png'),
    original: join(root, 'original.png'),
    grid: join(root, 'identity_grid.png'),
    scene: join(root, 'scene_thumb.jpg'),
    pasted: join(root, 'pasted_still.png'),
  }
  for (const [name, path] of Object.entries(files)) await writeFile(path, `fake-${name}`)

  const { resolveStoryboardSceneFitRefPlan, resolveStoryboardSceneFitRefs } = await import('../src/main/modules/clone/storyboardReferences')
  const { buildGptFramePrompt } = await import('../src/main/modules/clone/gptImage')
  const realFrame = await import('../src/main/modules/clone/realProductFrame')
  const { cloneRepo } = await import('../src/main/modules/clone/repo')
  const { cloneService } = await import('../src/main/modules/clone/service')

  const baseShot: any = {
    id: 'shot_1',
    index: 0,
    purpose: 'product_show',
    shotType: 'closeup',
    productType: 'earrings',
    durationSec: 3,
    status: 'ready',
    scriptText: '',
    scriptRole: 'product',
    scriptConfidence: 1,
    generationPrompt: 'product only on a tabletop',
    visualDescription: 'Product only on a white marble tabletop, soft window light, no person.',
    actionDescription: 'The product rests still on the table.',
    cameraDescription: 'static macro close-up',
    productFocus: 'the gold hoop shape and clasp',
    productVisibility: 'high',
    storyboardReferenceMode: 'product_closeup',
    storyboardSubjectType: 'product_only',
    thumbnailPath: files.scene,
    productReferenceImagePaths: [files.original, files.canonical],
  }
  const baseProject: any = {
    id: 'real-frame-project',
    productId: 'product-1',
    projectIdentityGridPath: files.grid,
    productReferenceImagePaths: [files.original],
    boundProductSnapshot: { id: 'product-1', name: 'Gold hoop', type: 'earrings', analysisBoardPath: files.board, canonicalSourcePath: files.canonical },
    policy: { qualityPriority: 'high', fallbackChain: [], concurrency: 1, retries: 1, qualityGate: { enabled: true } },
    blueprint: { shots: [baseShot] },
  }

  // ---- 1. AI 合成的参考图顺序：场景帧固定是 Image 2，商品只传 1 张权威图（分析板优先）
  const closeupPlan = resolveStoryboardSceneFitRefPlan(baseProject, baseShot)
  assert.equal(closeupPlan.referenceMode, 'product_closeup')
  assert.deepEqual(closeupPlan.refs, [files.board, files.scene])
  assert.deepEqual(closeupPlan.roles, { product: 1, scene: 2, total: 2 })
  assert.deepEqual(resolveStoryboardSceneFitRefs(baseProject, baseShot), closeupPlan.refs)

  const modelShot = { ...baseShot, storyboardReferenceMode: 'model_presentation', storyboardSubjectType: 'model_visible', visualDescription: 'A woman wearing the earrings smiles at the camera.' }
  const modelProject = { ...baseProject, blueprint: { shots: [modelShot] } }
  const modelPlan = resolveStoryboardSceneFitRefPlan(modelProject, modelShot)
  if (modelPlan.referenceMode === 'model_presentation') {
    assert.deepEqual(modelPlan.refs, [files.grid, files.scene, files.board])
    assert.deepEqual(modelPlan.roles, { identity: 1, scene: 2, product: 3, total: 3 })
  }
  // 包类模特镜头一定是模特展示：[身份定妆图, 场景帧, 商品权威图]，模特镜头也带商品图
  const bagShot = { ...modelShot, productType: 'bag', visualDescription: 'A woman holding the bag walks in the street, her face visible, presenting the bag.', actionDescription: 'She walks and holds the bag.' }
  const bagProject = { ...baseProject, boundProductSnapshot: { ...baseProject.boundProductSnapshot, type: 'bag' }, blueprint: { shots: [bagShot] } }
  const bagPlan = resolveStoryboardSceneFitRefPlan(bagProject, bagShot)
  assert.equal(bagPlan.referenceMode, 'model_presentation')
  assert.deepEqual(bagPlan.refs, [files.grid, files.scene, files.board])
  assert.deepEqual(bagPlan.roles, { identity: 1, scene: 2, product: 3, total: 3 })

  // ---- 2. 提示词：模板在最前；图序说明、分镜内容、商品要点都拼上
  const modelPrompt = buildGptFramePrompt({
    shot: { ...modelShot, storyboardReferenceMode: 'model_presentation' },
    productType: 'earrings',
    which: 'start',
    productDescription: 'Product source: Product Canonical Source only. Category: earrings.\nGold hoop with a hinged clasp.',
    productPoints: 'lightweight hoop',
    referenceRoles: { identity: 1, scene: 2, product: 3, total: 3 },
  })
  assert.match(modelPrompt, /^Look at these two reference images/)
  assert.match(modelPrompt, /Image 3: the authoritative product photo/)
  assert.match(modelPrompt, /Image 2: the reference video frame/)
  assert.match(modelPrompt, /- Scene: A woman wearing the earrings smiles at the camera\./)
  assert.match(modelPrompt, /Gold hoop with a hinged clasp/)
  assert.doesNotMatch(modelPrompt, /REFERENCE ROLE MAP|Compiled product-control layer|crisp metal edges/)
  const noRolesPrompt = buildGptFramePrompt({ shot: baseShot, productType: 'earrings', which: 'start' })
  assert.doesNotMatch(noRolesPrompt, /Attached reference images/)
  assert.equal(noRolesPrompt, buildGptFramePrompt({ shot: baseShot, productType: 'earrings', which: 'end' }))

  // ---- 3. 能不能贴
  const eligible = realFrame.resolveRealProductFrameEligibility({ project: baseProject, shot: baseShot, canPaste: true })
  assert.equal(eligible.eligible, true)
  const reasonOf = (project: any, shot: any, canPaste = true) => {
    const result = realFrame.resolveRealProductFrameEligibility({ project, shot, canPaste })
    return result.eligible ? 'eligible' : result.reason
  }
  assert.equal(reasonOf({ ...baseProject, policy: { ...baseProject.policy, realProductFrameEnabled: false } }, baseShot), 'disabled')
  assert.equal(reasonOf({ ...baseProject, productId: '', boundProductSnapshot: undefined }, baseShot), 'no_product')
  assert.equal(reasonOf(baseProject, { ...baseShot, thumbnailPath: join(root, 'missing.jpg') }), 'no_reference_frame')
  assert.equal(reasonOf(baseProject, { ...baseShot, productVisibility: 'none' }), 'no_product_in_shot')
  assert.equal(reasonOf(baseProject, { ...baseShot, shotType: 'screen_recording' }), 'no_product_in_shot')
  // 露脸的模特镜头也贴真实商品（用户确认接受保留原视频里的人）
  assert.equal(reasonOf(baseProject, { ...baseShot, storyboardSubjectType: 'model_visible' }), 'eligible')
  assert.equal(reasonOf(baseProject, baseShot, false), 'paste_unavailable')
  assert.equal(realFrame.classifyRealProductFrameError(new Error('[replacement_region_required] below confidence')).reason, 'no_product_in_frame')
  assert.equal(realFrame.classifyRealProductFrameError(new Error('[replacement_region_required] below confidence')).sticky, true)
  // 定位接口 HTTP 4xx（余额不足）/ 模型没回 JSON 是临时问题：不能记成 sticky
  assert.equal(realFrame.classifyRealProductFrameError(new Error('[replacement_region_required] Automatic product localization failed: HTTP 402')).sticky, false)
  assert.equal(realFrame.classifyRealProductFrameError(new Error('[replacement_region_required] Automatic product localization returned invalid coordinates.')).reason, 'paste_failed')
  assert.equal(realFrame.classifyRealProductFrameError(new Error('[reference_unsuitable] small')).reason, 'product_too_small')
  assert.equal(realFrame.classifyRealProductFrameError(new Error('network down')).sticky, false)

  // ---- 4. 贴真实商品：pending 先轮询，完成后复制进分镜目录，状态写盘可续跑
  const deps = realFrame.realProductFrameDeps
  const originalDeps = { ...deps }
  let prepareCalls = 0
  deps.canUsePasteReplace = async () => true
  deps.sleep = async () => undefined
  deps.prepareReferenceImage = async (input) => {
    prepareCalls += 1
    assert.equal(input.autoPickStill, true)
    assert.equal(input.productId, 'product-1')
    assert.equal(input.referenceImagePath, files.scene)
    if (prepareCalls === 1) return { pending: true, preparedImagePath: '', state: { erasedScenePath: 'erased.png' } }
    assert.equal(input.state?.erasedScenePath, 'erased.png')
    return { pending: false, preparedImagePath: files.pasted, state: { ...input.state, generatedStillPath: files.pasted } }
  }
  const outDir = join(root, 'out')
  const pasted = await realFrame.generateRealProductFrame({ project: baseProject, shot: baseShot, credentials: { allowMockWhenNoKey: false, grsaiApiKey: 'k' } as any, outDir, filePrefix: 'gpt_first_1' })
  assert.equal(pasted.ok, true)
  assert.equal(prepareCalls, 2)
  if (pasted.ok) {
    assert.ok(existsSync(pasted.framePath))
    assert.ok(pasted.framePath.startsWith(outDir))
  }
  const savedState = await realFrame.readRealProductFrameState(baseProject.id, baseShot.id)
  assert.equal(savedState?.status, 'done')
  assert.equal(savedState?.source, 'real_product')
  assert.equal(savedState?.preparation?.generatedStillPath, files.pasted)
  // ---- 4b. 露脸镜头换模特：先 AI 换成选定模特，再拿那张图当底图贴真实商品
  assert.equal(realFrame.shouldSwapModelBeforePaste({ shot: { storyboardSubjectType: 'model_visible' } as any, hasModelPack: true, referenceMode: 'model_presentation' }), true)
  assert.equal(realFrame.shouldSwapModelBeforePaste({ shot: { storyboardSubjectType: 'model_visible' } as any, hasModelPack: false, referenceMode: 'model_presentation' }), false, '没选模特：直接在原截图上贴')
  assert.equal(realFrame.shouldSwapModelBeforePaste({ shot: { storyboardSubjectType: 'model_visible' } as any, hasModelPack: true, referenceMode: 'product_closeup' }), false, '商品特写不换人')
  assert.equal(realFrame.shouldSwapModelBeforePaste({ shot: { storyboardSubjectType: 'product_only' } as any, hasModelPack: true, referenceMode: 'model_presentation' }), false, '不露脸不换人')
  const swapShot = { ...baseShot, id: 'shot_swap', storyboardSubjectType: 'model_visible' }
  let swapBase = ''
  deps.prepareReferenceImage = async (input) => {
    swapBase = input.referenceImagePath
    return { pending: false, preparedImagePath: files.pasted, state: { generatedStillPath: files.pasted } }
  }
  const swapped = await realFrame.generateRealProductFrame({ project: baseProject, shot: swapShot as any, credentials: { allowMockWhenNoKey: false, grsaiApiKey: 'k' } as any, outDir, filePrefix: 'gpt_first_swap', baseImagePath: files.pasted })
  assert.equal(swapped.ok, true)
  assert.equal(swapBase, files.pasted, '底图是 AI 换好模特的图，不是原视频截图')
  assert.equal((await realFrame.readRealProductFrameState(baseProject.id, 'shot_swap'))?.referenceImagePath, files.pasted)
  // 底图文件不在：不能贴
  assert.equal(
    realFrame.resolveRealProductFrameEligibility({ project: baseProject, shot: swapShot as any, canPaste: true, baseImagePath: join(root, 'missing.png') }).eligible,
    false,
  )
  // 重出：保留擦好的图，丢掉出好的图
  const reset = realFrame.resetPreparationForFreshStill(savedState?.preparation)
  assert.equal(reset?.erasedScenePath, 'erased.png')
  assert.equal(reset?.generatedStillPath, undefined)

  // ---- 5. 参考帧里找不到商品：退回 AI 合成，结论记下来，下次不再花钱定位
  const sceneShot = { ...baseShot, id: 'shot_scene' }
  let locateCalls = 0
  deps.prepareReferenceImage = async () => {
    locateCalls += 1
    throw new Error('[replacement_region_required] Automatic product localization is invalid or below confidence 0.75.')
  }
  const fallback1 = await realFrame.generateRealProductFrame({ project: baseProject, shot: sceneShot, credentials: {} as any, outDir, filePrefix: 'x' })
  const fallback2 = await realFrame.generateRealProductFrame({ project: baseProject, shot: sceneShot, credentials: {} as any, outDir, filePrefix: 'x' })
  assert.equal(fallback1.ok, false)
  assert.equal(fallback2.ok, false)
  if (!fallback2.ok) assert.equal(fallback2.reason, 'no_product_in_frame')
  assert.equal(locateCalls, 1)
  // 强制重出（fresh）不认记住的跳过：充值 / 换参考后还能重试
  const fallback3 = await realFrame.generateRealProductFrame({ project: baseProject, shot: sceneShot, credentials: {} as any, outDir, filePrefix: 'x', fresh: true })
  assert.equal(fallback3.ok, false)
  assert.equal(locateCalls, 2)

  // ---- 5b. 贴图中途失败：带回来的中间产物（擦好的图）要存下来，下次接着用
  const failShot = { ...baseShot, id: 'shot_paste_fail' }
  const seenStates: any[] = []
  deps.prepareReferenceImage = async (input) => {
    seenStates.push(input.state)
    const error: any = new Error('integrate failed')
    error.preparationState = { ...input.state, erasedScenePath: 'erased-paid.png' }
    throw error
  }
  const failed1 = await realFrame.generateRealProductFrame({ project: baseProject, shot: failShot, credentials: {} as any, outDir, filePrefix: 'x' })
  assert.equal(failed1.ok, false)
  if (!failed1.ok) assert.equal(failed1.reason, 'paste_failed')
  await realFrame.generateRealProductFrame({ project: baseProject, shot: failShot, credentials: {} as any, outDir, filePrefix: 'x' })
  assert.equal(seenStates[1]?.erasedScenePath, 'erased-paid.png', '第二次要拿到第一次失败前擦好的图')

  // ---- 5c. 商品库换了图（指纹变了）：旧的中间产物全部丢掉
  const originalFingerprint = deps.productFingerprint
  deps.productFingerprint = async () => 'new-product-images'
  await realFrame.generateRealProductFrame({ project: baseProject, shot: failShot, credentials: {} as any, outDir, filePrefix: 'x' })
  assert.equal(seenStates[2], undefined, '商品图换了，不能再用旧抠图 / 旧擦除')
  deps.productFingerprint = originalFingerprint

  // ---- 6. 质检：AI 合成商品变样 → 不合格要重出；重出后仍不合格降为 warning（不卡成片）
  deps.readImageSize = async () => ({ width: 720, height: 1280 })
  deps.reviewFrameWithVision = async () => ({ skipped: false, product: 'fail', scale: 'too_large', artifacts: 'pass', reason: 'hoop became a stud' })
  const bad = await realFrame.checkStoryboardFrameQuality({ framePath: files.pasted, source: 'ai_compose', credentials: {} as any, enabled: true, mock: false, productRefPath: files.board, expectProduct: true })
  assert.equal(bad.status, 'failed')
  assert.equal(bad.retry, true)
  assert.ok(bad.reasons.some((item) => item.includes('变样')))
  const finalBad = realFrame.finalizeStoryboardFrameQuality(bad, true)
  assert.equal(finalBad.status, 'warning')
  assert.match(finalBad.reasons[0], /已自动重出 1 次/)
  const pastedQuality = await realFrame.checkStoryboardFrameQuality({ framePath: files.pasted, source: 'real_product', credentials: {} as any, enabled: true, mock: false, expectProduct: true })
  assert.equal(pastedQuality.status, 'passed')
  deps.readImageSize = async () => ({ width: 200, height: 300 })
  const tiny = await realFrame.checkStoryboardFrameQuality({ framePath: files.pasted, source: 'real_product', credentials: {} as any, enabled: true, mock: false, expectProduct: true })
  assert.equal(tiny.status, 'failed')
  const mock = await realFrame.checkStoryboardFrameQuality({ framePath: files.pasted, source: 'ai_compose', credentials: {} as any, enabled: true, mock: true, expectProduct: true })
  assert.equal(mock.status, 'unchecked')

  // ---- 7. 整条出图入口：贴真实商品成功 → 首帧用贴好的图，质检结果写到分镜上；AI 店长汇总能看到来源
  deps.readImageSize = async () => ({ width: 720, height: 1280 })
  deps.prepareReferenceImage = async (input) => ({ pending: false, preparedImagePath: files.pasted, state: { ...input.state, generatedStillPath: files.pasted } })
  await cloneRepo.setCredentials({ allowMockWhenNoKey: false, imageProviderPrimary: 'grsai', grsaiApiKey: 'test-grs-key' } as any)
  const project = await cloneRepo.upsertProject({
    ...baseProject,
    id: 'real-frame-flow-project',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    title: 'real-frame-flow-project',
    archived: false,
    status: 'ready',
    runMode: 'rewrite',
    locale: 'zh-CN',
    strength: 'medium',
    referenceVideoPath: join(root, 'ref.mp4'),
    referenceVideoName: 'ref.mp4',
    aiTasks: [],
    reviewDecisions: {},
    sessions: [],
    blueprint: { shots: [{ ...baseShot, materialNeed: 'lock product identity', aiPrompt: 'gold hoop on table' }] },
  } as any)
  const saved = await cloneService.generateGptShotFrames({ cloneProjectId: project.id, shotId: 'shot_1', which: 'start' } as any)
  const savedShot = saved.blueprint?.shots.find((item) => item.id === 'shot_1')
  assert.ok(savedShot?.gptFirstFramePath && existsSync(savedShot.gptFirstFramePath))
  assert.match(String(savedShot?.gptFirstFramePath), /_real_/)
  assert.equal(savedShot?.gptFrameStatus, 'done')
  assert.equal(savedShot?.generatedProvider, 'grsai-image')
  // 出图质检写自己的字段；视频 / 成片门禁用的 qualityStatus 只因换了首帧而重置
  assert.equal(savedShot?.frameQualityStatus, 'passed')
  assert.ok(savedShot?.frameQualityReasons?.some((item) => item.includes('贴真实商品')))
  assert.equal(savedShot?.qualityStatus, 'unchecked')
  assert.deepEqual(savedShot?.qualityReasons ?? [], [])
  const summary = await realFrame.summarizeProjectFrames(saved)
  assert.equal(summary.total, 1)
  assert.equal(summary.ready, 1)
  assert.equal(summary.realProduct, 1)
  assert.equal(summary.shots[0]?.source, 'real_product')
  assert.equal(summary.shots[0]?.qualityStatus, 'passed', '首帧汇总读出图质检字段')

  // 关掉开关：走 AI 合成（这里没有真实出图接口，会失败），确认不再调用贴图
  let pasteCalledWhenDisabled = false
  deps.prepareReferenceImage = async () => {
    pasteCalledWhenDisabled = true
    throw new Error('should not be called')
  }
  const disabledProject = await cloneRepo.getProject(project.id)
  ;(disabledProject as any).policy = { ...(disabledProject as any).policy, realProductFrameEnabled: false }
  await cloneRepo.upsertProject(disabledProject as any)
  assert.equal(((await cloneRepo.getProject(project.id)) as any)?.policy?.realProductFrameEnabled, false)
  await cloneService.generateGptShotFramesInternal({ cloneProjectId: project.id, shotId: 'shot_1', which: 'start', forceRegenerate: true } as any).catch(() => undefined)
  assert.equal(pasteCalledWhenDisabled, false)

  // ---- 等太久：图还在平台上就接着等它，等到了用真实商品；一直没结果报「可能扣过点」，不换 AI 合成；平台没在做才换
  const { openTaskScope } = await import('../src/main/modules/clone/paidResume')
  const { isMaybePaid } = await import('../src/main/modules/clone/paidTask')
  const slow = (id: string) => ({ ...baseShot, id, storyboardReferenceMode: 'scene_fit' })
  const frame = (id: string) => realFrame.generateRealProductFrame({ project: baseProject, shot: slow(id) as any, credentials: { grsaiApiKey: 'k' } as any, outDir, filePrefix: 'x', timeoutMs: 1000, paidWaitMs: 800 })
  const after = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  deps.prepareReferenceImage = async (input) => {
    openTaskScope.getStore()!.add('p1')
    await after(1300)
    openTaskScope.getStore()!.delete('p1')
    return { pending: false, preparedImagePath: files.pasted, state: { ...input.state, generatedStillPath: files.pasted } } as any
  }
  assert.equal((await frame('slow_1')).ok, true)
  deps.prepareReferenceImage = async () => { openTaskScope.getStore()!.add('p2'); await after(4000); throw new Error('late') }
  const stuck: any = await frame('slow_2').catch((error) => error)
  assert.deepEqual([isMaybePaid(stuck), stuck.taskId], [true, 'p2'])
  const again: any = await frame('slow_2').catch((error) => error)
  assert.deepEqual([isMaybePaid(again), again.taskId], [true, 'p2'], '马上再点：上一张还在平台上，也不换 AI 合成')
  deps.prepareReferenceImage = async () => { await after(1500); throw new Error('late') }
  assert.equal((await frame('slow_3')).ok, false)
  await after(3000)

  Object.assign(deps, originalDeps)
  console.log('clone real product frame smoke test passed')
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
