/** 店铺标题、规格名里写的真实大小：读主体，不读链长、材质、耳针；几个尺寸不当准数；写着别的款号的不用 */
import assert from 'node:assert/strict'
import { readStatedSize, setStatedSizeRowsForTest, sizeTexts, statedSize, withinStated, type SizeRow } from '../src/main/modules/products/statedSize'
import type { ViralKind } from '../src/shared/viralKinds'

const read = (kind: ViralKind, ...texts: string[]) => { const out = readStatedSize(kind, texts); return out?.mm ?? out?.range }
const row = (title: string, more: Partial<SizeRow> = {}): SizeRow => ({ id: title, title, status: 'live', conflict: false, codes: ['A-1002'], skus: [], ...more })
const sku = (code: string, name: string) => ({ skuId: name, code, name, stock: 1 })

async function main() {
  const cases: Array<[ViralKind, string | string[], number | number[] | undefined]> = [
    ['earring', '(6mm)Bông Tai Thép Titan 316L Đính Đá Zircon – Khuyên Tai Sụn A-1002', 6],
    ['earring', 'Bông tai bạc S925 dài 3cm kim bạc', 30],
    ['earring', 'Bông tai kim bạc dài 1,5 cm', 15],
    ['earring', 'Bông tai đường kính 2.5cm', 25],
    ['earring', 'Khuyên tai 4 ly', 4],
    ['earring', 'Khuyên tai 5li đính đá', 5],
    ['earring', '珍珠耳环 长度：35毫米，宽12毫米', 35],
    ['earring', '银耳钉 直径6mm珍珠', 6],
    ['earring', 'Drop earrings, 3 cm long, 1cm wide', 30],
    ['earring', 'Bông tai nơ 10x15mm', 15],
    ['earring', 'Hoop earrings 18-20mm', 19],
    ['earring', 'Bông Tai Đinh, Size 3mm 4mm 5mm A-1000', [3, 5]],
    ['earring', 'Bông tai đinh 2/3/4mm', [3, 4]],
    ['earring', ['Bông tai titan', 'Hồng / 3mm', 'Hồng / 4mm'], [3, 4]],
    ['earring', ['Bông tai (6mm)', 'Hồng / 6mm'], 6],
    ['earring', 'Bông tai tua rua ngọc trai 8mm', undefined],
    ['earring', 'Bông tai đinh ngọc trai 8mm', 8],
    ['earring', 'Bông tai kim 10mm', undefined],
    ['earring', 'Bông tai bạc 925 thép 316L A-152', undefined],
    ['earring', '#38 Bông tai ngôi sao đính đá A-168', undefined],
    ['earring', 'Bông tai dài 90cm', undefined],
    ['earring', 'Bông tai cỏ 4 lá, mẫu 2 lớp', undefined],
    ['necklace', 'Dây chuyền bạc 40+5cm', undefined],
    ['necklace', 'Dây chuyền dài 40cm + 5cm mặt 1.8cm', 18],
    ['necklace', 'Dây chuyền 45cm dày 2mm', undefined],
    ['necklace', '项链 链长40cm 吊坠15mm', 15],
    ['bracelet', 'Vòng tay hạt 8mm, dài 17cm', 8],
    ['ring', 'Nhẫn size 16mm', undefined],
    ['ring', 'Nhẫn nữ size 7 mặt 9mm', 9],
    ['phone_strap', 'Dây treo điện thoại hạt 6mm', undefined],
    ['phone_strap', '手机挂绳 珠子8mm 挂件25mm', 25],
    ['phone_strap', 'Charm điện thoại 8mm', undefined],
    ['phone_strap', 'Charm điện thoại hạt 8mm', undefined],
    ['phone_strap', 'Dây đeo điện thoại dài 17cm, charm 2cm', 20],
    ['other', 'Túi đính hạt 6mm', undefined],
  ]
  for (const [kind, texts, want] of cases) assert.deepEqual(read(kind, ...[texts].flat()), want, `${kind} ${texts}`)

  assert.deepEqual(sizeTexts('A-1002', [row('X 8mm A-1005', { skus: [sku('A-1002', '8mm')] })]), [], '标题写着别的款号的整条不用')
  assert.deepEqual(sizeTexts('A-1002', [row('X 8mm', { conflict: true }), row('Y 8mm', { status: 'draft' })]), [])
  assert.deepEqual(sizeTexts('a-1002', [row('Set 9mm', { codes: ['A-1002', 'A-7'], skus: [sku('A-1002', '6mm'), sku('A-7', '9mm')] })]), ['6mm'], '一条链接几个款：只看这个款的规格')

  const product = (more: object) => ({ id: 'p', name: 'A-1002', type: 'earring', assets: {}, createdAt: 0, updatedAt: 0, ...more }) as never
  let rows: SizeRow[] = [row('(6mm)Bông tai A-1002')]
  setStatedSizeRowsForTest(async () => rows)
  assert.deepEqual(await statedSize('earring', product({ realSizeMm: 9 })), { mm: 9 }, '你填的最大')
  assert.deepEqual(await statedSize('earring', product({ remark: 'dài 2cm' })), { mm: 6 }, '店铺写的先于备注')
  rows = [row('Bông tai Size 3mm 4mm 5mm A-1002')]
  const many = await statedSize('earring', product({ remark: 'Size 3mm 4mm 5mm' }))
  assert.deepEqual(many, { range: [3, 5] })
  assert.deepEqual([8, 4, 2, undefined].map((mm) => withinStated(mm, many)), [5, 4, 3, undefined])
  setStatedSizeRowsForTest(async () => { throw new Error('店铺库打不开') })
  assert.deepEqual(await statedSize('earring', product({ remark: 'approximately 14-18 mm tall' })), { mm: 16 }, '店铺读不到照旧用备注')
  assert.equal(await statedSize('earring', product({ remark: 'Bông tai A-168' })), undefined)
  assert.equal(await statedSize('necklace', product({ remark: 'Dây chuyền 40+5cm' })), undefined, '尾链不当吊坠')
  // 写着是珠子的，备注里也不能当吊坠、挂件；没写量哪里的，首饰照旧
  assert.equal(await statedSize('necklace', product({ name: 'D-1', remark: '珠子8mm' })), undefined)
  assert.equal(await statedSize('necklace', product({ name: 'D-1', remark: 'hạt 6mm' })), undefined)
  assert.deepEqual(await statedSize('necklace', product({ name: 'D-1', remark: 'approximately 14-18 mm tall' })), { mm: 16 })
  assert.deepEqual(await statedSize('bracelet', product({ name: 'S-1', remark: 'hạt 6mm' })), { mm: 6 })
  for (const remark of ['珠子8mm', 'hạt 6mm', 'approximately 14-18 mm tall', '全长约17厘米', '7cm']) assert.equal(await statedSize('phone_strap', product({ name: '水晶手机链', remark })), undefined, remark)
  assert.deepEqual(await statedSize('phone_strap', product({ name: '水晶手机链', remark: '挂件 22mm' })), { mm: 22 })
  assert.deepEqual(await statedSize('phone_strap', product({ name: '水晶手机链', remark: '珠子8mm', realSizeMm: 25 })), { mm: 25 })
  assert.equal(await statedSize('other', product({ name: '包', remark: 'hạt 6mm' })), undefined)
  setStatedSizeRowsForTest()
  console.log('stated-size smoke passed')
}
void main().catch((error) => { console.error(error); process.exit(1) })
