/** 给图库画图：同时最多几组，和画完一组马上叫店长接着挑、接着画 */
export const DRAWS_AT_ONCE = 4

let listener: (() => void) | undefined
/** 传空的就是不听了 */
export function onStockDrawn(next?: () => void) {
  listener = next
}
export const stockDrawn = () => listener?.()
