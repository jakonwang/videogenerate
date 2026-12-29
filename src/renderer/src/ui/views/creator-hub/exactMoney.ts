import { moneyNumberText } from '../../../../../shared/moneyInput'
import { formatMoney } from './creatorHubFormat'

/** 金额一分不差地显示（formatMoney 会四舍五入到整数，填 12.5 会看成 13） */
export const exactMoney = (value: number, currency: string) => `${moneyNumberText(value, currency)}${formatMoney(0, currency).slice(1)}`
