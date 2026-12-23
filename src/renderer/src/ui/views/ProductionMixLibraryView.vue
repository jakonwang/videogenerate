<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { BarChart3, Check, Film, FolderOpen, Loader, Package, Play, Repeat, Send, Trash2, Trophy, X } from 'lucide-vue-next'
import { askConfirm } from '@/lib/askUser'
import { localMediaUrl, thumbnailUrl } from '@/lib/localMedia'
import { ut } from '@/lib/uiText'
import ProductPickField from '../components/ProductPickField.vue'
import ChPager from './creator-hub/ChPager.vue'
import type { MixLibraryItem } from '../../../../shared/mixInsights'

type Product = { id: string; name: string; coverImagePath?: string; imageUrl?: string }
type StateFilter = 'all' | MixLibraryItem['publishState']

const route = useRoute()
const router = useRouter()
const { t } = useI18n()

const products = ref<Product[]>([])
const items = ref<MixLibraryItem[]>([])
const loaded = ref(false)
const busy = ref('')
const notice = ref<{ tone: 'accent' | 'danger' | 'warning'; text: string; toPublish?: boolean } | null>(null)

const productId = ref(String(route.query.productId || ''))
const state = ref<StateFilter>('all')
const formula = ref('')
const sort = ref<'new' | 'old' | 'best'>('new')
const page = ref(1)
const pageSize = ref(24)
const selected = ref<string[]>([])
const viewing = ref<MixLibraryItem | null>(null)
const videoFailed = ref(false)
/** 准备移除的成片；勾上「连文件一起删」会再确认一次 */
const removing = ref<MixLibraryItem[]>([])
const removeFiles = ref(false)

const GRADES = ['S', 'A', 'B', 'C']
const productMap = computed(() => new Map(products.value.map((p) => [p.id, p])))
const productCounts = computed(() => {
  const m = new Map<string, number>()
  for (const e of items.value) m.set(e.productId, (m.get(e.productId) ?? 0) + 1)
  return m
})
/** 有成片的商品排前面 */
const sortedProducts = computed(() => products.value.slice().sort((a, b) => (productCounts.value.get(b.id) ?? 0) - (productCounts.value.get(a.id) ?? 0)))
const productNote = (p: { id: string }) => (productCounts.value.get(p.id) ? ut('k_0b8c12de66c2', [productCounts.value.get(p.id)!]) : ut('k_a6f99838879d'))

const formulaLabel = (e: MixLibraryItem) => (e.legacy ? ut('k_989512e7de68') : e.formulaName)
const formulaKey = (e: MixLibraryItem) => (e.legacy ? 'legacy' : e.formulaId)
/** 这条成片是哪个款 */
const productName = (e: MixLibraryItem) => productMap.value.get(e.productId)?.name ?? ut('k_14a393b94e99')
const productCover = (e: MixLibraryItem) => {
  const p = productMap.value.get(e.productId)
  return p?.coverImagePath || p?.imageUrl || ''
}
const titleOf = (e: MixLibraryItem) => e.title.replace(/\s+/g, ' ').trim() || productName(e)

const scoped = computed(() => items.value.filter((e) => !productId.value || e.productId === productId.value))
const formulas = computed(() => [...new Map(scoped.value.map((e) => [formulaKey(e), formulaLabel(e)]))])
const byFormula = computed(() => scoped.value.filter((e) => !formula.value || formulaKey(e) === formula.value))
const stateTabs = computed(() =>
  ([['all', ut('k_778fc8f99453')], ['none', ut('k_5a65ae692a28')], ['sent', ut('k_35a978b4e83d')], ['published', ut('k_176a2eb4eb17')]] as Array<[StateFilter, string]>).map(([key, label]) => ({
    key,
    label,
    count: key === 'all' ? byFormula.value.length : byFormula.value.filter((e) => e.publishState === key).length,
  })),
)
const visible = computed(() => {
  const gradeRank = (e: MixLibraryItem) => (e.performance ? GRADES.indexOf(e.performance.grade) : 9)
  return byFormula.value
    .filter((e) => state.value === 'all' || e.publishState === state.value)
    .sort((a, b) =>
      sort.value === 'old' ? a.renderedAt - b.renderedAt
      : sort.value === 'best' ? gradeRank(a) - gradeRank(b) || (b.performance?.roi ?? 0) - (a.performance?.roi ?? 0) || b.renderedAt - a.renderedAt
      : b.renderedAt - a.renderedAt)
})
const paged = computed(() => visible.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
const pageAllSelected = computed(() => paged.value.length > 0 && paged.value.every((e) => selected.value.includes(e.id)))
const selectedItems = computed(() => items.value.filter((e) => selected.value.includes(e.id)))

function stateLabel(s: MixLibraryItem['publishState']) {
  return s === 'published' ? ut('k_176a2eb4eb17') : s === 'sent' ? ut('k_35a978b4e83d') : ut('k_5a65ae692a28')
}
const stateTone = (s: MixLibraryItem['publishState']) => (s === 'published' ? 'success' : s === 'sent' ? 'info' : 'neutral')
const gradeTone = (g: string) => (g === 'S' || g === 'A' ? 'success' : g === 'B' ? 'info' : 'neutral')
/** 打不开的封面 */
const broken = ref(new Set<string>())
const markBroken = (path: string) => { broken.value = new Set(broken.value).add(path) }
const cover = (e: MixLibraryItem) => [e.posterPath, e.hookThumbnailPath].find((path) => path && !broken.value.has(path)) || ''
/** 卡片上没有成片封面就用商品图，不留一块黑 */
const cardCover = (e: MixLibraryItem) => cover(e) || [productCover(e)].find((path) => path && !broken.value.has(path)) || ''
const roleLabel = (role?: string) => (role ? t(`production.pool.roles.${role}`) : t('production.pool.clip.untagged'))
function duration(sec?: number) {
  const s = Math.max(0, Math.round(sec ?? 0))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
const pad = (n: number) => String(n).padStart(2, '0')
function timeText(at: number) {
  const d = new Date(at)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
const fixed = (v?: number) => (v === undefined ? '—' : v.toFixed(2))
const pct = (v?: number) => (v === undefined ? '—' : `${(v * 100).toFixed(1)}%`)
const fileNameOf = (path: string) => path.split(/[\\/]/).pop() ?? path

async function load() {
  items.value = await window.api.mixStudio.library()
  const ids = new Set(items.value.map((e) => e.id))
  selected.value = selected.value.filter((id) => ids.has(id))
  if (viewing.value) viewing.value = items.value.find((e) => e.id === viewing.value!.id) ?? null
}

async function run(key: string, fn: () => Promise<void>) {
  if (busy.value) return
  busy.value = key
  notice.value = null
  try {
    await fn()
  } catch (e: any) {
    notice.value = { tone: 'danger', text: String(e?.message ?? e) }
  } finally {
    busy.value = ''
  }
}

function toggle(id: string) {
  selected.value = selected.value.includes(id) ? selected.value.filter((x) => x !== id) : [...selected.value, id]
}
function togglePage() {
  const ids = paged.value.map((e) => e.id)
  selected.value = pageAllSelected.value ? selected.value.filter((id) => !ids.includes(id)) : [...new Set([...selected.value, ...ids])]
}
function open(e: MixLibraryItem) {
  videoFailed.value = false
  viewing.value = e
}

function publish(ids: string[]) {
  return run('publish', async () => {
    // 传给电脑的要是普通数组
    const r = await window.api.mixStudio.sendToPublish([...ids])
    selected.value = []
    viewing.value = null
    await load()
    notice.value = { tone: 'accent', text: ut('k_cbda25623d04', [r.created]), toPublish: true }
  })
}

function askRemove(list: MixLibraryItem[]) {
  removeFiles.value = false
  removing.value = list
}
async function confirmRemove() {
  const list = removing.value
  const withFiles = removeFiles.value
  if (withFiles && !(await askConfirm(ut('k_5f2c74f46c96', [list.length]), { danger: true }))) return
  removing.value = []
  await run('remove', async () => {
    const r = await window.api.mixStudio.removeFromLibrary({ entryIds: list.map((e) => e.id), deleteFiles: withFiles })
    viewing.value = null
    await load()
    notice.value = r.kept
      ? { tone: 'warning', text: ut('k_ce5686998211', [r.kept]) }
      : { tone: 'accent', text: ut('k_b91ca4f1be37', [r.removed]) }
  })
}

function remake(e: MixLibraryItem) {
  void router.push({ path: '/production/mix', query: { productId: e.productId, winner: e.id } })
}
const showInFolder = (path: string) => window.api.shell.showItemInFolder(path)

function onKey(ev: KeyboardEvent) {
  if (ev.key !== 'Escape') return
  if (removing.value.length) removing.value = []
  else viewing.value = null
}

watch([productId, state, formula, sort], () => {
  page.value = 1
  selected.value = []
})
watch(productId, (id) => {
  formula.value = ''
  void router.replace({ query: { ...route.query, productId: id || undefined } })
})

onMounted(async () => {
  window.addEventListener('keydown', onKey)
  await run('load', async () => {
    products.value = ((await window.api.products.list()) as Product[]) ?? []
    await load()
    const wanted = String(route.query.open || '')
    const hit = wanted ? items.value.find((e) => e.id === wanted) : null
    if (hit) open(hit)
  })
  loaded.value = true
})
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div class="vg-scope vg-page mlib" data-testid="mix-library">
    <header class="vg-page-head">
      <span class="vg-page-head__icon"><Film :size="20" /></span>
      <div class="vg-page-head__text">
        <h1>{{ ut('k_3f7dbd6b031c') }}</h1>
        <p>{{ ut('k_4168e66b76f5') }}</p>
      </div>
      <div class="vg-page-head__actions">
        <button class="vg-btn" type="button" @click="router.push({ path: '/production/mix/insights', query: productId ? { productId } : {} })">
          <BarChart3 :size="15" />{{ ut('k_ca25efe6857d') }}
        </button>
        <ProductPickField v-model="productId" class="mlib__product" data-testid="mix-library-product" :products="sortedProducts" :all-label="ut('k_4b2301945ea3')" :note="productNote" :aria-label="ut('k_004922066efd')" />
      </div>
    </header>

    <div v-if="notice" class="vg-notice" :class="`vg-notice--${notice.tone}`" data-testid="mix-library-notice">
      <span>{{ notice.text }}</span>
      <button v-if="notice.toPublish" class="vg-btn vg-btn--sm" type="button" @click="router.push('/publish')"><Send :size="14" />{{ ut('k_014458e22e75') }}</button>
    </div>

    <section class="vg-card vg-card--flush">
      <div class="mlib__bar">
        <div class="km-filter">
          <button v-for="tab in stateTabs" :key="tab.key" class="km-filter__item" :class="{ 'is-on': state === tab.key, 'is-zero': !tab.count }" type="button" :data-testid="`mix-library-state-${tab.key}`" @click="state = tab.key">
            {{ tab.label }} <b>{{ tab.count }}</b>
          </button>
        </div>
        <div class="mlib__selects">
          <select v-model="formula" class="vg-select" :aria-label="ut('k_853ba4d7f7af')">
            <option value="">{{ ut('k_853ba4d7f7af') }}</option>
            <option v-for="[key, label] in formulas" :key="key" :value="key">{{ label }}</option>
          </select>
          <select v-model="sort" class="vg-select" :aria-label="ut('k_dc35af8d69c5')">
            <option value="new">{{ ut('k_fc93cca919dd') }}</option>
            <option value="old">{{ ut('k_7c98909c3941') }}</option>
            <option value="best">{{ ut('k_f074ec70f4af') }}</option>
          </select>
        </div>
      </div>

      <div v-if="visible.length" class="mlib__sel" :class="{ 'is-on': selected.length }">
        <label class="mlib__all"><input type="checkbox" :checked="pageAllSelected" @change="togglePage" />{{ selected.length ? ut('k_898bc9581d84', [selected.length]) : ut('k_b82f2ebbd900') }}</label>
        <template v-if="selected.length">
          <button class="vg-btn vg-btn--ghost vg-btn--sm" type="button" @click="selected = []">{{ ut('k_f02e9439542f') }}</button>
          <span class="mlib__gap" />
          <button class="vg-btn" type="button" :disabled="!!busy" @click="askRemove(selectedItems)"><Trash2 :size="15" />{{ ut('k_2f752c005ec5') }}</button>
          <button class="vg-btn vg-btn--primary" type="button" data-testid="mix-library-publish" :disabled="!!busy" @click="publish(selected)">
            <Loader v-if="busy === 'publish'" :size="15" class="vg-spin" /><Send v-else :size="15" />{{ ut('k_1ede15fb3034') }} ({{ selected.length }})
          </button>
        </template>
      </div>

      <div v-if="visible.length" class="mlib__grid">
        <article v-for="e in paged" :key="e.id" class="mcard" :class="{ 'is-on': selected.includes(e.id) }" data-testid="mix-library-card">
          <div class="mcard__media">
            <button class="mcard__open" type="button" :aria-label="titleOf(e)" @click="open(e)">
              <img v-if="cardCover(e)" :src="thumbnailUrl(cardCover(e), 240)" alt="" loading="lazy" @error="markBroken(cardCover(e))" />
              <Film v-else :size="26" />
              <span class="mcard__play"><Play :size="15" /></span>
              <span v-if="e.durationSec" class="mcard__time vg-num">{{ duration(e.durationSec) }}</span>
            </button>
            <input class="mcard__check" type="checkbox" :checked="selected.includes(e.id)" :aria-label="titleOf(e)" @change="toggle(e.id)" />
            <span v-if="e.performance" class="km-tag mcard__grade" :class="gradeTone(e.performance.grade)">{{ ut('k_11be82b4ccef', [e.performance.grade]) }}</span>
          </div>
          <div class="mcard__body">
            <b class="vg-ellipsis" :title="titleOf(e)">{{ titleOf(e) }}</b>
            <button class="mprod" type="button" :disabled="!productMap.has(e.productId) || productId === e.productId" :title="`${productName(e)} · ${ut('k_8ce72220c650')}`" data-testid="mix-library-card-product" @click="productId = e.productId">
              <span class="mprod__img"><img v-if="productCover(e)" :src="thumbnailUrl(productCover(e), 60)" alt="" loading="lazy" /><Package v-else :size="13" /></span>
              <span class="vg-ellipsis">{{ productName(e) }}</span>
            </button>
            <small class="vg-ellipsis">{{ formulaLabel(e) }}</small>
            <div class="mcard__foot">
              <span class="km-tag" :class="stateTone(e.publishState)">{{ stateLabel(e.publishState) }}</span>
              <button class="vg-icon-btn vg-icon-btn--sm" type="button" :title="ut('k_5ebf32972986')" :aria-label="ut('k_5ebf32972986')" @click="showInFolder(e.outPath)"><FolderOpen :size="14" /></button>
              <button class="vg-icon-btn vg-icon-btn--sm" type="button" :title="ut('k_2f752c005ec5')" :aria-label="ut('k_2f752c005ec5')" @click="askRemove([e])"><Trash2 :size="14" /></button>
            </div>
          </div>
        </article>
      </div>
      <div v-else class="vg-empty">
        <span class="vg-empty__icon"><Loader v-if="!loaded" :size="24" class="vg-spin" /><Film v-else :size="24" /></span>
        <template v-if="loaded">
          <h3>{{ items.length ? ut('k_59916c778409') : ut('k_a6f99838879d') }}</h3>
          <p>{{ items.length ? ut('k_d8869e8ae520') : ut('k_eee7b47fa34e') }}</p>
          <button v-if="!items.length" class="vg-btn vg-btn--primary" type="button" @click="router.push('/production/mix')">{{ ut('k_6915feee5ec1') }}</button>
        </template>
      </div>
      <ChPager v-if="visible.length > 24" v-model:page="page" v-model:page-size="pageSize" class="mlib__pager" :total="visible.length" :page-sizes="[24, 48, 96]" />
    </section>

    <div v-if="viewing" class="vg-backdrop" @click.self="viewing = null">
      <section class="vg-dialog vg-dialog--wide" role="dialog" aria-modal="true" aria-labelledby="mlib-view-title" data-testid="mix-library-view">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><Film /></span>
            <div>
              <h2 id="mlib-view-title">{{ titleOf(viewing) }}</h2>
              <p>{{ formulaLabel(viewing) }} · {{ timeText(viewing.renderedAt) }}</p>
            </div>
          </div>
          <button class="vg-icon-btn" type="button" :aria-label="ut('k_6c14bd7f6f9e')" @click="viewing = null"><X :size="20" /></button>
        </header>
        <div class="vg-dialog__body mview">
          <div class="mview__video">
            <video v-if="!videoFailed" :key="viewing.id" :src="localMediaUrl(viewing.outPath)" :poster="cover(viewing) ? localMediaUrl(cover(viewing)) : undefined" controls autoplay playsinline @error="videoFailed = true" />
            <p v-else>{{ ut('k_aa9bdc1876af') }}</p>
          </div>
          <div class="mview__info">
            <div class="mview__tags">
              <span class="km-tag" :class="stateTone(viewing.publishState)">{{ stateLabel(viewing.publishState) }}</span>
              <span v-if="viewing.performance" class="km-tag" :class="gradeTone(viewing.performance.grade)"><Trophy :size="13" />{{ ut('k_11be82b4ccef', [viewing.performance.grade]) }}</span>
            </div>
            <div class="mview__product">
              <span class="mprod__img"><img v-if="productCover(viewing)" :src="thumbnailUrl(productCover(viewing), 100)" alt="" /><Package v-else :size="18" /></span>
              <div><small>{{ ut('k_4283d1309d51') }}</small><b>{{ productName(viewing) }}</b></div>
            </div>
            <div v-if="viewing.performance">
              <h3>{{ ut('k_84c53a3c0227') }}</h3>
              <div class="mview__perf">
                <div><small>ROI</small><b class="vg-num">{{ fixed(viewing.performance.roi) }}</b></div>
                <div><small>{{ ut('k_81b3798bebc6') }}</small><b class="vg-num">{{ viewing.performance.orders ?? '—' }}</b></div>
                <div><small>{{ ut('k_40f68a266fcf') }}</small><b class="vg-num">{{ pct(viewing.performance.ctr) }}</b></div>
                <div><small>{{ ut('k_b1dca7b539fa') }}</small><b class="vg-num">{{ pct(viewing.performance.cvr) }}</b></div>
              </div>
            </div>
            <div>
              <h3>{{ ut('k_2be1fa57c981') }}</h3>
              <dl>
                <dt>{{ ut('k_5e3157bf7732') }}</dt><dd>{{ titleOf(viewing) }}</dd>
                <template v-if="!viewing.legacy"><dt>{{ ut('k_2c8bcab9210d') }}</dt><dd>{{ viewing.voiceover || ut('k_cc4199e3959a') }}</dd></template>
                <dt>{{ ut('k_49deaf7da20d') }}</dt><dd class="vg-muted" :title="viewing.outPath">{{ fileNameOf(viewing.outPath) }}</dd>
              </dl>
            </div>
            <div v-if="viewing.shots.length">
              <h3>{{ ut('k_3ed42a20d6cf') }}</h3>
              <div class="mview__shots">
                <figure v-for="(s, i) in viewing.shots" :key="i"><img v-if="s.thumbnailPath" :src="thumbnailUrl(s.thumbnailPath, 80)" alt="" loading="lazy" /><figcaption>{{ roleLabel(s.role) }}</figcaption></figure>
              </div>
            </div>
          </div>
        </div>
        <footer class="vg-dialog__foot">
          <button class="vg-btn" type="button" @click="askRemove([viewing])"><Trash2 :size="15" />{{ ut('k_2f752c005ec5') }}</button>
          <button class="vg-btn" type="button" @click="showInFolder(viewing.outPath)"><FolderOpen :size="15" />{{ ut('k_5ebf32972986') }}</button>
          <span class="mlib__gap" />
          <button v-if="!viewing.legacy" class="vg-btn" type="button" @click="remake(viewing)"><Repeat :size="15" />{{ ut('k_44472a6d69a3') }}</button>
          <button class="vg-btn vg-btn--primary" type="button" :disabled="!!busy" @click="publish([viewing.id])"><Send :size="15" />{{ viewing.publishState === 'none' ? ut('k_1ede15fb3034') : ut('k_af43082953e7') }}</button>
        </footer>
      </section>
    </div>

    <div v-if="removing.length" class="vg-backdrop" @click.self="removing = []">
      <section class="vg-dialog vg-dialog--sm" role="dialog" aria-modal="true" aria-labelledby="mlib-remove-title" data-testid="mix-library-remove">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title"><span class="vg-dialog__title-icon"><Trash2 /></span><div><h2 id="mlib-remove-title">{{ ut('k_49008a333c7f', [removing.length]) }}</h2></div></div>
          <button class="vg-icon-btn" type="button" :aria-label="ut('k_6c14bd7f6f9e')" @click="removing = []"><X :size="20" /></button>
        </header>
        <div class="vg-dialog__body">
          <p class="mlib__say">{{ ut('k_f198ecfe60df') }}</p>
          <label class="mlib__all"><input v-model="removeFiles" type="checkbox" />{{ ut('k_a0ea4c94fa8b') }}</label>
        </div>
        <footer class="vg-dialog__foot">
          <button class="vg-btn" type="button" @click="removing = []">{{ ut('k_4d0b4688c787') }}</button>
          <button class="vg-btn vg-btn--danger" type="button" data-testid="mix-library-remove-ok" @click="confirmRemove"><Check :size="15" />{{ ut('k_2f752c005ec5') }}</button>
        </footer>
      </section>
    </div>
  </div>
</template>

<style scoped>
.mlib__product { width: min(280px, 100%); }
.mlib__gap { flex: 1; }
.mlib__bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 18px; border-bottom: 1px solid var(--km-line); }
.mlib__selects { display: flex; flex-wrap: wrap; gap: 10px; }
.mlib__selects .vg-select { width: auto; min-width: 132px; max-width: 220px; }
.mlib__sel { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; min-height: 56px; box-sizing: border-box; padding: 9px 18px; border-bottom: 1px solid var(--km-line); }
.mlib__sel.is-on { background: var(--km-selected); }
.mlib__all { display: inline-flex; align-items: center; gap: 8px; color: var(--km-text); cursor: pointer; }
.mlib__all input, .mcard__check { width: 18px; height: 18px; margin: 0; accent-color: var(--km-brand); cursor: pointer; }
.mlib__say { margin: 0; color: var(--km-body); }
.mlib__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(172px, 1fr)); gap: 14px; padding: 16px 18px; }
.mlib__pager { padding: 0 18px 14px; }
.mcard { overflow: hidden; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-raised); }
.mcard.is-on { border-color: var(--km-brand); }
.mcard__media { position: relative; }
.mcard__open { position: relative; display: flex; align-items: center; justify-content: center; width: 100%; aspect-ratio: 4 / 5; padding: 0; border: 0; background: var(--km-panel); color: var(--km-muted); cursor: pointer; }
.mcard__open img { width: 100%; height: 100%; object-fit: cover; }
.mcard__play { position: absolute; left: 8px; bottom: 8px; display: flex; align-items: center; justify-content: center; width: 32px; height: 32px; border-radius: 50%; background: var(--km-overlay); color: var(--km-text); }
.mcard__open:hover .mcard__play, .mcard__open:focus-visible .mcard__play { background: var(--km-brand); color: var(--km-ink); }
.mcard__time { position: absolute; right: 8px; bottom: 8px; padding: 0 6px; border-radius: var(--km-radius-sm); background: var(--km-canvas); color: var(--km-text); font-size: 12px; line-height: 20px; }
.mcard__check { position: absolute; left: 8px; top: 8px; }
.mcard__grade { position: absolute; right: 8px; top: 8px; }
.mcard__body { padding: 10px 12px; }
.mcard__body > b, .mcard__body > small { display: block; }
.mcard__body > b { color: var(--km-text); font-size: 14px; }
.mcard__body > small { color: var(--km-muted); font-size: 12px; }
.mprod { display: flex; align-items: center; gap: 6px; width: 100%; margin: 6px 0 4px; padding: 0; border: 0; background: none; color: var(--km-body); font: inherit; font-size: 13px; text-align: left; cursor: pointer; }
.mprod:disabled { cursor: default; }
.mprod:hover:not(:disabled) { color: var(--km-brand-text); }
.mprod__img { display: flex; flex: none; align-items: center; justify-content: center; width: 26px; height: 26px; overflow: hidden; border-radius: var(--km-radius-sm); background: var(--km-canvas); color: var(--km-muted); }
.mprod__img img { width: 100%; height: 100%; object-fit: cover; }
.mcard__foot { display: flex; align-items: center; gap: 4px; margin-top: 8px; }
.mcard__foot .km-tag { margin-right: auto; }
.mview { display: grid; grid-template-columns: minmax(220px, 320px) minmax(0, 1fr); gap: 24px; align-items: start; }
.mview__video { display: flex; align-items: center; justify-content: center; overflow: hidden; aspect-ratio: 9 / 16; border-radius: var(--km-radius-lg); background: var(--km-canvas); }
.mview__video video { width: 100%; height: 100%; object-fit: contain; }
.mview__video p { padding: 20px; color: var(--km-muted); text-align: center; }
.mview__info { display: flex; flex-direction: column; gap: 20px; min-width: 0; }
.mview__info h3 { margin: 0 0 8px; color: var(--km-text); font-size: 14px; }
.mview__tags { display: flex; gap: 8px; }
.mview__product { display: flex; align-items: center; gap: 12px; }
.mview__product .mprod__img { width: 52px; height: 52px; border-radius: var(--km-radius-md); }
.mview__product small { display: block; color: var(--km-muted); font-size: 12px; }
.mview__product b { color: var(--km-text); overflow-wrap: anywhere; }
.mview__perf { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
.mview__perf > div { padding: 9px 12px; border: 1px solid var(--km-border); border-radius: var(--km-radius-md); }
.mview__perf small { display: block; color: var(--km-muted); font-size: 12px; }
.mview__perf b { color: var(--km-text); font-size: 17px; }
.mview dl { display: grid; grid-template-columns: 76px minmax(0, 1fr); gap: 8px 12px; margin: 0; }
.mview dt { color: var(--km-muted); }
.mview dd { margin: 0; color: var(--km-text); overflow-wrap: anywhere; }
.mview__shots { display: flex; flex-wrap: wrap; gap: 8px; }
.mview__shots figure { width: 62px; margin: 0; color: var(--km-muted); font-size: 12px; text-align: center; }
.mview__shots img { display: block; width: 62px; height: 84px; border-radius: var(--km-radius-md); object-fit: cover; }
@media (max-width: 760px) {
  .mview { grid-template-columns: 1fr; }
  .mview__perf { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
