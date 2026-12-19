<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { computed, ref, watch } from "vue";
import { Flame, LoaderCircle, Users, X } from "lucide-vue-next";
import { MATRIX_ACCOUNT_DEFAULTS, WARMUP_MINUTES_DEFAULT, normalizeMatrixAccount, type MatrixAccountSettings } from "../../../../../shared/publishMatrix";
import { parseGeelarkAccountUid } from "../../../../../shared/geelark";
import { formatProfit, type PublishProfitReport } from "../../../../../shared/publishProfit";

const props = defineProps<{ open: boolean; connections: Array<{ uid: string; name?: string }>; profit?: PublishProfitReport | null }>();
const profitOf = (uid: string) => props.profit?.byAccount.find((row) => row.uid === uid);
const emit = defineEmits<{ (e: "close"): void; (e: "saved", list: MatrixAccountSettings[]): void }>();

const rows = ref<MatrixAccountSettings[]>([]);
const loading = ref(false);
const saving = ref(false);
const error = ref("");
const showAdvanced = ref(false);
// 云手机自动养号：今天的任务情况
type WarmupInfo = { today?: { state: "scheduled" | "running" | "done" | "failed"; scheduleAt: number; action: string; minutes: number; error?: string }; doneDays: number };
const warmup = ref<Record<string, WarmupInfo>>({});
const warmupBusy = ref(false);
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const isWarming = (row: MatrixAccountSettings) => Boolean(row.warmupUntil && row.warmupUntil >= todayKey());
const isCloudTiktok = (uid: string) => parseGeelarkAccountUid(uid)?.platform === "tiktok";
function warmupText(uid: string) {
  const info = warmup.value[uid];
  const done = info?.doneDays ? `，已养 ${info.doneDays} 天` : "";
  const today = info?.today;
  if (!today) return ut('k_063d0b4c812d', [done]);
  const time = new Date(today.scheduleAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
  const what = today.action === "search video" ? "搜关键词刷视频" : "随机刷视频";
  if (today.state === "done") return ut('k_7bc15e657a80', [what, today.minutes, done]);
  if (today.state === "running") return ut('k_48cd78aa59db', [what, done]);
  if (today.state === "failed") return ut('k_89c7ea61f4a4', [today.error || ut('k_b98c9d9d26b0')]);
  return ut('k_b1ad99ecce18', [time, what, today.minutes, done]);
}
async function loadWarmup() {
  try { warmup.value = await window.api.tiktokPublisher.warmupStatus(); } catch { warmup.value = {}; }
}
async function warmupNow() {
  warmupBusy.value = true;
  try {
    await window.api.tiktokPublisher.matrixSaveAccounts(rows.value.map((r) => ({ ...r, group: r.group || "", warmupUntil: r.warmupUntil || "", warmupKeywords: r.warmupKeywords || "" })));
    warmup.value = (await window.api.tiktokPublisher.warmupRunNow()).status;
  } catch (e: any) {
    error.value = e?.message || String(e);
  } finally {
    warmupBusy.value = false;
  }
}

const GAP_OPTIONS = [30, 60, 120, 180, 240, 360];
const HOURS = Array.from({ length: 24 }, (_, h) => h);

const nameOf = (uid: string) => props.connections.find((c) => c.uid === uid)?.name || uid;
const groups = computed(() => [...new Set(rows.value.map((r) => r.group).filter(Boolean))] as string[]);

async function load() {
  loading.value = true;
  error.value = "";
  try {
    const saved = await window.api.tiktokPublisher.matrixAccounts();
    const byUid = new Map(saved.map((s) => [s.uid, s]));
    rows.value = props.connections.map((c) => ({ ...normalizeMatrixAccount(c.uid, byUid.get(c.uid) || {}) }));
  } catch (e: any) {
    error.value = e?.message || String(e);
  } finally {
    loading.value = false;
  }
}
watch(() => props.open, (open) => { if (open) { void load(); void loadWarmup(); } }, { immediate: true });

function gapLabel(minutes: number) {
  return minutes < 60 ? ut('k_121a50a9c532', [minutes]) : ut('k_68214ac0af42', [minutes / 60]);
}
function statusOf(row: MatrixAccountSettings) {
  if (row.paused) return { text: ut('k_fcbae46bf890'), tone: "gray" };
  const today = new Date();
  const key = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  if (row.warmupUntil && row.warmupUntil >= key) return { text: ut('k_73ac32b0e7ff', [row.warmupUntil.slice(5)]), tone: "amber" };
  return { text: ut('k_f78d037abccd'), tone: "green" };
}

async function save() {
  saving.value = true;
  error.value = "";
  try {
    const list = await window.api.tiktokPublisher.matrixSaveAccounts(rows.value.map((r) => ({ ...r, group: r.group || "", warmupUntil: r.warmupUntil || "", warmupKeywords: r.warmupKeywords || "" })));
    emit("saved", list);
    emit("close");
  } catch (e: any) {
    error.value = e?.message || String(e);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div v-if="open" class="vg-scope vg-backdrop" @click.self="emit('close')">
    <section class="vg-dialog vg-dialog--xl pma" role="dialog" aria-modal="true" aria-labelledby="pma-title" data-testid="publish-matrix-accounts">
      <header class="vg-dialog__head">
        <div class="vg-dialog__title">
          <span class="vg-dialog__title-icon"><Users :size="20" /></span>
          <div>
            <h2 id="pma-title">{{ ut('k_09e4d75fd0db') }}</h2>
            <p>{{ ut('k_ece13bbe75d5') }}</p>
          </div>
        </div>
        <button type="button" class="vg-icon-btn" :aria-label="ut('k_6c14bd7f6f9e')" @click="emit('close')"><X :size="18" /></button>
      </header>

      <div class="vg-dialog__body pma__body">
        <p v-if="error" class="vg-notice vg-notice--danger">{{ error }}</p>
        <div v-if="loading" class="pma__empty"><LoaderCircle :size="16" class="vg-spin" />{{ ut('k_47a3c5bd52a2') }}</div>
        <div v-else-if="!rows.length" class="pma__empty">{{ ut('k_52cf8e61e86e') }}</div>
        <template v-else>
          <datalist id="pma-groups"><option v-for="g in groups" :key="g" :value="g" /></datalist>
          <div class="pma__table" role="table">
            <div class="pma__row pma__row--head" :class="{ 'is-advanced': showAdvanced }" role="row">
              <span>{{ ut('k_901384917949') }}</span><span>{{ ut('k_97d8a6c05b4c') }}</span><span>{{ ut('k_2bb401572956') }}</span><span>{{ ut('k_13fb1b13f3ea') }}</span>
              <template v-if="showAdvanced"><span>{{ ut('k_6b1764a99570') }}</span><span>{{ ut('k_ad87a6de00f4') }}</span></template>
              <span>{{ ut('k_130448bce675') }}</span><span>{{ ut('k_62e951a692ff') }}</span><span>{{ ut('k_9850c62be02d', [profit?.windowDays || 30]) }}</span>
            </div>
            <template v-for="row in rows" :key="row.uid">
            <div class="pma__row" :class="{ 'is-advanced': showAdvanced, 'is-paused': row.paused }" role="row">
              <span class="pma__name" :title="row.uid">{{ nameOf(row.uid) }}</span>
              <input v-model="row.group" class="vg-input vg-input--sm" list="pma-groups" maxlength="40" :placeholder="ut('k_f23745099597')" />
              <label class="pma__inline">
                <input v-model.number="row.dailyLimit" class="vg-input vg-input--sm pma__num" type="number" min="1" max="50" />{{ ut('k_bce2ef61514a') }}
              </label>
              <select v-model.number="row.minGapMinutes" class="vg-select vg-select--sm">
                <option v-for="g in GAP_OPTIONS" :key="g" :value="g">{{ gapLabel(g) }}</option>
                <option v-if="!GAP_OPTIONS.includes(row.minGapMinutes)" :value="row.minGapMinutes">{{ gapLabel(row.minGapMinutes) }}</option>
              </select>
              <template v-if="showAdvanced">
                <span class="pma__inline">
                  <select v-model.number="row.activeStartHour" class="vg-select vg-select--sm"><option v-for="h in HOURS" :key="h" :value="h">{{ h }}:00</option></select>
                  –
                  <select v-model.number="row.activeEndHour" class="vg-select vg-select--sm"><option v-for="h in HOURS" :key="h" :value="h + 1">{{ h + 1 }}:00</option></select>
                </span>
                <input v-model="row.warmupUntil" class="vg-input vg-input--sm" type="date" :title="ut('k_14176a2c1d2d')" />
              </template>
              <label class="vg-switch" :class="{ 'is-on': row.paused }">
                <input v-model="row.paused" type="checkbox" class="pma__sr" :aria-label="ut('k_5ba5d2e18dba', [nameOf(row.uid)])" />
                <span class="vg-switch__track" />
              </label>
              <span class="vg-pill vg-pill--dot" :class="`vg-pill--${statusOf(row).tone}`">{{ statusOf(row).text }}</span>
              <span
                class="pma__profit"
                :class="{ 'is-loss': (profitOf(row.uid)?.profit ?? 0) < 0, 'is-gain': (profitOf(row.uid)?.profit ?? 0) > 0 }"
                :title="profitOf(row.uid) ? ut('k_71e4433ea314', [profitOf(row.uid)!.published, profitOf(row.uid)!.matched, profitOf(row.uid)!.spend, profitOf(row.uid)!.revenue, profitOf(row.uid)!.roi]) : ut('k_881611a90014')"
                :data-testid="`matrix-profit-${row.uid}`"
              >
                <template v-if="!profitOf(row.uid)?.matched">—</template>
                <template v-else>{{ formatProfit(profitOf(row.uid)!.profit) }}<small v-if="profitOf(row.uid)!.matched < profitOf(row.uid)!.published"> {{ ut('k_e1ac70e558ce', [profitOf(row.uid)!.matched, profitOf(row.uid)!.published]) }}</small></template>
              </span>
            </div>
            <div v-if="isWarming(row) && !row.paused" class="pma__warm" :data-testid="`warmup-${row.uid}`">
              <Flame :size="13" />
              <template v-if="isCloudTiktok(row.uid)">
                <span class="pma__warm-label">{{ ut('k_70e289423bcb') }}</span>
                <input v-model="row.warmupKeywords" class="vg-input vg-input--sm pma__warm-kw" maxlength="120" :placeholder="ut('k_c5614cc1c22f')" />
                <label class="pma__inline">{{ ut('k_5e4715ffc008') }}<input v-model.number="row.warmupMinutes" class="vg-input vg-input--sm pma__num" type="number" min="5" max="60" :placeholder="String(WARMUP_MINUTES_DEFAULT)" />{{ ut('k_28bf227b9bf7') }}</label>
                <span class="pma__warm-state" :class="`is-${warmup[row.uid]?.today?.state || 'none'}`" :data-testid="`warmup-state-${row.uid}`">{{ warmupText(row.uid) }}</span>
              </template>
              <span v-else class="vg-muted">{{ ut('k_c332667cf7bc', [row.warmupUntil]) }}</span>
            </div>
            </template>
          </div>
          <button v-if="rows.some((r) => isWarming(r) && !r.paused && isCloudTiktok(r.uid))" type="button" class="vg-btn vg-btn--sm pma__warm-now" :disabled="warmupBusy" data-testid="warmup-run-now" @click="warmupNow">
            <LoaderCircle v-if="warmupBusy" :size="13" class="vg-spin" /><Flame v-else :size="13" />{{ ut('k_e3bdf5f0a88d') }}
          </button>
          <button type="button" class="vg-link pma__adv" @click="showAdvanced = !showAdvanced">
            {{ showAdvanced ? ut('k_3d70d528e945') : ut('k_ea20f325060e') }}
          </button>
          <p class="vg-muted pma__hint">
            {{ ut('k_d5577fdb59fe', [MATRIX_ACCOUNT_DEFAULTS.dailyLimit, gapLabel(MATRIX_ACCOUNT_DEFAULTS.minGapMinutes), MATRIX_ACCOUNT_DEFAULTS.activeStartHour, MATRIX_ACCOUNT_DEFAULTS.activeEndHour]) }}
          </p>
        </template>
      </div>

      <footer class="vg-dialog__foot">
        <span class="vg-muted">{{ ut('k_58e453afab98', [rows.length]) }}</span>
        <div class="vg-dialog__foot-actions">
          <button type="button" class="vg-btn" @click="emit('close')">{{ ut('k_4d0b4688c787') }}</button>
          <button type="button" class="vg-btn vg-btn--primary" :disabled="saving || loading || !rows.length" data-testid="publish-matrix-accounts-save" @click="save">
            <LoaderCircle v-if="saving" :size="14" class="vg-spin" />{{ ut('k_fadf24dbc5a9') }}
          </button>
        </div>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.pma__body { display: flex; flex-direction: column; gap: 10px; }
.pma__empty { display: flex; align-items: center; gap: 8px; padding: 28px 8px; color: var(--theme-text-muted); font-size: 13px; justify-content: center; text-align: center; }
.pma__table { display: flex; flex-direction: column; gap: 4px; max-height: 56vh; overflow-y: auto; }
.pma__row { display: grid; grid-template-columns: minmax(120px, 1.4fr) minmax(110px, 1fr) 90px 110px 56px 110px 120px; align-items: center; gap: 10px; padding: 8px 10px; border: 1px solid var(--theme-border); border-radius: var(--vg-radius-sm); background: var(--theme-panel-soft); font-size: 13px; }
.pma__row.is-advanced { grid-template-columns: minmax(120px, 1.4fr) minmax(110px, 1fr) 90px 110px 170px 140px 56px 110px 120px; }
.pma__row > .vg-pill, .pma__row > .vg-switch { justify-self: start; }
.pma__profit { font-variant-numeric: tabular-nums; color: var(--theme-text-muted); white-space: nowrap; }
.pma__profit.is-gain { color: var(--vg-green); font-weight: 600; }
.pma__profit.is-loss { color: var(--vg-red); font-weight: 600; }
.pma__profit small { font-weight: 400; color: var(--theme-text-muted); }
.pma__row--head { background: transparent; border-color: transparent; color: var(--theme-text-muted); font-size: 12px; padding-block: 2px; }
.pma__row.is-paused { opacity: 0.6; }
.pma__name { font-weight: 600; color: var(--theme-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pma__inline { display: inline-flex; align-items: center; gap: 4px; color: var(--theme-text-muted); }
.pma__num { width: 56px; }
.pma__sr { position: absolute; opacity: 0; width: 1px; height: 1px; }
.pma__adv { align-self: flex-start; font-size: 13px; }
.pma__warm { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: -2px 0 4px 18px; padding: 6px 10px; border-left: 2px solid var(--vg-amber, #d99a1e); border-radius: 0 var(--vg-radius-sm) var(--vg-radius-sm) 0; background: var(--theme-panel-soft); font-size: 12px; color: var(--theme-text); }
.pma__warm > svg { color: var(--vg-amber, #d99a1e); }
.pma__warm-label { font-weight: 600; }
.pma__warm-kw { flex: 1; min-width: 220px; }
.pma__warm-state { color: var(--theme-text-muted); }
.pma__warm-state.is-done { color: var(--vg-green); }
.pma__warm-state.is-failed { color: var(--vg-red); }
.pma__warm-now { align-self: flex-start; }
.pma__hint { margin: 0; font-size: 12px; line-height: 1.6; }
@media (max-width: 760px) {
  .pma__row, .pma__row.is-advanced { grid-template-columns: 1fr 1fr; }
  .pma__row--head { display: none; }
}
</style>
