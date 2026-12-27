<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { RouterView, useRoute, useRouter } from 'vue-router'
import { i18n, loadLocaleWithFallbacks } from '@/i18n'
import UpdateReadyModal from './components/UpdateReadyModal.vue'
import { useAppSettingsStore } from '@/stores/appSettings'
import DesignInspectorOverlay from './components/DesignInspectorOverlay.vue'
import TitleBar from './components/TitleBar.vue'
import TeamFirstPassword from './components/team/TeamFirstPassword.vue'
import { useCloudAuthStore } from '@/stores/cloudAuth'

const appSettings = useAppSettingsStore()
const router = useRouter()
const route = useRoute()
const cloudAuth = useCloudAuthStore()
/** 成员第一次登录、被重设密码：改完才能进 */
const firstPassword = computed(() => Boolean(cloudAuth.status?.loggedIn && cloudAuth.status.mustChangePassword))
async function logout() {
  const result = await window.api.cloud.logout()
  if (result.ok) cloudAuth.setStatus(result.status)
  await router.replace('/login')
}
const updateModalOpen = ref(false)
const updateVersion = ref('')
const updateDownloadUrl = ref('')
const showDesignInspectorOverlay = computed(() => import.meta.env.DEV && !route.path.includes('/clone'))

let offUpdaterDownloaded: (() => void) | null = null

onMounted(async () => {
  appSettings.applyTheme()
  await loadLocaleWithFallbacks(appSettings.locale)
  i18n.global.locale.value = appSettings.locale
  await window.api.getPaths()
  await appSettings.syncLocaleToMain()

  offUpdaterDownloaded = window.api.updater.onUpdateDownloaded((p) => {
    updateVersion.value = p?.version ?? ''
    updateDownloadUrl.value = p?.manual ? p.downloadUrl ?? '' : ''
    updateModalOpen.value = true
  })
})

onUnmounted(() => {
  offUpdaterDownloaded?.()
})
</script>

<template>
  <div class="app-root h-full w-full overflow-hidden">
    <div v-if="firstPassword" class="ui-app app-first-password">
      <TitleBar minimal />
      <TeamFirstPassword :account="cloudAuth.status?.account ?? undefined" @done="cloudAuth.refresh()" @logout="logout" />
    </div>
    <RouterView v-else />
    <DesignInspectorOverlay v-if="showDesignInspectorOverlay" />
    <UpdateReadyModal
      :open="updateModalOpen"
      :version="updateVersion"
      :download-url="updateDownloadUrl"
      @dismiss="updateModalOpen = false"
      @restart="updateModalOpen = false"
    />
  </div>
</template>

<style scoped>
.app-first-password { display: flex; flex-direction: column; height: 100%; }
</style>
