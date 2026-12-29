/** 哪些是自己的号。名单存在达人中心自己的库里，后台线程也读得到；口径见 shared/creatorOwn.ts。 */
import { cleanOwnHandle, ownChecker, type OwnAccounts } from '../../../shared/creatorOwn'
import { creatorHubRepo } from './repo'

export const AUTO_KEY = 'ownAccountsAuto'
const MARKS_KEY = 'ownAccountsMarks'

export function ownAccountList(): OwnAccounts {
  return { auto: creatorHubRepo.getKv<string[]>(AUTO_KEY) || [], marks: creatorHubRepo.getKv<Record<string, boolean>>(MARKS_KEY) || {} }
}
export const isOwnCreator = () => ownChecker(ownAccountList())

/** 手动改：编号和账号名都记，换一家店看也认得 */
export function setOwnAccount(input: { creatorId?: string; handle?: string; own: boolean }): OwnAccounts {
  const keys = [String(input.creatorId || '').trim(), cleanOwnHandle(input.handle)].filter(Boolean)
  if (!keys.length) throw new Error('CREATOR_HUB_CREATOR_REQUIRED')
  const marks = { ...ownAccountList().marks }
  for (const key of keys) marks[key] = input.own === true
  creatorHubRepo.setKv(MARKS_KEY, marks)
  return ownAccountList()
}
