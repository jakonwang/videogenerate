import assert from 'node:assert/strict'
import { clearPageCache, recallPage, rememberPage, restorePageCache, usePageLoader } from '../src/renderer/src/lib/pageCache'

async function main() {
  const later = <T>(value: T, ms: number) => () => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms))
  const shown: Array<[string, boolean]> = []
  const apply = (value: string, fresh: boolean) => { shown.push([value, fresh]) }

  // 第一次只有最新的；离开再进来先给上次的，再换上新的
  assert.equal(await usePageLoader().run('a', later('旧', 1), apply), true)
  const { run, loading } = usePageLoader()
  const second = run('a', later('新', 1), apply)
  assert.deepEqual(shown, [['旧', true], ['旧', false]])
  assert.equal(loading.value, true)
  await second
  assert.equal(loading.value, false)
  assert.deepEqual(shown.at(-1), ['新', true])

  // 快速切换：先发的慢请求后回来，不能盖住后选的
  shown.length = 0
  const slow = run('7', later('七天', 30), apply)
  const quick = run('30', later('三十天', 1), apply)
  assert.equal(await quick, true)
  assert.equal(loading.value, false)
  assert.equal(await slow, false)
  assert.deepEqual(shown, [['三十天', true]])
  assert.equal(recallPage('7'), '七天')

  // 被取代的请求报错不打扰；当前的要抛出来，屏幕上的内容不动
  const failing = run('x', async () => { throw new Error('旧请求失败') }, apply)
  await run('30', later('三十天', 1), apply)
  assert.equal(await failing, false)
  await assert.rejects(run('y', async () => { throw new Error('失败') }, apply), /失败/)
  assert.equal(loading.value, false)

  // 退出账号：清空，没回来的请求也不能再存进来
  const pending = run('secret', later('甲的数据', 10), apply)
  clearPageCache()
  await pending
  assert.equal(recallPage('secret'), undefined)
  assert.equal(recallPage('a'), undefined)

  // 电脑端重启：上次的内容从本机读回来；太旧的、存不准的不要；退出账号连本机的一起清
  const kept = new Map<string, { key: string; text: string; at: number }>([
    ['昨天', { key: '昨天', text: '{"n":1}', at: Date.now() - 86_400_000 }],
    ['上周', { key: '上周', text: '{"n":2}', at: Date.now() - 7 * 86_400_000 }],
    ['坏的', { key: '坏的', text: '{', at: Date.now() }],
  ])
  await restorePageCache({
    load: async () => [...kept.values()], save: async (entry) => { kept.set(entry.key, entry) },
    remove: async (key) => { kept.delete(key) }, clear: async () => { kept.clear() },
  })
  assert.deepEqual(recallPage('昨天'), { n: 1 })
  assert.equal(recallPage('上周'), undefined)
  assert.equal(kept.has('上周'), false)
  assert.equal(recallPage('坏的'), undefined)
  rememberPage('新的', { n: 3 })
  rememberPage('有表', { map: new Map([[1, 2]]) })
  await new Promise((resolve) => setTimeout(resolve, 4_600))
  assert.equal(kept.get('新的')?.text, '{"n":3}')
  assert.equal(kept.has('有表'), false)
  clearPageCache()
  assert.equal(kept.size, 0)
  console.log('page-cache.smoke ok')
}
void main()
