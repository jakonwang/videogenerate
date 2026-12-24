import { ref, watch } from 'vue'
import { cleanMoneyDays, type MoneyDays } from '../../../../../shared/creatorMoney'

/** 达人投入回报看哪段时间：总览、达人库、我的达人用同一个选择，三处的数字才对得上 */
const KEY = 'creatorHub.moneyDays'
const days = ref<MoneyDays>(cleanMoneyDays(localStorage.getItem(KEY)))
watch(days, (value) => localStorage.setItem(KEY, String(value)))
export const useMoneyDays = () => days

/** 「每投入 1 块收回几块」 */
export const timesText = (roi?: number) => (roi == null ? '—' : roi >= 100 ? Math.round(roi).toLocaleString('en-US') : roi.toFixed(2))
