<script setup lang="ts">
import { useCloudAuthStore } from '@/stores/cloudAuth'
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import {
  AlarmClock, Brain, Check, Cloud, DownloadCloud, FolderOpen, HardDrive, Info, KeyRound, MonitorSmartphone, Palette, RefreshCw, Save,
  Server, Settings as SettingsIcon, Sparkles, UserRound, UserRoundCheck, Users,
} from 'lucide-vue-next'
import { useAppSettingsStore, type AppTheme } from '@/stores/appSettings'
import KmPageHead from '../components/km/KmPageHead.vue'
import StorageManagementPanel from '../components/StorageManagementPanel.vue'
import MovingPanel from '../components/MovingPanel.vue'
import BrandMemorySettings from '../components/ai/BrandMemorySettings.vue'
import AiAutomationSettings from '../components/ai/AiAutomationSettings.vue'
import { useModelSettings } from '../composables/useModelSettings'
import ModelSettingsSection from '../components/settings/ModelSettingsSection.vue'
import ModelSettingsSummary from '../components/settings/ModelSettingsSummary.vue'
import ManagedAiServicePanel from '../components/settings/ManagedAiServicePanel.vue'
import TeamPanel from '../components/team/TeamPanel.vue'
import TeamMyAccount from '../components/team/TeamMyAccount.vue'
import { confirmTeamLeave } from '../components/team/teamLeave'
import { canManageTeam, canOpen, isOwner } from '@/lib/teamAccess'

const settingsBusy = ref(false)
const settingsMessage = ref('')
type SettingsSection =
  | 'appearance'
  | 'platforms'
  | 'capabilities'
  | 'storage-management'
  | 'moving'
  | 'qiniu'
  | 'brand'
  | 'automation'
  | 'ai-service'
  | 'own-ai'
  | 'team'
  | 'me'

/** 换电脑只有电脑端有：网页版没有这个接口，整栏不出现 */
const movingAvailable = Boolean((window.api as Partial<typeof window.api>).moving)
const settingsSection = ref<SettingsSection>('appearance')
const settingsNavPanel = ref<HTMLElement | null>(null)
const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const appSettings = useAppSettingsStore()

watch(() => route.query.section, (value) => {
  const section = String(Array.isArray(value) ? value[0] : value || '') as SettingsSection
  if (['appearance', 'platforms', 'capabilities', 'storage-management', 'qiniu', 'brand', 'automation', 'ai-service', 'own-ai', 'team', 'me'].includes(section) || (section === 'moving' && movingAvailable)) settingsSection.value = section
}, { immediate: true })

function revealActiveSettingsSection() {
  void nextTick(() => {
    settingsNavPanel.value?.querySelector<HTMLElement>('.settings-nav__item.is-active')?.scrollIntoView({
      block: 'nearest',
      inline: 'center',
    })
  })
}

watch(settingsSection, revealActiveSettingsSection)
const accessKeyInput = ref(appSettings.accessKey)
const accessKeyVisible = ref(false)
const accessKeyMessage = ref('')
const themeOptions: Array<{ value: AppTheme; labelKey: string }> = [
  { value: 'dark-teal', labelKey: 'settings.appearance.themes.darkTeal' },
  { value: 'light-teal', labelKey: 'settings.appearance.themes.lightTeal' },
  { value: 'light-blue', labelKey: 'settings.appearance.themes.lightBlue' },
  { value: 'light-violet', labelKey: 'settings.appearance.themes.lightViolet' },
  { value: 'light-orange', labelKey: 'settings.appearance.themes.lightOrange' },
  { value: 'mono', labelKey: 'settings.appearance.themes.mono' },
]
const modelSettings = useModelSettings({ t, message: settingsMessage })
const { modelSettingsBusy, refreshModelSettings, saveModelSettings } = modelSettings
const allSectionGroups = [
  {
    key: 'general',
    labelKey: 'settings.navigation.groups.general',
    items: [
      { key: 'appearance', labelKey: 'settings.sections.appearance.label', icon: Palette },
    ],
  },
  {
    key: 'team',
    labelKey: 'team.nav.group',
    items: [
      { key: 'team', labelKey: 'team.nav.title', icon: Users },
    ],
  },
  {
    key: 'ai',
    labelKey: 'settings.navigation.groups.ai',
    items: [
      { key: 'platforms', labelKey: 'settings.sections.platforms.label', icon: KeyRound },
      { key: 'capabilities', labelKey: 'settings.sections.capabilities.label', icon: Server },
    ],
  },
  {
    key: 'producer',
    labelKey: 'ai.settingsGroup',
    items: [
      { key: 'brand', labelKey: 'ai.brand.title', icon: Brain },
      { key: 'automation', labelKey: 'ai.automation.navTitle', icon: AlarmClock },
    ],
  },
  {
    key: 'storage',
    labelKey: 'settings.navigation.groups.storage',
    items: [
      { key: 'storage-management', labelKey: 'settings.sections.storageManagement.label', icon: HardDrive },
      { key: 'qiniu', labelKey: 'settings.sections.qiniu.label', icon: Cloud },
    ],
  },
] as const

const cloudAuth = useCloudAuthStore()
void cloudAuth.ensureLoaded()
/**
 * 商业版托管模式：平台 Key、模型、七牛都由后台统一配置（Key 只在服务器），
 * 普通用户看不到「AI 平台 / 模型能力 / 七牛云」，换成一个「AI 服务」说明页（不用填 Key、怎么计费）。
 */
const managedAi = computed(() => Boolean(cloudAuth.status?.managedSettings))
const MANAGED_HIDDEN: readonly string[] = ['platforms', 'capabilities', 'qiniu']
/** 「自己的 AI 账号」只有内部版有：客户版、网页版打包时连组件一起去掉，整栏不出现 */
const OwnAiSettings = defineAsyncComponent(() => import('../components/settings/OwnAiSettings.vue'))
const ownAiAvailable = ref(false)
const OWN_AI_ITEM = { key: 'own-ai', labelKey: 'cloud.ownAi.navTitle', icon: UserRoundCheck } as const
const MOVING_ITEM = { key: 'moving', labelKey: 'settings.sections.moving.label', icon: MonitorSmartphone } as const
const ME_ITEM = { key: 'me', labelKey: 'team.nav.me', icon: UserRound } as const
/** 成员只看得到自己能用的：外观、我的账号、成员与权限（副管理员）、品牌记忆；密钥、存储、换电脑、自动化都是店主的 */
const memberSections = computed(() => [
  { key: 'general', labelKey: 'settings.navigation.groups.general', items: [allSectionGroups[0].items[0], ME_ITEM] },
  ...(canManageTeam() ? [allSectionGroups[1]] : []),
  ...(canOpen('/brand') ? [{ key: 'producer', labelKey: 'ai.settingsGroup', items: [allSectionGroups[3].items[0]] }] : []),
])
const sectionGroups = computed(() => !isOwner() ? memberSections.value :
  allSectionGroups.map((group) => {
    const extra = group.key === 'ai' && ownAiAvailable.value ? [OWN_AI_ITEM] : group.key === 'storage' && movingAvailable ? [MOVING_ITEM] : []
    if (!managedAi.value) return { ...group, items: [...group.items, ...extra] }
    if (group.key === 'ai') {
      return { ...group, items: [{ key: 'ai-service', labelKey: 'cloud.settings.aiServiceLabel', icon: Sparkles } as const, ...extra] }
    }
    return { ...group, items: [...group.items.filter((item) => !MANAGED_HIDDEN.includes(item.key)), ...extra] }
  }),
)
watch(
  [managedAi, settingsSection],
  ([managed, section]) => {
    if (!isOwner()) return
    if (managed && MANAGED_HIDDEN.includes(section)) settingsSection.value = 'ai-service'
    else if (!managed && section === 'ai-service') settingsSection.value = 'platforms'
  },
  { immediate: true },
)
// 地址写了没权限的栏目、店主打开「我的账号」：回到外观
watch(
  [sectionGroups, settingsSection],
  ([groups, section]) => {
    if (section === 'own-ai' && isOwner()) return // 有没有这一栏要等 checkOwnAi
    if (!groups.some((group) => group.items.some((item) => item.key === section))) settingsSection.value = 'appearance'
  },
  { immediate: true },
)
async function openSection(section: SettingsSection) {
  if (section === settingsSection.value || !(await confirmTeamLeave())) return
  settingsSection.value = section
  // 地址里还写着旧栏目时一起换掉，不然再点同一个链接没反应
  if (route.query.section) void router.replace({ query: { section } })
}
async function logout() {
  const result = await window.api.cloud.logout()
  if (!result.ok) return
  cloudAuth.setStatus(result.status)
  await router.replace('/login')
}
const heroDesc = computed(() => settingsSection.value === 'team' || !isOwner() ? t('team.nav.heroSubtitle') : managedAi.value ? t('cloud.settings.heroSubtitleManaged') : t('settings.hero.subtitle'))
const isModelSettingsSection = computed(() => isOwner() && !managedAi.value && ['platforms', 'capabilities', 'qiniu'].includes(settingsSection.value))

const settingsMessageTone = computed(() => {
  const text = String(settingsMessage.value || '').trim().toLowerCase()
  if (!text) return 'neutral'
  // Messages are localized, so match both English and Chinese wording.
  if (/fail|error|invalid|失败|错误|无效/.test(text)) return 'error'
  return /saved|loaded|opened|started|success|已保存|已加载|已打开|已开始|成功/.test(text) ? 'success' : 'neutral'
})

// 成功提示 4 秒后自己收起；刚进页面的「已加载」不用提示
let settingsMessageTimer = 0
watch(settingsMessage, () => {
  window.clearTimeout(settingsMessageTimer)
  if (settingsMessageTone.value === 'success') settingsMessageTimer = window.setTimeout(() => { settingsMessage.value = '' }, 4000)
})
onBeforeUnmount(() => window.clearTimeout(settingsMessageTimer))

async function openDataDir() {
  try {
    const paths = (await window.api.getPaths()) as { dataDir?: string }
    const dir = String(paths?.dataDir ?? '').trim()
    if (!dir) {
      settingsMessage.value = t('settings.messages.dataDirNotFound')
      return
    }
    await window.api.shell.openPath(dir)
    settingsMessage.value = t('settings.messages.dataDirOpened')
  } catch (e: any) {
    settingsMessage.value = `${t('settings.messages.openDataDirFailed')}: ${e?.message ?? String(e)}`
  }
}

async function checkUpdatesNow() {
  if (settingsBusy.value) return
  settingsBusy.value = true
  settingsMessage.value = ''
  try {
    const res = (await window.api.updater.checkForUpdates()) as { ok: true } | { ok: false; reason?: string; message?: string }
    settingsMessage.value = res?.ok ? t('settings.messages.updateCheckStarted') : `${t('settings.messages.updateCheckFailed')}: ${res?.message ?? res?.reason ?? 'unknown'}`
  } catch (e: any) {
    settingsMessage.value = `${t('settings.messages.updateCheckFailed')}: ${e?.message ?? String(e)}`
  } finally {
    settingsBusy.value = false
  }
}

function selectTheme(theme: AppTheme) {
  appSettings.setTheme(theme)
}

function saveAccessKey() {
  appSettings.saveAccessKey(accessKeyInput.value)
  accessKeyInput.value = appSettings.accessKey
  accessKeyMessage.value = appSettings.accessKey
    ? t('settings.access.savedLocally')
    : t('settings.access.cleared')
}

async function checkOwnAi() {
  try {
    if (!OwnAiSettings) throw new Error('not in this edition')
    await window.api.ownAi.status()
    ownAiAvailable.value = true
  } catch {
    if (settingsSection.value === 'own-ai') settingsSection.value = 'appearance'
  }
}

onMounted(() => {
  if (isOwner()) void checkOwnAi()
  if (isOwner()) void refreshModelSettings().then(() => { if (settingsMessageTone.value === 'success') settingsMessage.value = '' })
  window.addEventListener('resize', revealActiveSettingsSection)
  revealActiveSettingsSection()
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', revealActiveSettingsSection)
})
</script>

<template>
  <div class="vg-scope vg-page settings" data-testid="settings-page" :class="{ 'is-storage-section': settingsSection === 'storage-management' }">
    <KmPageHead :icon="SettingsIcon" :title="t('settings.hero.title')" :desc="heroDesc">
      <!-- 成员与权限：右边只放这一页自己的按钮（TeamPanel 传送过来） -->
      <div v-if="settingsSection === 'team'" id="settings-team-actions" class="settings__team-actions"></div>
      <template v-else>
      <button class="vg-btn" type="button" :disabled="settingsBusy" @click="checkUpdatesNow"><DownloadCloud :size="15" /> {{ t('settings.actions.checkUpdates') }}</button>
      <button v-if="isOwner()" class="vg-btn" type="button" data-testid="settings-open-data-dir" @click="openDataDir"><FolderOpen :size="15" /> {{ t('settings.actions.openDataDir') }}</button>
      <button v-if="!managedAi && isOwner()" class="vg-btn km-icon-btn" type="button" :title="t('settings.actions.refresh')" :aria-label="t('settings.actions.refresh')" @click="refreshModelSettings"><RefreshCw :size="15" /></button>
      <button v-if="isModelSettingsSection" class="vg-btn vg-btn--primary" type="button" :disabled="modelSettingsBusy" @click="saveModelSettings"><Save :size="15" /> {{ modelSettingsBusy ? t('settings.actions.saving') : t('settings.actions.saveSettings') }}</button>
      </template>
    </KmPageHead>

    <div v-if="settingsMessage && (!managedAi || settingsMessageTone === 'error')" class="vg-notice" :class="settingsMessageTone === 'success' ? 'vg-notice--accent' : settingsMessageTone === 'error' ? 'vg-notice--danger' : ''">
      <Info :size="16" /><span>{{ settingsMessage }}</span>
    </div>

    <section class="settings__layout">
      <aside ref="settingsNavPanel" class="vg-card settings-nav">
        <div v-for="group in sectionGroups" :key="group.key" class="settings-nav__group">
          <div class="settings-nav__label">{{ t(group.labelKey) }}</div>
          <button
            v-for="item in group.items"
            :key="item.key"
            type="button"
            class="settings-nav__item"
            :class="{ 'is-active': settingsSection === item.key }"
            :data-settings-section="item.key"
            @click="openSection(item.key)"
          >
            <component :is="item.icon" :size="17" class="settings-nav__icon" />
            <span>{{ t(item.labelKey) }}</span>
          </button>
        </div>
      </aside>

      <main class="settings__main">
        <!-- Appearance -->
        <template v-if="settingsSection === 'appearance'">
          <section class="vg-card">
            <div class="vg-card__head">
              <span class="vg-card__title"><Palette :size="16" /> {{ t('settings.appearance.title') }} <small>{{ t('settings.appearance.subtitle') }}</small></span>
            </div>
            <div class="theme-grid">
              <button
                v-for="theme in themeOptions"
                :key="theme.value"
                type="button"
                class="theme-option"
                :class="[`theme-option--${theme.value}`, { 'is-active': appSettings.theme === theme.value }]"
                @click="selectTheme(theme.value)"
              >
                <span class="theme-option__preview">
                  <i class="theme-option__line"></i>
                  <i class="theme-option__dot"></i>
                  <i class="theme-option__field"></i>
                </span>
                <span class="theme-option__label">
                  {{ t(theme.labelKey) }}
                  <Check v-if="appSettings.theme === theme.value" :size="14" />
                </span>
              </button>
            </div>
          </section>
        </template>

        <TeamPanel v-else-if="settingsSection === 'team'" :logged-in="Boolean(cloudAuth.status?.loggedIn)" actions-to="#settings-team-actions" @login="router.push({ name: 'login', query: { next: '/settings?section=team' } })" />

        <TeamMyAccount v-else-if="settingsSection === 'me'" :account="cloudAuth.status?.account ?? ''" @logout="logout" />

        <!-- 托管模式：AI 服务说明 -->
        <ManagedAiServicePanel v-else-if="settingsSection === 'ai-service'" @open-billing="router.push({ name: 'billing' })" />

        <component :is="OwnAiSettings" v-else-if="settingsSection === 'own-ai' && ownAiAvailable" />

        <!-- Platforms -->
        <ModelSettingsSection v-else-if="settingsSection === 'platforms' || settingsSection === 'capabilities'" :ms="modelSettings" :section="settingsSection" />

        <!-- Storage -->
        <StorageManagementPanel v-else-if="settingsSection === 'storage-management'" />

        <MovingPanel v-else-if="settingsSection === 'moving' && movingAvailable" />

        <BrandMemorySettings v-else-if="settingsSection === 'brand'" />

        <AiAutomationSettings v-else-if="settingsSection === 'automation'" />

        <!-- Qiniu -->
        <ModelSettingsSection v-else-if="settingsSection === 'qiniu'" :ms="modelSettings" section="qiniu" />

        <ModelSettingsSummary v-if="isModelSettingsSection && settingsSection !== 'qiniu'" />
      </main>

    </section>
  </div>
</template>

<style scoped>
.settings__team-actions { display: flex; align-items: center; gap: 8px; min-height: var(--km-control-md); }
.settings { width: min(1408px, 100%); margin: 0 auto; }
.settings__layout { display: grid; grid-template-columns: 240px minmax(0, 1fr); gap: 14px; align-items: start; }
.settings__main { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.settings-nav { position: sticky; top: 0; display: flex; flex-direction: column; gap: 10px; padding: 12px 8px; }
.settings-nav__group { display: flex; flex-direction: column; gap: 2px; }
.settings-nav__label { padding: 4px 12px; color: var(--km-muted); font-size: 12px; }
.settings-nav__item { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 38px; padding: 0 12px; border: 0; border-radius: var(--km-radius-md); background: none; color: var(--km-body); font: inherit; font-size: 13px; text-align: left; cursor: pointer; }
.settings-nav__item:hover { background: var(--km-hover); color: var(--km-text); }
.settings-nav__item.is-active { background: var(--km-selected); color: var(--km-brand-text); font-weight: 600; }
.settings-nav__icon { flex: none; }

/* Theme picker: previews deliberately use each theme's real colours. */
.theme-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 12px; }
.theme-option { display: flex; flex-direction: column; padding: 0; overflow: hidden; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-panel); color: var(--km-text); cursor: pointer; text-align: left; transition: border-color .15s; }
.theme-option:hover { border-color: var(--km-control); }
.theme-option.is-active { border-color: var(--km-brand); }
.theme-option__preview { position: relative; display: block; width: 100%; height: 92px; background: #090e18; border-bottom: 1px solid var(--km-border); }
.theme-option__preview i { position: absolute; display: block; }
.theme-option__line { left: 10px; top: 12px; width: 48%; height: 8px; border-radius: 99px; background: var(--km-chart-1); }
.theme-option__dot { left: 10px; bottom: 10px; width: 14px; height: 14px; border-radius: 999px; background: var(--km-chart-1); }
.theme-option__field { left: 30px; right: 10px; bottom: 10px; height: 22px; border-radius: 8px; background: #151827; }
.theme-option--mono .theme-option__preview { background: #ffffff; }
.theme-option--mono .theme-option__line { background: #171717; }
.theme-option--mono .theme-option__dot { background: #171717; }
.theme-option--mono .theme-option__field { background: #f7f7f8; }
.theme-option--light-teal .theme-option__preview { background: #f7f9f8; }
.theme-option--light-teal .theme-option__line { background: #066b4d; }
.theme-option--light-teal .theme-option__dot { background: #087f5b; }
.theme-option--light-teal .theme-option__field { background: #e8f5ef; }
.theme-option--light-blue .theme-option__preview,
.theme-option--light-violet .theme-option__preview,
.theme-option--light-orange .theme-option__preview { background: #f3f5fa; }
.theme-option--light-blue .theme-option__line, .theme-option--light-blue .theme-option__dot { background: #2f6bed; }
.theme-option--light-blue .theme-option__field { background: #eaf1fe; }
.theme-option--light-violet .theme-option__line, .theme-option--light-violet .theme-option__dot { background: var(--km-chart-3); }
.theme-option--light-violet .theme-option__field { background: #f1eafe; }
.theme-option--light-orange .theme-option__line, .theme-option--light-orange .theme-option__dot { background: #e8710a; }
.theme-option--light-orange .theme-option__field { background: #fff1e3; }
.theme-option__label { display: flex; width: 100%; align-items: center; justify-content: space-between; gap: 6px; padding: 10px 12px; font-size: 13px; font-weight: 600; }
.theme-option__label svg { color: var(--km-brand-text); }

@media (max-width: 900px) {
  .settings__layout { grid-template-columns: minmax(0, 1fr); }
  .settings-nav { position: static; }
}
</style>
