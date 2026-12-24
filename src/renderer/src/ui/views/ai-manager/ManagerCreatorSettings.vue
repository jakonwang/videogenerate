<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { RefreshCw, UserRoundPlus } from 'lucide-vue-next'
import type { AiManagerCreatorSettings } from '../../../../../shared/aiManager'
import type { CreatorHubShop } from '../../../../../shared/creatorHub'
import type { useAiManager } from './useAiManager'

/** 设置 · 达人：每天自动同步（几点、哪些店）、发邀约用什么（模板、话术、商品、佣金）、达人日报推飞书 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const { state, save } = props.manager
const creators = computed(() => state.value!.settings.creators)
const patch = (value: Partial<AiManagerCreatorSettings>) => save({ creators: { ...creators.value, ...value } })

const shops = ref<CreatorHubShop[]>([])
onMounted(async () => {
  try { shops.value = await window.api.tiktokCreatorHub.listShops() } catch { shops.value = [] }
})
const report = computed(() => new Map((state.value?.creators?.shops || []).map((shop) => [shop.shopId, shop])))
const toggleShop = (id: string) => {
  const off = creators.value.offShops
  void patch({ offShops: off.includes(id) ? off.filter((item) => item !== id) : [...off, id] })
}
const timeText = (at?: number) => (at ? new Date(at).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')
type ShopState = 'ok' | 'expired' | 'failed' | 'off' | 'never'
function shopState(shop: CreatorHubShop): ShopState {
  if (creators.value.offShops.includes(shop.id)) return 'off'
  const known = report.value.get(shop.id)?.sync.state
  if (known && known !== 'off') return known
  if (shop.loginState !== 'valid') return 'expired'
  if (shop.lastSyncError) return 'failed'
  return shop.lastSyncAt ? 'ok' : 'never'
}
const PILL: Record<ShopState, string> = { ok: 'vg-pill--green', expired: 'vg-pill--red', failed: 'vg-pill--amber', off: '', never: '' }

/* 挑人模板：用达人中心「选达人」里存的筛选模板（存在本机） */
type Template = { name: string; form: Record<string, unknown> }
function readJson<T>(key: string, fallback: T): T {
  try { const value = JSON.parse(localStorage.getItem(key) || 'null'); return value ?? fallback } catch { return fallback }
}
const templates = computed(() => {
  const list = readJson<Template[]>('creatorHub.marketTemplates', []).filter((item) => item && item.name && item.form)
  const current = readJson<Record<string, unknown> | null>('creatorHub.marketForm', null)
  return [...list, ...(current ? [{ name: t('aiManager.creators.currentFilter'), form: current }] : [])]
})
function pickTemplate(name: string) {
  if (!name) return void patch({ template: undefined })
  const found = templates.value.find((item) => item.name === name)
  if (!found) return
  const rules = readJson<Record<string, unknown> | undefined>('creatorHub.marketRules', undefined)
  void patch({ template: { name: found.name, query: JSON.parse(JSON.stringify(found.form)), rules } })
}
const num = (value: string, min: number, max: number) => Math.min(max, Math.max(min, Math.round(Number(value) || min)))
</script>

<template>
  <div class="vg-card aim-set__card aim-cs" data-testid="ai-manager-creator-settings">
    <h3><RefreshCw :size="16" /> {{ t('aiManager.creators.syncTitle') }}
      <button type="button" class="vg-switch aim-cs__sw" :class="{ 'is-on': creators.autoSync }" :aria-label="t('aiManager.creators.syncTitle')" data-testid="ai-manager-creator-sync" @click="patch({ autoSync: !creators.autoSync })"><span class="vg-switch__track"></span></button>
    </h3>
    <div class="aim-set__row">
      <div>{{ t('aiManager.creators.syncHour') }}<small>{{ t('aiManager.creators.syncHourDesc') }}</small></div>
      <select class="vg-select vg-select--sm" :value="creators.syncHour" :disabled="!creators.autoSync" :aria-label="t('aiManager.creators.syncHour')" @change="patch({ syncHour: Number(($event.target as HTMLSelectElement).value) })">
        <option v-for="h in 24" :key="h - 1" :value="h - 1">{{ String(h - 1).padStart(2, '0') }}:00</option>
      </select>
    </div>
    <div v-for="shop in shops" :key="shop.id" class="aim-cs__shop">
      <span class="aim-cs__logo">{{ (shop.name || '?').slice(0, 1).toUpperCase() }}</span>
      <div>
        <b>{{ shop.name }}<template v-if="shop.region"> · {{ shop.region }}</template></b>
        <small>{{ shopState(shop) === 'off' ? t('aiManager.creators.shopOffDesc') : shop.lastSyncAt ? t('aiManager.creators.lastSync', { time: timeText(shop.lastSyncAt) }) : t('aiManager.creators.neverSynced') }}</small>
      </div>
      <span class="vg-pill" :class="PILL[shopState(shop)]">{{ t(`aiManager.creators.sync.${shopState(shop)}`) }}</span>
      <button type="button" class="vg-switch" :class="{ 'is-on': !creators.offShops.includes(shop.id) }" :aria-label="shop.name" @click="toggleShop(shop.id)"><span class="vg-switch__track"></span></button>
    </div>
    <p v-if="!shops.length" class="vg-muted aim-set__later">{{ t('aiManager.creators.noShops') }}</p>

    <h3 class="aim-cs__h"><UserRoundPlus :size="16" /> {{ t('aiManager.creators.inviteTitle') }}</h3>
    <div class="aim-cs__grid">
      <label class="aim-cs__field">{{ t('aiManager.creators.template') }}
        <select class="vg-select vg-select--sm" :value="creators.template?.name || ''" data-testid="ai-manager-creator-template" @change="pickTemplate(($event.target as HTMLSelectElement).value)">
          <option value="">{{ t('aiManager.creators.noTemplate') }}</option>
          <option v-if="creators.template && !templates.some((item) => item.name === creators.template!.name)" :value="creators.template.name">{{ creators.template.name }}</option>
          <option v-for="item in templates" :key="item.name" :value="item.name">{{ item.name }}</option>
        </select>
      </label>
      <label class="aim-cs__field">{{ t('aiManager.creators.goods') }}
        <select class="vg-select vg-select--sm" :value="creators.inviteGoods || ''" data-testid="ai-manager-creator-goods" @change="patch({ inviteGoods: (($event.target as HTMLSelectElement).value || undefined) as AiManagerCreatorSettings['inviteGoods'] })">
          <option v-for="item in ['', 'necklace', 'bracelet']" :key="item" :value="item">{{ t(`aiManager.creators.goodsName.${item || 'any'}`) }}</option>
        </select>
      </label>
      <label class="aim-cs__field">{{ t('aiManager.creators.products') }}
        <select class="vg-select vg-select--sm" :value="creators.productCount" @change="patch({ productCount: Number(($event.target as HTMLSelectElement).value) })">
          <option v-for="n in [1, 2, 3, 5, 8, 10]" :key="n" :value="n">{{ t('aiManager.creators.topProducts', { n }) }}</option>
        </select>
      </label>
      <label class="aim-cs__field">{{ t('aiManager.creators.commission') }}
        <span class="aim-cs__pct"><input class="vg-input vg-input--sm" type="number" min="1" max="80" :value="creators.commission" @change="patch({ commission: num(($event.target as HTMLInputElement).value, 1, 80) })" />%</span>
      </label>
      <label class="aim-cs__field">{{ t('aiManager.creators.adsCommission') }}
        <span class="aim-cs__pct"><input class="vg-input vg-input--sm" type="number" min="1" max="80" :value="creators.adsCommission" data-testid="ai-manager-creator-ads-commission" @change="patch({ adsCommission: num(($event.target as HTMLInputElement).value, 1, 80) })" />%</span>
      </label>
      <label class="aim-cs__field">{{ t('aiManager.creators.freeSample') }}
        <button type="button" class="vg-switch" :class="{ 'is-on': creators.freeSample }" :aria-label="t('aiManager.creators.freeSample')" @click="patch({ freeSample: !creators.freeSample })"><span class="vg-switch__track"></span></button>
      </label>
      <label class="aim-cs__field aim-cs__wide">{{ t('aiManager.creators.message') }}
        <textarea class="vg-input" rows="2" :value="creators.message" :placeholder="t('aiManager.creators.messagePlaceholder')" @change="patch({ message: ($event.target as HTMLTextAreaElement).value.slice(0, 500) })"></textarea>
      </label>
    </div>
    <p class="vg-muted aim-set__later">{{ t('aiManager.creators.adsCommissionHint') }}</p>
    <p class="vg-muted aim-set__later">{{ t('aiManager.creators.templateHint') }}</p>

    <div class="aim-set__row">
      <div>{{ t('aiManager.creators.feishuDaily') }}<small>{{ t('aiManager.creators.feishuDailyDesc') }}</small></div>
      <button type="button" class="vg-switch" :class="{ 'is-on': creators.feishuDaily }" :aria-label="t('aiManager.creators.feishuDaily')" @click="patch({ feishuDaily: !creators.feishuDaily })"><span class="vg-switch__track"></span></button>
    </div>
  </div>
</template>

<style scoped>
.aim-cs { display: flex; flex-direction: column; padding: 12px 16px; }
.aim-cs .aim-set__row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 11px 0; border-bottom: 1px solid var(--theme-divider); font-size: 13px; color: var(--theme-text); }
.aim-cs .aim-set__row:last-child { border-bottom: 0; }
.aim-cs .aim-set__row > .vg-select { flex: none; }
.aim-cs .aim-set__row small { display: block; font-size: 12px; color: var(--theme-text-muted); }
.aim-cs .aim-set__later { margin: 10px 0 2px; font-size: 12px; }
.aim-cs h3 { display: flex; align-items: center; gap: 8px; margin: 0 0 4px; font-size: 14px; font-weight: 700; color: var(--theme-text); }
.aim-cs h3 svg { color: var(--km-brand-text); }
.aim-cs__sw { margin-left: auto; }
.aim-cs__h { margin-top: 14px !important; padding-top: 12px; border-top: 1px solid var(--theme-divider); }
.aim-cs__shop { display: grid; grid-template-columns: 30px minmax(0, 1fr) auto auto; gap: 10px; align-items: center; padding: 9px 0; border-bottom: 1px solid var(--theme-divider); }
.aim-cs__shop b { display: block; overflow: hidden; font-size: 13px; color: var(--theme-text); white-space: nowrap; text-overflow: ellipsis; }
.aim-cs__shop small { display: block; font-size: 12px; color: var(--theme-text-muted); }
.aim-cs__logo { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 8px; background: color-mix(in srgb, var(--vg-accent) 16%, var(--theme-panel)); font-size: 12px; font-weight: 700; color: var(--km-brand-text); }
.aim-cs__grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 14px; padding: 8px 0 0; }
.aim-cs__field { display: flex; flex-direction: column; gap: 5px; font-size: 12px; color: var(--theme-text-muted); }
.aim-cs__field .vg-select, .aim-cs__field textarea { width: 100%; }
.aim-cs__field .vg-switch { align-self: flex-start; }
.aim-cs__wide { grid-column: 1 / -1; }
.aim-cs__wide textarea { resize: vertical; font-size: 13px; }
.aim-cs__pct { display: inline-flex; align-items: center; gap: 6px; color: var(--theme-text); }
.aim-cs__pct .vg-input { width: 72px; }
</style>
