import assert from 'node:assert/strict'
import { firstUrl, parseDouyinShopInput, parseTaobaoShopInput, splitSourceEntries, MAX_SOURCE_ENTRIES } from '../src/shared/sourcingPick'

// 多项拆分：一行一项、去空行去重、最多 MAX_SOURCE_ENTRIES 项；以图搜不拆
assert.deepEqual(splitSourceEntries('1688shop', ' https://a.1688.com \n\nhttps://b.1688.com\nhttps://a.1688.com '), ['https://a.1688.com', 'https://b.1688.com'])
assert.deepEqual(splitSourceEntries('taobao', '珍珠 耳环\r\n蝴蝶结'), ['珍珠 耳环', '蝴蝶结'])
assert.deepEqual(splitSourceEntries('1688search', 'C:\\a b\\x.jpg', 'image'), ['C:\\a b\\x.jpg'])
assert.equal(splitSourceEntries('douyinshop', Array.from({ length: 15 }, (_, i) => `https://v.douyin.com/${i}/`).join('\n')).length, MAX_SOURCE_ENTRIES)
assert.deepEqual(splitSourceEntries('taobao', '   '), [])

// 分享文字里取链接
assert.equal(firstUrl('【某某饰品店】长按复制此条消息 https://v.douyin.com/iAbCdEf/ 打开抖音'), 'https://v.douyin.com/iAbCdEf/')

// 抖音
assert.deepEqual(parseDouyinShopInput('https://haohuo.jinritemai.com/views/shop/index?id=123456789&origin_type=x'), { shopId: '123456789' })
assert.deepEqual(parseDouyinShopInput('https://xx.com/a?shop_id=987654321'), { shopId: '987654321' })
assert.deepEqual(parseDouyinShopInput('https://haohuo.jinritemai.com/views/product/item2?id=3600000000001'), { productId: '3600000000001' })
assert.deepEqual(parseDouyinShopInput('9 【店铺】 https://v.douyin.com/iAbCdEf/ 复制此链接'), { shortUrl: 'https://v.douyin.com/iAbCdEf/' })
assert.deepEqual(parseDouyinShopInput('12345678'), { shopId: '12345678' })
assert.deepEqual(parseDouyinShopInput('随便写的'), {})

// 淘宝
assert.deepEqual(parseTaobaoShopInput('https://shop.m.taobao.com/shop/shop_index.htm?user_number_id=2200000001&shop_id=1'), { sellerId: '2200000001', shopId: '1' })
assert.deepEqual(parseTaobaoShopInput('https://item.taobao.com/item.htm?spm=a1.b&id=712345678901'), { itemId: '712345678901' })
assert.deepEqual(parseTaobaoShopInput('https://detail.tmall.com/item.htm?id=712345678902&skuId=1'), { itemId: '712345678902' })
assert.deepEqual(parseTaobaoShopInput('【淘宝】 https://m.tb.cn/h.ABCDEF?tk=xx 「某某店」'), { shortUrl: 'https://m.tb.cn/h.ABCDEF?tk=xx' })
assert.deepEqual(parseTaobaoShopInput('https://shop123456.taobao.com/'), { shopOnly: true })
assert.deepEqual(parseTaobaoShopInput('https://xxx.tmall.com'), { shopOnly: true })


// 店铺分享多行文字：有链接只留带链接的行；没有链接（抖音口令）整段当一项
assert.deepEqual(splitSourceEntries('douyinshop', '4.8M:/ 【BARBIE芭比...】\n有很多很赞的宝贝\n¥¥xxNg9XYHdc9¥¥长按复制此条消息'), ['4.8M:/ 【BARBIE芭比...】 有很多很赞的宝贝 ¥¥xxNg9XYHdc9¥¥长按复制此条消息'])
assert.deepEqual(splitSourceEntries('douyinshop', '【店A】\nhttps://v.douyin.com/a/\n【店B】 https://v.douyin.com/b/ 复制打开'), ['https://v.douyin.com/a/', '【店B】 https://v.douyin.com/b/ 复制打开'])
assert.deepEqual(parseTaobaoShopInput('https://shop123456.taobao.com/?user_number_id=2200000001'), { sellerId: '2200000001', shopId: '123456' })
console.log('sourcing shop links ok')
