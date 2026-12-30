<script setup lang="ts">
/**
 * Desktop-style shell for the web version: the desktop app's own sidebar layout (design-system
 * MainLayout + Sidebar) under a matching title bar. Pages render inside its scrolling workspace.
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { BarChart3, Clapperboard, FolderOpen, House, Megaphone, Package, Scissors, Users, WandSparkles, Wrench } from 'lucide-vue-next'
import type { Component } from 'vue'
import { lastSectionTab, sectionActive } from '@desktop-src/ui/navigation/sectionTabs'
import DsMainLayout from '@design/layout/MainLayout.vue'
import ShellFoot from '@design/layout/ShellFoot.vue'
import WebTitleBar from './WebTitleBar.vue'
import { MODULES, type MobileModule } from '@/lib/modules'
import { provideWebShell } from '@/lib/layout'
import { session } from '@/lib/session'
import { isWeb } from '@/lib/platform'
import { canOpen, isOwner, teamAccess } from '@desktop-src/lib/teamAccess'

const route = useRoute()
const router = useRouter()
provideWebShell(ref(true))

const COLLAPSE_KEY = 'tiktokcut:web-sidebar-collapsed'
const collapsed = ref(false)
try {
  collapsed.value = localStorage.getItem(COLLAPSE_KEY) === '1'
} catch {
  // storage unavailable (private mode): start expanded
}
function toggleCollapsed() {
  collapsed.value = !collapsed.value
  try {
    localStorage.setItem(COLLAPSE_KEY, collapsed.value ? '1' : '0')
  } catch {
    // ignore
  }
}


function isActive(to: string) {
  const [path, query] = to.split('?')
  if (path === '/') return route.path === '/'
  if (route.path !== path && !route.path.startsWith(`${path}/`)) return false
  if (!query) return !(path === '/business' && route.query.tab)
  const [key, value] = query.split('=')
  return String(route.query[key] || '') === value
}

// Same structure as the desktop sidebar (src/renderer/src/ui/MainLayout.vue): 创作 / 资产 / 工具箱.
const navItems = computed(() => [
  { to: '/', label: '工作总览', icon: House, active: isActive('/') },
])

// Same structure as the desktop sidebar, in business order: 店铺经营 / 选品找款 / 制作视频, every label four characters.
// 复刻 / tk创意室 / 图生视频 are one entry (智能出片), 模特库 sits under 素材管理 and 模板库 under 批量混剪 —
// the pages switch with tabs on top (SectionTabs).
const SECTIONS: Array<{ key: string; title: string; keys: string[] }> = [
  { key: 'sell', title: '店铺经营', keys: ['insights-section', 'launch', 'creators-section', 'ads-section'] },
  { key: 'product', title: '选品找款', keys: ['research', 'products-section'] },
  { key: 'content', title: '制作视频', keys: ['assets', 'frame-scene', 'ai-video', 'production', 'works', 'publish'] },
]
/** Sidebar-only labels (the phone grid keeps the module names in lib/modules.ts). */
const NAV_LABELS: Record<string, string> = {
  research: '数据选品',
  products: '我的款式',
  works: '作品管理',
}
/** 合并入口：侧边栏一项，进入后在页面上方切换 */
const MERGED: Record<string, { name: string; icon: Component; group: 'aiVideo' | 'library' | 'production' | 'products' | 'insights' | 'goods' | 'creators' | 'ads' }> = {
  // 店铺、直播、店铺账号 → 经营数据；库存补货 → 商品管理（顶栏标签切换，和电脑端一样）
  'products-section': { name: '我的款式', icon: FolderOpen, group: 'products' },
  launch: { name: '商品管理', icon: Package, group: 'goods' },
  'creators-section': { name: '达人管理', icon: Users, group: 'creators' },
  'ads-section': { name: '广告投放', icon: Megaphone, group: 'ads' },
  'insights-section': { name: '经营数据', icon: BarChart3, group: 'insights' },
  'ai-video': { name: '智能出片', icon: Clapperboard, group: 'aiVideo' },
  assets: { name: '素材管理', icon: FolderOpen, group: 'library' },
  production: { name: '批量混剪', icon: Scissors, group: 'production' },
}
/** 拆图换景：网页宽屏就是电脑端同一个页面（/product-images）；智能修图收进「更多工具」 */
const FRAME_SCENE_MODULE = { key: 'frame-scene', name: '拆图换景', icon: WandSparkles, route: '/product-images', group: 'create', phase: 2, description: '' } as MobileModule
const TOOL_ROUTES = ['/toolbox', '/tools/', '/garment-studio', '/scene-swap', '/product-replace', '/product-watermark']
const byKey = new Map(MODULES.map((item) => [item.key, item]))
const sections = computed(() =>
  SECTIONS.map((section) => ({
    key: section.key,
    title: section.title,
    items: section.keys
      .map((key) => {
        if (key === 'launch' && !isWeb) return undefined
        if (key === 'frame-scene') return isWeb ? FRAME_SCENE_MODULE : byKey.get(key)
        const merged = MERGED[key]
        if (!merged) return byKey.get(key)
        // Route of the tab used last (desktop paths redirect to the web pages).
        const target = merged.group === 'production' ? '/production' : lastSectionTab(merged.group).to
        return { key, name: merged.name, icon: merged.icon, route: target, group: 'create', phase: 1, description: '' } as MobileModule
      })
      .filter((item): item is MobileModule & { route: string } => Boolean(item?.route))
      .map((item) => {
        const merged = MERGED[item.key]
        if (merged) return { to: item.route, label: item.name, icon: item.icon, active: sectionActive(merged.group, route.path) }
        // Web 选品 = the desktop's 选品方案 (schemes + SOP); the phone capture page stays in the App.
        const to = isWeb && item.key === 'research' ? '/product-research' : item.route
        return { to, label: NAV_LABELS[item.key] || item.name, icon: item.icon, active: isActive(to) }
      })
      .filter((item) => canOpen(item.to)),
  }))
    .filter((section) => section.items.length)
    .concat(!canOpen('/toolbox') ? [] : [{ key: '', title: '', items: [{ to: '/toolbox', label: '更多工具', icon: Wrench, active: TOOL_ROUTES.some((to) => (to.includes('?') ? isActive(to) : route.path.startsWith(to))) }] }]),
)

const accountTarget = computed(() => (isOwner() ? '/membership' : '/me?section=account'))
const userName = computed(() => session.user?.displayName || session.user?.account || '我的账号')
const planText = computed(() => {
  if (teamAccess.value) return teamAccess.value.roleName
  const e = session.entitlement
  if (!e?.active) return '未开通会员'
  if (e.unlimited) return '不受限账号'
  const name = e.planName || '会员'
  if (!e.expiresAt) return name
  const days = Math.max(0, Math.ceil((e.expiresAt - Date.now()) / 86_400_000))
  return days > 3650 ? `${name} · 永久` : `${name} · 剩 ${days} 天`
})

// The workspace (not the window) scrolls inside the shell.
onMounted(() => document.body.classList.add('is-web-shell'))
onBeforeUnmount(() => document.body.classList.remove('is-web-shell'))
</script>

<template>
  <div class="web-shell" data-testid="web-shell">
    <WebTitleBar />
    <div class="web-shell__body">
      <DsMainLayout :nav-items="navItems" :sections="sections" :collapsed="collapsed">
        <template #sidebar-footer>
          <ShellFoot
            :name="userName"
            :plan="planText"
            :collapsed="collapsed"
            :settings-active="route.path === '/me' || route.path === '/password'"
            settings-label="设置"
            :account-label="isOwner() ? '账号与会员' : '我的账号'"
            :toggle-label="collapsed ? '展开侧栏' : '收起侧栏'"
            @account="router.push(accountTarget)"
            @settings="router.push('/me')"
            @toggle="toggleCollapsed"
          />
        </template>
        <div class="vg-scope web-workspace">
          <slot />
        </div>
      </DsMainLayout>
    </div>
  </div>
</template>

<style scoped>
.web-shell { display: flex; flex-direction: column; height: 100vh; background: var(--theme-shell); }
.web-shell__body { flex: 1; min-height: 0; }
.web-workspace { min-height: 100%; }
/* 带底部操作条的页面：内容少时也撑满，操作条贴着窗口底边 */
.web-workspace:has(.km-actionbar) { display: flex; flex-direction: column; }
.web-workspace:has(.km-actionbar) > :deep(*) { flex: 1 0 auto; }
/* AI 修图自己分栏滚动，占满工作区 */
.web-workspace:has(> .garment) { height: 100%; padding: 0; }
</style>
