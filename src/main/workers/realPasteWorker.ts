import { writeFile } from 'node:fs/promises'
import { parentPort, workerData } from 'node:worker_threads'
import sharp from 'sharp'
import { realPaste } from '../modules/viral-shoot/realPaste'
import type { RealPasteJob } from '../modules/viral-shoot/realPasteRun'

/** 对准、贴图要算好几秒，放主线程会卡住整个软件。只读传来的图，合格才写 out */
const { image, boxes, photos, before, out } = workerData as RealPasteJob
sharp.concurrency(2)
realPaste(sharp, image, boxes, photos, { before })
  .then(async ({ ok, score, reason, png }) => {
    if (ok && png) await writeFile(out, png)
    parentPort?.postMessage({ ok: Boolean(ok && png), score, reason })
  })
  .catch((error) => parentPort?.postMessage({ ok: false, score: 0, reason: error instanceof Error ? error.message : String(error) }))
