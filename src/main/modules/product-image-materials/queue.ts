import { mayStartJob, onAutomationBack } from '../../lib/teamGate'
import { rememberJobMember, withJobMember } from '../../lib/teamMember'

const keyOf = (batchId: string) => `image-materials:${batchId}`
/** 这一批现在能不能做：店主都能；成员只做自己点的 */
export const mayProcessBatch = (batch: { id: string; createdAt?: number }) => mayStartJob({ createdAt: batch.createdAt, key: keyOf(batch.id) })
/** 新建、点重试时记下是谁点的 */
export const rememberBatchMember = (batchId: string) => rememberJobMember(keyOf(batchId))

export class ProductImageMaterialsQueue {
  private pending = new Map<string, number>()
  private running = false
  private processor: ((batchId: string) => Promise<'paused' | void>) | null = null

  setProcessor(processor: (batchId: string) => Promise<'paused' | void>) {
    this.processor = processor
    onAutomationBack(() => this.drain())
  }

  schedule(batchId: string, createdAt = 0) {
    const id = String(batchId || '').trim()
    if (!id) return
    this.pending.set(id, createdAt)
    void this.drain()
  }

  getState() {
    return {
      running: this.running,
      pendingCount: this.pending.size,
    }
  }

  private async drain() {
    if (this.running || !this.processor) return
    this.running = true
    try {
      for (;;) {
        // 换了人：别人排的先留着，等店主回来
        const [next, createdAt] = [...this.pending].find(([id, at]) => mayProcessBatch({ id, createdAt: at })) ?? []
        if (!next) break
        this.pending.delete(next)
        try {
          if ((await withJobMember(keyOf(next), () => this.processor!(next))) === 'paused') this.pending.set(next, createdAt ?? 0)
        } catch (error) {
          console.error('[product-image-materials] queue processor failed', error)
        }
      }
    } finally {
      this.running = false
      if ([...this.pending].some(([id, createdAt]) => mayProcessBatch({ id, createdAt }))) void this.drain()
    }
  }
}

export const productImageMaterialsQueue = new ProductImageMaterialsQueue()
