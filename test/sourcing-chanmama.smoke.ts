import assert from 'node:assert/strict'
import { parseChanmamaCookies } from '../src/main/modules/sourcing-pick/chanmamaCookies'
import { chanmamaRow, salesFloor } from '../src/main/modules/sourcing-pick/chanmamaRow'

const now = 1_800_000_000_000
const future = now / 1000 + 1000

// Cookie-Editor JSON：只留蝉妈妈的，没过期的；会话 Cookie 补上有效期
const cookies = parseChanmamaCookies(JSON.stringify([
  { name: 'LOGIN', value: 'a', domain: '.chanmama.com', path: '/', httpOnly: true, secure: true, expirationDate: future },
  { name: 'sid', value: 'b', domain: 'api-service.chanmama.com', hostOnly: true, session: true },
  { name: 'old', value: 'c', domain: '.chanmama.com', expirationDate: now / 1000 - 5 },
  { name: 'other', value: 'd', domain: '.notchanmama.com' },
]), 'chanmama.com', now)
assert.deepEqual(cookies.map((c) => c.name), ['LOGIN', 'sid'])
assert.equal(cookies[0].expirationDate, future)
assert.equal(cookies[0].domain, '.chanmama.com')
assert.equal(cookies[1].domain, undefined)
assert.ok(cookies[1].expirationDate! > now / 1000)
// { cookies: [...] } 和整串写法
assert.equal(parseChanmamaCookies(JSON.stringify({ cookies: [{ name: 'x', value: '1', domain: 'www.chanmama.com' }] })).length, 1)
assert.deepEqual(parseChanmamaCookies('Cookie: a=1; b=x=y').map((c) => [c.name, c.value, c.domain]), [['a', '1', '.chanmama.com'], ['b', 'x=y', '.chanmama.com']])
assert.throws(() => parseChanmamaCookies('随便写的'), /认不出/)
assert.throws(() => parseChanmamaCookies('[{'), /认不出/)
assert.throws(() => parseChanmamaCookies('[{"name":"a","value":"1","domain":".taobao.com"}]'), /没有蝉妈妈/)

assert.equal(salesFloor('5w~10w'), 50_000)
assert.equal(salesFloor('2.5w~5w'), 25_000)
assert.equal(salesFloor('10w+'), 100_000)
assert.equal(salesFloor('250~500'), 250)
assert.equal(salesFloor(''), undefined)

const raw = { url: 'https://haohuo.jinritemai.com/ecommerce/trade/detail/index.html?id=3849117905870520596&origin_type=604', title: '手链', shop: '某店', image: 'https://cdn-images.chanmama.com/a.jpeg', price: ['**', '**', '0'], salesText: '5w~10w', trend: [40_000, 25_859] }
const row = chanmamaRow(raw)!
assert.equal(row.rowKey, 'douyin:3849117905870520596')
assert.equal(row.priceText, '')
assert.equal(row.sales, 65_859)
assert.equal(chanmamaRow({ ...raw, trend: [] })!.sales, 50_000)
assert.equal(chanmamaRow({ ...raw, price: ['¥19.90'] })!.priceText, '19.90')
assert.equal(chanmamaRow({ ...raw, url: '' }), null)
console.log('sourcing-chanmama smoke ok')
