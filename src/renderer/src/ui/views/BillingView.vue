<script setup lang="ts">
import { askConfirm } from '@/lib/askUser'
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { CalendarClock, Crown, LaptopMinimal, LoaderCircle, LogOut, ReceiptText, Smartphone, RefreshCw, ShieldCheck, UserRound, WifiOff } from 'lucide-vue-next'
import type { CloudDevice, CloudOrder } from '../../../../shared/cloud/types'
import KmPageHead from '../components/km/KmPageHead.vue'
import CloudPurchasePanel from '../components/cloud/CloudPurchasePanel.vue'
import CloudCreditsPanel from '../components/cloud/CloudCreditsPanel.vue'
import { useCloudAuthStore } from '@/stores/cloudAuth'

const PERMANENT_AT = 253402214400000

const { t, locale } = useI18n()
const route = useRoute()
const router = useRouter()
const cloudAuth = useCloudAuthStore()

const loading = ref(false)
const devices = ref<CloudDevice[]>([])
const maxDevices = ref(0)
const maxMobileDevices = ref(1)
const orders = ref<CloudOrder[]>([])
const supportContact = ref('')
const message = ref<{ tone: 'accent' | 'danger'; text: string } | null>(null)
const unbinding = ref('')
const creditsKey = ref(0)
const membershipActive = computed(() => Boolean(status.value?.unlimited || (status.value?.planExpiresAt ?? 0) > Date.now()))

const status = computed(() => cloudAuth.status)
const lockedFeature = computed(() => (typeof route.query.feature === 'string' ? route.query.feature : ''))

function formatTime(value?: number | null) {
  if (!value) return '—'
  if (value >= PERMANENT_AT) return t('cloud.membership.permanent')
  return new Date(value).toLocaleString(locale.value)
}

const planLabel = computed(() => {
  const s = status.value
  if (!s) return '—'
  if (s.mode === 'off' && !s.loggedIn) return t('cloud.membership.internalBuild')
  if (s.unlimited) return t('cloud.membership.unlimited')
  return s.planName || t('cloud.membership.none')
})

const expiresLabel = computed(() => {
  const s = status.value
  if (!s) return '—'
  if (s.unlimited) return t('cloud.membership.unlimited')
  return formatTime(s.planExpiresAt)
})

async function load() {
  loading.value = true
  try {
    await cloudAuth.refresh()
    if (!status.value?.loggedIn) return
    creditsKey.value += 1
    const [me, orderList, config] = await Promise.all([window.api.cloud.me(), window.api.cloud.listOrders(), window.api.cloud.getConfig()])
    if (me.ok) {
      devices.value = me.devices
      maxDevices.value = me.entitlement.maxDevices
      maxMobileDevices.value = me.entitlement.maxMobileDevices ?? 1
    }
    if (orderList.ok) orders.value = orderList.items
    if (config.ok) supportContact.value = String(config.values['support.contact'] ?? '')
  } finally {
    loading.value = false
  }
}

async function unbind(device: CloudDevice) {
  if (!(await askConfirm(t('cloud.membership.unbindConfirm'), { danger: true }))) return
  unbinding.value = device.id
  message.value = null
  try {
    const result = await window.api.cloud.unbindDevice(device.id)
    if (!result.ok) {
      message.value = { tone: 'danger', text: result.error }
      return
    }
    devices.value = result.devices
    cloudAuth.setStatus(result.status)
    if (device.machineId === status.value?.machineId && status.value.mode === 'enforced') void router.replace('/login')
  } finally {
    unbinding.value = ''
  }
}

async function logout() {
  if (!(await askConfirm(t('cloud.membership.logoutConfirm')))) return
  const result = await window.api.cloud.logout()
  if (result.ok) cloudAuth.setStatus(result.status)
  devices.value = []
  orders.value = []
  if (result.ok && result.status.mode === 'enforced') void router.replace('/login')
}

onMounted(() => void load())
</script>

<template>
  <div class="vg-scope vg-page membership" data-testid="membership-page">
    <KmPageHead :icon="ShieldCheck" :title="t('cloud.membership.title')" :desc="t('cloud.membership.desc')">
      <button class="vg-btn" type="button" :disabled="loading" @click="load">
        <LoaderCircle v-if="loading" :size="15" class="vg-spin" />
        <RefreshCw v-else :size="15" />
        {{ t('cloud.membership.refresh') }}
      </button>
      <button v-if="status?.loggedIn" class="vg-btn vg-btn--ghost" type="button" data-testid="membership-logout" @click="logout">
        <LogOut :size="15" /> {{ t('cloud.membership.logout') }}
      </button>
      <RouterLink v-else class="vg-btn vg-btn--primary" to="/login">{{ t('cloud.login.submitLogin') }}</RouterLink>
    </KmPageHead>

    <div v-if="lockedFeature" class="vg-notice vg-notice--warning"><span>{{ t('cloud.membership.featureLocked') }}</span></div>
    <div v-if="status?.offline && status.tokenExpiresAt" class="vg-notice vg-notice--warning">
      <WifiOff :size="15" /><span>{{ t('cloud.membership.offline', { time: formatTime(status.tokenExpiresAt) }) }}</span>
    </div>
    <div v-if="status?.mode === 'off'" class="vg-notice"><span>{{ t('cloud.membership.internalBuild') }}</span></div>
    <div v-if="message" class="vg-notice" :class="message.tone === 'danger' ? 'vg-notice--danger' : 'vg-notice--accent'"><span>{{ message.text }}</span></div>

    <section class="vg-stats">
      <div class="vg-stat">
        <span class="vg-stat__icon"><UserRound :size="17" /></span>
        <span class="vg-stat__body"><span class="vg-stat__label">{{ t('cloud.membership.account') }}</span><span class="vg-stat__value membership__stat-text">{{ status?.account || '—' }}</span></span>
      </div>
      <div class="vg-stat">
        <span class="vg-stat__icon vg-stat__icon--violet"><Crown :size="17" /></span>
        <span class="vg-stat__body"><span class="vg-stat__label">{{ t('cloud.membership.plan') }}</span><span class="vg-stat__value membership__stat-text" data-testid="membership-plan">{{ planLabel }}</span></span>
      </div>
      <div class="vg-stat">
        <span class="vg-stat__icon vg-stat__icon--amber"><CalendarClock :size="17" /></span>
        <span class="vg-stat__body"><span class="vg-stat__label">{{ t('cloud.membership.expires') }}</span><span class="vg-stat__value membership__stat-text">{{ expiresLabel }}</span></span>
      </div>
    </section>

    <div v-if="status?.loggedIn" class="membership__layout">
      <div class="vg-stack">
        <CloudPurchasePanel v-if="!status.unlimited" @activated="load" />
        <CloudCreditsPanel v-if="creditsKey > 0" :refresh-key="creditsKey" :membership-active="membershipActive" />
      </div>

      <aside class="vg-stack">
        <section class="vg-card vg-card--flush">
          <div class="vg-card__head">
            <span class="vg-card__title"><LaptopMinimal :size="16" /> {{ t('cloud.membership.devices') }}</span>
            <small class="vg-muted membership__limit">{{ maxDevices === 0 ? t('cloud.membership.devicesUnlimited') : t('cloud.membership.devicesDesc', { max: maxDevices, mobile: maxMobileDevices }) }}</small>
          </div>
          <div v-for="device in devices" :key="device.id" class="membership__device">
            <component :is="/android|ios/i.test(device.platform) ? Smartphone : LaptopMinimal" :size="17" />
            <span class="vg-list__main">
              <span class="vg-list__title">{{ device.name || device.id }} <span v-if="device.machineId === status?.machineId" class="km-tag success">{{ t('cloud.membership.thisDevice') }}</span></span>
              <span class="vg-list__sub">{{ device.platform }} · {{ t('cloud.membership.lastSeen', { time: formatTime(device.lastSeenAt) }) }}</span>
            </span>
            <button type="button" class="vg-btn vg-btn--sm vg-btn--ghost" :disabled="unbinding === device.id" @click="unbind(device)">{{ t('cloud.membership.unbind') }}</button>
          </div>
          <div v-if="!devices.length" class="vg-empty"><p>—</p></div>
        </section>

        <section class="vg-card vg-card--flush">
          <div class="vg-card__head">
            <span class="vg-card__title"><ReceiptText :size="16" /> {{ t('cloud.membership.ordersTitle') }}</span>
          </div>
          <table v-if="orders.length" class="vg-table vg-table--compact">
            <tbody>
              <tr v-for="order in orders.slice(0, 12)" :key="order.orderNo">
                <td>{{ order.planName }}</td>
                <td class="num">¥{{ (order.amountFen / 100).toFixed(2) }}</td>
                <td>
                  <span class="km-tag" :class="order.status === 'paid' ? 'success' : order.status === 'refunded' ? 'danger' : order.status === 'closed' ? 'neutral' : 'warning'">
                    {{ t(`cloud.orderStatus.${order.status}`) }}
                  </span>
                </td>
                <td class="vg-secondary vg-num">{{ formatTime(order.paidAt || order.createdAt) }}</td>
              </tr>
            </tbody>
          </table>
          <div v-else class="vg-empty"><p>{{ t('cloud.membership.noOrders') }}</p></div>
        </section>
      </aside>
    </div>

    <p v-if="supportContact" class="vg-muted membership__support">{{ t('cloud.membership.support', { contact: supportContact }) }}</p>
  </div>
</template>

<style scoped>
.membership { width: min(1408px, 100%); margin: 0 auto; }
.membership__stat-text { overflow: hidden; font-size: 18px; text-overflow: ellipsis; }
.membership__layout { display: grid; grid-template-columns: minmax(0, 1fr) minmax(340px, 430px); gap: 14px; align-items: start; }
.membership__limit { margin-left: auto; font-size: 12px; }
.membership__device { display: flex; align-items: center; gap: 12px; padding: 10px 16px; border-top: 1px solid var(--km-line); }
.membership__device > svg { flex: none; color: var(--km-muted); }
@media (max-width: 1060px) { .membership__layout { grid-template-columns: minmax(0, 1fr); } }
.membership__support { font-size: 12px; }
</style>
