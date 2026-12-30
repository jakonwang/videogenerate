import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { brandTextPlace } from '../src/main/modules/brand-templates/render'
import { planBrandShots } from '../src/shared/brandLineup'
import { BUILTIN_BRAND_TEMPLATES, brandCrop, brandImagesPerProduct, buildBrandImagePrompt, isWornTemplate, mergeLiveDescription, mergeLiveImages, normalizeBrandCopy, parseBrandAnalysis, parseBrandCheck, parsePolicy } from '../src/shared/brandTemplates'

// 品牌字不能压住商品：伸到顶部放底部，上下都满就不放
assert.equal(brandTextPlace(undefined, true), 'top')
assert.equal(brandTextPlace({ x: 0.25, y: 0.31, w: 0.5, h: 0.48 }, false), 'top')
assert.equal(brandTextPlace({ x: 0.157, y: 0.114, w: 0.698, h: 0.73 }, true), 'bottom')
assert.equal(brandTextPlace({ x: 0.291, y: 0.126, w: 0.475, h: 0.753 }, false), 'none')

const ANALYSIS = {
  refs: [2, 9], category: 'necklace', subject: 'gold necklace with one white flower', name: 'Dây chuyền nhành hoa',
  moodTitle: 'Dịu dàng là em', moodText: 'Hoa trắng bên xương quai xanh, hợp với áo cổ rộng và váy ren.', craftTitle: 'Từng cánh hoa tinh tế', craftText: 'Bốn viên đá nhỏ bắt sáng nhẹ nhàng.',
  specs: [{ label: 'Chất liệu', value: 'Đồng mạ vàng' }, { label: '', value: 'x' }],
}

async function main() {
  // ---- 纯函数
  const shots = planBrandShots({ templateIds: ['a', 'b', 'a'], shots: ['cover', 'wear', 'macro'] })
  assert.deepEqual(Object.keys(shots), ['cover:a', 'cover:b', 'wear', 'macro'])
  assert.equal(shots.wear.templateId, 'a', 'other shots use the main template')
  assert.equal(brandImagesPerProduct(2, ['cover', 'wear', 'macro']), 4)
  assert.equal(brandImagesPerProduct(0, ['cover']), 0)

  // 真人首图：有自己的拍法，不带礼盒；重画时带上上一张的问题
  const wornTemplate = BUILTIN_BRAND_TEMPLATES.find((entry) => entry.id === 'worn')!
  assert.ok(wornTemplate.worn && isWornTemplate(wornTemplate.id) && !isWornTemplate('burgundy'))
  const wornCover = buildBrandImagePrompt({ shot: 'cover', template: wornTemplate, category: 'earring', subject: 's', refCount: 2, giftBox: true, fix: '少一条链' })
  assert.ok(/second earring/.test(wornCover) && !/gift box/.test(wornCover) && wornCover.endsWith('少一条链'))
  assert.ok(!/brand name/.test(wornCover), 'no space reserved for a big brand name')
  assert.ok(/worn on the slim wrist/.test(buildBrandImagePrompt({ shot: 'wear', template: wornTemplate, category: 'bracelet', subject: 's', refCount: 1 })), 'other shots stay as they were')

  const template = BUILTIN_BRAND_TEMPLATES.find((entry) => entry.id === 'burgundy')!
  const cover = buildBrandImagePrompt({ shot: 'cover', template, category: 'necklace', subject: 's', refCount: 2 })
  assert.ok(cover.includes('bottom right corner is calm') && !cover.includes('gift box shown') && !cover.includes('brand gift box'), 'no gift box unless asked')
  const gift = buildBrandImagePrompt({ shot: 'cover', template: { ...template, scenePath: 'x.png' }, category: 'necklace', subject: 's', refCount: 2, giftBox: true })
  assert.ok(gift.includes('Image 3 shows the scene') && gift.includes('Image 4 shows the brand gift box'), 'reference order matches the uploaded images')
  assert.ok(!buildBrandImagePrompt({ shot: 'wear', template, category: 'ring', subject: 's', refCount: 1, giftBox: true }).includes('gift box'), 'gift box only on the cover')

  const parsed = parseBrandAnalysis('```json\n' + JSON.stringify(ANALYSIS) + '\n```', 3)
  assert.deepEqual(parsed.refs, [1], 'photo numbers out of range are ignored')
  assert.equal(parsed.copy.specs.length, 1, 'empty specs dropped')
  assert.throws(() => parseBrandAnalysis('{"category":"ring"}', 1))
  assert.equal(parsePolicy('[1] Đổi mới trong 7 ngày [2] Quay video mở hộp'), 'Đổi mới trong 7 ngày\nQuay video mở hộp', 'rules stay on separate lines')
  assert.equal(normalizeBrandCopy({ name: '  a \n b ' }).name, 'a b')
  const checks = parseBrandCheck('{"wear":{"same":false,"note":"少一颗石头","box":[500,200,700,600]},"hold":{"same":true,"box":[1,2]},"x":{}}', ['wear', 'hold', 'macro'])
  assert.equal(checks.wear.check, 'warn')
  assert.deepEqual([checks.wear.box!.x, checks.wear.box!.y], [0.2, 0.5])
  assert.ok(checks.hold.check === 'ok' && !checks.hold.box && !checks.macro)

  // 取景：商品放大但不裁掉、不压到顶部品牌字
  for (const box of [{ x: 0.35, y: 0.55, w: 0.27, h: 0.27 }, { x: 0.05, y: 0.3, w: 0.9, h: 0.45 }, { x: 0.6, y: 0.1, w: 0.3, h: 0.8 }]) {
    const crop = brandCrop(box)
    assert.ok(crop.size <= 1 && crop.size >= 1 / 1.4 - 1e-9)
    assert.ok(crop.x >= 0 && crop.y >= 0 && crop.x + crop.size <= 1 + 1e-9 && crop.y + crop.size <= 1 + 1e-9, 'crop stays inside')
    assert.ok(box.x >= crop.x - 1e-9 && box.x + box.w <= crop.x + crop.size + 1e-9, 'product is not cut')
  }
  assert.equal(brandCrop(undefined).size, 1)

  // 在售商品：新图在前、原图在后、去重、最多 9 张；详情文字不动
  const pic = (uri: string) => ({ uri, width: 1, height: 2, url: `https://x/${uri}` })
  const many = Array.from({ length: 9 }, (_, n) => pic(`o${n}`))
  assert.deepEqual(mergeLiveImages([pic('n1'), pic('o0')], many, true).map((image) => image.uri), ['n1', 'o0', 'o1', 'o2', 'o3', 'o4', 'o5', 'o6', 'o7'])
  assert.deepEqual(mergeLiveImages([pic('n1')], many, false).map((image) => image.uri), ['n1'])
  const html = '<p>Chất liệu: bạc</p><p><img src="old1" width="1" height="1"></p><img src="old2">'
  assert.equal(mergeLiveDescription(html, [pic('n1')], false), '<p>Chất liệu: bạc</p><img src="https://x/n1" width="1" height="2">')
  assert.ok(mergeLiveDescription(html, [pic('n1')], true).endsWith('height="2"><img src="old1" width="1" height="1"><img src="old2">'))
  assert.ok(mergeLiveDescription('', [pic('n1')], true).length < 100)
  assert.throws(() => mergeLiveDescription(`<p>${'a'.repeat(9_990)}</p>`, [pic('n1')], true), /太长/)

  // ---- 整条流程
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogenerate-brand-'))
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  try {
    const { brandTemplatesService: service, setBrandTemplatesTestDependencies } = await import('../src/main/modules/brand-templates/service')
    const { listingDraftsService } = await import('../src/main/modules/listing-drafts/service')
    const photo = path.join(root, 'photo.png')
    await sharp({ create: { width: 600, height: 600, channels: 3, background: '#eee' } }).png().toFile(photo)
    const word = path.join(root, 'word.png')
    await sharp({ create: { width: 400, height: 100, channels: 3, background: '#fff' } }).composite([{ input: await sharp({ create: { width: 200, height: 30, channels: 3, background: '#a38271' } }).png().toBuffer(), left: 100, top: 35 }]).png().toFile(word)

    const prompts: Array<{ prompt: string; images: string[] }> = []
    let failWear = true
    const applied: any[] = []
    setBrandTemplatesTestDependencies({
      credentials: async () => ({}),
      sleep: async () => undefined,
      brandName: async () => 'Từ bộ nhớ',
      chat: async ({ prompt }) => {
        if (/warranty \/ exchange policy/.test(prompt)) return { content: 'Đổi mới trong 7 ngày' }
        if (/Image 1 is the real product/.test(prompt)) return { content: JSON.stringify({ 'cover:burgundy': { same: true, box: [500, 300, 800, 600] }, macro: { same: false, note: '花瓣少一片' }, wear: { same: true } }) }
        return { content: JSON.stringify(ANALYSIS) }
      },
      image: async ({ prompt, imagePaths, outputPath }) => {
        prompts.push({ prompt, images: imagePaths })
        if (/worn at the collarbone/.test(prompt) && failWear) throw new Error('出图平台忙')
        await mkdir(path.dirname(outputPath), { recursive: true })
        await sharp({ create: { width: 1024, height: 1024, channels: 3, background: /burgundy/.test(prompt) ? '#4a1528' : '#f2ede6' } }).png().toFile(outputPath)
      },
      draft: async (id) => (id === 'd1' ? { id, source: { title: '花枝项链', props: [{ name: '材质', value: '铜' }] }, images: [], sourceImages: [photo, photo] } : null),
      applyToDraft: async (input) => { applied.push(input) },
    })

    assert.equal((await service.state()).kit.brandName, 'Từ bộ nhớ', 'brand name is prefilled from brand memory')
    await assert.rejects(service.create({ items: [{ imagePaths: [photo] }], templateIds: ['burgundy'], shots: ['cover'] }), /品牌资料/)
    await assert.rejects(service.saveKit({ brandName: ' ' }), /品牌名/)
    const kit = await service.saveKit({ brandName: 'LUMÉE', wordmarkPath: word, policy: '7 天内换新' })
    assert.equal(kit.policyVi, 'Đổi mới trong 7 ngày')
    assert.ok(kit.wordmarkPath !== word && existsSync(kit.wordmarkPath!), 'brand images are copied')
    await assert.rejects(service.saveKit({ policyVi: '中文' }), /越南语/)
    assert.equal((await service.saveKit({ accent: '#112233' })).wordmarkPath, kit.wordmarkPath, 'untouched images stay')

    await assert.rejects(service.create({ items: [{ imagePaths: [photo] }], templateIds: ['nope'], shots: ['cover'] }), /模板/)
    await service.create({ items: [{ draftId: 'd1' }, { imagePaths: [photo], name: '上传的' }], templateIds: ['burgundy', 'stone'], shots: ['cover', 'wear', 'hold', 'macro'], giftBox: true })
    await service.idle()
    let items = (await service.state()).items
    assert.equal(items.length, 2)
    let one = items.find((item) => item.draftId === 'd1')!
    // 没过核对、没核对成的都拦下，不排版；人点头了才放进去
    assert.deepEqual([one.held, one.ready], [['cover:stone', 'hold', 'macro'], true])
    assert.deepEqual(one.outputs.filter((output) => output.kind === 'main').map((output) => output.key), ['cover:burgundy'])
    assert.match(one.shots.hold.note!, /没核对上/)
    await assert.rejects(service.setCover({ id: one.id, key: 'cover:stone' }), /没过核对/)
    for (const key of one.held) one = await service.acceptShot({ id: one.id, key })
    assert.deepEqual(one.held, [])
    assert.equal(one.giftBox, false, 'gift box needs a photo')
    assert.equal(one.status, 'partial')
    assert.equal(one.shots.wear.error, '出图平台忙')
    assert.equal(one.shots.macro.check, 'warn')
    assert.ok(one.facts.includes('材质：铜'))
    assert.deepEqual(one.outputs.map((output) => output.key), ['cover:burgundy', 'cover:stone', 'hold', 'macro', 'd-spec', 'd-mood', 'd-craft', 'd-care'])
    for (const output of one.outputs) {
      const meta = await sharp(output.path).metadata()
      assert.deepEqual([meta.width, meta.height], output.kind === 'main' ? [1200, 1200] : [1000, 1666])
    }
    // 品牌字真的画上去了：深底上出现了浅色像素
    const stats = await sharp(await sharp(one.outputs[0].path).extract({ left: 350, top: 70, width: 500, height: 200 }).png().toBuffer()).stats()
    assert.ok(stats.channels[1].max > 200, 'wordmark is drawn on the cover')

    // 只重做失败的那张
    failWear = false
    const before = prompts.length
    await service.retry({ id: one.id })
    await service.idle()
    assert.equal(prompts.length, before + 1, 'only the failed shot is redone')
    items = (await service.state()).items
    const fixed = items.find((item) => item.id === one.id)!
    assert.equal(fixed.status, 'done')

    // 改字只排版；换首图
    const calls = prompts.length
    const edited = await service.updateCopy({ id: one.id, copy: { ...fixed.copy!, name: 'Tên mới' } })
    assert.equal(edited.copy!.name, 'Tên mới')
    assert.notEqual(edited.outputs[0].path, fixed.outputs[0].path)
    assert.ok(!existsSync(fixed.outputs[0].path), 'old layout removed')
    const swapped = await service.setCover({ id: one.id, key: 'cover:stone' })
    assert.equal(swapped.outputs[0].key, 'cover:stone')
    assert.equal(prompts.length, calls, 'text edits never call the image model')

    // 放进草稿：备用首图单独给，不占主图
    await service.applyToDraft(items.map((item) => item.id))
    assert.equal(applied.length, 1, 'only products with a draft')
    assert.deepEqual([applied[0].main.length, applied[0].spare.length, applied[0].description.length], [4, 1, 4])
    assert.ok(applied[0].main[0].includes('cover-stone'))

    // 导出不覆盖
    const out = path.join(root, 'out')
    await mkdir(out)
    await service.exportTo([one.id], out)
    await service.exportTo([one.id], out)
    assert.deepEqual((await readdir(out)).sort(), ['花枝项链', '花枝项链 2'])

    // 自己做的模板：场景图一起给 AI
    const mine = await service.createTemplate({ name: '春节', description: '红丝绸' })
    await service.addCover({ id: items.find((item) => item.id !== one.id)!.id, templateId: mine.id })
    await service.idle()
    assert.ok(prompts.at(-1)!.images.includes(mine.scenePath!), 'scene image is sent with the product')
    await service.removeTemplate(mine.id)
    await service.remove([one.id])
    assert.equal((await service.state()).items.length, 1)
    assert.ok(!existsSync(path.dirname(path.dirname(swapped.outputs[0].path))), 'files removed with the product')

    // 真人首图：不走抠图贴图；比对没过自动重画，重画带上原因
    let bad = 1
    const wornPrompts: string[] = []
    setBrandTemplatesTestDependencies({
      credentials: async () => ({}),
      canPaste: async () => { throw new Error('真人首图不该抠图') },
      chat: async ({ prompt }) => ({ content: /Image 1 is the real product/.test(prompt) ? JSON.stringify({ 'cover:worn': bad-- > 0 ? { same: false, note: '链子少一层' } : { same: true, box: [400, 300, 700, 700] } }) : JSON.stringify(ANALYSIS) }),
      image: async ({ prompt, outputPath }) => {
        wornPrompts.push(prompt)
        await mkdir(path.dirname(outputPath), { recursive: true })
        await sharp({ create: { width: 1024, height: 1024, channels: 3, background: '#333333' } }).png().toFile(outputPath)
      },
    })
    const [wornItem] = await service.create({ items: [{ imagePaths: [photo], name: '真人' }], templateIds: ['worn'], shots: ['cover'] })
    await service.idle()
    const wornDone = (await service.state()).items.find((item) => item.id === wornItem.id)!
    assert.deepEqual([wornDone.shots['cover:worn'].check, wornDone.shots['cover:worn'].tries, wornPrompts.length], ['ok', 1, 2])
    assert.ok(wornPrompts[1].endsWith('链子少一层'))
    const region = async (left: number, top: number, width: number, height: number) => (await sharp(await sharp(wornDone.outputs[0].path).extract({ left, top, width, height }).png().toBuffer()).stats()).channels[1].max
    assert.ok((await region(48, 48, 190, 44)) > 200, 'small brand mark in the corner')
    assert.ok((await region(300, 0, 600, 400)) < 80, 'no big brand name on the cover')
    await service.remove([wornItem.id])

    // ---- 在售商品：读 → 出图 → 备份 → 提交 → 审核 → 恢复
    type Shelf = { name: string; images: ReturnType<typeof pic>[]; description: string; price: string; status: number; audit: number }
    const shelf: Record<string, Shelf> = {}
    for (const id of ['L1', 'L2', 'L3', 'L4']) shelf[id] = { name: `Vòng cổ ${id}`, images: [pic(`${id}-a`), pic(`${id}-b`)], description: `<p>Chữ ${id}</p><img src="${id}-old">`, price: '99800', status: 4, audit: 3 }
    const saves: any[] = []
    const backupAtSave: boolean[] = []
    let uploads = 0
    let reject = new Set<string>()
    let touchPrice = false
    let loginGone = false
    const lacking = new Set<string>()
    setBrandTemplatesTestDependencies({
      credentials: async () => ({}),
      chat: async ({ prompt }) => ({ content: /Image 1 is the real product/.test(prompt) ? JSON.stringify(Object.fromEntries(['cover:stone', 'cover:sage', 'wear'].map((key) => [key, { same: true }]))) : JSON.stringify(ANALYSIS) }),
      image: async ({ outputPath }) => {
        await mkdir(path.dirname(outputPath), { recursive: true })
        await sharp({ create: { width: 1024, height: 1024, channels: 3, background: '#f2ede6' } }).png().toFile(outputPath)
      },
      shops: async () => [{ shopKey: 's1', name: 'Lumée VN', region: 'VN', loggedIn: true }, { shopKey: 's2', name: 'TH', region: 'TH', loggedIn: true }, { shopKey: 's3', name: 'US', region: 'US', loggedIn: true }],
      sleep: async () => undefined,
      seller: {
        list: async () => ({ total: 4, rows: Object.entries(shelf).map(([productId, item]) => ({ productId, name: item.name, thumb: '', sku: '' })) }),
        download: async (_url, target) => { await sharp(photo).jpeg().toFile(target) },
        session: async (_shop, work) => {
          if (loginGone) throw new Error('这个店铺的商家后台登录过期了，先到「店铺管理」重新登录')
          return await work({
            read: async (id) => ({ ...structuredClone(shelf[id]), facts: 'Chất liệu: Bạc', skus: [[id, 'sku', shelf[id].price]], raw: { id } }),
            missing: async (product) => lacking.has((product.raw as any).id) ? ['原产国'] : [],
            upload: async () => pic(`new-${(uploads += 1)}`),
            save: async (input) => {
              if (reject.has(input.productId)) throw new Error('店铺没收下：违规')
              backupAtSave.push(existsSync(path.join(root, 'db', 'brand-live-backups.json')))
              saves.push(input)
              shelf[input.productId].images = input.images as any
              if (input.description !== undefined) shelf[input.productId].description = input.description
              if (touchPrice) shelf[input.productId].price = '1'
            },
          })
        },
      },
    })
    assert.deepEqual((await service.liveShops()).map((shop) => shop.shopKey), ['s1', 's2'], 'only shops whose language we can write')
    await assert.rejects(service.create({ items: [{ live: { shopKey: 's3', productId: 'L1' } }], templateIds: ['stone'], shots: ['cover'] }), /这家店还不能做/)
    const made = await service.create({ items: ['L1', 'L2', 'L3', 'L4'].map((productId) => ({ live: { shopKey: 's1', productId } })), templateIds: ['stone', 'sage'], shots: ['cover', 'wear'] })
    await service.idle()
    const byLive = async (id: string) => (await service.state()).items.find((item) => item.live?.productId === id)!
    assert.equal((await byLive('L1')).name, 'Vòng cổ L1')
    assert.equal((await byLive('L1')).sourceImages.length, 1, 'identical photos are kept once')
    assert.ok((await byLive('L1')).facts.includes('Bạc'))
    const idOf = (id: string) => made.find((item) => item.live!.productId === id)!.id

    // 缺必填资料：不传图、不提交，也不留下草稿
    lacking.add('L1')
    await service.swapLive({ ids: [idOf('L1')] })
    await service.idle()
    assert.match((await byLive('L1')).liveSwap!.error!, /缺少必填资料：原产国/)
    assert.equal(uploads + saves.length, 0)
    lacking.clear()
    await service.swapLive({ ids: [idOf('L1')] })
    await assert.rejects(service.remove([idOf('L1')]), /正在换到店铺/)
    await service.idle()
    assert.equal((await byLive('L1')).liveSwap!.status, 'review')
    assert.deepEqual(Object.keys(saves[0]).sort(), ['description', 'images', 'productId'], 'nothing but images and details is sent')
    assert.ok(backupAtSave[0], 'backup is written before submitting')
    assert.deepEqual(saves[0].images.map((image: any) => image.uri).slice(-2), ['L1-a', 'L1-b'], 'originals follow the new images')
    assert.equal(saves[0].images.length, 4, 'spare cover is not sent')
    assert.ok(saves[0].description.startsWith('<p>Chữ L1</p><img') && saves[0].description.endsWith('<img src="L1-old">'))
    assert.ok((await service.liveProducts('s1')).rows.find((row) => row.productId === 'L1')!.swapped)

    // 审核结果：店里是新图才算好
    shelf.L1.audit = 1
    assert.deepEqual(await service.checkLive(), { done: 0, waiting: 1 })
    shelf.L1.audit = 3
    assert.deepEqual(await service.checkLive(), { done: 1, waiting: 0 })

    // 再换一次：备份还是最早的原图
    await service.swapLive({ ids: [idOf('L1')], keepOld: false })
    await service.idle()
    assert.equal(saves[1].images.length, 2)
    await service.restoreLive({ shopKey: 's1', productId: 'L1' })
    assert.deepEqual(shelf.L1.images.map((image) => image.uri), ['L1-a', 'L1-b'])
    assert.equal(shelf.L1.description, '<p>Chữ L1</p><img src="L1-old">')
    assert.equal((await byLive('L1')).liveSwap!.status, 'restored')
    await assert.rejects(service.restoreLive({ shopKey: 's1', productId: 'L2' }), /没有备份/)

    // 审核中的不碰；连续两个没成就停
    shelf.L2.audit = 1
    reject = new Set(['L3'])
    const sent = saves.length
    await service.swapLive({ ids: ['L2', 'L3', 'L4'].map(idOf) })
    await service.idle()
    assert.ok(/正在审核/.test((await byLive('L2')).liveSwap!.error!))
    assert.ok(/违规/.test((await byLive('L3')).liveSwap!.error!))
    assert.ok(/连续两个/.test((await byLive('L4')).liveSwap!.error!))
    assert.equal(saves.length, sent)

    // 提交后价格变了：马上停
    reject = new Set()
    touchPrice = true
    await service.swapLive({ ids: ['L3', 'L4'].map(idOf) })
    await service.idle()
    assert.ok(/价格/.test((await byLive('L3')).liveSwap!.error!))
    assert.ok(/没动/.test((await byLive('L4')).liveSwap!.error!))
    loginGone = true
    await service.swapLive({ ids: [idOf('L4')] })
    await service.idle()
    assert.ok(/登录过期/.test((await byLive('L4')).liveSwap!.error!))
    // 提交出了岔子的也能恢复
    loginGone = false
    touchPrice = false
    await service.restoreLive({ shopKey: 's1', productId: 'L3' })
    assert.deepEqual(shelf.L3.images.map((image) => image.uri), ['L3-a', 'L3-b'])

    // 草稿那一头：主图、详情图换成模板图，水印步骤不动它，原图还能换回来
    const { setListingDraftsTestDependencies } = await import('../src/main/modules/listing-drafts/service')
    const watermarked: string[][] = []
    setListingDraftsTestDependencies({
      justone: async () => ({ data: { title: '项链', main_imgs: ['//a/a.jpg'], skus: [] } }),
      download: async () => ({ buffer: await sharp(photo).png().toBuffer(), ext: '.png' }),
      upsertProduct: async () => ({ id: 'p1' }),
      watermark: async ({ sourcePaths }) => { watermarked.push(sourcePaths); return { success: [], failed: [] } },
    })
    const { drafts } = await listingDraftsService.create({ links: '7128843306521', options: { copy: false } })
    await listingDraftsService.idle()
    const source = (await listingDraftsService.get(drafts[0].id))!.sourceImages[0]
    const withBrand = (await listingDraftsService.applyBrandImages({ id: drafts[0].id, main: [photo, word], description: [photo], spare: [word] }))!
    assert.ok(withBrand.images.every((image) => image.origin === 'template' && existsSync(image.path) && image.path !== photo))
    assert.equal(withBrand.descriptionImages!.length, 1)
    assert.equal(withBrand.brandImages!.length, 4)
    const spare = withBrand.brandImages![2]
    const edited2 = (await listingDraftsService.update({ id: drafts[0].id, patch: { images: [{ path: spare, original: spare, origin: 'template' }, { path: source, original: source, origin: '1688' }, { path: 'C:/other.png', original: 'C:/other.png', origin: 'upload' }] } }))!
    assert.deepEqual(edited2.images.map((image) => image.path), [spare, source], 'spare cover and original photo can be swapped in')
    await listingDraftsService.applyBrandImages({ id: drafts[0].id, main: [photo], description: [], spare: [] })
    await listingDraftsService.retry({ id: drafts[0].id, stage: 'images', watermarkTemplateId: 'w1' })
    await listingDraftsService.idle()
    const marked = (await listingDraftsService.get(drafts[0].id))!
    assert.equal(marked.stages.images.status, 'done')
    assert.equal(watermarked.length, 0, 'template images are never watermarked')
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
  console.log('brand-templates smoke passed')
}

void main().catch((error) => {
  console.error(error)
  process.exit(1)
})
