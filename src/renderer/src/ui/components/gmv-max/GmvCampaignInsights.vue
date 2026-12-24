<script setup lang="ts">
// 「推广系列」页最下面收起的一块：近 7 天投放趋势 | ROI 达标分布 | 优化建议。
// 数据全部来自工作区已有的 dailyFlow / dailyMetrics / commandCenter，不另外请求，也不造数。
import { computed, ref } from "vue";
import { ArrowUpRight, ChartLine } from "lucide-vue-next";
import { ut } from "@/lib/uiText";
import KmFold from "../km/KmFold.vue";
import { useGmvWorkspace } from "./pages/workspaceContext";

type Day = { date: string; cost: number; revenue: number; orders: number; roi: number };
type Metric = "gmv" | "spend" | "roi" | "orders";
type Action = { id: string; category: string; productName?: string; campaignName?: string; reason: string };

const ws = useGmvWorkspace();
const t = ws.t as (key: string, params?: Record<string, unknown>) => string;

const METRICS: Metric[] = ["gmv", "spend", "roi", "orders"];
const metric = ref<Metric>("gmv");
const days = computed<Day[]>(() => ws.dailyFlow.value as Day[]);

const pick = (day: Day) => (metric.value === "gmv" ? day.revenue : metric.value === "spend" ? day.cost : metric.value === "roi" ? day.roi : day.orders);
// dailyFlow 的金额是换成人民币后相加的，显示时按市场汇率换回市场货币
const show = (value: number, kind: Metric = metric.value) =>
  kind === "roi" ? ws.formatRoi(value) : kind === "orders" ? ws.formatInteger(Math.round(value)) : ws.formatCny(value, undefined, true);

const barMax = computed(() => Math.max(1e-9, ...days.value.map(pick)));
const roiMax = computed(() => Math.max(1e-9, ...days.value.map((day) => day.roi)) * 1.15);
const withLine = computed(() => metric.value !== "roi");
const points = computed(() =>
  days.value.map((day, index) => ({
    x: ((index + 0.5) / days.value.length) * 100,
    y: 100 - Math.min(100, (day.roi / roiMax.value) * 100),
    label: `${ws.flowDateLabel(day.date)} · ROI ${ws.formatRoi(day.roi)}`,
  })),
);
const linePath = computed(() => points.value.map((point) => `${point.x},${point.y}`).join(" "));

/** 在投的系列里，近 7 天实际 ROI 有没有达到各自设的目标 ROI */
const SPLIT = [
  { key: "met", color: "var(--km-success)" },
  { key: "below", color: "var(--km-danger)" },
  { key: "idle", color: "var(--km-warning)" },
  { key: "paused", color: "var(--km-neutral)" },
] as const;
const split = computed(() => {
  const dates = new Set(days.value.map((day) => day.date));
  const sums = new Map<string, { cost: number; revenue: number }>();
  for (const item of ws.dashboard.value.dailyMetrics as Array<{ campaignId: string; statDate: string; cost: string; grossRevenue: string }>) {
    if (!dates.has(item.statDate)) continue;
    const sum = sums.get(item.campaignId) || { cost: 0, revenue: 0 };
    sum.cost += Number(item.cost) || 0;
    sum.revenue += Number(item.grossRevenue) || 0;
    sums.set(item.campaignId, sum);
  }
  const count: Record<(typeof SPLIT)[number]["key"], number> = { met: 0, below: 0, idle: 0, paused: 0 };
  const campaigns = ws.filteredCampaigns.value as Array<{ id: string; operationStatus: string; roasBid: string }>;
  for (const campaign of campaigns) {
    if (!["ENABLE", "ACTIVE"].includes(String(campaign.operationStatus).toUpperCase())) { count.paused += 1; continue; }
    const sum = sums.get(campaign.id);
    const target = Number(campaign.roasBid) || 0;
    if (!sum || sum.cost <= 0 || target <= 0) count.idle += 1;
    else if (sum.revenue / sum.cost >= target) count.met += 1;
    else count.below += 1;
  }
  const total = campaigns.length;
  let from = 0;
  const stops: string[] = [];
  const rows = SPLIT.map((item) => {
    const share = total ? (count[item.key] / total) * 100 : 0;
    stops.push(`${item.color} ${from}% ${from + share}%`);
    from += share;
    return { ...item, count: count[item.key], share };
  });
  return { total, rows, ring: total ? `conic-gradient(${stops.join(", ")})` : "color-mix(in srgb, var(--text-primary) 8%, transparent)" };
});

const actions = computed(() => (ws.commandCenter.value.topActions as Action[]).slice(0, 3));
const actionTotal = computed(() => Number(ws.commandCenter.value.actionSummary.total) || 0);
const summary = computed(() => ut("k_lay_ads_insight_desc", [...split.value.rows.map((row) => row.count), actionTotal.value]));
const actionTone = (category: string) => (category === "high_risk" ? "is-danger" : category === "high_opportunity" ? "is-success" : category === "observing" ? "is-blue" : "is-warning");
</script>

<template>
  <KmFold :title="ut('k_lay_ads_insight')" :desc="summary" :icon="ChartLine" testid="gmv-campaign-insights-open">
  <div class="gci" data-testid="gmv-campaign-insights">
    <section class="gci__trend">
      <div class="gmv-panel__heading">
        <div><h2>{{ t("gmvV2.dash.camp.trendTitle") }}<small>{{ t("gmvV2.dash.camp.last7") }}</small></h2></div>
        <div class="gmv-am__seg" role="group">
          <button v-for="item in METRICS" :key="item" type="button" :class="{ 'is-active': metric === item }" @click="metric = item">{{ t(`gmvV2.compare.${item}`) }}</button>
        </div>
      </div>
      <template v-if="days.length">
        <div class="gci__legend">
          <span><i class="is-bar"></i>{{ t(`gmvV2.compare.${metric}`) }}</span>
          <span v-if="withLine"><i class="is-line"></i>ROI</span>
        </div>
        <div class="gci__chart">
          <div class="gci__axis"><span>{{ show(barMax) }}</span><span>{{ show(barMax / 2) }}</span><span>{{ show(0) }}</span></div>
          <div class="gci__plot">
            <div v-for="day in days" :key="day.date" class="gci__col" :title="`${ws.flowDateLabel(day.date)} · ${show(pick(day))}`">
              <span :style="{ height: `${Math.max(2, (pick(day) / barMax) * 100)}%` }"></span>
            </div>
            <template v-if="withLine">
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polyline :points="linePath" /></svg>
              <i v-for="point in points" :key="point.x" class="gci__dot" :style="{ left: `${point.x}%`, top: `${point.y}%` }" :title="point.label"></i>
            </template>
          </div>
          <div v-if="withLine" class="gci__axis is-right"><span>{{ show(roiMax, "roi") }}</span><span>{{ show(roiMax / 2, "roi") }}</span><span>{{ show(0, "roi") }}</span></div>
          <div v-else></div>
          <div></div>
          <div class="gci__dates"><span v-for="day in days" :key="day.date">{{ ws.flowDateLabel(day.date) }}</span></div>
        </div>
      </template>
      <div v-else class="gmv-empty gmv-empty--small">{{ t("gmvMaxConsole.noFlowData") }}</div>
    </section>

    <section class="gci__split">
      <div class="gmv-panel__heading">
        <div><h2>{{ t("gmvV2.dash.camp.splitTitle") }}<small>{{ t("gmvV2.dash.camp.last7") }}</small></h2></div>
      </div>
      <div class="gci__split-body">
        <div class="gci__ring" :style="{ background: split.ring }"><div><b>{{ split.total }}</b><small>{{ t("gmvV2.dash.camp.unit") }}</small></div></div>
        <ul class="gci__rows">
          <li v-for="row in split.rows" :key="row.key">
            <i :style="{ background: row.color }"></i><span>{{ t(`gmvV2.dash.camp.${row.key}`) }}</span><b>{{ row.count }}</b><small>{{ row.share.toFixed(0) }}%</small>
          </li>
        </ul>
      </div>
      <p class="gci__note">{{ t("gmvV2.dash.camp.splitHint") }}</p>
    </section>

    <section class="gci__advice">
      <div class="gmv-panel__heading">
        <div><h2>{{ t("gmvV2.dash.camp.adviceTitle") }}<small v-if="actionTotal">（{{ actionTotal }}）</small></h2></div>
        <button class="gmv-button gmv-button--ghost" type="button" @click="ws.activeTab.value = 'actions'">{{ t("gmvMaxConsole.viewAll") }}<ArrowUpRight class="gmv-icon" /></button>
      </div>
      <ul v-if="actions.length" class="gci__actions">
        <li v-for="item in actions" :key="item.id">
          <span :class="['gmv-status', actionTone(item.category)]">{{ t(`gmvMaxV2.action.category.${item.category}`) }}</span>
          <div>
            <strong :title="item.productName || item.campaignName">{{ item.productName || item.campaignName }}</strong>
            <small>{{ ws.recommendationReasonLabel(item.reason) }}</small>
          </div>
          <button class="gmv-button gmv-button--secondary" type="button" @click="ws.handleCommandCenterAction(item)">{{ t("gmvV2.dash.camp.view") }}</button>
        </li>
      </ul>
      <div v-else class="gmv-empty gmv-empty--small">{{ t("gmvV2.dash.camp.noAdvice") }}</div>
    </section>
  </div>
  </KmFold>
</template>

<style scoped>
.gci { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 3.2fr) minmax(0, 3.4fr); gap: 20px; align-items: stretch; }
.gci > section { min-width: 0; display: flex; flex-direction: column; gap: 12px; }
.gci > section + section { padding-left: 20px; border-left: 1px solid var(--km-line); }
.gci h2 small { margin-left: 8px; font-size: 12px; font-weight: 500; color: var(--text-muted); }

.gci__legend { display: flex; justify-content: center; gap: 18px; font-size: 12px; color: var(--text-muted); }
.gci__legend span { display: inline-flex; align-items: center; gap: 6px; }
.gci__legend i.is-bar { width: 10px; height: 10px; border-radius: 2px; background: var(--km-chart-1); }
.gci__legend i.is-line { width: 16px; height: 2px; border-radius: 2px; background: var(--km-chart-2); }
.gci__chart { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; column-gap: 10px; row-gap: 6px; flex: 1; }
.gci__axis { display: flex; flex-direction: column; justify-content: space-between; font-size: 12px; color: var(--text-muted); text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.gci__axis.is-right { text-align: left; }
.gci__plot { position: relative; display: flex; align-items: flex-end; min-height: 150px; border-bottom: 1px solid color-mix(in srgb, var(--text-primary) 12%, transparent); background: linear-gradient(color-mix(in srgb, var(--text-primary) 7%, transparent) 1px, transparent 1px) 0 0 / 100% 50%; }
.gci__col { flex: 1; height: 100%; display: flex; align-items: flex-end; justify-content: center; }
.gci__col span { width: min(34px, 46%); border-radius: 4px 4px 0 0; background: var(--km-chart-1); transition: height .25s; }
.gci__plot svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; }
.gci__plot polyline { fill: none; stroke: var(--km-chart-2); stroke-width: 2; vector-effect: non-scaling-stroke; stroke-linejoin: round; }
.gci__dot { position: absolute; width: 8px; height: 8px; margin: -4px 0 0 -4px; border-radius: 50%; border: 2px solid var(--km-chart-2); background: var(--d-surface, var(--theme-panel)); }
.gci__dates { display: flex; font-size: 12px; color: var(--text-muted); }
.gci__dates span { flex: 1; text-align: center; white-space: nowrap; }

.gci__split-body { display: flex; align-items: center; gap: 16px; flex: 1; }
.gci__ring { position: relative; flex: none; width: 128px; aspect-ratio: 1; border-radius: 50%; }
.gci__ring > div { position: absolute; inset: 18px; display: flex; flex-direction: column; align-items: center; justify-content: center; border-radius: 50%; background: var(--d-surface, var(--theme-panel)); }
.gci__ring b { font-size: 26px; font-weight: 800; line-height: 1.1; color: var(--text-primary); font-variant-numeric: tabular-nums; }
.gci__ring small { font-size: 12px; color: var(--text-muted); }
.gci__rows { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 9px; margin: 0; padding: 0; list-style: none; font-size: 13px; color: var(--text-primary); }
.gci__rows li { display: grid; grid-template-columns: 9px minmax(0, 1fr) auto 38px; align-items: center; gap: 8px; }
.gci__rows i { width: 9px; height: 9px; border-radius: 50%; }
.gci__rows span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gci__rows b { font-weight: 700; font-variant-numeric: tabular-nums; }
.gci__rows small { text-align: right; color: var(--text-muted); font-variant-numeric: tabular-nums; }
.gci__note { margin: 0; font-size: 12px; line-height: 1.5; color: var(--text-muted); }

.gci__actions { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; }
.gci__actions li { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 10px; padding: 9px 10px; border: 1px solid color-mix(in srgb, var(--text-primary) 8%, transparent); border-radius: 8px; background: color-mix(in srgb, var(--text-primary) 3%, transparent); }
.gci__actions li > div { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.gci__actions strong { font-size: 13px; color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gci__actions small { font-size: 12px; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

@media (max-width: 1280px) {
  .gci { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .gci__trend { grid-column: 1 / -1; }
  .gci > .gci__split { padding-left: 0; border-left: 0; }
}
@media (max-width: 760px) {
  .gci { grid-template-columns: minmax(0, 1fr); }
  .gci > section + section { padding-left: 0; border-left: 0; }
}
</style>
