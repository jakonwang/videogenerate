<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { AlertTriangle, CheckCircle2, CirclePause, FolderOpen, Info, LoaderCircle, Minus, PackageCheck, X } from 'lucide-vue-next'
import type { MovingResult, MovingView } from '../../../shared/moving'
import MovingLogin from './MovingLogin.vue'
import { createEta, errorText, formatLeft, formatSize } from './util'

/** 搬家小窗口：主进程说现在是哪一屏，这里只管显示和按钮 */
const api = window.api.moving
const view = shallowRef<MovingView | null>(null)
const busy = ref('')
const error = ref('')
const askCancel = ref(false)
/** 正在登录；登录好之后要做的事 */
const login = ref<'' | 'takeOver' | 'check' | 'switch'>('')
/** 刚在这里登录成功，主进程的下一次状态还没来 */
const signedIn = ref(false)
const left = ref<number | null>(null)
const eta = createEta()

function apply(next: MovingView) {
  // 待命时主进程隔一会儿推一次同一屏：不打断正在填的密码和出错提示
  if (next.screen !== view.value?.screen) { error.value = ''; askCancel.value = false; login.value = '' }
  left.value = eta.push('progress' in next ? next.progress : null)
  view.value = next
}

const job = computed(() => (view.value?.screen === 'packing' || view.value?.screen === 'restoring' ? view.value : null))
const standby = computed(() => (view.value?.screen === 'standby' ? view.value : null))
const packing = computed(() => job.value?.screen === 'packing')
const percent = computed(() => {
  const p = job.value?.progress
  if (!p || p.phase === 'scan' || !p.totalBytes) return null
  // 没全部做完不显示 100%
  return p.phase === 'copy' ? Math.min(99, Math.floor((p.doneBytes / p.totalBytes) * 100)) : 99
})
const phaseText = computed(() => {
  const phase = job.value?.progress?.phase
  if (phase === 'copy') return packing.value ? '正在把数据拷进包里' : '正在把数据拷到这台电脑'
  if (phase === 'rewrite') return '正在整理文件位置'
  if (phase === 'finish') return '正在收尾，马上就好'
  return '正在清点文件'
})
const other = computed(() => {
  const v = view.value
  const name = v?.screen === 'taking' || v?.screen === 'standby' ? v.holderName : ''
  return name ? `「${name}」` : '另一台电脑'
})
const loggedIn = computed(() => signedIn.value || Boolean(view.value && 'loggedIn' in view.value && view.value.loggedIn))
const waited = computed(() => {
  const seconds = view.value?.screen === 'taking' ? Math.floor(view.value.waitedMs / 1000) : 0
  return seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`
})

async function run(name: string, work: () => Promise<MovingResult>) {
  if (busy.value) return
  busy.value = name
  error.value = ''
  try {
    const result = await work()
    if (!result.ok) error.value = result.error
  } catch (cause) {
    error.value = errorText(cause)
  } finally {
    busy.value = ''
  }
}

function takeOver() {
  if (!loggedIn.value) { login.value = 'takeOver'; return }
  void run('takeOver', () => api.takeOver())
}
function onLogin() {
  const next = login.value
  login.value = ''
  signedIn.value = true
  error.value = ''
  if (next === 'takeOver') takeOver()
}
function minimize() {
  void window.api.window.minimize().catch(() => undefined)
}
async function load() {
  error.value = ''
  try {
    const current = await api.getView()
    if (!view.value) apply(current)
  } catch (cause) {
    error.value = errorText(cause)
  }
}

let off: (() => void) | undefined
onMounted(() => {
  off = api.onView(apply)
  void load()
})
onBeforeUnmount(() => off?.())
</script>

<template>
  <div class="vg-scope mv-window">
    <header class="mv-bar">
      <strong>KLIPMILL 搬家</strong>
      <button type="button" class="vg-icon-btn" title="最小化" aria-label="最小化" @click="minimize"><Minus :size="16" /></button>
      <button type="button" class="vg-icon-btn" title="退出" aria-label="退出" @click="api.quit()"><X :size="16" /></button>
    </header>

    <MovingLogin v-if="login" :account="login === 'switch' ? '' : standby?.account" :submit-text="login === 'takeOver' ? '登录并接手' : '登录'" @done="onLogin" @back="login = ''" />

    <section v-else class="mv" :data-screen="view?.screen">
      <div v-if="!view" class="mv__main mv__main--center">
        <LoaderCircle v-if="!error" :size="28" class="vg-spin mv__spin" />
        <h1>{{ error ? '没打开' : '正在打开…' }}</h1>
      </div>

      <div v-else-if="job" class="mv__main mv__main--center">
        <h1>{{ packing ? '正在打包' : '正在恢复数据' }}</h1>
        <p>{{ phaseText }}{{ packing ? '，别拔移动硬盘' : '，别拔移动硬盘，也别关机' }}</p>
        <div class="vg-progress mv__progress" role="progressbar" :aria-valuenow="percent ?? undefined" aria-valuemin="0" aria-valuemax="100" aria-label="进度">
          <span class="vg-progress__bar"><i class="vg-progress__fill" :class="{ 'mv__fill--unknown': percent === null }" :style="{ width: percent === null ? '30%' : `${percent}%` }"></i></span>
          <span>{{ percent === null ? '' : `${percent}%` }}</span>
        </div>
        <dl v-if="job.progress" class="mv__numbers">
          <div><dt>文件</dt><dd>{{ job.progress.doneFiles.toLocaleString('zh-CN') }}<template v-if="percent !== null"> / {{ job.progress.totalFiles.toLocaleString('zh-CN') }}</template></dd></div>
          <div v-if="percent !== null"><dt>大小</dt><dd>{{ formatSize(job.progress.doneBytes) }} / {{ formatSize(job.progress.totalBytes) }}</dd></div>
          <div v-if="left !== null"><dt>还要</dt><dd>{{ formatLeft(left) }}</dd></div>
        </dl>
        <p class="mv__path" :title="job.screen === 'packing' ? job.dest : job.source">{{ job.screen === 'packing' ? `放到 ${job.dest}` : `来自 ${job.source}` }}</p>
      </div>

      <div v-else-if="view.screen === 'job-failed'" class="mv__main mv__main--center">
        <AlertTriangle :size="32" class="mv__icon is-danger" />
        <h1>{{ view.kind === 'pack' ? '打包没做完' : '恢复没做完' }}</h1>
        <p class="mv__message">{{ view.message }}</p>
        <p>重试会接着做。{{ view.kind === 'pack' ? '取消后，这台照常打开。' : '取消后，这台原来的数据还在，照常打开。' }}</p>
      </div>

      <div v-else-if="standby?.reason === 'packed'" class="mv__main">
        <h1><PackageCheck :size="22" class="mv__icon is-success" /> 已打包好，这台先停手</h1>
        <p>它不会再发视频、花钱。</p>
        <div v-if="standby.packedTo" class="mv__folder">
          <span class="mv__path" :title="standby.packedTo">{{ standby.packedTo }}</span>
          <button type="button" class="vg-btn vg-btn--sm" :disabled="Boolean(busy)" @click="run('folder', () => api.openFolder({ which: 'package' }))"><FolderOpen :size="14" /> 打开文件夹</button>
        </div>
        <b class="mv__label">接下来，到新电脑上</b>
        <ol class="mv__steps">
          <li>装好 KLIPMILL，登录同一个账号，插上移动硬盘</li>
          <li>打开「设置 → 换电脑」，点「从包里恢复」，选这个文件夹</li>
          <li>恢复好后，点「让这台接手」</li>
        </ol>
      </div>

      <div v-else-if="standby?.reason === 'taken'" class="mv__main mv__main--center">
        <CirclePause :size="32" class="mv__icon" />
        <h1>{{ other }}已经接手，这台停着</h1>
        <p>同一时间只有一台干活，防止重复发视频、重复花钱。</p>
      </div>

      <div v-else-if="standby" class="mv__main">
        <h1><CheckCircle2 :size="22" class="mv__icon is-success" /> {{ standby.reason === 'restored' ? '数据搬好了' : '这台先停着' }}</h1>
        <p>点「让这台接手」后，旧电脑停手，以后由这台干活。</p>
        <div class="vg-notice vg-notice--warning"><Info :size="16" /><span>登录没有带过来。打开软件后，<b>TikTok 店铺、投放、发布、飞书</b>要重新登录一次。</span></div>
        <template v-if="standby.keptOld">
          <b class="mv__label">这台电脑原来的数据还留着</b>
          <div class="mv__folder">
            <span class="mv__path" :title="standby.keptOld">{{ standby.keptOld }}</span>
            <button type="button" class="vg-btn vg-btn--sm" :disabled="Boolean(busy)" @click="run('folder', () => api.openFolder({ which: 'old' }))"><FolderOpen :size="14" /> 打开文件夹</button>
          </div>
        </template>
      </div>

      <div v-else-if="view.screen === 'taking'" class="mv__main mv__main--center">
        <AlertTriangle v-if="view.canForce" :size="32" class="mv__icon is-warning" />
        <LoaderCircle v-else :size="28" class="vg-spin mv__spin" />
        <h1>{{ view.canForce ? '它没回应' : `等${other}停下…` }}</h1>
        <p v-if="view.canForce">等{{ other }}停下，已经等了 {{ waited }}。先去看一眼那台：还开着的话，两台会同时发视频、花钱。</p>
        <p v-else>它停下后，这台自动接手。已等 {{ waited }}</p>
      </div>

      <div v-else-if="view.screen === 'checking'" class="mv__main mv__main--center">
        <LoaderCircle :size="28" class="vg-spin mv__spin" />
        <h1>正在确认另一台有没有接手</h1>
        <p v-if="view.message" class="mv__message">{{ view.message }}</p>
        <p>{{ loggedIn ? '会自动再试，连上就好。' : '登录账号后才能确认。' }}如果另一台没开，可以直接打开。</p>
      </div>

      <div v-if="error || standby?.message" class="vg-notice vg-notice--danger mv__error" role="alert"><AlertTriangle :size="16" /><span>{{ error || standby?.message }}</span></div>

      <footer v-if="!view" class="mv__foot"><button v-if="error" type="button" class="vg-btn" @click="load">再试一次</button></footer>
      <footer v-else-if="job && askCancel" class="mv__foot">
        <span class="mv__ask">{{ packing ? '确定不打包了？已拷好的留着，下次可以接着打。' : '确定不恢复了？这台原来的数据不受影响。' }}</span>
        <button type="button" class="vg-btn" :disabled="Boolean(busy)" @click="askCancel = false">继续{{ packing ? '打包' : '恢复' }}</button>
        <button type="button" class="vg-btn vg-btn--danger" :disabled="Boolean(busy)" @click="run('cancel', () => api.cancelJob())">确定取消</button>
      </footer>
      <footer v-else-if="job" class="mv__foot"><button type="button" class="vg-btn" @click="askCancel = true">取消</button></footer>
      <footer v-else-if="view.screen === 'job-failed'" class="mv__foot">
        <button type="button" class="vg-btn" :disabled="Boolean(busy)" @click="run('cancel', () => api.cancelJob())">取消</button>
        <button type="button" class="vg-btn vg-btn--primary" :disabled="Boolean(busy)" @click="run('retry', () => api.retryJob())">重试</button>
      </footer>
      <footer v-else-if="standby" class="mv__foot">
        <button v-if="loggedIn" type="button" class="vg-btn mv__switch" data-testid="moving-switch" :disabled="Boolean(busy)" @click="login = 'switch'">换账号登录</button>
        <button type="button" class="vg-btn" :class="{ 'vg-btn--primary': standby.reason !== 'packed' && standby.reason !== 'taken' }" :disabled="Boolean(busy)" @click="takeOver">
          <LoaderCircle v-if="busy === 'takeOver'" :size="16" class="vg-spin" />
          {{ standby.reason === 'packed' ? '不搬了，这台继续用' : standby.reason === 'taken' ? '换回这台' : '让这台接手' }}
        </button>
      </footer>
      <footer v-else-if="view.screen === 'taking'" class="mv__foot">
        <button type="button" class="vg-btn" :disabled="Boolean(busy)" @click="run('cancelTake', () => api.cancelTakeOver())">取消</button>
        <button v-if="view.canForce" type="button" class="vg-btn vg-btn--primary" :disabled="Boolean(busy)" @click="run('force', () => api.takeOver({ force: true }))">确认那台已经关了，继续接手</button>
      </footer>
      <footer v-else-if="view.screen === 'checking'" class="mv__foot">
        <button v-if="loggedIn" type="button" class="vg-btn mv__switch" data-testid="moving-switch" :disabled="Boolean(busy)" @click="login = 'switch'">换账号登录</button>
        <button type="button" class="vg-btn" :disabled="Boolean(busy)" @click="run('open', () => api.openAnyway())">那台没开，照常打开</button>
        <button v-if="!loggedIn" type="button" class="vg-btn vg-btn--primary" @click="login = 'check'">登录</button>
      </footer>
    </section>
  </div>
</template>

<style>
body { background: var(--km-panel); }
.mv-window { display: flex; flex-direction: column; height: 100vh; background: var(--km-panel); color: var(--km-text); border: 1px solid var(--km-border); }
.mv-bar { display: flex; flex-shrink: 0; align-items: center; gap: 4px; height: 44px; padding: 0 8px 0 24px; border-bottom: 1px solid var(--km-line); background: var(--km-nav); -webkit-app-region: drag; user-select: none; }
.mv-bar strong { flex: 1; font-size: var(--km-size-label); font-weight: 600; }
.mv-bar button { -webkit-app-region: no-drag; }
.mv { display: flex; flex: 1; flex-direction: column; min-height: 0; }
.mv__main { display: flex; flex: 1; flex-direction: column; gap: 12px; min-height: 0; padding: 20px 24px; overflow-y: auto; }
.mv__main > * { flex-shrink: 0; }
.mv__main--center { align-items: center; justify-content: center; text-align: center; }
.mv h1 { display: flex; align-items: center; gap: 8px; font-size: var(--km-size-title); line-height: var(--km-line-title); font-weight: var(--km-weight-title); }
.mv p { color: var(--km-muted); font-size: var(--km-size-body); line-height: var(--km-line-body); overflow-wrap: anywhere; }
.mv .mv__message { max-height: 88px; overflow-y: auto; color: var(--km-body); white-space: pre-line; }
.mv__spin { color: var(--km-info); }
.mv__icon { flex-shrink: 0; color: var(--km-neutral); }
.mv__icon.is-success { color: var(--km-success); }
.mv__icon.is-warning { color: var(--km-warning); }
.mv__icon.is-danger { color: var(--km-danger); }
.mv__progress { width: 100%; margin-top: 8px; }
.mv__fill--unknown { animation: mv-slide 1.6s var(--km-ease) infinite alternate; }
@keyframes mv-slide { to { transform: translateX(233%); } }
.mv__numbers { display: flex; justify-content: center; gap: 32px; margin: 0; }
.mv__numbers dt { color: var(--km-muted); font-size: var(--km-size-caption); }
.mv__numbers dd { margin: 0; font-size: var(--km-size-body); font-weight: 600; white-space: nowrap; }
.mv .mv__path { max-width: 100%; overflow: hidden; color: var(--km-muted); font-size: var(--km-size-label); text-overflow: ellipsis; white-space: nowrap; }
.mv__folder { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 8px 8px 12px; border-radius: var(--km-radius-md); background: var(--km-raised); }
.mv__folder .mv__path { flex: 1; min-width: 0; color: var(--km-body); }
.mv__folder .vg-btn { flex-shrink: 0; }
.mv__label { font-size: var(--km-size-label); font-weight: 600; }
.mv__steps { display: flex; flex-direction: column; gap: 6px; margin: 0; padding-left: 20px; color: var(--km-body); font-size: var(--km-size-body); line-height: var(--km-line-body); }
.mv__error { flex-shrink: 0; margin: 0 24px 12px; }
.mv__foot { display: flex; flex-shrink: 0; align-items: center; justify-content: flex-end; gap: 8px; min-height: 64px; padding: 0 24px; border-top: 1px solid var(--km-line); }
.mv__switch { margin-right: auto; }
.mv__foot:empty { visibility: hidden; }
.mv__ask { flex: 1; color: var(--km-body); font-size: var(--km-size-label); }
</style>
