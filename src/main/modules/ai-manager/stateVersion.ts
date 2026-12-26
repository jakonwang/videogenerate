/**
 * 店长状态的版本号：任何会改到店长页面内容的写入都加一。
 * state() 的短缓存、合并请求都看它，改过就不再用旧的那份。
 */
let version = 0
export const managerStateVersion = () => version
export const bumpManagerState = () => void (version += 1)

type Store<T> = { read(): Promise<T>; mutate<R>(fn: (db: T) => R | Promise<R>): Promise<R>; resetCache(): void }
/** 写一次加一次版本。在写入排队里面加：等这次写完的人读到的一定是新版本 */
export function watched<T>(store: Store<T>): Store<T> {
  return {
    ...store,
    mutate: (fn) => store.mutate(async (db) => {
      try { return await fn(db) } finally { bumpManagerState() }
    }),
  }
}
