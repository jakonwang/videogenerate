/**
 * 普通分镜提交视频也按分镜时长要：向上取整，再收敛到当前模型支持的时长档位（不认识的模型沿用平台默认）。
 * 合成时再按分镜时长剪回，所以这里只保证「够长、尽量不多」。
 */
import assert from 'node:assert/strict'
import { resolveRequestedShotVideoDurationSec } from '../src/main/modules/clone/unifiedVideo'

function creds(profile: 'ai666' | 'xibapi' | 'gaorui', hub: Record<string, unknown>) {
  const key = profile === 'ai666' ? 'ai666Hub' : profile === 'xibapi' ? 'xibapiHub' : 'gaoruiHub'
  return {
    videoApifoxHubProfile: profile,
    [key]: { enabled: true, baseUrl: 'https://example.invalid', apiKey: 'test', ...hub },
  } as any
}

const i2v = 'video_image_to_video' as const
const se = 'video_start_end_to_video' as const

// 小扳手 Seedance 2.0：4~15 秒，3.2 秒的分镜要 4 秒，不是平台默认 5 秒
const xibSeedance = creds('xibapi', { videoProvider: 'xibapi', imageToVideoModel: 'seedance-2.0', startEndVideoModel: 'seedance-2.0' })
assert.equal(resolveRequestedShotVideoDurationSec({ credentials: xibSeedance, capability: i2v, targetSec: 3.2 }), 4)
assert.equal(resolveRequestedShotVideoDurationSec({ credentials: xibSeedance, capability: i2v, targetSec: 6.4 }), 7, '向上取整')
assert.equal(resolveRequestedShotVideoDurationSec({ credentials: xibSeedance, capability: i2v, targetSec: 6.0000001 }), 6, '浮点误差不进位')
assert.equal(resolveRequestedShotVideoDurationSec({ credentials: xibSeedance, capability: i2v, targetSec: 20 }), 15, '超过上限取最长档')

// 固定 8 秒的 Veo：不管分镜多长都是 8
const xibVeo = creds('xibapi', { videoProvider: 'xibapi', imageToVideoModel: 'veo_3_1-fast-fl' })
assert.equal(resolveRequestedShotVideoDurationSec({ credentials: xibVeo, capability: i2v, targetSec: 2.5 }), 8)

// 高瑞 Omni 1.2：首尾帧模式最长 10 秒
const gaoruiOmni = creds('gaorui', { videoProvider: 'gaorui', startEndVideoModel: 'omni_flash-1.2', imageToVideoModel: 'omni_flash-1.2' })
assert.equal(resolveRequestedShotVideoDurationSec({ credentials: gaoruiOmni, capability: se, targetSec: 12, hasLastFrame: true }), 10)
assert.equal(resolveRequestedShotVideoDurationSec({ credentials: gaoruiOmni, capability: i2v, targetSec: 12 }), 12)
// 高瑞 Kling 2.6：5 / 10 两档，取不短于分镜的最短一档
const gaoruiKling = creds('gaorui', { videoProvider: 'gaorui', imageToVideoModel: 'kling-v2.6' })
assert.equal(resolveRequestedShotVideoDurationSec({ credentials: gaoruiKling, capability: i2v, targetSec: 3 }), 5)
assert.equal(resolveRequestedShotVideoDurationSec({ credentials: gaoruiKling, capability: i2v, targetSec: 5.5 }), 10)

// AI666 Seedance 2：4~15 整秒（以前不传时长，平台默认 5 秒）
const ai666Seedance = creds('ai666', { videoProvider: 'seedance2', imageToVideoModel: 'doubao-seedance-2-0' })
assert.equal(resolveRequestedShotVideoDurationSec({ credentials: ai666Seedance, capability: i2v, targetSec: 2.1 }), 4)
assert.equal(resolveRequestedShotVideoDurationSec({ credentials: ai666Seedance, capability: i2v, targetSec: 7.3 }), 8)

// AI666 可灵：5 / 10
const ai666Kling = creds('ai666', { videoProvider: 'kling', imageToVideoModel: 'kling-v2-6' })
assert.equal(resolveRequestedShotVideoDurationSec({ credentials: ai666Kling, capability: i2v, targetSec: 4 }), 5)

// 不认识的平台 / 不在清单里的模型：不传，沿用平台默认，免得发平台不收的值
const ai666Veo = creds('ai666', { videoProvider: 'veo', imageToVideoModel: 'veo3.1-fast' })
assert.equal(resolveRequestedShotVideoDurationSec({ credentials: ai666Veo, capability: i2v, targetSec: 3 }), undefined)
const xibUnknown = creds('xibapi', { videoProvider: 'xibapi', imageToVideoModel: 'not-in-catalog' })
assert.equal(resolveRequestedShotVideoDurationSec({ credentials: xibUnknown, capability: i2v, targetSec: 3 }), undefined)
assert.equal(resolveRequestedShotVideoDurationSec({ credentials: xibSeedance, capability: i2v, targetSec: 0 }), undefined, '没有分镜时长就不传')

console.log('clone-shot-video-requested-duration.smoke ok')
