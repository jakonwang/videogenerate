import assert from 'node:assert/strict'
import { creativeShotNeedsYou, livePhotoNeedsYou, publishMissingMusic, publishTaskNeedsYou } from '../src/shared/needsYou'

// 图生视频
assert.equal(livePhotoNeedsYou({ packagingStatus: 'processing', awaitingStillPick: true }), true)
assert.equal(livePhotoNeedsYou({ packagingStatus: 'draft', awaitingPlacement: true, autoFlowStatus: { paused: true } }), true)
assert.equal(livePhotoNeedsYou({ packagingStatus: 'failed', autoFlowStatus: { status: 'failed_terminal' } }), true)
assert.equal(livePhotoNeedsYou({ packagingStatus: 'failed', autoFlowStatus: { status: 'failed_retryable' } }), false, '会自动重试')
assert.equal(livePhotoNeedsYou({ packagingStatus: 'draft', autoFlowStatus: { paused: true } }), false, '自己点的暂停')
assert.equal(livePhotoNeedsYou({ packagingStatus: 'draft', error: '没过检查', autoFlowStatus: { paused: true } }), true)
assert.equal(livePhotoNeedsYou({ packagingStatus: 'draft', heldForNextBatch: true, autoFlowStatus: { paused: true } }), false)
assert.equal(livePhotoNeedsYou({ packagingStatus: 'completed', awaitingStillPick: true }), false)

// tk创意室
assert.equal(creativeShotNeedsYou({ status: 'failed' }), true)
assert.equal(creativeShotNeedsYou({ status: 'pending', remoteStatus: 'paused_auth' }), true)
assert.equal(creativeShotNeedsYou({ status: 'running', remoteStatus: 'processing' }), false)
assert.equal(creativeShotNeedsYou({ status: 'completed', remoteStatus: 'paused_error' }), false)

// 视频发布
const full = { state: 'draft', sourceVideoPath: 'a.mp4', connectionUid: 'u1', productId: '9', videoTitle: 'x', music: { id: '1' } }
assert.equal(publishTaskNeedsYou(full), false)
for (const key of ['sourceVideoPath', 'connectionUid', 'productId', 'videoTitle', 'music'] as const) assert.equal(publishTaskNeedsYou({ ...full, [key]: undefined }), true, key)
assert.equal(publishTaskNeedsYou({ ...full, state: 'failed' }), true)
assert.equal(publishTaskNeedsYou({ ...full, state: 'published', music: undefined }), false)
assert.equal(publishTaskNeedsYou({ ...full, state: 'scheduled', music: undefined }), false)
assert.equal(publishTaskNeedsYou({ ...full, variant: { status: 'failed' } }), true)
assert.equal(publishTaskNeedsYou({ ...full, music: undefined, localize: { status: 'rendering' } }), false, '软件还在做')
assert.equal(publishMissingMusic({ kind: 'photo' }), false)
console.log('needs-you smoke ok')
