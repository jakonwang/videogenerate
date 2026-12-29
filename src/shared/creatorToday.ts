/**
 * 达人中心「今天」：每家店今天有哪些事要人办、软件自己在做什么。
 * 后台按店给数（员工只拿到自己的店），界面用这里的函数合成一张清单，两边同一个算法。
 */
import type { OutreachKind } from './creatorOutreach'

export type TodayStopped = {
  taskId: string
  kind: OutreachKind
  /** 自动跟进的私信 */
  follow?: boolean
  name: string
  /** 停下的原因（和任务列表同一套）：verify / login / unavailable / failures… */
  note: string
  /** 还有几人没发 */
  left: number
}
export type TodaySending = {
  kind: 'invite' | 'message'
  /** 今天已经发了几人、今天最多几人 */
  used: number
  limit: number
  /** 还在排队的人 */
  left: number
}
export type CreatorTodayShop = {
  shopId: string
  loginExpired: boolean
  /** 样品从没同步过：不知道有几个，不能当 0 */
  samplesKnown: boolean
  /** 消息从没读过 */
  inboxKnown: boolean
  /** expiring：今天（店铺当地）到期的；firstAt：最早到期的那个；over：满 7 天平台随时会取消的 */
  review: { count: number; expiring: number; over: number; firstAt?: number }
  ship: { count: number; firstBy?: number }
  reply: { count: number; oldestAt?: number }
  nudge: { count: number; tomorrow: number }
  stopped: TodayStopped[]
  done: { review: number; reply: number; nudge: number }
  sending: TodaySending[]
  /** 下一次自动跟进：什么时候、大约几人 */
  follow?: { at: number; people: number }
}

export type TodayKind = 'review' | 'ship' | 'reply' | 'nudge' | 'stopped' | 'login'
export type TodayItem = {
  kind: TodayKind
  count: number
  /** 每家店几个 */
  shops: Array<{ shopId: string; count: number }>
  /** 待审：今天过期几个；停住：还有几人没发 */
  extra: number
  /** 待审：满 7 天的几个 */
  over: number
  /** 最急的那个：什么时候到期（待审、待发货）、什么时候开始等（回消息） */
  at?: number
  stopped?: TodayStopped & { shopId: string }
}

const least = (values: Array<number | undefined>) => {
  const list = values.filter((value): value is number => value != null)
  return list.length ? Math.min(...list) : undefined
}

/** 今天要办：按急的程度排，0 件的不出现 */
export function todayItems(rows: CreatorTodayShop[]): TodayItem[] {
  const make = (kind: TodayKind, count: (row: CreatorTodayShop) => number, more: (hit: CreatorTodayShop[]) => Partial<TodayItem> = () => ({})): TodayItem => {
    const hit = rows.filter((row) => count(row) > 0)
    return { kind, count: hit.reduce((sum, row) => sum + count(row), 0), shops: hit.map((row) => ({ shopId: row.shopId, count: count(row) })), extra: 0, over: 0, ...more(hit) }
  }
  const total = (hit: CreatorTodayShop[], pick: (row: CreatorTodayShop) => number) => hit.reduce((sum, row) => sum + pick(row), 0)
  return [
    make('review', (row) => row.review.count, (hit) => ({ extra: total(hit, (row) => row.review.expiring), over: total(hit, (row) => row.review.over), at: least(hit.map((row) => row.review.firstAt)) })),
    make('ship', (row) => row.ship.count, (hit) => ({ at: least(hit.map((row) => row.ship.firstBy)) })),
    make('reply', (row) => row.reply.count, (hit) => ({ at: least(hit.map((row) => row.reply.oldestAt)) })),
    make('nudge', (row) => row.nudge.count),
    make('stopped', (row) => row.stopped.length, (hit) => ({
      extra: total(hit, (row) => row.stopped.reduce((sum, item) => sum + item.left, 0)),
      stopped: hit.length ? { ...hit[0].stopped[0], shopId: hit[0].shopId } : undefined,
    })),
    make('login', (row) => (row.loginExpired ? 1 : 0)),
  ].filter((item) => item.count > 0)
}

export const todayDone = (rows: CreatorTodayShop[]) => ({
  review: rows.reduce((sum, row) => sum + row.done.review, 0),
  reply: rows.reduce((sum, row) => sum + row.done.reply, 0),
  nudge: rows.reduce((sum, row) => sum + row.done.nudge, 0),
})

/** 哪几家店的数还没读到：清单空着也不能说「办完了」 */
export const todayUnknown = (rows: CreatorTodayShop[]) => ({
  samples: rows.filter((row) => !row.samplesKnown).map((row) => row.shopId),
  inbox: rows.filter((row) => !row.inboxKnown).map((row) => row.shopId),
})
