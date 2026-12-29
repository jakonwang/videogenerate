/** 自己的号：软件里连过的发布账号按账号名自动认，达人资料里也能手动改（手动的优先）。纯函数，界面和主进程共用。 */
export type OwnAccounts = {
  /** 自动认出来的账号名（小写、不带 @） */
  auto: string[]
  /** 手动改过的：键是达人编号或账号名，true = 是自己的号，false = 不是 */
  marks: Record<string, boolean>
}
export const NO_OWN: OwnAccounts = { auto: [], marks: {} }
export const cleanOwnHandle = (value?: string) => String(value || '').trim().replace(/^@/, '').toLowerCase()

/** 一次建好查得快的；几千行逐个问用它 */
export function ownChecker(own: OwnAccounts) {
  const auto = new Set(own.auto.map(cleanOwnHandle).filter(Boolean))
  return (row: { creatorId?: string; handle?: string }): boolean => {
    const handle = cleanOwnHandle(row.handle)
    return (row.creatorId ? own.marks[row.creatorId] : undefined) ?? (handle ? own.marks[handle] : undefined) ?? (handle ? auto.has(handle) : false)
  }
}
export type OwnCheck = ReturnType<typeof ownChecker>
