import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { brandImageRoute } from '../src/main/modules/brand-templates/draw'
import { parseLiveProduct } from '../src/main/modules/brand-templates/liveProducts'
import { cropSquare, pasteSquareBack } from '../src/main/modules/brand-templates/zoomFix'
import { buildSellerDraftBody, draftSkuImagePaths } from '../src/main/modules/listing-drafts/sellerDraftBody'
import { BUILTIN_BRAND_TEMPLATES, buildBrandAnalyzePrompt } from '../src/shared/brandTemplates'
import { brandGiftPlace, brandShotCaption, brandShotRefs, brandSpecImages, buildCloseupPrompt, buildLineupCheckPrompt, buildLineupImagePrompt, cleanBrandLineup, isMultiLineup, noLinkCount, parseBrandLineup, parseCloseups, parseLineupCheck, planBrandShots, zoomArea, type BrandLineup, type BrandOption } from '../src/shared/brandLineup'

/** 批量做图：多颜色、成套、只是包装不同 —— 认、排图、出图、核对、放大重画、填回规格 */
const option = (id: string, name: string, extra: Partial<BrandOption> = {}): BrandOption => ({ id, name, nameVi: name, kind: 'color', look: `${name} petals`, photos: [`${id}.jpg`], valueIds: [`v${id}`], ...extra })
const bracelet = { category: 'bracelet' as const, subject: 'clover bracelet', photos: [] }
const necklace = { category: 'necklace' as const, subject: 'clover necklace', photos: ['o1.jpg'] }
const luxe = BUILTIN_BRAND_TEMPLATES.find((template) => template.id === 'luxe')!
const ALL = ['cover', 'wear', 'hold', 'macro'] as const

function pure() {
  assert.equal(luxe.id, 'luxe')
  const colors: BrandLineup = { set: false, parts: [bracelet], options: [option('o1', 'Hồng'), option('o2', 'Trắng'), option('o3', '礼盒', { kind: 'pack' })] }
  assert.ok(isMultiLineup(colors) && !isMultiLineup(undefined) && !isMultiLineup({ ...colors, options: colors.options.slice(0, 1) }))

  // 两种颜色：首图、合照、每色一张、礼盒，佩戴手持轮着用；包装不单独画
  const plan = planBrandShots({ templateIds: ['luxe', 'stone'], shots: ALL, giftBox: true, lineup: colors })
  assert.deepEqual(Object.keys(plan), ['cover:luxe', 'cover:stone', 'group', 'option:o1', 'option:o2', 'gift', 'wear', 'hold', 'macro'])
  assert.deepEqual([plan['cover:luxe'].optionId, plan.wear.optionId, plan.hold.optionId], ['o1', 'o2', 'o1'])
  // 颜色太多：每种的单独图留着，去掉佩戴手持
  const many = planBrandShots({ templateIds: ['luxe'], shots: ALL, giftBox: true, lineup: { ...colors, options: Array.from({ length: 7 }, (_, n) => option(`o${n + 1}`, `c${n}`)) } })
  assert.equal(Object.keys(many).length, 9)
  assert.ok(many['option:o7'] && !many.gift && !many.wear)
  // 成套 × 两色：整套合照、每色一整套、每件一张
  const set: BrandLineup = { set: true, parts: [necklace, bracelet], options: [option('o1', 'Hồng'), option('o2', 'Trắng')] }
  assert.deepEqual(Object.keys(planBrandShots({ templateIds: ['luxe'], shots: ALL, giftBox: true, lineup: set })), ['cover:luxe', 'group', 'option:o1', 'option:o2', 'gift', 'part:0', 'part:1'])
  assert.deepEqual(Object.keys(planBrandShots({ templateIds: ['luxe'], shots: ['cover'], lineup: { ...set, options: set.options.slice(0, 1) } })), ['cover:luxe', 'group'])
  assert.deepEqual(Object.keys(planBrandShots({ templateIds: ['luxe'], shots: ['cover', 'macro'], giftBox: true })), ['cover:luxe', 'macro', 'gift'])

  assert.deepEqual([brandGiftPlace(colors), brandGiftPlace(set), brandGiftPlace({ ...colors, parts: [necklace] }), brandGiftPlace({ ...colors, parts: [{ ...bracelet, category: 'ring' }] })], ['card', 'card', 'card', 'scene'])
  assert.equal(brandShotCaption(colors, { shot: 'group' }).startsWith('3 màu'), false, 'caption is written for drawn options only when the pack is filtered')
  assert.equal(brandShotCaption(set, { shot: 'group' }), 'Bộ 2 món · 2 màu: Hồng · Trắng')
  assert.equal(brandShotCaption({ ...set, options: set.options.slice(0, 1) }, { shot: 'group' }), 'Bộ 2 món: dây chuyền + lắc tay')
  assert.equal(brandShotCaption(set, { shot: 'option', optionId: 'o2' }), 'Trắng')

  // 参考图顺序和提示词里写的编号一致；礼盒那张允许包装上的字
  const refs = brandShotRefs({ lineup: { ...colors, options: colors.options.slice(0, 2) }, state: { shot: 'group' }, giftPath: 'box.png' })
  assert.deepEqual([refs.paths, refs.productCount, refs.gift], [['o1.jpg', 'o2.jpg', 'box.png'], 2, 3])
  const drawn = { ...colors, options: colors.options.slice(0, 2) }
  const group = buildLineupImagePrompt({ lineup: drawn, state: { shot: 'group' }, template: luxe, refs: brandShotRefs({ lineup: drawn, state: { shot: 'group' } }) })
  assert.ok(group.includes('exactly two bracelets: one Hồng petals and one Trắng petals') && /No text, no letters/.test(group))
  const cover = buildLineupImagePrompt({ lineup: drawn, state: { shot: 'cover', optionId: 'o2', fix: '少一颗钻' }, template: luxe, refs: brandShotRefs({ lineup: drawn, state: { shot: 'cover', optionId: 'o2' }, giftPath: 'box.png' }) })
  assert.ok(/packaging from image 3 stands small/.test(cover) && /ivory silk satin/.test(cover) && cover.endsWith('少一颗钻'))
  // 第二种颜色带上第一种的照片，只学结构不学颜色
  const second = brandShotRefs({ lineup: drawn, state: { shot: 'option', optionId: 'o2' } })
  assert.deepEqual(second.paths, ['o2.jpg', 'o1.jpg'])
  assert.match(second.lines[1], /NEVER its color/)
  assert.deepEqual(brandShotRefs({ lineup: drawn, state: { shot: 'option', optionId: 'o1' } }).paths, ['o1.jpg'])
  assert.match(buildCloseupPrompt([bracelet], 2), /name no color/)
  assert.deepEqual(parseCloseups('{"pieces":[{"subject":"five clovers"}],"versions":["rose gold","silver"]}', 1, 2), { subjects: ['five clovers'], looks: ['rose gold', 'silver'] })
  assert.deepEqual(parseCloseups('{"pieces":[],"versions":["x"]}', 1, 2), { subjects: [], looks: [] })
  // 成套的几件分开拍：合照里每种颜色、每件都要有照片
  const apart: BrandLineup = { set: true, parts: [{ ...necklace, photos: ['n1', 'n2'] }, { ...bracelet, photos: ['b1', 'b2'] }], options: [option('o1', 'pink', { photos: ['n1', 'b1'] }), option('o2', 'silver', { photos: ['n2', 'x', 'b2'] })] }
  assert.deepEqual(brandShotRefs({ lineup: apart, state: { shot: 'group' } }).paths, ['n1', 'b1', 'n2', 'b2'])
  assert.deepEqual(brandShotRefs({ lineup: apart, state: { shot: 'option', optionId: 'o2' } }).paths, ['n2', 'b2', 'x'])
  assert.deepEqual(brandShotRefs({ lineup: apart, state: { shot: 'part', part: 1, optionId: 'o2' } }).paths, ['b2'])
  const wornSet = buildLineupImagePrompt({ lineup: set, state: { shot: 'cover', optionId: 'o1' }, template: luxe, refs: brandShotRefs({ lineup: set, state: { shot: 'cover', optionId: 'o1' } }) })
  assert.ok(/exactly one necklace and one bracelet/.test(wornSet) && /BELOW the necklace/.test(wornSet))
  assert.match(buildLineupCheckPrompt({ lineup: set, state: { shot: 'cover', optionId: 'o1' }, refs: brandShotRefs({ lineup: set, state: { shot: 'cover', optionId: 'o1' } }), gift: false, person: true }), /Image 2 is a NEW photo/)
  for (const template of BUILTIN_BRAND_TEMPLATES) for (const state of [{ shot: 'cover' }, { shot: 'group' }, { shot: 'option' }, { shot: 'part', part: 1 }, { shot: 'gift' }] as const) {
    const prompt = buildLineupImagePrompt({ lineup: set, state, template, refs: brandShotRefs({ lineup: set, state }) })
    assert.ok(!/undefined|\[object/.test(prompt) && prompt.length < 7000, `${template.id} ${state.shot}`)
  }

  // 认颜色：规格图自动归到那一种；编号不认识的不要；没写的按一件商品算
  const values = [{ id: '0', name: '粉色', image: 'a' }, { id: '1', name: '白色', image: 'b' }, { id: '2', name: '悬浮礼盒' }]
  const read = parseBrandLineup(JSON.stringify({ parts: [{ category: 'bracelet', subject: 's', sizeMm: { value: 12, stated: true } }], options: [{ valueIds: ['0'], name: '粉色', kind: 'color', photos: [9] }, { valueIds: ['1', '0', '7'], name: '白色', kind: 'color', photos: [1] }, { valueIds: ['2'], name: '礼盒', kind: 'pack', photos: [] }] }), ['b', 'a'], values)!
  assert.deepEqual(read.options.map((entry) => [entry.photos, entry.valueIds]), [[['a'], ['0']], [['b'], ['1']], [[], ['2']]])
  const missed = parseBrandLineup(JSON.stringify({ parts: [{ category: 'bracelet', subject: 's' }], options: [{ valueIds: ['0'], name: '粉色', kind: 'color', photos: [1] }] }), ['b', 'a'], values)!
  assert.deepEqual(missed.options.map((entry) => [entry.id, entry.name, entry.kind]), [['o1', '粉色', 'color'], ['o2', '白色', 'pack'], ['o3', '悬浮礼盒', 'pack']], 'seller options the AI skipped are listed, not lost')
  assert.equal(parseBrandLineup('{"category":"ring"}', ['a']), undefined)
  assert.ok(/id 0: 粉色 \(photo 2\)/.test(buildBrandAnalyzePrompt({ name: '', facts: '', imageCount: 2, brandName: '', values: [{ id: '0', name: '粉色', photo: 2 }] })))
  assert.ok(!/options/.test(buildBrandAnalyzePrompt({ name: '', facts: '', imageCount: 2, brandName: '' })), 'other callers keep the old prompt')

  // 用户改的结果
  assert.throws(() => cleanBrandLineup({ ...colors, options: [option('o1', '粉', { photos: ['别人的.jpg'] })] }, ['o1.jpg']), /还没选照片/)
  assert.throws(() => cleanBrandLineup({ ...colors, options: [option('o1', '粉', { kind: 'pack' })] }, []), /至少留一种/)
  assert.ok(cleanBrandLineup({ set: false, parts: [bracelet, { ...necklace, subject: '' }], options: [option('o1', '粉')] }, ['o1.jpg']).set, 'two pieces make a set')

  // 核对：有一件不对就不算过；小的才放大
  const verdict = parseLineupCheck('{"same":true,"note":"","pieces":[{"piece":"bracelet","same":false,"box":[600,500,700,700]},{"piece":"necklace","same":true,"box":[300,400,400,500]}],"box":[300,400,700,700]}')!
  assert.equal(verdict.check, 'warn')
  // 尺寸是 AI 估的放宽一点，资料写明的照 1.6 倍查
  const sized = (sizeSure?: boolean) => { const one = { ...colors, parts: [{ ...colors.parts[0], sizeMm: 12, sizeSure }] }; return buildLineupCheckPrompt({ lineup: one, state: { shot: 'wear' }, refs: brandShotRefs({ lineup: one, state: { shot: 'wear' } }), gift: false, person: true }) }
  assert.ok(/more than 1\.6 times/.test(sized(true)) && /more than 2\.3 times/.test(sized()))
  const area = zoomArea(verdict.wrong)!
  assert.ok(area.piece === 'bracelet' && area.x <= 0.5 && area.x + area.size >= 0.7 && area.y + area.size <= 1)
  assert.equal(zoomArea([{ piece: 'bracelet', box: { x: 0.1, y: 0.1, w: 0.7, h: 0.3 } }]), null)
  assert.equal(parseLineupCheck('看不清'), null)

  // 规格图：只是包装不同的用「商品和礼盒」那张
  assert.deepEqual(brandSpecImages(colors, [{ key: 'option:o1', path: 'p1' }, { key: 'option:o2', path: 'p2' }, { key: 'gift', path: 'pg' }]), { vo1: 'p1', vo2: 'p2', vo3: 'pg' })

  // 模型跟后台「图片生成」走，不是「商品替换」
  assert.deepEqual(brandImageRoute({ imageProviderPrimary: 'grsai', grsaiImageModel: 'gpt-image-2.6', livePhotoReplaceImageModel: 'nano-banana-2.1' } as any), { platform: 'grsai', model: 'gpt-image-2.6' })
  assert.deepEqual(brandImageRoute({ imageProviderPrimary: 'apifox_hub', imageApifoxHubProfile: 'xibapi', xibapiHub: { imageModel: 'gemini-nano-banana-3' } } as any), { platform: 'xibapi', model: 'gemini-nano-banana-3' })

  const live = parseLiveProduct({ sale_properties: [{ name: 'Màu', values: [{ id: '1', name: 'Hồng', image: { url_list: ['https://x/a.jpg'] } }, { id: '2', name: 'Mặc định' }] }] })
  assert.deepEqual(live.values, [{ id: '1', name: 'Hồng', url: 'https://x/a.jpg' }])

  // 上架时带规格图：每个值都是自己做的图才带
  const draft: any = { title: 't', description: 'd', category: { id: '1' }, attributes: [], logistics: { weightKg: 0.1, lengthCm: 1, widthCm: 1, heightCm: 1 }, brandImages: ['x.jpg', 'y.jpg'], skuProps: [{ id: 'p', name: '颜色', nameVi: 'Màu', values: [{ id: '0', name: '粉', nameVi: 'Hồng', image: 'x.jpg' }, { id: '1', name: '白', nameVi: 'Trắng', image: 'y.jpg' }] }], skus: ['0', '1'].map((id) => ({ id, valueIds: [id], price: 1000, stock: 1, sellerSku: id, enabled: true })) }
  let n = 0
  const pic = { uri: 'u', width: 1, height: 1 }
  const body = (input: any, skuImages?: Map<string, any>): any => buildSellerDraftBody({ draft: input, images: [pic], skuImages, warehouseId: 'W', productId: '1', newId: () => String((n += 1)) })
  const sent = body(draft, new Map([['x.jpg', { ...pic, uri: 'ux' }], ['y.jpg', { ...pic, uri: 'uy' }]])).sale_properties[0]
  assert.deepEqual([sent.has_image, sent.values.map((value: any) => value.image.uri)], [true, ['ux', 'uy']])
  const plainDraft = { ...draft, brandImages: ['x.jpg'] }
  assert.deepEqual(draftSkuImagePaths(plainDraft), [], 'supplier photos are never sent as option images')
  const bare = body(plainDraft, new Map()).sale_properties[0]
  assert.ok(!bare.has_image && !('image' in bare.values[0]))
}

async function flow() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogenerate-brand-lineup-'))
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  const { brandTemplatesService: service, setBrandTemplatesTestDependencies } = await import('../src/main/modules/brand-templates/service')
  try {
    const flat = async (name: string, background: string, size = 600) => {
      const file = path.join(root, `${name}.png`)
      await sharp({ create: { width: size, height: size, channels: 3, background } }).png().toFile(file)
      return file
    }
    const [pink, white, box] = [await flat('pink', '#f3b6c4'), await flat('white', '#fafafa'), await flat('box', '#aa3344')]

    // 贴回：中间换成新的，四周还是原图
    const area = { x: 0.3, y: 0.6, size: 0.4 }
    const crop = path.join(root, 'crop.png')
    await cropSquare(pink, area, crop)
    assert.equal((await sharp(crop).metadata()).width, 1400)
    const merged = await pasteSquareBack({ basePath: pink, patchPath: box, area, outputPath: path.join(root, 'merged.png') })
    const at = async (x: number, y: number) => (await sharp(merged).extract({ left: x, top: y, width: 1, height: 1 }).raw().toBuffer())[1]
    assert.ok(Math.abs((await at(300, 480)) - 0x33) < 6 && Math.abs((await at(20, 20)) - 0xb6) < 3)

    // 过渡的一圈只能在新旧两种颜色之间，不能发黑（原来贴完有一圈黑框）
    const row = await sharp(merged).extract({ left: 150, top: 480, width: 300, height: 1 }).removeAlpha().raw().toBuffer()
    for (let x = 0; x < 300; x += 1) assert.ok(row[x * 3] >= 0xaa - 4 && row[x * 3 + 1] >= 0x33 - 4, `no dark ring at ${x}`)

    const analysis = {
      refs: [1], category: 'bracelet', subject: 'clover bracelet', name: 'Lắc tay cỏ bốn lá', moodTitle: 'Dịu dàng', moodText: 'Hợp với áo lụa.', craftTitle: 'Từng cánh hoa', craftText: 'Đá nhỏ bắt sáng.', specs: [],
      parts: [{ category: 'bracelet', subject: 'clover bracelet', sizeMm: { value: 12, stated: true }, photos: [1, 2] }],
      options: [{ valueIds: ['0'], name: '粉色', nameVi: 'Hồng', kind: 'color', look: 'pink petals', photos: [1] }, { valueIds: ['1'], name: '白色', nameVi: 'Trắng', kind: 'color', look: 'white petals', photos: [2] }, { valueIds: ['2'], name: '礼盒', nameVi: 'Hộp quà', kind: 'pack', look: '', photos: [] }],
    }
    const drawn: Array<{ prompt: string; images: string[]; redraw?: boolean }> = []
    let zoomed = 0
    let coverChecks = 0
    let groupBad = true
    let checkDown = false
    const applied: any[] = []
    setBrandTemplatesTestDependencies({
      credentials: async () => ({}),
      sleep: async () => undefined,
      canPaste: async () => false,
      brandName: async () => 'LUMÉE',
      chat: async ({ prompt }) => {
        if (!/is a NEW photo to inspect/.test(prompt)) return { content: JSON.stringify(analysis) }
        if (checkDown) throw new Error('timed out')
        // 礼盒图里手链太小画错：放大重画后就对了；合照第一次少一条：整张重画
        if (/one bracelet, in the version pink/.test(prompt) && /gift bag/.test(prompt) && (coverChecks += 1) === 1) return { content: '{"same":false,"note":"少一颗钻","pieces":[{"piece":"bracelet","same":false,"box":[500,400,600,600]}],"box":[500,400,600,600]}' }
        if (/exactly two bracelets/.test(prompt) && groupBad) { groupBad = false; return { content: '{"same":false,"note":"只有一条","pieces":[],"box":[200,200,800,800]}' } }
        return { content: '{"same":true,"note":"","pieces":[],"box":[300,300,700,700]}' }
      },
      image: async ({ prompt, imagePaths, outputPath, redraw }) => {
        if (/^Image 1 is a close crop/.test(prompt)) zoomed += 1
        drawn.push({ prompt, images: imagePaths, redraw })
        await mkdir(path.dirname(outputPath), { recursive: true })
        await sharp({ create: { width: 1024, height: 1024, channels: 3, background: '#e9e0d4' } }).png().toFile(outputPath)
      },
      draft: async () => ({ id: 'd1', source: { title: '四叶草手链', props: [] }, images: [], sourceImages: [pink], skuProps: [{ name: '颜色', values: [{ id: '0', name: '粉色', image: pink }, { id: '1', name: '白色', image: white }, { id: '2', name: '礼盒' }] }] }),
      applyToDraft: async (input) => { applied.push(input) },
    })
    await service.saveKit({ brandName: 'LUMÉE', giftBoxPath: box })
    const [made] = await service.create({ items: [{ draftId: 'd1' }], templateIds: ['luxe'], shots: [...ALL], giftBox: true })
    await service.idle()
    const read = async () => (await service.state()).items.find((item) => item.id === made.id)!
    const waiting = await read()
    assert.equal(waiting.status, 'confirm')
    assert.equal(drawn.length, 0, 'nothing is drawn before the user confirms')
    assert.equal(waiting.sourceImages.length, 2, 'option photo that equals a main photo is not copied twice')
    assert.equal(Object.keys(waiting.shots).length, 8)
    await service.resume()
    await service.idle()
    assert.equal(drawn.length, 0, 'restart does not start it either')

    await service.confirmLineup({ ids: [made.id] })
    await service.idle()
    const done = await read()
    assert.equal(done.status, 'done')
    assert.equal(drawn.length, 8 + 1 + 1, 'one zoom fix and one redraw')
    // 链节数不进提示词；有手的重画不换模型
    assert.equal(noLinkCount('a strawberry, 17 links, a stone, then 16 plain chain links and a daisy with 5 petals, a curved link with two leaves'), 'a strawberry, plain chain, a stone, then plain chain and a daisy with 5 petals, a curved link with two leaves')
    const redone = drawn.filter((entry) => /previous attempt was rejected/.test(entry.prompt))
    assert.deepEqual(redone.map((entry) => entry.redraw), [true], 'a still life may switch to the stronger model')
    assert.equal(zoomed, 1)
    assert.deepEqual([done.shots.gift.check, done.shots.gift.zoomed, done.shots.group.tries], ['ok', true, 1])
    assert.ok(drawn.find((entry) => /exactly two bracelets/.test(entry.prompt))!.images.length === 2, 'group photo sees every color')
    assert.ok(Object.values(done.shots).every((state) => existsSync(state.path!)))
    assert.deepEqual(done.outputs.filter((output) => output.kind === 'main').map((output) => output.key), ['cover:luxe', 'group', 'option:o1', 'option:o2', 'gift', 'wear', 'hold', 'macro'])

    await service.applyToDraft([made.id])
    assert.deepEqual(Object.keys(applied[0].skuImages), ['0', '1', '2'])
    assert.ok(applied[0].skuImages['1'].includes('option-o2') && applied[0].skuImages['2'].includes('gift'))

    // 改名字、关礼盒：没变的图留着，不重新花钱
    const before = drawn.length
    const lineup = structuredClone(done.lineup!)
    lineup.options[1].nameVi = 'Trắng ngọc'
    await service.confirmLineup({ id: made.id, lineup, giftBox: false })
    await service.idle()
    const renamed = await read()
    assert.equal(drawn.length, before)
    assert.ok(!renamed.shots.gift && !renamed.outputs.some((output) => output.key === 'gift') && renamed.lineup!.options[1].nameVi === 'Trắng ngọc')
    // 去掉白色：只剩一种，合照和单独图不要了
    lineup.options = lineup.options.filter((entry) => entry.id !== 'o2')
    await service.confirmLineup({ id: made.id, lineup })
    await service.idle()
    assert.deepEqual(Object.keys((await read()).shots), ['cover:luxe', 'wear', 'hold', 'macro'])

    // 核对接口一直超时：图留着，但要说没核对上
    checkDown = true
    await service.retry({ id: made.id, key: 'macro' })
    await service.idle()
    const unchecked = (await read()).shots.macro
    assert.deepEqual([unchecked.status, unchecked.check, unchecked.note], ['done', undefined, '没核对上，请自己看一眼'])
    checkDown = false

    // 店里的图是 AI 画的：找到实拍图就裁出整件和装饰段，出图、核对都照它，不再给 AI 看店里的图
    const whole = structuredClone(analysis)
    Object.assign(analysis, { options: analysis.options.slice(0, 1) })
    const phone = path.join(root, 'phone.jpg')
    await sharp({ create: { width: 1200, height: 1600, channels: 3, background: '#443c33' } }).jpeg().toFile(phone)
    const asked: string[] = []
    const withReal = (locate: string) => ({
      realPhotos: async () => [phone],
      chat: async ({ prompt }: { prompt: string }) => {
        asked.push(prompt)
        if (/tight bounding boxes/.test(prompt)) { if (locate === 'down') throw new Error('timed out'); return { content: locate } }
        if (/casual phone photo with a warm/.test(prompt)) return { content: '{"count":"4 1","subject":"four stones, a cat, one stone"}' }
        return { content: /is a NEW photo to inspect/.test(prompt) ? '{"same":true,"note":"","pieces":[],"box":[300,300,700,700]}' : JSON.stringify(analysis) }
      },
    })
    const base = { credentials: async () => ({}), sleep: async () => undefined, canPaste: async () => true, brandName: async () => 'LUMÉE', image: async ({ prompt, imagePaths, outputPath }: any) => { drawn.push({ prompt, images: imagePaths }); await mkdir(path.dirname(outputPath), { recursive: true }); await sharp({ create: { width: 1024, height: 1024, channels: 3, background: '#e9e0d4' } }).png().toFile(outputPath) } }
    for (const [locate, real] of [['{"best":1,"whole":[100,100,700,900],"decor":[500,150,700,850]}', true], ['{"best":0}', false], ['down', true]] as const) {
      setBrandTemplatesTestDependencies({ ...base, ...withReal(locate) })
      drawn.length = 0
      asked.length = 0
      const [shop] = await service.create({ items: [{ imagePaths: [pink], name: '手链' }], templateIds: ['luxe'], shots: [...ALL], giftBox: true })
      await service.idle()
      const item = (await service.state()).items.find((entry) => entry.id === shop.id)!
      assert.equal(item.status, 'done')
      assert.equal(drawn.length, 5)
      assert.ok(!item.shots.macro.real, 'the detail shot is drawn, not pasted')
      assert.equal(drawn.every((entry) => entry.images.some((file) => (locate === 'down' ? /real-/ : /real-.*close/).test(file)) && !entry.images.some((file) => file === item.sourceImages[0])), real)
      assert.equal(drawn.every((entry) => entry.prompt.includes('four stones, a cat, one stone')), real)
      if (real) assert.ok((await sharp(item.refs[0]).metadata()).width! > 900 && item.sourceImages.includes(item.refs[0]))
      const looked = asked.filter((prompt) => /tight bounding boxes/.test(prompt)).length
      await service.retry({ id: item.id, key: 'hold' })
      await service.idle()
      assert.equal(asked.filter((prompt) => /tight bounding boxes/.test(prompt)).length, looked, 'looks for the real photo only once')
      await service.remove([item.id])
    }
    Object.assign(analysis, whole)

    // 生活照：两张首图、两种拍法、图上不放字；两张首图都没过就不能提交，点头后才行
    let coverOk = false
    let refuse = 0
    const shots: string[] = []
    const swaps: any[] = []
    setBrandTemplatesTestDependencies({
      ...base,
      realPhotos: async () => [],
      applyToDraft: async (input) => { swaps.push(input) },
      draft: async () => ({ id: 'd2', source: { title: '手链', props: [] }, images: [], sourceImages: [pink] }),
      chat: async ({ prompt }) => ({ content: /is a NEW photo to inspect/.test(prompt) ? (coverOk || !/one bracelet/.test(prompt) ? '{"same":true,"note":"","pieces":[],"box":[300,300,700,700]}' : '{"same":false,"note":"心形画成圆的","pieces":[],"box":[300,300,700,700]}') : JSON.stringify({ ...analysis, options: analysis.options.slice(0, 1) }) }),
      image: async (input) => {
        shots.push(input.prompt)
        if (refuse > 0) { refuse -= 1; throw new Error('平台判定违规') }
        await base.image(input)
      },
    })
    const [life] = await service.create({ items: [{ draftId: 'd2' }], templateIds: ['life'], shots: ['cover'], giftBox: true, looks: ['grey', 'cafe'], launchItemId: 'L1' })
    await service.idle()
    const blocked = (await service.get(life.id))!
    assert.deepEqual([Object.keys(blocked.shots), blocked.held, blocked.ready, blocked.outputs.length, blocked.status, blocked.launchItemId], [['cover:life', 'cover:life-2', 'gift'], ['cover:life', 'cover:life-2', 'gift'], false, 0, 'partial', 'L1'])
    assert.deepEqual([blocked.shots['cover:life'].look, blocked.shots['cover:life-2'].look].sort(), ['cafe', 'grey'])
    assert.equal(blocked.shots['cover:life'].tries, 2)
    assert.ok(shots.some((prompt) => /REAL casual photo/.test(prompt) && /cafe table/.test(prompt) && !/gift packaging/.test(prompt)))
    await assert.rejects(service.applyToDraft([life.id]), /核对/)
    // 重启不重画、不死循环
    const spent = shots.length
    await service.resume()
    await service.idle()
    assert.equal(shots.length, spent)
    const passed = await service.acceptShot({ id: life.id, key: 'cover:life-2' })
    assert.deepEqual([passed.ready, passed.outputs[0].key], [true, 'cover:life-2'], 'the usable cover goes first')
    await service.applyToDraft([life.id])
    assert.deepEqual([swaps[0].main.length, swaps[0].spare.length], [1, 0])
    // 图上没有任何字：和底图一样是纯色
    const clean = await sharp(passed.outputs[0].path).stats()
    assert.ok(clean.channels.every((channel) => channel.stdev < 1), 'no text on a life cover')
    assert.equal((await service.acceptShot({ id: life.id, key: 'cover:life-2', accepted: false })).ready, false)
    await service.skipShot({ id: life.id, key: 'cover:life' })
    await assert.rejects(service.skipShot({ id: life.id, key: 'cover:life-2' }), /至少留一张/)
    // 平台两次不让画：换一种拍法
    coverOk = true
    const was = (await service.get(life.id))!.shots['cover:life-2'].look
    refuse = 2
    await service.retry({ id: life.id, key: 'cover:life-2' })
    await service.idle()
    const other = (await service.get(life.id))!
    assert.ok(other.ready && other.shots['cover:life-2'].look !== was)
    // auto：认出两种颜色也直接画
    setBrandTemplatesTestDependencies({ ...base, chat: async ({ prompt }: any) => ({ content: /is a NEW photo/.test(prompt) ? '{"same":true,"note":"","pieces":[],"box":[300,300,700,700]}' : JSON.stringify(analysis) }) } as any)
    const [auto] = await service.create({ items: [{ imagePaths: [pink, white], name: '自动' }], templateIds: ['life'], shots: ['cover'], auto: true })
    await service.idle()
    assert.equal((await service.get(auto.id))!.status, 'done')

    // 项链：礼盒是角落里的小圆图，真的画上去了
    Object.assign(analysis, { category: 'necklace', parts: [{ ...analysis.parts[0], category: 'necklace' }], options: analysis.options.slice(0, 1) })
    const [solo] = await service.create({ items: [{ imagePaths: [pink], name: '项链' }], templateIds: ['luxe'], shots: ['cover'], giftBox: true })
    await service.idle()
    const single = (await service.state()).items.find((item) => item.id === solo.id)!
    assert.equal(single.status, 'done', 'a single product starts by itself')
    assert.deepEqual(Object.keys(single.shots), ['cover:luxe', 'gift'])
    const corner = await sharp(single.outputs[0].path).extract({ left: 1200 - 52 - 109, top: 1200 - 52 - 109, width: 4, height: 4 }).raw().toBuffer()
    assert.ok(corner[0] > 140 && corner[1] < 90, 'gift photo sits in the corner')
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}

pure()
flow().then(() => console.log('brand-lineup smoke passed'), (error) => { console.error(error); process.exit(1) })
