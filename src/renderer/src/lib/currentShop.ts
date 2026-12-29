import { ref } from 'vue'

/**
 * 现在在看哪家店：达人、库存补货、店铺商品共用一份，换页时跟着走。'' = 全部店铺。
 * 沿用达人页原来的存储位置，老用户上次选的店还在。
 */
const KEY = 'creatorHub.currentShop'
const read = () => {
  try {
    const saved = localStorage.getItem(KEY) || ''
    return saved === 'all' ? '' : saved
  } catch {
    return ''
  }
}
export const currentShopId = ref(read())
/** 打开页面时用：重新读一次，另一个窗口里换过店也跟得上 */
export const savedShop = () => (currentShopId.value = read())

export function rememberShop(id: string | undefined) {
  const next = !id || id === 'all' ? '' : id
  currentShopId.value = next
  try { localStorage.setItem(KEY, next || 'all') } catch { /* 存不了就只在这次打开里记着 */ }
}
