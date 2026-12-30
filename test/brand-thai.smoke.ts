import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { brandShotCaption } from '../src/shared/brandLineup'

/** 泰国店铺的整套图：提示词要泰语和泰国人，保修规则翻成泰语只翻一次，图能排出来 */
const ANALYSIS = {
  category: 'necklace', subject: 'a gold-tone necklace with a flower pendant', refs: [1],
  name: 'สร้อยคอดอกไม้', moodTitle: 'อ่อนหวานทุกวัน', moodText: 'จี้ดอกไม้เล็กเปล่งประกายเบา ๆ เหมาะกับทุกชุดในวันสบาย ๆ ของคุณ', craftTitle: 'รายละเอียดประณีต', craftText: 'กลีบดอกไม้ห้ากลีบล้อมคริสตัลเม็ดเล็กตรงกลาง', specs: [{ label: 'สี', value: 'โทนทอง' }, { label: 'ความยาว', value: '45 ซม.' }],
}

async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogenerate-thai-'))
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  try {
    const { brandTemplatesService: service, setBrandTemplatesTestDependencies } = await import('../src/main/modules/brand-templates/service')
    const photo = path.join(root, 'photo.png')
    await sharp({ create: { width: 600, height: 600, channels: 3, background: '#eee' } }).png().toFile(photo)
    const asked: string[] = []
    const drawn: string[] = []
    setBrandTemplatesTestDependencies({
      credentials: async () => ({}),
      sleep: async () => undefined,
      brandName: async () => 'LUMÉE',
      chat: async ({ prompt }) => {
        asked.push(prompt)
        if (/warranty \/ exchange policy/.test(prompt)) return { content: /Thai/.test(prompt) ? 'เปลี่ยนสินค้าใหม่ภายใน 7 วันหลังได้รับสินค้า' : 'Đổi mới trong 7 ngày' }
        if (/Image 1 is the real product/.test(prompt)) return { content: JSON.stringify({ 'cover:stone': { same: true, box: [350, 300, 700, 650] }, wear: { same: true }, macro: { same: true } }) }
        return { content: JSON.stringify(ANALYSIS) }
      },
      image: async ({ prompt, outputPath }) => {
        drawn.push(prompt)
        await mkdir(path.dirname(outputPath), { recursive: true })
        await sharp({ create: { width: 1024, height: 1024, channels: 3, background: '#f2ede6' } }).png().toFile(outputPath)
      },
    })
    await service.saveKit({ brandName: 'LUMÉE', policy: '7 天内换新' })
    const make = async () => {
      const [made] = await service.create({ items: [{ imagePaths: [photo], name: '花朵项链' }], templateIds: ['stone'], shots: ['cover', 'wear', 'macro'], market: 'TH' })
      await service.idle()
      return (await service.state()).items.find((item) => item.id === made.id)!
    }
    const item = await make()
    assert.equal(item.market, 'TH')
    const analyze = asked.find((prompt) => /TikTok Shop Thailand/.test(prompt))!
    assert.ok(/Thai/.test(analyze) && !/Vietnam|Vàng|Hồng/.test(analyze), 'nothing Vietnamese in the Thai prompt')
    assert.equal(drawn.length, 3)
    assert.ok(drawn.some((prompt) => /young Thai adult woman/.test(prompt)) && drawn.every((prompt) => !/Vietnam/.test(prompt)), 'the model wearing it is Thai')
    assert.equal(item.composeError, undefined)
    assert.ok(item.outputs.some((output) => output.key === 'd-care') && item.outputs.some((output) => output.key === 'd-spec'))
    const policies = () => asked.filter((prompt) => /warranty \/ exchange policy/.test(prompt)).length
    assert.equal(policies(), 2, 'once for Vietnam when saved, once for Thailand')
    await make()
    assert.equal(policies(), 2, 'the Thai policy is reused')
    assert.match((await service.state()).kit.policyVi, /Đổi mới/, 'the Vietnamese text is untouched')
    await service.saveKit({ policy: '15 天内换新' })
    assert.equal((await service.state()).kit.policyBy, undefined, 'a new policy is translated again')

    const lineup: any = { set: true, parts: [{ category: 'necklace' }, { category: 'earring' }], options: [] }
    assert.equal(brandShotCaption(lineup, { shot: 'group' }, 'TH'), 'เซ็ต 2 ชิ้น: สร้อยคอ + ต่างหู')

    if (process.env.KEEP_DIR) for (const output of item.outputs) await sharp(output.path).toFile(path.join(process.env.KEEP_DIR, `${output.key.replace(/\W+/g, '-')}.jpg`))
    console.log('brand-thai smoke ok')
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().catch((error) => { console.error(error); process.exit(1) })
