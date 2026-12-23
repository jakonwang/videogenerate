/**
 * 「视频发布」页手动提交前，用自动发布那两道关再看一遍：同一个文件发过的直接拦下，其余的列出来让人决定。
 * 只等几秒：先用存着的结果，画面来不及比的照实说，不卡住提交。
 */
import type { PublishCheck, PublishCheckInput, PublishCheckItem, PublishCheckReason } from '../../../shared/publishCheck'
import { guardClip, OWN_SOURCE_GAP_MS, type PublishHold } from '../../../shared/publishGuard'
import { isGeelarkAccount } from '../../../shared/geelark'
import type { MatrixAccountSettings } from '../../../shared/publishMatrix'
import { postedAtOf } from '../mix-studio/postMatch'
import { creatokPublisherRepo } from '../tiktok-publisher/repo'
import type { CreatokPublishTask } from '../tiktok-publisher/types'
import { refOfPost } from './ownLearning'
import { createClipGuard, isHanded, markFileSent, recordRelease, type ClipFacts } from './publishGuard'

type Deps = {
  now: () => number
  tasks: () => Promise<CreatokPublishTask[]>
  /** 商品 → 你指定的号 */
  homes: () => Promise<Record<string, { uid: string }>>
  rules: () => Promise<MatrixAccountSettings[]>
  /** 现读画面、文件最多用多久；整个检查最多等多久 */
  readMs: number
  stopMs: number
}
const defaults: Deps = {
  now: () => Date.now(),
  tasks: () => creatokPublisherRepo.list(),
  homes: async () => (await (await import('./service')).aiManager.settings()).autoPublish.homes,
  rules: async () => (await import('../tiktok-publisher/matrix')).publishMatrixService.accounts(),
  readMs: 3_000,
  stopMs: 6_000,
}
let deps = defaults
export function setManualPublishTestDependencies(next: Partial<Deps>) { deps = { ...defaults, ...next } }

const LATE = Symbol('late')
async function before<T>(until: number, work: Promise<T>): Promise<T | typeof LATE> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([work, new Promise<typeof LATE>((resolve) => { timer = setTimeout(() => resolve(LATE), Math.max(0, until - Date.now())) })])
  } finally { clearTimeout(timer) }
}

const whenOf = (task: CreatokPublishTask) => postedAtOf(task.tiktokVideoId || '') || Date.parse(task.scheduleAt || '') || task.updatedAt
/** 交给平台以后怎样了：posted 收下了；unsure 说不准；void 明确没发出去；planned 还没交 */
function fateOf(task: CreatokPublishTask): 'posted' | 'unsure' | 'void' | 'planned' {
  if (!isHanded(task)) return 'planned'
  if (task.state === 'failed') return task.error?.resultUnknown ? 'unsure' : 'void'
  if (task.state === 'uploading' || task.state === 'result_unknown') return 'unsure'
  return task.postCheck?.status === 'failed' ? 'void' : 'posted'
}

type Account = PublishCheckInput['accounts'][number]
type Scene = { facts: ClipFacts; home?: string; accounts: Account[]; paused: Set<string>; now: number }

/** 发到 uid 这个号有什么问题；only 是按规则该发的号 */
function judge({ facts, home, accounts, paused, now }: Scene, uid: string): { only?: string; reasons: PublishCheckReason[] } {
  const { source, kin, history = [] } = facts
  // 人已经选了这个号，暂停没暂停都算能用
  const list = [...accounts, ...(accounts.some((item) => item.uid === uid) ? [] : [{ uid, name: '' }])].map((item) => ({ ...item, paused: item.uid !== uid && paused.has(item.uid) }))
  const { only, holds } = guardClip({ source, kin, history, home, accounts: list, released: ['unknown'], now })
  const nameOf = (id?: string) => accounts.find((item) => item.uid === id)?.name || [...kin, ...history].find((item) => item.uid === id)?.name || (source.own && source.own.uid === id ? source.author : undefined)
  const styles = [...new Set(history.map((item) => item.uid))]
  const reasons: PublishCheckReason[] = []
  const own = holds.find((item) => item.code === 'own' && item.why !== 'stuck')
  if (own) {
    const at = source.postedAt
    reasons.push({ key: `own_${own.why}` as 'own_other' | 'own_nodate' | 'own_wait', name: nameOf(source.own?.uid), at, ...(own.why === 'wait' && at ? { until: at + OWN_SOURCE_GAP_MS } : {}) })
  }
  if (only && only !== uid && !(own && only === source.own?.uid)) {
    const key = kin.length ? 'kin' : home ? 'home' : styles.length === 1 ? 'style' : 'own'
    reasons.push({ key, name: nameOf(only), ...(key === 'kin' ? { at: kin.filter((item) => item.uid === only).sort((a, b) => Number(b.sent) - Number(a.sent) || a.at - b.at)[0]?.at } : {}) })
  } else if (!only && !own && holds.some((item) => item.code === 'own')) reasons.push({ key: 'own', name: nameOf(source.own?.uid) })
  if (!kin.length && !home && styles.length > 1 && !styles.includes(uid)) reasons.push({ key: 'style_many', name: styles.map((id) => nameOf(id) || id).join(' / ') })
  if (holds.some((item) => item.code === 'copy')) reasons.push({ key: 'copy', text: source.nearCopy?.why?.slice(0, 80) })
  return { only, reasons }
}

/** 同一个文件交过没有 */
function fileCheck(task: CreatokPublishTask, facts: ClipFacts, all: Map<string, CreatokPublishTask>, mates: Set<string>, accounts: Account[], now: number): Pick<PublishCheckItem, 'blocked'> & { reason?: PublishCheckReason } {
  const nameOf = (uid?: string, name?: string) => accounts.find((item) => item.uid === uid)?.name || name
  const files = facts.files || []
  const posted = files.filter((item) => fateOf(item) === 'posted').sort((a, b) => whenOf(a) - whenOf(b))[0]
  const sent = (at: number, name?: string) => ({ blocked: { key: at > now ? 'later' as const : 'sent' as const, at, name } })
  if (posted) return sent(whenOf(posted), nameOf(posted.connectionUid, posted.connectionName))
  const { marked } = facts
  if (marked) {
    const from = marked.taskId ? all.get(marked.taskId) : undefined
    // 记下来以后平台又说没发出去的、就是这条自己上次交的，不算发过
    const undone = marked.taskId ? marked.taskId === task.id || (from && fateOf(from) !== 'posted') : task.state === 'failed'
    if (!undone) return sent(marked.at, nameOf(marked.uid, marked.name))
  }
  const mate = files.find((item) => mates.has(item.id))
  if (mate) return { blocked: { key: 'batch', with: mate.id } }
  const unsure = files.find((item) => fateOf(item) === 'unsure')
  if (unsure) return { reason: { key: 'file_unsure', at: whenOf(unsure), name: nameOf(unsure.connectionUid, unsure.connectionName) } }
  const planned = files.find((item) => fateOf(item) === 'planned')
  return planned ? { reason: { key: 'file_planned', at: whenOf(planned), name: nameOf(planned.connectionUid, planned.connectionName) } } : {}
}

/** 换过去发得了：带货授权的号要关联商品、不能发不挂车的 */
const canCarry = (task: CreatokPublishTask, uid: string) => isGeelarkAccount(uid) || (Boolean(task.productId) && !task.noCart)

const CODE: Record<PublishCheckReason['key'], PublishHold | 'file' | undefined> = { kin: 'account', home: 'account', style: 'account', style_many: 'account', own: 'own', own_other: 'own', own_nodate: 'own', own_wait: 'own', copy: 'copy', file_unsure: 'file', file_planned: 'file', failed: undefined }
const NOTE: Record<PublishCheckReason['key'], string> = { kin: '同一批画面该发', home: '这款指定发', style: '这款一直发', style_many: '这款发过', own: '参考是自家旧片，该发', own_other: '参考是自家另一个号的', own_nodate: '参考是自家旧片，查不到日期', own_wait: '参考是自家旧片，没隔满 30 天', copy: '和原片很像', file_unsure: '同一个文件交过、说不准', file_planned: '同一个文件还排着', failed: '没检查成' }
/** 上一次查出来的，点「照样发」时照着记 */
const asked = new Map<string, PublishCheckReason[]>()

export const manualPublish = {
  async check(input: PublishCheckInput): Promise<PublishCheck> {
    const started = Date.now()
    const stop = started + deps.stopMs
    const accounts = (input.accounts || []).filter((item) => item?.uid).map((item) => ({ uid: String(item.uid), name: String(item.name || item.uid) }))
    const ready = await before(stop, Promise.all([deps.tasks(), deps.homes(), deps.rules()]))
    if (ready === LATE) throw new Error('发布前检查超时')
    const [all, homes, rules] = ready
    const byId = new Map(all.map((task) => [task.id, task]))
    const paused = new Set(rules.filter((item) => item.paused).map((item) => item.uid))
    const picked = input.ids.map((id) => byId.get(String(id))).filter((task): task is CreatokPublishTask => Boolean(task?.connectionUid) && task!.kind !== 'photo')
    const waiting = new Set(picked.map((task) => task.id))
    const guard = createClipGuard(started + deps.readMs)
    /** 这一批里前面几条当作已经排好，后面的跟着它们走 */
    const mates = new Map<string, CreatokPublishTask>()
    const items: PublishCheckItem[] = []
    let stopped = false
    for (const task of picked) {
      waiting.delete(task.id)
      asked.delete(task.id)
      const now = deps.now()
      const item: PublishCheckItem = { id: task.id, reasons: [] }
      let uid = task.connectionUid!
      try {
        if (stopped) item.late = true
        else {
          const tasks = all.filter((other) => !waiting.has(other.id) && fateOf(other) !== 'void').map((other) => mates.get(other.id) || other)
          const facts = await before(stop, guard.facts({ ref: refOfPost(task).split(':').slice(0, 2).join(':'), path: task.sourceVideoPath, productId: task.localProductId, taskId: task.id }, tasks, accounts))
          if (facts === LATE) { stopped = true; item.late = true }
          else {
            if (facts.rushed) item.late = true
            const file = fileCheck(task, facts, byId, new Set(mates.keys()), accounts, now)
            if (file.blocked) item.blocked = file.blocked
            else {
              // 排在以后发的，按那天算隔没隔满
              const scene: Scene = { facts, home: homes[task.localProductId || '']?.uid, accounts, paused, now: Math.max(now, Date.parse(task.scheduleAt || '') || 0) }
              const { only, reasons } = judge(scene, uid)
              item.reasons = file.reason ? [file.reason, ...reasons.filter((reason) => reason.key !== 'kin')] : reasons
              const target = only && only !== uid && !file.reason && !paused.has(only) && canCarry(task, only) ? accounts.find((entry) => entry.uid === only) : undefined
              if (target && !judge(scene, target.uid).reasons.length) { item.move = target; uid = target.uid }
            }
          }
        }
      } catch (error: any) {
        console.warn('[manual-publish] 这条没检查成', task.id, error?.message || error)
        item.reasons = [{ key: 'failed' }]
      }
      if (!item.blocked) mates.set(task.id, { ...task, state: 'ready', remoteJobId: undefined, error: undefined, connectionUid: uid, connectionName: accounts.find((entry) => entry.uid === uid)?.name || task.connectionName, scheduleAt: task.scheduleAt || new Date(now).toISOString() })
      if (item.reasons.length) asked.set(task.id, item.reasons)
      if (item.blocked || item.reasons.length || item.late) items.push(item)
    }
    return { items }
  },

  /** 人点了「照样发」：一条一条留记录 */
  async release(ids: string[]) {
    for (const id of ids) {
      const task = await creatokPublisherRepo.get(String(id))
      if (!task) continue
      const reasons = asked.get(task.id) || [{ key: 'failed' as const }]
      const codes = [...new Set(reasons.map((item) => CODE[item.key]).filter((code): code is PublishHold | 'file' => Boolean(code)))]
      await recordRelease({ ref: refOfPost(task), title: task.videoTitle || '', codes, reason: reasons.map((item) => [NOTE[item.key], item.name, item.text].filter(Boolean).join(' ')).join('；'), at: deps.now(), manual: { taskId: task.id, uid: task.connectionUid } })
      asked.delete(task.id)
    }
    return true
  },

  /** 交出去了：记住这个文件是哪天、哪个号发的 */
  async sent(tasks: CreatokPublishTask[]) {
    for (const task of tasks) if (task.kind !== 'photo' && task.sourceVideoPath && fateOf(task) === 'posted') await markFileSent(task.sourceVideoPath, whenOf(task), { uid: task.connectionUid, name: task.connectionName, taskId: task.id })
  },
}
