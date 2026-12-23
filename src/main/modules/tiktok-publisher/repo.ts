import { join } from 'node:path'
import { isMainThread } from 'node:worker_threads'
import { getAppPaths } from '../../lib/paths'
import { backgroundRecordStore } from '../../lib/backgroundRecordStore'
import { noteSending } from '../../lib/alwaysOn'
import type { CreatokPublishTask } from './types'

const path = () => join(getAppPaths().dbDir, 'tiktok-creatok-publisher.json')
const STORE_NAMESPACE = 'tiktok-creatok-publisher-tasks'
let migrationPromise: Promise<{ migrated: number }> | null = null
/** 上次正在交的时候软件关了：平台可能已经收下，不能再交一次。每次打开软件、第一次读任务之前做 */
async function settleInterrupted() {
  const { items } = await backgroundRecordStore.list<CreatokPublishTask>(STORE_NAMESPACE, { limit: 10_000 })
  const stuck = items.filter((task) => task.state === 'uploading' && !task.remoteJobId)
  if (stuck.length) await backgroundRecordStore.upsertMany(STORE_NAMESPACE, stuck.map((task) => ({ ...task, state: 'result_unknown', error: { code: 'interrupted', message: '正在提交时软件关了，不确定平台收下没有。先到 TikTok 看一眼，别直接重发', resultUnknown: true }, updatedAt: Date.now() })) as unknown as Array<Record<string, unknown>>)
}
/** 测试用：模拟关掉软件再打开 */
export function resetPublisherRepoForTest() { migrationPromise = null }
function ensureMigrated() {
  migrationPromise ||= backgroundRecordStore.migrate(STORE_NAMESPACE, path(), 'tasks').then(async (result) => { if (isMainThread) await settleInterrupted(); return result })
  return migrationPromise
}
export const creatokPublisherRepo = {
  async list() { await ensureMigrated(); return (await backgroundRecordStore.list<CreatokPublishTask>(STORE_NAMESPACE, { limit: 10_000 })).items },
  async listPage(input: { offset?: number; limit?: number } = {}) { await ensureMigrated(); return backgroundRecordStore.list<CreatokPublishTask>(STORE_NAMESPACE, input) },
  async get(id: string) { await ensureMigrated(); return backgroundRecordStore.get<CreatokPublishTask>(STORE_NAMESPACE, id) },
  async remove(id: string) {
    await ensureMigrated()
    noteSending(id, false)
    return backgroundRecordStore.remove(STORE_NAMESPACE, id)
  },
  // 标成 uploading 就是正在交给平台：告诉看门程序先别急着关
  async upsert(task: CreatokPublishTask) { await ensureMigrated(); noteSending(task.id, task.state === 'uploading'); await backgroundRecordStore.upsert(STORE_NAMESPACE, task as unknown as Record<string, unknown>); return task },
  async upsertMany(tasks: CreatokPublishTask[]) {
    if (!tasks.length) return []
    await ensureMigrated()
    for (const task of tasks) noteSending(task.id, task.state === 'uploading')
    await backgroundRecordStore.upsertMany(STORE_NAMESPACE, tasks as unknown as Array<Record<string, unknown>>)
    return tasks
  },
}
