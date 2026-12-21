<script setup lang="ts">
import { askConfirm } from '@/lib/askUser'
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import {
  ArrowLeft,
  BarChart3,
  Link2,
  Loader,
  RefreshCw,
  Repeat,
  Send,
  Trash2,
  Trophy,
  Unlink,
  X,
} from 'lucide-vue-next'
import ProductPickField from '../components/ProductPickField.vue'
import { MAKING_MIN_MEASURED, makingVerdict, type MixCreativeOption, type MixInsights, type MixLedgerEntry, type MixMakingDim, type MixRefreshResult, type MixScoreRow } from '../../../../shared/mixInsights'
import { findVideoModelSpec, videoModelDisplayName } from '../../../../shared/videoModels'

type Product = { id: string; name: string; coverImagePath?: string; imageUrl?: string }

const route = useRoute()
const router = useRouter()
const { t } = useI18n()

const products = ref<Product[]>([])
const productId = ref('')
const entries = ref<MixLedgerEntry[]>([])
const insights = ref<MixInsights | null>(null)
const busy = ref('')
const notice = ref<{ tone: 'accent' | 'danger' | 'warning'; text: string } | null>(null)
const linkFor = ref<MixLedgerEntry | null>(null)
const creatives = ref<MixCreativeOption[]>([])
const creativeQuery = ref('')
const syncing = ref(false)
const dim = ref<MixMakingDim>('cut')
const DIMS: MixMakingDim[] = ['cut', 'videoModel', 'move']

const totals = computed(() => insights.value?.totals)
const productName = computed(() => new Map(products.value.map((p) => [p.id, p.name])))
const unpublished = computed(() => entries.value.filter((e) => !e.publishTaskIds?.length && !e.posts?.length && !e.link))
const filteredCreatives = computed(() => {
  const q = creativeQuery.value.trim().toLowerCase()
  return creatives.value.filter((c) => !q || c.name.toLowerCase().includes(q) || c.creativeId.includes(q))
})

const makingRows = computed(() => insights.value?.makings?.[dim.value] ?? [])
const verdict = computed(() => makingVerdict(makingRows.value))
const verdictText = computed(() =>
  verdict.value
    ? t('production.mixInsights.making.better', { best: makingLabel(dim.value, verdict.value.best.key), other: makingLabel(dim.value, verdict.value.other.key) })
    : t(makingRows.value.filter((r) => r.measured >= MAKING_MIN_MEASURED).length > 1 ? 'production.mixInsights.making.close' : 'production.mixInsights.making.tooFew', { min: MAKING_MIN_MEASURED }),
)

function makingLabel(d: MixMakingDim, key: string) {
  if (d !== 'videoModel') return t(`production.mixInsights.making.${d}.${key}`)
  const spec = findVideoModelSpec(key)
  // 平台名对复盘没用，只留模型名
  return spec ? videoModelDisplayName(spec).split(' · ')[0]! : key
}
/** 这条是怎么做的，一行说完 */
function makingLine(e: MixLedgerEntry) {
  if (!e.making) return ''
  return [makingLabel('cut', e.making.cut), ...e.making.videoModels.map((m) => makingLabel('videoModel', m)), ...e.making.moves.map((m) => makingLabel('move', m))].join(' · ')
}
function views(v?: number) {
  return v === undefined ? '—' : Math.round(v).toLocaleString()
}
function postLine(e: MixLedgerEntry) {
  const posts = e.posts ?? []
  if (!posts.length) return ''
  const seen = posts.filter((p) => p.views !== undefined)
  const who = [...new Set(posts.map((p) => p.handle).filter(Boolean))].map((h) => `@${h}`).join('、')
  return [who, seen.length ? t('production.mixInsights.making.postViews', { views: views(seen.reduce((a, p) => a + p.views!, 0)), orders: seen.reduce((a, p) => a + (p.orders ?? 0), 0) }) : ''].filter(Boolean).join(' · ')
}

function fileUrl(filePath?: string) {
  return filePath ? `vg://file?path=${encodeURIComponent(filePath)}` : ''
}
function pct(v?: number) {
  return v === undefined ? '—' : `${(v * 100).toFixed(1)}%`
}
function fixed(v?: number, d = 2) {
  return v === undefined ? '—' : v.toFixed(d)
}
function gradeClass(g?: string) {
  return g === 'S' ? '' : g === 'A' ? 'vg-pill--solid-blue' : g === 'B' ? 'vg-pill--solid-amber' : 'vg-pill--solid-red'
}
function shareLabel(row: MixScoreRow) {
  return row.measured ? `×${row.weight.toFixed(2)}` : t('production.mixInsights.noData')
}
function statusOf(e: MixLedgerEntry) {
  if (e.link) return e.link.method === 'manual' ? 'linkedManual' : e.link.byId ? 'linkedId' : 'linkedAuto'
  if (e.posts?.length) return 'posted'
  if (e.publishTaskIds?.length) return 'published'
  return 'rendered'
}
function shortStyle(s?: string) {
  return s ? s.replace(/\s*\(.*$/, '') : '—'
}
function flash(text: string, tone: 'accent' | 'danger' | 'warning' = 'accent') {
  notice.value = { tone, text }
}

async function load() {
  const pid = productId.value || undefined
  const [l, ins] = await Promise.all([window.api.mixStudio.ledger(pid), window.api.mixStudio.insights(pid)])
  entries.value = l
  insights.value = ins
}

async function run(key: string, fn: () => Promise<void>) {
  busy.value = key
  notice.value = null
  try {
    await fn()
  } catch (e: any) {
    flash(String(e?.message ?? e), 'danger')
  } finally {
    busy.value = ''
  }
}

function resultText(r: MixRefreshResult) {
  const parts = [t('production.mixInsights.refreshed', { creatives: r.creatives, linked: r.newlyLinked, updated: r.updated, posts: r.postsFound })]
  if (r.ambiguous) parts.push(t('production.mixInsights.making.ambiguous', { count: r.ambiguous }))
  if (!r.shopVideos) parts.push(t('production.mixInsights.making.noShopVideos'))
  return parts.join(' ')
}

function refresh() {
  return run('refresh', async () => {
    const r = await window.api.mixStudio.refreshPerformance()
    if (!r.gmvMaxAvailable || !r.creatives) {
      const text = r.message ? `${t('production.mixInsights.noGmvMax')} (${r.message})` : t('production.mixInsights.noGmvMax')
      flash(r.postsFound ? `${t('production.mixInsights.making.postsFound', { count: r.postsFound })} ${text}` : text, 'warning')
    } else {
      flash(resultText(r), r.shopVideos ? 'accent' : 'warning')
    }
    await load()
  })
}

/** 打开页面时在后台对一次，不挡操作；失败了还有上面的按钮 */
async function refreshQuietly() {
  syncing.value = true
  try {
    const r = await window.api.mixStudio.refreshIfStale()
    if (!r) return
    await load()
    if (r.newlyLinked || r.postsFound) flash(resultText(r))
  } catch (e) {
    console.warn('[mix-insights] auto refresh failed', e)
  } finally {
    syncing.value = false
  }
}

function publish(ids: string[]) {
  return run('publish', async () => {
    const r = await window.api.mixStudio.sendToPublish(ids)
    flash(t('production.mixInsights.published', { count: r.created }))
    await load()
  })
}

async function openLink(e: MixLedgerEntry) {
  linkFor.value = e
  creativeQuery.value = ''
  await run('creatives', async () => {
    creatives.value = await window.api.mixStudio.listCreatives()
  })
}

function link(creativeId: string | null, entry = linkFor.value) {
  if (!entry) return
  return run('link', async () => {
    await window.api.mixStudio.linkCreative({ entryId: entry.id, creativeId })
    linkFor.value = null
    await load()
  })
}

async function remove(e: MixLedgerEntry) {
  if (!(await askConfirm(t('production.mixInsights.removeConfirm'), { danger: true }))) return
  return run('remove', async () => {
    await window.api.mixStudio.removeLedgerEntry(e.id)
    await load()
  })
}

function remake(e: MixLedgerEntry) {
  void router.push({ path: '/production/mix', query: { productId: e.productId, winner: e.id } })
}

watch(productId, (id) => {
  void router.replace({ query: { ...route.query, productId: id || undefined } })
  void load()
})

onMounted(async () => {
  products.value = ((await window.api.products.list()) as Product[]) ?? []
  const wanted = String(route.query.productId || '')
  productId.value = products.value.some((p) => p.id === wanted) ? wanted : ''
  await load()
  void refreshQuietly()
})
</script>

<template>
  <div class="vg-scope vg-page mi">
    <header class="vg-page-head">
      <button class="vg-icon-btn" type="button" :title="t('production.mixInsights.back')" @click="router.push({ path: '/production/mix', query: productId ? { productId } : {} })">
        <ArrowLeft :size="18" />
      </button>
      <div class="vg-page-head__text">
        <h1>{{ t('production.mixInsights.title') }}</h1>
        <p>{{ t('production.mixInsights.desc') }}</p>
      </div>
      <div class="vg-page-head__actions">
        <ProductPickField v-model="productId" class="mi__product" :products="products" :all-label="t('production.mixInsights.allProducts')" :aria-label="t('production.pool.product')" />
        <button class="vg-btn vg-btn--primary" type="button" :disabled="busy !== ''" @click="refresh">
          <Loader v-if="busy === 'refresh'" :size="15" class="vg-spin" /><RefreshCw v-else :size="15" />
          {{ t('production.mixInsights.refresh') }}
        </button>
      </div>
    </header>

    <div v-if="notice" class="vg-notice" :class="`vg-notice--${notice.tone}`">{{ notice.text }}</div>

    <section class="vg-stats mi__stats">
      <div v-for="k in (['rendered', 'published', 'linked', 'measured', 'winners'] as const)" :key="k" class="vg-stat">
        <span class="vg-stat__icon" :class="{ 'vg-stat__icon--amber': k === 'winners', 'vg-stat__icon--blue': k === 'linked' }">
          <Trophy v-if="k === 'winners'" :size="17" /><Link2 v-else-if="k === 'linked'" :size="17" /><Send v-else-if="k === 'published'" :size="17" /><BarChart3 v-else :size="17" />
        </span>
        <span class="vg-stat__body">
          <span class="vg-stat__label">{{ t(`production.mixInsights.totals.${k}`) }}</span>
          <span class="vg-stat__value">{{ totals?.[k] ?? 0 }}</span>
        </span>
      </div>
    </section>

    <p class="vg-muted mi__how">
      <template v-if="syncing"><Loader :size="13" class="vg-spin" /> {{ t('production.mixInsights.making.syncing') }}</template>
      <template v-else>{{ t('production.mixInsights.how') }}</template>
    </p>

    <section class="vg-card">
      <div class="vg-card__head">
        <span class="vg-card__title"><Trophy :size="16" /> {{ t('production.mixInsights.making.title') }}</span>
        <div class="vg-seg vg-seg--sm" role="tablist">
          <button v-for="d in DIMS" :key="d" type="button" role="tab" class="vg-seg__btn" :aria-selected="dim === d" :class="{ 'is-active': dim === d }" @click="dim = d">{{ t(`production.mixInsights.making.dim.${d}`) }}</button>
        </div>
      </div>
      <template v-if="makingRows.length">
        <p class="mi__verdict" :class="{ 'vg-muted': !verdict }">{{ verdictText }}</p>
        <div class="vg-table-wrap">
          <table class="vg-table vg-table--compact mi__making">
            <thead>
              <tr>
                <th>{{ t('production.mixInsights.making.dim.' + dim) }}</th>
                <th>{{ t('production.mixInsights.making.col.rendered') }}</th>
                <th>{{ t('production.mixInsights.making.col.posted') }}</th>
                <th>{{ t('production.mixInsights.making.col.views') }}</th>
                <th>{{ t('production.mixInsights.making.col.orders') }}</th>
                <th>{{ t('production.mixInsights.making.col.measured') }}</th>
                <th>ROI</th>
                <th>{{ t('production.mixInsights.col.score') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in makingRows" :key="row.key">
                <td class="mi__name" :title="makingLabel(dim, row.key)">{{ makingLabel(dim, row.key) }}</td>
                <td class="vg-num">{{ row.rendered }}</td>
                <td class="vg-num">{{ row.posted }}</td>
                <td class="vg-num">{{ views(row.avgViews) }}</td>
                <td class="vg-num">{{ row.orders }}</td>
                <td class="vg-num">{{ row.measured }}</td>
                <td class="vg-num">{{ fixed(row.avgRoi) }}</td>
                <td class="vg-num">
                  <template v-if="row.measured >= MAKING_MIN_MEASURED">{{ Math.round(row.score * 100) }}</template>
                  <span v-else class="km-tag neutral">{{ t('production.mixInsights.making.few') }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
      <div v-else class="vg-empty"><p>{{ t('production.mixInsights.making.empty') }}</p></div>
    </section>

    <div class="mi__boards">
      <section v-for="board in (['formulas', 'hookStyles'] as const)" :key="board" class="vg-card">
        <div class="vg-card__head">
          <span class="vg-card__title"><Trophy :size="16" /> {{ t(`production.mixInsights.board.${board}`) }}</span>
        </div>
        <div v-if="insights?.[board]?.length" class="vg-table-wrap">
          <table class="vg-table vg-table--compact">
            <thead>
              <tr>
                <th>{{ t('production.mixInsights.col.name') }}</th>
                <th>{{ t('production.mixInsights.col.measured') }}</th>
                <th>S / A</th>
                <th>CTR</th>
                <th>{{ t('production.mixInsights.col.score') }}</th>
                <th>{{ t('production.mixInsights.col.share') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in insights[board]" :key="row.key">
                <td class="mi__name" :title="row.label">{{ board === 'hookStyles' ? shortStyle(row.label) : row.label }}</td>
                <td class="vg-num">{{ row.measured }}/{{ row.rendered }}</td>
                <td class="vg-num">{{ row.sCount }} / {{ row.aCount }}</td>
                <td class="vg-num">{{ pct(row.avgCtr) }}</td>
                <td>
                  <span class="vg-progress mi__score"><span class="vg-progress__bar"><span class="vg-progress__fill" :style="{ width: `${Math.round(row.score * 100)}%` }" /></span></span>
                </td>
                <td class="vg-num" :class="{ 'mi__up': row.weight > 1.05, 'mi__down': row.weight < 0.95 && row.measured }">{{ shareLabel(row) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-else class="vg-empty"><p>{{ t('production.mixInsights.emptyBoard') }}</p></div>
      </section>
    </div>

    <section v-if="insights?.hookClips?.length" class="vg-card">
      <div class="vg-card__head">
        <span class="vg-card__title"><Trophy :size="16" /> {{ t('production.mixInsights.board.hookClips') }}</span>
      </div>
      <div class="mi__hooks">
        <figure v-for="row in insights.hookClips.slice(0, 12)" :key="row.key" class="mi-hook">
          <img v-if="row.thumbnailPath" :src="fileUrl(row.thumbnailPath)" alt="" loading="lazy" />
          <figcaption>
            <span class="vg-num" :class="{ 'mi__up': row.weight > 1.05, 'mi__down': row.weight < 0.95 }">{{ Math.round(row.score * 100) }}</span>
            <span class="vg-muted vg-num">{{ row.measured }}×</span>
          </figcaption>
        </figure>
      </div>
    </section>

    <section class="vg-card">
      <div class="vg-card__head">
        <span class="vg-card__title"><BarChart3 :size="16" /> {{ t('production.mixInsights.videos', { count: entries.length }) }}</span>
        <button v-if="unpublished.length" class="vg-btn vg-btn--sm" type="button" :disabled="busy !== ''" @click="publish(unpublished.map((e) => e.id))">
          <Send :size="14" /> {{ t('production.mixInsights.publishAll', { count: unpublished.length }) }}
        </button>
      </div>
      <div v-if="entries.length" class="vg-table-wrap">
        <table class="vg-table vg-table--compact">
          <thead>
            <tr>
              <th>{{ t('production.mixInsights.col.video') }}</th>
              <th>{{ t('production.mixInsights.col.status') }}</th>
              <th>{{ t('production.mixInsights.col.grade') }}</th>
              <th>ROI</th>
              <th>CTR</th>
              <th>CVR</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <tr v-for="e in entries" :key="e.id">
              <td>
                <div class="mi-video">
                  <img v-if="e.hookThumbnailPath" class="mi-video__thumb" :src="fileUrl(e.hookThumbnailPath)" alt="" loading="lazy" />
                  <div class="mi-video__text">
                    <strong class="vg-ellipsis" :title="e.title">{{ e.title || '—' }}</strong>
                    <small class="vg-muted vg-ellipsis">
                      {{ e.formulaName }}<template v-if="e.hookStyle"> · {{ shortStyle(e.hookStyle) }}</template><template v-if="!productId"> · {{ productName.get(e.productId) ?? '' }}</template>
                    </small>
                    <small v-if="makingLine(e)" class="vg-muted vg-ellipsis" :title="makingLine(e)">{{ makingLine(e) }}</small>
                    <small v-if="postLine(e)" class="vg-muted vg-ellipsis" :title="postLine(e)">{{ postLine(e) }}</small>
                    <small v-else-if="e.link" class="vg-muted vg-ellipsis" :title="e.link.creativeName">↳ {{ e.link.creativeName }}</small>
                  </div>
                </div>
              </td>
              <td>
                <span class="vg-pill vg-pill--dot" :class="e.link ? 'vg-pill--green' : e.publishTaskIds?.length || e.posts?.length ? 'vg-pill--blue' : ''">
                  {{ t(`production.mixInsights.status.${statusOf(e)}`) }}
                  <template v-if="e.link?.method === 'auto' && !e.link.byId && e.link.confidence">{{ Math.round(e.link.confidence * 100) }}%</template>
                </span>
              </td>
              <td>
                <span v-if="e.performance" class="vg-pill vg-pill--solid" :class="gradeClass(e.performance.grade)">{{ e.performance.grade }}</span>
                <span v-else class="vg-muted">—</span>
              </td>
              <td class="vg-num">{{ fixed(e.performance?.roi) }}</td>
              <td class="vg-num">{{ pct(e.performance?.ctr) }}</td>
              <td class="vg-num">{{ pct(e.performance?.cvr) }}</td>
              <td>
                <div class="vg-row mi__actions">
                  <button
                    v-if="e.performance && (e.performance.grade === 'S' || e.performance.grade === 'A')"
                    class="vg-btn vg-btn--xs vg-btn--primary"
                    type="button"
                    @click="remake(e)"
                  >
                    <Repeat :size="13" /> {{ t('production.mixInsights.remake') }}
                  </button>
                  <button v-if="!e.publishTaskIds?.length && !e.posts?.length" class="vg-icon-btn vg-icon-btn--sm" type="button" :title="t('production.mixInsights.publish')" :disabled="busy !== ''" @click="publish([e.id])">
                    <Send :size="14" />
                  </button>
                  <button v-if="e.link" class="vg-icon-btn vg-icon-btn--sm" type="button" :title="t('production.mixInsights.unlink')" @click="link(null, e)">
                    <Unlink :size="14" />
                  </button>
                  <button v-else class="vg-icon-btn vg-icon-btn--sm" type="button" :title="t('production.mixInsights.link')" @click="openLink(e)">
                    <Link2 :size="14" />
                  </button>
                  <button class="vg-icon-btn vg-icon-btn--sm vg-icon-btn--danger" type="button" :title="t('production.mixInsights.remove')" @click="remove(e)">
                    <Trash2 :size="14" />
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-else class="vg-empty">
        <span class="vg-empty__icon"><BarChart3 :size="24" /></span>
        <p>{{ t('production.mixInsights.empty') }}</p>
      </div>
    </section>

    <div v-if="linkFor" class="vg-backdrop" @click.self="linkFor = null">
      <div class="vg-dialog vg-dialog--wide" role="dialog" aria-modal="true">
        <div class="vg-dialog__head">
          <span class="vg-dialog__title">{{ t('production.mixInsights.linkTitle') }}</span>
          <button class="vg-icon-btn" type="button" :aria-label="t('production.pool.close')" @click="linkFor = null"><X :size="16" /></button>
        </div>
        <div class="vg-dialog__body mi__dialog">
          <p class="vg-muted">{{ linkFor.title }} · {{ linkFor.durationSec?.toFixed(1) }}s</p>
          <input v-model="creativeQuery" class="vg-input" :placeholder="t('production.mixInsights.searchCreative')" />
          <div v-if="busy === 'creatives'" class="vg-row"><Loader :size="15" class="vg-spin" /></div>
          <div v-else-if="filteredCreatives.length" class="vg-list mi__creatives">
            <button
              v-for="c in filteredCreatives"
              :key="c.creativeId"
              class="vg-list__item vg-list__item--button"
              type="button"
              :disabled="busy !== ''"
              @click="link(c.creativeId)"
            >
              <span class="vg-pill vg-pill--solid" :class="gradeClass(c.grade)">{{ c.grade }}</span>
              <img v-if="c.coverPath" class="mi-video__thumb" :src="fileUrl(c.coverPath)" alt="" loading="lazy" />
              <span class="vg-list__main">
                <span class="vg-list__title vg-ellipsis">{{ c.name }}</span>
                <span class="vg-list__sub vg-num">
                  <template v-if="c.postedAt">{{ new Date(c.postedAt).toLocaleString() }} · </template>{{ c.creativeId }}<template v-if="c.durationSeconds"> · {{ c.durationSeconds.toFixed(1) }}s</template>
                  <template v-if="c.linkedTo"> · {{ t('production.mixInsights.alreadyLinked') }}</template>
                </span>
              </span>
            </button>
          </div>
          <div v-else class="vg-empty"><p>{{ t('production.mixInsights.noCreatives') }}</p></div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mi { width: min(1408px, 100%); margin: 0 auto; }
.mi__product { width: min(280px, 100%); }
.mi .vg-page-head__actions { flex-wrap: nowrap; }
.mi__stats { grid-template-columns: repeat(5, minmax(0, 1fr)); }
.mi__how { margin: 0; font-size: 12px; }
.mi__how svg { vertical-align: -2px; }
.mi__verdict { margin: 0 0 10px; font-size: 14px; }
.mi__making th:not(:first-child), .mi__making td:not(:first-child) { text-align: right; }
.mi__boards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; align-items: start; }
.mi__name { max-width: 220px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mi__score { min-width: 90px; }
.mi__up { color: var(--vg-green); font-weight: 600; }
.mi__down { color: var(--vg-red); }
.mi__hooks { display: grid; grid-template-columns: repeat(auto-fill, minmax(84px, 1fr)); gap: 10px; }
.mi-hook { margin: 0; }
.mi-hook img { width: 100%; aspect-ratio: 9 / 16; object-fit: cover; border-radius: 8px; border: 1px solid var(--theme-border); display: block; }
.mi-hook figcaption { display: flex; justify-content: space-between; font-size: 12px; margin-top: 4px; }
.mi-video { display: flex; align-items: center; gap: 10px; min-width: 0; max-width: 440px; }
.mi-video__thumb { width: 36px; height: 64px; object-fit: cover; border-radius: 6px; border: 1px solid var(--theme-border); flex-shrink: 0; }
.mi-video__text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.mi-video__text strong { font-size: 13px; }
.mi-video__text small { font-size: 12px; }
.mi__actions { justify-content: flex-end; flex-wrap: nowrap; gap: 4px; }
.mi__dialog { display: flex; flex-direction: column; gap: 10px; }
.mi__creatives { max-height: 52vh; overflow: auto; }
@media (max-width: 1100px) {
  .mi__boards { grid-template-columns: 1fr; }
  .mi__stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
