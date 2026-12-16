/** 同一个店一次只改一个商品：换图和补资料都从这里排队，不会同时改到同一个商品 */
const tails = new Map<string, Promise<unknown>>()
export function withShopLock<T>(shopKey: string, work: () => Promise<T>): Promise<T> {
  const run = (tails.get(shopKey) || Promise.resolve()).then(work, work)
  const tail = run.catch(() => undefined).then(() => { if (tails.get(shopKey) === tail) tails.delete(shopKey) })
  tails.set(shopKey, tail)
  return run
}
