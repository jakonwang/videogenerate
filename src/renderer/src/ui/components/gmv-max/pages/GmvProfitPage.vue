<script lang="ts">
// 利润与成本页（GMV MAX → 利润）。数据和操作都由 TiktokGmvMaxOptimizerView 通过 provide/inject 提供。
// 版式照 docs/mockups/gmv-profit-v1.html：4 张统计卡 → 店铺利润表 → 商品成本表；店铺默认成本在抽屉里填。
import { defineComponent } from "vue";
import { Upload, Download, Store, CircleDollarSign, Plus, Maximize2, ImageOff, Pencil, Trash2, TrendingUp, ShieldCheck, Package, AlertTriangle, Search, Info } from "lucide-vue-next";
import UiSkeleton from "../../UiSkeleton.vue";
import { useGmvWorkspace } from "./workspaceContext";

const STORE_TONES = ["var(--gpf-acc)", "var(--gpf-violet)", "var(--gpf-blue)", "var(--gpf-amber)", "var(--gpf-green)"];

export default defineComponent({
  name: "GmvProfitPage",
  components: { Upload, Download, Store, CircleDollarSign, Plus, Maximize2, ImageOff, Pencil, Trash2, TrendingUp, ShieldCheck, Package, AlertTriangle, Search, Info, UiSkeleton },
  setup() {
    const workspace = useGmvWorkspace();
    const w = workspace as any;
    /** 店铺头像：取名字前两个字母 */
    const storeInitials = (name: string) => String(name || "").replace(/[^\p{L}\p{N}]/gu, "").slice(0, 2).toUpperCase() || "—";
    const storeTone = (index: number) => STORE_TONES[index % STORE_TONES.length];
    /** 商品自己没填的字段，显示店铺默认成本里的数（标成兜底） */
    const costCell = (item: any, field: string, kind: "money" | "rate") => {
      const own = String(item?.[field] ?? "").trim();
      const fallback = String(w.storeCostDrafts.value?.[item.storeId]?.[field] ?? "").trim();
      const raw = own || fallback;
      if (!raw) return { text: "", inherited: false };
      return { text: kind === "money" ? w.formatCny(raw, item.storeId) : w.formatPercent(raw), inherited: !own };
    };
    const coverageTone = (percent: number) => (percent >= 95 ? "is-ok" : percent > 0 ? "is-warn" : "is-empty");
    return { ...workspace, storeInitials, storeTone, costCell, coverageTone };
  },
});
</script>

<template>
<section class="gmv-section gmv-profit-task-page gpf" data-testid="gmv-profit-page">
  <!-- 页头 -->
  <header class="gpf-head">
    <span class="gpf-head__icon"><CircleDollarSign /></span>
    <div class="gpf-head__copy">
      <h2>{{ t("gmvProfit.title") }}</h2>
      <p>{{ t("gmvProfit.subtitle") }}</p>
    </div>
    <div class="gpf-head__actions">
      <label :class="['gpf-btn', 'gpf-btn--ghost', { 'is-disabled': !!busyAction }]">
        <Upload />{{ t("gmvMaxAdvanced.actions.import") }}
        <input class="gmv-file" data-testid="gmv-import-product-costs" type="file" accept=".csv,text/csv" :disabled="!!busyAction" @change="importCosts" />
      </label>
      <button type="button" class="gpf-btn gpf-btn--ghost" :disabled="!!busyAction" @click="exportCosts"><Download />{{ t("gmvMaxAdvanced.actions.export") }}</button>
    </div>
  </header>

  <!-- 4 张统计卡 -->
  <UiSkeleton v-if="!dashboardReady" variant="kpis" :count="4" />
  <div v-else class="gpf-kpis">
    <article class="gpf-kpi" style="--c: var(--gpf-green)">
      <span class="gpf-kpi__icon"><TrendingUp /></span>
      <div class="gpf-kpi__body">
        <small>{{ t("gmvProfit.netProfit") }}</small>
        <strong :class="{ 'is-negative': profitKpis.profitNegative }">{{ profitKpis.profit }}<em v-if="profitKpis.profitHint">{{ profitKpis.profitHint }}</em></strong>
        <p>{{ profitKpis.profitAvailable ? t("gmvProfit.netProfitHint", { percent: profitKpis.coverageLabel }) : t("gmvProfit.netProfitBlocked") }}</p>
      </div>
    </article>
    <article class="gpf-kpi" style="--c: var(--gpf-acc)">
      <span class="gpf-kpi__icon"><ShieldCheck /></span>
      <div class="gpf-kpi__body">
        <small>{{ t("gmvProfit.coverage") }}</small>
        <strong>{{ profitKpis.coverageLabel }}<em>{{ t("gmvProfit.coverageTarget") }}</em></strong>
        <span class="gpf-bar"><i :style="{ width: `${Math.min(100, profitKpis.coverage)}%` }" /></span>
      </div>
    </article>
    <article class="gpf-kpi" style="--c: var(--gpf-blue)">
      <span class="gpf-kpi__icon"><Package /></span>
      <div class="gpf-kpi__body">
        <small>{{ t("gmvProfit.complete") }}</small>
        <strong>{{ profitKpis.complete.toLocaleString() }}<em>/ {{ profitKpis.total.toLocaleString() }}</em></strong>
        <p>{{ t("gmvProfit.completeHint", { total: profitKpis.total.toLocaleString() }) }}</p>
      </div>
    </article>
    <article class="gpf-kpi" style="--c: var(--gpf-amber)">
      <span class="gpf-kpi__icon"><AlertTriangle /></span>
      <div class="gpf-kpi__body">
        <small>{{ t("gmvProfit.missing") }}</small>
        <strong>{{ profitKpis.missing.toLocaleString() }}<em>{{ t("gmvProfit.missingUnit") }}</em></strong>
        <p>{{ profitKpis.missing ? t("gmvProfit.missingHint", { amount: profitKpis.missingSpend }) : t("gmvProfit.missingNone") }}</p>
      </div>
      <button v-if="profitKpis.missing" type="button" class="gpf-btn gpf-btn--sm" @click="setProductCostCompleteness('incomplete')">{{ t("gmvProfit.fill") }}</button>
    </article>
  </div>

  <!-- 各店铺利润 -->
  <section class="gpf-card" data-testid="gmv-store-profit-summary">
    <header class="gpf-card__head">
      <h3><Store />{{ t("gmvProfit.storesTitle") }}<small v-if="profitStoreRows[0]?.summary">{{ profitStoreRows[0].summary.startDate }} – {{ profitStoreRows[0].summary.endDate }}</small></h3>
      <span class="gpf-card__aside">{{ t("gmvProfit.storesHint") }}</span>
    </header>
    <UiSkeleton v-if="!dashboardReady" variant="list" :count="3" />
    <div v-else-if="!profitStoreRows.length" class="gpf-empty">{{ t("gmvProfit.noStores") }}</div>
    <div v-else class="gpf-table-wrap">
      <table class="gpf-table">
        <thead>
          <tr>
            <th>{{ t("gmvProfit.colStore") }}</th>
            <th class="is-num">{{ t("gmvProfit.colSpend") }}</th>
            <th class="is-num">ROI</th>
            <th class="is-num">{{ t("gmvProfit.colNetProfit") }}</th>
            <th class="is-num">{{ t("gmvProfit.colEfficiency") }}</th>
            <th class="is-num">{{ t("gmvProfit.colAtRisk") }}</th>
            <th>{{ t("gmvProfit.colCoverage") }}</th>
            <th>{{ t("gmvProfit.colDefaultCost") }}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, index) in profitStoreRows" :key="row.storeId">
            <td>
              <div class="gpf-store" :style="{ '--c': storeTone(index) }">
                <i>{{ storeInitials(row.storeName) }}</i>
                <div><b>{{ row.storeName }}</b><small>{{ storeCostDrafts[row.storeId]?.currency || "—" }}<template v-if="row.summary"> · {{ t("gmvProfit.fx", { percent: formatPercent(row.summary.exchangeRateCoveragePercent, true) }) }}</template></small></div>
              </div>
            </td>
            <td class="is-num">{{ row.summary ? formatCny(row.summary.spend, row.storeId) : "—" }}</td>
            <td class="is-num"><b>{{ row.summary && metricNumber(row.summary.spend) > 0 ? formatRoi(row.summary.roi) : "—" }}</b></td>
            <td class="is-num">
              <b v-if="row.summary?.profitEstimateAvailable" :class="metricNumber(row.summary.estimatedNetProfit) >= 0 ? 'is-positive' : 'is-negative'">{{ storeProfitValue(row.summary) }}</b>
              <span v-else-if="row.summary && metricNumber(row.summary.spend) > 0" class="gpf-gap">{{ t("gmvProfit.gap", { percent: `${Math.max(0, 95 - Math.round(row.summary.spendCoveragePercent))}%` }) }}</span>
              <span v-else class="gpf-muted">—</span>
            </td>
            <td class="is-num">{{ row.summary?.profitEstimateAvailable ? formatPercent(row.summary.capitalEfficiency) : "—" }}</td>
            <td class="is-num" :class="{ 'is-negative': row.summary && metricNumber(row.summary.atRiskSpend) > 0 }">{{ row.summary ? formatCny(row.summary.atRiskSpend, row.storeId) : "—" }}</td>
            <td>
              <div :class="['gpf-cov', coverageTone(row.summary?.spendCoveragePercent || 0)]">
                <span class="gpf-bar"><i :style="{ width: `${Math.min(100, row.summary?.spendCoveragePercent || 0)}%` }" /></span>
                <span>{{ formatPercent(row.summary?.spendCoveragePercent || 0, true) }}</span>
              </div>
            </td>
            <td><span :class="['gpf-pill', storeDefaultCostSet(row.storeId) ? 'is-ok' : 'is-warn']">{{ storeDefaultCostSet(row.storeId) ? t("gmvProfit.set") : t("gmvProfit.unset") }}</span></td>
            <td class="is-num">
              <button type="button" :class="['gpf-btn', 'gpf-btn--sm', { 'gpf-btn--ghost': storeDefaultCostSet(row.storeId) }]" :data-testid="`gmv-store-cost-${row.storeId}`" @click="openStore(row.storeId)">{{ storeDefaultCostSet(row.storeId) ? t("gmvProfit.editDefault") : t("gmvProfit.setupDefault") }}</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>

  <!-- 商品成本 -->
  <section class="gpf-card" data-testid="gmv-product-cost-page">
    <header class="gpf-card__head">
      <h3><Package />{{ t("gmvProfit.productsTitle") }}<small>{{ t("gmvProfit.productsCount", { count: productCostPage.total.toLocaleString() }) }}</small></h3>
      <button type="button" class="gpf-btn gpf-btn--primary gpf-btn--sm" data-testid="gmv-add-product-cost" @click="openProduct()"><Plus />{{ t("gmvMaxConsole.addProductCost") }}</button>
    </header>
    <div class="gpf-tools gmv-filter-panel--cost">
      <div class="gpf-chips" role="group" data-testid="gmv-product-cost-completeness">
        <button type="button" :class="['gpf-chip', { 'is-active': productCostCompleteness === 'all' }]" data-value="all" @click="setProductCostCompleteness('all')">{{ t("gmvProfit.chipAll") }} <b>{{ (productCostPage.summary.complete + productCostPage.summary.incomplete).toLocaleString() }}</b></button>
        <button type="button" :class="['gpf-chip', 'is-warn', { 'is-active': productCostCompleteness === 'incomplete' }]" data-value="incomplete" @click="setProductCostCompleteness('incomplete')">{{ t("gmvProfit.chipIncomplete") }} <b>{{ productCostPage.summary.incomplete.toLocaleString() }}</b></button>
        <button type="button" :class="['gpf-chip', { 'is-active': productCostCompleteness === 'complete' }]" data-value="complete" @click="setProductCostCompleteness('complete')">{{ t("gmvProfit.chipComplete") }} <b>{{ productCostPage.summary.complete.toLocaleString() }}</b></button>
      </div>
      <select v-model="productCostCampaign" class="gpf-select" @change="loadProductCostPage(1)">
        <option value="all">{{ t("gmvProfit.allCampaigns") }}</option>
        <option v-for="campaign in filteredCampaigns" :key="campaign.id" :value="campaign.id">{{ campaign.name }}</option>
      </select>
      <select v-model="productCostScope" class="gpf-select" @change="loadProductCostPage(1)">
        <option value="all">{{ t("gmvProfit.allScopes") }}</option>
        <option value="campaign">{{ t("gmvMaxCostData.campaignOverrides") }}</option>
        <option value="store_default">{{ t("gmvMaxCostData.storeDefaults") }}</option>
      </select>
      <label class="gpf-search">
        <Search />
        <input v-model="productCostSearch" :placeholder="t('gmvProfit.searchPlaceholder')" @keyup.enter="loadProductCostPage(1)" />
      </label>
    </div>
    <UiSkeleton v-if="productCostLoading && !productCostPage.items.length" variant="list" :count="6" media />
    <div v-else class="gpf-table-wrap">
      <table class="gpf-table gpf-table--products">
        <thead>
          <tr>
            <th><button class="gmv-sort-button" @click="toggleProductCostSort('productName')">{{ t("gmvProfit.colProduct") }}<small>{{ sortMark("productName", productCostSortBy, productCostSortDirection) }}</small></button></th>
            <th>{{ t("gmvProfit.colSource") }}</th>
            <th class="is-num"><button class="gmv-sort-button" @click="toggleProductCostSort('sellingPrice')">{{ t("gmvProfit.colPrice") }}<small>{{ sortMark("sellingPrice", productCostSortBy, productCostSortDirection) }}</small></button></th>
            <th class="is-num"><button class="gmv-sort-button" @click="toggleProductCostSort('purchaseCost')">{{ t("gmvProfit.colPurchase") }}<small>{{ sortMark("purchaseCost", productCostSortBy, productCostSortDirection) }}</small></button></th>
            <th class="is-num"><button class="gmv-sort-button" @click="toggleProductCostSort('platformCommissionRate')">{{ t("gmvProfit.colCommission") }}<small>{{ sortMark("platformCommissionRate", productCostSortBy, productCostSortDirection) }}</small></button></th>
            <th class="is-num"><button class="gmv-sort-button" @click="toggleProductCostSort('expectedReturnRate')">{{ t("gmvProfit.colReturns") }}<small>{{ sortMark("expectedReturnRate", productCostSortBy, productCostSortDirection) }}</small></button></th>
            <th>{{ t("gmvProfit.colMargin") }}</th>
            <th><button class="gmv-sort-button" @click="toggleProductCostSort('completeness')">{{ t("gmvProfit.colStatus") }}<small>{{ sortMark("completeness", productCostSortBy, productCostSortDirection) }}</small></button></th>
            <th class="is-num"><button class="gmv-sort-button" @click="toggleProductCostSort('spend')">{{ t("gmvProfit.colRangeSpend") }}<small>{{ sortMark("spend", productCostSortBy, productCostSortDirection) }}</small></button></th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in productCostPage.items" :key="item.id">
            <td>
              <div class="gpf-product gmv-product-identity--cost">
                <button v-if="item.imageUrl" class="gmv-product-thumb" type="button" :title="t('gmvMaxProductImage.open')" @click="openProductImage(item)">
                  <img :src="item.imageUrl" :alt="item.productName || item.productId" loading="lazy" decoding="async" @error="clearProductImage(item)" /><span><Maximize2 /></span>
                </button>
                <div v-else class="gmv-product-thumb is-placeholder"><ImageOff /></div>
                <div class="gpf-product__copy">
                  <b :title="item.productName || item.productId">{{ item.productName || item.productId }}</b>
                  <small>{{ uniqueStores.find((store) => store.storeId === item.storeId)?.storeName || item.storeId }} · {{ item.productId }}</small>
                </div>
              </div>
            </td>
            <td><span :class="['gpf-pill', item.campaignId ? 'is-blue' : 'is-plain']" :title="item.campaignId ? campaignName(item.campaignId) : ''">{{ item.campaignId ? campaignName(item.campaignId) : t("gmvMaxCostScope.storeDefault") }}</span></td>
            <td class="is-num"><span :title="t('gmvMaxSku.actualPrice')">{{ actualSellingPriceLabel(item) }}</span></td>
            <td v-for="field in [['purchaseCost', 'money'], ['platformCommissionRate', 'rate'], ['expectedReturnRate', 'rate']]" :key="field[0]" class="is-num">
              <template v-for="cell in [costCell(item, field[0], field[1] as 'money' | 'rate')]" :key="field[0]">
                <span v-if="cell.text" :class="{ 'gpf-inherited': cell.inherited }" :title="cell.inherited ? t('gmvMaxCostScope.storeDefault') : ''">{{ cell.text }}</span>
                <span v-else class="gpf-missing">{{ t("gmvProfit.notFilled") }}</span>
              </template>
            </td>
            <td>
              <div v-if="item.marginRate !== undefined" class="gpf-margin">
                <span class="gpf-bar"><i :style="{ width: `${Math.max(0, Math.min(100, item.marginRate * 100))}%` }" /></span>
                <b :class="item.marginRate >= 0 ? 'is-positive' : 'is-negative'">{{ formatPercent(item.marginRate) }}</b>
              </div>
              <span v-else class="gpf-muted">{{ t("gmvProfit.noMargin") }}</span>
            </td>
            <td><span :class="['gpf-pill', productCostComplete(item) ? 'is-ok' : 'is-warn']">{{ productCostComplete(item) ? t("gmvProfit.statusComplete") : t("gmvProfit.statusMissing") }}</span></td>
            <td class="is-num"><b v-if="item.spend">{{ formatCny(item.spend, item.storeId) }}</b><span v-else class="gpf-muted">—</span></td>
            <td>
              <div class="gpf-row-actions">
                <button v-if="!productCostComplete(item)" type="button" class="gpf-btn gpf-btn--primary gpf-btn--sm" @click="openProduct(item)"><Pencil />{{ t("gmvProfit.fillCost") }}</button>
                <button v-else type="button" class="gpf-btn gpf-btn--ghost gpf-btn--sm" @click="openProduct(item)"><Pencil />{{ t("gmvProfit.edit") }}</button>
                <button type="button" class="gpf-icon-btn" :title="t('gmvMax.actions.delete')" @click="removeProduct(item)"><Trash2 /></button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
      <div v-if="!productCostPage.items.length" class="gpf-empty">{{ t("gmvMaxCostData.empty") }}</div>
    </div>
    <footer class="gpf-foot">
      <span>{{ t("gmvMaxData.pageSummary", { current: productCostPage.page, total: Math.max(1, Math.ceil(productCostPage.total / productCostPage.pageSize)), count: productCostPage.total }) }}</span>
      <div class="gpf-foot__right">
        <select v-model.number="productCostPage.pageSize" class="gpf-select gpf-select--sm" @change="loadProductCostPage(1)">
          <option :value="10">10</option><option :value="25">25</option><option :value="50">50</option><option :value="100">100</option>
        </select>
        <button type="button" class="gpf-btn gpf-btn--ghost gpf-btn--sm" :disabled="productCostPage.page <= 1 || productCostLoading" @click="loadProductCostPage(productCostPage.page - 1)">{{ t("gmvMaxData.previous") }}</button>
        <button type="button" class="gpf-btn gpf-btn--ghost gpf-btn--sm" :disabled="productCostPage.page >= Math.ceil(productCostPage.total / productCostPage.pageSize) || productCostLoading" @click="loadProductCostPage(productCostPage.page + 1)">{{ t("gmvMaxData.next") }}</button>
      </div>
    </footer>
  </section>

  <p class="gpf-note"><Info />{{ t("gmvProfit.note") }}</p>
</section>
</template>

<style scoped>
/* 色值全部来自 design-system/themes.css 的主题变量；彩色只做点缀 */
.gpf {
  --gpf-acc: var(--theme-accent);
  --gpf-green: #1fdcab;
  --gpf-blue: #60a5fa;
  --gpf-amber: #fbbf24;
  --gpf-red: #f87171;
  --gpf-violet: #a78bfa;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.gpf svg { width: 16px; height: 16px; flex: none; }
.is-positive { color: var(--gpf-green); }
.is-negative { color: var(--gpf-red); }

/* 页头 */
.gpf-head { display: flex; align-items: center; gap: 14px; }
.gpf-head__icon { width: 46px; height: 46px; border-radius: 13px; display: grid; place-items: center; color: #fff; background: linear-gradient(145deg, #19dcae, #0b8f72); box-shadow: 0 8px 24px -8px color-mix(in srgb, var(--gpf-acc) 45%, transparent); }
.gpf-head__icon svg { width: 22px; height: 22px; }
.gpf-head__copy h2 { margin: 0; font-size: 21px; font-weight: 800; color: var(--theme-text); }
.gpf-head__copy p { margin: 2px 0 0; font-size: 13px; color: var(--theme-text-muted); }
.gpf-head__actions { margin-left: auto; display: flex; gap: 8px; }

/* 按钮 */
.gpf-btn { position: relative; display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 34px; padding: 0 14px; border-radius: 9px; border: 1px solid var(--theme-border-control); background: var(--theme-panel-soft); color: var(--theme-text); font: inherit; font-size: 13px; font-weight: 600; white-space: nowrap; cursor: pointer; }
.gpf-btn:hover:not(:disabled) { background: var(--theme-control-hover); }
.gpf-btn:disabled, .gpf-btn.is-disabled { opacity: 0.5; cursor: default; }
.gpf-btn--ghost { background: transparent; }
.gpf-btn--primary { border-color: transparent; color: #fff; background: linear-gradient(135deg, #19dcae, #0ea888); box-shadow: 0 6px 20px -8px color-mix(in srgb, var(--gpf-acc) 45%, transparent); }
.gpf-btn--primary:hover:not(:disabled) { background: linear-gradient(135deg, #1fe6b6, #10b592); }
.gpf-btn--sm { height: 28px; padding: 0 10px; font-size: 12.5px; border-radius: 8px; }
.gpf-btn--sm svg { width: 14px; height: 14px; }
.gpf-btn .gmv-file { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
.gpf-icon-btn { width: 28px; height: 28px; border-radius: 8px; display: grid; place-items: center; border: 1px solid transparent; background: transparent; color: var(--theme-text-muted); cursor: pointer; }
.gpf-icon-btn:hover { border-color: var(--theme-border-control); color: var(--gpf-red); }
.gpf-icon-btn svg { width: 15px; height: 15px; }

/* 统计卡 */
.gpf-kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }
.gpf-kpi { position: relative; display: flex; align-items: flex-start; gap: 14px; padding: 16px 18px; border-radius: 16px; border: 1px solid var(--theme-border); background: linear-gradient(180deg, color-mix(in srgb, var(--theme-panel-soft) 55%, transparent), var(--theme-panel)); overflow: hidden; }
.gpf-kpi::before { content: ""; position: absolute; inset: 0 0 auto; height: 2px; background: var(--c); opacity: 0.85; }
.gpf-kpi__icon { width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center; flex: none; color: var(--c); background: color-mix(in srgb, var(--c) 15%, transparent); border: 1px solid color-mix(in srgb, var(--c) 35%, transparent); }
.gpf-kpi__icon svg { width: 20px; height: 20px; }
.gpf-kpi__body { flex: 1; min-width: 0; }
.gpf-kpi__body small { display: block; font-size: 12.5px; color: var(--theme-text-muted); }
.gpf-kpi__body strong { display: block; margin-top: 2px; font-size: 25px; font-weight: 800; line-height: 1.25; color: var(--theme-text); font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.gpf-kpi__body strong.is-negative { color: var(--gpf-red); }
.gpf-kpi__body strong em { margin-left: 5px; font-style: normal; font-size: 13px; font-weight: 600; color: var(--theme-text-muted); }
.gpf-kpi__body p { margin: 4px 0 0; font-size: 12px; color: var(--theme-text-muted); }
.gpf-kpi__body .gpf-bar { margin-top: 9px; }
.gpf-kpi > .gpf-btn { align-self: center; }

/* 进度条 */
.gpf-bar { display: block; height: 6px; border-radius: 3px; background: var(--theme-input); overflow: hidden; }
.gpf-bar i { display: block; height: 100%; border-radius: 3px; background: linear-gradient(90deg, var(--c, var(--gpf-acc)), color-mix(in srgb, var(--c, var(--gpf-acc)) 60%, #fff)); }

/* 卡片 */
.gpf-card { border-radius: 16px; border: 1px solid var(--theme-border); background: linear-gradient(180deg, color-mix(in srgb, var(--theme-panel-soft) 55%, transparent), var(--theme-panel)); overflow: hidden; }
.gpf-card__head { display: flex; align-items: center; gap: 10px; padding: 14px 18px; border-bottom: 1px solid var(--theme-divider); }
.gpf-card__head h3 { margin: 0; display: flex; align-items: center; gap: 8px; font-size: 15.5px; font-weight: 700; color: var(--theme-text); }
.gpf-card__head h3 svg { color: var(--gpf-acc); }
.gpf-card__head h3 small { font-size: 12.5px; font-weight: 400; color: var(--theme-text-muted); }
.gpf-card__head > :last-child:not(h3) { margin-left: auto; }
.gpf-card__aside { font-size: 12.5px; color: var(--theme-text-muted); }
.gpf-card :deep(.ui-skel) { padding: 14px 18px; }
.gpf-empty { padding: 32px 18px; text-align: center; font-size: 13px; color: var(--theme-text-muted); }

/* 表格：表头色带 + 对齐的列 */
.gpf-table-wrap { overflow-x: auto; }
.gpf-table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.gpf-table th { padding: 9px 14px; text-align: left; font-size: 12px; font-weight: 700; color: var(--theme-text-secondary); white-space: nowrap; background: linear-gradient(90deg, color-mix(in srgb, var(--gpf-acc) 12%, transparent), color-mix(in srgb, var(--gpf-acc) 3%, transparent)); border-bottom: 1px solid var(--theme-divider); }
.gpf-table td { padding: 12px 14px; font-size: 13.5px; color: var(--theme-text); white-space: nowrap; border-bottom: 1px solid var(--theme-divider); }
.gpf-table tbody tr:last-child td { border-bottom: 0; }
.gpf-table tbody tr:hover { background: color-mix(in srgb, var(--gpf-acc) 4%, transparent); }
.gpf-table .is-num { text-align: right; }
.gpf-table th .gmv-sort-button { display: inline-flex; align-items: center; gap: 4px; padding: 0; border: 0; background: none; color: inherit; font: inherit; cursor: pointer; }
.gpf-table th .gmv-sort-button small { color: var(--gpf-acc); font-size: 11px; }
.gpf-table b { font-weight: 700; }
.gpf-muted { color: var(--theme-text-muted); }
.gpf-gap { font-size: 12.5px; font-weight: 600; color: var(--gpf-amber); }
.gpf-missing { font-size: 12.5px; color: var(--gpf-amber); }
.gpf-inherited { color: var(--theme-text-muted); border-bottom: 1px dashed var(--theme-border-control); }

.gpf-store { display: flex; align-items: center; gap: 10px; }
.gpf-store i { width: 34px; height: 34px; border-radius: 10px; display: grid; place-items: center; flex: none; font-style: normal; font-size: 12.5px; font-weight: 800; color: var(--c); background: color-mix(in srgb, var(--c) 14%, transparent); border: 1px solid color-mix(in srgb, var(--c) 32%, transparent); }
.gpf-store b { display: block; font-size: 14px; }
.gpf-store small { display: block; font-size: 11.5px; color: var(--theme-text-muted); }

.gpf-cov { display: flex; align-items: center; gap: 8px; min-width: 140px; }
.gpf-cov .gpf-bar { flex: 1; }
.gpf-cov > span:last-child { width: 46px; text-align: right; font-size: 12.5px; }
.gpf-cov.is-ok { --c: var(--gpf-acc); }
.gpf-cov.is-warn { --c: var(--gpf-amber); }
.gpf-cov.is-empty { --c: var(--theme-border-control); }

.gpf-pill { display: inline-flex; align-items: center; gap: 5px; max-width: 180px; height: 22px; padding: 0 8px; border-radius: 6px; font-size: 12px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gpf-pill::before { content: ""; width: 6px; height: 6px; flex: none; border-radius: 50%; background: currentColor; }
.gpf-pill.is-ok { color: var(--gpf-green); background: color-mix(in srgb, var(--gpf-green) 13%, transparent); }
.gpf-pill.is-warn { color: var(--gpf-amber); background: color-mix(in srgb, var(--gpf-amber) 13%, transparent); }
.gpf-pill.is-blue { color: var(--gpf-blue); background: color-mix(in srgb, var(--gpf-blue) 13%, transparent); }
.gpf-pill.is-plain { color: var(--theme-text-muted); background: var(--theme-panel-soft); }
.gpf-pill.is-plain::before { display: none; }

/* 筛选行 */
.gpf-tools { display: flex; align-items: center; gap: 10px; padding: 12px 18px; border-bottom: 1px solid var(--theme-divider); flex-wrap: wrap; }
.gpf-chips { display: flex; gap: 6px; }
.gpf-chip { height: 30px; padding: 0 12px; border-radius: 999px; border: 1px solid var(--theme-border-control); background: transparent; color: var(--theme-text-muted); font: inherit; font-size: 12.5px; display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
.gpf-chip b { color: var(--theme-text-secondary); font-weight: 700; font-variant-numeric: tabular-nums; }
.gpf-chip.is-warn b { color: var(--gpf-amber); }
.gpf-chip.is-active { border-color: color-mix(in srgb, var(--gpf-acc) 55%, transparent); background: color-mix(in srgb, var(--gpf-acc) 12%, transparent); color: var(--theme-control-selected-text); font-weight: 600; }
.gpf-chip.is-active b { color: var(--theme-control-selected-text); }
.gpf-select { height: 30px; max-width: 220px; padding: 0 10px; border-radius: 9px; border: 1px solid var(--theme-border-control); background: var(--theme-input); color: var(--theme-text-secondary); font: inherit; font-size: 12.5px; }
.gpf-select--sm { height: 28px; }
.gpf-search { margin-left: auto; flex: 0 1 300px; height: 32px; display: flex; align-items: center; gap: 8px; padding: 0 10px; border-radius: 9px; border: 1px solid var(--theme-border-control); background: var(--theme-input); color: var(--theme-text-muted); }
.gpf-search input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--theme-text); font: inherit; font-size: 13px; }

/* 商品列 */
.gpf-product { display: flex; align-items: center; gap: 10px; max-width: 360px; }
.gpf-product :deep(.gmv-product-thumb) { width: 40px; height: 40px; flex: none; border-radius: 9px; }
.gpf-product__copy { min-width: 0; }
.gpf-product__copy b { display: block; font-size: 13.5px; overflow: hidden; text-overflow: ellipsis; }
.gpf-product__copy small { display: block; font-size: 11.5px; color: var(--theme-text-muted); overflow: hidden; text-overflow: ellipsis; }
.gpf-margin { display: flex; align-items: center; gap: 8px; --c: var(--gpf-green); }
.gpf-margin .gpf-bar { width: 64px; }
.gpf-row-actions { display: flex; align-items: center; justify-content: flex-end; gap: 6px; }

.gpf-foot { display: flex; align-items: center; gap: 10px; padding: 10px 18px; border-top: 1px solid var(--theme-divider); font-size: 12.5px; color: var(--theme-text-muted); }
.gpf-foot__right { margin-left: auto; display: flex; align-items: center; gap: 6px; }

.gpf-note { display: flex; align-items: center; gap: 8px; margin: 0; padding: 0 4px; font-size: 12.5px; color: var(--theme-text-muted); }
.gpf-note svg { color: var(--gpf-acc); }

@media (max-width: 1280px) {
  .gpf-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
