import assert from 'node:assert/strict'
import { readModuleSourceSync } from './fixtures/moduleSource'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { resolveLivePhotoImageRetryFailure } from '../src/main/modules/live-photo/retryPolicy'
import { readViewSourceSync } from './fixtures/viewSource'
import {
  isTiktokOfficialTaskResultPendingError,
  resolveTiktokImageRetryFailure,
  resolveTiktokOfficialTaskPollDelay,
} from '../src/main/modules/tiktok-creative-studio/retryPolicy'

function verifyPolicy(resolve: (input: {
  retryCount: number
  retryLimit: number
  retryMode?: 'auto' | 'manual_once'
  qualityDecision?: string
}) => { retryCount: number; shouldRetry: boolean; nextRetryCount: number }) {
  const noRetry = resolve({ retryCount: 0, retryLimit: 0, retryMode: 'auto', qualityDecision: 'retry' })
  assert.equal(noRetry.shouldRetry, false)
  assert.equal(noRetry.nextRetryCount, 0)

  const firstRetry = resolve({ retryCount: 0, retryLimit: 2, retryMode: 'auto', qualityDecision: 'retry' })
  assert.equal(firstRetry.shouldRetry, true)
  assert.equal(firstRetry.nextRetryCount, 1)

  const secondRetry = resolve({ retryCount: 1, retryLimit: 2, retryMode: 'auto', qualityDecision: 'retry' })
  assert.equal(secondRetry.shouldRetry, true)
  assert.equal(secondRetry.nextRetryCount, 2)

  const exhausted = resolve({ retryCount: 2, retryLimit: 2, retryMode: 'auto', qualityDecision: 'retry' })
  assert.equal(exhausted.shouldRetry, false)
  assert.equal(exhausted.nextRetryCount, 2)

  const manual = resolve({ retryCount: 2, retryLimit: 2, retryMode: 'manual_once', qualityDecision: 'retry' })
  assert.equal(manual.shouldRetry, false)
  assert.equal(manual.nextRetryCount, 2)

  const legacyOverflow = resolve({ retryCount: 7, retryLimit: 2, retryMode: 'auto', qualityDecision: 'retry' })
  assert.equal(legacyOverflow.retryCount, 2)
  assert.equal(legacyOverflow.nextRetryCount, 2)
}

verifyPolicy((input) => resolveLivePhotoImageRetryFailure(input))
verifyPolicy((input) => resolveTiktokImageRetryFailure(input))
assert.equal(isTiktokOfficialTaskResultPendingError(new Error('TikTok request failed (401)')), true)
assert.equal(isTiktokOfficialTaskResultPendingError(new Error('TikTok request failed (403)')), false)
assert.equal(isTiktokOfficialTaskResultPendingError(new Error('TikTok request failed (500)')), false)
const initialPollDelay = resolveTiktokOfficialTaskPollDelay(0, 'task-a')
const backedOffPollDelay = resolveTiktokOfficialTaskPollDelay(8, 'task-a')
const maximumPollDelay = resolveTiktokOfficialTaskPollDelay(30, 'task-a')
assert.ok(initialPollDelay >= 10_000 && initialPollDelay <= 13_000)
assert.ok(backedOffPollDelay >= 20_000 && backedOffPollDelay <= 23_000)
assert.ok(maximumPollDelay >= 30_000 && maximumPollDelay <= 33_000)

const root = process.cwd()
const livePhotoService = readModuleSourceSync('live-photo')
const livePhotoView = readViewSourceSync('LivePhotoGeneratorView')
const tiktokService = readFileSync(join(root, 'src/main/modules/tiktok-creative-studio/service.ts'), 'utf8')
const tiktokView = readViewSourceSync('TiktokCreativeStudioView')
const tiktokRepo = readFileSync(join(root, 'src/main/modules/tiktok-creative-studio/repo.ts'), 'utf8')

assert.match(livePhotoService, /input\.retryMode === 'manual_once' \? 'manual_once' : 'auto'/)
assert.match(livePhotoService, /retryLimit: existingAutoFlowStatus\.retryLimit/)
assert.match(livePhotoService, /generatedStillPath: canAutoRetryImage \? undefined : latestPersisted\.generatedStillPath/)
assert.match(livePhotoService, /Boolean\(String\(item\.imageTaskId \|\| ''\)\.trim\(\) \|\| String\(item\.videoTaskId \|\| ''\)\.trim\(\)\)/)
assert.match(livePhotoView, /canContinueWithVideo\(item\)/)
assert.match(livePhotoView, /canRetryImageOnce\(item\)/)
assert.match(livePhotoView, /retryMode: 'manual_once'/)
assert.match(livePhotoView, /const settingsSnapshot: LivePhotoSettings = \{/)
assert.match(livePhotoView, /saveSettings\(settingsSnapshot\)/)
assert.doesNotMatch(livePhotoView, /saveSettings\(livePhotoSettings\.value\)/)
// c3ce8fad moved the "continue with video / retry image" decision into the plain-language task card
const livePhotoTaskCard = readFileSync(join(root, 'src/renderer/src/ui/views/live-photo/LivePhotoTaskCard.vue'), 'utf8')
assert.match(livePhotoView, /canRetryImage: canRetryImageOnce\(item\)/)
assert.match(livePhotoView, /canContinueVideo: canContinueWithVideo\(item\)/)
assert.match(livePhotoTaskCard, /if \(props\.caps\.canContinueVideo\)/)
assert.match(livePhotoTaskCard, /if \(props\.caps\.canRetryImage\)/)
assert.match(livePhotoTaskCard, /lpTask\.action\.continueVideo/)
assert.match(livePhotoView, /Number\(b\.createdAt \|\| 0\) - Number\(a\.createdAt \|\| 0\)/)

assert.match(tiktokService, /input\.retryMode === 'manual_once' \? 'manual_once' : 'auto'/)
assert.match(tiktokService, /isTiktokOfficialTaskResultPendingError\(error\)/)
assert.match(tiktokService, /pollAttempts: shot\.officialTaskId \? 0 : shot\.pollAttempts/)
assert.match(tiktokService, /existing official task queued for result sync/)
// v5.0.125 serialized the TikTok workflow (concurrent Chromium contexts are fragile on Windows)
assert.match(tiktokService, /new PQueue\(\{ concurrency: 1 \}\)/)
assert.match(tiktokService, /scheduledShots\.get\(key\)/)
assert.match(tiktokService, /resolveTiktokOfficialTaskPollDelay/)
// 77ad9ac0: submissions pick an account through the scheduler and lock that account; polling moved to a shared poller
assert.match(tiktokService, /withAccountLock\('__account_scheduler__'/)
assert.match(tiktokService, /withAccountLock\(selected\.account\.id,/)
assert.match(tiktokService, /registerOfficialPoll\(taskId, shotId, shot\.accountId, 0\)/)
assert.match(tiktokService, /function resolveGeneratedImagePath\(shot: TiktokCreativeShotTask\)/)
assert.match(tiktokService, /generationAttempts \|\| \[\]\)\]\s*\.reverse\(\)/)
assert.match(tiktokService, /const imagePath = resolveGeneratedImagePath\(target\)/)
assert.doesNotMatch(
  tiktokService.slice(tiktokService.indexOf('async continueWithVideo'), tiktokService.indexOf('async removeShot')),
  /retryCount < retryLimit/,
)
assert.doesNotMatch(
  tiktokService.slice(tiktokService.indexOf('async continueWithVideo'), tiktokService.indexOf('async removeShot')),
  /referenceImagePath|shot\.imagePath/,
)
assert.match(tiktokView, /canContinueWithVideo\(shot\)/)
assert.match(tiktokView, /function generatedImagePath\(shot\?: Shot\)/)
assert.match(tiktokView, /function shotPreviewPath\(shot\?: Shot\)/)
assert.match(tiktokView, /shot\.status === "requires_manual" && generatedPath/)
assert.match(tiktokView, /generatedImagePath\(shot\)/)
assert.match(tiktokView, /const own = shotPreviewPath\(shot\);\r?\n\s*const path = own [^\n]*\r?\n\s*return path \? previewSrc\(path(?:, \d+)?\)/) // 列表封面：先用 shotPreviewPath，读不出来才退回款式图
assert.match(tiktokView, /canRetryImageOnce\(shot\)/)
assert.match(tiktokView, /retryMode: 'manual_once'/)
assert.match(tiktokView, /class="image-retry-decision[" ]/)
assert.doesNotMatch(
  tiktokRepo.slice(tiktokRepo.indexOf('async list()'), tiktokRepo.indexOf('async get(id: string)')),
  /updatedAt/,
)

console.log('image retry policy smoke test passed')
