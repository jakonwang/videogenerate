<script setup lang="ts">
import { vNeed } from '@/lib/teamNeed'
import { isOwner } from '@/lib/teamAccess'
import PageQueue from '../../components/PageQueue.vue'
import { askConfirm } from '@/lib/askUser'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { ArrowRight, ChevronDown, ExternalLink, History, LoaderCircle, RefreshCcw, RotateCcw, ShieldAlert, Square, Undo2 } from 'lucide-vue-next'
import { INFO_KEYS, type EditBatch, type EditRecordRow, type EditStatus } from '../../../../../shared/storeEdits'
import ImageEffect from './ImageEffect.vue'
import { countText, hideBroken, messageOf, priceText } from './goods'

/** 商品管理 · 记录 · 商品修改：换图、补资料、改标题详情、改价格库存、上下架、复制、删除恢复的每一批，进度、结果、恢复，换图后的前后对比 */
const { t, locale } = useI18n()
const router = useRouter()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.goods.rec.${key}`, params)
const api = window.api.storeEdits

const batches = ref<EditBatch[] | null>(null)
const opened = ref(new Set<string>())
const busy = ref('')
const error = ref('')
const notice = ref('')
/** 展开后一次画这么多行，几百个商品也不卡 */
const STEP = 40
const limits = ref<Record<string, number>>({})

let timer: ReturnType<typeof setTimeout> | undefined
let alive = true
async function load() {
  clearTimeout(timer)
  let running = false
  try {
    const result = await api.records()
    if (!alive) return
    batches.value = result.batches
    running = result.running
  } catch (cause) { if (alive) error.value = messageOf(cause) }
  clearTimeout(timer)
  if (alive) timer = setTimeout(load, running || busy.value ? 2_500 : 30_000)
}
onMounted(load)
onBeforeUnmount(() => { alive = false; clearTimeout(timer) })

async function act(name: string, work: () => Promise<string | void>) {
  if (busy.value) return
  busy.value = name
  error.value = ''
  notice.value = ''
  try { notice.value = (await work()) || '' } catch (cause) { error.value = messageOf(cause) } finally {
    busy.value = ''
    await load()
  }
}
/** 查审核结果时碰到滑块的店：用户打开商家后台自己拖，拖完再查 */
const verifyShops = ref<Array<{ shopKey: string; name: string }>>([])
async function openVerify(shopKey: string) {
  try { await window.api.sellerInventory.openSellerCenter(shopKey) } catch (cause) { error.value = messageOf(cause) }
}
const check = () => act('check', async () => {
  const { done, waiting, errors, verify } = await api.check()
  verifyShops.value = verify || []
  if (errors.length) error.value = errors.join('；')
  return k('checked', { done, waiting })
})
const stop = (batch: EditBatch) => act(`stop:${batch.id}`, async () => void (await api.stop(batch.id)))
const retry = (batch: EditBatch) => act(`retry:${batch.id}`, async () => void (await api.retry(batch.id)))
async function restore(batch: EditBatch, row?: EditRecordRow) {
  if (!(await askConfirm(k(`restoreAsk.${nameOf(batch)}`, { name: row ? row.title : k('thisBatch') })))) return
  void act(`restore:${batch.id}:${row?.productId || ''}`, async () => {
    const result = await api.restore({ batchId: batch.id, ...(row ? { productId: row.productId } : {}) })
    if (result.failed.length) error.value = result.failed.map((item) => `${item.title}：${item.error}`).join('；')
    return result.done ? k(needsReview(batch) ? 'restored' : 'restoring', { count: result.done }) : ''
  })
}

const reviewing = computed(() => (batches.value || []).some((batch) => batch.counts.review))
const working = (batch: EditBatch) => batch.counts.queued + batch.counts.running > 0
const finished = (batch: EditBatch) => batch.rows.length - batch.counts.queued - batch.counts.running
const stuck = (batch: EditBatch) => batch.counts.failed + batch.counts.stopped
const fan = (batch: EditBatch) => batch.rows.filter((row) => row.thumb).slice(0, 3)
/** 上架和下架、删除和恢复分开说 */
const nameOf = (batch: EditBatch) => (batch.kind === 'shelf' ? batch.shelf || 'off' : batch.kind === 'remove' ? batch.place || 'gone' : batch.kind)
const needsReview = (batch: EditBatch) => batch.kind === 'info' || batch.kind === 'images' || batch.kind === 'title' || batch.kind === 'detail'
const titleOf = (batch: EditBatch) => k(batch.restores && batch.kind !== 'shelf' && batch.kind !== 'remove' ? `undo.${nameOf(batch)}` : `kind.${nameOf(batch)}`, { count: countText(batch.rows.length, locale.value) })
const whereOf = (batch: EditBatch) => (batch.kind === 'copy' ? k('copied', { from: batch.fromShops?.join('、') || '', to: batch.shopNames.join('、') }) : batch.shopNames.join('、'))
/** 改价格、库存：一个商品改前改后；几个规格一样的只写一次 */
function changeOf(row: EditRecordRow, batch: EditBatch) {
  if (!row.skus?.length) return ''
  const show = (value: number) => (batch.kind === 'price' ? priceText(value, row.currency) : countText(value, locale.value))
  const range = (values: number[]) => { const low = Math.min(...values), high = Math.max(...values); return low === high ? show(low) : `${show(low)} – ${show(high)}` }
  return `${range(row.skus.map((sku) => sku.from))} → ${range(row.skus.map((sku) => sku.to))}`
}
const oneLine = (text: string) => text.replace(/\n+/g, ' ').slice(0, 300)
const doneText = (batch: EditBatch) => k(batch.kind === 'copy' && batch.mode === 'draft' ? 'status.drafted' : 'status.done')
const timeOf = (at: number) => new Date(at).toLocaleString(locale.value, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const PILL: Record<EditStatus, string> = { queued: '', running: 'vg-pill--accent', review: 'vg-pill--amber', done: 'vg-pill--green', failed: 'vg-pill--red', stopped: 'vg-pill--amber', restored: '' }
function summary(batch: EditBatch): { text: string; tone: string } {
  const { counts } = batch
  const total = batch.rows.length
  if (working(batch)) return { text: k('working', { done: finished(batch), total }), tone: PILL.running }
  if (stuck(batch)) return { text: k('stuck', { count: stuck(batch) }), tone: counts.failed ? PILL.failed : PILL.stopped }
  if (counts.review) return { text: counts.review === total ? k('status.review') : k('reviewSome', { count: counts.review }), tone: PILL.review }
  if (counts.restored === total) return { text: k('status.restored'), tone: '' }
  return { text: doneText(batch), tone: PILL.done }
}
/** 没改成的排前面，先看到要处理的 */
const ORDER: EditStatus[] = ['failed', 'stopped', 'running', 'review', 'queued', 'done', 'restored']
const sorted = (batch: EditBatch) => [...batch.rows].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status)).slice(0, limits.value[batch.id] || STEP)
/** 一批里的原因常常是同一个，合起来只说一次 */
const allReasons = (batch: EditBatch) => [...new Set(batch.rows.map((row) => row.error).filter(Boolean))]
const valuesText = (batch: EditBatch) => INFO_KEYS.map((key) => batch.rows[0].values?.[key]).filter(Boolean).join(' · ')
/** 对比图放第一个换成功的 */
const pairOf = (batch: EditBatch) => batch.rows.find((row) => row.beforeImage && row.afterImage && row.status !== 'failed')
function toggle(batch: EditBatch) {
  const next = new Set(opened.value)
  if (!next.delete(batch.id)) next.add(batch.id)
  opened.value = next
}
const openGoods = (row: EditRecordRow) => void router.push({ query: { item: row.id } })
</script>

<template>
  <div class="rec" data-testid="edit-records">
    <div v-if="batches?.length" class="rec__bar">
      <small>{{ k('hint') }}</small>
      <button v-if="reviewing" type="button" class="vg-btn vg-btn--sm" :disabled="Boolean(busy)" data-testid="rec-check" @click="check"><LoaderCircle v-if="busy === 'check'" :size="14" class="vg-spin" /><RefreshCcw v-else :size="14" /><PageQueue v-if="busy === 'check'" name="store-read" :cancel="false">{{ k('checking') }}</PageQueue><template v-else>{{ k('check') }}</template></button>
    </div>
    <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><span>{{ error }}</span></div>
    <div v-if="notice" class="vg-notice vg-notice--accent" role="status"><span>{{ notice }}</span></div>
    <div v-for="shop in verifyShops" :key="shop.shopKey" class="vg-notice vg-notice--warning rec__verify" role="alert" data-testid="rec-verify">
      <ShieldAlert :size="16" />
      <span>{{ k('verify', { shop: shop.name }) }}</span>
      <button v-if="isOwner()" type="button" class="vg-btn vg-btn--sm" @click="openVerify(shop.shopKey)"><ExternalLink :size="13" />{{ k('verifyOpen') }}</button>
      <button type="button" class="vg-btn vg-btn--sm" :disabled="Boolean(busy)" @click="check">{{ k('verifyDone') }}</button>
    </div>

    <article v-for="batch in batches" :key="batch.id" class="rec__item" data-testid="rec-batch">
      <header>
        <span v-if="!pairOf(batch)" class="rec__fan"><img v-for="row in fan(batch)" :key="row.id" :src="row.thumb" alt="" loading="lazy" @error="hideBroken" /><i v-if="!fan(batch).length"><History :size="18" /></i></span>
        <span class="rec__name"><b>{{ titleOf(batch) }}</b><small>{{ timeOf(batch.at) }}<template v-if="batch.shopNames.length">，{{ whereOf(batch) }}</template><template v-if="batch.rows.length === 1 && batch.rows[0].skus">，{{ changeOf(batch.rows[0], batch) }}</template><template v-if="valuesText(batch)">，{{ k('filled') }}{{ valuesText(batch) }}</template></small></span>
        <span class="vg-pill" :class="summary(batch).tone" data-testid="rec-status"><PageQueue v-if="working(batch) && !batch.counts.running && batch.kind !== 'images'" name="store-edit" :cancel="false">{{ summary(batch).text }}</PageQueue><template v-else>{{ summary(batch).text }}</template></span>
        <button v-if="working(batch) && batch.kind !== 'images'" type="button" class="vg-btn vg-btn--sm" :disabled="Boolean(busy) || !batch.counts.queued" data-testid="rec-stop" @click="stop(batch)"><Square :size="12" />{{ k('stop') }}</button>
        <button v-else-if="stuck(batch) && batch.kind !== 'images'" type="button" class="vg-btn vg-btn--sm" :disabled="Boolean(busy)" v-need="['products','editShopProducts']" data-testid="rec-retry" @click="retry(batch)"><RotateCcw :size="13" />{{ batch.counts.failed ? k('retry') : k('continue') }}</button>
        <button v-if="batch.canRestore && !working(batch)" type="button" class="vg-btn vg-btn--sm" :disabled="Boolean(busy)" v-need="['products','editShopProducts']" data-testid="rec-restore" @click="restore(batch)"><LoaderCircle v-if="busy === `restore:${batch.id}:`" :size="13" class="vg-spin" /><Undo2 v-else :size="13" />{{ k(`restore.${nameOf(batch)}`) }}</button>
      </header>

      <span v-if="working(batch)" class="rec__progress"><i :style="{ width: `${(finished(batch) / batch.rows.length) * 100}%` }" /></span>
      <p v-for="reason in allReasons(batch).slice(0, 2)" :key="reason" class="rec__reason">{{ reason }}</p>

      <p v-if="batch.rows.length === 1 && batch.rows[0].titles" class="rec__titles"><s>{{ batch.rows[0].titles.from }}</s><b>{{ batch.rows[0].titles.to }}</b></p>

      <p v-if="batch.rows.length === 1 && batch.rows[0].texts" class="rec__titles"><s>{{ oneLine(batch.rows[0].texts.from) || k('noText') }}</s><b>{{ oneLine(batch.rows[0].texts.to) || k('noText') }}</b></p>

      <div v-if="pairOf(batch)" class="rec__main">
        <span class="rec__pair"><img :src="pairOf(batch)!.beforeImage" :alt="k('before')" loading="lazy" @error="hideBroken" /><ArrowRight :size="16" /><img :src="pairOf(batch)!.afterImage" :alt="k('after')" loading="lazy" @error="hideBroken" /></span>
        <ImageEffect v-if="batch.effect" :effect="batch.effect" />
      </div>

      <button v-if="batch.rows.length > 1" type="button" class="rec__more" :aria-expanded="opened.has(batch.id)" data-testid="rec-more" @click="toggle(batch)"><ChevronDown :size="14" :class="{ 'is-open': opened.has(batch.id) }" />{{ k(opened.has(batch.id) ? 'less' : 'more', { count: countText(batch.rows.length, locale) }) }}</button>
      <ul v-if="batch.rows.length > 1 && opened.has(batch.id)">
        <li v-for="row in sorted(batch)" :key="row.id" data-testid="rec-row">
          <span v-if="row.beforeImage && row.afterImage" class="rec__pair is-small"><img :src="row.beforeImage" :alt="k('before')" loading="lazy" @error="hideBroken" /><ArrowRight :size="13" /><img :src="row.afterImage" :alt="k('after')" loading="lazy" @error="hideBroken" /></span>
          <img v-else-if="row.thumb" class="rec__thumb" :src="row.thumb" alt="" loading="lazy" @error="hideBroken" />
          <button type="button" class="rec__title" :title="row.title" @click="openGoods(row)"><small v-if="row.titles">{{ row.titles.from }}</small><b>{{ row.titles?.to || row.title }}</b><small v-if="row.texts">{{ oneLine(row.texts.to) || k('noText') }}</small><small v-if="row.error && allReasons(batch).length > 1">{{ row.error }}</small></button>
          <span v-if="row.skus" class="rec__change">{{ changeOf(row, batch) }}</span>
          <ImageEffect v-if="row.effect && row.effect.state !== 'waiting' && row.status !== 'restored'" :effect="row.effect" compact />
          <span class="vg-pill" :class="PILL[row.status]">{{ row.status === 'done' ? doneText(batch) : k(`status.${row.status}`) }}</span>
          <button v-if="batch.kind === 'images' && (row.status === 'done' || row.status === 'review')" type="button" class="vg-icon-btn" :disabled="Boolean(busy)" :title="k('restore.images')" :aria-label="k('restore.images')" @click="restore(batch, row)"><Undo2 :size="15" /></button>
        </li>
        <li v-if="batch.rows.length > (limits[batch.id] || STEP)" class="rec__next"><button type="button" class="vg-btn vg-btn--sm" @click="limits = { ...limits, [batch.id]: (limits[batch.id] || STEP) + 100 }">{{ k('showMore', { count: batch.rows.length - (limits[batch.id] || STEP) }) }}</button></li>
      </ul>
    </article>

    <div v-if="batches && !batches.length" class="vg-empty">
      <span class="vg-empty__icon"><History :size="22" /></span>
      <h3>{{ k('emptyTitle') }}</h3>
      <p>{{ k('empty') }}</p>
      <button type="button" class="vg-btn" @click="router.push({ query: {} })">{{ t('listing.goods.paneStore') }}</button>
    </div>
    <p v-else-if="!batches && !error" class="rec__loading"><LoaderCircle :size="16" class="vg-spin" /></p>
  </div>
</template>

<style scoped>
.rec__verify { align-items: center; }
.rec__verify > span { flex: 1; min-width: 200px; }
.rec { container: records / inline-size; display: flex; flex-direction: column; gap: 12px; }
.rec__bar { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 32px; }
.rec small { color: var(--theme-text-muted); font-size: 13px; }
.rec__item { display: flex; flex-direction: column; gap: 12px; padding: 16px 18px; overflow: hidden; border: 1px solid var(--theme-divider); border-radius: 12px; background: color-mix(in srgb, var(--theme-panel) 55%, var(--theme-root)); }
.rec__item header { display: flex; align-items: center; gap: 12px; }
.rec__fan { display: flex; flex: none; }
.rec__fan img, .rec__fan i { display: grid; place-items: center; width: 42px; height: 42px; border-radius: 8px; background: var(--theme-panel-soft); color: var(--theme-text-muted); object-fit: cover; box-shadow: 0 0 0 2px var(--theme-panel); }
.rec__fan img + img { margin-left: -14px; }
.rec__name { display: flex; flex: 1; flex-direction: column; gap: 2px; min-width: 0; }
.rec__name small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rec__name b { overflow: hidden; font-size: 14px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.rec__progress { display: block; height: 4px; overflow: hidden; border-radius: 8px; background: var(--theme-control-hover); }
.rec__progress i { display: block; height: 100%; border-radius: inherit; background: var(--theme-accent); transition: width .4s; }
.rec__reason { margin: 0; color: var(--theme-text-secondary); font-size: 13px; line-height: 1.6; }
.rec__reason::before { content: ''; display: inline-block; width: 6px; height: 6px; margin-right: 8px; border-radius: 50%; background: var(--km-warning); vertical-align: 2px; }
.rec__main { display: flex; align-items: center; gap: 24px; }
.rec__pair { display: flex; flex: none; align-items: center; gap: 10px; color: var(--theme-text-muted); }
.rec__pair img { width: 92px; height: 92px; border-radius: 8px; background: var(--theme-panel-soft); object-fit: cover; }
.rec__pair.is-small { gap: 6px; }
.rec__pair.is-small img, .rec__thumb { flex: none; width: 40px; height: 40px; border-radius: 6px; background: var(--theme-panel-soft); object-fit: cover; }
.rec__titles { display: flex; flex-direction: column; gap: 3px; margin: 0; font-size: 13px; line-height: 1.5; }
.rec__titles s { color: var(--theme-text-muted); text-decoration: none; }
.rec__titles b { font-weight: 400; }
.rec__more { display: flex; align-items: center; align-self: flex-start; gap: 6px; padding: 0; border: 0; background: none; color: var(--theme-text-secondary); font: inherit; font-size: 13px; cursor: pointer; }
.rec__more:hover { color: var(--theme-text); }
.rec__more svg { transition: transform .15s; }
.rec__more svg.is-open { transform: rotate(180deg); }
.rec ul { margin: 0 -18px -16px; padding: 4px 0; border-top: 1px solid var(--theme-divider); list-style: none; }
.rec li { display: flex; align-items: center; gap: 14px; min-height: 54px; padding: 6px 18px; }
.rec__title { display: flex; flex: 1; flex-direction: column; align-items: flex-start; gap: 1px; min-width: 120px; padding: 0; border: 0; background: none; color: var(--theme-text); font: inherit; font-size: 13px; text-align: left; cursor: pointer; }
.rec__title b, .rec__title small { max-width: 100%; overflow: hidden; font-weight: 400; text-overflow: ellipsis; white-space: nowrap; }
.rec__title:hover b { text-decoration: underline; text-underline-offset: 3px; }
.rec__change { flex: none; color: var(--theme-text-secondary); font-size: 13px; font-variant-numeric: tabular-nums; }
.rec .rec__next { justify-content: center; }
.rec__loading { display: grid; place-items: center; height: 160px; margin: 0; color: var(--theme-text-muted); }
@container records (max-width: 760px) { .rec__item header { flex-wrap: wrap; } .rec__main { flex-direction: column; align-items: flex-start; } .rec li { flex-wrap: wrap; } }
</style>
