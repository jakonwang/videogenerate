<script lang="ts">
// growth page of the GMV MAX workspace. State and handlers come from TiktokGmvMaxOptimizerView via provide/inject.
import { computed, defineComponent } from "vue";
import { vNeed } from "@/lib/teamNeed";
import GmvKpiStrip, { type GmvKpi } from "../GmvKpiStrip.vue";
import { Filter, ChevronDown, Maximize2, ImageOff, ArrowRightLeft, Check, Layers, ListFilter, Search, X } from "lucide-vue-next";
import { ut } from "@/lib/uiText";
import KmFold from "../../km/KmFold.vue";
import KmPager from "../../km/KmPager.vue";
import KmStatusFilter, { type KmStatus } from "../../km/KmStatusFilter.vue";
import { PRODUCT_STATES, type ProductInsight } from "@/ui/views/TiktokGmvMaxOptimizerView.helpers";
import { useGmvWorkspace } from "./workspaceContext";

const STATE_TONE: Record<ProductInsight["state"], string> = {
  scale_ready: "success", winner: "success", stable: "info", testing: "info", cold_start: "neutral", declining: "warning", losing: "danger", blocked: "warning",
};
const STATE_FILTER_TONE: Record<ProductInsight["state"], KmStatus["tone"]> = {
  scale_ready: "done", winner: "done", stable: "running", testing: "running", cold_start: "paused", declining: "pending", losing: "error", blocked: "pending",
};

export default defineComponent({
  name: "GmvProductsPage",
  directives: { need: vNeed },
  components: { Filter, ChevronDown, Maximize2, ImageOff, ArrowRightLeft, Check, ListFilter, Search, GmvKpiStrip, KmFold, KmPager, KmStatusFilter, X },
  setup() {
    const ws = useGmvWorkspace();
    /** 顶部指标卡：当前时间范围、当前筛选下全部商品的合计（金额按第一个店铺的币种显示） */
    const productKpis = computed<GmvKpi[]>(() => {
      const page = ws.productPage.value as { total: number; summary: { spend: number; revenue: number; orders: number; roi: number } };
      const store = ws.selectedStore.value !== "all" ? ws.selectedStore.value : ws.uniqueStores.value[0]?.storeId;
      const label = (key: string) => ws.t(`gmvV2.compare.${key}`);
      return [
        { key: "products", label: label("products"), value: ws.formatInteger(page.total) },
        { key: "spend", label: label("spend"), value: ws.formatCny(page.summary.spend, store), sub: ws.formatCnyHint(page.summary.spend, store) },
        { key: "gmv", label: label("gmv"), value: ws.formatCny(page.summary.revenue, store), sub: ws.formatCnyHint(page.summary.revenue, store) },
        { key: "roi", label: label("roi"), value: page.summary.spend > 0 ? ws.formatRoi(page.summary.roi) : "—" },
        { key: "orders", label: label("orders"), value: ws.formatInteger(page.summary.orders) },
      ];
    });
    const stateItems = computed<KmStatus[]>(() => {
      const counts = ws.productStateCounts.value as Record<string, number>;
      return [
        { key: "all", label: ws.t("gmvMaxConsole.status.all"), count: counts.all },
        ...PRODUCT_STATES.map((state) => ({ key: state, label: ws.t(`gmvMaxProductLab.states.${state}`), count: counts[state], tone: STATE_FILTER_TONE[state] })),
      ];
    });
    function setState(state: string) {
      ws.productState.value = state;
      void ws.loadProductPage(1);
    }
    const moreFilterCount = computed(
      () =>
        [ws.productCampaign.value !== "all", ws.productAllocation.value !== "all", ws.selectedType.value !== "all"].filter(Boolean).length +
        [ws.minProductSpend.value, ws.minProductOrders.value, ws.minProductRoi.value, ws.minProductScore.value].filter((value) => Number(value) > 0).length,
    );
    function setPageSize(size: number) {
      ws.productPage.value.pageSize = size;
      void ws.loadProductPage(1);
    }
    const seriesNames = (item: ProductInsight) =>
      item.promotionSeries?.length ? item.promotionSeries.map((series) => series.campaignName) : [ws.campaignName(item.campaignId)];
    const storeName = (id: string) => (ws.uniqueStores.value as Array<{ storeId: string; storeName: string }>).find((store) => store.storeId === id)?.storeName || id;
    /** 鼠标停在商品上看全：商品名、编号、类目、所有推广系列、店铺 */
    const productTitle = (item: ProductInsight) =>
      [item.productName, `${item.productId} · ${item.categoryName || ws.t("gmvMaxCostData.uncategorized")}`, seriesNames(item).join(" / "), storeName(item.storeId)].filter(Boolean).join("\n");
    return { ...ws, ut, Layers, STATE_TONE, productKpis, stateItems, setState, moreFilterCount, setPageSize, seriesNames, storeName, productTitle };
  },
});
</script>

<template>
<section
  class="gmv-section"
  data-testid="gmv-growth-workspace"
>
  <GmvKpiStrip class="gmv-page-kpis" :items="productKpis" :compare="false" data-testid="gmv-product-kpis" />
  <KmStatusFilter class="vg-scope" :model-value="productState" :items="stateItems" data-testid="gmv-product-states" @update:model-value="setState" />
  <section class="vg-scope vg-card gmv-listcard" data-testid="gmv-product-lab">
    <header class="gmv-listcard__head">
      <h2 class="vg-card__title">{{ ut("k_lay_ads_all_products") }}</h2>
      <span class="vg-toolbar__spacer"></span>
      <button v-if="filtersActive || moreFilterCount" type="button" class="vg-btn vg-btn--sm vg-btn--ghost" data-testid="gmv-clear-filters" @click="clearFilters">{{ t("gmvV2.filters.clear") }}</button>
      <label class="gmv-am__search">
        <Search />
        <input v-model="searchText" data-testid="gmv-global-search" :placeholder="ut('k_lay_ads_search_product')" @keydown.enter="loadProductPage(1)" />
      </label>
      <details class="gmv-dfilter" data-testid="gmv-product-filters">
        <summary :title="t('gmvMaxTaskUi.details.productFiltersHint')">
          <ListFilter class="gmv-icon" /><span>{{ ut("k_lay_ads_more_filters") }}</span><b v-if="moreFilterCount" class="gmv-am__count">{{ moreFilterCount }}</b><ChevronDown class="gmv-icon" />
        </summary>
        <div class="gmv-filter-panel gmv-filter-panel--product">
          <!-- 类型只影响推广系列下拉和下面的高级分析，商品表本身不分类型 -->
          <select :value="selectedType" data-testid="gmv-type-filter" :aria-label="t('gmvV2.filters.type')" @change="setTypeFilter(($event.target as HTMLSelectElement).value)">
            <option v-for="type in ['all', 'PRODUCT', 'LIVE']" :key="type" :value="type">{{ type === "all" ? t("gmvMaxConsole.allTypes") : t(`gmvMax.types.${type.toLowerCase()}`) }}</option>
          </select>
          <select v-model="productCampaign" @change="loadProductPage(1)">
            <option value="all">{{ t("gmvMaxData.allCampaigns") }}</option>
            <option v-for="campaign in filteredCampaigns" :key="campaign.id" :value="campaign.id">{{ campaign.name }}</option>
          </select>
          <select v-model="productAllocation" @change="loadProductPage(1)">
            <option value="all">{{ t("gmvMaxProductData.allAllocations") }}</option>
            <option v-for="state in ['starved', 'balanced', 'overfunded', 'blocked']" :key="state" :value="state">{{ t(`gmvMaxProductLab.allocationStates.${state}`) }}</option>
          </select>
          <input v-model.number="minProductSpend" type="number" min="0" :disabled="moneyFilterDisabled()" :placeholder="`${t('gmvMaxData.minSpend')} (${t('gmvMaxCurrency.cnyUnit')})`" />
          <input v-model.number="minProductOrders" type="number" min="0" :placeholder="t('gmvMaxData.minOrders')" />
          <input v-model.number="minProductRoi" type="number" min="0" step="0.01" :placeholder="t('gmvMaxData.minRoi')" />
          <input v-model.number="minProductScore" type="number" min="0" max="100" :placeholder="t('gmvMaxProductData.minScore')" />
          <button class="gmv-button gmv-button--secondary" :disabled="productLoading" @click="loadProductPage(1)"><Filter class="gmv-icon" />{{ t("gmvMaxData.applyMetrics") }}</button>
        </div>
      </details>
    </header>
    <div class="gmv-listcard__scroll" :aria-busy="productLoading">
      <table class="gmv-dtable">
        <thead>
          <tr>
            <th><button class="gmv-sort-button" @click="toggleProductSort('productName')">{{ ut("k_lay_ads_col_product") }}<small>{{ sortMark("productName", productSortBy, productSortDirection) }}</small></button></th>
            <th class="is-num"><button class="gmv-sort-button" @click="toggleProductSort('sellingPrice')">{{ t("gmvMaxCostData.price") }}<small>{{ sortMark("sellingPrice", productSortBy, productSortDirection) }}</small></button> / <button class="gmv-sort-button" @click="toggleProductSort('inventory')">{{ t("gmvMaxCostData.inventory") }}<small>{{ sortMark("inventory", productSortBy, productSortDirection) }}</small></button></th>
            <th>{{ ut("k_lay_ads_col_state") }}</th>
            <th class="is-num"><button class="gmv-sort-button" @click="toggleProductSort('score')">{{ ut("k_lay_ads_col_score") }}<small>{{ sortMark("score", productSortBy, productSortDirection) }}</small></button></th>
            <th class="is-num"><button class="gmv-sort-button" @click="toggleProductSort('spend')">{{ t("gmvMaxConsole.spend") }}<small>{{ sortMark("spend", productSortBy, productSortDirection) }}</small></button> / <button class="gmv-sort-button" @click="toggleProductSort('grossRevenue')">{{ ut("k_lay_ads_col_sales") }}<small>{{ sortMark("grossRevenue", productSortBy, productSortDirection) }}</small></button></th>
            <th class="is-num"><button class="gmv-sort-button" @click="toggleProductSort('roi')">ROI<small>{{ sortMark("roi", productSortBy, productSortDirection) }}</small></button> / {{ ut("k_lay_ads_col_even") }}</th>
            <th class="is-num"><button class="gmv-sort-button" @click="toggleProductSort('estimatedProfit')">{{ t("gmvMaxProductLab.profit") }}<small>{{ sortMark("estimatedProfit", productSortBy, productSortDirection) }}</small></button></th>
            <th><button class="gmv-sort-button" @click="toggleProductSort('spendShare')">{{ ut("k_lay_ads_col_flow") }}<small>{{ sortMark("spendShare", productSortBy, productSortDirection) }}</small></button> / <button class="gmv-sort-button" @click="toggleProductSort('creativeCount')">{{ ut("k_lay_ads_col_creative") }}<small>{{ sortMark("creativeCount", productSortBy, productSortDirection) }}</small></button></th>
            <th>{{ t("gmvMaxProductLab.nextAction") }}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in filteredProductInsights" :key="item.id">
            <td>
              <div class="gmv-product-identity" :title="productTitle(item)">
                <button v-if="item.imageUrl" class="gmv-product-thumb" type="button" :title="t('gmvMaxProductImage.open')" @click="openProductImage(item)">
                  <img :src="item.imageUrl" :alt="item.productName || item.productId" loading="lazy" decoding="async" @error="clearProductImage(item)" /><span><Maximize2 /></span>
                </button>
                <div v-else class="gmv-product-thumb is-placeholder"><ImageOff /></div>
                <div>
                  <strong>{{ item.productName || item.productId }}</strong>
                  <small>{{ seriesNames(item)[0] }}<template v-if="seriesNames(item).length > 1"> {{ t("gmvV2.table.moreCampaigns", { count: seriesNames(item).length - 1 }) }}</template> · {{ storeName(item.storeId) }}</small>
                </div>
              </div>
            </td>
            <td class="is-num">
              <strong :title="t('gmvMaxSku.actualPrice')">{{ actualSellingPriceLabel(item) }}</strong>
              <small :title="structuredValueLabel(item.gmvMaxAdsStatus || item.catalogStatus)">{{ t("gmvMaxCostData.inventory") }} {{ item.inventory || "-" }} · {{ formatInteger(item.skuCount || 0) }} SKU</small>
            </td>
            <td>
              <span class="km-tag" :class="STATE_TONE[item.state]">{{ t(`gmvMaxProductLab.states.${item.state}`) }}</span>
              <small v-if="item.protected">{{ t("gmvMaxProductLab.protected") }}</small>
            </td>
            <td class="is-num">{{ item.score }}</td>
            <td class="is-num">
              <strong>{{ formatCny(item.spend, item.storeId) }} / {{ formatCny(item.grossRevenue, item.storeId) }}</strong>
              <small>{{ formatInteger(item.orders) }} {{ t("gmvMax.fields.orders") }}</small>
            </td>
            <td class="is-num">
              <strong>{{ formatRoi(item.roi) }}</strong>
              <small>{{ ut("k_lay_ads_even", [formatRoi(item.profitFloor)]) }} · <em :class="metricNumber(item.roiTrendPercent) >= 0 ? 'gmv-up' : 'gmv-down'" :title="t('gmvMaxLearning.trend')">{{ formatPercent(item.roiTrendPercent, true) }}</em></small>
            </td>
            <td class="is-num"><span :class="{ 'gmv-loss': item.profitEstimateAvailable && metricNumber(item.estimatedProfit) < 0 }">{{ item.profitEstimateAvailable ? formatCny(item.estimatedProfit, item.storeId) : "—" }}</span></td>
            <td :title="ut('k_lay_ads_share', [formatPercent(item.spendShare), formatPercent(item.revenueShare)])">
              {{ t(`gmvMaxProductLab.allocationStates.${item.allocationState}`) }}
              <small>{{ ut("k_lay_ads_creatives", [item.creativeCount, item.daysObserved]) }}</small>
            </td>
            <td class="gmv-next">
              <strong>{{ t(`gmvMaxProductLab.actions.${item.recommendedAction}`) }}</strong>
              <small :title="item.signals.map((signal) => t(`gmvMaxProductLab.signals.${signal}`)).join(' / ')">{{ item.signals.slice(0, 2).map((signal) => t(`gmvMaxProductLab.signals.${signal}`)).join(" / ") }}</small>
            </td>
            <td><button class="gmv-button gmv-button--secondary" @click="openProductInsight(item)">{{ t("gmvMaxConsole.configure") }}</button></td>
          </tr>
        </tbody>
      </table>
      <div v-if="productLoading && !productPage.items.length" class="gmv-empty gmv-empty--small">{{ t("gmvMaxData.loadingPage") }}</div>
      <div v-else-if="!filteredProductInsights.length" class="gmv-empty gmv-empty--small">{{ t("gmvMaxProductLab.empty") }}</div>
    </div>
    <KmPager :page="productPage.page" :total="productPage.total" :page-size="productPage.pageSize" :sizes="[10, 25, 50, 100]" @update:page="loadProductPage" @update:page-size="setPageSize" />
  </section>
  <KmFold :title="ut('k_lay_ads_advanced')" :desc="ut('k_lay_ads_advanced_desc')" :icon="Layers" testid="gmv-product-advanced">
  <div class="gmv-foldsecs">
  <section
    class="gmv-foldsec"
    data-testid="gmv-strategy-calibrations"
  >
    <div class="gmv-panel__heading">
      <div>
        <h2>{{ t("gmvMaxCalibration.title") }}</h2>
        <p>{{ t("gmvMaxCalibration.subtitle") }}</p>
      </div>
      <span class="gmv-status is-blue"
        >{{ activeCalibrations.length }}
        {{ t("gmvMaxCalibration.active") }}</span
      >
    </div>
    <div class="gmv-table-wrap">
      <table class="gmv-table gmv-table--calibration">
        <thead>
          <tr>
            <th>{{ t("gmvMax.fields.campaign") }}</th>
            <th>{{ t("gmvMax.fields.action") }}</th>
            <th>{{ t("gmvMaxCalibration.source") }}</th>
            <th>{{ t("gmvMaxCalibration.samples") }}</th>
            <th>{{ t("gmvMaxCalibration.winRate") }}</th>
            <th>{{ t("gmvMaxCalibration.profitLift") }}</th>
            <th>{{ t("gmvMaxCalibration.step") }}</th>
            <th>{{ t("gmvMaxLearning.confidence") }}</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="item in filteredCalibrations.slice(0, 50)"
            :key="`${item.campaignId}:${item.kind}`"
          >
            <td>
              <strong>{{ campaignName(item.campaignId) }}</strong
              ><small>{{
                t(`gmvMaxCalibration.state.${item.state}`)
              }}</small>
            </td>
            <td>{{ t(`gmvMax.kinds.${item.kind}`) }}</td>
            <td>
              <span
                :class="[
                  'gmv-status',
                  calibrationStateClass(item.state),
                ]"
                >{{
                  t(`gmvMaxCalibration.sources.${item.source}`)
                }}</span
              >
            </td>
            <td>
              {{ formatInteger(item.successCount) }} /
              {{ formatInteger(item.sampleCount) }}
            </td>
            <td>
              {{
                item.sampleCount
                  ? formatPercent(item.successRate, true)
                  : "-"
              }}
            </td>
            <td
              :class="
                metricNumber(item.averageProfitDeltaPercent) >= 0
                  ? 'is-positive'
                  : 'is-negative'
              "
            >
              {{ formatPercent(item.averageProfitDeltaPercent, true) }}
            </td>
            <td>
              <strong
                >x{{ item.budgetStepMultiplier.toFixed(2) }}</strong
              >
            </td>
            <td>{{ formatPercent(item.confidence, true) }}</td>
          </tr>
        </tbody>
      </table>
      <div
        v-if="!filteredCalibrations.length"
        class="gmv-empty gmv-empty--small"
      >
        {{ t("gmvMaxCalibration.empty") }}
      </div>
    </div>
  </section>
  <section
    class="gmv-foldsec"
    data-testid="gmv-portfolio-plans"
  >
    <div class="gmv-panel__heading">
      <div>
        <h2>{{ t("gmvMaxIntelligence.portfolioTitle") }}</h2>
        <p>{{ t("gmvMaxIntelligence.portfolioSubtitle") }}</p>
      </div>
      <ArrowRightLeft class="gmv-heading-icon" />
    </div>
    <div class="gmv-table-wrap">
      <table class="gmv-table gmv-table--portfolio">
        <thead>
          <tr>
            <th>{{ t("gmvMaxAdvanced.fields.store") }}</th>
            <th>{{ t("gmvMaxIntelligence.donor") }}</th>
            <th>{{ t("gmvMaxIntelligence.receiver") }}</th>
            <th>{{ t("gmvMaxIntelligence.amount") }}</th>
            <th>{{ t("gmvMaxIntelligence.budgetBeforeAfter") }}</th>
            <th>{{ t("gmvMaxIntelligence.projectedProfit") }}</th>
            <th>{{ t("gmvMaxIntelligence.confidence") }}</th>
            <th>{{ t("gmvMax.fields.status") }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in filteredPortfolioPlans" :key="item.id">
            <td>
              <strong>{{
                uniqueStores.find(
                  (store) => store.storeId === item.storeId,
                )?.storeName || item.storeId
              }}</strong
              ><small>{{
                item.evidenceEndDate ||
                t(`gmvMaxIntelligence.reason.${item.reason}`)
              }}</small>
            </td>
            <td>
              <strong>{{ campaignName(item.donorCampaignId) }}</strong
              ><small v-if="item.donorCampaignId"
                >{{
                  formatCny(item.donorBudgetBefore, item.storeId)
                }}
                &gt;
                {{
                  formatCny(item.donorBudgetAfter, item.storeId)
                }}</small
              >
            </td>
            <td>
              <strong>{{
                campaignName(item.receiverCampaignId)
              }}</strong
              ><small v-if="item.receiverCampaignId"
                >{{
                  formatCny(item.receiverBudgetBefore, item.storeId)
                }}
                &gt;
                {{
                  formatCny(item.receiverBudgetAfter, item.storeId)
                }}</small
              >
            </td>
            <td>
              <strong>{{
                formatCny(item.transferAmount, item.storeId)
              }}</strong
              ><small>{{
                item.budgetConserved
                  ? t("gmvMaxIntelligence.conserved")
                  : t("gmvMaxIntelligence.notConserved")
              }}</small>
            </td>
            <td>
              <template
                v-if="item.donorCampaignId && item.receiverCampaignId"
                >{{
                  formatCny(
                    metricNumber(item.donorBudgetBefore) +
                      metricNumber(item.receiverBudgetBefore),
                    item.storeId,
                  )
                }}<small>{{
                  formatCny(
                    metricNumber(item.donorBudgetAfter) +
                      metricNumber(item.receiverBudgetAfter),
                    item.storeId,
                  )
                }}</small></template
              ><template v-else>-</template>
            </td>
            <td
              :class="
                metricNumber(item.projectedProfitDelta) > 0
                  ? 'is-positive'
                  : ''
              "
            >
              {{ formatCny(item.projectedProfitDelta, item.storeId) }}
            </td>
            <td>{{ formatPercent(item.confidence, true) }}</td>
            <td>
              <span
                :class="[
                  'gmv-status',
                  item.status === 'proposed'
                    ? 'is-success'
                    : item.status === 'executed'
                      ? 'is-blue'
                      : 'is-warning',
                ]"
                >{{ portfolioStatusLabel(item.status) }}</span
              ><small>{{
                item.lastError ||
                t(`gmvMaxIntelligence.reason.${item.reason}`)
              }}</small>
              <div
                v-if="item.status === 'proposed'"
                class="gmv-row__actions"
              >
                <button
                  class="gmv-icon-button"
                  :title="t('gmvMax.actions.reject')"
                  :disabled="!!busyAction"
                  v-need="['ads', 'editAds']"
                  @click="rejectPortfolio(item.id)"
                >
                  <X class="gmv-icon" /></button
                ><button
                  class="gmv-icon-button"
                  :title="t('gmvMax.actions.approve')"
                  :disabled="!!busyAction"
                  v-need="['ads', 'editAds']"
                  @click="approvePortfolio(item.id)"
                >
                  <Check class="gmv-icon" />
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
      <div
        v-if="!filteredPortfolioPlans.length"
        class="gmv-empty gmv-empty--small"
      >
        {{ t("gmvMaxIntelligence.noPortfolio") }}
      </div>
    </div>
  </section>
  <div class="gmv-foldsec gmv-table-wrap">
    <table class="gmv-table gmv-table--learning">
      <thead>
        <tr>
          <th>{{ t("gmvMax.fields.campaign") }}</th>
          <th>{{ t("gmvMaxLearning.stage") }}</th>
          <th>{{ t("gmvMaxLearning.score") }}</th>
          <th>{{ t("gmvMaxLearning.confidence") }}</th>
          <th>{{ t("gmvMaxLearning.recentRoi") }}</th>
          <th>{{ t("gmvMaxLearning.profitFloor") }}</th>
          <th>{{ t("gmvMaxLearning.trend") }}</th>
          <th>{{ t("gmvMaxConsole.pacing") }}</th>
          <th>{{ t("gmvMaxLearning.creativeProof") }}</th>
          <th>{{ t("gmvMaxLearningFeedback.actionProof") }}</th>
          <th>{{ t("gmvMaxLearning.nextFocus") }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="item in filteredLearning" :key="item.snapshot.id">
          <td>
            <strong>{{ item.campaign.name }}</strong
            ><small
              >{{ bindingForCampaign(item.campaign)?.storeName }} /
              {{ formatInteger(item.snapshot.daysObserved) }}
              {{ t("gmvMaxConsole.days") }}</small
            >
          </td>
          <td>
            <span
              :class="['gmv-lifecycle', `is-${item.snapshot.stage}`]"
              :title="
                t(`gmvMaxLearning.stageHint.${item.snapshot.stage}`)
              "
              >{{
                t(`gmvMaxLearning.stages.${item.snapshot.stage}`)
              }}</span
            ><small v-if="item.snapshot.previousStage">{{
              t("gmvMaxLearning.fromStage", {
                stage: t(
                  `gmvMaxLearning.stages.${item.snapshot.previousStage}`,
                ),
              })
            }}</small>
          </td>
          <td>
            <div class="gmv-score">
              <span
                :style="{ width: `${item.snapshot.score}%` }"
              ></span>
            </div>
            <strong>{{ formatInteger(item.snapshot.score) }}</strong>
          </td>
          <td>{{ formatPercent(item.snapshot.confidence, true) }}</td>
          <td>
            <strong>{{ formatRoi(item.snapshot.recentRoi) }}</strong>
          </td>
          <td>{{ formatRoi(item.snapshot.profitFloor) }}</td>
          <td
            :class="
              metricNumber(item.snapshot.roiTrendPercent) >= 0
                ? 'is-positive'
                : 'is-negative'
            "
          >
            {{ formatPercent(item.snapshot.roiTrendPercent, true) }}
          </td>
          <td>{{ formatPercent(item.snapshot.budgetUtilization) }}</td>
          <td>
            {{ formatInteger(item.snapshot.winningCreativeCount) }} /
            {{ formatInteger(item.snapshot.creativeCount) }}
          </td>
          <td>
            {{
              formatInteger(item.snapshot.successfulOutcomeCount || 0)
            }}
            /
            {{ formatInteger(item.snapshot.measuredOutcomeCount || 0) }}
          </td>
          <td>
            <strong>{{
              t(
                `gmvMaxLearning.focus.${item.snapshot.recommendedFocus}`,
              )
            }}</strong
            ><small>{{
              item.snapshot.signals
                .slice(0, 2)
                .map(learningSignalLabel)
                .join(" / ")
            }}</small>
          </td>
        </tr>
      </tbody>
    </table>
    <div v-if="!filteredLearning.length" class="gmv-empty">
      {{ t("gmvMaxLearning.empty") }}
    </div>
  </div>
  <section
    class="gmv-foldsec"
    data-testid="gmv-outcome-learning"
  >
    <div class="gmv-panel__heading">
      <div>
        <h2>{{ t("gmvMaxLearningFeedback.outcomesTitle") }}</h2>
        <p>{{ t("gmvMaxLearningFeedback.outcomesSubtitle") }}</p>
      </div>
      <span class="gmv-status is-blue"
        >{{ formatInteger(outcomePage.total) }}
        {{ t("gmvMaxLearningFeedback.measuredActions") }}</span
      >
    </div>
    <div class="gmv-table-wrap">
      <table class="gmv-table">
        <thead>
          <tr>
            <th>{{ t("gmvMax.fields.campaign") }}</th>
            <th>{{ t("gmvMaxLearningFeedback.result") }}</th>
            <th>{{ t("gmvMaxLearningFeedback.roiBeforeAfter") }}</th>
            <th>{{ t("gmvMaxLearningFeedback.profitBeforeAfter") }}</th>
            <th>{{ t("gmvMaxLearningFeedback.roiLift") }}</th>
            <th>{{ t("gmvMaxLearningFeedback.profitLift") }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in filteredOutcomes" :key="item.id">
            <td>
              <strong>{{ campaignName(item.campaignId) }}</strong
              ><small>{{ formatDate(item.measuredAt) }}</small>
            </td>
            <td>
              <span
                :class="[
                  'gmv-status',
                  item.successful ? 'is-success' : 'is-warning',
                ]"
                >{{
                  item.successful
                    ? t("gmvMaxLearningFeedback.successful")
                    : t("gmvMaxLearningFeedback.needsAdjustment")
                }}</span
              >
            </td>
            <td>
              {{ formatRoi(item.preRoi) }} &gt;
              {{ formatRoi(item.postRoi) }}
            </td>
            <td>
              {{
                formatCny(
                  item.preEstimatedProfit,
                  campaignStoreId(item.campaignId),
                )
              }}
              &gt;
              {{
                formatCny(
                  item.postEstimatedProfit,
                  campaignStoreId(item.campaignId),
                )
              }}
            </td>
            <td
              :class="
                metricNumber(item.roiDeltaPercent) >= 0
                  ? 'is-positive'
                  : 'is-negative'
              "
            >
              {{ formatPercent(item.roiDeltaPercent, true) }}
            </td>
            <td
              :class="
                metricNumber(item.profitDeltaPercent) >= 0
                  ? 'is-positive'
                  : 'is-negative'
              "
            >
              {{ formatPercent(item.profitDeltaPercent, true) }}
            </td>
          </tr>
        </tbody>
      </table>
      <div v-if="outcomeLoading && !outcomePage.items.length" class="gmv-empty gmv-empty--small">
        {{ t("gmvMaxData.loadingPage") }}
      </div>
      <div
        v-else-if="!filteredOutcomes.length"
        class="gmv-empty gmv-empty--small"
      >
        {{ t("gmvMaxLearningFeedback.noOutcomes") }}
      </div>
    </div>
    <div class="gmv-pagination">
      <span>{{
        t("gmvMaxData.pageSummary", {
          current: outcomePage.page,
          total: Math.max(
            1,
            Math.ceil(outcomePage.total / outcomePage.pageSize),
          ),
          count: outcomePage.total,
        })
      }}</span
      ><select
        v-model.number="outcomePage.pageSize"
        @change="loadOutcomePage(1)"
      >
        <option :value="10">10</option>
        <option :value="20">20</option>
        <option :value="50">50</option>
        <option :value="100">100</option></select
      ><button
        class="gmv-button gmv-button--secondary"
        :disabled="outcomePage.page <= 1 || outcomeLoading"
        @click="loadOutcomePage(outcomePage.page - 1)"
      >
        {{ t("gmvMaxData.previous") }}</button
      ><button
        class="gmv-button gmv-button--secondary"
        :disabled="
          outcomePage.page >=
            Math.ceil(outcomePage.total / outcomePage.pageSize) ||
          outcomeLoading
        "
        @click="loadOutcomePage(outcomePage.page + 1)"
      >
        {{ t("gmvMaxData.next") }}
      </button>
    </div>
  </section>
  </div>
  </KmFold>
</section>
</template>
