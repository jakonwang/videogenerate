<script setup lang="ts">
// 升降级规则：大白话的几条规则，数字自己改；改的时候下面马上算出今天会升到 A / 降到 C / 提示拉黑的人。
// 只改本地等级和复投名单；降到 C 的人申请样品时改成要人看；拉黑只提示、不自动拉黑。
import { computed, reactive, ref, watch } from 'vue'
import { ArrowDown, ArrowUp, Ban, Clock, Crown, Info, ShieldCheck, X } from 'lucide-vue-next'
import { useChDialog } from './useChDialog'
import { useI18n } from 'vue-i18n'
import type { CreatorHubShop } from '../../../../../shared/creatorHub'
import { LEVEL_RULES_DEFAULT, type LevelPreview, type LevelRules } from '../../../../../shared/creatorLedger'
import { brokenAvatars } from './brokenAvatars'
import { initialOf, creatorHubError, formatMoneyShort, shopMoney } from './creatorHubFormat'

const props = defineProps<{ open: boolean; shopId?: string; shops: CreatorHubShop[] }>()
const emit = defineEmits<{ close: []; saved: []; notify: [text: string, tone: 'success' | 'error' | 'info'] }>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub

const rules = reactive<LevelRules>(structuredClone(LEVEL_RULES_DEFAULT))
const preview = ref<LevelPreview | null>(null)
const busy = ref(false)
const currency = computed(() => shopMoney(props.shops, props.shopId || props.shops[0]?.id))
const shopName = computed(() => (props.shopId ? props.shops.find((shop) => shop.id === props.shopId)?.name : t('creatorHub.ledger.rules.allShops')))

watch(() => props.open, async (open) => {
  if (!open) return
  preview.value = null
  try {
    Object.assign(rules, structuredClone(await api.levelRules(props.shopId || '')))
  } catch (error) {
    emit('notify', creatorHubError(error, t), 'error')
  }
})
let timer: ReturnType<typeof setTimeout> | null = null
watch(rules, () => {
  if (!props.open) return
  if (timer) clearTimeout(timer)
  timer = setTimeout(async () => {
    try { preview.value = await api.previewLevelRules({ shopId: props.shopId, rules: JSON.parse(JSON.stringify(rules)) }) } catch { /* 预览失败不挡保存 */ }
  }, 300)
}, { deep: true })

async function save() {
  busy.value = true
  try {
    await api.saveLevelRules({ shopId: props.shopId || '', rules: JSON.parse(JSON.stringify(rules)) })
    emit('notify', t('creatorHub.ledger.rules.saved'), 'success')
    emit('saved')
  } catch (error) {
    emit('notify', creatorHubError(error, t), 'error')
  } finally {
    busy.value = false
  }
}
const names = (list: LevelPreview['up']) => {
  const head = list.slice(0, 2).map((item) => item.nickname || item.handle).join('、')
  return list.length > 2 ? t('creatorHub.ledger.rules.andMore', { names: head, n: list.length }) : head
}
const money = (value: number) => formatMoneyShort(value, currency.value)
const gmvInput = computed({ get: () => rules.upA.gmv30, set: (value: number) => { rules.upA.gmv30 = Math.max(0, Number(value) || 0) } })

const { dialogEl, requestClose } = useChDialog({ close: () => emit('close'), busy: () => busy.value, content: () => rules })
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="vg-scope vg-backdrop" @click.self="requestClose">
      <div ref="dialogEl" tabindex="-1" class="vg-dialog cl-rules" role="dialog" aria-modal="true" data-testid="creator-hub-level-rules">
        <div class="vg-dialog__head">
          <div class="vg-dialog__title"><span class="vg-dialog__title-icon"><Crown :size="18" /></span><div><h2>{{ t('creatorHub.ledger.view.rules') }}</h2><span class="co-who">{{ shopName }}</span></div></div>
          <button class="vg-icon-btn" :aria-label="t('creatorHub.actions.close')" @click="requestClose"><X :size="16" /></button>
        </div>
        <div class="vg-dialog__body cl-rules__body">
          <div class="cl-rule" :class="{ 'is-off': !rules.upA.on }">
            <span class="cl-rule__icon is-up"><ArrowUp :size="15" /></span>
            <div class="cl-rule__text">
              <p>{{ t('creatorHub.ledger.rules.upA1') }} <input v-model.number="gmvInput" class="cl-num is-wide" type="number" min="0" /> {{ t('creatorHub.ledger.rules.upA2') }} <input v-model.number="rules.upA.roi" class="cl-num" type="number" min="0" step="0.5" /> {{ t('creatorHub.ledger.rules.upA3') }} <b>{{ t('creatorHub.ledger.rules.upA4') }}</b></p>
              <small>{{ t('creatorHub.ledger.rules.upAHint', { money: money(rules.upA.gmv30) }) }}<template v-if="preview"> · {{ t('creatorHub.ledger.rules.todayUp', { n: preview.counts.upA }) }}</template></small>
            </div>
            <label class="vg-switch" :class="{ 'is-on': rules.upA.on }" @click.prevent="rules.upA.on = !rules.upA.on"><span class="vg-switch__track" /></label>
          </div>
          <div class="cl-rule" :class="{ 'is-off': !rules.atLeastB.on }">
            <span class="cl-rule__icon is-b"><ArrowUp :size="15" /></span>
            <div class="cl-rule__text">
              <p>{{ t('creatorHub.ledger.rules.atLeastB1') }} <b>{{ t('creatorHub.ledger.rules.atLeastB2') }}</b></p>
              <small v-if="preview">{{ t('creatorHub.ledger.rules.todayUp', { n: preview.counts.atLeastB }) }}</small>
            </div>
            <label class="vg-switch" :class="{ 'is-on': rules.atLeastB.on }" @click.prevent="rules.atLeastB.on = !rules.atLeastB.on"><span class="vg-switch__track" /></label>
          </div>
          <div class="cl-rule" :class="{ 'is-off': !rules.downC.on }">
            <span class="cl-rule__icon is-down"><ArrowDown :size="15" /></span>
            <div class="cl-rule__text">
              <p>{{ t('creatorHub.ledger.rules.took') }} <input v-model.number="rules.downC.noVideo" class="cl-num" type="number" min="1" /> {{ t('creatorHub.ledger.rules.noVideoTimes') }} <b>{{ t('creatorHub.ledger.rules.downC') }}</b></p>
              <small v-if="preview">{{ t('creatorHub.ledger.rules.todayDown', { n: preview.counts.downC }) }}</small>
            </div>
            <label class="vg-switch" :class="{ 'is-on': rules.downC.on }" @click.prevent="rules.downC.on = !rules.downC.on"><span class="vg-switch__track" /></label>
          </div>
          <div class="cl-rule" :class="{ 'is-off': !rules.blockHint.on }">
            <span class="cl-rule__icon is-block"><Ban :size="15" /></span>
            <div class="cl-rule__text">
              <p>{{ t('creatorHub.ledger.rules.took') }} <input v-model.number="rules.blockHint.noVideo" class="cl-num" type="number" min="1" /> {{ t('creatorHub.ledger.rules.noVideoTimes') }} <b>{{ t('creatorHub.ledger.rules.block') }}</b> <span class="vg-muted">{{ t('creatorHub.ledger.rules.blockNote') }}</span></p>
              <small v-if="preview">{{ t('creatorHub.ledger.rules.todayBlock', { n: preview.counts.blockHint }) }}</small>
            </div>
            <label class="vg-switch" :class="{ 'is-on': rules.blockHint.on }" @click.prevent="rules.blockHint.on = !rules.blockHint.on"><span class="vg-switch__track" /></label>
          </div>
          <div class="cl-rule" :class="{ 'is-off': !rules.keepSelling.on }" data-testid="creator-hub-rule-keep">
            <span class="cl-rule__icon is-b"><ShieldCheck :size="15" /></span>
            <div class="cl-rule__text">
              <p>{{ t('creatorHub.ledger.rules.keep1') }} <input v-model.number="rules.keepSelling.orders30" class="cl-num" type="number" min="1" /> {{ t('creatorHub.ledger.rules.keep2') }} <b>{{ t('creatorHub.ledger.rules.keep3') }}</b></p>
              <small v-if="preview">{{ t('creatorHub.ledger.rules.todayUp', { n: preview.counts.keepSelling }) }}</small>
            </div>
            <label class="vg-switch" :class="{ 'is-on': rules.keepSelling.on }" @click.prevent="rules.keepSelling.on = !rules.keepSelling.on"><span class="vg-switch__track" /></label>
          </div>
          <div class="cl-rule" :class="{ 'is-off': !rules.decayA.on }">
            <span class="cl-rule__icon"><Clock :size="15" /></span>
            <div class="cl-rule__text">
              <p>{{ t('creatorHub.ledger.rules.decay1') }} <input v-model.number="rules.decayA.days" class="cl-num" type="number" min="1" /> {{ t('creatorHub.ledger.rules.decay2') }} <b>{{ t('creatorHub.ledger.rules.decay3') }}</b></p>
              <small v-if="preview">{{ t('creatorHub.ledger.rules.todayDown', { n: preview.counts.decayA }) }}</small>
            </div>
            <label class="vg-switch" :class="{ 'is-on': rules.decayA.on }" @click.prevent="rules.decayA.on = !rules.decayA.on"><span class="vg-switch__track" /></label>
          </div>

          <div v-if="preview" class="cl-rules__preview">
            <div class="cl-pv is-up">
              <h4><ArrowUp :size="13" />{{ t('creatorHub.ledger.rules.pvUp') }}</h4>
              <div v-if="preview.up.length" class="cl-pv__who">
                <span class="cl-pv__faces"><template v-for="item in preview.up.slice(0, 3)" :key="item.key"><img v-if="item.avatar && !brokenAvatars.has(item.avatar)" :src="item.avatar" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(item.avatar)" /><i v-else>{{ initialOf(item.nickname || item.handle) }}</i></template><i v-if="preview.up.length > 3">+{{ preview.up.length - 3 }}</i></span>
                <span><b>{{ names(preview.up) }}</b><small>{{ preview.up.slice(0, 2).map((item) => `${money(item.gmv30)}${item.roi != null ? ` / ${item.roi.toFixed(1)}×` : ''}`).join('；') }}</small></span>
              </div>
              <p v-else class="vg-muted">{{ t('creatorHub.ledger.rules.nobody') }}</p>
            </div>
            <div class="cl-pv is-down">
              <h4><ArrowDown :size="13" />{{ t('creatorHub.ledger.rules.pvDown') }}</h4>
              <div v-if="preview.down.length" class="cl-pv__who">
                <span class="cl-pv__faces"><template v-for="item in preview.down.slice(0, 3)" :key="item.key"><img v-if="item.avatar && !brokenAvatars.has(item.avatar)" :src="item.avatar" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(item.avatar)" /><i v-else>{{ initialOf(item.nickname || item.handle) }}</i></template><i v-if="preview.down.length > 3">+{{ preview.down.length - 3 }}</i></span>
                <span><b>{{ names(preview.down) }}</b><small>{{ t('creatorHub.ledger.rules.downWhy') }}</small></span>
              </div>
              <p v-else class="vg-muted">{{ t('creatorHub.ledger.rules.nobody') }}</p>
            </div>
          </div>
        </div>
        <div class="vg-dialog__foot">
          <span class="vg-muted cl-book__note"><Info :size="14" />{{ t('creatorHub.ledger.rules.note') }}</span>
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn" @click="requestClose">{{ t('creatorHub.actions.cancel') }}</button>
            <button class="vg-btn vg-btn--primary" :disabled="busy" data-testid="creator-hub-level-rules-save" @click="save"><Crown :size="14" />{{ t('creatorHub.ledger.rules.save') }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
