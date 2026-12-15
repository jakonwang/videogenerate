import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { readImageTables, writeImageSheets } from '../src/main/modules/product-codes/sheet'
import { excelImage, imageHash } from '../src/main/modules/sourcing-pick/images'
import {
  detectFieldMap,
  differenceHash,
  factoryExcluded,
  finalizeScores,
  fullSizeImageUrl,
  imageDownloadUrls,
  parseSalesText,
  groupDuplicates,
  hammingDistance,
  markTop,
  normalizeAiScore,
  parseFeishuTableUrl,
  parsePrice,
  pickTop,
  priceScore,
  type SourcingItem,
} from '../src/shared/sourcingPick'

const item = (id: string, patch: Partial<SourcingItem> = {}): SourcingItem => ({
  id, rowKey: id, title: '', priceText: '', factory: '', tags: [], category: '', reason: '', picked: false, ...patch,
})

async function square(color: string, mark?: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#fff"/><circle cx="${mark === 'b' ? 60 : 140}" cy="100" r="50" fill="${color}"/>${mark === 'c' ? '<rect x="0" y="150" width="200" height="50" fill="#000"/>' : ''}</svg>`
  return sharp(Buffer.from(svg)).jpeg().toBuffer()
}

async function main() {
  // 价格、厂家
  assert.equal(parsePrice('¥4.50'), 4.5)
  assert.equal(parsePrice('3.8-4.2元'), 3.8)
  assert.equal(parsePrice(5), 5)
  assert.equal(parsePrice('面议'), undefined)
  assert.ok(factoryExcluded('汕尾喜凰银饰厂', ['喜凰银饰厂']))
  assert.ok(!factoryExcluded('海丰十间首饰商行', ['喜凰银饰厂', ' ']))

  // 飞书链接
  assert.deepEqual(parseFeishuTableUrl('https://abc.feishu.cn/base/DQcSbPAZ?table=tblRh&view=vewk'), { kind: 'base', token: 'DQcSbPAZ', tableId: 'tblRh', viewId: 'vewk' })
  assert.equal(parseFeishuTableUrl('https://abc.feishu.cn/wiki/Wk123')?.kind, 'wiki')
  assert.equal(parseFeishuTableUrl('https://example.com/base/x'), null)

  // 列识别
  const map = detectFieldMap([
    { name: '商品名称', type: 'text' }, { name: '单价', type: 'number' }, { name: '厂家', type: 'text' },
    { name: '图片', type: 'image' }, { name: '链接', type: 'link' }, { name: '数量', type: 'number' }, { name: '是否购买', type: 'select' },
  ])
  assert.deepEqual(map, { title: '商品名称', price: '单价', factory: '厂家', image: '图片', link: '链接', quantity: '数量', purchase: '是否购买' })
  assert.equal(detectFieldMap([{ name: '附件', type: 'image' }, { name: '店铺名称', type: 'text' }]).image, '附件')

  // 哈希：同图距离 0，不同图距离大
  const a = await square('#e11d48')
  const a2 = await sharp(a).resize(150, 150).jpeg({ quality: 60 }).toBuffer()
  const b = await square('#e11d48', 'b')
  const ha = await imageHash(a)
  assert.ok(hammingDistance(ha, await imageHash(a2)) <= 5, 'resized copy should match')
  assert.ok(hammingDistance(ha, await imageHash(b)) > 12, 'different image should not match')
  assert.equal(differenceHash(Array.from({ length: 72 }, (_, i) => (72 - i) * 3)), 'ffffffffffffffff')

  // 同图合并：留最便宜的
  const items = [
    item('x1', { hash: ha, price: 4.7 }),
    item('x2', { hash: ha, price: 4.5 }),
    item('x3', { hash: await imageHash(b), price: 3 }),
    item('x4', { hash: ha, price: 6, rejected: 'price' }),
  ]
  assert.equal(groupDuplicates(items), 1)
  assert.equal(items[1].rejected, undefined)
  assert.equal(items[1].groupSize, 2)
  assert.equal(items[0].rejected, 'duplicate')
  assert.equal(items[0].groupId, 'x2')
  assert.equal(items[3].rejected, 'price')

  // 评分
  assert.equal(priceScore(5, 3, 5), 6)
  assert.equal(priceScore(3, 3, 5), 20)
  assert.equal(priceScore(undefined, 3, 5), 10)
  assert.deepEqual(normalizeAiScore({ element: 99, finesse: -3, tags: ['蝴蝶', ''], category: '', reason: 'x' }), { element: 40, finesse: 0, tags: ['蝴蝶'], category: '其他', reason: 'x' })
  const scored = [
    item('s1', { hash: '0000000000000000', price: 4, scores: { element: 38, finesse: 22, price: 0, unique: 0 }, category: '蝴蝶', tags: ['蝴蝶'] }),
    item('s2', { hash: '0000000000000001', price: 4, scores: { element: 36, finesse: 22, price: 0, unique: 0 }, category: '蝴蝶', tags: ['蝴蝶', '粉'] }),
    item('s3', { hash: 'ffffffffffffffff', price: 3, scores: { element: 30, finesse: 20, price: 0, unique: 0 }, category: '花', tags: ['花'] }),
    item('s4', { rejected: 'price', price: 9 }),
  ]
  finalizeScores(scored, 5)
  assert.equal(scored[0].scores!.unique, 15)
  assert.equal(scored[1].scores!.unique, 9, 'near-identical image to a higher one loses 6')
  assert.equal(scored[2].scores!.price, 20)
  assert.equal(scored[0].score, 38 + 22 + 13 + 15)
  pickTop(scored, 2)
  assert.deepEqual(scored.filter((x) => x.picked).map((x) => x.id).sort(), ['s1', 's3'])
  assert.equal(scored.filter((x) => x.picked).length, 2)
  assert.ok(!scored[3].picked)
  markTop(scored, 1)
  assert.equal(scored.filter((x) => x.rank === 1).length, 1)
  assert.equal(scored[0].scores!.heat, undefined, '没有销量就不算热度')

  // 市场热度：货源带销量时，销量最高 10 分、没卖过 0 分，总分按 110 折回 100
  const hot = [
    item('h1', { price: 4, sales: 50000, scores: { element: 30, finesse: 20, price: 0, unique: 0 }, category: 'a', tags: ['a'] }),
    item('h2', { price: 4, sales: 500, scores: { element: 30, finesse: 20, price: 0, unique: 0 }, category: 'b', tags: ['b'] }),
    item('h3', { price: 4, sales: 0, scores: { element: 30, finesse: 20, price: 0, unique: 0 }, category: 'c', tags: ['c'] }),
  ]
  finalizeScores(hot, 4)
  assert.deepEqual(hot.map((x) => x.scores!.heat), [10, 5, 0])
  assert.equal(hot[0].score, Math.round((30 + 20 + 20 + 15 + 10) * 100 / 110))
  assert.ok(hot[0].score! > hot[1].score! && hot[1].score! > hot[2].score!)

  assert.equal(parseSalesText('1000+'), 1000)
  assert.equal(parseSalesText('2万+'), 20000)
  assert.equal(parseSalesText('30K+ bought in past month'), 30000)
  assert.equal(parseSalesText('26.7k+ sold'), 26700)
  assert.equal(parseSalesText('31637'), 31637)
  assert.equal(parseSalesText(''), undefined)

  // Excel：写带图表格再读回来
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sourcing-'))
  try {
    // 导出图：大图缩到 800，小图不放大，长图补白不裁
    assert.equal(fullSizeImageUrl('https://cbu01.alicdn.com/img/ibank/a_!!1-0-cib.310x310.jpg'), 'https://cbu01.alicdn.com/img/ibank/a_!!1-0-cib.jpg')
    assert.equal(fullSizeImageUrl('https://img.alicdn.com/x/a.jpg_220x220q90.jpg'), 'https://img.alicdn.com/x/a.jpg')
    assert.equal(fullSizeImageUrl('https://p9.ecombdimg.com/a.310x310.jpg'), 'https://p9.ecombdimg.com/a.310x310.jpg')
    const cmm = 'https://cdn-images.chanmama.com/a.jpeg?source=' + encodeURIComponent('https://p3-aio.ecombdimg.com/img/x~tplv-dy-shrink:750:750.jpg')
    assert.deepEqual(imageDownloadUrls(cmm, true), ['https://p3-aio.ecombdimg.com/img/x~tplv-dy-shrink:750:750.jpg', 'https://p9-aio.ecombdimg.com/img/x~tplv-dy-shrink:750:750.jpg', cmm])
    assert.equal(imageDownloadUrls(cmm)[0], cmm)
    for (const [w, h, side] of [[1600, 1200, 800], [300, 200, 300]]) {
      const image = await excelImage(await sharp({ create: { width: w, height: h, channels: 3, background: '#c00' } }).png().toBuffer())
      const meta = await sharp(image!).metadata()
      assert.deepEqual([meta.width, meta.height], [side, side])
    }
    const xlsx = writeImageSheets([{
      name: '铜',
      header: ['商品名称', '图片', '单价', '厂家', '链接'],
      rows: [
        { cells: ['蝴蝶戒指', '', '4.50', '十间首饰商行', 'https://detail.1688.com/offer/1.html'], image: a },
        { cells: ['皇冠戒指', '', 3.6, '九好首饰商行', 'https://detail.1688.com/offer/2.html'], image: b },
        { cells: ['没图的', '', 2, '某厂', ''] },
      ],
      imageCol: 1,
    }])
    const file = path.join(dir, 'in.xlsx')
    await writeFile(file, xlsx)
    const [table] = readImageTables(xlsx)
    assert.deepEqual(table.header, ['商品名称', '图片', '单价', '厂家', '链接'])
    assert.equal(table.rows.length, 3)
    assert.equal(table.rows[0].cells[0], '蝴蝶戒指')
    assert.equal(table.rows[1].cells[2], '3.6')
    assert.ok(table.rows[0].image && table.rows[1].image && !table.rows[2].image, 'images land on their rows')
    assert.ok(hammingDistance(ha, await imageHash(table.rows[0].image!.data)) <= 5)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
  console.log('sourcing-pick smoke ok')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
