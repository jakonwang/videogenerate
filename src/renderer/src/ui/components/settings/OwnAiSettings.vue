<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, CheckCircle2, Copy, History, Image as ImageIcon, LogOut, MessagesSquare, RefreshCw } from 'lucide-vue-next'
import { OWN_CLAUDE_MODELS, type OwnAiClaudePatch, type OwnAiSourceState, type OwnAiStatus, type OwnAiWindow } from '../../../../../shared/ownAi'

/** 用自己的 ChatGPT / Claude 账号优先生成，没额度自动改走平台。只有内部版能看到。 */
const { t } = useI18n()
const status = ref<OwnAiStatus | null>(null)
const busy = ref(false)
const error = ref('')
const claudeSetup = ref(false)
const copied = ref(false)
const CLAUDE_INSTALL = 'npm install -g @anthropic-ai/claude-code'
const CLAUDE_LOGIN = 'claude auth login --claudeai'

const settingUp = computed(() => Boolean(status.value && status.value.chatgpt.phase !== 'idle'))
const windows = computed(() =>
  [
    { key: 'primary', label: t('cloud.ownAi.window5h'), data: status.value?.chatgpt.primary },
    { key: 'weekly', label: t('cloud.ownAi.windowWeek'), data: status.value?.chatgpt.weekly },
  ].filter((item): item is { key: string; label: string; data: OwnAiWindow } => Boolean(item.data)),
)
const phaseText = computed(() => {
  const current = status.value?.chatgpt
  return current && current.phase !== 'idle' ? t(`cloud.ownAi.phase.${current.phase}`, { percent: current.percent }) : ''
})

function time(value: number) {
  const date = new Date(value)
  const sameDay = date.toDateString() === new Date().toDateString()
  return date.toLocaleString([], sameDay ? { hour: '2-digit', minute: '2-digit' } : { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}
function stateText(state: OwnAiSourceState) {
  if (state.usable) return t('cloud.ownAi.usable')
  const reason = t(`cloud.ownAi.reason.${state.reason}`)
  return state.until ? t('cloud.ownAi.pausedUntil', { reason, time: time(state.until) }) : t('cloud.ownAi.paused', { reason })
}

let timer = 0
let alive = true
async function run(task: () => Promise<OwnAiStatus>, quiet = false) {
  if (!quiet) {
    busy.value = true
    error.value = ''
  }
  try {
    status.value = await task()
  } catch (e) {
    if (!quiet) error.value = (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
  } finally {
    if (!quiet) busy.value = false
  }
}
/** 下载、登录时每秒看一次进度，平时 10 秒看一次状态 */
function poll() {
  if (!alive) return
  timer = window.setTimeout(async () => {
    if (!busy.value) await run(() => window.api.ownAi.status(), true)
    poll()
  }, settingUp.value ? 1000 : 10_000)
}
async function act(task: () => Promise<OwnAiStatus>) {
  window.clearTimeout(timer)
  await run(task)
  window.clearTimeout(timer)
  poll()
}

const refresh = () => act(() => window.api.ownAi.status(true))
const toggleChatgpt = () => act(() => window.api.ownAi.setChatgpt(!(status.value?.chatgpt.enabled || settingUp.value)))
const logout = () => act(() => window.api.ownAi.logoutChatgpt())
const saveClaude = (patch: OwnAiClaudePatch) => act(() => window.api.ownAi.setClaude(patch))
async function copyLoginUrl() {
  await navigator.clipboard.writeText(status.value?.chatgpt.loginUrl || '')
  copied.value = true
  window.setTimeout(() => (copied.value = false), 2000)
}
async function toggleClaude() {
  const enabled = !status.value?.claude.enabled
  await saveClaude({ enabled })
  // 没装或没登录，打不开：把步骤展开给用户看
  claudeSetup.value = enabled && !status.value?.claude.enabled
}

onMounted(async () => {
  await run(() => window.api.ownAi.status(), true)
  await refresh()
})
onBeforeUnmount(() => {
  alive = false
  window.clearTimeout(timer)
})
</script>

<template>
  <div class="vg-stack" data-testid="settings-own-ai">
    <div v-if="error" class="vg-notice vg-notice--danger"><AlertTriangle :size="15" /> <span>{{ error }}</span></div>

    <template v-if="status">
      <section class="vg-card" data-testid="own-ai-chatgpt">
        <div class="own__head">
          <button type="button" class="vg-switch own__switch" role="switch" :aria-checked="status.chatgpt.enabled" :aria-label="t('cloud.ownAi.chatgptTitle')" :class="{ 'is-on': status.chatgpt.enabled || settingUp }" :disabled="busy || !status.chatgpt.supported" @click="toggleChatgpt"><span class="vg-switch__track"></span></button>
          <div class="own__copy">
            <strong>{{ t('cloud.ownAi.chatgptTitle') }}</strong>
            <small>{{ t('cloud.ownAi.chatgptDesc') }}</small>
          </div>
          <span v-if="status.chatgpt.loggedIn && status.chatgpt.plan" class="vg-pill vg-pill--green own__plan">{{ status.chatgpt.plan }}</span>
        </div>

        <div v-if="!status.chatgpt.supported" class="vg-notice own__block">{{ t('cloud.ownAi.unsupported') }}</div>
        <div v-else-if="phaseText" class="vg-notice vg-notice--accent own__block">
          <RefreshCw :size="15" class="vg-spin" />
          <div class="own__phase">
            <span>{{ phaseText }}</span>
            <small v-if="status.chatgpt.loginUrl">{{ t('cloud.ownAi.loginHint') }}</small>
            <span v-if="status.chatgpt.phase === 'downloading'" class="vg-progress"><span class="vg-progress__bar"><span class="vg-progress__fill" :style="{ width: `${status.chatgpt.percent}%` }"></span></span></span>
          </div>
          <button v-if="status.chatgpt.loginUrl" type="button" class="vg-btn vg-btn--primary vg-btn--sm" @click="copyLoginUrl"><Copy :size="13" /> {{ t(copied ? 'cloud.ownAi.copied' : 'cloud.ownAi.copyLogin') }}</button>
          <button type="button" class="vg-btn vg-btn--sm" :disabled="busy" @click="toggleChatgpt">{{ t('common.cancel') }}</button>
        </div>
        <div v-else-if="status.chatgpt.error" class="vg-notice vg-notice--danger own__block"><AlertTriangle :size="15" /> <span>{{ status.chatgpt.error }}</span></div>

        <template v-if="status.chatgpt.enabled">
          <div class="vg-notice own__block" :class="status.chatgpt.state.usable ? 'vg-notice--accent' : 'vg-notice--warning'" data-testid="own-ai-chatgpt-state">
            <component :is="status.chatgpt.state.usable ? CheckCircle2 : AlertTriangle" :size="15" />
            <span>{{ stateText(status.chatgpt.state) }}</span>
          </div>
          <div v-if="windows.length" class="own__windows">
            <div v-for="item in windows" :key="item.key" class="own__window">
              <span>{{ item.label }}<b>{{ t('cloud.ownAi.used', { percent: item.data.usedPercent }) }}</b></span>
              <span class="vg-progress"><span class="vg-progress__bar"><span class="vg-progress__fill" :class="{ 'vg-progress__fill--fail': item.data.usedPercent >= 100 }" :style="{ width: `${Math.min(100, item.data.usedPercent)}%` }"></span></span></span>
              <small v-if="item.data.resetsAt">{{ t('cloud.ownAi.resetsAt', { time: time(item.data.resetsAt) }) }}</small>
            </div>
          </div>
          <div class="own__foot">
            <span><ImageIcon :size="13" /> {{ t('cloud.ownAi.todayImage', { n: status.chatgpt.today.image }) }}</span>
            <span><MessagesSquare :size="13" /> {{ t('cloud.ownAi.todayChat', { n: status.chatgpt.today.chat }) }}</span>
            <button type="button" class="vg-btn vg-btn--ghost vg-btn--sm" :disabled="busy" @click="logout"><LogOut :size="13" /> {{ t('cloud.ownAi.logout') }}</button>
          </div>
        </template>
      </section>

      <section v-if="status.claude.available" class="vg-card" data-testid="own-ai-claude">
        <div class="own__head">
          <button type="button" class="vg-switch own__switch" role="switch" :aria-checked="status.claude.enabled" :aria-label="t('cloud.ownAi.claudeTitle')" :class="{ 'is-on': status.claude.enabled }" :disabled="busy" @click="toggleClaude"><span class="vg-switch__track"></span></button>
          <div class="own__copy">
            <strong>{{ t('cloud.ownAi.claudeTitle') }}</strong>
            <small>{{ t('cloud.ownAi.claudeDesc') }}</small>
          </div>
          <span v-if="status.claude.loggedIn && status.claude.plan" class="vg-pill vg-pill--green own__plan">{{ status.claude.plan }}</span>
        </div>

        <div v-if="claudeSetup && !status.claude.loggedIn" class="vg-notice vg-notice--warning own__block" data-testid="own-ai-claude-setup">
          <AlertTriangle :size="15" />
          <div class="own__steps">
            <b>{{ t(status.claude.installed ? 'cloud.ownAi.claudeNeedLogin' : 'cloud.ownAi.claudeNeedInstall') }}</b>
            <span v-if="!status.claude.installed">{{ t('cloud.ownAi.claudeStepInstall') }} <code>{{ CLAUDE_INSTALL }}</code></span>
            <span>{{ t(status.claude.installed ? 'cloud.ownAi.claudeStepLoginOnly' : 'cloud.ownAi.claudeStepLogin') }} <code>{{ CLAUDE_LOGIN }}</code></span>
            <span>{{ t('cloud.ownAi.claudeApiHint') }}</span>
            <span>{{ t('cloud.ownAi.claudeStepDone') }}</span>
          </div>
        </div>

        <template v-if="status.claude.enabled">
          <div class="vg-notice own__block" :class="status.claude.state.usable ? 'vg-notice--accent' : 'vg-notice--warning'">
            <component :is="status.claude.state.usable ? CheckCircle2 : AlertTriangle" :size="15" />
            <span>{{ stateText(status.claude.state) }}</span>
          </div>
          <div class="own__fields">
            <label class="vg-field">
              <span class="vg-field__label">{{ t('cloud.ownAi.model') }}</span>
              <select class="vg-select" :value="status.claude.model" :disabled="busy" @change="saveClaude({ model: ($event.target as HTMLSelectElement).value })">
                <option v-for="item in OWN_CLAUDE_MODELS" :key="item.id" :value="item.id">{{ item.label }}</option>
              </select>
            </label>
            <label class="vg-field">
              <span class="vg-field__label">{{ t('cloud.ownAi.dailyLimit') }}</span>
              <input class="vg-input" type="number" min="1" max="10000" :value="status.claude.dailyLimit" :disabled="busy" @change="saveClaude({ dailyLimit: Number(($event.target as HTMLInputElement).value) })" />
            </label>
          </div>
          <div class="own__foot"><span><MessagesSquare :size="13" /> {{ t('cloud.ownAi.todayChat', { n: status.claude.today.chat }) }}</span></div>
        </template>
      </section>

      <section class="vg-card">
        <div class="vg-card__head own__recent-head">
          <span class="vg-card__title"><History :size="16" /> {{ t('cloud.ownAi.recentTitle') }}</span>
          <button type="button" class="vg-btn vg-btn--sm" :disabled="busy || settingUp" @click="refresh"><RefreshCw :size="13" :class="{ 'vg-spin': busy }" /> {{ t('cloud.ownAi.recheck') }}</button>
        </div>
        <p v-if="!status.recent.length" class="vg-field__hint">{{ t('cloud.ownAi.recentEmpty') }}</p>
        <ul v-else class="own__recent">
          <li v-for="item in status.recent" :key="`${item.source}${item.capability}${item.reason}${item.until}`">
            <time>{{ time(item.at) }}</time>
            <span>{{ t('cloud.ownAi.recentItem', { source: item.source === 'claude' ? 'Claude' : 'ChatGPT', kind: t(`cloud.ownAi.${item.capability}`), reason: t(`cloud.ownAi.reason.${item.reason}`) }) }}</span>
          </li>
        </ul>
        <p class="vg-field__hint own__note">{{ t('cloud.ownAi.note') }}</p>
      </section>
    </template>
  </div>
</template>

<style scoped>
.own__head { display: flex; align-items: center; gap: 12px; }
.own__switch { border: 0; background: transparent; padding: 0; flex-shrink: 0; }
.own__switch:disabled { opacity: .55; cursor: default; }
.own__copy { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.own__copy strong { font-size: 14px; color: var(--theme-text); }
.own__copy small { font-size: 12px; line-height: 1.5; color: var(--theme-text-muted); }
.own__plan { text-transform: capitalize; flex-shrink: 0; }
.own__block { margin-top: 12px; align-items: center; }
.own__phase { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.own__phase small { color: var(--theme-text-muted); line-height: 1.5; }
.own__windows { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px 20px; margin-top: 14px; }
.own__window { display: flex; flex-direction: column; gap: 5px; font-size: 12px; color: var(--theme-text-secondary); }
.own__window > span:first-child { display: flex; justify-content: space-between; }
.own__window b { font-variant-numeric: tabular-nums; color: var(--theme-text); }
.own__window small { color: var(--theme-text-muted); }
.own__foot { display: flex; align-items: center; flex-wrap: wrap; gap: 16px; margin-top: 12px; font-size: 12px; color: var(--theme-text-muted); }
.own__foot span { display: inline-flex; align-items: center; gap: 5px; }
.own__foot button { margin-left: auto; }
.own__steps { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.own__steps code { padding: 2px 6px; border-radius: 5px; background: var(--theme-input); color: var(--theme-text); user-select: all; overflow-wrap: anywhere; }
.own__fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; margin-top: 14px; }
.own__recent-head { margin-bottom: 8px; }
.own__recent { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; font-size: 12px; color: var(--theme-text-secondary); }
.own__recent li { display: flex; gap: 10px; }
.own__recent time { flex-shrink: 0; min-width: 84px; color: var(--theme-text-muted); font-variant-numeric: tabular-nums; }
.own__note { margin-top: 10px; }
</style>
