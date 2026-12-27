import { createHash } from 'node:crypto'
import { stat } from 'node:fs/promises'
import type { TeamRelayActor } from '../../../shared/cloud/team'
import { publishState } from './teamScopeData'

/**
 * 审批发布：成员提交时记下内容指纹，店主批准后电脑再算一遍，不一样就不发。
 * 指纹只算会发出去的内容和文件；状态、封面、检查结果变了不算改。
 */
type Task = Awaited<ReturnType<typeof publishState>>['tasks'][number]
const FIELDS = ['kind', 'sourceVideoPath', 'photoPaths', 'photoMode', 'photoProducts', 'connectionUid', 'noCart', 'productId', 'productTitle', 'productLinkTitle', 'videoTitle', 'description', 'tags', 'music', 'scheduleAt', 'timezone', 'precheckEnabled', 'aiGenerated', 'localProductId']
export const CONTENT_CHANGED = '内容已改，请重新提交'

/** 文件大小和修改时间：同一个路径换了文件也认得出；同一次里每个文件只看一次 */
function fileMarks() {
  const seen = new Map<string, Promise<string>>()
  return (path: string) => {
    if (!seen.has(path)) seen.set(path, stat(path).then((file) => `${file.size}:${file.mtimeMs}`, () => 'missing'))
    return seen.get(path)!
  }
}
async function stampOf(task: Task, markOf: (path: string) => Promise<string>) {
  const files = [task.sourceVideoPath, ...(task.photoPaths || [])].filter((path) => typeof path === 'string' && path)
  const marks = await Promise.all(files.map(markOf))
  return createHash('sha256').update(JSON.stringify([FIELDS.map((key) => task[key] ?? null), marks])).digest('hex')
}

/** 任务列表每行带上指纹、账号实际是哪几家店的（查不到是空的；限定店铺的成员看不到有别家店） */
export async function stampRows(rows: unknown, actor?: TeamRelayActor | null) {
  if (!Array.isArray(rows)) return rows
  const { tasks, shops, accountShops } = await publishState()
  const known = new Map(tasks.map((task) => [task.id, task]))
  const byAccount = await accountShops()
  const allowed = actor?.shops ? new Set(actor.shops.map((shop) => shop.key)) : null
  const markOf = fileMarks()
  return await Promise.all(rows.map(async (row: any) => {
    const task = known.get(row?.id)
    if (!task) return row
    const keys = [...(byAccount.get(task.connectionUid) || [])]
    const contentShops = allowed && keys.some((key) => !allowed.has(key)) ? [] : shops.filter((shop) => keys.includes(shop.id)).map((shop) => ({ key: shop.id, name: shop.name }))
    return { ...row, contentStamp: await stampOf(task, markOf), contentShops }
  }))
}

/** 批准的申请执行前：编号、内容要和提交时完全一样 */
export async function assertSameContent(expect: unknown, ids: unknown) {
  const stamps = (expect as { stamps?: Record<string, unknown> } | null)?.stamps
  const wanted = Array.isArray(ids) ? ids.map(String) : []
  const same = stamps && typeof stamps === 'object' && wanted.length > 0 && new Set(wanted).size === wanted.length
    && Object.keys(stamps).length === wanted.length && wanted.every((id) => Object.hasOwn(stamps, id))
  if (!same) throw new Error(CONTENT_CHANGED)
  const known = new Map((await publishState()).tasks.map((task) => [task.id, task]))
  const markOf = fileMarks()
  for (const id of wanted) {
    const task = known.get(id)
    if (!task || await stampOf(task, markOf) !== stamps[id]) throw new Error(CONTENT_CHANGED)
  }
}
