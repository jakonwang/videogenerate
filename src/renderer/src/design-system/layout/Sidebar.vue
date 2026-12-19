<script setup lang="ts">
import { useRouter } from 'vue-router'

type NavItem = { to: string; label: string; active?: boolean; icon?: any; badge?: number }

defineProps<{
  items: NavItem[]
  sections?: Array<{ title: string; items: NavItem[] }>
  collapsed?: boolean
}>()

const router = useRouter()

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

      <div v-for="(section, index) in sections || []" :key="section.title || index" class="vg-nav__section" :class="{ 'is-untitled': !section.title }">
        <!-- 没有标题的分组（如工具箱）只留一条分隔线 -->
        <div v-if="section.title" class="vg-nav__section-title"><span>{{ section.title }}</span></div>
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
/* 行高跟窗口高度走：大屏 42，矮窗口（或系统缩放 125%）自动收到 30，菜单一屏放下不出滚动条 */
.vg-nav { --nav-row: clamp(30px, 4.2vh, 42px); --nav-gap: clamp(6px, 1.4vh, 20px); position: relative; display: flex; flex-direction: column; min-height: 0; height: 100%; padding: clamp(6px, 1vh, 10px) 10px; overflow: hidden; border-right: 1px solid var(--km-line); background: var(--km-nav); }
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
.vg-nav__section-title { display: flex; align-items: center; gap: 8px; padding: 0 0 2px 10px; color: var(--km-muted); font-size: 12px; line-height: 18px; white-space: nowrap; }
.vg-nav__section.is-untitled { margin-top: calc(var(--nav-gap) * .6); padding-top: calc(var(--nav-gap) * .6); border-top: 1px solid var(--km-line); }
.vg-nav__footer { display: flex; flex-direction: column; gap: 2px; margin-top: 6px; padding-top: 6px; border-top: 1px solid var(--km-line); }
/* Collapsed: icon rail */
.vg-nav.is-collapsed { padding-inline: 8px; }
.vg-nav.is-collapsed .vg-nav__item { justify-content: center; padding: 0; }
.vg-nav.is-collapsed .vg-nav__label, .vg-nav.is-collapsed .vg-nav__section-title { display: none; }
.vg-nav.is-collapsed .vg-nav__badge { position: absolute; top: 2px; right: 2px; min-width: 16px; height: 16px; padding: 0 4px; font-size: 12px; line-height: 16px; }
.vg-nav.is-collapsed .vg-nav__section { margin-top: 9px; padding-top: 9px; border-top: 1px solid var(--theme-divider); }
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
