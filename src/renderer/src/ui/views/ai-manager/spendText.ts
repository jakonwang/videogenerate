import { useI18n } from 'vue-i18n'
import { PLATFORM_DISPLAY_NAMES } from '../../../../../shared/aiModels'
import type { SpendSum } from '../../../../../shared/spendLedger'

/** 金额一律人民币；有不知道价钱的，合计前面写「至少」 */
export function useSpendText() {
  const { t, locale } = useI18n()
  const money = (value: number, digits = 2) => new Intl.NumberFormat(String(locale.value), { style: 'currency', currency: 'CNY', minimumFractionDigits: 2, maximumFractionDigits: digits }).format(value)
  const total = (sum: SpendSum) => (sum.unpriced && sum.unpriced === sum.count ? t('aiManager.ledger.noPrice') : sum.unpriced ? t('aiManager.ledger.atLeast', { money: money(sum.yuan) }) : money(sum.yuan))
  const platformName = (platform: string) => (PLATFORM_DISPLAY_NAMES as Record<string, string>)[platform] || platform
  return { money, total, platformName }
}
