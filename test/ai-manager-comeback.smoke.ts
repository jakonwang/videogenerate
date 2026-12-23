import { productKind, sellsKind } from '../src/main/modules/ai-manager/comeback'
import { replyNeedsOwner } from '../src/shared/creatorInbox'
import assert from 'node:assert/strict'
import { ownHandlesOf, pickComeback } from '../src/main/modules/ai-manager/comeback'

const DAY = 86_400_000
const now = Date.now()
let n = 0
const video = (handle: string, shopId: string, days: number, orders: number, gmv: number, extra = {}) => ({ shopId, itemId: String(++n), creatorId: `${[...handle].reduce((s, c) => s + c.charCodeAt(0), 0)}`, creatorHandle: handle, creatorNickname: `Tên ${handle}`, followers: 1000, postedAt: now - days * DAY, orders, gmv, productIds: ['old'], productTitles: ['#01 Khuyên tai cũ, đẹp A-1'], ...extra }) as any
const videos = [
  video('stopped', 's1', 20, 60, 900), video('stopped', 's1', 40, 10, 50),
  video('active', 's1', 5, 90, 900),
  video('othershop', 's1', 30, 90, 800), video('othershop', 's2', 2, 0, 0), // 别的店还在发
  video('bigger2', 's1', 30, 30, 100), video('bigger2', 's2', 30, 90, 700), // 由 s2 联系
  video('small', 's1', 30, 19, 100), video('gone', 's1', 130, 50, 100),
  video('mine', 's1', 30, 50, 500), video('blocked', 's1', 30, 50, 500), video('asked', 's1', 30, 50, 500), video('talking', 's1', 30, 50, 500),
  video('active', 's1', 3, 100, 5000, { productIds: ['hot0'], productTitles: ['Hết hàng'] }),
  video('active', 's1', 3, 50, 3000, { productIds: ['hot'], productTitles: ['#09 Khuyên tai nơ rỗng cho nữ thiết kế độc đáo A-291'] }),
]
const id = (handle: string) => video(handle, 's1', 1, 0, 0).creatorId
const input = { videos, now, ownHandles: new Set(['mine']), excluded: new Set([id('blocked')]), marks: new Map([[id('asked'), { messagedAt: now - 10 * DAY, messages: 1 }]]), talking: new Set([id('talking')]), inStock: (p: string) => p !== 'hot0', limit: 9 }
const picks = pickComeback({ ...input, shop: { id: 's1', name: 'LUMÉE', region: 'VN' } })
assert.deepEqual(picks.map((p) => p.handle), ['stopped'])
assert.deepEqual([picks[0]!.orders, picks[0]!.quietDays], [70, 20])
assert.match(picks[0]!.text, /Tên stopped.*LUMÉE.*mẫu Khuyên tai nơ rỗng đang/, '没库存的热卖款不推荐，货号去掉')
assert.doesNotMatch(picks[0]!.text, /[{}]|miễn phí|%/, '不承诺样品和佣金')
assert.deepEqual(pickComeback({ ...input, shop: { id: 's2', name: 'B', region: 'VN' } }).map((p) => p.handle), ['bigger2'])
{
  // 复投名单里不再够条件的排后面，不是不要
  const shop = { id: 's1', name: 'LUMÉE', region: 'VN' }
  const two = { ...input, videos: [...videos, video('second', 's1', 25, 40, 300)] }
  const ids = pickComeback({ ...two, shop }).map((p) => p.creatorId)
  assert.equal(ids.length, 2)
  assert.deepEqual(pickComeback({ ...two, shop, later: new Set([ids[0]!]) }).map((p) => p.creatorId), [ids[1], ids[0]])
}
assert.equal(pickComeback({ ...input, limit: 0, shop: { id: 's1', name: 'L', region: 'VN' } }).length, 0)
const v = (itemId: string, creatorHandle: string) => ({ itemId, creatorHandle })
assert.deepEqual([...ownHandlesOf([v('1', 'Me'), v('2', 'me'), v('3', 'me'), v('4', 'creator')], new Set(['1', '2', '3', '4']))], ['me'], '只对上一条的是达人，不是自己的号')
console.log('ai-manager-comeback smoke passed')

// ---- 新款请老达人拍
import { pickNewStyle } from '../src/main/modules/ai-manager/newStyle'
const product = (productId: string, days: number, extra = {}) => ({ productId, title: `(99k) Khuyên tai ${productId}, đẹp`, status: 'live', stock: 5, sold: 1, createdAt: now - days * DAY, codes: [] as string[], ...extra })
const products = [
  product('best', 5, { sold: 9 }), product('second', 5, { sold: 8 }), product('third', 5, { sold: 7 }),
  product('aged', 31, { sold: 99 }), product('off', 3, { sold: 99, status: 'off' }), product('empty', 3, { sold: 99, stock: 0 }), product('nodate', 3, { sold: 99, createdAt: undefined }),
  product('live', 3, { sold: 99, title: 'Vào live cmt lựa mẫu - Bông tai' }),
]
const fresh = [
  video('on1', 's1', 3, 60, 900), video('on2', 's1', 13, 30, 800, { productIds: ['best'] }), video('few', 's1', 3, 19, 5000),
  video('quiet', 's1', 14, 60, 9000), video('stopped2', 's1', 20, 60, 9000), video('elsewhere', 's1', 30, 40, 700), video('elsewhere', 's2', 2, 1, 1),
  video('other', 's1', 3, 60, 100), video('other', 's2', 3, 60, 700),
  video('mine', 's1', 3, 60, 9000), video('blocked', 's1', 3, 60, 9000), video('asked', 's1', 3, 60, 9000), video('talking', 's1', 3, 60, 9000), video('taken', 's1', 3, 60, 9000),
]
const style = { ...input, videos: fresh, shop: { id: 's1', name: 'LUMÉE', region: 'VN' }, products, taken: new Set([id('taken')]) }
const news = pickNewStyle(style)
assert.deepEqual(news.map((p) => [p.handle, p.productId]), [['on1', 'best'], ['on2', 'second'], ['elsewhere', 'best']], '20 单以上、14 天内在发（别的店也算）；没拍过、在售、有货、30 天内上架')
assert.match(news[0]!.text, /Tên on1.*LUMÉE.*mẫu mới Khuyên tai best,/, '标题里的价格去掉')
assert.match(news[0]!.zh, /新款「Khuyên tai best」/)
assert.doesNotMatch(news[0]!.text, /[{}]|miễn phí|hoa hồng|99k|%/, '不承诺样品和佣金')
assert.match(pickNewStyle({ ...style, shop: { ...style.shop, region: 'PH' } })[0]!.text, /new style/)
assert.equal(pickNewStyle({ ...style, limit: 1 }).length, 1)
assert.equal(pickNewStyle({ ...style, applied: new Map([[id('on1'), new Set(['best'])]]) })[0]!.productId, 'second', '申请过样品的款不再推')
assert.equal(pickNewStyle({ ...style, products: products.map((p) => (p.productId === 'best' ? { ...p, codes: ['A-1'] } : p)), codes: new Map([['old', ['A-1']]]) })[0]!.productId, 'second', '同款号的旧链接拍过就算拍过')
assert.deepEqual(pickComeback({ ...style, inStock: () => true }).map((p) => p.handle).filter((h) => news.some((p) => p.handle === h)), [], '停更和还在发的不会是同一个人')
assert.equal(pickNewStyle({ ...style, products: [] }).length, 0)
assert.deepEqual([productKind('Dây đeo điện thoại nơ'), productKind('Bông tai bạc'), productKind('Nhẫn bạc'), productKind('Mẫu X')], ['phone', 'earring', 'ring', ''])
assert.equal(sellsKind({ titles: new Set(['Bông tai cũ']) }, 'Dây đeo điện thoại'), false, '拍耳环的不推手机挂链')
assert.equal(pickNewStyle({ ...style, products: [product('strap', 3, { title: 'Dây đeo điện thoại', sold: 99 })] }).length, 0)
assert.equal(replyNeedsOwner({ category: 'commission', categoryBy: 'ai', classifiedAt: 1, creatorAt: 1, lastText: 'Tăng hoa hồng lên 20% được không?' }), true, '要更高佣金不自动回')
assert.equal(replyNeedsOwner({ category: 'commission', categoryBy: 'ai', classifiedAt: 1, creatorAt: 1, lastText: 'Hoa hồng bao nhiêu vậy shop?' }), false)
console.log('new style smoke passed')

// ---- 耳环达人试新品类
import { motifsOf, pickTryNew } from '../src/main/modules/ai-manager/newStyle'
assert.deepEqual(motifsOf('Hoa tai nữ hoa văn ngôi sao'), ['star'], '「hoa tai」是耳环、「hoa văn」是花纹，不是花')
assert.deepEqual(motifsOf('Lắc Tay Nữ Hình Bướm Xanh Phối Hoa'), ['butterfly', 'flower'])
assert.deepEqual(motifsOf('Dây chuyền nữ nơ bướm'), ['bow'])
assert.deepEqual(motifsOf('Dây chuyền màu tím sao chép'), ['star'])
const star = { productTitles: ['#31 Bông tai ngôi sao A-1'] }
const goods = [
  product('n-star', 60, { title: '$06 Dây Chuyền Nữ Mặt Ngôi Sao, đẹp D-15', sold: 3 }), product('b-bow', 60, { title: 'Lắc Tay Nữ Hình Nơ C-24', sold: 9 }),
  product('e-star', 3, { title: 'Bông Tai Mặt Dây Ngôi Sao', sold: 99 }), product('box', 3, { title: 'Hộp đựng vòng cổ ngôi sao', sold: 99 }),
  product('n-off', 3, { title: 'Dây chuyền ngôi sao', sold: 99, stock: 9 }), product('n-plain', 3, { title: 'Dây chuyền đính đá', sold: 99 }),
].map((item) => ({ ...item, stock: item.stock === 5 ? 20 : item.stock }))
const tryers = [
  video('on1', 's1', 3, 60, 900, star), video('bowfan', 's1', 3, 60, 800, { productTitles: ['Khuyên tai nơ hồng'] }), video('plain', 's1', 3, 60, 9000),
  video('sellsneck', 's1', 3, 60, 9000, { productTitles: ['Bông tai ngôi sao', 'Dây chuyền ngôi sao cũ'] }), video('stopped3', 's1', 20, 60, 9000, star), video('few', 's1', 3, 19, 9000, star),
  ...['blocked', 'asked', 'talking', 'mine', 'taken'].map((handle) => video(handle, 's1', 3, 60, 9000, star)),
]
const attempt = { ...style, videos: tryers, products: goods }
const tried = pickTryNew(attempt)
assert.deepEqual(tried.map((p) => [p.handle, p.productId, p.motif]), [['on1', 'n-star', '星星'], ['bowfan', 'b-bow', '蝴蝶结']], '同图案、有货、没卖过这一类；停更、单少、刚聊过的不找')
assert.match(tried[0]!.text, /Tên on1.*LUMÉE.*mẫu Dây Chuyền Nữ Mặt Ngôi Sao,.*kiểu ngôi sao/)
assert.doesNotMatch(tried[0]!.text, /[{}]|MOTIF|miễn phí|hoa hồng|gửi mẫu|%/, '不承诺样品和佣金')
assert.equal(pickTryNew({ ...attempt, limit: 1 }).length, 1)
assert.equal(pickTryNew({ ...attempt, applied: new Map([[id('on1'), new Set(['n-star'])]]) })[0]!.handle, 'bowfan')
assert.match(pickTryNew({ ...attempt, shop: { ...attempt.shop, region: 'PH' } })[0]!.text, /same star look/)
console.log('try new smoke passed')
