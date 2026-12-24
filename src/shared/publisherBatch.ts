/** 视频发布页「应用修改」：算出每条任务要改哪些字段。只算不存，没给的字段一律不动。 */
export type PublisherBatchTask = {
  id: string
  state?: string
  connectionUid?: string
  productId?: string
  productTitle?: string
  videoTitle?: string
  description?: string
  scheduleAt?: string | number
  music?: unknown
}

export type PublisherBatchForm = {
  /** empty 只填空白；all 覆盖已有内容 */
  mode: 'empty' | 'all'
  /** 在批量面板里明确选了要换的账号才给 */
  account?: string
  product?: { id: string; title?: string; linkTitle?: string }
  /** value 为空 = 清掉音乐（只在 all 时有用） */
  music?: { value?: unknown }
  title?: string
  description?: string
  /** stepMinutes：每条往后错开几分钟，0 = 同一时间 */
  schedule?: { start: number; stepMinutes: number }
}

export type PublisherBatchPatch = {
  connectionUid?: string
  productId?: string
  productTitle?: string
  productLinkTitle?: string
  music?: unknown
  videoTitle?: string
  description?: string
  scheduleAt?: string
}

export function planPublisherBatch(tasks: PublisherBatchTask[], selectedIds: string[], form: PublisherBatchForm) {
  const selected = new Set(selectedIds.map(String))
  const blank = (value: unknown) => (typeof value === 'string' ? !value.trim() : !value)
  const open = (value: unknown) => form.mode === 'all' || blank(value)
  const changes: Array<{ id: string; patch: PublisherBatchPatch }> = []
  let slot = 0
  for (const task of tasks) {
    if (!selected.has(String(task.id)) || task.state === 'published') continue
    const patch: PublisherBatchPatch = {}
    if (form.account && open(task.connectionUid)) patch.connectionUid = form.account
    if (form.product?.id && open(task.productId)) {
      patch.productId = form.product.id
      patch.productTitle = form.product.title || task.productTitle
      patch.productLinkTitle = form.product.linkTitle?.trim() || undefined
    }
    if (form.music && open(task.music) && (form.music.value || task.music)) patch.music = form.music.value || undefined
    if (form.title && open(task.videoTitle)) patch.videoTitle = form.title
    if (form.description?.trim() && open(task.description)) patch.description = form.description.trim()
    if (form.schedule && open(task.scheduleAt)) {
      // 依次错开只数真正要改时间的，跳过的不占位置
      patch.scheduleAt = new Date(form.schedule.start + slot * form.schedule.stepMinutes * 60_000).toISOString()
      slot += 1
    }
    if (Object.keys(patch).length) changes.push({ id: String(task.id), patch })
  }
  return changes
}
