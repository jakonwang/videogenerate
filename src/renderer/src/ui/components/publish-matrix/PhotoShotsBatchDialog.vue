<script setup lang="ts">
/** 多个款一起出图：选拍法和张数，看清总张数和大概点数再开始。关掉窗口后台接着出。 */
import { computed, ref, watch } from "vue";
import { Camera, Info, Sparkles, X } from "lucide-vue-next";
import { ut } from "@/lib/uiText";
import { PHOTO_SHOT_KINDS, type PhotoShotKind } from "../../../../../shared/photoShots";

const props = defineProps<{ open: boolean; products: Array<{ id: string; name: string }> }>();
const emit = defineEmits<{ (e: "close"): void; (e: "started", result: { queued: number; skipped: string[] }): void }>();

const KIND_TEXT: Record<PhotoShotKind, string> = { wear: "k_photo_shot_wear", hold: "k_photo_shot_hold", life: "k_photo_shot_life" };
const kinds = ref<PhotoShotKind[]>([...PHOTO_SHOT_KINDS]);
const each = ref(1);
/** 一张图多少点；查不到就不显示 */
const points = ref<number | null>(null);
const busy = ref(false);
const error = ref("");
const total = computed(() => props.products.length * kinds.value.length * each.value);

watch(() => props.open, async (open) => {
  if (!open) return;
  error.value = "";
  if (points.value !== null) return;
  const pricing = await window.api.cloud?.pricing?.().catch(() => null);
  if (pricing?.ok) points.value = pricing.models.find((model) => model.capability === "image" && model.enabled && /nano-banana-2\.1/.test(model.model))?.points ?? pricing.defaults.points.image;
});

const toggle = (kind: PhotoShotKind) => {
  kinds.value = PHOTO_SHOT_KINDS.filter((item) => (item === kind ? !kinds.value.includes(item) : kinds.value.includes(item)));
};
async function start() {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    emit("started", await window.api.tiktokPublisher.startPhotoShotsBatch({ productIds: props.products.map((item) => item.id), kinds: [...kinds.value], each: each.value }));
  } catch (e) {
    error.value = String((e as Error)?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div v-if="open" class="vg-scope vg-backdrop">
    <section class="vg-dialog" role="dialog" aria-modal="true" aria-labelledby="psb-title" data-testid="photo-batch-dialog" @keydown.esc.stop="emit('close')">
      <header class="vg-dialog__head">
        <div class="vg-dialog__title">
          <span class="vg-dialog__title-icon"><Camera :size="20" /></span>
          <div>
            <h2 id="psb-title">{{ ut('k_photo_batch_title', [products.length]) }}</h2>
            <p>{{ ut('k_photo_batch_sub') }}</p>
          </div>
        </div>
        <button type="button" class="vg-icon-btn" :aria-label="ut('k_6c14bd7f6f9e')" @click="emit('close')"><X :size="18" /></button>
      </header>
      <div class="vg-dialog__body psb__body">
        <div class="psb__bar">
          <div class="vg-seg vg-seg--sm">
            <button v-for="kind in PHOTO_SHOT_KINDS" :key="kind" type="button" class="vg-seg__btn" :class="{ 'is-active': kinds.includes(kind) }" :aria-pressed="kinds.includes(kind)" :data-testid="`photo-batch-kind-${kind}`" @click="toggle(kind)">{{ ut(KIND_TEXT[kind]) }}</button>
          </div>
          <label class="psb__each">{{ ut('k_photo_shot_each') }}
            <select v-model.number="each" class="vg-select" data-testid="photo-batch-each"><option v-for="n in 3" :key="n" :value="n">{{ ut('k_photo_n', [n]) }}</option></select>
          </label>
        </div>
        <p class="psb__total" data-testid="photo-batch-total">
          <span>{{ ut('k_photo_batch_total', [products.length, kinds.length * each]) }}</span><b>{{ ut('k_photo_n', [total]) }}</b>
        </p>
        <p v-if="points !== null && total" class="psb__total"><span>{{ ut('k_photo_batch_points') }}</span><b>{{ ut('k_photo_batch_points_n', [points * total, points * total * 2]) }}</b></p>
        <p class="psb__hint"><Info :size="14" />{{ ut('k_photo_shot_cost') }}</p>
        <p v-if="error" class="vg-field__error">{{ error }}</p>
      </div>
      <footer class="vg-dialog__foot">
        <div class="vg-dialog__foot-actions">
          <button type="button" class="vg-btn" @click="emit('close')">{{ ut('k_4d0b4688c787') }}</button>
          <button type="button" class="vg-btn vg-btn--primary" :disabled="busy || !total" data-testid="photo-batch-start" @click="start"><Sparkles :size="15" />{{ ut('k_photo_shot_start', [total]) }}</button>
        </div>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.psb__body { display: flex; flex-direction: column; gap: var(--km-space-16); }
.psb__bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--km-space-12); }
.psb__each { display: inline-flex; align-items: center; gap: var(--km-space-8); font-size: 13px; color: var(--km-body); }
.psb__each .vg-select { height: var(--km-control-sm); }
.psb__total { margin: 0; display: flex; justify-content: space-between; gap: var(--km-space-12); font-size: 13px; color: var(--km-body); }
.psb__total b { font-weight: 600; color: var(--km-text); font-variant-numeric: tabular-nums; }
.psb__hint { margin: 0; display: flex; align-items: flex-start; gap: var(--km-space-6); font-size: 13px; line-height: 1.5; color: var(--km-muted); }
.psb__hint svg { flex: none; margin-top: 3px; }
</style>
