import { useI18n } from 'vue-i18n'
import { askConfirm } from '@/lib/askUser'
import { useDialogLayer, type DialogLayerOptions } from '@/ui/composables/useDialogLayer'

/** 达人管理的弹窗：useDialogLayer + 「内容还没保存」的问话 */
export function useChDialog(options: Omit<DialogLayerOptions, 'confirm'>) {
  const { t } = useI18n()
  return useDialogLayer({
    ...options,
    confirm: () => askConfirm(t('creatorHub.discard.text'), { title: t('creatorHub.discard.title'), ok: t('creatorHub.discard.ok'), danger: true }),
  })
}
