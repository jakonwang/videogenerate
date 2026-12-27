<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { vNeed } from '@/lib/teamNeed'
import { isOwner } from '@/lib/teamAccess'
import { useRouter } from 'vue-router'
import { Check, Music, Send } from 'lucide-vue-next'
import { AUTO_PUBLISH_MAX, canRelease, DAILY_POST_MAX, needsHome, type AutoPublishMode, type AutoPublishPost, type AutoPublishSettings } from '../../../../../shared/autoPublish'
import { normalizeMatrixAccount, type MatrixAccountSettings } from '../../../../../shared/publishMatrix'
import { canPostDaily } from '../../../../../shared/dailyPost'
import { askConfirm } from '@/lib/askUser'
import ProductPickField from '@/ui/components/ProductPickField.vue'
import type { ProductOption } from '@/ui/components/ProductSelectDialog.vue'
import type { useAiManager } from './useAiManager'

/** 设置 · 自动发布：发什么、发到哪些号、一天几条，下面是排好的和发不了的（写清楚为什么） */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const router = useRouter()
const { state, save, busy, cancelPost, releasePost } = props.manager
const settings = computed(() => state.value!.settings.autoPublish)
const rate = computed(() => state.value!.autoPublish?.rate || { reviewed: 0, approved: 0, unlocked: false })
/** 别的品类合格率单独攒 */
const kindRates = computed(() => state.value!.autoPublish?.kinds || [])
const posts = computed(() => state.value!.autoPublish?.posts || [])
// 只传改了的那几项，后台会合并；整份传会把刚点还没读回来的改动盖掉
const patch = (value: Partial<AutoPublishSettings>) => save({ autoPublish: value as AutoPublishSettings })

const MODES: AutoPublishMode[] = ['off', 'approved', 'checked']
/** 网页上只能往紧里改：退一档、去掉账号、少发几条 */
const locked = !/Electron/i.test(navigator.userAgent)
const modeOff = (mode: AutoPublishMode) => (locked && MODES.indexOf(mode) > MODES.indexOf(settings.value.mode)) || (mode === 'checked' && !rate.value.unlocked && settings.value.mode !== 'checked')
function setPerDay(input: HTMLInputElement) {
  const next = Math.max(1, Math.round(Number(input.value)) || 5)
  const perDay = Math.min(locked ? settings.value.perDay : AUTO_PUBLISH_MAX, next)
  input.value = String(perDay)
  if (perDay !== settings.value.perDay) void patch({ perDay })
}
/** 日常发：默认关；网页上只能关掉、调少 */
const daily = computed(() => settings.value.daily || { on: false, perDay: 1 })
function setDailyPerDay(input: HTMLInputElement) {
  const perDay = Math.min(locked ? daily.value.perDay : DAILY_POST_MAX, Math.max(1, Math.round(Number(input.value)) || 1))
  input.value = String(perDay)
  if (perDay !== daily.value.perDay) void patch({ daily: { ...daily.value, perDay } })
}
/** 每款固定发哪个号；只在电脑上改 */
const homes = computed(() => settings.value.homes || {})
const products = shallowRef<ProductOption[]>([])
const homeFor = ref('')
onMounted(async () => { if (!locked) try { products.value = await window.api.products.list() as ProductOption[] } catch { products.value = [] } })
const titleOf = (id: string) => products.value.find((item) => item.id === id)?.name || ''
function setHome(id: string, uid: string, title = '') {
  const { [id]: old, ...rest } = homes.value
  homeFor.value = ''
  void patch({ homes: uid ? { ...rest, [id]: { uid, title: title || titleOf(id) || old?.title || id } } : rest })
}
/** 被规则拦下的，看清楚原因再放行；同一个文件重复的没有这个按钮 */
async function release(post: AutoPublishPost) {
  if (await askConfirm(`${post.reason}\n${t('aiManager.autoPublish.releaseHint')}`, { title: t('aiManager.autoPublish.releaseTitle', { title: post.title }), ok: t('aiManager.autoPublish.release') })) await releasePost(post.ref)
}
const loaded = ref<Array<{ uid: string; name: string }>>([])
const loading = ref(true)
onMounted(async () => {
  try {
    const list = (await window.api.tiktokPublisher.connections()) as Array<{ uid: string; name?: string }>
    loaded.value = list.map((item) => ({ uid: item.uid, name: item.name || item.uid }))
  } catch { loaded.value = [] } finally { loading.value = false }
})
// 点了马上高亮：存完还要重读整页状态，可能要好几秒。存的时候又点了别的号，存完再补存一次，不会互相盖掉
const chosen = shallowRef(settings.value.accounts)
let saving = false
watch(() => settings.value.accounts, (value) => { if (!saving) chosen.value = value })
// 已选的号一时读不到也留着，不然没法取消
const accounts = computed(() => [...loaded.value, ...[...settings.value.accounts, ...chosen.value].filter((item, index, all) => !loaded.value.some((entry) => entry.uid === item.uid) && all.findIndex((entry) => entry.uid === item.uid) === index)])
const picked = (uid: string) => chosen.value.some((item) => item.uid === uid)
async function toggle(account: { uid: string; name: string }) {
  chosen.value = picked(account.uid) ? chosen.value.filter((item) => item.uid !== account.uid) : [...chosen.value, account]
  if (saving) return
  saving = true
  try {
    let sent: AutoPublishSettings['accounts']
    do { sent = chosen.value } while ((await patch({ accounts: sent })) && sent !== chosen.value)
  } finally {
    saving = false
    chosen.value = settings.value.accounts
  }
}
/** 每个号一天最多几条：和「视频发布 → 账号矩阵」是同一份设置。网页上只能调少 */
const rules = shallowRef<Map<string, MatrixAccountSettings>>(new Map())
const ruleBusy = ref('')
const ruleError = ref('')
const putRules = (list: MatrixAccountSettings[]) => { rules.value = new Map(list.map((item) => [item.uid, item])) }
const ruleOf = (uid: string) => rules.value.get(uid) || normalizeMatrixAccount(uid)
const rulesReady = ref(false)
onMounted(async () => { try { putRules(await window.api.tiktokPublisher.matrixAccounts()); rulesReady.value = true } catch { rulesReady.value = false } })
async function setAccountLimit(uid: string, input: HTMLInputElement) {
  const now = ruleOf(uid).dailyLimit
  const dailyLimit = Math.min(locked ? now : 50, Math.max(1, Math.round(Number(input.value)) || now))
  input.value = String(dailyLimit)
  if (dailyLimit === now) return
  ruleBusy.value = uid
  ruleError.value = ''
  try { putRules(await window.api.tiktokPublisher.matrixSaveAccounts([{ uid, dailyLimit }])) } catch (error) {
    input.value = String(now)
    ruleError.value = error instanceof Error ? error.message : String(error)
  } finally { ruleBusy.value = '' }
}
const PILL: Record<AutoPublishPost['status'], string> = { blocked: 'vg-pill--amber', scheduled: 'vg-pill--blue', published: 'vg-pill--blue', failed: 'vg-pill--red', skipped: '' }
const STAGE_PILL = { handed: 'vg-pill--blue', late: 'vg-pill--amber', seen: 'vg-pill--green' } as const
/** 平台收下不等于已经发布：交出去、到点没看到、看到了分开说 */
const stateKey = (post: AutoPublishPost) => (post.status === 'published' ? post.stage || 'handed' : post.status)
const pill = (post: AutoPublishPost) => (post.status === 'published' ? STAGE_PILL[post.stage || 'handed'] : PILL[post.status])
const timeText = (value?: string) => (value ? new Date(value).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')
const where = (post: AutoPublishPost) => [post.accountName, timeText(post.scheduleAt), post.videoId ? t('aiManager.videoTail', { tail: post.videoId.slice(-6) }) : ''].filter(Boolean).join(' · ')
const note = (post: AutoPublishPost) => [post.views !== undefined ? t('aiManager.autoPublish.views', { count: post.views.toLocaleString() }) : '', post.auto ? t('aiManager.autoPublish.auto') : '', post.releasedAt ? t('aiManager.autoPublish.released', { time: timeText(new Date(post.releasedAt).toISOString()) }) : '', post.note, post.reason].filter(Boolean).join(' · ')
const musicText = (music: NonNullable<AutoPublishPost['music']>) => [music.title, music.author].filter(Boolean).join(' · ')
</script>

<template>
  <div class="vg-card aim-ap" data-testid="ai-manager-auto-publish">
    <h3><Send :size="16" /> {{ t('aiManager.autoPublish.title') }}</h3>
    <div v-if="isOwner()" class="vg-seg vg-seg--sm aim-ap__modes" role="group" :aria-label="t('aiManager.autoPublish.mode')">
      <button v-for="mode in MODES" :key="mode" type="button" class="vg-seg__btn" :class="{ 'is-active': settings.mode === mode }" :aria-pressed="settings.mode === mode" :disabled="modeOff(mode)" :data-testid="`ai-manager-auto-publish-${mode}`" @click="settings.mode !== mode && patch({ mode })">{{ t(`aiManager.autoPublish.${mode}`) }}</button>
    </div>
    <p class="vg-muted">{{ t(`aiManager.autoPublish.${settings.mode}Desc`) }}</p>
    <p v-if="!rate.unlocked" class="vg-muted" data-testid="ai-manager-auto-publish-rate">{{ t(`aiManager.autoPublish.${settings.mode === 'checked' ? 'relocked' : 'locked'}`, { reviewed: rate.reviewed, approved: rate.approved }) }}</p>
    <p v-for="item in kindRates" :key="item.kind" class="vg-muted" :data-testid="`ai-manager-auto-publish-rate-${item.kind}`">{{ t('aiManager.autoPublish.kindRate', { kind: t(`aiManager.production.kinds.${item.kind}`), reviewed: item.reviewed, approved: item.approved }) }}</p>

    <template v-if="settings.mode !== 'off' && isOwner()">
      <div class="aim-ap__block">
        <b>{{ t('aiManager.autoPublish.accounts') }}</b>
        <div v-if="accounts.length" class="aim-ap__chips">
          <button v-for="account in accounts" :key="account.uid" type="button" class="vg-chip" :class="{ 'is-active': picked(account.uid) }" :aria-pressed="picked(account.uid)" :disabled="locked && !picked(account.uid)" @click="toggle(account)"><Check v-if="picked(account.uid)" :size="12" />{{ account.name }}</button>
        </div>
        <button v-else-if="!loading" type="button" class="vg-link aim-ap__connect" @click="router.push('/publish')">{{ t('aiManager.autoPublish.noAccounts') }}</button>
        <small v-if="accounts.length && !chosen.length" class="aim-ap__warn" data-testid="ai-manager-auto-publish-pick">{{ t('aiManager.autoPublish.pick') }}</small>
      </div>
      <div v-if="rulesReady && chosen.length" class="aim-ap__block" data-testid="ai-manager-auto-publish-limits">
        <b>{{ t('aiManager.autoPublish.accountLimit') }}</b><small>{{ t('aiManager.autoPublish.accountLimitDesc') }}</small>
        <div v-for="account in chosen" :key="account.uid" class="aim-ap__limit">
          <span>{{ account.name }}</span>
          <span v-if="ruleOf(account.uid).paused" class="km-tag neutral">{{ t('aiManager.autoPublish.accountPaused') }}</span>
          <label><input class="vg-input vg-input--sm" type="number" min="1" :max="locked ? ruleOf(account.uid).dailyLimit : 50" :value="ruleOf(account.uid).dailyLimit" :disabled="ruleBusy === account.uid" :aria-label="t('aiManager.autoPublish.accountLimitOf', { name: account.name })" @change="setAccountLimit(account.uid, $event.target as HTMLInputElement)" />{{ t('aiManager.autoPublish.accountLimitUnit') }}</label>
        </div>
        <small v-if="ruleError" class="aim-ap__warn" role="alert">{{ ruleError }}</small>
      </div>
      <div class="aim-ap__block aim-ap__line">
        <div><b>{{ t('aiManager.autoPublish.perDay') }}</b><small>{{ t('aiManager.autoPublish.perDayDesc') }}</small></div>
        <input class="vg-input vg-input--sm" type="number" min="1" :max="locked ? settings.perDay : AUTO_PUBLISH_MAX" :value="settings.perDay" :aria-label="t('aiManager.autoPublish.perDay')" data-testid="ai-manager-auto-publish-per-day" @change="setPerDay($event.target as HTMLInputElement)" />
      </div>
      <div class="aim-ap__block aim-ap__line">
        <div>
          <b>{{ t('aiManager.autoPublish.daily') }}</b><small>{{ t('aiManager.autoPublish.dailyDesc') }}</small>
          <small v-if="daily.on && !chosen.some((item) => canPostDaily(item.uid))" class="aim-ap__warn" data-testid="ai-manager-auto-publish-daily-channel">{{ t('aiManager.autoPublish.dailyChannel') }}</small>
        </div>
        <button type="button" class="vg-switch" :class="{ 'is-on': daily.on }" role="switch" :aria-checked="daily.on" :aria-label="t('aiManager.autoPublish.daily')" :disabled="Boolean(busy) || (locked && !daily.on)" data-testid="ai-manager-auto-publish-daily" @click="patch({ daily: { ...daily, on: !daily.on } })"><span class="vg-switch__track"></span></button>
      </div>
      <div v-if="daily.on" class="aim-ap__block aim-ap__line">
        <div><b>{{ t('aiManager.autoPublish.dailyPerDay') }}</b><small>{{ t('aiManager.autoPublish.dailyPerDayDesc') }}</small></div>
        <input class="vg-input vg-input--sm" type="number" min="1" :max="locked ? daily.perDay : DAILY_POST_MAX" :value="daily.perDay" :aria-label="t('aiManager.autoPublish.dailyPerDay')" data-testid="ai-manager-auto-publish-daily-per-day" @change="setDailyPerDay($event.target as HTMLInputElement)" />
      </div>
      <div v-if="!locked" class="aim-ap__block" data-testid="ai-manager-auto-publish-homes">
        <b>{{ t('aiManager.autoPublish.homes') }}</b><small>{{ t('aiManager.autoPublish.homesDesc') }}</small>
        <div v-for="(item, id) in homes" :key="id" class="aim-ap__home">
          <span>{{ item.title }}</span>
          <select class="vg-select vg-select--sm" :value="item.uid" :disabled="Boolean(busy)" :aria-label="t('aiManager.autoPublish.homePick', { title: item.title })" @change="setHome(String(id), ($event.target as HTMLSelectElement).value, item.title)">
            <option v-for="account in accounts" :key="account.uid" :value="account.uid">{{ account.name }}</option>
          </select>
          <button type="button" class="vg-btn vg-btn--sm vg-btn--ghost" :disabled="Boolean(busy)" @click="setHome(String(id), '')">{{ t('aiManager.autoPublish.homeClear') }}</button>
        </div>
        <div class="aim-ap__home">
          <ProductPickField v-model="homeFor" small :products="products" :placeholder="t('aiManager.autoPublish.homeAdd')" />
          <select v-if="homeFor" class="vg-select vg-select--sm" value="" :disabled="Boolean(busy)" :aria-label="t('aiManager.autoPublish.homePick', { title: titleOf(homeFor) })" data-testid="ai-manager-auto-publish-home-account" @change="setHome(homeFor, ($event.target as HTMLSelectElement).value)">
            <option value="" disabled>{{ t('aiManager.autoPublish.homeChoose') }}</option>
            <option v-for="account in accounts" :key="account.uid" :value="account.uid">{{ account.name }}</option>
          </select>
        </div>
      </div>
      <p v-if="!posts.length" class="vg-muted">{{ t('aiManager.autoPublish.empty') }}</p>
    </template>
    <ul v-if="posts.length" class="aim-ap__posts">
      <li v-for="post in posts" :key="post.ref">
        <span class="vg-pill" :class="pill(post)">{{ t(`aiManager.autoPublish.s_${stateKey(post)}`) }}</span>
        <div>
          <b>{{ post.title }}</b> <span v-if="post.daily" class="km-tag neutral">{{ t('aiManager.autoPublish.dailyTag') }}</span>
          <small v-if="post.music?.title" class="aim-ap__meta">
            <span v-if="where(post)">{{ where(post) }}</span>
            <span class="aim-ap__music" role="img" :title="musicText(post.music)" :aria-label="t('aiManager.autoPublish.music', { title: musicText(post.music) })" data-testid="ai-manager-auto-publish-music"><Music :size="12" /><span>{{ post.music.title }}</span></span>
            <span v-if="note(post)" class="aim-ap__note">{{ note(post) }}</span>
          </small>
          <small v-else>{{ [where(post), note(post)].filter(Boolean).join(' · ') }}</small>
        </div>
        <div v-if="post.status === 'blocked' || post.status === 'scheduled'" class="aim-ap__acts">
          <select v-if="!locked && needsHome(post)" class="vg-select vg-select--sm" value="" :disabled="Boolean(busy)" :aria-label="t('aiManager.autoPublish.homePick', { title: post.title })" data-testid="ai-manager-auto-publish-pick-home" @change="setHome(post.productId!, ($event.target as HTMLSelectElement).value, post.title)">
            <option value="" disabled>{{ t('aiManager.autoPublish.homeChoose') }}</option>
            <option v-for="account in chosen" :key="account.uid" :value="account.uid">{{ account.name }}</option>
          </select>
          <button v-if="!locked && canRelease(post) && isOwner()" type="button" class="vg-btn vg-btn--sm" :disabled="Boolean(busy)" data-testid="ai-manager-auto-publish-release" @click="release(post)">{{ t('aiManager.autoPublish.release') }}</button>
          <button type="button" class="vg-btn vg-btn--sm" :disabled="Boolean(busy)" v-need="['approve', 'publishOut']" @click="cancelPost(post.ref)">{{ t('aiManager.autoPublish.cancel') }}</button>
        </div>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.aim-ap { display: flex; flex-direction: column; gap: 10px; padding: 12px 16px; }
.aim-ap h3 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 14px; font-weight: 700; color: var(--km-text); }
.aim-ap h3 svg { color: var(--km-brand-text); }
.aim-ap p { margin: 0; font-size: 12px; }
.aim-ap__modes { align-self: flex-start; max-width: 100%; flex-wrap: wrap; }
.aim-ap__block { padding-top: 10px; border-top: 1px solid var(--km-border); }
.aim-ap__block b, .aim-ap__posts b { font-size: 13px; font-weight: 600; color: var(--km-text); }
.aim-ap__block small, .aim-ap__posts small { display: block; margin-top: 2px; font-size: 12px; color: var(--km-muted); overflow-wrap: anywhere; }
.aim-ap__block .aim-ap__warn { margin-top: 8px; color: var(--km-warning); }
.aim-ap__connect { display: block; margin-top: 6px; font-size: 12px; }
.aim-ap__chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.aim-ap__line { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.aim-ap__limit { display: flex; align-items: center; gap: 8px; margin-top: 8px; font-size: 13px; color: var(--km-text); }
.aim-ap__limit > span:first-child { min-width: 0; overflow-wrap: anywhere; }
.aim-ap__limit label { display: flex; align-items: center; gap: 6px; margin-left: auto; color: var(--km-muted); }
.aim-ap__limit .vg-input { width: 72px; text-align: right; font-variant-numeric: tabular-nums; }
.aim-ap__line .vg-input { width: 72px; text-align: right; font-variant-numeric: tabular-nums; }
.aim-ap__posts { display: flex; flex-direction: column; max-height: 320px; margin: 0; padding: 0; overflow-y: auto; list-style: none; }
.aim-ap__posts li { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 9px 0; border-top: 1px solid var(--km-border); }
.aim-ap__posts .aim-ap__meta { display: flex; flex-wrap: wrap; align-items: center; column-gap: 10px; }
.aim-ap__home { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 180px) auto; gap: 8px; align-items: center; margin-top: 8px; font-size: 13px; color: var(--km-text); }
.aim-ap__home > span { overflow-wrap: anywhere; }
.aim-ap__acts { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; }
.aim-ap__music { display: flex; flex: 1 1 80px; align-items: center; gap: 4px; min-width: 0; }
.aim-ap__note { flex: 0 0 100%; }
.aim-ap__music svg { flex: none; }
.aim-ap__music span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
