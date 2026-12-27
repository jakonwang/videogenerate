<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import {
  ArrowRight,
  Captions,
  Download,
  FolderInput,
  History,
  Image,
  Film,
  Scissors,
  Search,
  Shirt,
  Stamp,
  Tag,
  Wrench,
} from 'lucide-vue-next'
import { featureForPath, useCloudAuthStore } from '@/stores/cloudAuth'
import KmPageHead from '../components/km/KmPageHead.vue'
import { canOpen } from '@/lib/teamAccess'

type Tool = { id: string; route: string; icon: any; group: 'source' | 'image' | 'video' }

const RECENT_KEY = 'videogenerate:toolbox-recent:v1'
const { t } = useI18n()
const router = useRouter()
const cloudAuth = useCloudAuthStore()
const keyword = ref('')
const recentIds = ref<string[]>([])

const TOOLS: Tool[] = [
  { id: 'video-parser-download', route: '/plugins/video-parser-download', icon: Download, group: 'source' },
  { id: 'live-slicer', route: '/live-slicer', icon: Scissors, group: 'source' },
  { id: 'garment-studio', route: '/garment-studio', icon: Shirt, group: 'image' },
  { id: 'product-watermark', route: '/plugins/product-watermark', icon: Tag, group: 'image' },
  { id: 'video-batch-subtitle', route: '/plugins/video-batch-subtitle', icon: Captions, group: 'video' },
  { id: 'video-batch-watermark', route: '/plugins/video-batch-watermark', icon: Stamp, group: 'video' },
  // 上架 → 商品管理、达人 / 销售与库存 → 店铺管理、GMV MAX → 经营数据（顶栏标签）；
  // 商品替换并进智能修图「换商品」；店小秘不再用。这里只放偶尔用的小工具（地址都还在）
]

const GROUPS = [
  { id: 'source', icon: FolderInput },
  { id: 'image', icon: Image },
  { id: 'video', icon: Film },
] as const

const available = computed(() => TOOLS.filter((tool) => cloudAuth.hasFeature(featureForPath(tool.route)) && canOpen(tool.route)))
const filtered = computed(() => {
  const needle = keyword.value.trim().toLowerCase()
  if (!needle) return available.value
  return available.value.filter((tool) => `${name(tool)} ${desc(tool)}`.toLowerCase().includes(needle))
})
const recent = computed(() => recentIds.value.map((id) => available.value.find((tool) => tool.id === id)).filter((tool): tool is Tool => Boolean(tool)).slice(0, 4))
const panels = computed(() => GROUPS
  .map((group) => ({ ...group, tools: filtered.value.filter((tool) => tool.group === group.id) }))
  .filter((group) => group.tools.length))

function name(tool: Tool) {
  return t(`ai.tools.items.${tool.id}.name`)
}

function desc(tool: Tool) {
  return t(`ai.tools.items.${tool.id}.desc`)
}

function open(tool: Tool) {
  recentIds.value = [tool.id, ...recentIds.value.filter((id) => id !== tool.id)].slice(0, 8)
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(recentIds.value))
  } catch {
    // Recent list is a convenience only.
  }
  void router.push(tool.route)
}

onMounted(() => {
  void cloudAuth.ensureLoaded()
  try {
    const stored = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]')
    recentIds.value = Array.isArray(stored) ? stored.map(String) : []
  } catch {
    recentIds.value = []
  }
})
</script>

<template>
  <main class="vg-scope vg-page toolbox" data-testid="toolbox">
    <KmPageHead :icon="Wrench" :title="t('ai.tools.title')" :desc="t('ai.tools.desc')">
      <label class="vg-search toolbox__search">
        <Search :size="15" />
        <input v-model="keyword" class="vg-input" :placeholder="t('ai.tools.search')" />
      </label>
    </KmPageHead>

    <section v-if="recent.length && !keyword" class="toolbox__recent" data-testid="toolbox-recent">
      <span class="toolbox__recent-label"><History :size="14" />{{ t('ai.tools.recent') }}</span>
      <button v-for="tool in recent" :key="`recent-${tool.id}`" type="button" class="vg-btn vg-btn--sm" @click="open(tool)">
        <component :is="tool.icon" :size="14" />{{ name(tool) }}
      </button>
    </section>

    <section v-for="group in panels" :key="group.id" class="toolbox__group">
      <header class="toolbox__group-head">
        <component :is="group.icon" :size="18" />
        <h2>{{ t(`ai.tools.groups.${group.id}`) }}</h2>
        <span>{{ t(`ai.tools.groupDesc.${group.id}`) }}</span>
      </header>
      <div class="toolbox__list">
        <button v-for="tool in group.tools" :key="tool.id" type="button" class="toolbox__tool" :data-testid="`tool-${tool.id}`" @click="open(tool)">
          <span class="toolbox__icon"><component :is="tool.icon" :size="22" /></span>
          <span class="toolbox__copy"><strong>{{ name(tool) }}</strong><small>{{ desc(tool) }}</small></span>
          <ArrowRight class="toolbox__arrow" :size="16" />
        </button>
      </div>
    </section>

    <div v-if="!filtered.length" class="vg-empty">
      <span class="vg-empty__icon"><Search :size="22" /></span>
      <p>{{ t('ai.tools.noMatch') }}</p>
    </div>
  </main>
</template>

<style scoped>
.toolbox__search { width: 248px; }
.toolbox__recent { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.toolbox__recent-label { display: inline-flex; align-items: center; gap: 6px; margin-right: 4px; color: var(--km-muted); font-size: 13px; }
.toolbox__group { display: flex; flex-direction: column; gap: 12px; }
.toolbox__group + .toolbox__group { margin-top: 8px; }
.toolbox__group-head { display: flex; align-items: center; gap: 8px; color: var(--km-muted); font-size: 13px; }
.toolbox__group-head svg { flex-shrink: 0; }
.toolbox__group-head h2 { margin: 0; color: var(--km-text); font-size: 16px; font-weight: 600; line-height: 24px; }
.toolbox__list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.toolbox__tool { display: flex; align-items: center; gap: 16px; min-width: 0; min-height: 112px; padding: 16px 20px; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-panel); color: var(--km-text); font: inherit; text-align: left; cursor: pointer; transition: border-color var(--km-fast) var(--km-ease), background var(--km-fast) var(--km-ease); }
.toolbox__tool:hover { border-color: var(--km-control); background: var(--km-hover); }
.toolbox__icon { display: grid; place-items: center; width: 48px; height: 48px; flex-shrink: 0; border-radius: var(--km-radius-md); background: var(--km-raised); color: var(--km-brand-text); }
.toolbox__copy { display: flex; flex: 1; flex-direction: column; gap: 4px; min-width: 0; }
.toolbox__copy strong { font-size: 16px; font-weight: 600; }
.toolbox__copy small { color: var(--km-muted); font-size: 13px; line-height: 1.5; }
.toolbox__arrow { flex-shrink: 0; color: var(--km-muted); }
@media (max-width: 760px) { .toolbox__list { grid-template-columns: minmax(0, 1fr); } .toolbox__tool { min-height: 84px; } }
</style>
