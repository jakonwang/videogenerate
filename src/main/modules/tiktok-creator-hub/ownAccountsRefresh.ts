/** 自己的号从哪来。只给主线程用：里面会带上发布、投放整套代码，后台线程引用了就起不来，所以单独一个文件。 */
import { cleanOwnHandle } from '../../../shared/creatorOwn'
import { AUTO_KEY, ownAccountList } from './ownAccounts'
import { creatorHubRepo } from './repo'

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
