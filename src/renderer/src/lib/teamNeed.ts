import { watch, type ObjectDirective } from 'vue'
import { canFeature, canSwitch, TEAM_SWITCHES, type TeamFeature, type TeamSwitch } from '../../../shared/cloud/team'
import { notify } from './askUser'
import { checkCall, shopsBlocked, teamAccess, type ApiCall } from './teamAccess'
import { featureText, needSwitchText, tt } from './teamText'

/**
 * 没权限的按钮置灰，点了说明缺什么：`<button v-need="'editAds'">`。
 * 值是开关名；接口名（如 'tiktokGmvMax.setEmergencyStop'，按规则表查，含限定店铺、看不到利润）；功能要「能操作」时写功能名（如 'products'）；几个都要就写数组。`false` / 空 = 不管。
 * 用法：`import { vNeed } from '@/lib/teamNeed'`。不碰按钮自己的 :disabled。
 */
type Need = TeamSwitch | TeamFeature | ApiCall
type Binding = Need | Need[] | false | null | undefined
const isCall = (name: Need): name is ApiCall => name.includes('.')
const isSwitch = (name: Need): name is TeamSwitch => (TEAM_SWITCHES as readonly string[]).includes(name)

/** 缺什么；不缺返回空 */
export function needText(value: Binding): string {
  const access = teamAccess.value
  if (!access || !value) return ''
  const missing = (Array.isArray(value) ? value : [value]).find((name) => (isCall(name) ? !checkCall(name, access).ok : isSwitch(name) ? !canSwitch(access, name) : !canFeature(access, name, 'edit')))
  if (!missing) return ''
  if (isCall(missing)) {
    const check = checkCall(missing, access)
    if (check.ok) return ''
    if (check.missing) return needSwitchText(check.missing)
    return check.feature ? tt('need.edit', { name: featureText(check.feature) }) : shopsBlocked(missing, access) ? tt('need.shops') : check.reason
  }
  return isSwitch(missing) ? needSwitchText(missing) : tt('need.edit', { name: featureText(missing) })
}

type State = { value: Binding; reason: string; title: string | null; stop: () => void; block: (event: Event) => void }
const states = new WeakMap<HTMLElement, State>()

function paint(el: HTMLElement, state: State) {
  const reason = needText(state.value)
  if (reason) {
    if (!state.reason) state.title = el.getAttribute('title')
    el.title = reason
    el.setAttribute('aria-disabled', 'true')
    el.classList.add('is-need')
  } else if (state.reason) {
    if (state.title === null) el.removeAttribute('title')
    else el.title = state.title
    el.removeAttribute('aria-disabled')
    el.classList.remove('is-need')
  }
  state.reason = reason
}

export const vNeed: ObjectDirective<HTMLElement, Binding> = {
  beforeMount(el, binding) {
    const state: State = {
      value: binding.value, reason: '', title: null, stop: () => undefined,
      block: (event) => {
        if (!state.reason) return
        event.preventDefault()
        event.stopImmediatePropagation()
        if (event.type === 'click') notify(state.reason)
      },
    }
    states.set(el, state)
    // 捕获阶段先拦下，按钮自己的点击不会执行
    for (const type of ['click', 'change', 'input']) el.addEventListener(type, state.block, true)
    paint(el, state)
    state.stop = watch(teamAccess, () => paint(el, state))
  },
  updated(el, binding) {
    const state = states.get(el)
    if (!state) return
    state.value = binding.value
    paint(el, state)
  },
  unmounted(el) {
    states.get(el)?.stop()
    states.delete(el)
  },
}
