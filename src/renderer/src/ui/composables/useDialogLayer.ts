import { nextTick, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'
import { askState } from '@/lib/askUser'

/**
 * 弹窗公共行为：Esc 只关最上层、Tab 不跑出弹窗、打开时焦点进弹窗、关掉后回到原来的按钮。
 * 用法：const { dialogEl, requestClose } = useDialogLayer({ close, busy, dirty, confirm })
 * 弹窗最外层写 ref="dialogEl" tabindex="-1"，关闭 / 取消按钮和点空白处都用 requestClose，和 Esc 完全一样。
 */
export type DialogLayerOptions = {
  close: () => void
  /** 正在提交：不让关 */
  busy?: () => boolean
  /** 有没有还没保存的内容 */
  dirty?: () => boolean
  /** 弹窗里填的内容：用户动过、又和动之前不一样，就算没保存 */
  content?: () => unknown
  /** 有没保存的内容时问一句；返回 true 才关 */
  confirm?: () => Promise<boolean>
}
type Layer = { el: HTMLElement; opener: HTMLElement[]; requestClose: () => void }

const layers: Layer[] = []
/** 最后点的（或按回车触发的）元素和它的各级上级：点完就消失的菜单项，焦点回到旁边的按钮 */
let lastClick: HTMLElement[] = []
let listening = 0

const FOCUSABLE = 'button:not(:disabled), a[href], input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
const visible = (el: HTMLElement) => el.getClientRects().length > 0
const chain = (from: Element | null) => {
  const list: HTMLElement[] = []
  for (let el = from; el && el !== document.body; el = el.parentElement) list.push(el as HTMLElement)
  return list
}

function onClick(event: MouseEvent) {
  lastClick = chain(event.target instanceof Element ? event.target.closest('button, a, [role="button"]') || event.target : null)
}

function onKeydown(event: KeyboardEvent) {
  const top = layers[layers.length - 1]
  // 确认框自己处理按键；输入法组词时的 Esc 是取消组词
  if (!top || event.defaultPrevented || askState.dialogs.length || event.isComposing || event.keyCode === 229) return
  // 焦点在别的弹层里（比如命令栏），那一层自己管
  const other = event.target instanceof Element ? event.target.closest('[aria-modal="true"]') : null
  if (other && !layers.some((layer) => layer.el === other)) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    // 一直按着不放只算一次，不能把下面的弹窗也关了
    if (!event.repeat) top.requestClose()
  } else if (event.key === 'Tab') {
    const items = [...top.el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(visible)
    const first = items[0]
    const last = items[items.length - 1]
    if (!first || !last) return event.preventDefault()
    const active = document.activeElement
    const outside = !top.el.contains(active)
    if (!outside && active !== top.el && active !== (event.shiftKey ? first : last)) return
    if (active === top.el && !event.shiftKey) return
    event.preventDefault()
    ;(event.shiftKey ? last : first).focus()
  }
}

function giveBack(layer: Layer) {
  // 焦点已经在别处（比如接着打开了下一个弹窗）就不抢
  const top = layers[layers.length - 1]
  const active = document.activeElement
  if (top?.el.contains(active) || (active && active !== document.body)) return
  const place = layer.opener.find((el) => el.isConnected)
  const target = !place ? null : place.matches(FOCUSABLE) && visible(place) ? place : [...place.querySelectorAll<HTMLElement>(FOCUSABLE)].find(visible)
  if (target && (!top || top.el.contains(target))) target.focus({ preventScroll: true })
  else top?.el.focus({ preventScroll: true })
}

export function useDialogLayer(options: DialogLayerOptions) {
  const dialogEl = shallowRef<HTMLElement | null>(null)
  let layer: Layer | null = null
  let baseline = ''
  let touched = false
  let asking = false
  const read = () => JSON.stringify(options.content?.() ?? null)
  const touch = (event: Event) => { if (event.isTrusted) touched = true }

  async function requestClose() {
    if (asking || options.busy?.()) return
    const dirty = options.dirty?.() || (touched && read() !== baseline)
    if (dirty && options.confirm) {
      asking = true
      const ok = await options.confirm().finally(() => { asking = false })
      // 问的时候可能已经提交、或者已经关了
      if (!ok || !layer || options.busy?.()) return
    }
    options.close()
  }

  function leave() {
    if (!layer) return
    const left = layer
    layer = null
    layers.splice(layers.indexOf(left), 1)
    void nextTick(() => giveBack(left))
  }

  // 打开后才读到的默认值不算用户填的：用户动手之前一直更新对照
  if (options.content) watch(read, (value) => { if (!touched) baseline = value }, { flush: 'sync' })

  watch(dialogEl, async (el) => {
    leave()
    if (!el) return
    touched = false
    baseline = read()
    for (const name of ['pointerdown', 'keydown', 'input', 'drop']) el.addEventListener(name, touch, true)
    const active = document.activeElement
    const mine = { el, opener: active && active !== document.body ? chain(active) : lastClick, requestClose }
    layer = mine
    layers.push(mine)
    await nextTick()
    if (layer !== mine || el.contains(document.activeElement)) return
    ;(el.querySelector<HTMLElement>('[autofocus]:not(:disabled)') || el).focus({ preventScroll: true })
  }, { flush: 'post' })

  onMounted(() => {
    if (listening++) return
    document.addEventListener('click', onClick, true)
    document.addEventListener('keydown', onKeydown)
  })
  onBeforeUnmount(() => {
    leave()
    if (--listening) return
    document.removeEventListener('click', onClick, true)
    document.removeEventListener('keydown', onKeydown)
  })
  return { dialogEl, requestClose }
}
