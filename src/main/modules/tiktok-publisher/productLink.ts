import { dirname } from 'node:path'
import type { CreatokPublishTask } from './types'
import { creatokPublisherRepo } from './repo'

/**
 * 发布任务没记是哪个商品（以前从复刻作品导进来的都没记）：
 * 按视频所在目录找回复刻项目，把项目绑定的商品补进任务，发布中心就能显示款号。
 * 每条任务本次运行只认一次，认不出也不再反复查。
 */

const checked = new Set<string>()
const dirKey = (path: string) => dirname(String(path || '')).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()

export async function linkTaskProducts(tasks: CreatokPublishTask[]): Promise<CreatokPublishTask[]> {
  const pending = tasks.filter((task) => !task.localProductId && task.sourceVideoPath && !checked.has(task.id))
  if (!pending.length) return tasks
  for (const task of pending) checked.add(task.id)
  let byDir = new Map<string, string>()
  try {
    const { cloneRepo } = await import('../clone/repo')
    for (const project of await cloneRepo.listProjects()) {
      const productId = project.productId || project.boundProductSnapshot?.id || ''
      if (productId && project.outputDir) byDir.set(dirKey(`${project.outputDir}/x`), productId)
    }
  } catch {
    byDir = new Map()
  }
  if (!byDir.size) return tasks
  const updated = new Map<string, CreatokPublishTask>()
  for (const task of pending) {
    const productId = byDir.get(dirKey(task.sourceVideoPath))
    if (!productId) continue
    try {
      updated.set(task.id, await creatokPublisherRepo.upsert({ ...task, localProductId: productId }))
    } catch { /* 补不上下次启动再补 */ }
  }
  return updated.size ? tasks.map((task) => updated.get(task.id) || task) : tasks
}
