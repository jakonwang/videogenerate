<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { CheckCircle2, Copy, Loader2, RefreshCw, ShieldAlert, ShieldCheck, Smartphone, X } from 'lucide-vue-next'
import type { ProductResearchFirewall, ProductResearchPairing } from '../../../../../shared/productResearch'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: []; paired: [deviceName: string] }>()

const pairing = ref<ProductResearchPairing | null>(null)
const loading = ref(false)
const error = ref('')
const now = ref(Date.now())
const pairedName = ref('')
const firewall = ref<ProductResearchFirewall | null>(null)
const firewallBusy = ref(false)
const otherEndpoints = computed(() => (pairing.value?.endpoints || []).filter((item) => item !== pairing.value?.endpoint))
let knownDevices = new Set<string>()
let timer: ReturnType<typeof setInterval> | null = null

const remaining = computed(() => Math.max(0, Math.floor(((pairing.value?.expiresAt || 0) - now.value) / 1000)))
const expired = computed(() => Boolean(pairing.value) && remaining.value <= 0)
const remainingText = computed(() => `${Math.floor(remaining.value / 60)}:${String(remaining.value % 60).padStart(2, '0')}`)

async function checkFirewall() {
  try {
    firewall.value = await window.api.productResearch.firewallStatus()
  } catch {
    firewall.value = null
  }
}

async function allowFirewall() {
  firewallBusy.value = true
  try {
    firewall.value = await window.api.productResearch.allowFirewall()
  } catch {
    /* 用户在管理员确认框点了「否」 */
  } finally {
    firewallBusy.value = false
  }
}

async function generate() {
  loading.value = true
  error.value = ''
  pairedName.value = ''
  try {
    const snap = await window.api.productResearch.snapshot()
    knownDevices = new Set(snap.devices.filter((item) => item.connected).map((item) => item.id))
    pairing.value = await window.api.productResearch.createPairing()
    startWatch()
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    loading.value = false
  }
}

function startWatch() {
  stopWatch()
  const startedAt = Date.now()
  timer = setInterval(async () => {
    now.value = Date.now()
    if (expired.value || pairedName.value) return
    try {
      const snap = await window.api.productResearch.snapshot()
      const fresh = snap.devices.find((item) => item.connected && (!knownDevices.has(item.id) || item.pairedAt >= startedAt))
      if (fresh) {
        pairedName.value = fresh.name
        emit('paired', fresh.name)
        setTimeout(() => { if (props.open) emit('close') }, 1400)
      }
    } catch {
      /* keep polling */
    }
  }, 1500)
}

function stopWatch() {
  if (timer) { clearInterval(timer); timer = null }
}

function copy(text: string) {
  navigator.clipboard.writeText(text).catch(() => {})
}

watch(() => props.open, (open) => {
  if (open) { void generate(); void checkFirewall() }
  else { stopWatch(); pairing.value = null }
}, { immediate: true })

onBeforeUnmount(stopWatch)
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="vg-scope prd-backdrop" @click.self="emit('close')">
      <div class="prd-dialog" role="dialog" aria-modal="true">
        <div class="prd-dialog__head">
          <div class="prd-dialog__title">
            <span class="prd-dialog__title-icon"><Smartphone :size="20" /></span>
            <div>
              <h2>{{ ut('k_31307ff4cf37') }}</h2>
              <p>{{ ut('k_971b5bf3ca22') }}</p>
            </div>
          </div>
          <button class="prd-icon-btn" :aria-label="ut('k_6c14bd7f6f9e')" @click="emit('close')"><X :size="16" /></button>
        </div>
        <div v-if="firewall?.supported && !firewall.allowed" class="pair-firewall">
          <ShieldAlert :size="16" />
          <span>{{ ut('k_a08ac66267b1') }}</span>
          <button class="prd-btn prd-btn--primary prd-btn--sm" :disabled="firewallBusy" @click="allowFirewall">
            <Loader2 v-if="firewallBusy" :size="13" class="prd-spin" />{{ ut('k_dbba3920f1ab') }}
          </button>
        </div>
        <div v-else-if="firewall?.supported && firewall.allowed" class="pair-firewall pair-firewall--ok"><ShieldCheck :size="16" /><span>{{ ut('k_d4b5c47f9a24') }}</span></div>
        <div class="prd-dialog__body pair-body">
          <div class="pair-qr">
            <div v-if="loading" class="pair-qr__state"><Loader2 :size="26" class="prd-spin" /><span>{{ ut('k_47dd64d5a5b8') }}</span></div>
            <div v-else-if="error" class="pair-qr__state pair-qr__state--error"><span>{{ error }}</span><button class="prd-btn prd-btn--sm" @click="generate"><RefreshCw :size="13" />{{ ut('k_e2d53a6d3a6a') }}</button></div>
            <div v-else-if="pairedName" class="pair-qr__state pair-qr__state--ok"><CheckCircle2 :size="40" /><b>{{ ut('k_a679fa3cc1ec') }}</b><span>{{ ut('k_8615a7f618f5', [pairedName]) }}</span></div>
            <template v-else-if="pairing">
              <img :src="pairing.qrDataUrl" :alt="ut('k_8263f2b31738')" :class="{ 'is-expired': expired }" />
              <div v-if="expired" class="pair-qr__mask"><span>{{ ut('k_04526576449f') }}</span><button class="prd-btn prd-btn--primary prd-btn--sm" @click="generate"><RefreshCw :size="13" />{{ ut('k_2e19057052a3') }}</button></div>
            </template>
          </div>
          <div class="pair-info">
            <div class="pair-row">
              <span>{{ ut('k_e0cfbc3972e0') }}</span>
              <b class="pair-code">{{ pairing?.pairingCode || '------' }}</b>
              <button v-if="pairing" class="prd-icon-btn" :title="ut('k_7f53698e0bf3')" @click="copy(pairing.pairingCode)"><Copy :size="13" /></button>
            </div>
            <div class="pair-row">
              <span>{{ ut('k_86e118291ed4') }}</span>
              <code>{{ pairing?.endpoint || '-' }}</code>
              <button v-if="pairing" class="prd-icon-btn" :title="ut('k_3211e688d3b2')" @click="copy(pairing.endpoint)"><Copy :size="13" /></button>
            </div>
            <div v-if="otherEndpoints.length" class="pair-row pair-row--sub">
              <span>{{ ut('k_9e7023672282') }}</span>
              <small>{{ ut('k_6f58f093864c', [otherEndpoints.join('、')]) }}</small>
            </div>
            <div class="pair-row">
              <span>{{ ut('k_222460c095e3') }}</span>
              <span :class="expired ? 'prd-num-red' : 'prd-num-green'">{{ pairing ? (expired ? ut('k_1354374f768e') : remainingText) : '-' }}</span>
            </div>
            <ol class="pair-steps">
              <li>{{ ut('k_e25142e72a35') }}</li>
              <li>{{ ut('k_8364e1e4e5d5') }}</li>
              <li>{{ ut('k_878c73dfde08') }}</li>
            </ol>
            <div v-if="!pairedName && pairing && !expired" class="pair-waiting"><Loader2 :size="13" class="prd-spin" />{{ ut('k_865809d354c2') }}</div>
          </div>
        </div>
        <div class="prd-dialog__foot">
          <span class="prd-dialog__tip">{{ ut('k_8bc8f02e2d9e') }}</span>
          <div class="prd-dialog__foot-actions"><button class="prd-btn prd-btn--outline" @click="emit('close')">{{ ut('k_6c14bd7f6f9e') }}</button></div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.pair-body { flex-direction: row; gap: 18px; align-items: stretch; }
.pair-qr { position: relative; width: 210px; height: 210px; flex-shrink: 0; border-radius: 12px; background: #fff; display: flex; align-items: center; justify-content: center; overflow: hidden; border: 1px solid var(--theme-border); }
.pair-qr img { width: 100%; height: 100%; object-fit: contain; }
.pair-qr img.is-expired { filter: blur(3px) grayscale(1); opacity: .5; }
.pair-qr__mask { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; color: #111; font-weight: 600; }
.pair-qr__state { display: flex; flex-direction: column; align-items: center; gap: 8px; color: #374151; font-size: 12px; text-align: center; padding: 12px; }
.pair-qr__state--error { color: #b91c1c; }
.pair-qr__state--ok { color: #047857; }
.pair-qr__state--ok b { font-size: 16px; }
.pair-info { flex: 1; display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.pair-row { display: flex; align-items: center; gap: 10px; }
.pair-row > span:first-child { width: 60px; color: var(--theme-text-muted); font-size: 12px; flex-shrink: 0; }
.pair-row code { font-size: 12px; padding: 4px 8px; border-radius: 6px; background: var(--theme-panel-soft); border: 1px solid var(--theme-border); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pair-code { font-size: 22px; letter-spacing: 4px; color: var(--km-brand-text); font-variant-numeric: tabular-nums; }
.pair-steps { margin: 4px 0 0; padding-left: 18px; color: var(--theme-text-secondary); font-size: 12px; line-height: 1.7; }
.pair-row--sub small { color: var(--theme-text-muted); font-size: 12px; line-height: 1.5; }
.pair-firewall { display: flex; align-items: center; gap: 8px; margin: 0 20px; padding: 8px 12px; border-radius: 8px; background: #fff7ed; color: #9a3412; font-size: 12px; }
.pair-firewall span { flex: 1; }
.pair-firewall--ok { background: #ecfdf5; color: #047857; }
.pair-waiting { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--km-brand-text); }
@media (max-width: 620px) { .pair-body { flex-direction: column; align-items: center; } }
</style>
