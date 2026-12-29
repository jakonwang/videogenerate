/** 哪些是自己的号。名单存在达人中心自己的库里，后台线程也读得到；口径见 shared/creatorOwn.ts。 */
import { cleanOwnHandle, ownChecker, type OwnAccounts } from '../../../shared/creatorOwn'
import { creatorHubRepo } from './repo'

const AUTO_KEY = 'ownAccountsAuto'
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

let reading: Promise<void> | null = null
/** 把「发布」里连过的号、投放里认出来的自家号抄过来；慢的那部分（问平台）在后面补，不挡界面 */
export function refreshOwnAccounts(): Promise<void> {
  reading ||= (async () => {
    const { ownAccounts, warmAuthors } = await import('../content-hub/referenceAuthor')
    const copy = async () => {
      // 名字里带空格的是昵称，不是账号名
      const names = (await ownAccounts()).names.map(cleanOwnHandle).filter((name) => name && !/\s/.test(name)).sort()
      if (names.join('|') !== ownAccountList().auto.join('|')) creatorHubRepo.setKv(AUTO_KEY, names)
    }
    await copy()
    void warmAuthors([]).then(copy).catch(() => undefined)
  })().catch((error) => console.warn('[creator-hub] 自己的号没读到', error instanceof Error ? error.message : error)).finally(() => { reading = null })
  return reading
}
