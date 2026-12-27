<script setup lang="ts">
import { computed, watch } from 'vue'
import { useRoute } from 'vue-router'
import { Boxes, Clapperboard, House, ScanSearch, UserRound } from 'lucide-vue-next'
import { requestSync } from './lib/sync'
import { toastMessage } from './lib/toast'
import PhoneBar from './components/PhoneBar.vue'
import WebShell from './components/web/WebShell.vue'
import { desktopPages, isWideScreen } from './lib/layout'
import { finishFirstPassword, needsNewPassword, session, signOut } from './lib/session'
import { useRouter } from 'vue-router'
import { can, canOpen, pageDenied, type PageDenied } from '@desktop-src/lib/teamAccess'
import TeamDenied from '@desktop-src/ui/components/team/TeamDenied.vue'
import TeamFirstPassword from '@desktop-src/ui/components/team/TeamFirstPassword.vue'

const route = useRoute()
const router = useRouter()
const firstPassword = computed(needsNewPassword)
/** 成员没权限的页面：不打开，说明要店主开通什么 */
const denied = computed<PageDenied | null>(() => {
  if (route.meta.public) return null
  // 手机上的「上新」只有一键上新，还不能只看部分店铺
  if (!desktopPages && route.path === '/launch' && !can('productLaunch.list')) return pageDenied(route.fullPath) ?? { kind: 'shops' }
  return pageDenied(route.fullPath)
})
// 账号被停用、登录失效：马上回登录页，不留在里面
watch(() => session.ready && !session.token, (out) => {
  if (out && !router.currentRoute.value.meta.public) void router.replace('/login')
})
async function logout() {
  await signOut()
  await router.replace('/login')
}
async function passwordDone() {
  await finishFirstPassword().catch((error) => { toastMessage.value = String((error as Error).message) })
  void requestSync()
}
// Computer-width screens get the desktop-style shell; phones keep the App layout with the tab bar.
const webShell = computed(() => isWideScreen.value && !route.meta.public)
const showTabs = computed(() => !firstPassword.value && !webShell.value && route.meta.tabs !== false)
/** 手机上直接用电脑端页面的几个路由没有手机页头，由这里补（router.ts 的 meta.phoneTitle） */
const phoneTitle = computed(() => String(route.meta.phoneTitle || ''))
const tabs = computed(() => [
  { to: '/', label: '工作台', icon: House },
  { to: '/research', label: '选品', icon: ScanSearch },
  { to: '/create', label: '创作', icon: Clapperboard },
  { to: canOpen('/library') ? '/library' : '/library?tab=models', label: '素材', icon: Boxes },
  { to: '/me', label: '我的', icon: UserRound },
].filter((tab) => canOpen(tab.to)))
const isActive = (to: string) => (to === '/' ? route.path === '/' : route.path.startsWith(to.split('?')[0]!))
</script>

<template>
  <TeamFirstPassword v-if="firstPassword" :account="session.user?.account" @done="passwordDone" @logout="logout" />
  <WebShell v-else-if="webShell">
    <TeamDenied v-if="denied" :denied="denied" />
    <router-view v-else v-slot="{ Component }">
      <component :is="Component" :key="route.path" />
    </router-view>
  </WebShell>
  <template v-else>
    <PhoneBar v-if="phoneTitle" :key="route.path" :title="phoneTitle" />
    <TeamDenied v-if="denied" :denied="denied" />
    <router-view v-else v-slot="{ Component }">
      <component :is="Component" :key="route.path" />
    </router-view>
  </template>
  <nav v-if="showTabs" class="m-tabbar" aria-label="主导航">
    <router-link v-for="tab in tabs" :key="tab.to" :to="tab.to" class="m-tab" :class="{ 'is-active': isActive(tab.to) }" replace>
      <span class="m-tab__icon"><component :is="tab.icon" :size="21" :stroke-width="isActive(tab.to) ? 2.4 : 2" /></span>
      {{ tab.label }}
    </router-link>
  </nav>
  <div v-if="toastMessage" class="m-toast" role="status">{{ toastMessage }}</div>
</template>
