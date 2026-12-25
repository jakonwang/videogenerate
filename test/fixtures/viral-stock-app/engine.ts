/**
 * 「爆款拍法」里要花钱的几步的替身：看原片、认款式、出图、第一关、拍视频、验片，都去问本机假服务，假服务记下每一次。
 * 不花钱的（选商品图、换衣服换场景的写法、下载成片、配字幕剪片、量时长）照旧用真的。
 */
import { writeFile } from 'node:fs/promises'
import { viralEngine as real, type ViralEngine } from '../../../src/main/modules/viral-shoot/engine'
export * from '../../../src/main/modules/viral-shoot/engine'

const host = process.env.VG_E2E_HOST!
async function paid(step: string, body: object = {}) {
  const res = await fetch(`${host}/paid/${step}`, { method: 'POST', body: JSON.stringify(body) })
  if (!res.ok) throw new Error(`假服务 ${step} HTTP ${res.status}`)
  return res
}
const json = async (step: string, body?: object) => (await paid(step, body)).json()

export const viralEngine = {
  ...real,
  readCard: async () => json('card'),
  productKit: async (product) => ({ images: (await real.productFiles(product)).slice(0, 1), design: 'gold hoop with one pearl drop', mm: 18, mmSure: true }),
  strapDetails: async () => undefined,
  checkCaptions: async ({ captions }) => ({ ok: true, captions, reason: '' }),
  makeImage: async ({ outPath, shot }) => {
    await writeFile(outPath, Buffer.from(await (await paid('draw', { action: shot.action })).arrayBuffer()))
    return { tooBig: false, images: 1 }
  },
  checkImage: async () => ({ ok: true, reason: '', bottom: 0.6, box: [350, 380, 650, 620] }),
  videoModels: async () => ['e2e-model'],
  submitVideo: async ({ imagePath }) => (await json('video', { imagePath })).taskId,
  queryVideo: async ({ taskId }) => ({ status: 'succeeded', url: `${host}/files/${taskId}.mp4` }),
  checkVideo: async () => ({ same: true, confidence: 0.95, reason: '' }),
  checkFinal: async () => [],
} as unknown as ViralEngine
