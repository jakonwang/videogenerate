/** Claude 看投放、管达人、处理店长的待批准事项 */
import type { AiManagerProposal } from '../../../../shared/aiManager'
import { plainProblem } from '../../../../shared/managerProblem'
import { adsSkills, checkAdProposal } from './growthOpsAds'
import { creatorSkills } from './growthOpsCreators'
import { deps, errorText, hideContacts, list, text, when } from './growthOpsDeps'
import type { ClaudeSkill, ClaudeSkillContext, ClaudeSkillGroup } from './types'

export { setGrowthOpsTestDependencies } from './growthOpsDeps'

/** 待批准的事按它是哪一块的，归到对应的开关 */
const GROUP: Record<AiManagerProposal['area'], ClaudeSkillGroup> = { content: 'make', publish: 'publish', ads: 'ads', launch: 'product', creators: 'creators' }
const NAME: Partial<Record<ClaudeSkillGroup, string>> = { make: '出片', publish: '发布', ads: '投放', product: '商品', creators: '达人' }
const WORD: Record<string, string> = { running: '还在做', done: '做好了', failed: '没做成', blocked: '被规则拦下', undone: '已撤销' }
const waiting = (item: AiManagerProposal, now: number) => (item.status === 'pending' && item.expiresAt > now) || item.status === 'failed'

async function readProposals(_command: any, context: ClaudeSkillContext) {
  const rows = (await deps.manager()).proposals.filter((item) => waiting(item, context.now()))
  return {
    do: 'proposals', status: 'done' as const, message: `${rows.length} 件等你批`,
    detail: rows.map((item) => ({
      id: item.id, group: GROUP[item.area], title: item.title, reason: item.reason, whyWait: item.waitNote, change: item.change, cost: item.evidence?.cost, impact: item.evidence?.impact && `${item.evidence.impact.label} ${item.evidence.impact.value}`,
      shop: item.shopName, product: item.productName, reminderOnly: item.tool === 'reminder' || undefined, lastError: item.error && plainProblem(item.error), mustBeUser: item.status === 'failed' || undefined, canUndo: item.undoable, expiresAt: when(item.expiresAt),
      people: item.people?.map((person) => ({ id: person.id, handle: person.handle, about: hideContacts(person.sub), note: hideContacts(person.note), advice: person.advice })),
      chats: item.chats?.map((chat) => ({ id: chat.id, handle: chat.handle, them: hideContacts(chat.them), themZh: hideContacts(chat.themZh), reply: hideContacts(chat.reply), replyZh: hideContacts(chat.replyZh) })),
    })),
  }
}

async function readActions(command: any, context: ClaudeSkillContext) {
  const top = Math.min(200, Math.max(1, Math.round(Number(command.top)) || 30))
  const rows = [...(await deps.manager()).actions].sort((a, b) => b.at - a.at).slice(0, top)
  return {
    do: 'actions', status: 'done' as const, message: `最近 ${rows.length} 件`,
    detail: rows.map((item) => ({
      id: item.id, at: when(item.at), title: item.title, change: item.change, reason: hideContacts(item.reason), by: item.by === 'approved' ? '你批准的' : (item.key?.includes('claude') || item.reason.startsWith('Claude ')) ? 'Claude 办的' : item.by === 'auto' ? '店长自己做的' : '规则拦下的',
      status: WORD[item.status] || item.status, result: item.result && hideContacts(plainProblem(item.result)), canUndo: Boolean(item.undo && item.status === 'done' && !item.undoneAt && item.undo.until > context.now()),
    })),
  }
}

/** 找到这一件，并按它的种类查开关；查不到开关就不做 */
async function pick(command: any, context: ClaudeSkillContext, approving = false) {
  const id = text(command.id, 60)
  const item = (await deps.manager()).proposals.find((entry) => entry.id === id)
  if (!item || !waiting(item, context.now())) throw new Error('这件不在待批准里：可能处理过、过期了，或被今天的新计划换掉了')
  if (approving && item.status !== 'pending') throw new Error(`没做「${item.title}」：上次没做成，或做到一半断了，要你先去核对，再自己在「AI 店长」里批`)
  const group = GROUP[item.area]
  if (!group || !context.groupOn || !await context.groupOn(group)) throw new Error(`没做「${item.title}」：${NAME[group] || '这类事'}这组开关没打开`)
  return item
}

async function approve(command: any, context: ClaudeSkillContext) {
  const item = await pick(command, context, true)
  const exclude = [...new Set(list(command.exclude).map((id) => text(id, 80)))]
  const members = new Set([...(item.people || []), ...(item.chats || [])].map((entry) => entry.id))
  if (exclude.some((id) => !members.has(id))) throw new Error('要去掉的人不在这件事里，没做')
  // 投放的和 ads_change 走同一套检查：上限、幅度、冷却、刹车都不因为换成「批准」就放过
  if (item.tool !== 'reminder' && (item.area === 'ads' || item.key.startsWith('gmv:'))) {
    const wait = await checkAdProposal(item, command, context)
    if (wait) return wait
  }
  let result: AiManagerProposal
  try {
    result = await deps.approve(item.id, exclude.length ? { exclude } : undefined)
  } catch (error) {
    const why = plainProblem(errorText(error))
    // 还原样等着的，就是没动手；别的说不准
    const now = (await deps.manager().catch(() => null))?.proposals.find((entry) => entry.id === item.id)
    if (now && now.status === item.status) throw new Error(`没做「${item.title}」：${why}`)
    return { do: 'approve', status: 'partial' as const, message: `「${item.title}」说不准做成没有（${why}），先看「做过的事」，别再批` }
  }
  if (result.status === 'failed') {
    return { do: 'approve', status: 'failed' as const, message: `批了「${item.title}」，但没做成：${plainProblem(result.error || '没说原因')}。再批之前先到平台核对` }
  }
  const action = (await deps.manager()).actions.find((entry) => entry.id === result.actionId)
  const running = action?.status === 'running'
  const queued = Boolean(action?.taskIds?.length)
  return {
    do: 'approve', status: running || queued ? 'partial' as const : 'done' as const,
    message: `${item.tool === 'reminder' ? '知道了' : '批准了'}「${item.title}」${running || queued ? '，已经开始，还没做完，别再批' : ''}${action?.result ? `：${action.result}` : ''}`,
    detail: { action: action?.id, canUndo: Boolean(action?.undo) },
  }
}

async function skip(command: any, context: ClaudeSkillContext) {
  const item = await pick(command, context)
  await deps.skip(item.id)
  return { do: 'skip', status: 'done' as const, message: `跳过了「${item.title}」${item.tool === 'reminder' ? '' : '，7 天内不再提'}` }
}

const groupOf = async (command: any) => GROUP[(await deps.manager()).proposals.find((item) => item.id === text(command?.id, 60))?.area || 'creators']
const needId = (command: any) => { if (!text(command.id)) throw new Error('没写是哪一件（id），先用 proposals 看编号') }

export const growthOpsSkills: ClaudeSkill[] = [
  { do: 'proposals', group: 'read', about: '看店长等你批准的事：编号、内容、理由、要花多少、涉及谁', example: { do: 'proposals' }, max: 1, run: readProposals },
  { do: 'actions', group: 'read', about: '看最近做过什么、结果怎样、能不能撤。top 写看几条', example: { do: 'actions', top: 30 }, max: 1, run: readActions },
  ...adsSkills,
  ...creatorSkills,
  { do: 'approve', group: 'creators', groupOf, about: '批准店长的一件待办，要打开这件事对应的那组开关。exclude 写要去掉的人（proposals 里 people / chats 的 id）。mustBeUser 的只能用户自己批。投放的会按 ads_change 的规则重新核对，回「要你点头」时做法也一样', example: { do: 'approve', id: '待批准的编号' }, max: 10, check: needId, run: approve },
  { do: 'skip', group: 'creators', groupOf, about: '跳过店长的一件待办，7 天内不再提', example: { do: 'skip', id: '待批准的编号' }, max: 10, check: needId, run: skip },
]
