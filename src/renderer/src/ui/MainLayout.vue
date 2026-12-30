<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { RouterView, useRoute, useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import {
  House,
  SearchCheck,
  FolderOpen,
  Send,
  Puzzle,
  Store,
  Images,
  CircleUser,
  Languages,
  Scissors,
  BarChart3,
  Clapperboard,
  Megaphone,
  Users,
  X,
  Package,
  WandSparkles,
  Bot,
} from "lucide-vue-next";
import { storeToRefs } from "pinia";
import TitleBar from "./components/TitleBar.vue";
import UiLocaleSelect from "./components/UiLocaleSelect.vue";
import DsMainLayout from "../design-system/layout/MainLayout.vue";
import ShellFoot from "../design-system/layout/ShellFoot.vue";
import AssetLibraryPickerHost from "./components/AssetLibraryPickerHost.vue";
import AiProducerPanel from "./components/ai/AiProducerPanel.vue";
import AiCommandBar from "./components/ai/AiCommandBar.vue";
import AiNotices from "./components/ai/AiNotices.vue";
import CreatorReplyToast from "./components/CreatorReplyToast.vue";
import { lastSectionTab, sectionActive, sectionForPath, sectionGroup, type SectionGroup } from "./navigation/sectionTabs";
import { useAiProducerStore } from "@/stores/aiProducer";
import { useDesignInspectorStore } from "@/stores/designInspector";
import { useWebSessionStore } from "@/stores/webSession";
import { featureForPath, useCloudAuthStore } from "@/stores/cloudAuth";
import { accessKey, canOpen, isOwner, pageDenied, teamAccess } from "@/lib/teamAccess";
import { roleText } from "@/lib/teamText";
import { CREATOR_HUB_PATH } from "@/lib/inboxWatching";
import TeamDenied from "./components/team/TeamDenied.vue";

const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const APP_SIDEBAR_STORAGE_KEY = "videogenerate:app-sidebar-collapsed:v1";
const appSidebarCollapsed = ref(false);
const designInspector = useDesignInspectorStore();
const webSession = useWebSessionStore();
const aiProducer = useAiProducerStore();
const { enabled: designInspectorEnabled } = storeToRefs(designInspector);
const showDesignInspectorToggle = computed(() => import.meta.env.DEV);
const cloudAuth = useCloudAuthStore();
void cloudAuth.ensureLoaded();
const topUserName = computed(() => cloudAuth.status?.displayName || cloudAuth.status?.account || "KLIPMILL");
const topUserPlan = computed(() => {
  const status = cloudAuth.status;
  if (!status?.loggedIn) return status?.mode === "enforced" ? t("cloud.reason.not_logged_in") : t("shell.localMode");
  if (teamAccess.value) return roleText(teamAccess.value.roleId, teamAccess.value.roleName);
  if (status.unlimited) return t("cloud.membership.unlimited");
  return status.planName || t("cloud.membership.none");
});

/** 成员没权限的页面：不打开，说明要店主开通什么 */
const denied = computed(() => pageDenied(route.fullPath));
/** 成员的权限变了，正开着的页面重新来过；店主一直是空的 */
const pageKey = computed(() => accessKey(teamAccess.value));
const accountTarget = computed(() => (isOwner() ? "/billing" : "/settings?section=me"));
const accountLabel = computed(() => t(isOwner() ? "cloud.membership.title" : "team.me.title"));

const isToolRoute = computed(() =>
  route.path === '/plugins' ||
  route.path === '/live-slicer' ||
  route.path.startsWith('/garment-studio') ||
  // 并进主菜单标签的插件（创意室、上架、达人、库存、GMV MAX……）不算「更多工具」
  (route.path.startsWith('/plugins/') && !sectionForPath(route.path) && !route.path.startsWith('/plugins/product-image-materials')),
)

/** 合并入口：回到上次用的标签；那个标签被后台关了就去第一个能用的 */
function sectionTarget(key: SectionGroup["key"]) {
  const allowed = (to: string) => cloudAuth.hasFeature(featureForPath(to)) && canOpen(to);
  const last = lastSectionTab(key);
  return allowed(last.to) ? last.to : sectionGroup(key).tabs.find((tab) => allowed(tab.to))?.to ?? last.to;
}

const allNavItems = computed(() => [
  {
    to: "/home",
    icon: House,
    label: t("ai.nav.workbench"),
    active: route.path.startsWith("/home"),
  },
  {
    // AI 店长：角标是等你批准的件数
    to: "/ai-manager",
    icon: Bot,
    label: t("aiManager.title"),
    active: route.path.startsWith("/ai-manager"),
    badge: aiManagerPending.value,
  },
]);

/** 侧边栏 AI 店长的角标：打开软件时读一次，店长有变化时再读 */
const aiManagerPending = ref(0);
let stopAiManagerWatch: (() => void) | undefined;
async function refreshAiManagerPending() {
  if (!canOpen("/ai-manager")) return;
  try {
    aiManagerPending.value = await window.api.contentHub.aiManagerPendingCount();
  } catch {
    // 电脑端不在线（网页）或店长还没用过：不显示角标
  }
}

// 侧边栏按用得多不多排：店铺经营（店铺 → 商品 → 数据）→ 选品找款（选品 → 款式）→ 制作视频（素材 → 换景 → 出片 → 混剪 → 发布）。
// 中文名统一四个字。复刻 / tk创意室 / 图生视频合成「智能出片」，模特库并进素材管理、
// 模板库并进批量混剪，在页面上方用标签切换（navigation/sectionTabs.ts，地址都不变）。
const allSections = computed(() => [
  {
    key: "sell",
    title: t("ai.nav.groupSell"),
    items: [
      // 看结果 → 管货 → 找人带货 → 投流；下面的页面用顶栏标签切换（navigation/sectionTabs.ts，地址都不变）
      { to: sectionTarget("insights"), icon: BarChart3, label: t("ai.nav.insights"), active: sectionActive("insights", route.path) },
      { to: sectionTarget("goods"), icon: Package, label: t("ai.nav.launch"), active: sectionActive("goods", route.path) },
      { to: sectionTarget("creators"), icon: Users, label: t("ai.nav.creators"), active: sectionActive("creators", route.path) },
      { to: sectionTarget("ads"), icon: Megaphone, label: t("ai.nav.ads"), active: sectionActive("ads", route.path) },
    ],
  },
  {
    key: "product",
    title: t("ai.nav.groupProduct"),
    items: [
      { to: "/product-research", icon: SearchCheck, label: t("nav.productResearch"), active: route.path.startsWith("/product-research") },
      { to: sectionTarget("products"), icon: FolderOpen, label: t("ai.nav.products"), active: sectionActive("products", route.path) },
    ],
  },
  {
    key: "content",
    title: t("ai.nav.groupContent"),
    items: [
      { to: sectionTarget("library"), icon: Images, label: t("ai.nav.assets"), active: sectionActive("library", route.path) },
      // 拆图换景在主菜单（素材管理下面）；智能修图收进「更多工具」
      { to: "/plugins/product-image-materials", icon: WandSparkles, label: t("ai.nav.frameScene"), active: route.path.startsWith("/plugins/product-image-materials") },
      { to: sectionTarget("aiVideo"), icon: Clapperboard, label: t("ai.nav.aiVideo"), active: sectionActive("aiVideo", route.path) },
      { to: "/production", icon: Scissors, label: t("ai.nav.production"), active: sectionActive("production", route.path) },
      { to: "/publish", icon: Send, label: t("ai.nav.publish"), active: route.path.startsWith("/publish") },
    ],
  },
  {
    // 只有一项，不另起标题（沉到菜单底部）
    key: "",
    title: "",
    items: [
      { to: "/plugins", icon: Store, label: t("ai.tools.title"), active: isToolRoute.value },
    ],
  },
]);

/** 后台关闭的模块、成员没权限的功能不出现在导航里 */
const shown = (to: string) => cloudAuth.hasFeature(featureForPath(to.split("?")[0])) && canOpen(to);
const navItems = computed(() => allNavItems.value.filter((item) => shown(item.to)));
const sidebarSections = computed(() =>
  allSections.value
    .map((section) => ({ ...section, items: section.items.filter((item) => shown(item.to)) }))
    .filter((section) => section.items.length),
);

function onGlobalKeydown(event: KeyboardEvent) {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return
  const key = event.key.toLowerCase()
  if (key === "k") {
    event.preventDefault()
    aiProducer.commandOpen = !aiProducer.commandOpen
  } else if (key === "j" && isOwner()) {
    event.preventDefault()
    if (aiProducer.panelOpen) aiProducer.close()
    else void aiProducer.open()
  }
}

function go(path: string, query?: Record<string, string>) {
  void router.push({ path, query });
}

function toggleAppSidebar() {
  appSidebarCollapsed.value = !appSidebarCollapsed.value;
  localStorage.setItem(
    APP_SIDEBAR_STORAGE_KEY,
    String(appSidebarCollapsed.value),
  );
}

onMounted(() => {
  appSidebarCollapsed.value =
    localStorage.getItem(APP_SIDEBAR_STORAGE_KEY) === "true";
  window.addEventListener("keydown", onGlobalKeydown);
  // AI 制片人只有店主能用
  if (isOwner()) void aiProducer.init();
  void refreshAiManagerPending();
  stopAiManagerWatch = window.api.contentHub?.onChanged?.((event: { kind?: string }) => {
    if (event?.kind === "aiManager") void refreshAiManagerPending();
  });
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onGlobalKeydown);
  stopAiManagerWatch?.();
});
</script>

<template>
  <div class="ui-app app-shell" :class="{ 'is-sidebar-collapsed': appSidebarCollapsed }">
    <AssetLibraryPickerHost />
    <TitleBar />
    <AiProducerPanel v-if="isOwner()" />
    <AiCommandBar />
    <AiNotices />
    <CreatorReplyToast v-if="shown(CREATOR_HUB_PATH)" />
    <div class="app-shell__body">
      <DsMainLayout
        :nav-items="navItems"
        :sections="sidebarSections"
        title=""
        subtitle=""
        :collapsed="appSidebarCollapsed"
        :class="['app-shell__layout', { 'models-route-shell': route.path.includes('/models') }]"
      >
        <template #sidebar-footer>
          <ShellFoot
            :name="topUserName"
            :plan="topUserPlan"
            :collapsed="appSidebarCollapsed"
            :settings-active="route.path.startsWith('/settings')"
            :settings-label="t('nav.settings')"
            :account-label="accountLabel"
            :toggle-label="t(appSidebarCollapsed ? 'appNavigation.expand' : 'appNavigation.collapse')"
            @settings="go('/settings')"
            @toggle="toggleAppSidebar"
          >
            <template #menu="{ close }">
              <button type="button" data-testid="app-account-open" @click="close(); router.push(accountTarget)">
                <CircleUser :size="16" />{{ accountLabel }}
              </button>
              <!-- 整行都是语言下拉框，显示当前语言（各语言的「界面语言」长短差很多，不另写） -->
              <div class="shell-lang">
                <Languages :size="16" />
                <UiLocaleSelect />
              </div>
            </template>
          </ShellFoot>
        </template>

        <div v-if="cloudAuth.status?.updateRequired || cloudAuth.status?.announcement" class="vg-scope app-cloud-banners">
          <div v-if="cloudAuth.status?.updateRequired" class="vg-notice vg-notice--warning" data-testid="app-update-required">
            <span>{{ t("cloud.banner.updateRequired", { version: cloudAuth.status.minVersion }) }}</span>
          </div>
          <div v-if="cloudAuth.status?.announcement" class="vg-notice vg-notice--accent" data-testid="app-announcement">
            <span>{{ cloudAuth.status.announcement }}</span>
          </div>
        </div>
        <!-- 合并入口（AI 出片 / 批量混剪 / 素材库）的页面标签 -->
        <TeamDenied v-if="denied" :denied="denied" />
        <RouterView v-else :key="pageKey" />
      </DsMainLayout>
    </div>

  </div>
</template>

<style scoped>
.app-shell {
  display: flex;
  flex-direction: column;
  width: 100vw;
  height: 100vh;
  overflow: hidden;
  background: var(--theme-shell);
  color: var(--theme-text);
}

.app-shell__body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

.app-shell__layout {
  height: 100%;
}

/* Legacy pages expect a little breathing room around them; vg pages pad themselves. */
.app-shell :deep(.ds-workspace) {
  padding: 10px 14px 12px;
}
.app-shell :deep(.ds-workspace:has(> .garment)),
.app-shell :deep(.ds-workspace:has(> .vg-page)) {
  padding: 0;
}

/* 头像小菜单里的语言一行：下拉框铺满整行 */
.shell-lang { position: relative; display: flex; align-items: center; gap: 8px; height: var(--km-control-md); padding: 0 10px; border-radius: var(--km-radius-sm); color: var(--km-text); font-size: 13px; white-space: nowrap; }
.shell-lang:hover { background: var(--km-hover); }
.shell-lang :deep(.locale-select) { position: absolute; inset: 0; }
.shell-lang :deep(.locale-select__icon) { display: none; }
.shell-lang :deep(.locale-select__control) { height: 100%; padding-left: 34px; border-color: transparent; background-color: transparent; box-shadow: none; color: var(--km-text); font-size: 13px; font-weight: 400; cursor: pointer; }

/* ===== Clone workflow topbar (kept until the clone workspace is migrated) ===== */
.app-shell :deep(.ds-topbar) {
  min-height: 0 !important;
  height: auto !important;
  padding: 0 !important;
  border-bottom: 0 !important;
  background: transparent !important;
}

.app-shell :deep(.ds-topbar__spacer) {
  flex: 1 1 auto;
}

.app-cloud-banners { display: flex; flex-direction: column; gap: 8px; padding: 12px 20px 0; }
</style>
