/** 手机审核 · AI 员工的计划：等你点头才开始做的 */
import { estimatePlanCost } from '../../content-hub/costEstimate'
import type { AgentRun, AgentWorkflowStep } from '../../agent-os/types'
import type { Item, RunResult, Source } from '../types'
import { BODY_MAX, problemOf } from './review'

type Decide = { runId: string; revision: number; planHash: string; channel: 'feishu'; approverId: string }
export type AgentRunSourceDeps = {
  read: () => Promise<{ runs: AgentRun[]; steps: AgentWorkflowStep[] }>
  approve: (input: Decide) => Promise<unknown>
  reject: (input: Decide) => Promise<unknown>
  now: () => number
}

const service = async () => (await import('../../agent-os/service')).agentOsService
const defaults: AgentRunSourceDeps = {
  read: async () => (await import('../../agent-os/store')).agentOsStore.read(),
  approve: async (input) => (await service()).approveRun(input),
  reject: async (input) => (await service()).rejectRun(input),
  now: () => Date.now(),
}

/** 放了一周没人理的旧计划不再推到手机上 */
const KEEP = 7 * 86_400_000
const failed = (message: string): RunResult => ({ status: 'failed', message })
const plain = (error: unknown) => {
  const message = problemOf(error)
  if (/not waiting for approval/i.test(message)) return '这条已经处理过了'
  if (/version or digest has changed/i.test(message)) return '计划改过了，请看新的再定'
  if (/does not exist/i.test(message)) return '这个计划找不到了'
  return message
}
/** 软件存的英文原因不直接给店主看 */
const reason = (error?: string) => (error && /[一-龥]/.test(error) ? `：${error.slice(0, 160)}` : '')

export function createAgentRunSource(overrides: Partial<AgentRunSourceDeps> = {}): Source {
  const deps = { ...defaults, ...overrides }
  const fresh = (run: AgentRun) => run.updatedAt + KEEP > deps.now()

  function toItem(run: AgentRun, all: AgentWorkflowStep[]): Item | null {
    const revision = run.revisions.find((entry) => entry.version === run.activeRevision)
    if (!revision) return null
    const steps = all.filter((step) => step.runId === run.id && step.revision === run.activeRevision).sort((a, b) => a.order - b.order)
    const cost = estimatePlanCost(steps)
    const spends = [cost.modelCalls ? `约 ${cost.modelCalls} 次生成` : '', cost.accountCredits ? `约 ${cost.accountCredits} 次账号额度` : '', `约 ${cost.minutes} 分钟`].filter(Boolean)
    // 一项最多显示 200 字，步骤放正文里才看得全
    const body = [revision.summary, `步骤：\n${steps.map((step, index) => `${index + 1}. ${step.title}`).join('\n') || '没有步骤'}`].filter(Boolean).join('\n\n')
    const desktopReason = body.length > BODY_MAX ? '计划太长，手机上看不全' : undefined
    return {
      source: 'agentRun',
      sourceId: run.id,
      kind: 'agentRun',
      topic: run.id,
      version: `${revision.version}:${revision.hash}`,
      title: `AI 计划等你同意（${run.shortId}）`,
      reason: body,
      facts: [
        { label: '预计花费', value: spends.join('，') },
        ...(cost.dangerousSteps.length ? [{ label: '注意', value: cost.dangerousSteps.join('\n') }] : []),
        ...(cost.notes.length ? [{ label: '明细', value: cost.notes.join('\n') }] : []),
      ],
      media: [],
      actions: ['approve', 'reject'],
      risk: { approve: desktopReason ? 'desktopOnly' : 'confirm' },
      desktopReason,
      irreversible: true,
      urgent: false,
      expiresAt: run.updatedAt + KEEP,
    }
  }

  return {
    name: 'agentRun',
    async list() {
      const db = await deps.read()
      return db.runs.filter((run) => run.status === 'waiting_approval' && fresh(run)).flatMap((run) => toItem(run, db.steps) || [])
    },
    async get(sourceId) {
      const db = await deps.read()
      const run = db.runs.find((entry) => entry.id === sourceId)
      if (!run) return { state: 'gone' }
      if (run.status !== 'waiting_approval') return { state: 'handled' }
      const item = fresh(run) ? toItem(run, db.steps) : null
      return item ? { state: 'open', item } : { state: 'gone' }
    },
    async run(item, action) {
      if (action !== 'approve' && action !== 'reject') return failed('这条不能这样处理')
      try {
        const now = await this.get(item.sourceId)
        if (now.state !== 'open') return failed(now.state === 'handled' ? '这条已经处理过了' : '这个计划找不到了，或者放太久了')
        if (now.item.version !== item.version) return failed('计划改过了，请看新的再定')
        if (action === 'approve' && now.item.desktopReason) return failed(`只能到电脑上批：${now.item.desktopReason}`)
        const cut = item.version.indexOf(':')
        const input: Decide = { runId: item.sourceId, revision: Number(item.version.slice(0, cut)), planHash: item.version.slice(cut + 1), channel: 'feishu', approverId: 'chat-approval' }
        if (action === 'reject') {
          await deps.reject(input)
          return { status: 'done', message: '已取消这个计划，没有开始做' }
        }
        await deps.approve(input)
        return { status: 'running', message: '已同意，开始做了', followId: item.sourceId }
      } catch (error) {
        return failed(plain(error))
      }
    },
    async follow(followId) {
      const run = (await deps.read()).runs.find((entry) => entry.id === followId)
      if (!run) return { status: 'unknown', message: '这个计划的记录找不到了，请到电脑上看结果' }
      if (run.status === 'completed') return { status: 'done', message: run.warningCount ? `做完了，有 ${run.warningCount} 处提醒，请到电脑上看` : '做完了' }
      if (run.status === 'failed') return failed(`没做成${reason(run.error)}，请到电脑上看`)
      if (run.status === 'cancelled') return failed('已在电脑上取消')
      if (run.status === 'paused') return { status: 'running', message: '停下来了，要到电脑上确认才会接着做', followId }
      return { status: 'running', message: '正在做', followId }
    },
  }
}
