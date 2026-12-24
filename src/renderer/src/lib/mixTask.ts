import { taskStatusTone } from './taskStatus'

/** 混剪任务：总览和任务页共用 */
export type MixTask = {
  id: string
  createdAt: number
  productId: string
  templateId: string
  outPath: string
  status: 'queued' | 'running' | 'paused' | 'done' | 'error' | 'skipped' | 'cancelled'
  progress: number
  error?: string
  mix?: { formulaName: string; mode: 'auto' | 'ai'; title?: string }
}
export type MixTaskFilter = 'all' | 'running' | 'done' | 'error'

/** 没做完的（在跑、排队、暂停）都算「运行中」 */
export const isMixTaskActive = (task: MixTask) => ['running', 'queued', 'paused'].includes(task.status)

export function filterMixTasks(tasks: MixTask[], filter: MixTaskFilter) {
  if (filter === 'all') return tasks
  return tasks.filter((task) => (filter === 'running' ? isMixTaskActive(task) : task.status === filter))
}

/** 混剪工作台做的显示剪法，旧版模板混剪显示模板名 */
export function mixTaskMethod(task: MixTask, templateNames: Map<string, string>) {
  if (task.mix?.formulaName) return task.mix.mode === 'ai' ? `AI · ${task.mix.formulaName}` : task.mix.formulaName
  return templateNames.get(task.templateId) || task.templateId || '-'
}

export const mixTaskPill = (status: MixTask['status']) => `vg-pill--${taskStatusTone(status)}`

/** 今天 14:32 / 昨天 18:42，更早的写日期 */
export function shortTime(ts: number, locale: string) {
  if (!ts) return '-'
  const at = new Date(ts)
  const now = new Date()
  const time = at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false })
  const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime()) / 86_400_000)
  if (days === 0 || days === 1) return `${new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-days, 'day')} ${time}`
  const date = at.toLocaleDateString(locale, at.getFullYear() === now.getFullYear() ? { month: '2-digit', day: '2-digit' } : { year: 'numeric', month: '2-digit', day: '2-digit' })
  return `${date} ${time}`
}
