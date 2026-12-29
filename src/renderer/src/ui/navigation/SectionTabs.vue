<script setup lang="ts">
/**
 * 合并入口的切换（AI 出片 / 批量混剪 / 素材库）：放在顶栏里，不占页面高度；当前标签用下划线标出。
 * 当前地址不属于任何合并入口时不显示。电脑端和网页共用（网页外壳没有电脑端文案包，不传 translate，用中文）。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { rememberSectionTab, sectionForPath } from './sectionTabs'
import { canOpen } from '@/lib/teamAccess'

const props = defineProps<{ translate?: (key: string, fallback: string) => string; allow?: (path: string) => boolean }>()
const route = useRoute()
const current = computed(() => sectionForPath(route.path, route.query))
const label = (key: string, zh: string) => props.translate?.(key, zh) ?? zh

const tabs = computed(() => current.value?.group.tabs.filter((tab) => (!tab.desktopOnly || props.translate) && (tab.show?.() ?? true) && (tab.key === current.value?.tab.key || ((!props.allow || props.allow(tab.to)) && canOpen(tab.to)))) ?? [])

// 这些页面共用一套边距（见下方全局样式），用根节点标记
watch(
  () => current.value?.group.key,
  (key) => {
    if (key) document.documentElement.dataset.section = key
    else delete document.documentElement.dataset.section
  },
  { immediate: true },
)
// 外文标签比中文长很多：右侧按钮早一点收起文字
watch(
  () => tabs.value.length > 1 && tabs.value.some((tab) => label(tab.labelKey, tab.zh) !== tab.zh),
  (long) => {
    if (long) document.documentElement.dataset.sectionLong = ''
    else delete document.documentElement.dataset.sectionLong
  },
  { immediate: true },
)
onBeforeUnmount(() => {
  delete document.documentElement.dataset.section
  delete document.documentElement.dataset.sectionLong
})
watch(() => route.fullPath, () => rememberSectionTab(route.path, route.query), { immediate: true })

// 标签放不下时，当前这个要滚到看得见的地方
const nav = ref<HTMLElement | null>(null)
const showActive = () => void nextTick(() => nav.value?.querySelector('.is-active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
onMounted(showActive)
watch(() => [current.value?.tab.key, tabs.value.length], showActive)
</script>

<template>
  <!-- 只有一个标签（如商品管理）就不显示标签条 -->
  <nav v-if="current && tabs.length > 1" ref="nav" class="section-tabs" data-testid="section-tabs" :aria-label="label(current.group.labelKey, current.group.zh)">
    <RouterLink
      v-for="tab in tabs"
      :key="tab.key"
      :to="tab.to"
      class="section-tabs__item"
      :class="{ 'is-active': tab.key === current.tab.key }"
      :aria-current="tab.key === current.tab.key ? 'page' : undefined"
      :data-testid="tab.testid || `section-tab-${tab.key}`"
    >{{ label(tab.labelKey, tab.zh) }}<span v-if="tab.count?.()" class="section-tabs__count">{{ tab.count() }}</span></RouterLink>
  </nav>
</template>

<style scoped>
/* 放不下时标签自己横向滚动，不压到旁边的按钮 */
.section-tabs { display: flex; gap: 24px; align-self: stretch; flex-shrink: 1; min-width: 0; overflow: auto hidden; scrollbar-width: none; -webkit-app-region: no-drag; }
.section-tabs__item {
  position: relative;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  color: var(--theme-text-muted);
  font-size: 13px;
  font-weight: 500;
  text-decoration: none;
  white-space: nowrap;
  transition: color .15s;
}
.section-tabs__count { margin-left: 6px; color: var(--km-muted); font-size: 12px; font-weight: 500; font-variant-numeric: tabular-nums; }
.section-tabs__item:hover { color: var(--theme-text); }
.section-tabs__item.is-active { color: var(--theme-text); font-weight: 600; }
.section-tabs__item.is-active::after { content: ''; position: absolute; inset: auto 0 0; height: 2px; border-radius: 2px; background: var(--theme-accent); box-shadow: none; }
.section-tabs__item:focus-visible { outline: 2px solid var(--vg-accent-line); outline-offset: -4px; border-radius: 4px; }
@media (max-width: 1400px) { .section-tabs { gap: 18px; } }
@media (max-width: 1180px) { .section-tabs { gap: 14px; } }
</style>

<style>
/*
 * Pages of a merged entry share one frame: the workspace adds no padding of its own and full-height pages fill it.
 * Doubled classes outrank the shared plugin-workspace rules in styles.css.
 */
html[data-app-theme][data-section] body #app :is(.app-shell, .web-shell) :is(.ds-workspace.ds-workspace:not(:has(> .web-workspace)), .web-workspace.web-workspace) {
  display: flex !important;
  flex-direction: column !important;
  padding: 0 !important;
}
html[data-app-theme][data-section] body #app :is(.app-shell, .web-shell) :is(.ds-workspace, .web-workspace) > :is(.plugin-workspace-standard, .live-photo-page, .asset-page) {
  flex: 1 1 0 !important;
  height: auto !important;
  min-height: 0 !important;
}
/* Other pages keep their natural height so the workspace scrolls (a flex column would squeeze them to the window). */
html[data-app-theme][data-section] body #app :is(.app-shell, .web-shell) :is(.ds-workspace, .web-workspace) > :not(.plugin-workspace-standard, .live-photo-page, .asset-page) {
  flex-shrink: 0;
}
/* Brand column = sidebar width, so the tabs start where the page content starts. */
@media (min-width: 1181px) { html[data-section] .vg-titlebar > .vg-titlebar__brand { min-width: calc(200px + var(--km-gutter) - 16px); } }
@media (max-width: 1180px) { html[data-section] .vg-titlebar > .vg-titlebar__brand { flex-shrink: 0; margin-right: 20px; } }
/* 有标签的页面：窗口不够宽时右侧按钮先收起文字，再收起品牌字，把位置让给标签 */
@media (max-width: 1400px) { html[data-section] .vg-titlebar :is(.ai-tb__btn > span:not(.ai-tb__badge), .ai-tb__search > span) { display: none; } html[data-section] .vg-titlebar .ai-tb__search { flex: 0 0 auto; min-width: 0; } }
@media (max-width: 1640px) { html[data-section-long] .vg-titlebar :is(.ai-tb__btn > span:not(.ai-tb__badge), .ai-tb__search > span) { display: none; } html[data-section-long] .vg-titlebar .ai-tb__search { flex: 0 0 auto; min-width: 0; } }
@media (max-width: 1400px) { html[data-section-long] .vg-titlebar .ai-tb__ai > span { display: none; } }
@media (max-width: 1100px) { html[data-section-long] .vg-titlebar .ai-tb__search > kbd, html[data-section] .vg-titlebar .vg-titlebar__name, html[data-section] .vg-titlebar .ai-tb__ai > span { display: none; } }
html[data-section] .vg-titlebar > .vg-titlebar__brand :is(.vg-titlebar__divider, .vg-titlebar__subtitle) { display: none; }
</style>
