<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { ref, watch } from "vue";
import { Check, Cloud, LoaderCircle, X } from "lucide-vue-next";
import { GEELARK_PLATFORMS, GEELARK_PLATFORM_KEYS, type GeelarkPlatform } from "../../../../../shared/geelark";

type Status = { configured: boolean; baseUrl: string; appId: string; maskedKey: string; maskedToken: string; platforms: GeelarkPlatform[] };
const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ (e: "close"): void; (e: "changed", status: Status): void }>();

const status = ref<Status | null>(null);
const appId = ref("");
const apiKey = ref("");
const accessToken = ref("");
const baseUrl = ref("");
const platforms = ref<GeelarkPlatform[]>(["tiktok"]);
const showAdvanced = ref(false);
const busy = ref(false);
const message = ref("");
const error = ref("");

const clean = (e: any) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

watch(() => props.open, async (open) => {
  if (!open) return;
  message.value = "";
  error.value = "";
  apiKey.value = "";
  accessToken.value = "";
  status.value = await window.api.tiktokPublisher.geelarkStatus();
  appId.value = status.value.appId;
  baseUrl.value = status.value.baseUrl;
  platforms.value = [...status.value.platforms];
}, { immediate: true });

function togglePlatform(platform: GeelarkPlatform) {
  platforms.value = platforms.value.includes(platform) ? platforms.value.filter((p) => p !== platform) : [...platforms.value, platform];
}

async function save() {
  if (!platforms.value.length) { error.value = ut('k_730b32a3f846'); return; }
  busy.value = true;
  error.value = "";
  message.value = "";
  try {
    status.value = await window.api.tiktokPublisher.geelarkSave({ appId: appId.value, apiKey: apiKey.value, accessToken: accessToken.value, baseUrl: baseUrl.value, platforms: [...platforms.value] });
    apiKey.value = "";
    accessToken.value = "";
    if (status.value.configured) {
      const result = await window.api.tiktokPublisher.geelarkTest();
      message.value = ut('k_f5d313477415', [result.phones]);
    }
    emit("changed", status.value);
  } catch (e) {
    error.value = clean(e);
  } finally {
    busy.value = false;
  }
}

async function disconnect() {
  status.value = await window.api.tiktokPublisher.geelarkClear();
  appId.value = "";
  emit("changed", status.value);
}
</script>

<template>
  <div v-if="open" class="vg-scope vg-backdrop" @click.self="emit('close')">
    <section class="vg-dialog glc" role="dialog" aria-modal="true" aria-labelledby="glc-title" data-testid="geelark-connect">
      <header class="vg-dialog__head">
        <div class="vg-dialog__title">
          <span class="vg-dialog__title-icon"><Cloud :size="20" /></span>
          <div>
            <h2 id="glc-title">{{ ut('k_da940692e7a6') }}</h2>
            <p>{{ ut('k_56ff4011a743') }}</p>
          </div>
        </div>
        <button type="button" class="vg-icon-btn" :aria-label="ut('k_6c14bd7f6f9e')" @click="emit('close')"><X :size="18" /></button>
      </header>

      <div class="vg-dialog__body glc__body">
        <div class="glc__status" :class="{ 'is-on': status?.configured }">
          <span class="glc__dot" />{{ status?.configured ? ut('k_ed4d9a2cd312', [status.maskedToken || status.maskedKey]) : ut('k_f2f3e9803ccb') }}
        </div>
        <label class="vg-field">
          <span class="vg-field__label">App ID</span>
          <input v-model="appId" class="vg-input" :placeholder="ut('k_65c6851d9239')" data-testid="geelark-app-id" />
        </label>
        <label class="vg-field">
          <span class="vg-field__label">API Key</span>
          <input v-model="apiKey" class="vg-input" type="password" autocomplete="new-password" :placeholder="status?.maskedKey ? ut('k_f8bb91d0d8c0', [status.maskedKey]) : ut('k_831b6d467713')" data-testid="geelark-api-key" />
        </label>

        <div class="glc__platforms">
          <span class="vg-field__label">{{ ut('k_c37d4775470a') }}</span>
          <div class="glc__chips">
            <button v-for="key in GEELARK_PLATFORM_KEYS" :key="key" type="button" class="glc__chip" :class="{ 'is-on': platforms.includes(key) }" :data-testid="`geelark-platform-${key}`" @click="togglePlatform(key)">
              <span class="glc__check"><Check v-if="platforms.includes(key)" :size="12" /></span>{{ GEELARK_PLATFORMS[key].label }}
            </button>
          </div>
          <small class="vg-muted">{{ ut('k_a7214f3d3c61') }}</small>
        </div>

        <button type="button" class="vg-link vg-link--muted glc__adv" @click="showAdvanced = !showAdvanced">{{ showAdvanced ? ut('k_3d70d528e945') : ut('k_ef4b1052d492') }}</button>
        <template v-if="showAdvanced">
          <label class="vg-field">
            <span class="vg-field__label">{{ ut('k_f9f8ec9196ff') }}</span>
            <input v-model="accessToken" class="vg-input" type="password" autocomplete="new-password" :placeholder="status?.maskedToken ? ut('k_f8bb91d0d8c0', [status.maskedToken]) : ''" />
          </label>
          <label class="vg-field">
            <span class="vg-field__label">{{ ut('k_29f5babee110') }}</span>
            <input v-model="baseUrl" class="vg-input" placeholder="https://openapi.geelark.com" data-testid="geelark-base-url" />
          </label>
        </template>
        <p class="vg-muted glc__hint">{{ ut('k_8af50b6416ac') }}</p>
        <p v-if="message" class="vg-notice" data-testid="geelark-message">{{ message }}</p>
        <p v-if="error" class="vg-notice vg-notice--danger">{{ error }}</p>
      </div>

      <footer class="vg-dialog__foot">
        <button v-if="status?.configured" type="button" class="vg-btn vg-btn--ghost" @click="disconnect">{{ ut('k_28fb7cedb1f7') }}</button>
        <span v-else />
        <div class="vg-dialog__foot-actions">
          <button type="button" class="vg-btn" @click="emit('close')">{{ ut('k_6c14bd7f6f9e') }}</button>
          <button type="button" class="vg-btn vg-btn--primary" :disabled="busy" data-testid="geelark-save" @click="save">
            <LoaderCircle v-if="busy" :size="14" class="vg-spin" />{{ ut('k_cbd63885a73e') }}
          </button>
        </div>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.glc { width: min(560px, 100%); }
.glc__body { display: flex; flex-direction: column; gap: 12px; }
.glc__status { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-radius: var(--vg-radius-sm); background: var(--theme-panel-soft); font-size: 13px; color: var(--theme-text-muted); }
.glc__status.is-on { color: var(--vg-green); }
.glc__dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; }
.glc__platforms { display: flex; flex-direction: column; gap: 6px; }
.glc__chips { display: flex; flex-wrap: wrap; gap: 6px; }
.glc__chip { display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px; border: 1px solid var(--theme-border); border-radius: var(--vg-radius-sm); background: var(--theme-panel-soft); color: var(--theme-text); font-size: 13px; cursor: pointer; }
.glc__chip.is-on { border-color: var(--vg-accent-line); background: var(--vg-accent-soft); }
.glc__check { width: 14px; height: 14px; display: inline-flex; align-items: center; justify-content: center; border: 1px solid var(--theme-border-control); border-radius: 3px; color: var(--km-brand-text); }
.glc__adv { align-self: flex-start; font-size: 12px; }
.glc__hint { margin: 0; font-size: 12px; }
</style>
