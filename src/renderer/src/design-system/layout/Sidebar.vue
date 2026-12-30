<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { ChevronDown } from 'lucide-vue-next'

type NavItem = { to: string; label: string; active?: boolean; icon?: any; badge?: number }

defineProps<{
  items: NavItem[]
  /** 有 key 和标题的分组，点标题可以收起 */
  sections?: Array<{ key?: string; title: string; items: NavItem[] }>
  collapsed?: boolean
}>()

const router = useRouter()

/** 收起了哪些分组：按 key 记在本机，换语言也认得 */
const FOLD_KEY = 'vg-nav-folded'
const folded = ref<string[]>(readFolded())
function readFolded(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(FOLD_KEY) || '[]')
    return Array.isArray(saved) ? saved.filter((key) => typeof key === 'string') : []
  } catch {
    return []
  }
}
const isFolded = (key?: string) => Boolean(key && folded.value.includes(key))
function toggleFold(key: string) {
  folded.value = isFolded(key) ? folded.value.filter((item) => item !== key) : [...folded.value, key]
  try {
    localStorage.setItem(FOLD_KEY, JSON.stringify(folded.value))
  } catch {
    // 存不了就只在这次有效
  }
}
/** 收起的分组里还有几件待处理，标题旁边照样看得到 */
const badgeSum = (items: NavItem[]) => items.reduce((sum, item) => sum + (item.badge || 0), 0)

function navigate(to: string) {
  void router.push(to)
}
</script>

<template>
  <aside class="vg-scope vg-nav" data-testid="app-sidebar" :class="{ 'is-collapsed': collapsed }">
    <nav class="vg-nav__list" aria-label="main">
      <button
        v-for="item in items"
        :key="item.to"
        type="button"
        class="vg-nav__item"
        :class="{ 'is-active': item.active }"
        :title="item.label"
        :aria-current="item.active ? 'page' : undefined"
        @click="navigate(item.to)"
      >
        <span v-if="item.icon" class="vg-nav__tile">
          <component :is="item.icon" class="vg-nav__icon" />
        </span>
        <span class="vg-nav__label">{{ item.label }}</span><span v-if="item.badge" class="vg-nav__badge">{{ item.badge > 99 ? '99+' : item.badge }}</span>
      </button>

      <div v-for="(section, index) in sections || []" :key="section.title || index" class="vg-nav__section" :class="{ 'is-untitled': !section.title, 'is-folded': isFolded(section.key) }">
        <!-- 没有标题的分组（更多工具）沉到菜单底部 -->
        <button
          v-if="section.title && section.key"
          type="button"
          class="vg-nav__section-title is-toggle"
          :class="{ 'is-current': isFolded(section.key) && section.items.some((item) => item.active) }"
          :data-testid="`nav-group-${section.key}`"
          :aria-expanded="!isFolded(section.key)"
          @click="toggleFold(section.key)"
        >
          <span class="vg-nav__section-name">{{ section.title }}</span>
          <span v-if="isFolded(section.key) && badgeSum(section.items)" class="vg-nav__badge">{{ badgeSum(section.items) > 99 ? '99+' : badgeSum(section.items) }}</span>
          <ChevronDown class="vg-nav__chevron" />
        </button>
        <div v-else-if="section.title" class="vg-nav__section-title"><span class="vg-nav__section-name">{{ section.title }}</span></div>
        <button
          v-for="item in section.items"
          :key="item.to"
          type="button"
          class="vg-nav__item"
          :class="{ 'is-active': item.active }"
          :title="item.label"
          :aria-current="item.active ? 'page' : undefined"
          @click="navigate(item.to)"
        >
          <span v-if="item.icon" class="vg-nav__tile">
            <component :is="item.icon" class="vg-nav__icon" />
          </span>
          <span class="vg-nav__label">{{ item.label }}</span><span v-if="item.badge" class="vg-nav__badge">{{ item.badge > 99 ? '99+' : item.badge }}</span>
        </button>
      </div>
    </nav>
    <div class="vg-nav__footer">
      <slot name="footer" />
    </div>
  </aside>
</template>

<style scoped>
/* KLIPMILL 规范 05：行高 42、图标 20、未选中无图标底框；当前项深绿底 + 加粗字；分组字 12、组前 20 */
/* 行高跟窗口高度走：大屏 42，1080p 缩放 125% 时 36，再矮收到 30，菜单一屏放下不出滚动条 */
.vg-nav { --nav-row: clamp(30px, 4.4vh, 42px); --nav-gap: clamp(6px, 1.9vh, 20px); position: relative; display: flex; flex-direction: column; min-height: 0; height: 100%; padding: clamp(6px, 1vh, 10px) 10px; overflow: hidden; border-right: 1px solid var(--km-line); background: var(--km-nav); }
.vg-nav__list { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; gap: 2px; overflow-y: auto; scrollbar-width: none; }
.vg-nav__list::-webkit-scrollbar { display: none; }
.vg-nav__item { position: relative; display: flex; align-items: center; gap: 10px; width: 100%; height: var(--nav-row); flex-shrink: 0; padding: 0 10px; border: 0; border-radius: var(--km-radius-md); background: transparent; color: var(--km-body); font-size: 14px; font-weight: 400; text-align: left; cursor: pointer; transition: background var(--km-fast) var(--km-ease), color var(--km-fast) var(--km-ease); -webkit-app-region: no-drag; }
.vg-nav__item:hover { background: var(--km-hover); color: var(--km-text); }
.vg-nav__item:focus-visible { outline: 2px solid var(--km-focus); outline-offset: -2px; }
.vg-nav__tile { display: grid; place-items: center; width: 20px; height: 20px; flex-shrink: 0; color: var(--km-muted); }
.vg-nav__icon { width: 20px; height: 20px; stroke-width: 1.7; }
.vg-nav__item:hover .vg-nav__tile { color: var(--km-text); }
.vg-nav__item.is-active { background: var(--km-selected); color: var(--km-text); font-weight: 600; }
.vg-nav__item.is-active .vg-nav__tile { color: var(--km-brand-text); }
.vg-nav__label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* 计数：待批准类用琥珀色（规范 02：左侧和页内的待审批数字一致） */
.vg-nav__badge { margin-left: auto; min-width: 20px; height: 20px; padding: 0 6px; flex-shrink: 0; border-radius: var(--km-radius-pill); background: var(--km-warning-bg); color: var(--km-warning); font-size: 12px; font-weight: 600; line-height: 20px; text-align: center; font-variant-numeric: tabular-nums; }
.vg-nav__section { display: flex; flex-direction: column; gap: 2px; margin-top: var(--nav-gap); }
.vg-nav__section-title { display: flex; align-items: center; gap: 8px; width: 100%; height: 22px; flex-shrink: 0; padding: 0 10px; border: 0; background: transparent; color: var(--km-muted); font-size: 12px; font-weight: 400; line-height: 18px; text-align: left; white-space: nowrap; }
.vg-nav__section-title.is-toggle { border-radius: var(--km-radius-sm); cursor: pointer; transition: color var(--km-fast) var(--km-ease); }
.vg-nav__section-title.is-toggle:hover { color: var(--km-text); }
.vg-nav__section-title.is-toggle:focus-visible { outline: 2px solid var(--km-focus); outline-offset: -2px; }
/* 正在用的页面在收起的分组里：标题亮起来 */
.vg-nav__section-title.is-current { color: var(--km-brand-text); font-weight: 600; }
.vg-nav__section-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.vg-nav__chevron { width: 14px; height: 14px; flex-shrink: 0; margin-left: auto; transition: transform var(--km-fast) var(--km-ease); }
.vg-nav__badge + .vg-nav__chevron { margin-left: 0; }
.is-folded .vg-nav__chevron { transform: rotate(-90deg); }
/* 只有图标的窄菜单没有标题可点，所以一直全部显示 */
@media (min-width: 1181px) { .vg-nav:not(.is-collapsed) .is-folded .vg-nav__item { display: none; } }
.vg-nav__section.is-untitled { margin-top: auto; padding-top: var(--nav-gap); }
.vg-nav__footer { display: flex; flex-direction: column; gap: 2px; margin-top: 6px; padding-top: 6px; border-top: 1px solid var(--km-line); }
/* Collapsed: icon rail */
.vg-nav.is-collapsed { padding-inline: 8px; }
.vg-nav.is-collapsed .vg-nav__item { justify-content: center; padding: 0; }
.vg-nav.is-collapsed .vg-nav__label, .vg-nav.is-collapsed .vg-nav__section-title { display: none; }
.vg-nav.is-collapsed .vg-nav__badge { position: absolute; top: 2px; right: 2px; min-width: 16px; height: 16px; padding: 0 4px; font-size: 12px; line-height: 16px; }
.vg-nav.is-collapsed .vg-nav__section, .vg-nav.is-collapsed .vg-nav__section.is-untitled { margin-top: 9px; padding-top: 9px; border-top: 1px solid var(--theme-divider); }
/* Narrow windows always use the icon rail. */
@media (max-width: 1180px) {
  .vg-nav { padding-inline: 8px; }
  .vg-nav__item { justify-content: center; padding: 0; }
  .vg-nav__label, .vg-nav__section-title { display: none; }
  /* 带数字的那项（如 AI 店长）：数字挂在图标右上角，不然会把图标挤歪、数字被裁掉 */
  .vg-nav__badge { position: absolute; top: 2px; right: 2px; min-width: 16px; height: 16px; padding: 0 4px; font-size: 12px; line-height: 16px; }
  .vg-nav__section, .vg-nav__section.is-untitled { margin-top: 9px; padding-top: 9px; border-top: 1px solid var(--theme-divider); }
}
</style>
