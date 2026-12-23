<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, CheckCircle2, ExternalLink, Info, Link2, RefreshCw, Send, Smartphone, Unlink } from 'lucide-vue-next'
import { askConfirm } from '@/lib/askUser'
import { CHAT_APPROVAL_KINDS, type ChatApprovalApi, type ChatApprovalKind, type ChatApprovalSettings, type ChatApprovalStatus } from '../../../../../shared/chatApproval'

/** 手机审核（飞书机器人）：填应用 → 发配对码 → 绑好，一次只显示一步。网页版没有这个接口，整块不显示。 */
const { t } = useI18n()
const api = (window.api as unknown as { chatApproval?: ChatApprovalApi }).chatApproval

const FEISHU_CONSOLE = 'https://open.feishu.cn/app'
const STEP_NAMES = {
  scopes: 'im:message:send_as_bot, im:resource, im:message.p2p_msg:readonly',
  event: 'im.message.receive_v1',
  callback: 'card.action.trigger',
}
const POLL_SECONDS = 3

const root = ref<HTMLElement | null>(null)
const status = shallowRef<ChatApprovalStatus | null>(null)
const busy = ref<'' | 'connect' | 'pair' | 'test' | 'save' | 'disconnect'>('')
const error = ref('')
const tested = ref(false)
const appId = ref('')
const appIdTouched = ref(false)
const secret = ref('')
const now = ref(Date.now())
/** 换绑：记下旧绑定的时间，变了就是换好了 */
const rebindFrom = ref<number | null>(null)

const step = computed<'setup' | 'pair' | 'bound'>(() => {
  const s = status.value
  if (!s?.appId || !s.secretSet) return 'setup'
  if (s.owner && rebindFrom.value !== s.owner.boundAt) return 'bound'
  return s.owner || s.pairing || s.link === 'online' ? 'pair' : 'setup'
})
const pairing = computed(() => (status.value?.pairing && status.value.pairing.until > now.value ? status.value.pairing : null))
const countdown = computed(() => {
  const seconds = Math.ceil(((pairing.value?.until ?? now.value) - now.value) / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
})
const linkNotice = computed(() => {
  const s = status.value
  if (s?.link === 'error') return { tone: 'vg-notice--danger', icon: AlertTriangle, text: s.linkError || t('ai.phoneApproval.linkFailed') }
  if (s?.link === 'connecting') return { tone: '', icon: Info, text: t('ai.phoneApproval.connecting') }
  // 连上了但缺权限：不说的话，配对码发过去也没反应
  if (s?.link === 'online' && s.linkError) return { tone: 'vg-notice--warning', icon: AlertTriangle, text: s.linkError }
  if (step.value !== 'bound' || !s) return null
  if (!s.settings.enabled) return { tone: '', icon: Info, text: t('ai.phoneApproval.paused') }
  if (s.link !== 'online') return { tone: 'vg-notice--warning', icon: AlertTriangle, text: t('ai.phoneApproval.offline') }
  return { tone: 'vg-notice--accent', icon: CheckCircle2, text: s.owner?.name ? t('ai.phoneApproval.boundAs', { name: s.owner.name }) : t('ai.phoneApproval.bound') }
})
const lastError = computed(() => (status.value?.lastError !== status.value?.linkError ? status.value?.lastError : ''))

function errorText(e: unknown) {
  return (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
}
function apply(next: ChatApprovalStatus) {
  status.value = next
  now.value = Date.now()
  // 用户动过输入框就不再覆盖
  if (!appIdTouched.value) appId.value = next.appId
}

/** 每次操作加一；操作前发出去的查询回来晚了就不要了 */
let version = 0
let polling = false
async function poll() {
  if (!api || polling || busy.value) return
  polling = true
  const from = version
  try {
    const next = await api.status()
    if (from !== version) return
    apply(next)
    await pairWhenOnline()
  } catch (e) {
    if (from === version && !status.value) error.value = errorText(e)
  } finally {
    polling = false
  }
}
async function act(name: Exclude<typeof busy.value, ''>, task: (api: ChatApprovalApi) => Promise<ChatApprovalStatus>) {
  if (!api || busy.value) return false
  busy.value = name
  error.value = ''
  tested.value = false
  version += 1
  try {
    apply(await task(api))
    return true
  } catch (e) {
    error.value = errorText(e)
    return false
  } finally {
    version += 1
    busy.value = ''
  }
}

/** 刚点过连接：连上就直接给配对码，不用再点一次 */
let pairNext = false
async function pairWhenOnline() {
  const s = status.value
  if (!pairNext || s?.link !== 'online') return
  pairNext = false
  if (!s.owner && !s.pairing) await startPairing()
}
async function connect() {
  const input = { appId: appId.value, ...(secret.value ? { secret: secret.value } : {}) }
  if (!(await act('connect', (a) => a.connect(input)))) return
  secret.value = ''
  appIdTouched.value = false
  pairNext = true
  await pairWhenOnline()
}
const startPairing = () => act('pair', (a) => a.startPairing())
async function rebind() {
  if (await startPairing()) rebindFrom.value = status.value?.owner?.boundAt ?? null
}
const save = (patch: Partial<ChatApprovalSettings>) => act('save', (a) => a.saveSettings(patch))
function toggleKind(kind: ChatApprovalKind) {
  const kinds = status.value!.settings.kinds
  void save({ kinds: { ...kinds, [kind]: !kinds[kind] } })
}
const saveHour = (key: 'quietFrom' | 'quietTo', event: Event) => save({ [key]: Number((event.target as HTMLSelectElement).value) })
async function sendTest() {
  if (await act('test', (a) => a.sendTest())) tested.value = !status.value?.lastError
}
async function disconnect() {
  if (!(await askConfirm(t('ai.phoneApproval.disconnectConfirm'), { title: t('ai.phoneApproval.disconnect'), ok: t('ai.phoneApproval.disconnect'), danger: true }))) return
  appIdTouched.value = false
  pairNext = false
  if (await act('disconnect', (a) => a.disconnect())) {
    rebindFrom.value = null
    secret.value = ''
  }
}
const openConsole = () => void window.api.shell.openExternal(FEISHU_CONSOLE).catch((e: unknown) => (error.value = errorText(e)))
const hourText = (hour: number) => `${String(hour).padStart(2, '0')}:00`

let timer = 0
let seconds = 0
onMounted(() => {
  if (!api) return
  void poll()
  timer = window.setInterval(() => {
    // 窗口最小化、切到别的设置页时不查
    if (document.hidden || !root.value?.getClientRects().length) return
    if (status.value?.pairing) now.value = Date.now()
    seconds += 1
    if (seconds % POLL_SECONDS === 0) void poll()
  }, 1000)
})
onBeforeUnmount(() => {
  version += 1
  pairNext = false
  window.clearInterval(timer)
})
</script>

<template>
  <section v-if="api" ref="root" class="vg-card" data-testid="phone-approval">
    <div class="vg-card__head">
      <span class="vg-card__title"><Smartphone :size="16" /> {{ t('ai.phoneApproval.title') }}</span>
      <button v-if="status && step === 'bound'" type="button" class="vg-switch" role="switch" data-testid="phone-approval-toggle" :aria-checked="status.settings.enabled" :aria-label="t('ai.phoneApproval.title')" :class="{ 'is-on': status.settings.enabled }" :disabled="Boolean(busy)" @click="save({ enabled: !status.settings.enabled })"><span class="vg-switch__track"></span></button>
    </div>

    <div class="vg-stack">
      <p class="phone__text">{{ t('ai.phoneApproval.intro') }}</p>
      <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><AlertTriangle :size="15" /> <span class="phone__wrap">{{ error }}</span></div>

      <template v-if="status">
        <div v-if="linkNotice" class="vg-notice" :class="linkNotice.tone" data-testid="phone-approval-link"><component :is="linkNotice.icon" :size="15" /> <span class="phone__wrap">{{ linkNotice.text }}</span></div>
        <div v-if="lastError" class="vg-notice vg-notice--warning"><AlertTriangle :size="15" /> <span class="phone__wrap">{{ t('ai.phoneApproval.lastError', { error: lastError }) }}</span></div>

        <!-- 1 填应用 -->
        <form v-if="step === 'setup'" class="vg-stack" data-testid="phone-approval-setup" @submit.prevent="connect">
          <div class="vg-row"><button type="button" class="vg-btn vg-btn--sm" @click="openConsole"><ExternalLink :size="14" /> {{ t('ai.phoneApproval.openConsole') }}</button></div>
          <div class="phone__fields">
            <label class="vg-field">
              <span class="vg-field__label">{{ t('ai.phoneApproval.appId') }}</span>
              <input v-model.trim="appId" class="vg-input" autocomplete="off" spellcheck="false" placeholder="cli_..." @input="appIdTouched = true" />
            </label>
            <label class="vg-field">
              <span class="vg-field__label">{{ t('ai.phoneApproval.appSecret') }}</span>
              <input v-model.trim="secret" class="vg-input" type="password" autocomplete="new-password" :placeholder="status.secretSet ? t('ai.phoneApproval.secretKept') : ''" />
            </label>
          </div>
          <div class="vg-row">
            <button type="submit" class="vg-btn vg-btn--primary" :disabled="Boolean(busy) || !appId || (!secret && !status.secretSet)"><RefreshCw v-if="busy === 'connect'" :size="14" class="vg-spin" /><Link2 v-else :size="14" /> {{ t('ai.phoneApproval.connect') }}</button>
            <button v-if="status.secretSet" type="button" class="vg-btn vg-btn--ghost" :disabled="Boolean(busy)" @click="disconnect">{{ t('ai.phoneApproval.disconnect') }}</button>
          </div>
        </form>

        <!-- 2 发配对码 -->
        <div v-else-if="step === 'pair'" class="vg-stack" data-testid="phone-approval-pair">
          <p class="phone__text">{{ t('ai.phoneApproval.pairHint') }}</p>
          <div v-if="pairing" class="phone__pair">
            <strong class="phone__code">{{ pairing.code }}</strong>
            <small class="phone__left">{{ t('ai.phoneApproval.codeLeft', { time: countdown }) }}</small>
          </div>
          <div class="vg-row">
            <button type="button" class="vg-btn" :class="{ 'vg-btn--primary': !pairing }" :disabled="Boolean(busy)" @click="startPairing"><RefreshCw :size="14" :class="{ 'vg-spin': busy === 'pair' }" /> {{ t(pairing ? 'ai.phoneApproval.newCode' : 'ai.phoneApproval.getCode') }}</button>
            <button v-if="status.owner" type="button" class="vg-btn vg-btn--ghost" @click="rebindFrom = null">{{ t('ai.phoneApproval.back') }}</button>
            <button v-else type="button" class="vg-btn vg-btn--ghost" :disabled="Boolean(busy)" @click="disconnect">{{ t('ai.phoneApproval.disconnect') }}</button>
          </div>
        </div>

        <!-- 3 绑好了 -->
        <template v-else>
          <div class="vg-field" role="group" :aria-label="t('ai.phoneApproval.kindsTitle')">
            <span class="vg-field__label">{{ t('ai.phoneApproval.kindsTitle') }}</span>
            <div class="vg-row">
              <button v-for="kind in CHAT_APPROVAL_KINDS" :key="kind" type="button" class="vg-chip" :class="{ 'is-on': status.settings.kinds[kind] }" :aria-pressed="status.settings.kinds[kind]" :disabled="Boolean(busy)" @click="toggleKind(kind)">{{ t(`ai.phoneApproval.kinds.${kind}`) }}</button>
            </div>
          </div>
          <div class="vg-row">
            <button type="button" class="vg-btn vg-btn--sm" :disabled="Boolean(busy) || status.link !== 'online'" @click="sendTest"><Send :size="14" /> {{ t('ai.phoneApproval.sendTest') }}</button>
            <span v-if="tested" class="vg-pill vg-pill--green" role="status">{{ t('ai.phoneApproval.testSent') }}</span>
            <span class="phone__waiting">{{ t('ai.phoneApproval.waiting', { count: status.waiting }) }}</span>
          </div>
          <details class="phone__details">
            <summary>{{ t('ai.phoneApproval.advanced') }}</summary>
            <div class="vg-stack phone__details-body">
              <div class="vg-field" role="group" :aria-label="t('ai.phoneApproval.quiet')">
                <span class="vg-field__label">{{ t('ai.phoneApproval.quiet') }}</span>
                <div class="vg-row">
                  <template v-for="key in (['quietFrom', 'quietTo'] as const)" :key="key">
                    <span v-if="key === 'quietTo'" class="phone__text">–</span>
                    <select class="vg-select vg-select--sm" :aria-label="t(`ai.phoneApproval.${key}`)" :value="status.settings[key]" :disabled="Boolean(busy)" @change="saveHour(key, $event)">
                      <option v-for="hour in 24" :key="hour" :value="hour - 1">{{ hourText(hour - 1) }}</option>
                    </select>
                  </template>
                </div>
                <span class="vg-field__hint">{{ t('ai.phoneApproval.quietHint') }}</span>
              </div>
              <div class="vg-row">
                <button type="button" class="vg-btn vg-btn--sm" :disabled="Boolean(busy) || status.link !== 'online'" @click="rebind"><RefreshCw :size="14" /> {{ t('ai.phoneApproval.rebind') }}</button>
                <button type="button" class="vg-btn vg-btn--danger vg-btn--sm" :disabled="Boolean(busy)" @click="disconnect"><Unlink :size="14" /> {{ t('ai.phoneApproval.disconnect') }}</button>
              </div>
            </div>
          </details>
        </template>

        <details v-if="step !== 'bound'" class="phone__details">
          <summary>{{ t('ai.phoneApproval.stepsTitle') }}</summary>
          <ol class="phone__steps phone__details-body">
            <li v-for="n in 6" :key="n">{{ t(`ai.phoneApproval.steps.${n}`, STEP_NAMES) }}</li>
          </ol>
        </details>
      </template>

      <ul class="phone__notes">
        <li>{{ t('ai.phoneApproval.noteComputer') }}</li>
        <li>{{ t('ai.phoneApproval.notePrivacy') }}</li>
        <li>{{ t('ai.phoneApproval.noteOneComputer') }}</li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
.phone__text { margin: 0; font-size: var(--km-size-label); line-height: var(--km-line-label); color: var(--km-body); }
.phone__wrap { min-width: 0; overflow-wrap: anywhere; }
.phone__fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr)); gap: var(--km-space-12); }
.phone__pair { display: flex; align-items: baseline; flex-wrap: wrap; gap: var(--km-space-8) var(--km-space-16); padding: var(--km-space-16); border: 1px solid var(--km-border); border-radius: var(--km-radius-md); background: var(--km-canvas); }
.phone__code { font-size: var(--km-size-metric); line-height: var(--km-line-metric); font-weight: var(--km-weight-metric); letter-spacing: .2em; font-variant-numeric: tabular-nums; color: var(--km-text); user-select: all; }
.phone__left, .phone__waiting { font-size: var(--km-size-caption); line-height: var(--km-line-caption); font-variant-numeric: tabular-nums; color: var(--km-muted); }
.phone__details summary { width: fit-content; cursor: pointer; border-radius: var(--km-radius-sm); font-size: var(--km-size-label); line-height: var(--km-line-label); color: var(--km-body); }
.phone__details summary:hover { color: var(--km-text); }
.phone__details summary:focus-visible { outline: 2px solid var(--km-focus); outline-offset: 2px; }
.phone__details-body { margin-top: var(--km-space-12); }
.phone__steps, .phone__notes { display: flex; flex-direction: column; gap: var(--km-space-6); margin-bottom: 0; padding-left: var(--km-space-20); overflow-wrap: anywhere; }
.phone__steps { list-style: decimal; font-size: var(--km-size-label); line-height: var(--km-line-label); color: var(--km-body); user-select: text; }
.phone__notes { margin-top: 0; list-style: disc; font-size: var(--km-size-caption); line-height: var(--km-line-caption); color: var(--km-muted); }
</style>
