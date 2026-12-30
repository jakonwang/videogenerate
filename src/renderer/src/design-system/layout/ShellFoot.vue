<script setup lang="ts">
import { onBeforeUnmount, ref, useSlots, watch } from 'vue'
import { PanelLeftClose, PanelLeftOpen, Settings } from 'lucide-vue-next'
import { vFloatMenu } from '../../lib/floatMenu'

/**
 * 侧边栏底部一行：头像 + 设置 + 收起菜单（电脑端和网页共用）。
 * 给了 #menu 插槽，点头像弹出小菜单（语言、账号与会员）；没给就直接去账号页。
 */
defineProps<{
  name: string
  plan: string
  collapsed?: boolean
  settingsActive?: boolean
  settingsLabel: string
  accountLabel: string
  toggleLabel: string
}>()
const emit = defineEmits<{ account: []; settings: []; toggle: [] }>()
const slots = useSlots()

const open = ref(false)
const root = ref<HTMLElement | null>(null)
const outside = (event: Event) => { if (!root.value?.contains(event.target as Node)) open.value = false }
const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); open.value = false } }
const off = () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', onKey, true) }
watch(open, (on) => {
  off()
  if (on) { document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', onKey, true) }
})
onBeforeUnmount(off)

function onUser() {
  if (slots.menu) open.value = !open.value
  else emit('account')
}
</script>

<template>
  <div class="shell-foot" :class="{ 'is-collapsed': collapsed }">
    <div ref="root" class="shell-foot__account">
      <button
        type="button"
        class="shell-foot__user"
        data-testid="app-account-entry"
        :title="`${name} · ${plan}`"
        :aria-label="accountLabel"
        :aria-haspopup="slots.menu ? 'menu' : undefined"
        :aria-expanded="slots.menu ? open : undefined"
        @click="onUser"
      >
        <span class="vg-avatar shell-foot__avatar">{{ name.slice(0, 1).toUpperCase() }}</span>
        <span class="shell-foot__user-copy">
          <strong>{{ name }}</strong>
          <small>{{ plan }}</small>
        </span>
      </button>
      <div v-if="open" v-float-menu class="vg-menu vg-menu--up vg-menu--left shell-foot__menu" data-testid="app-account-menu">
        <slot name="menu" :close="() => { open = false }" />
      </div>
    </div>
    <button type="button" class="shell-foot__icon-btn" data-testid="app-settings-button" :class="{ 'is-active': settingsActive }" :title="settingsLabel" :aria-label="settingsLabel" @click="emit('settings')">
      <Settings />
    </button>
    <button type="button" class="shell-foot__icon-btn" data-testid="app-sidebar-toggle" :title="toggleLabel" :aria-label="toggleLabel" :aria-expanded="!collapsed" @click="emit('toggle')">
      <component :is="collapsed ? PanelLeftOpen : PanelLeftClose" />
    </button>
  </div>
</template>

<style scoped>
.shell-foot { display: flex; align-items: center; gap: 2px; min-width: 0; }
.shell-foot__account { flex: 1; min-width: 0; }
.shell-foot__user { display: flex; align-items: center; gap: 8px; width: 100%; height: 40px; padding: 0 4px 0 6px; border: 0; border-radius: var(--km-radius-md); background: transparent; color: var(--km-text); text-align: left; cursor: pointer; transition: background var(--km-fast) var(--km-ease); }
.shell-foot__user:hover, .shell-foot__user[aria-expanded='true'] { background: var(--km-hover); }
.shell-foot__avatar { width: 26px; height: 26px; flex-shrink: 0; border-radius: var(--km-radius-md); background: var(--km-brand); color: var(--km-ink); font-size: 12px; font-weight: 700; }
.shell-foot__user-copy { display: flex; flex-direction: column; flex: 1; min-width: 0; line-height: 1.3; }
.shell-foot__user-copy strong { font-size: 13px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.shell-foot__user-copy small { color: var(--km-muted); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.shell-foot__icon-btn { display: grid; place-items: center; width: 28px; height: 32px; flex-shrink: 0; padding: 0; border: 0; border-radius: var(--km-radius-md); background: transparent; color: var(--km-muted); cursor: pointer; transition: background var(--km-fast) var(--km-ease), color var(--km-fast) var(--km-ease); }
.shell-foot__icon-btn svg { width: 16px; height: 16px; stroke-width: 1.8; }
.shell-foot__icon-btn:hover { background: var(--km-hover); color: var(--km-text); }
.shell-foot__icon-btn.is-active { background: var(--km-selected); color: var(--km-brand-text); }
.shell-foot__user:focus-visible, .shell-foot__icon-btn:focus-visible { outline: 2px solid var(--km-focus); outline-offset: -2px; }
.shell-foot__menu { width: 220px; }
.shell-foot__menu :slotted(button) { width: 100%; }

/* 只剩图标的窄菜单：竖着排 */
.shell-foot.is-collapsed { flex-direction: column; }
.shell-foot.is-collapsed .shell-foot__account { flex: none; width: 100%; }
.shell-foot.is-collapsed .shell-foot__user { justify-content: center; padding: 0; }
.shell-foot.is-collapsed .shell-foot__user-copy { display: none; }
.shell-foot.is-collapsed .shell-foot__icon-btn { width: 100%; }
@media (max-width: 1180px) {
  .shell-foot { flex-direction: column; }
  .shell-foot__account { flex: none; width: 100%; }
  .shell-foot__user { justify-content: center; padding: 0; }
  .shell-foot__user-copy { display: none; }
  .shell-foot__icon-btn { width: 100%; }
}
</style>
