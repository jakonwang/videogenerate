/** 排队用的通道：所有任务共用一个上限，用户手动开的先走；任务停掉时，还在排队的马上退出 */
export class Lane {
  private busy = 0
  private waiting: Array<{ id: string; urgent: boolean; go: () => void; leave: (error: Error) => void }> = []

  constructor(private readonly limit: number) {}

  /** already：东西已经在平台上了，不用等位置，但要占一格，新的才不会超 */
  async run<T>(id: string, urgent: boolean, task: () => Promise<T>, already = false): Promise<T> {
    if (!already && this.busy >= this.limit) await new Promise<void>((go, leave) => this.waiting.push({ id, urgent, go, leave }))
    else this.busy += 1
    try {
      return await task()
    } finally {
      this.busy -= 1
      while (this.busy < this.limit && this.waiting.length) {
        const [next] = this.waiting.splice(Math.max(0, this.waiting.findIndex((item) => item.urgent)), 1)
        this.busy += 1
        next!.go()
      }
    }
  }

  drop(id: string | undefined, error: Error) {
    const out = this.waiting.filter((item) => !id || item.id === id)
    this.waiting = this.waiting.filter((item) => !out.includes(item))
    for (const item of out) item.leave(error)
  }
}
