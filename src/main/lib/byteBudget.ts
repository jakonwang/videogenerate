/**
 * 同时在传的图片总量封顶：超过就排队，前面的传完再放。
 * 单个就超过上限的，等前面都传完单独放行，不会卡死。
 */
export function createByteBudget(maxBytes: number) {
  let used = 0
  const waiting: Array<{ bytes: number; go: () => void }> = []
  const pump = () => {
    while (waiting.length && (!used || used + waiting[0]!.bytes <= maxBytes)) {
      const next = waiting.shift()!
      used += next.bytes
      next.go()
    }
  }
  return {
    async run<T>(bytes: number, task: () => Promise<T>): Promise<T> {
      await new Promise<void>((go) => { waiting.push({ bytes, go }); pump() })
      try {
        return await task()
      } finally {
        used -= bytes
        pump()
      }
    },
    stats: () => ({ used, waiting: waiting.length }),
  }
}

/** 看图请求共用：图片原始大小合计 24MB（转成文字再拼进请求，大约占 3 倍） */
export const visionBudget = createByteBudget(24 * 1024 * 1024)
