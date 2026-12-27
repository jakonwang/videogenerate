import { AsyncLocalStorage } from 'node:async_hooks'
import type { TeamAccess } from '../../../src/shared/cloud/team'

/** 当前请求是哪个成员发起的（店主 = null）。http.ts 在处理请求前设置；计费、记录直接读，不用层层传参 */
const store = new AsyncLocalStorage<{ access: TeamAccess | null }>()
export const withTeamActor = <T>(access: TeamAccess | null, run: () => T): T => store.run({ access }, run)
export const currentTeamActor = (): TeamAccess | null => store.getStore()?.access ?? null
