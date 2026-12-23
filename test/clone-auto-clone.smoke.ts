/**
 * 无人值守复刻 + AI 店长「复刻爆款」：
 *   1. runAutoClone：建项目、绑参考视频和商品、跑自动流程、等合成、出镜头报告；同一项目防重入
 *   2. 第一轮没跑成自动重跑一次；还不成就记失败，错误说清楚是哪一步
 *   3. 卡住没进展按超时失败；重启后查状态会接着跑
 *   4. 候选：同品类的爆款才提，找不到参考就不提；ring 不会把 earring 认成戒指
 *   5. 店长：等批准 → 批准后开跑 → 跑完登记进内容库；失败记「没做成」
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'

async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-auto-clone-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  try {
    const auto = await import('../src/main/modules/clone/autoClone')
    const cand = await import('../src/main/modules/ai-manager/candidates')

    /* ---------------------------------------------------------- 假的复刻项目和自动流程 */
    let clock = 1_000_000
    const projects = new Map<string, any>()
    let seq = 0
    const autoRunCalls: string[] = []
    // 每次 autoRun 怎么表现：按调用次数取
    let behaviors: Array<(project: any) => void> = []
    const shot = (id: string, index: number) => ({ id, index, gptFirstFramePath: '', status: 'idle' })
    const finish = (project: any) => {
      for (const s of project.blueprint.shots) s.gptFirstFramePath = `/frames/${s.id}.png`
      project.shotVideoOutputs = project.blueprint.shots.map((s: any) => ({ shotId: s.id, status: 'done', videoPath: `/videos/${s.id}.mp4`, updatedAt: clock }))
      project.blueprint.shots[0].qualityStatus = 'passed'
      project.blueprint.shots[0].frameQualityStatus = 'warning'
      project.finalCompose = { status: 'done', outputPath: `/out/${project.id}.mp4`, updatedAt: clock }
      project.autoFlowStatus = { enabled: true, status: 'done', currentStage: 'final_compose' }
    }
    const failVideo = (project: any) => {
      for (const s of project.blueprint.shots) s.gptFirstFramePath = `/frames/${s.id}.png`
      project.shotVideoOutputs = [{ shotId: 's1', status: 'done', videoPath: '/videos/s1.mp4', updatedAt: clock }, { shotId: 's2', status: 'failed_terminal', error: 'Request timeout', updatedAt: clock }]
      project.autoFlowStatus = { enabled: true, status: 'partial_failed', currentStage: 'storyboard_videos', lastSummary: '自动流程已停下：1 个镜头没有出视频' }
    }
    const stuck = (project: any) => {
      project.autoFlowStatus = { enabled: true, status: 'running', currentStage: 'storyboard_videos' }
    }
    let frozen = false
    const testDeps: Parameters<typeof auto.setAutoCloneTestDependencies>[0] = {
      now: () => clock,
      // frozen：模拟应用被关掉，正在等的那一轮永远不会醒
      sleep: async (ms) => { if (frozen) await new Promise(() => undefined); clock += ms },
      fileExists: (p) => p.startsWith('/ref/'),
      getProject: async (id) => (projects.has(id) ? JSON.parse(JSON.stringify(projects.get(id))) : null),
      saveProject: async (project) => { projects.set(project.id, project); return project },
      createProject: async () => {
        const id = `p${++seq}`
        projects.set(id, { id, runMode: 'manual', referenceVideoPath: '', blueprint: { shots: [shot('s1', 0), shot('s2', 1)] }, shotVideoOutputs: [], updatedAt: clock })
        return { projectId: id }
      },
      bindReferenceVideo: async (id, videoPath) => { projects.get(id).referenceVideoPath = videoPath },
      bindProduct: async (id, productId) => { projects.get(id).productId = productId },
      productImages: async (productId) => (productId === 'gone' ? null : productId === 'noimg' ? [] : ['/img/a.png']),
      autoRun: async (input) => {
        autoRunCalls.push(input.cloneProjectId)
        assert.equal(input.autoQuality, true, '无人值守出图 / 出视频要走带质检和自动重出的那套')
        const project = projects.get(input.cloneProjectId)
        const behavior = behaviors[autoRunCalls.length - 1] || finish
        behavior(project)
        project.updatedAt = clock
      },
      finalGate: async () => undefined,
      busy: async () => false,
    }
    auto.setAutoCloneTestDependencies(testDeps)

    // 1. 一路跑完：建项目、绑商品、改成全自动、出镜头报告
    behaviors = [finish]
    const done = await auto.runAutoClone({ referenceVideoPath: '/ref/hit.mp4', productId: 'prodA', pollIntervalMs: 1000 })
    assert.equal(done.status, 'done')
    assert.equal(done.finalVideoPath, `/out/${done.projectId}.mp4`)
    assert.equal(projects.get(done.projectId).runMode, 'auto', '无人值守要全自动，分镜视频齐了自动合成')
    assert.equal(projects.get(done.projectId).productId, 'prodA')
    assert.deepEqual(done.shotReports.map((item) => [item.shotId, item.imageQuality, item.videoQuality, item.retried]), [['s1', 'warning', 'passed', false], ['s2', 'unchecked', 'unchecked', false]])
    assert.equal((await auto.getAutoCloneStatus(done.projectId)).status, 'done')

    // 参数不对：说人话
    await assert.rejects(auto.runAutoClone({ referenceVideoPath: '/elsewhere/x.mp4', productId: 'prodA' }), /参考视频文件不存在/)
    await assert.rejects(auto.runAutoClone({ referenceVideoPath: '/ref/hit.mp4', productId: 'gone' }), /找不到这个商品/)
    await assert.rejects(auto.runAutoClone({ referenceVideoPath: '/ref/hit.mp4', productId: 'noimg' }), /还没有商品图/)

    // 2. 第一轮有镜头没出视频 → 自动重跑一次 → 成了，没出成的镜头记成重试过
    autoRunCalls.length = 0
    behaviors = [failVideo, finish]
    const retried = await auto.runAutoClone({ referenceVideoPath: '/ref/hit2.mp4', productId: 'prodA', pollIntervalMs: 1000 })
    assert.equal(retried.status, 'done')
    assert.equal(autoRunCalls.length, 2)
    assert.deepEqual(retried.shotReports.filter((item) => item.retried).map((item) => item.shotId), ['s2'])

    // 有镜头可能已经扣过点：不整轮重跑
    autoRunCalls.length = 0
    behaviors = [(project: any) => { failVideo(project); project.shotVideoOutputs[1].error = 'fetch failed（这条视频可能已经扣过点了，不自动重做）' }, finish]
    const unsure = await auto.runAutoClone({ referenceVideoPath: '/ref/hit6.mp4', productId: 'prodA', pollIntervalMs: 1000 })
    assert.deepEqual([unsure.status, autoRunCalls.length], ['failed', 1])
    assert.match(unsure.error!, /可能已经扣过点/)

    // 两轮都没成：记失败，错误说哪一步、为什么
    autoRunCalls.length = 0
    behaviors = [failVideo, failVideo]
    const failed = await auto.runAutoClone({ referenceVideoPath: '/ref/hit3.mp4', productId: 'prodA', pollIntervalMs: 1000 })
    assert.equal(failed.status, 'failed')
    assert.equal(autoRunCalls.length, 2)
    assert.match(failed.error!, /「出分镜视频」没做成/)
    assert.equal(failed.shotReports.find((item) => item.shotId === 's2')!.videoQuality, 'failed')

    // 3. 卡住没进展：按超时失败（不重跑，超时就是超时）
    autoRunCalls.length = 0
    behaviors = [stuck]
    const stalled = await auto.runAutoClone({ referenceVideoPath: '/ref/hit4.mp4', productId: 'prodA', pollIntervalMs: 60_000, stallMs: 5 * 60_000, maxRetries: 0 })
    assert.equal(stalled.status, 'failed')
    assert.match(stalled.error!, /超过 5 分钟没有任何进展/)

    // 同一个项目防重入：两次同时开跑只跑一份
    autoRunCalls.length = 0
    behaviors = [finish]
    const draft = await (async () => { const id = `p${++seq}`; projects.set(id, { id, runMode: 'auto', referenceVideoPath: '/ref/x.mp4', productId: 'prodA', blueprint: { shots: [shot('s1', 0)] }, shotVideoOutputs: [], updatedAt: clock }); return id })()
    const [a, b] = await Promise.all([auto.runAutoClone({ cloneProjectId: draft, productId: 'prodA', pollIntervalMs: 1000 }), auto.runAutoClone({ cloneProjectId: draft, productId: 'prodA', pollIntervalMs: 1000 })])
    assert.equal(a.status, 'done')
    assert.equal(b.status, 'done')
    assert.equal(autoRunCalls.length, 1, '同一项目只跑一份')

    // 重启后：任务记录还是 running、这台电脑上没人在跑 → 查状态时接着跑
    autoRunCalls.length = 0
    behaviors = [stuck, finish]
    frozen = true
    const started = await auto.startAutoClone({ referenceVideoPath: '/ref/hit5.mp4', productId: 'prodA', pollIntervalMs: 1000 })
    assert.equal(started.status, 'running')
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(autoRunCalls.length, 1)
    // 「重启」：内存里正在跑的没了，任务记录还在
    auto.setAutoCloneTestDependencies(testDeps)
    frozen = false
    assert.equal(auto.isAutoCloneActive(started.projectId), false)
    assert.equal((await auto.getAutoCloneStatus(started.projectId)).status, 'running', '查状态时接上')
    assert.equal(auto.isAutoCloneActive(started.projectId), true)
    const resumed = await (async () => { for (let i = 0; i < 200; i += 1) { const s = await auto.getAutoCloneStatus(started.projectId); if (s.status !== 'running') return s; await new Promise((r) => setTimeout(r, 5)) } throw new Error('续跑没跑完') })()
    assert.equal(resumed.status, 'done')
    assert.equal(autoRunCalls.length, 2)

    /* ---------------------------------------------------------- 候选：同品类的爆款才提 */
    const radarRef = (id: string, desc: string, multiple: number) => ({ id: `radar:${id}`, source: 'radar' as const, title: desc, text: desc, score: multiple, evidence: `播放是平时的 ${multiple} 倍`, radarVideoId: id })
    const refs = [
      radarRef('r1', 'Cute earrings haul #earrings', 8),
      radarRef('r2', 'Vòng tay bạc đẹp lắm', 5),
      radarRef('r3', 'spring outfit dress try on', 9),
      { id: 'clone:old', source: 'library' as const, title: '爆款耳环复刻', text: '爆款耳环复刻 珍珠耳环', category: 'earring', productId: 'other', score: 3, evidence: '出了 12 单', videoPath: '/ref/old.mp4' },
    ]
    assert.equal(cand.cloneReferenceMatches({ category: 'ring' }, { text: 'Cute earrings haul #earrings' }), false, 'earring 不是 ring')
    assert.equal(cand.cloneReferenceMatches({ category: 'ring' }, { text: 'silver Ring set' }), true)
    assert.equal(cand.cloneReferenceMatches({ category: 'phone_case' }, { text: 'cute phone case for iphone' }), true, '带空格的英文关键词要认得出')
    assert.equal(cand.cloneReferenceMatches({ category: 'phone_case' }, { text: 'new iphone  case drop' }), true)
    assert.equal(cand.cloneReferenceMatches({ category: 'bracelet' }, { text: 'Vòng tay bạc đẹp lắm' }), true)
    assert.equal(cand.cloneReferenceMatches({ category: 'general' }, { text: 'anything' }), false, '通用分类认不出品类，不乱配')
    assert.equal(cand.cloneReferenceMatches({ category: '香薰蜡烛' }, { text: '这款香薰蜡烛太好闻了' }), true, '自定义分类按文字认')

    const needs = [
      { productId: 'e1', productName: '珍珠耳环', category: 'earring', why: '主力素材 ROI 从 3 掉到 1.2。' },
      { productId: 'b1', productName: '银手链', category: 'bracelet', why: '在投素材只有 1 条。' },
      { productId: 'c1', productName: '马克杯', category: 'general', why: '素材不够。' },
    ]
    const list = cand.candidatesFromCloneRefs({ needs, references: refs, recentKeys: new Set(), busyProducts: new Set() })
    assert.deepEqual(list.map((item) => item.key), ['clone:e1:clone:old', 'clone:b1:radar:r2'], '自己出过单的优先；马克杯找不到参考就不提')
    assert.equal(list[0]!.tool, 'clone_video')
    assert.match(list[0]!.reason, /ROI 从 3 掉到 1\.2。找到同品类的爆款：出了 12 单/)
    // 最近复刻过的同一条参考换下一条；正在复刻的商品不提
    const again = cand.candidatesFromCloneRefs({ needs, references: refs, recentKeys: new Set(['clone:e1:clone:old']), busyProducts: new Set(['b1']) })
    assert.deepEqual(again.map((item) => item.key), ['clone:e1:radar:r1'])

    /* ---------------------------------------------------------- 店长：等批准 → 开跑 → 跑完登记进内容库 */
    const { aiManager, setAiManagerTestDependencies } = await import('../src/main/modules/ai-manager/service')
    const now = new Date(2026, 11, 2, 10).getTime()
    const cloneState: Record<string, any> = {}
    const registered: any[] = []
    const startedClones: any[] = []
    setAiManagerTestDependencies({
      now: () => now,
      autopilotSettings: async () => ({ enabled: true, hour: 9, maxTasksPerDay: 3, mode: 'auto', includePublish: false }),
      autopilotProposals: async () => [
        { id: 'a1', kind: 'replenish', productId: 'e1', productName: '珍珠耳环', creativeId: '7100000000000000001', title: '照「主力」给「珍珠耳环」补一批变体', reason: '主力素材 ROI 从 3 掉到 1.2。', action: { type: 'plan', source: 'creative' }, status: 'pending' },
        { id: 'a2', kind: 'more_content', productId: 'c1', productName: '马克杯', creativeId: '7100000000000000002', title: '给「马克杯」补几条投放素材', reason: '素材不够。', action: { type: 'plan', source: 'creative' }, status: 'pending' },
      ] as any,
      gmv: () => ({ recommendations: [], campaigns: [] }),
      adTotals: () => ({ gmv: 0, cost: 0, adSource: 'none' as const, dataThrough: '', currency: '', recent: null, adIssue: null }),
      adConnection: () => 'none',
      profitRows: () => [],
      margins: () => new Map(),
      productNames: async () => new Map(),
      researchPicks: async () => [],
      publishDrafts: async () => [],
      startVariant: async () => ({ runId: 'run-1', conversationId: 'conv-1' }),
      variantStatus: async () => ({ status: 'running' }),
      complete: async () => { throw new Error('不用大模型') },
      productCategories: async () => new Map([['e1', 'earring'], ['c1', 'general']]),
      cloneReferences: async () => refs,
      startClone: async (payload) => { startedClones.push(payload); cloneState.pc1 = { status: 'running', shotReports: [] }; return { projectId: 'pc1' } },
      cloneStatus: async (id) => cloneState[id],
      registerClone: async (input) => { registered.push(input) },
    })
    await aiManager.saveSettings({ enabled: true, mode: 'auto', useAi: false })
    const run = await aiManager.run('manual')
    assert.equal(run.status, 'done')
    let state = await aiManager.state()
    assert.equal(state.settings.permissions.clone_video, 'approve', '默认等批准')
    assert.equal(state.settings.limits.clone_video, 2)
    const cloneProposal = state.pending.find((item) => item.tool === 'clone_video')
    assert.ok(cloneProposal, '耳环有同品类爆款 → 提议复刻')
    assert.equal(cloneProposal!.waitReason, 'needs_approval')
    assert.equal(state.pending.filter((item) => item.tool === 'clone_video').length, 1, '马克杯（通用）找不到参考就不提')

    const approved = await aiManager.approve(cloneProposal!.id)
    assert.equal(approved.status, 'done')
    assert.equal(startedClones[0].reference.videoPath, '/ref/old.mp4')
    state = await aiManager.state()
    let action = state.actions.find((item) => item.tool === 'clone_video')!
    assert.equal(action.status, 'running', '复刻要几十分钟：先记成进行中')
    assert.equal(action.cloneProjectId, 'pc1')
    assert.equal(action.route, '/clone/pc1')

    // 跑完：登记进内容库（来源是那条参考）
    cloneState.pc1 = { status: 'done', finalVideoPath: '/out/pc1.mp4', shotReports: [{ shotId: 's1', retried: true }, { shotId: 's2', retried: false }] }
    state = await aiManager.state()
    action = state.actions.find((item) => item.tool === 'clone_video')!
    assert.equal(action.status, 'done')
    assert.match(action.result!, /2 个镜头，其中 1 个自动重做过/)
    assert.deepEqual(registered, [{ projectId: 'pc1', productId: 'e1', sourceRef: 'clone:old', finalVideoPath: '/out/pc1.mp4' }])

    // 同一个商品 + 同一条参考不再提；换下一条雷达的
    await aiManager.run('manual')
    state = await aiManager.state()
    assert.equal(state.pending.find((item) => item.tool === 'clone_video')?.title.includes('Cute earrings'), true)

    // 失败：记「没做成」，巡检会提醒
    const next = state.pending.find((item) => item.tool === 'clone_video')!
    await aiManager.approve(next.id)
    cloneState.pc1 = { status: 'failed', error: '「出分镜视频」没做成：点数不够了', shotReports: [] }
    state = await aiManager.state()
    const failedAction = state.actions.find((item) => item.tool === 'clone_video' && item.status === 'failed')!
    assert.match(failedAction.result!, /点数不够/)

    console.log('clone-auto-clone smoke ok')
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error)
  process.exit(1)
})
