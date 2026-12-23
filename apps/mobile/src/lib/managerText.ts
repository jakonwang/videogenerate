import type { AiManagerDigestLine } from '@shared/aiManager'

/** 店长总览里的一行 → 中文。文案用电脑端那份（locales/ai-manager/zh-CN.json）；认不出的种类不显示编码，换成一句能看懂的 */
export function managerLineText(line: AiManagerDigestLine, words: unknown): string {
  const say = (path: string, values: Record<string, unknown> = {}) => {
    const text = path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], words)
    return typeof text === 'string' ? text.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? '')) : ''
  }
  if (typeof line === 'string') return line
  const { problem } = line
  let what = problem
    ? problem.key === 'videoOffline' ? say('alerts.videos', { count: problem.count }) : say('alerts.failed', { count: problem.count, tool: say(`tool.${problem.tool}.label`) || '店长的事' })
    : line.key ? say(`digest.work.${line.key}`, line.values) : line.text || ''
  if (!what) what = line.text || '有件事要你在电脑上看一下'
  what += (line.links || []).map((item) => item.text).filter(Boolean).join('、')
  if (line.lead) what = say(`digest.lead.${line.lead}`, { what }) || what
  return line.more ? say('digest.more', { what, count: line.more }) || what : what
}
