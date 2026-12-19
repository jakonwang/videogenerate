<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { computed, ref, watch } from "vue";
import { AlertTriangle, Check, Info, LoaderCircle, Network, Settings, X } from "lucide-vue-next";
import {
  expandMatrixItems,
  normalizeMatrixAccount,
  planMatrixSchedule,
  type MatrixAccountSettings,
} from "../../../../../shared/publishMatrix";

type Conn = { uid: string; name?: string };
const props = defineProps<{ open: boolean; taskIds: string[]; tasks: any[]; connections: Conn[] }>();
const emit = defineEmits<{ (e: "close"): void; (e: "done", result: any): void; (e: "manage-accounts"): void }>();

const settings = ref<Record<string, MatrixAccountSettings>>({});
const picked = ref<string[]>([]);
const startAt = ref("");
const varied = ref(true);
const videoVariants = ref(true);
const captionVariants = ref(true);
const showAdvanced = ref(false);
const busy = ref(false);
const error = ref("");

function localInput(at: number) {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fmt(at: number) {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

watch(() => props.open, async (open) => {
  if (!open) return;
  error.value = "";
  startAt.value = localInput(Date.now() + 15 * 60_000);
  // 默认勾上源视频已经选的号
  const own = new Set(props.tasks.filter((t) => props.taskIds.includes(t.id)).map((t) => t.connectionUid).filter(Boolean));
  picked.value = props.connections.filter((c) => own.has(c.uid)).map((c) => c.uid);
  try {
    const list = await window.api.tiktokPublisher.matrixAccounts();
    settings.value = Object.fromEntries(list.map((s) => [s.uid, s]));
  } catch {
    settings.value = {};
  }
}, { immediate: true });

const accountOf = (uid: string) => settings.value[uid] || normalizeMatrixAccount(uid);
const nameOf = (uid: string) => props.connections.find((c) => c.uid === uid)?.name || uid;
const groups = computed(() => {
  const map = new Map<string, string[]>();
  for (const c of props.connections) {
    const g = accountOf(c.uid).group || "未分组";
    map.set(g, [...(map.get(g) || []), c.uid]);
  }
  return [...map.entries()].map(([name, uids]) => ({ name, uids }));
});

function toggle(uid: string) {
  picked.value = picked.value.includes(uid) ? picked.value.filter((u) => u !== uid) : [...picked.value, uid];
}
function toggleGroup(uids: string[]) {
  const all = uids.every((u) => picked.value.includes(u));
  picked.value = all ? picked.value.filter((u) => !uids.includes(u)) : [...new Set([...picked.value, ...uids])];
}
function toggleAll() {
  picked.value = picked.value.length === props.connections.length ? [] : props.connections.map((c) => c.uid);
}

const photoIds = computed(() => props.tasks.filter((t) => props.taskIds.includes(t.id) && t.kind === "photo").map((t) => t.id));
const preview = computed(() => {
  if (!picked.value.length || !props.taskIds.length) return null;
  const requested = Date.parse(startAt.value);
  const start = Math.max(Number.isFinite(requested) ? requested : Date.now(), Date.now() + 10 * 60_000);
  const sourceSet = new Set(props.taskIds);
  const existing = props.tasks
    .filter((t) => !sourceSet.has(t.id) && t.connectionUid && picked.value.includes(t.connectionUid) && t.scheduleAt && !["failed", "cancelled"].includes(t.state))
    .map((t) => ({ uid: t.connectionUid, at: Date.parse(t.scheduleAt) }));
  const plan = planMatrixSchedule({
    items: expandMatrixItems(props.taskIds, picked.value, photoIds.value),
    accounts: picked.value.map(accountOf),
    existing,
    startAt: start,
    random: () => 0,
  });
  const ats = plan.slots.map((s) => s.at);
  const perAccount = picked.value.map((uid) => {
    const mine = plan.slots.filter((s) => s.uid === uid).map((s) => s.at);
    const skip = plan.skipped.find((s) => s.uid === uid);
    return { uid, count: mine.length, first: mine[0], skip: skip?.reason };
  });
  return { total: plan.slots.length, first: ats.length ? Math.min(...ats) : 0, last: ats.length ? Math.max(...ats) : 0, perAccount, skipped: plan.skipped.length };
});

const productWarning = computed(() => {
  const withProduct = props.tasks.some((t) => props.taskIds.includes(t.id) && t.productId);
  return withProduct && picked.value.length > 1;
});

async function confirm() {
  if (!picked.value.length) { error.value = ut('k_d446258df978'); return; }
  busy.value = true;
  error.value = "";
  try {
    const result = await window.api.tiktokPublisher.matrixDistribute({
      taskIds: [...props.taskIds],
      accounts: picked.value.map((uid) => ({ uid, name: nameOf(uid) })),
      startAt: new Date(startAt.value).toISOString(),
      videoVariants: varied.value && videoVariants.value,
      captionVariants: varied.value && captionVariants.value,
    });
    emit("done", result);
    emit("close");
  } catch (e: any) {
    error.value = String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
  } finally {
    busy.value = false;
  }
}

const reasonText = (reason?: string) => (reason === "paused" ? ut('k_2d6055418185') : reason === "no_slot" ? ut('k_9364b9158db2') : "");
</script>

<template>
  <div v-if="open" class="vg-scope vg-backdrop" @click.self="emit('close')">
    <section class="vg-dialog vg-dialog--wide pmd" role="dialog" aria-modal="true" aria-labelledby="pmd-title" data-testid="publish-matrix-distribute">
      <header class="vg-dialog__head">
        <div class="vg-dialog__title">
          <span class="vg-dialog__title-icon"><Network :size="20" /></span>
          <div>
            <h2 id="pmd-title">{{ ut('k_4bab0c9ccf34') }}</h2>
            <p>{{ ut('k_f24ddc2bef8f') }} <b>{{ taskIds.length }}</b> {{ ut('k_fe328d200114') }}</p>
          </div>
        </div>
        <button type="button" class="vg-icon-btn" :aria-label="ut('k_6c14bd7f6f9e')" @click="emit('close')"><X :size="18" /></button>
      </header>

      <div class="vg-dialog__body pmd__body">
        <section class="pmd__section">
          <div class="pmd__section-head">
            <h3>{{ ut('k_8af5edc257e2') }}</h3>
            <span class="vg-toolbar__spacer" />
            <button type="button" class="vg-link" @click="toggleAll">{{ picked.length === connections.length ? ut('k_ba20eba2d62f') : ut('k_3e44b2a93338') }}</button>
            <button type="button" class="vg-link vg-link--muted pmd__rules" @click="emit('manage-accounts')"><Settings :size="12" />{{ ut('k_9943e92ab701') }}</button>
          </div>
          <p v-if="!connections.length" class="vg-muted pmd__empty">{{ ut('k_156df7b8ecb0') }}</p>
          <div v-for="group in groups" :key="group.name" class="pmd__group">
            <button v-if="groups.length > 1" type="button" class="pmd__group-name" @click="toggleGroup(group.uids)">
              {{ group.name }} <em>{{ group.uids.filter((u) => picked.includes(u)).length }}/{{ group.uids.length }}</em>
            </button>
            <div class="pmd__accounts">
              <button
                v-for="uid in group.uids"
                :key="uid"
                type="button"
                class="pmd__account"
                :class="{ 'is-on': picked.includes(uid), 'is-paused': accountOf(uid).paused }"
                :data-testid="`matrix-account-${uid}`"
                @click="toggle(uid)"
              >
                <span class="pmd__check"><Check v-if="picked.includes(uid)" :size="12" /></span>
                <span class="pmd__account-name">{{ nameOf(uid) }}</span>
                <small v-if="accountOf(uid).paused">{{ ut('k_86a833b9c8fd') }}</small>
                <small v-else>{{ ut('k_53259b8e6532', [accountOf(uid).dailyLimit]) }}</small>
              </button>
            </div>
          </div>
        </section>

        <section class="pmd__section">
          <h3>{{ ut('k_f9849b96a0e9') }}</h3>
          <input v-model="startAt" class="vg-input pmd__time" type="datetime-local" data-testid="matrix-start-at" />
        </section>

        <section class="pmd__section">
          <label class="vg-switch pmd__switch" :class="{ 'is-on': varied }">
            <input v-model="varied" type="checkbox" class="pmd__sr" />
            <span class="vg-switch__track" />
            <span>
              <b>{{ ut('k_57f477e21910') }}</b>
              <small>{{ ut('k_b9d329df0dcb') }}</small>
            </span>
          </label>
          <button type="button" class="vg-link vg-link--muted pmd__adv" @click="showAdvanced = !showAdvanced">{{ showAdvanced ? ut('k_5d5815647c76') : ut('k_dd07e641ca66') }}</button>
          <div v-if="showAdvanced && varied" class="pmd__adv-body">
            <label class="pmd__check-line"><input v-model="videoVariants" type="checkbox" />{{ ut('k_844551122bbc') }}</label>
            <label class="pmd__check-line"><input v-model="captionVariants" type="checkbox" />{{ ut('k_530d1b4a5d80') }}</label>
          </div>
        </section>

        <section v-if="preview" class="pmd__preview" data-testid="matrix-preview">
          <p>
            {{ ut('k_0d82d6e3079b') }} <b>{{ preview.total }}</b> {{ ut('k_4e7d008af929') }}
            <template v-if="preview.total">{{ ut('k_f7525ab1edf3', [fmt(preview.first), fmt(preview.last)]) }}</template>
          </p>
          <ul>
            <li v-for="row in preview.perAccount" :key="row.uid" :class="{ 'is-skip': row.skip }">
              <span class="pmd__account-name">{{ nameOf(row.uid) }}</span>
              <span v-if="row.skip">{{ reasonText(row.skip) }}</span>
              <span v-else>{{ ut('k_be8ecd3fa3ec', [row.count, fmt(row.first!)]) }}</span>
            </li>
          </ul>
          <small class="vg-muted">{{ ut('k_6e8dc4340905') }}</small>
        </section>

        <p v-if="photoIds.length" class="vg-notice pmd__warn"><Info :size="14" />{{ ut('k_photo_once') }}</p>
        <p v-if="productWarning" class="vg-notice pmd__warn"><AlertTriangle :size="14" />{{ ut('k_923f09ca8cf8') }}</p>
        <p v-if="error" class="vg-notice vg-notice--danger">{{ error }}</p>
      </div>

      <footer class="vg-dialog__foot">
        <span class="vg-muted">{{ ut('k_262a3afea408', [picked.length]) }}</span>
        <div class="vg-dialog__foot-actions">
          <button type="button" class="vg-btn" @click="emit('close')">{{ ut('k_4d0b4688c787') }}</button>
          <button type="button" class="vg-btn vg-btn--primary" :disabled="busy || !picked.length || !preview?.total" data-testid="matrix-confirm" @click="confirm">
            <LoaderCircle v-if="busy" :size="14" class="vg-spin" />{{ ut('k_64c63398e127') }}
          </button>
        </div>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.pmd__body { display: flex; flex-direction: column; gap: 16px; }
.pmd__section { display: flex; flex-direction: column; gap: 8px; }
.pmd__section h3 { margin: 0; font-size: 14px; font-weight: 700; color: var(--theme-text); }
.pmd__section-head { display: flex; align-items: center; gap: 12px; }
.pmd__rules { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
.pmd__empty { margin: 0; font-size: 13px; }
.pmd__group { display: flex; flex-direction: column; gap: 6px; }
.pmd__group-name { align-self: flex-start; padding: 0; border: 0; background: none; color: var(--theme-text-muted); font-size: 12px; font-weight: 600; cursor: pointer; }
.pmd__group-name em { font-style: normal; margin-left: 4px; }
.pmd__accounts { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 6px; }
.pmd__account { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 8px; padding: 8px 10px; border: 1px solid var(--theme-border); border-radius: var(--vg-radius-sm); background: var(--theme-panel-soft); color: var(--theme-text); text-align: left; cursor: pointer; font-size: 13px; }
.pmd__account.is-on { border-color: var(--vg-accent-line); background: var(--vg-accent-soft); }
.pmd__account.is-paused { opacity: 0.6; }
.pmd__account small { color: var(--theme-text-muted); font-size: 12px; }
.pmd__account-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.pmd__check { width: 16px; height: 16px; display: inline-flex; align-items: center; justify-content: center; border: 1px solid var(--theme-border-control); border-radius: 4px; color: var(--km-brand-text); }
.pmd__account.is-on .pmd__check { border-color: var(--vg-accent-line); }
.pmd__time { max-width: 260px; }
.pmd__switch { display: flex; align-items: flex-start; gap: 10px; cursor: pointer; }
.pmd__switch b { display: block; font-size: 13px; color: var(--theme-text); }
.pmd__switch small { display: block; margin-top: 2px; font-size: 12px; color: var(--theme-text-muted); line-height: 1.5; }
.pmd__sr { position: absolute; opacity: 0; width: 1px; height: 1px; }
.pmd__adv { align-self: flex-start; font-size: 12px; }
.pmd__adv-body { display: flex; flex-direction: column; gap: 6px; padding: 8px 10px; border-radius: var(--vg-radius-sm); background: var(--theme-panel-soft); }
.pmd__check-line { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--theme-text); }
.pmd__preview { padding: 10px 12px; border: 1px solid var(--vg-accent-line); border-radius: var(--vg-radius-sm); background: var(--vg-accent-soft); font-size: 13px; }
.pmd__preview p { margin: 0 0 6px; color: var(--theme-text); }
.pmd__preview ul { list-style: none; margin: 0 0 4px; padding: 0; display: flex; flex-direction: column; gap: 2px; max-height: 140px; overflow-y: auto; }
.pmd__preview li { display: flex; justify-content: space-between; gap: 12px; color: var(--theme-text-muted); }
.pmd__preview li.is-skip { color: var(--theme-danger, #d14343); }
.pmd__warn { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 13px; }
</style>
