<script setup lang="ts">
import { ref } from 'vue'
import { LoaderCircle } from 'lucide-vue-next'
import type { CloudDevice } from '../../../shared/cloud/types'
import { errorText } from './util'

/** 小窗口里的登录：接手要用账号确认另一台停下了。密码只交给登录接口，不留、不打印 */
const props = defineProps<{ account?: string; submitText: string }>()
const emit = defineEmits<{ done: []; back: [] }>()

const REASONS: Record<string, string> = {
  not_logged_in: '登录没成功，再试一次',
  no_entitlement: '这个账号还没有有效会员，换一个账号，或先续费再来',
  device_limit: '这个会员能用的电脑数已经满了，先解绑一台',
  expired: '授权过期了，连上网再试一次',
  invalid_token: '授权没通过，再登录一次',
  clock_rollback: '这台电脑的时间不对，先校准时间',
  account_disabled: '这个账号已停用，请联系客服',
  identity_unconfirmed: '身份还没确认，请联网后重试；这台电脑登录过别家店的成员账号时，要原店主先登录一次',
  offline_too_long: '断网太久了，联网后才能继续用',
}

const account = ref(props.account || '')
const password = ref('')
const busy = ref(false)
const error = ref('')
const devices = ref<CloudDevice[]>([])
const confirming = ref('')

const failText = (result: { error: string; code: string }) => (result.code === 'NETWORK' ? '连不上网，检查网络后再试' : result.error)

async function submit() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const result = await window.api.cloud.login({ account: account.value.trim(), password: password.value })
    password.value = ''
    if (!result.ok) { error.value = failText(result); return }
    if (result.status.licensed) { emit('done'); return }
    const reason = result.activation.ok ? result.status.reason : result.activation.reason
    if (reason === 'device_limit' && !result.activation.ok) devices.value = result.activation.devices ?? []
    if (!devices.value.length) error.value = REASONS[reason] || '登录没成功，再试一次'
  } catch (cause) {
    error.value = errorText(cause)
  } finally {
    busy.value = false
  }
}

async function unbind(device: CloudDevice) {
  if (confirming.value !== device.id) { confirming.value = device.id; return }
  busy.value = true
  error.value = ''
  try {
    const result = await window.api.cloud.unbindDevice(device.id)
    if (!result.ok) { error.value = failText(result); return }
    if (result.status.licensed) { emit('done'); return }
    devices.value = result.devices
    error.value = REASONS[result.status.reason] || '还没通过，再试一次'
  } catch (cause) {
    error.value = errorText(cause)
  } finally {
    busy.value = false
    confirming.value = ''
  }
}
</script>

<template>
  <section v-if="devices.length" class="mv" data-testid="moving-devices">
    <div class="mv__main">
      <h1>电脑数满了，先解绑一台</h1>
      <p>解绑后那台要重新登录才能用。请选已经停手的旧电脑。</p>
      <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><span>{{ error }}</span></div>
      <div class="vg-list mv-login__devices">
        <div v-for="device in devices" :key="device.id" class="vg-list__item">
          <span class="vg-list__main">
            <span class="vg-list__title">{{ device.name || '没有名字的电脑' }}</span>
            <span class="vg-list__sub">上次使用 {{ new Date(device.lastSeenAt).toLocaleString('zh-CN') }}</span>
          </span>
          <button type="button" class="vg-btn vg-btn--sm" :class="{ 'vg-btn--danger': confirming === device.id }" :disabled="busy" @click="unbind(device)">{{ confirming === device.id ? '确定解绑' : '解绑' }}</button>
        </div>
      </div>
    </div>
    <footer class="mv__foot"><button type="button" class="vg-btn" :disabled="busy" @click="emit('back')">返回</button></footer>
  </section>

  <form v-else class="mv" data-testid="moving-login" @submit.prevent="submit">
    <div class="mv__main">
      <h1>先登录 KLIPMILL 账号</h1>
      <p>和旧电脑用同一个账号，才知道那台有没有停下。</p>
      <div class="vg-field">
        <label for="moving-account">账号</label>
        <input id="moving-account" v-model="account" class="vg-input" autocomplete="username" required />
      </div>
      <div class="vg-field">
        <label for="moving-password">密码</label>
        <input id="moving-password" v-model="password" class="vg-input" type="password" autocomplete="current-password" required />
      </div>
      <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><span>{{ error }}</span></div>
    </div>
    <footer class="mv__foot">
      <button type="button" class="vg-btn" :disabled="busy" @click="emit('back')">返回</button>
      <button type="submit" class="vg-btn vg-btn--primary" :disabled="busy"><LoaderCircle v-if="busy" :size="16" class="vg-spin" /> {{ busy ? '正在登录…' : submitText }}</button>
    </footer>
  </form>
</template>

<style scoped>
.mv-login__devices { border: 1px solid var(--km-border); border-radius: var(--km-radius-md); }
</style>
