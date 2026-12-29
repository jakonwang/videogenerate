/** 手填金额：越南盾 150.000 是十五万；看不懂就说看不懂，不猜；已存的数原样再存不变；明显偏小要提醒 */
import assert from 'node:assert/strict'
import { lowMoney, medianOf, moneyInputText, moneyNumberText, parseMoneyInput } from '../src/shared/moneyInput'

const read = (text: string, currency: string, saved?: number) => { const out = parseMoneyInput(text, currency, saved); return out.state === 'ok' ? out.value : out.state }
const table = (currency: string, rows: Array<[string, number | 'bad' | 'empty']>) => { for (const [text, want] of rows) assert.equal(read(text, currency), want, `${currency} 「${text}」`) }

table('VND', [
  ['150.000', 150000], ['150,000', 150000], ['150000', 150000], ['150 000', 150000], ['150\u00a0000', 150000], ['1.234', 1234], ['1,234', 1234], ['16.035.248', 16035248], ['16.035.248₫', 16035248], ['150.000 đ', 150000], ['VND 150.000', 150000], ['１５０．０００', 150000],
  ['150.000,00', 150000], ['0', 0], ['', 'empty'], ['   ', 'empty'],
  ['150.5', 'bad'], ['15.00', 'bad'], ['12,5', 'bad'], ['0.5', 'bad'], ['0.500', 'bad'], ['1.2345', 'bad'], ['1.234,567', 'bad'], ['1.234.56', 'bad'], ['1234.567', 'bad'], ['150.', 'bad'], ['-5', 'bad'], ['30k', 'bad'], ['abc', 'bad'], ['1e5', 'bad'], ['₫', 'bad'], ['15VND0', 'bad'],
])
table('IDR', [['Rp 25.000', 25000], ['25,000', 25000], ['25.5', 'bad']])
for (const currency of ['MYR', 'THB', 'USD']) {
  table(currency, [
    ['12,5', 12.5], ['12.5', 12.5], ['0.5', 0.5], ['0,50', 0.5], ['0.500', 0.5], ['.5', 'bad'], ['1234.56', 1234.56], ['1,234.56', 1234.56], ['1.234,56', 1234.56], ['1.234', 1234], ['1,234', 1234], ['16.035.248', 16035248], ['12', 12],
    ['1.2345', 'bad'], ['1234.567', 'bad'], ['1,23,4.5', 'bad'], ['1.234.56', 'bad'], ['12.', 'bad'],
  ])
}
assert.equal(read('RM 12.5', 'MYR'), 12.5)

// 已存的数放进框里、不动它再存：一位不变（再怪的小数也是）
for (const currency of ['VND', 'IDR', 'MYR', 'THB']) for (const value of [0, 5, 999, 1234, 150000, 16035248, 12.5, 1.234, 12345.678, 0.1 + 0.2]) assert.equal(read(moneyInputText(value, currency), currency, value), value, `${currency} ${value}`)
assert.equal(moneyInputText(150000, 'VND'), '150.000')
assert.equal(moneyInputText(undefined, 'VND'), '')
assert.equal(moneyNumberText(150000, 'VND'), '150.000')
assert.equal(moneyNumberText(12.5, 'MYR'), '12.5')

// 偏小提醒
const others = [30000, 35000, 40000, 30000]
assert.equal(medianOf(others), 32500)
assert.deepEqual(lowMoney(150, { others, currency: 'VND' }), { kind: 'usual', than: 32500 })
assert.equal(lowMoney(5000, { others, currency: 'VND' }), null, '便宜的小东西不烦人')
assert.deepEqual(lowMoney(30, { others: [30000, 30000], price: 150000, currency: 'VND' }), { kind: 'price', than: 150000 }, '别的商品填得太少就看售价')
assert.equal(lowMoney(5000, { price: 150000, currency: 'VND' }), null)
assert.deepEqual(lowMoney(150, { currency: 'VND' }), { kind: 'zeros' })
assert.equal(lowMoney(12.5, { currency: 'MYR' }), null)
assert.equal(lowMoney(0, { others, currency: 'VND' }), null)
assert.equal(lowMoney(undefined, { others }), null)
console.log('creator money input smoke passed')
