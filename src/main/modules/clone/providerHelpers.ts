import type { ModelCredentials, AiProviderName, ImageProviderName } from './types'
import { resolveApifoxHubCredentials, resolveApifoxHubProfile } from './apifoxProfile'
import { getCapabilityPlatformLabel } from '../../../shared/platformSettings'
import { canUseMockGeneration } from './mockPolicy'

export function videoProviderChain(credentials?: ModelCredentials) {
  const p = credentials?.videoProviderPrimary
  return [p === 'kling' || p === 'grsai' || p === 'apifox_hub' ? p : 'seedance'] as AiProviderName[]
}

export function hasCloudVideoKey(credentials: ModelCredentials) {
  const p = videoProviderChain(credentials)[0]
  if (p === 'kling') return Boolean(String(credentials.klingApiKey ?? '').trim())
  if (p === 'grsai') return Boolean(String(credentials.grsaiApiKey ?? '').trim())
  if (p === 'apifox_hub') return Boolean(String(resolveApifoxHubCredentials(credentials, 'video')?.apiKey ?? '').trim())
  return Boolean(String(credentials.seedanceApiKey ?? '').trim())
}

export function videoProviderLabel(credentials: ModelCredentials) {
  const p = videoProviderChain(credentials)[0]
  if (p === 'kling') return 'AtlasCloud'
  if (p === 'grsai') return 'GRS.AI'
  if (p === 'apifox_hub') {
    const profile = resolveApifoxHubProfile(credentials, 'video')
    if (profile === 'ai666') return 'AI666'
    if (profile === 'xibapi') return '小扳手'
    if (profile === 'gaorui') return '高瑞'
    return 'AI666'
  }
  return 'Seedance'
}

export function videoProviderModel(credentials: ModelCredentials) {
  const p = videoProviderChain(credentials)[0]
  if (p === 'kling') return String(credentials.videoModelPrimary ?? '').trim() || 'google/veo3.1-lite/start-end-frame-to-video'
  if (p === 'grsai') return String(credentials.grsaiVideoModel ?? '').trim() || 'grsai-video'
  if (p === 'apifox_hub') {
    const hub = resolveApifoxHubCredentials(credentials, 'video')
    return (
      String(
        hub?.referenceVideoModel ||
          hub?.startEndVideoModel ||
          hub?.imageToVideoModel ||
          hub?.textToVideoModel ||
          '',
      ).trim() || 'apifox-video'
    )
  }
  return String(credentials.videoModelPrimary ?? '').trim() || 'bytedance/seedance-2.0/reference-to-video'
}

export function imageProviderName(credentials: ModelCredentials): ImageProviderName {
  if (credentials.imageProviderPrimary === 'kling' || credentials.imageProviderPrimary === 'grsai' || credentials.imageProviderPrimary === 'apifox_hub') {
    return credentials.imageProviderPrimary
  }
  return 'apifox_hub'
}

export function imageProviderLabel(credentials: ModelCredentials) {
  const p = imageProviderName(credentials)
  if (p === 'kling') return 'AtlasCloud 图片'
  if (p === 'grsai') return 'GRS.AI 图片'
  if (p === 'apifox_hub') return `${getCapabilityPlatformLabel(resolveApifoxHubProfile(credentials, 'image'))} 图片`
  return '图片平台'
}

export function imageProviderModel(credentials: ModelCredentials) {
  const p = imageProviderName(credentials)
  if (p === 'kling') return String(credentials.klingImageModel ?? '').trim() || 'openai/gpt-image-1/edit'
  if (p === 'grsai') return String(credentials.grsaiImageModel ?? '').trim() || 'gpt-image-2'
  if (p === 'apifox_hub') return String(resolveApifoxHubCredentials(credentials, 'image')?.imageModel ?? '').trim() || 'apifox-image'
  return String(resolveApifoxHubCredentials(credentials, 'image')?.imageModel ?? credentials.openaiImageModel ?? '').trim() || 'apifox-image'
}

export function generatedImageProvider(credentials: ModelCredentials) {
  const p = imageProviderName(credentials)
  if (p === 'kling') return 'kling-image'
  if (p === 'grsai') return 'grsai-image'
  if (p === 'apifox_hub') return 'apifox-image'
  return 'apifox-image'
}

export function assertImageProviderKey(credentials: ModelCredentials, action: string) {
  if (
    canUseMockGeneration(credentials) &&
    !String(credentials.klingApiKey ?? '').trim() &&
    !String(credentials.grsaiApiKey ?? '').trim() &&
    !String(resolveApifoxHubCredentials(credentials, 'image')?.apiKey ?? '').trim() &&
    !String(credentials.openaiApiKey ?? '').trim()
  ) {
    return
  }
  const p = imageProviderName(credentials)
  if (p === 'kling') {
    if (String(credentials.klingApiKey ?? '').trim()) return
    throw new Error(`未配置 AtlasCloud API Key，无法${action}`)
  }
  if (p === 'grsai') {
    if (String(credentials.grsaiApiKey ?? '').trim()) return
    throw new Error(`未配置 GRS.AI API Key，无法${action}`)
  }
  if (String(resolveApifoxHubCredentials(credentials, 'image')?.apiKey ?? '').trim()) return
  if (String(credentials.openaiApiKey ?? '').trim()) return
  throw new Error(`未配置图片平台的 API Key，无法${action}。当前图片供应商解析为 ${p}。`)
}

export function isLocalMockTestMode(credentials: ModelCredentials) {
  return (
    canUseMockGeneration(credentials) &&
    !String(credentials.klingApiKey ?? '').trim() &&
    !String(credentials.grsaiApiKey ?? '').trim() &&
    !String(credentials.seedanceApiKey ?? '').trim() &&
    !String(resolveApifoxHubCredentials(credentials, 'image')?.apiKey ?? '').trim() &&
    !String(credentials.openaiApiKey ?? '').trim()
  )
}

export function isImageTaskMapping(taskId?: string, provider?: string, model?: string) {
  const taskText = String(taskId || '').trim().toLowerCase()
  if (!taskText) return false
  return taskText.startsWith('gpt_frame_') || taskText.startsWith('mj_')
}

export function assertAnalysisBoardImageProviderReady(credentials: ModelCredentials) {
  if (
    canUseMockGeneration(credentials) &&
    !String(credentials.klingApiKey ?? '').trim() &&
    !String(credentials.grsaiApiKey ?? '').trim() &&
    !String(resolveApifoxHubCredentials(credentials, 'image')?.apiKey ?? '').trim() &&
    !String(credentials.openaiApiKey ?? '').trim()
  ) {
    throw new Error('当前处于本地 mock 图片模式，商品分析画板不会调用真实模型。请先配置可用的图片模型供应商和 API Key。')
  }
  const provider = imageProviderName(credentials)
  if (provider === 'kling' && !String(credentials.klingApiKey ?? '').trim()) {
    throw new Error('当前图片供应商为 AtlasCloud，但未配置 Kling API Key，无法生成商品分析画板。')
  }
  if (provider === 'grsai' && !String(credentials.grsaiApiKey ?? '').trim()) {
    throw new Error('当前图片供应商为 GRS.AI，但未配置 GRS.AI API Key，无法生成商品分析画板。')
  }
  if (provider === 'apifox_hub' && !String(resolveApifoxHubCredentials(credentials, 'image')?.apiKey ?? '').trim()) {
    throw new Error('当前图片供应商为中转平台，但未配置图片 API Key，无法生成商品分析画板。')
  }
  if (provider === 'openai' && !String(credentials.openaiApiKey ?? '').trim()) {
    throw new Error('当前图片供应商为 OpenAI，但未配置 OpenAI API Key，无法生成商品分析画板。')
  }
}

export function mergeImageProviderOverrides(credentials: ModelCredentials, input: Partial<ModelCredentials>): ModelCredentials {
  return {
    ...credentials,
    imageProviderPrimary:
      input.imageProviderPrimary === 'kling' || input.imageProviderPrimary === 'grsai' || input.imageProviderPrimary === 'apifox_hub' || input.imageProviderPrimary === 'openai'
        ? input.imageProviderPrimary
        : credentials.imageProviderPrimary,
    openaiApiKey: input.openaiApiKey ?? credentials.openaiApiKey,
    openaiImageModel: input.openaiImageModel ?? credentials.openaiImageModel,
    openaiImageQuality: input.openaiImageQuality ?? credentials.openaiImageQuality,
    klingApiKey: input.klingApiKey ?? credentials.klingApiKey,
    klingHost: input.klingHost ?? credentials.klingHost,
    klingImageModel: input.klingImageModel ?? credentials.klingImageModel,
    grsaiApiKey: input.grsaiApiKey ?? credentials.grsaiApiKey,
    grsaiHost: input.grsaiHost ?? credentials.grsaiHost,
    grsaiImageModel: input.grsaiImageModel ?? credentials.grsaiImageModel,
    apifoxHub: input.apifoxHub
      ? {
          ...(resolveApifoxHubCredentials(credentials, 'image') ?? {}),
          ...input.apifoxHub,
        }
      : resolveApifoxHubCredentials(credentials, 'image'),
    qiniuAccessKey: input.qiniuAccessKey ?? credentials.qiniuAccessKey,
    qiniuSecretKey: input.qiniuSecretKey ?? credentials.qiniuSecretKey,
    qiniuBucket: input.qiniuBucket ?? credentials.qiniuBucket,
    qiniuDomain: input.qiniuDomain ?? credentials.qiniuDomain,
    qiniuUploadHost: input.qiniuUploadHost ?? credentials.qiniuUploadHost,
    qiniuPrefix: input.qiniuPrefix ?? credentials.qiniuPrefix,
  }
}
