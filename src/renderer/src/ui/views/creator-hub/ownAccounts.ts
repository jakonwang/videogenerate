/** 自己的号：几张名单、资料、今天页共用一份，改了一处全都跟着变。 */
import { computed, shallowRef } from 'vue'
import { NO_OWN, ownChecker, type OwnAccounts } from '../../../../../shared/creatorOwn'

const own = shallowRef<OwnAccounts>(NO_OWN)
const check = computed(() => ownChecker(own.value))
let readAt = 0

export function useOwnAccounts() {
  if (Date.now() - readAt > 10 * 60_000) {
    readAt = Date.now()
    // 读不到就先不标，下次打开再读
    window.api.tiktokCreatorHub.ownAccounts().then((value) => { own.value = value }).catch(() => { readAt = 0 })
  }
  return {
    isOwn: (row: { creatorId?: string; handle?: string }) => check.value(row),
    async setOwn(input: { shopId: string; creatorId?: string; handle?: string; own: boolean }) { own.value = await window.api.tiktokCreatorHub.setOwnAccount(input) },
  }
}
