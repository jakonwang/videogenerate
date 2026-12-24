import type { ElectronCookieDetails } from './cookies'

export type CookieStep = { set: number; failed: number }

export type CookieImportDeps<Snapshot> = {
  /** 把这份 Cookie 放进某个登录分区（替换掉原来的） */
  apply: (id: string, cookies: ElectronCookieDetails[]) => Promise<CookieStep>
  snapshot: (id: string) => Promise<Snapshot>
  restore: (id: string, snapshot: Snapshot) => Promise<void>
  /** 清空一个登录分区 */
  clear: (id: string) => Promise<void>
}

/**
 * 导入 Cookie：先放到临时分区核对是哪个店，核对通过才换掉正式的。
 * 核对失败、贴错店、断网、换到一半出错、存记录出错，店里原来的登录都原样留着，临时分区清干净。
 * decide 返回要更新的店；返回 undefined 就是新店，临时分区直接留给它用。
 */
export async function importIntoShop<Account, Result, Snapshot>(
  deps: CookieImportDeps<Snapshot>,
  input: {
    stagingId: string
    cookies: ElectronCookieDetails[]
    /** 打开后台读账号；不对就抛错 */
    verify: (stagingId: string) => Promise<Account>
    decide: (account: Account) => { id: string } | undefined
    save: (account: Account, base: { id: string } | undefined) => Result
  },
): Promise<Result> {
  let keepStaging = false
  try {
    const staged = await deps.apply(input.stagingId, input.cookies)
    const account = await input.verify(input.stagingId)
    const base = input.decide(account)
    if (!base) {
      const result = input.save(account, undefined)
      keepStaging = true
      return result
    }
    const before = await deps.snapshot(base.id)
    try {
      const applied = await deps.apply(base.id, input.cookies)
      // 核对时放得进去、这里却少了几个：登录是残的，不能用
      if (applied.failed > staged.failed) throw new Error('CREATOR_HUB_COOKIE_SET_FAILED')
      return input.save(account, base)
    } catch (error) {
      await deps.restore(base.id, before)
      throw error
    }
  } finally {
    if (!keepStaging) await deps.clear(input.stagingId)
  }
}
