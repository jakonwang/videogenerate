import assert from 'node:assert/strict'
import { readCloneServiceSource } from './fixtures/cloneServiceSource'
import { readFile } from 'node:fs/promises'

async function main() {
  const source = await readCloneServiceSource()

  assert.match(
    source,
    /const primaryVideoProvider = videoProviderChain\(creds\)\[0\]/,
  )
  assert.match(
    source,
    /mode === 'high' && !last && primaryVideoProvider !== 'apifox_hub'/,
  )
  assert.match(
    source,
    /usedFirstFrameAsLastFrame: mode === 'high' && !last/,
  )
  // 没有尾帧时不再报错，交给 shotClosingFrame.ts 决定尾帧（推近 / 只传首帧 / 原帧）
  assert.match(
    source,
    /candidateLastFramePath: last,/,
  )
  assert.match(
    source,
    /lastFramePath: closing\.decision\.lastFramePath,/,
  )

  console.log('clone shot video retry limit manual regenerate apifox last frame fallback smoke test passed')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
