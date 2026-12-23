import { randomUUID } from 'node:crypto'
import { buildModelLibraryPrompt } from '../../../shared/modelLibraryPrompt'
import { productSizeRule, sizeKindOf } from '../../../shared/productSize'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { runFfmpeg } from '../ffmpeg/runner'
import { createGrsImageTask, isPublicHttpUrl, requireGrsKey, queryGrsTask, waitGrsResult } from './grsai'
import { noteImageSpend } from './spendLog'
import { closeTask, imageRequestKey, keepOpenTask, releaseTask, takeOpenTask } from './paidResume'
import { askOnce, carryPaid, isMaybePaid, markPaid, refusedByPlatform, submitFailure, submitPaid, submitWithoutId, isBadKey, isLinkGone, isLinkGoneError, linkGone } from './paidTask'
import { toPublicUrlViaQiniu } from './qiniu'
import { downloadAtlasToBuffer, getAtlasJson, pickAtlasOutputUrl, postAtlasJson, uploadAtlasMedia } from './atlasRetry'
import { resolveApifoxHubCredentials } from './apifoxProfile'
import { generateImage as generateApifoxImage } from './unifiedImage'
import { tryOwnImage } from './ownAiRoute'
import type {
  CloneProductType,
  ImageProviderName,
  ModelCredentials,
  ModelIdentityPack,
  ShotSpec,
  StoryboardImageTemplateType,
} from './types'
import type { ModelProfileOptions } from './types'
import {
  getModelProfileOptionPrompt,
  getRecommendedModelProfileOptions,
  type ModelProfileOptionValue,
} from '../../../shared/modelProfileOptions'
import {
  cloneProductDisplayName,
  buildFailInsteadRuleText,
  buildFrameContinuityLockText,
  buildHumanPriorityRuleText,
  buildNoSpeakingInstruction,
  buildNoSubstituteRuleText,
  buildReferenceImageLockText,
  buildReferenceLockText,
  buildReferenceLookText,
  buildShotScriptConstraintText,
  keepEnglishLikeText,
  prependSilentCommercialGlobalRule,
  sanitizeGeneratedVideoPrompt,
} from './prompt'
import { canUseMockGeneration } from './mockPolicy'
import { fillClonePromptTemplate, getActiveClonePromptTemplate, type ClonePromptKind } from './promptTemplateRegistry'
import { isEarringTarget, isJewelryProductType, isJewelryTarget, normalizeCloneProductType } from './productCategory'

type GenerateImageInput = {
  credentials: ModelCredentials
  prompt: string
  negativePrompt?: string
  imagePaths?: string[]
  uploadFileNames?: string[]
  uploadKeyPrefixes?: string[]
  outDir: string
  filePrefix: string
  normalizeOutput?: 'vertical_9_16' | 'preserve'
  outputSize?: string
}

type GenerateImageProviderScope = 'default' | 'live_photo_replace'

function inferAspectRatioFromOutputSize(outputSize: string | undefined): '1:1' | '9:16' | '16:9' {
  const value = String(outputSize || '').trim().toLowerCase()
  const match = value.match(/^(\d+)\s*x\s*(\d+)$/)
  if (!match) return '9:16'
  const width = Number(match[1])
  const height = Number(match[2])
  if (!width || !height) return '9:16'
  if (width === height) return '1:1'
  return width > height ? '16:9' : '9:16'
}

const OPENAI_IMAGE_URL = 'https://api.openai.com/v1/images/generations'
const OPENAI_IMAGE_EDIT_URL = 'https://api.openai.com/v1/images/edits'
const ATLASCLOUD_IMAGE_HOST = 'https://api.atlascloud.ai'

function imageModel(credentials: ModelCredentials) {
  return String(credentials.openaiImageModel || '').trim() || 'gpt-image-2'
}

function imageProvider(credentials: ModelCredentials): ImageProviderName {
  if (credentials.imageProviderPrimary === 'kling' || credentials.imageProviderPrimary === 'grsai' || credentials.imageProviderPrimary === 'apifox_hub') {
    return credentials.imageProviderPrimary
  }
  return 'openai'
}

function hasProviderCredential(credentials: ModelCredentials, provider: ImageProviderName) {
  if (provider === 'kling') return Boolean(String(credentials.klingApiKey || '').trim())
  if (provider === 'grsai') return Boolean(String(credentials.grsaiApiKey || '').trim())
  if (provider === 'apifox_hub') {
    const cfg = resolveApifoxHubCredentials(credentials, 'image')
    return Boolean(cfg?.enabled && String(cfg.apiKey || '').trim())
  }
  return Boolean(String(credentials.openaiApiKey || '').trim())
}

export function hasStrictImageEditProviderCredential(credentials: ModelCredentials, provider: ImageProviderName) {
  if (provider === 'kling') return false
  if (provider === 'grsai') return Boolean(String(credentials.grsaiApiKey || '').trim())
  if (provider === 'apifox_hub') {
    const cfg = resolveApifoxHubCredentials(credentials, 'image')
    const endpointStyle = String(cfg?.imageEndpointStyle || '').trim()
    const editModel = String(cfg?.imageEditModel || cfg?.imageModel || '').trim()
    return Boolean(
      cfg?.enabled &&
        String(cfg.apiKey || '').trim() &&
        editModel &&
        (endpointStyle === 'openai_images' || endpointStyle === 'official_rest'),
    )
  }
  return Boolean(String(credentials.openaiApiKey || '').trim())
}

function imageProviderCandidates(credentials: ModelCredentials): ImageProviderName[] {
  const preferred = imageProvider(credentials)
  const fallbackOrder: ImageProviderName[] = ['apifox_hub', 'openai', 'kling', 'grsai']
  const out: ImageProviderName[] = []
  for (const provider of [preferred, ...fallbackOrder]) {
    if (out.includes(provider)) continue
    if (!hasProviderCredential(credentials, provider)) continue
    out.push(provider)
  }
  return out
}

function imageProviderCandidatesForLivePhotoReplace(credentials: ModelCredentials): ImageProviderName[] {
  const preferred = imageProvider(credentials)
  const strictEditPriority: ImageProviderName[] = [preferred, 'apifox_hub', 'openai', 'grsai']
  const out: ImageProviderName[] = []
  for (const provider of strictEditPriority) {
    if (out.includes(provider)) continue
    if (!hasStrictImageEditProviderCredential(credentials, provider)) continue
    out.push(provider)
  }
  return out
}

function withImageProvider(credentials: ModelCredentials, provider: ImageProviderName): ModelCredentials {
  if (provider === 'openai') {
    return {
      ...credentials,
      imageProviderPrimary: 'openai',
    }
  }
  return {
    ...credentials,
    imageProviderPrimary: provider,
  }
}

function isRetryableImageProviderError(error: unknown) {
  const message = String((error as any)?.message ?? error ?? '').toLowerCase()
  return (
    message.includes('连接超时') ||
    message.includes('task timeout') ||
    message.includes('fetch failed') ||
    message.includes('无法访问') ||
    message.includes('connection') ||
    message.includes('timeout')
  )
}

function klingImageModel(credentials: ModelCredentials) {
  return String(credentials.klingImageModel || '').trim() || 'openai/gpt-image-1/edit'
}

function grsImageModel(credentials: ModelCredentials) {
  return String(credentials.grsaiImageModel || '').trim() || 'gpt-image-2'
}

function cleanHost(v: string | undefined, fallback: string) {
  return String(v || fallback).replace(/\/+$/, '')
}

function atlasImageHost(credentials: ModelCredentials) {
  const host = cleanHost(credentials.klingHost, ATLASCLOUD_IMAGE_HOST)
  if (!host || /kling3api\.com/i.test(host)) return ATLASCLOUD_IMAGE_HOST
  return host
}

function imageQuality(credentials: ModelCredentials) {
  const q = String(credentials.openaiImageQuality || 'high')
  return q === 'low' || q === 'medium' || q === 'high' ? q : 'high'
}

function mimeByPath(filePath: string) {
  const ext = extname(String(filePath || '').toLowerCase())
  if (ext === '.png') return 'image/png'
  if (ext === '.webp') return 'image/webp'
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
  return 'application/octet-stream'
}

function requireOpenAiKey(credentials: ModelCredentials) {
  const key = String(credentials.openaiApiKey || '').trim()
  if (!key) throw new Error('OpenAI API Key is required for image generation')
  return key
}

function requireKlingKey(credentials: ModelCredentials) {
  const key = String(credentials.klingApiKey || '').trim()
  if (!key) throw new Error('Kling API Key is required for image generation')
  return key
}

async function ensureGrsPublicRefs(credentials: ModelCredentials, paths: string[] | undefined) {
  const refs = (paths ?? []).map((x) => String(x || '').trim()).filter(Boolean)
  const urls: string[] = []
  for (const ref of refs.slice(0, 8)) {
    urls.push(isPublicHttpUrl(ref) ? ref : await toPublicUrlViaQiniu(credentials, ref, 'grsai-input/images'))
  }
  return urls
}

async function ensureGrsPublicRefsWithRoles(input: {
  credentials: ModelCredentials
  paths: string[] | undefined
  uploadKeyPrefixes?: string[]
}) {
  const refs = (input.paths ?? []).map((x) => String(x || '').trim()).filter(Boolean)
  const keyPrefixes = Array.isArray(input.uploadKeyPrefixes) ? input.uploadKeyPrefixes : []
  const urls: string[] = []
  for (const [index, ref] of refs.slice(0, 8).entries()) {
    const keyPrefix = String(keyPrefixes[index] || '').trim() || 'grsai-input/images'
    urls.push(isPublicHttpUrl(ref) ? ref : await toPublicUrlViaQiniu(input.credentials, ref, keyPrefix))
  }
  return urls
}

async function normalizeToVerticalPng(input: string, output: string) {
  await runFfmpeg({
    args: [
      '-y',
      '-i',
      input,
      '-frames:v',
      '1',
      '-vf',
      'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,format=rgba',
      output,
    ],
  })
}

function pickTaskId(json: any) {
  const directDataValue =
    typeof json?.data === 'string' || typeof json?.data === 'number'
      ? String(json.data).trim()
      : ''
  const candidates = [
    directDataValue,
    json?.data?.task_uuid,
    json?.data?.taskUuid,
    json?.data?.task_id,
    json?.data?.taskId,
    json?.data?.task?.uuid,
    json?.data?.task?.id,
    json?.data?.task?.task_id,
    json?.data?.task?.taskId,
    json?.data?.record_id,
    json?.data?.recordId,
    json?.data?.uuid,
    json?.data?.trace_id,
    json?.data?.traceId,
    json?.data?.job_id,
    json?.data?.jobId,
    json?.data?.prediction_id,
    json?.data?.predictionId,
    json?.data?.prediction?.uuid,
    json?.data?.prediction?.id,
    json?.data?.prediction?.task_id,
    json?.data?.prediction?.taskId,
    json?.data?.result?.uuid,
    json?.data?.result?.id,
    json?.data?.result?.task_id,
    json?.data?.result?.taskId,
    json?.data?.request_id,
    json?.data?.requestId,
    json?.data?.id,
    json?.task?.uuid,
    json?.task?.id,
    json?.task?.task_id,
    json?.task?.taskId,
    json?.record_id,
    json?.recordId,
    json?.trace_id,
    json?.traceId,
    json?.job_id,
    json?.jobId,
    json?.prediction_id,
    json?.predictionId,
    json?.prediction?.uuid,
    json?.prediction?.id,
    json?.prediction?.task_id,
    json?.prediction?.taskId,
    json?.result?.uuid,
    json?.result?.id,
    json?.result?.task_id,
    json?.result?.taskId,
    json?.task_id,
    json?.taskId,
    json?.request_id,
    json?.requestId,
    json?.uuid,
    json?.id,
  ]
  for (const candidate of candidates) {
    const taskId = String(candidate ?? '').trim()
    if (taskId) return taskId
  }
  return ''
}

function pickStatus(json: any) {
  return String(json?.status ?? json?.data?.status ?? json?.task?.status ?? '').toLowerCase()
}

function pickError(json: any) {
  const err = json?.error ?? json?.data?.error
  if (typeof err === 'string') return err.trim()
  if (err && typeof err === 'object') return [err.code, err.message].filter(Boolean).map(String).join(': ').trim()
  return String(json?.error_message ?? json?.data?.error_message ?? json?.message ?? '').trim()
}

async function saveOpenAiImageResult(data: any, outDir: string, filePrefix: string) {
  await mkdir(outDir, { recursive: true })
  const item = data?.data?.[0]
  if (!item) throw new Error('OpenAI image response is empty')
  const rawPath = join(outDir, `${filePrefix}_raw_${Date.now()}_${randomUUID()}.png`)
  if (item.b64_json) {
    await writeFile(rawPath, Buffer.from(String(item.b64_json), 'base64'))
  } else if (item.url) {
    await writeFile(rawPath, await downloadAtlasToBuffer(String(item.url), 'OpenAI 图片下载'))
  } else {
    throw new Error('OpenAI image error')
  }
  return rawPath
}

async function saveImageUrl(url: string, outDir: string, filePrefix: string) {
  await mkdir(outDir, { recursive: true })
  const rawPath = join(outDir, `${filePrefix}_raw_${Date.now()}_${randomUUID()}.png`)
  await writeFile(rawPath, await downloadAtlasToBuffer(url, '图片下载'))
  return rawPath
}

async function finalizeImageOutput(input: {
  rawPath: string
  outDir: string
  filePrefix: string
  normalizeOutput?: 'vertical_9_16' | 'preserve'
}) {
  if (input.normalizeOutput === 'preserve') {
    const finalPath = join(input.outDir, `${input.filePrefix}_${Date.now()}_${randomUUID()}.png`)
    await writeFile(finalPath, await readFile(input.rawPath))
    return finalPath
  }
  const finalPath = join(input.outDir, `${input.filePrefix}_${Date.now()}_${randomUUID()}.png`)
  await normalizeToVerticalPng(input.rawPath, finalPath)
  return finalPath
}

async function postJsonImage(input: GenerateImageInput) {
  const key = requireOpenAiKey(input.credentials)
  const { res, text } = await submitPaid(() => fetch(OPENAI_IMAGE_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: imageModel(input.credentials),
      prompt: input.prompt,
      quality: imageQuality(input.credentials),
      size: String(input.outputSize || '1024x1536'),
      n: 1,
    }),
  }))
  let data: any = null
  try {
    data = JSON.parse(text)
  } catch {
    data = { raw: text }
  }
  if (!res.ok) {
    const message = data?.error?.message || text || res.statusText
    throw submitFailure(`OpenAI image generation failed: HTTP ${res.status} ${message}`, res.status, text)
  }
  noteImageSpend(imageModel(input.credentials), input.filePrefix, 'openai')
  const rawPath = await saveOpenAiImageResult(data, input.outDir, input.filePrefix)
  return await finalizeImageOutput({
    rawPath,
    outDir: input.outDir,
    filePrefix: input.filePrefix,
    normalizeOutput: input.normalizeOutput,
  })
}

async function postEditImage(input: GenerateImageInput) {
  const refs = (input.imagePaths ?? []).filter((p) => p && existsSync(p))
  if (!refs.length) return await postJsonImage(input)
  const key = requireOpenAiKey(input.credentials)
  const form = new FormData()
  form.set('model', imageModel(input.credentials))
  form.set('prompt', input.prompt)
  form.set('quality', imageQuality(input.credentials))
  form.set('size', String(input.outputSize || '1024x1536'))
  const uploadFileNames = Array.isArray(input.uploadFileNames) ? input.uploadFileNames : []
  for (const [index, ref] of refs.slice(0, 8).entries()) {
    const buf = await readFile(ref)
    const uploadFileName = String(uploadFileNames[index] || '').trim() || basename(ref)
    form.append('image[]', new Blob([buf], { type: mimeByPath(ref) }), uploadFileName)
  }
  const { res, text } = await submitPaid(() => fetch(OPENAI_IMAGE_EDIT_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}` },
    body: form,
  }))
  let data: any = null
  try {
    data = JSON.parse(text)
  } catch {
    data = { raw: text }
  }
  if (!res.ok) {
    const message = data?.error?.message || text || res.statusText
    throw submitFailure(`OpenAI image edit failed: HTTP ${res.status} ${message}`, res.status, text)
  }
  noteImageSpend(imageModel(input.credentials), input.filePrefix, 'openai')
  const rawPath = await saveOpenAiImageResult(data, input.outDir, input.filePrefix)
  return await finalizeImageOutput({
    rawPath,
    outDir: input.outDir,
    filePrefix: input.filePrefix,
    normalizeOutput: input.normalizeOutput,
  })
}

async function waitKlingImageOutput(key: string, host: string, taskId: string, timeoutMs = 10 * 60 * 1000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const json = await askOnce(() => getAtlasJson(`${host}/api/v1/model/prediction/${encodeURIComponent(taskId)}`, key, `AtlasCloud 查询图片任务 ${taskId}`))
    const status = pickStatus(json)
    const outputUrl = pickAtlasOutputUrl(json)
    if ((status === 'success' || status === 'succeeded' || status === 'completed' || status === 'done') && outputUrl) return outputUrl
    if (outputUrl && !status) return outputUrl
    if (status === 'fail' || status === 'failed' || status === 'error') throw refusedByPlatform(pickError(json) || JSON.stringify(json))
    await new Promise((r) => setTimeout(r, 3000))
  }
  throw new Error('Kling image task timeout')
}

async function postKlingImage(input: GenerateImageInput) {
  const key = requireKlingKey(input.credentials)
  const host = atlasImageHost(input.credentials)
  const refs = (input.imagePaths ?? []).filter((p) => p && existsSync(p))
  const images = await Promise.all(refs.slice(0, 8).map((ref) => uploadAtlasMedia({ key, host, filePath: ref, kind: 'image', label: 'AtlasCloud 上传参考图' })))
  const body = {
    model: klingImageModel(input.credentials),
    enable_base64_output: false,
    enable_sync_mode: false,
    images,
    input_fidelity: 'high',
    output_format: 'jpeg',
    prompt: input.prompt,
    negative_prompt: String(input.negativePrompt || '').trim() || undefined,
    quality: imageQuality(input.credentials),
    size: String(input.outputSize || '1024x1536'),
  }
  const json = await postAtlasJson(`${host}/api/v1/model/generateImage`, key, body, 'AtlasCloud 提交图片任务')
  const directUrl = pickAtlasOutputUrl(json)
  const taskId = pickTaskId(json)
  const paid = (error: unknown) => { throw markPaid(error, taskId || undefined) }
  const outputUrl = directUrl || (taskId ? await waitKlingImageOutput(key, host, taskId).catch(paid) : '')
  if (!outputUrl) throw submitWithoutId(`AtlasCloud image response missing output URL or prediction id: ${JSON.stringify(json)}`, json)
  noteImageSpend(body.model, input.filePrefix, 'atlascloud', taskId || undefined)
  const rawPath = await saveImageUrl(outputUrl, input.outDir, input.filePrefix).catch(paid)
  return await finalizeImageOutput({
    rawPath,
    outDir: input.outDir,
    filePrefix: input.filePrefix,
    normalizeOutput: input.normalizeOutput,
  })
}

async function postGrsImage(input: GenerateImageInput) {
  requireGrsKey(input.credentials)
  const taskKey = await imageRequestKey(['draw', input.prompt, input.negativePrompt, input.outputSize], (input.imagePaths ?? []).map((path) => String(path || '').trim()).filter(Boolean))
  // 上次平台收下了、没等到图的：先接着等那张，平台说没做成或没有了才重新出
  for (let open = await takeOpenTask(taskKey); open; open = await takeOpenTask(taskKey)) {
    try {
      await queryGrsTask(input.credentials, open.taskId)
    } catch (error) {
      if (isBadKey(error)) {
        releaseTask(open.taskId)
        throw markPaid(error, open.taskId)
      }
      // 平台明确说查不了这个编号
      await closeTask(open.taskId)
      continue
    }
    try {
      return await finishGrsImage(input, { taskId: open.taskId, model: open.model })
    } catch (error) {
      if (isMaybePaid(error) && !isLinkGoneError(error)) throw error
    }
  }
  const urls = await ensureGrsPublicRefsWithRoles({
    credentials: input.credentials,
    paths: input.imagePaths,
    uploadKeyPrefixes: input.uploadKeyPrefixes,
  })
  const created = await createGrsImageTask({
    credentials: input.credentials,
    prompt: input.prompt,
    negativePrompt: input.negativePrompt,
    aspectRatio: inferAspectRatioFromOutputSize(input.outputSize),
    urls,
  })
  if (created.taskId) await keepOpenTask(taskKey, { taskId: created.taskId, model: created.model })
  return await finishGrsImage(input, created)
}

/** 等到图并存下来；没等到就留着任务号 */
async function finishGrsImage(input: GenerateImageInput, created: { taskId: string; model: string; directUrl?: string }) {
  try {
    const rawPath = await fetchGrsImage(input, created)
    if (created.taskId) await closeTask(created.taskId)
    return await finalizeImageOutput({
      rawPath,
      outDir: input.outDir,
      filePrefix: input.filePrefix,
      normalizeOutput: input.normalizeOutput,
    })
  } catch (error) {
    if (created.taskId && isMaybePaid(error) && !isLinkGoneError(error)) releaseTask(created.taskId)
    else if (created.taskId) await closeTask(created.taskId)
    throw error
  }
}

async function fetchGrsImage(input: GenerateImageInput, created: { taskId: string; model: string; directUrl?: string }) {
  let outputUrl = created.directUrl || ''
  if (!outputUrl && created.taskId) {
    try {
      outputUrl = (await waitGrsResult(input.credentials, created.taskId)).outputUrl
    } catch (error: any) {
      // 平台明说没做成的不是「还在等」，可以重做
      if (!isMaybePaid(error) || isBadKey(error)) throw error
      const reason = String(error?.message ?? error ?? '').trim() || 'unknown error'
      throw carryPaid(new Error(`[remote_pending] GRS.AI 图片任务已提交，等待结果查询失败。taskId=${created.taskId} reason=${reason}`), error)
    }
  }
  noteImageSpend(created.model, input.filePrefix, 'grsai', created.taskId || undefined)
  return await saveImageUrl(outputUrl, input.outDir, input.filePrefix).catch((error) => { throw isLinkGone(error) ? linkGone('图') : markPaid(error, created.taskId || undefined) })
}

/** 内部版打开了「用自己的账号」：先用它出图；返回 null 就照常走平台 */
async function generateOwnImage(input: GenerateImageInput) {
  const refs = (input.imagePaths ?? []).map((item) => String(item || '').trim()).filter(Boolean).slice(0, 8)
  // 参考图必须都在本机；少一张就会画错商品，所以有一张不在就走平台
  if (refs.some((ref) => !existsSync(ref))) return null
  const own = await tryOwnImage({ prompt: input.prompt, negativePrompt: input.negativePrompt, imagePaths: refs, aspectRatio: inferAspectRatioFromOutputSize(input.outputSize) })
  if (!own) return null
  await mkdir(input.outDir, { recursive: true })
  const rawPath = join(input.outDir, `${input.filePrefix}_raw_${Date.now()}_${randomUUID()}.png`)
  await writeFile(rawPath, own.data)
  return { path: await finalizeImageOutput({ rawPath, outDir: input.outDir, filePrefix: input.filePrefix, normalizeOutput: input.normalizeOutput }), model: own.model }
}

async function generateProviderImage(input: GenerateImageInput) {
  // 只用选中的图片平台（没配 Key 才顺延到第一个能用的），失败直接报错，不再自动换平台
  const providers = imageProviderCandidates(input.credentials).slice(0, 1)
  if (!providers.length) {
    return await postEditImage(input)
  }
  const errors: string[] = []
  for (let index = 0; index < providers.length; index += 1) {
    const provider = providers[index]
    const scopedInput = {
      ...input,
      credentials: withImageProvider(input.credentials, provider),
    }
    try {
      if (provider === 'apifox_hub') {
        return (await generateApifoxImage({
          credentials: scopedInput.credentials,
          prompt: scopedInput.prompt,
          negativePrompt: scopedInput.negativePrompt,
          imagePaths: scopedInput.imagePaths,
          uploadFileNames: scopedInput.uploadFileNames,
          outDir: scopedInput.outDir,
          filePrefix: scopedInput.filePrefix,
          capability: scopedInput.imagePaths?.length ? 'image_edit' : 'image_generate',
        })).outputPath
      }
      if (provider === 'kling') return await postKlingImage(scopedInput)
      if (provider === 'grsai') return await postGrsImage(scopedInput)
      return await postEditImage(scopedInput)
    } catch (error: any) {
      const text = String(error?.message ?? error ?? '').trim() || 'unknown error'
      errors.push(`${provider}: ${text}`)
      const isLast = index >= providers.length - 1
      if (isMaybePaid(error) || !isRetryableImageProviderError(error) || isLast) {
        throw carryPaid(new Error(errors.join(' | ')), error)
      }
    }
  }
  throw new Error(errors.join(' | ') || '图片生成失败')
}

async function generateProviderImageWithScope(
  input: GenerateImageInput & { providerScope?: GenerateImageProviderScope },
) {
  const isLivePhotoReplace = input.providerScope === 'live_photo_replace'
  const scopedRefs = (input.imagePaths ?? []).map((item) => String(item || '').trim()).filter(Boolean)
  if (isLivePhotoReplace && scopedRefs.length < 2) {
    throw new Error('Live Photo replacement requires both the base scene reference and the authoritative product reference image.')
  }
  // 只用选中的图片平台，失败直接报错，不再自动换平台
  const providers = (
    isLivePhotoReplace
      ? imageProviderCandidatesForLivePhotoReplace(input.credentials)
      : imageProviderCandidates(input.credentials)
  ).slice(0, 1)
  if (!providers.length) {
    if (isLivePhotoReplace) {
      throw new Error(
        'Live Photo replacement requires a strict image-edit provider. Configure Apifox Hub, OpenAI image edit, or GRS.AI image edit before running replacement.',
      )
    }
    return await postEditImage(input)
  }
  const errors: string[] = []
  for (let index = 0; index < providers.length; index += 1) {
    const provider = providers[index]
    const scopedInput = {
      ...input,
      imagePaths: isLivePhotoReplace ? scopedRefs.slice(0, 2) : input.imagePaths,
      credentials: withImageProvider(input.credentials, provider),
    }
    try {
      if (provider === 'apifox_hub') {
        return (await generateApifoxImage({
          credentials: scopedInput.credentials,
          prompt: scopedInput.prompt,
          negativePrompt: scopedInput.negativePrompt,
          imagePaths: scopedInput.imagePaths,
          uploadFileNames: scopedInput.uploadFileNames,
          outDir: scopedInput.outDir,
          filePrefix: scopedInput.filePrefix,
          capability: isLivePhotoReplace ? 'image_edit' : scopedInput.imagePaths?.length ? 'image_edit' : 'image_generate',
        })).outputPath
      }
      if (provider === 'kling') return await postKlingImage(scopedInput)
      if (provider === 'grsai') return await postGrsImage(scopedInput)
      return await postEditImage(scopedInput)
    } catch (error: any) {
      const text = String(error?.message ?? error ?? '').trim() || 'unknown error'
      errors.push(String(provider) + ': ' + text)
      const isLast = index >= providers.length - 1
      if (isMaybePaid(error) || !isRetryableImageProviderError(error) || isLast) {
        throw carryPaid(new Error(errors.join(' | ')), error)
      }
    }
  }
  throw new Error(errors.join(' | ') || 'image generation failed')
}
async function buildMockImageFromReference(input: GenerateImageInput) {
  await mkdir(input.outDir, { recursive: true })
  const refs = (input.imagePaths ?? []).map((item) => String(item || '').trim()).filter(Boolean)
  const source = refs.find((item) => existsSync(item))
  if (!source) {
    throw new Error('缺少可用参考图，无法生成本地测试图片')
  }
  const ext = extname(source).toLowerCase() || '.png'
  const rawPath = join(input.outDir, `${input.filePrefix}_mock_raw_${Date.now()}_${randomUUID()}${ext}`)
  await copyFile(source, rawPath)
  return await finalizeImageOutput({
    rawPath,
    outDir: input.outDir,
    filePrefix: `${input.filePrefix}_mock`,
    normalizeOutput: input.normalizeOutput,
  })
}

export function defaultModelIdentityDescription(productType: CloneProductType, genderHint?: 'female' | 'male') {
  const gender = genderHint === 'male' ? 'male' : 'female'
  if (gender === 'male') {
    if (productType === 'earrings') {
      return {
        market: 'Global social-commerce market',
        gender: 'male',
        ageRange: '23-32',
        faceShape: 'ordinary natural face shape',
        hairStyle: 'hair tied back or tucked cleanly away from product area',
        hairColor: 'natural dark black hair color',
        skinTone: 'healthy neutral skin tone',
        bodyType: 'balanced natural build',
        outfitStyle: 'minimal clean short-sleeve top that does not compete with the product',
        mood: 'calm natural everyday expression',
        sceneStyle: 'real indoor home environment with soft natural lighting and ordinary daily background depth',
        languageStyle: 'casual everyday short-video expression style',
        cameraPresence: 'close-up product-led camera presence',
        styleBias: 'authentic everyday UGC style',
      }
    }
    if (productType === 'clothes') {
      return {
        market: 'Global social-commerce market',
        gender: 'male',
        ageRange: '23-32',
        faceShape: 'ordinary natural face shape',
        hairStyle: 'natural straight hair',
        hairColor: 'natural dark black hair color',
        skinTone: 'healthy neutral skin tone',
        bodyType: 'balanced natural build',
        outfitStyle: 'casual short-sleeve lifestyle outfit',
        mood: 'calm natural everyday expression',
        sceneStyle: 'real home daylight daily life setting',
        languageStyle: 'casual everyday short-video expression style',
        cameraPresence: 'natural social-commerce camera presence',
        styleBias: 'authentic everyday UGC style',
      }
    }
    return {
      market: 'Global social-commerce market',
      gender: 'male',
      ageRange: '23-32',
      faceShape: 'ordinary natural face shape',
      hairStyle: 'natural straight hair',
      hairColor: 'natural dark black hair color',
      skinTone: 'healthy neutral skin tone',
      bodyType: 'balanced natural build',
      outfitStyle: 'clean casual short-sleeve outfit',
      mood: 'calm natural everyday expression',
      sceneStyle: 'real home daylight daily life setting',
      languageStyle: 'casual everyday short-video expression style',
      cameraPresence: 'natural amateur smartphone camera presence',
      styleBias: 'authentic everyday UGC style',
    }
  }
  if (productType === 'earrings') {
    return {
      market: 'Southeast Asian market',
      gender: 'female',
      ageRange: '23-32',
      faceShape: 'ordinary natural face shape',
      hairStyle: 'natural dark hair tucked behind one ear',
      hairColor: 'natural dark black hair color',
      skinTone: 'natural warm skin tone',
      bodyType: 'balanced natural build',
      outfitStyle: 'simple daily short-sleeve casual top that does not compete with the product',
      mood: 'friendly natural everyday expression',
      sceneStyle: 'real home daylight daily life setting',
      languageStyle: 'casual everyday short-video expression style',
      cameraPresence: 'close-up product-led camera presence',
      styleBias: 'authentic everyday UGC style',
    }
  }
  if (productType === 'clothes') {
    return {
      market: 'Southeast Asian market',
      gender: 'female',
      ageRange: '23-32',
      faceShape: 'ordinary natural face shape',
      hairStyle: 'natural dark hair, tidy styling',
      hairColor: 'natural dark brown hair color',
      skinTone: 'natural warm skin tone',
      bodyType: 'balanced natural build',
      outfitStyle: 'simple short-sleeve daily styling that does not compete with the product clothing',
      mood: 'relaxed natural everyday expression',
      sceneStyle: 'real home daylight daily life setting',
      languageStyle: 'casual everyday short-video expression style',
      cameraPresence: 'natural amateur smartphone camera presence',
      styleBias: 'authentic everyday UGC style',
    }
  }
  return {
    market: 'Southeast Asian market',
    gender: 'female',
    ageRange: '20-30',
    faceShape: 'ordinary natural face shape',
    hairStyle: 'natural dark hair',
    hairColor: 'natural dark black hair color',
    skinTone: 'natural warm skin tone',
    bodyType: 'average everyday build',
    outfitStyle: 'simple daily short-sleeve casual outfit',
    mood: 'friendly natural everyday amateur model',
    sceneStyle: 'real home daylight daily life setting',
    languageStyle: 'casual everyday short-video expression style',
    cameraPresence: 'natural amateur smartphone camera presence',
    styleBias: 'authentic everyday UGC style',
  }
}

function recommendedMaleModelProfileOptions(productType: CloneProductType): ModelProfileOptions {
  if (productType === 'earrings') {
    return {
      market: 'global_female',
      gender: 'male',
      ageRange: '20_28',
      faceShape: 'defined',
      hairStyle: 'tied_back',
      hairColor: 'dark_black',
      skinTone: 'healthy_neutral',
      bodyType: 'balanced',
      outfitStyle: 'clean_minimal',
      mood: 'friendly_natural',
      sceneStyle: 'home_daylight',
      languageStyle: 'chinese_fluent',
      cameraPresence: 'closeup_product_led',
      styleBias: 'conversion_focus',
    }
  }
  if (productType === 'clothes') {
    return {
      market: 'global_female',
      gender: 'male',
      ageRange: '25_32',
      faceShape: 'soft_round',
      hairStyle: 'dark_straight',
      hairColor: 'dark_black',
      skinTone: 'healthy_neutral',
      bodyType: 'balanced',
      outfitStyle: 'casual_lifestyle',
      mood: 'friendly_natural',
      sceneStyle: 'home_daylight',
      languageStyle: 'chinese_fluent',
      cameraPresence: 'natural_social_commerce',
      styleBias: 'conversion_focus',
    }
  }
  return {
    market: 'global_female',
    gender: 'male',
    ageRange: '25_32',
    faceShape: 'soft_round',
    hairStyle: 'dark_straight',
    hairColor: 'dark_black',
    skinTone: 'healthy_neutral',
    bodyType: 'balanced',
    outfitStyle: 'casual_lifestyle',
    mood: 'friendly_natural',
    sceneStyle: 'home_daylight',
    languageStyle: 'chinese_fluent',
    cameraPresence: 'natural_social_commerce',
    styleBias: 'conversion_focus',
  }
}

function mergeModelIdentityProfile(productType: CloneProductType, options?: ModelProfileOptions) {
  const explicitGender = options?.gender === 'male' ? 'male' : options?.gender === 'female' ? 'female' : undefined
  const base = defaultModelIdentityDescription(productType, explicitGender)
  const femaleRecommended = getRecommendedModelProfileOptions(productType)
  const maleRecommended = recommendedMaleModelProfileOptions(productType)
  const merged = { ...(explicitGender === 'male' ? maleRecommended : femaleRecommended), ...(options ?? {}) }
  if (explicitGender === 'male') {
    for (const [key, value] of Object.entries(merged) as Array<[keyof ModelProfileOptions, ModelProfileOptionValue | undefined]>) {
      if (key === 'gender' || !value) continue
      if (value === femaleRecommended[key]) {
        merged[key] = maleRecommended[key]
      }
    }
  }
  const valueMap = new Map<keyof ModelProfileOptions, string>()
  for (const [key, value] of Object.entries(merged) as Array<[keyof ModelProfileOptions, ModelProfileOptionValue | undefined]>) {
    if (value) valueMap.set(key, getModelProfileOptionPrompt(key, value))
  }
  return {
    market: valueMap.get('market') || base.market,
    gender: valueMap.get('gender') || base.gender,
    ageRange: valueMap.get('ageRange') || base.ageRange,
    faceShape: valueMap.get('faceShape') || base.faceShape || 'oval face shape',
    hairStyle: valueMap.get('hairStyle') || base.hairStyle,
    hairColor: valueMap.get('hairColor') || base.hairColor || 'natural dark black hair color',
    skinTone: valueMap.get('skinTone') || base.skinTone,
    bodyType: valueMap.get('bodyType') || base.bodyType || 'slim build',
    outfitStyle: valueMap.get('outfitStyle') || base.outfitStyle,
    mood: valueMap.get('mood') || base.mood,
    sceneStyle: valueMap.get('sceneStyle') || base.sceneStyle,
    languageStyle: valueMap.get('languageStyle') || base.languageStyle || 'Chinese-speaking social-commerce expression style',
    cameraPresence: valueMap.get('cameraPresence') || base.cameraPresence || 'natural social-commerce camera presence',
    styleBias: valueMap.get('styleBias') || base.styleBias || 'conversion-focused product demo style',
  }
}

function buildModelIdentityDescription(profile: ReturnType<typeof defaultModelIdentityDescription>) {
  return [
    'Selected model identity reused for this clone project',
    `${profile.market}, ${profile.gender}, ${profile.ageRange}`,
    `${profile.faceShape || 'oval face shape'}, ${profile.hairStyle}, ${profile.hairColor || 'natural dark black hair color'}`,
    `${profile.skinTone}, ${profile.bodyType || 'slim build'}`,
    `${profile.outfitStyle}, ${profile.mood}`,
    `${profile.sceneStyle}`,
    `${profile.languageStyle || 'Chinese-speaking social-commerce expression style'}`,
    `${profile.cameraPresence || 'natural social-commerce camera presence'}, ${profile.styleBias || 'conversion-focused product demo style'}`,
  ].join('. ')
}

export function buildModelIdentityPackPromptPreview(input: {
  productType: CloneProductType
  productPoints?: string
  modelProfileOptions?: ModelProfileOptions
  productReferenceImagePaths?: string[]
  modelReferenceImagePaths?: string[]
}) {
  const profile = mergeModelIdentityProfile(input.productType, input.modelProfileOptions)
  return {
    profile,
    description: buildModelIdentityDescription(profile),
    prompt: buildIdentityPackPrompt({
      productType: input.productType,
      productPoints: input.productPoints,
      profile,
      hasModelReference: Boolean((input.modelReferenceImagePaths ?? []).map(String).filter(Boolean).length),
    }),
    productType: input.productType,
    productPoints: input.productPoints || '',
    modelProfileOptions: { ...(input.modelProfileOptions ?? {}) },
    productReferenceImageCount: (input.productReferenceImagePaths ?? []).map(String).filter(Boolean).length,
    productReferenceImagePaths: (input.productReferenceImagePaths ?? []).map(String).filter(Boolean),
    modelReferenceImageCount: (input.modelReferenceImagePaths ?? []).map(String).filter(Boolean).length,
    modelReferenceImagePaths: (input.modelReferenceImagePaths ?? []).map(String).filter(Boolean),
  }
}

export function buildModelLibraryPromptPreview(input: {
  productType: CloneProductType
  productPoints?: string
  modelProfileOptions?: ModelProfileOptions
  productReferenceImagePaths?: string[]
  modelReferenceImagePaths?: string[]
}) {
  const profile = mergeModelIdentityProfile(input.productType, input.modelProfileOptions)
  return {
    profile,
    description: buildModelIdentityDescription(profile),
    prompt: buildModelLibraryPrompt({
      productType: input.productType,
      productPoints: input.productPoints,
      profile,
      hasModelReference: Boolean((input.modelReferenceImagePaths ?? []).map(String).filter(Boolean).length),
    }),
    productType: input.productType,
    productPoints: input.productPoints || '',
    modelProfileOptions: { ...(input.modelProfileOptions ?? {}) },
    productReferenceImageCount: (input.productReferenceImagePaths ?? []).map(String).filter(Boolean).length,
    productReferenceImagePaths: (input.productReferenceImagePaths ?? []).map(String).filter(Boolean),
    modelReferenceImageCount: (input.modelReferenceImagePaths ?? []).map(String).filter(Boolean).length,
    modelReferenceImagePaths: (input.modelReferenceImagePaths ?? []).map(String).filter(Boolean),
  }
}

export { buildModelLibraryPrompt }

export function buildIdentityPackPrompt(input: {
  productType: CloneProductType
  productPoints?: string
  profile: ReturnType<typeof defaultModelIdentityDescription>
  hasModelReference?: boolean
}) {
  const productContext = `${String(input.productType || '').trim()} ${String(input.productPoints || '').trim()}`.toLowerCase()
  let productName = 'Product'
  let targetBodyPart = 'Hands'
  if (/earrings?|earring|stud|hoop|drop earring|dangle/.test(productContext)) {
    productName = 'Earrings'
    targetBodyPart = 'Ear lobe'
  } else if (/necklace|pendant/.test(productContext)) {
    productName = 'Necklace'
    targetBodyPart = 'Neck/Collarbone'
  } else if (/ring/.test(productContext)) {
    productName = 'Ring'
    targetBodyPart = 'Hands/Fingers'
  } else if (/hair clip|hairclip|barrette|shampoo|hair/.test(productContext)) {
    productName = 'Hair clip'
    targetBodyPart = 'Hair/Back of the head'
  } else if (/phone.?case|case/.test(productContext)) {
    productName = 'Phone case'
    targetBodyPart = 'Hands'
  } else if (/clothes|dress|shirt|hoodie|jacket|pants|skirt/.test(productContext)) {
    productName = 'Clothing'
    targetBodyPart = 'Upper body/Torso'
  }
  return `CRITICAL MANDATE: The final generated image MUST visibly and prominently feature the EXACT product from Reference Image 1. Do not omit, hide, or blur the product under any circumstances.

Image Analysis Directive:
Reference Image 1 contains the exact ${productName} with its specific structure and texture. Reference Image 2 contains the model. Combine them into one crisp, high-resolution product showcase shot based on the following strict hierarchical rules:

1. ABSOLUTE PRODUCT FOCUS (Product is the absolute King):
The primary focal point of the entire image must be the EXACT ${productName} extracted from Reference Image 1. The product must be physically attached to, worn on, interacting with, or held by the model's ${targetBodyPart}. The product's shape, geometry, color, and original material textures must be 100% identical to Ref 1, rendered with sharp, macro-level clarity.
Keep the product at a believable real-world size relative to the ${targetBodyPart}. Do not enlarge, magnify, or exaggerate the product beyond its normal wearing or handheld scale just to make it more eye-catching.

2. MODEL PRESENTATION & ANONYMITY (Model is just a canvas):
The model from Reference Image 2 serves strictly as a background context or canvas to present the product. The camera must focus tightly on the ${targetBodyPart} where the product is prominently displayed. Crucially, the model's face MUST BE ANONYMOUS: the eyes, nose, and mouth must be completely cropped out of the frame, blurred, or entirely turned away (sharp side-view/back-view profile). Focus entirely on the flawless interaction between the product and the realistic skin/body texture of the ${targetBodyPart}.

3. STAGE ENVIRONMENT:
Use a clean, plain, neutral, solid studio background (white or light gray) for this shot. No busy textures, no complex scenery, and no distracting background elements.

Style: Photorealistic commercial product photography, sharp macro focus, pristine brand quality. No sketching, no illustration, no animation, single panel only.`
}

function productLock(productType: CloneProductType) {
  const common =
    'Product must match reference exactly: same color, shape, material, pattern, holes, pins, layout, scale, and decorative details. No logo, no redesign, no generic similar product.'
  if (productType === 'earrings') return `${common} Earrings: keep dangling structure, metal or stone details, wearing/support position, and gravity direction; no sparkle VFX or upright floating earring.`
  if (productType === 'phone_case') return `${common} Phone case: camera hole, border, and printed pattern must remain identical.`
  if (productType === 'clothes') return `${common} Clothes: cut, fabric, collar, sleeves, and pattern must remain identical.`
  return common
}

function buildLayeredReferencePriorityText(input: { isEnd: boolean }) {
  return [
    '[PRODUCT - ABSOLUTE LOCK]',
    'Use Image 1 as the product reference image and the ONLY source of truth for the product.',
    'The product is fixed and must remain 100% identical.',
    'No redesign, no replacement, no approximation.',
    'If any conflict occurs, ALWAYS follow Image 1.',
    'The product should appear as if directly copied from Image 1 into the scene.',
    '[ROLE SEPARATION]',
    'Image 1 defines product only. Image 2 defines identity only.',
    input.isEnd
      ? 'Image 3 defines continuation angle, pose, framing, action, and composition only.'
      : 'Image 3 defines pose, framing, action, and composition only.',
    '[IDENTITY]',
    'Replace only the human model using Image 2. Do not change the product from Image 1.',
    '[NO INFERENCE RULE]',
    'Do not infer or reconstruct any unseen part of the product.',
    'If part of the product is occluded or unclear, keep it consistent with the visible reference and do not guess or complete missing structure.',
    '[STRUCTURE LOCK]',
    'The product structure must remain rigid.',
    'No bending, no reshaping, and no proportion change, even under perspective or hand interaction.',
    '[STRICT RULES]',
    'Do not regenerate the product, modify the product, simplify or restyle the product, or infer product identity from Image 2 or Image 3.',
  ].join('\n')
}

function identityText(pack: ModelIdentityPack) {
  const compactBits = [
    pack.gender ? `gender ${pack.gender}` : '',
    pack.ageRange ? `age ${pack.ageRange}` : '',
    pack.hairStyle ? `hair ${pack.hairStyle}` : '',
    pack.skinTone ? `skin ${pack.skinTone}` : '',
    pack.outfitStyle ? `outfit ${pack.outfitStyle}` : '',
  ]
    .filter(Boolean)
    .join(', ')
  return [
    'Use the same new virtual model from Image 2 only.',
    compactBits ? `Minimal identity anchor: ${compactBits}.` : 'Minimal identity anchor only; do not expand the person with extra styling.',
    'Keep the person calm and neutral. Human identity is secondary to product visibility and must not become the visual subject.',
    'This is a new model identity. Do not copy the original reference video person, face, identity, account or watermark.',
  ].join(' ')
}

export function buildModelIdentityLockText(pack: ModelIdentityPack) {
  return [
    'STRICT MODEL IDENTITY LOCK: same selected model across all storyboard frames; one human model only.',
    'Use Image 2 as the only model identity source.',
    pack.skinTone
      ? `Keep the model skin tone and complexion consistent with Image 2: ${pack.skinTone}. Do not drift lighter, darker, cooler, or warmer across frames.`
      : 'Keep the model skin tone and complexion consistent with Image 2. Do not drift lighter or darker across frames.',
    'Product references lock product only, never person identity; ignore any face, hair, skin, body, outfit, pose, or human traits from product reference images.',
    'No second model, no mixed identity, and no borrowed product-reference person.',
  ]
    .filter(Boolean)
    .join(' ')
}

export type StoryboardReferenceMode = 'model_presentation' | 'product_closeup'

function hasExplicitNoBodyAnchorSignal(text: string) {
  return /\bno ear\b|\bno earlobe\b|\bno face\b|\bno neck\b|\bno body\b|\bno skin\b|\bno model\b|\bno person\b|\bwithout no?\s*ear\b|\bwithout no?\s*face\b|\bwithout no?\s*neck\b|\bwithout no?\s*body\b|\bwithout model\b|\bwithout person\b|\bidentity is not visible\b/.test(
    text,
  )
}

function isHandheldNonWornReferenceShot(shot: ShotSpec) {
  const haystack = [
    shot.shotType,
    shot.framing,
    shot.role,
    shot.shotRole,
    shot.purpose,
    shot.visualPrompt,
    shot.visualDescription,
    shot.actionDescription,
    shot.cameraDescription,
    shot.productFocus,
    shot.materialNeed,
    shot.scriptText,
    shot.onScreenText,
    shot.narrationText,
  ]
    .map((item) => String(item || '').trim().toLowerCase())
    .join('\n')
  const anchoredBodyWornSignal =
    /\bear wearing\b|\bearlobe\b|\bear lobe\b|\bear area\b|\bearring area\b|\bjawline\b|\bneck\b|\bclavicle\b|\binteracting with the ear\b|\badjusting the earring\b|\bframing the ear\b|\bbracelet worn on a wrist\b|\bring worn on a finger\b|\bworn on wrist\b|\bworn on finger\b/.test(
      haystack,
    ) && !hasExplicitNoBodyAnchorSignal(haystack)
  const handheldProductSignal =
    /\bhand holding\b|\bholding the\b|\bheld in hand\b|\bhand-held\b|\bhand held\b|\bfingers holding\b|\bfingers only\b|\bhand only\b|\bhands only\b|\bproduct in hand\b|\bproduct in the hand\b|\bholding and presenting\b|\bpresenting product naturally\b|\bholding product\b|\bhand usage\b|\bhand-held product display only\b|\bhand held product display only\b|\bstatic hand-held product display only\b/.test(
      haystack,
    )
  return handheldProductSignal && !anchoredBodyWornSignal
}

function isProductCloseupReferenceShot(productType: CloneProductType, shot: ShotSpec) {
  const haystack = [
    productType,
    shot.shotType,
    shot.framing,
    shot.role,
    shot.shotRole,
    shot.purpose,
    shot.visualPrompt,
    shot.visualDescription,
    shot.actionDescription,
    shot.cameraDescription,
    shot.productFocus,
    shot.materialNeed,
    shot.scriptText,
    shot.onScreenText,
    shot.narrationText,
  ]
    .map((item) => String(item || '').trim().toLowerCase())
    .join('\n')
  const anchoredBodyWornSignal =
    /\bear wearing\b|\bearlobe\b|\bear lobe\b|\bear area\b|\bearring area\b|\bjawline\b|\bneck\b|\bclavicle\b|\binteracting with the ear\b|\badjusting the earring\b|\bframing the ear\b|\bbracelet worn on a wrist\b|\bring worn on a finger\b|\bworn on wrist\b|\bworn on finger\b/.test(
      haystack,
    ) && !hasExplicitNoBodyAnchorSignal(haystack)
  const genericWearingSignal = /\bwearing\b|\bworn\b|\btry-on\b|\btry on\b/.test(haystack)
  const handheldProductSignal =
    /\bhand holding\b|\bholding the\b|\bheld in hand\b|\bhand-held\b|\bhand held\b|\bfingers holding\b|\bfingers only\b|\bhand only\b|\bhands only\b|\bproduct in hand\b|\bproduct in the hand\b|\bholding and presenting\b|\bpresenting product naturally\b|\bholding product\b|\bhand usage\b|\bhand-held product display only\b|\bhand held product display only\b|\bstatic hand-held product display only\b/.test(
      haystack,
    )
  const explicitNoWearingSignal = /\bno wearing scene\b|\bwithout wearing scene\b|\bno wearing display\b/.test(haystack)
  const pureProductObjectSignal =
    /\bdisplay card\b|\bearring card\b|\bproduct card\b|\bcard display\b|\bpackaging\b|\bproduct only\b|\bproduct itself\b|\bisolated product\b|\btabletop\b|\bflat lay\b/.test(
      haystack,
    )
  if (pureProductObjectSignal && explicitNoWearingSignal) return true
  if (handheldProductSignal && !anchoredBodyWornSignal) return true
  if ((anchoredBodyWornSignal || genericWearingSignal) && !explicitNoWearingSignal) return false
  if (pureProductObjectSignal) return true
  return false
}

export function resolveStoryboardReferenceMode(input: {
  productType: CloneProductType
  shot: ShotSpec
  explicitTemplateType?: StoryboardImageTemplateType
}): StoryboardReferenceMode {
  if (isHandheldNonWornReferenceShot(input.shot)) return 'product_closeup'
  if (isProductCloseupReferenceShot(input.productType, input.shot)) return 'product_closeup'
  const templateType = resolveStoryboardImageTemplateType(input)
  if (templateType === 'ecommerce_packaging') return 'product_closeup'
  if (templateType === 'general' && !isModelPresentationShot(input.shot) && !isWearableStoryboardShot(input.productType, input.shot)) {
    return 'product_closeup'
  }
  return 'model_presentation'
}

export function buildReferenceResponsibilityText(input?: {
  mode?: 'storyboard_frame' | 'generic'
  isEndFrame?: boolean
  storyboardReferenceMode?: StoryboardReferenceMode
}) {
  if (input?.mode === 'storyboard_frame') {
    if (input.storyboardReferenceMode === 'product_closeup') {
      return [
        'REFERENCE RESPONSIBILITY MAP:',
        'Image 1 is the bound product reference; use it for exact product identity, structure, material, scale, and presentation structure only.',
        'Image 2 is the storyboard scene reference; use it only for target scene, crop, composition, and environment mood.',
        input.isEndFrame
          ? 'Image 3 is the provided start-frame continuity reference; use it only for continuity of angle, crop, composition, and scene, never product redesign.'
          : 'Image 3 is the storyboard shot continuity or authority reference; use it only for target angle, crop, composition, and scene layout, never product redesign.',
        'Do not infer or recreate a specific person identity from any reference image.',
        'PRODUCT REFERENCES LOCK PRODUCT ONLY, NOT PERSON IDENTITY. Use product images only for structure, material, color, scale, attachment details, body-part relation, and demonstration framing; never use the product-reference person as a model identity source.',
      ].join(' ')
    }
    return [
      'REFERENCE RESPONSIBILITY MAP:',
      'Image 1 is the bound product reference; use it only for product identity and structure.',
      'Image 2 is the model identity reference; use it only for the same person identity.',
      input.isEndFrame
        ? 'Image 3 is the provided start-frame continuity reference; use it only for continuity of angle, crop, composition, and scene, never product redesign.'
        : 'Image 3 is the storyboard shot reference; use it only for target angle, crop, composition, and scene layout, never product redesign.',
      'Do not use Image 1 for person identity. Do not use Image 2 to redefine the product.',
      'PRODUCT REFERENCES LOCK PRODUCT ONLY, NOT PERSON IDENTITY. Use product images only for structure, material, color, scale, and attachment details; never use the product-reference person.',
    ].join(' ')
  }
  return 'PRODUCT REFERENCES LOCK PRODUCT ONLY, NOT PERSON IDENTITY. Use product images only for structure, material, color, scale, and attachment details; never use the product-reference person.'
}

export function buildProductDescriptionLockText(productDescription?: string) {
  const text = String(productDescription || '').trim()
  if (!text) return ''
  return [
    'TEXT PRODUCT DESCRIPTION LOCK: use the latest bound-product Product DNA only for structure, material, color, geometry, placement, and scale; reference images still win on visual identity.',
    sanitizeGeneratedVideoPrompt(text, 420),
  ].join('\n')
}

function looksLikeEarringStoryboardShot(productType: CloneProductType, shot: ShotSpec, productDescription?: string) {
  const haystack = [
    productType,
    shot.visualDescription,
    shot.generationPrompt,
    shot.visualPrompt,
    shot.visual,
    shot.actionDescription,
    shot.productFocus,
    shot.materialNeed,
    productDescription,
  ]
    .map((item) => String(item || '').toLowerCase())
    .join('\n')
  return isEarringTarget(productType, haystack)
}

function isWearableStoryboardShot(productType: CloneProductType, shot: ShotSpec, productDescription?: string) {
  if (looksLikeEarringStoryboardShot(productType, shot, productDescription)) return true
  const haystack = [
    productType,
    shot.visualDescription,
    shot.generationPrompt,
    shot.visualPrompt,
    shot.visual,
    shot.actionDescription,
    shot.productFocus,
    shot.materialNeed,
    productDescription,
  ]
    .map((item) => String(item || '').toLowerCase())
    .join('\n')
  if (isJewelryTarget(productType, haystack)) return true
  if (normalizeCloneProductType(productType) !== 'general') return false
  return /\b(?:worn on|wearing the|worn accessory|wear shot|on the wrist|on the finger|around the neck)\b/.test(haystack)
}

function sanitizeCompiledFramePrompt(productType: CloneProductType, compiledPrompt?: string) {
  const text = String(compiledPrompt || '').trim()
  if (!text) return ''
  const isEarrings = /earrings?/.test(String(productType || '').trim().toLowerCase())
  if (!isEarrings) return sanitizeGeneratedVideoPrompt(text, 760)
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !/TEXT PRODUCT DESCRIPTION LOCK/i.test(line))
    .filter((line) => !/^Subject:/i.test(line))
    .filter((line) => !/^Visual direction:/i.test(line))
    .filter((line) => !/camera presence|Chinese-speaking social-commerce expression style|calm confident expression|presenter|host-style|spokesperson|talking-head/i.test(line))
    .filter((line) => !/silver hoop earring|star-shaped dangles|drop earring|dangle earring/i.test(line))
  return sanitizeGeneratedVideoPrompt(lines.join('\n'), 760)
}

function buildStoryboardLockedSceneText(productType: CloneProductType, shot: ShotSpec) {
  const normalizedType = String(productType || '').trim().toLowerCase()
  if (/earrings?/.test(normalizedType)) return 'Extreme close-up of ear wearing the earring.'
  if (isWearableStoryboardShot(productType, shot)) return 'Tight wearable product crop with the product area as the visual center. Keep only the minimum body area needed to support the wearing relation.'
  return compactSceneText(
    [shot.visualDescription, shot.generationPrompt, shot.visualPrompt, shot.visual],
    'same real-world background category as the storyboard/reference shot',
  )
}

function buildStoryboardLockedActionText(productType: CloneProductType, actionDescription?: unknown) {
  const normalizedType = String(productType || '').trim().toLowerCase()
  const action = sanitizeGeneratedVideoPrompt(String(actionDescription || '').trim(), 220)
  if (/earrings?/.test(normalizedType)) {
    if (/\bfinger|touch|hand\b/i.test(action)) return 'Minimal finger interaction below the ear.'
    return 'Very subtle movement only.'
  }
  if (/ring|bracelet|necklace/.test(normalizedType)) {
    if (/\bfinger|touch|hand\b/i.test(action)) return 'Minimal product-supporting hand interaction only.'
    return 'Very subtle wearable-context movement only.'
  }
  return action || 'Natural product demonstration with believable movement.'
}

function buildStoryboardLockedProductFocusText(productType: CloneProductType) {
  const normalizedType = String(productType || '').trim().toLowerCase()
  if (/earrings?/.test(normalizedType)) {
    return 'Preserve shape, proportions, structure, connector relation, hanging direction, and ear attachment point. Keep the product close, sharp, and fully readable so small structural details remain clear. Avoid deformation or redesign.'
  }
  if (/ring|bracelet|necklace/.test(normalizedType)) {
    return 'Preserve shape, proportions, structure, attachment relation, and wearing scale. Keep the product close, sharp, and fully readable so structural details remain clear. The product must stay visually primary without becoming oversized or unnaturally large relative to the surrounding body anchor.'
  }
  return 'Keep the product clearly visible and structurally stable.'
}

function buildShotControlText(input: {
  productType: CloneProductType
  shot: ShotSpec
  isEnd: boolean
}) {
  const shotType = isWearableStoryboardShot(input.productType, input.shot) ? 'Product-led demonstration' : 'Product-led commercial frame'
  const framing = isWearableStoryboardShot(input.productType, input.shot)
      ? [
        'product is the visual center',
        'occupies 40% to 60% of the frame',
        'prefer a tighter crop when needed so the product reads larger and clearer than surrounding face or body context',
        'keep believable real-world scale relative to the wearing or holding body anchor',
        'do not oversize the product beyond normal wearing or handheld proportions',
        'always sharp and fully visible',
        'product details must remain crisp and immediately readable',
      ]
    : ['product remains clearly readable', 'product stays sharp and visually primary']
  const hierarchy = isWearableStoryboardShot(input.productType, input.shot) ? 'product > hands > body > face' : 'product > hands > body > background'
  const cameraMotion = sanitizeGeneratedVideoPrompt(String(input.shot.motion || input.shot.cameraMovement || 'static').trim(), 80) || 'static'
  return [
    '[SHOT CONTROL]',
    `Shot type: ${shotType}`,
    'Framing:',
    ...framing.map((item) => `- ${item}`),
    'Camera:',
    '- close-up or tighter if needed to keep the product dominant',
    `- ${cameraMotion}`,
    '- minimal movement only',
    '- no zoom-out that reduces product size or priority',
    `Hierarchy: ${hierarchy}`,
    input.isEnd ? '- ending frame must remain a direct continuation of the starting frame' : '',
  ]
    .filter(Boolean)
    .join('\n')
}

function buildFaceControlText(productType: CloneProductType, shot: ShotSpec) {
  const isEarringLike = looksLikeEarringStoryboardShot(productType, shot)
  const wearableLike = isWearableStoryboardShot(productType, shot)
  if (!wearableLike) return ''
  return [
    '[FACE CONTROL]',
    isEarringLike ? 'Do NOT show full face' : 'Do NOT use full face as the main subject',
    'No eye contact',
    isEarringLike
      ? 'Face must be cropped, off-center, secondary, or reduced to ear/jawline/neck support only'
      : 'Face must be cropped, off-center, secondary, or reduced to support context only',
    'Never let the face become the dominant visual area',
  ].join('\n')
}

function buildRestrictionsText(productType: CloneProductType, shot: ShotSpec) {
  const wearableLike = isWearableStoryboardShot(productType, shot)
  return [
    '[RESTRICTIONS]',
    'Do NOT infer unseen product parts',
    'Do NOT reconstruct hidden product structure',
    'Do NOT regenerate or redesign the product',
    wearableLike ? 'Do NOT shrink product visibility' : 'Do NOT reduce product readability',
    wearableLike ? 'Do NOT let the product become small, distant, soft, or detail-blurred' : 'Do NOT let the product become soft, distant, or detail-blurred',
    wearableLike ? 'Do NOT let the model dominate the frame' : 'Do NOT let any non-product element dominate the frame',
    'If the person conflicts with the product, adjust the person or crop, never the product',
  ].join('\n')
}

function buildOutputText() {
  return [
    '[OUTPUT]',
    'Natural TikTok commercial style',
    'No text, watermark, logo, subtitles, or UI overlay',
  ].join('\n')
}

function buildDirectProductReuseLockText(productType: CloneProductType, productDescription?: string) {
  const normalizedType = String(productType || 'general').trim().toLowerCase()
  const descriptionAnchor =
    normalizedType === 'earrings' ? '' : sanitizeGeneratedVideoPrompt(String(productDescription || '').trim(), 360)
  const typeAnchor =
    normalizedType === 'earrings'
      ? 'Earring visual anchor: preserve shape, proportions, structure, connector relation, hanging direction, and ear attachment point.'
      : 'Product visual anchor: preserve exact silhouette, component count, attachment points, holes, edges, material finish, color family, proportions, and real wearing/display scale.'
  return [
    'PRODUCT VISUAL ANCHOR LOCK:',
    typeAnchor,
    descriptionAnchor ? `Anchor facts: ${descriptionAnchor}.` : '',
    'Use the Product Canonical Source as the highest-priority visual reference; match these visible features consistently instead of inventing a new design.',
    'No redesign, no simplification, no beautified variant, no merged parts, no extra decoration, no missing parts.',
  ].join(' ')
}

function isModelPresentationShot(shot: ShotSpec) {
  const role = String(shot.role || shot.shotRole || shot.purpose || '').trim().toLowerCase()
  const shotType = String(shot.shotType || '').trim().toLowerCase()
  const haystack = [
    role,
    shotType,
    shot.framing,
    shot.visualPrompt,
    shot.visualDescription,
    shot.actionDescription,
    shot.cameraDescription,
    shot.productFocus,
    shot.scriptText,
  ]
    .map((item) => String(item || '').trim().toLowerCase())
    .join('\n')
  if (
    /\bfull face\b|\bface-centered\b|\bportrait\b|\bhalf-body\b|\bupper body\b|\bmodel wearing\b|\bpresenter\b|\bpresenting to camera\b|\bwearing scene\b/.test(
      haystack,
    )
  ) {
    return true
  }
  return role === 'model_scene' || shotType === 'model_demo'
}

function buildCrossShotInstanceLock(shot: ShotSpec, modelPresentationShot: boolean) {
  return [
    'SILENT VISUAL COMMERCIAL.',
    modelPresentationShot ? 'No dialogue or presenter delivery. Keep the frame product-led.' : 'No face, no dialogue.',
    `STRICT PRODUCT LOCK: shot ${shot.index + 1} uses the same product instance and same model identity.`,
    'Do not reconstruct or reinterpret the scene.',
  ].join('\n')
}

function compactSceneText(items: Array<unknown>, fallback: string) {
  const text = items
    .map((item) => String(item || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('. ')
  return sanitizeGeneratedVideoPrompt(text || fallback, 520)
}

export function buildFrameSceneAtmosphereText(shot: ShotSpec) {
  const scene = shot.sceneDescription || {}
  const explicitScene = compactSceneText(
    [scene.location, scene.background, scene.lighting, scene.style],
    '',
  )
  const inferredScene = explicitScene || compactSceneText(
    [shot.visualDescription, shot.generationPrompt, shot.visualPrompt, shot.visual],
    'same real-world background category as the storyboard/reference shot',
  )
  return [
    'FRAME SCENE ATMOSPHERE LOCK:',
    `Preserve original storyboard/reference scene: ${inferredScene}.`,
    'Use a real indoor/lifestyle environment with visible background depth, soft natural lighting, subtle background blur, warm or neutral ambient color, natural skin reflection, soft shadows, and slight imperfection realism.',
    'Keep same scene category, lighting family, camera distance, and composition intent; not a plain white background, blank studio void, catalog cutout, or seamless backdrop.',
  ].join(' ')
}

function buildCompactFrameReferenceLockText(productType: CloneProductType) {
  const normalizedType = String(productType || '').trim().toLowerCase()
  if (/earrings?/.test(normalizedType)) {
    return [
      'REFERENCE IMAGE PRIORITY:',
      'Use the provided reference image as primary visual source.',
      'Preserve product shape, proportions, and structure.',
      'Avoid deformation or redesign.',
      'Do not rebuild the product from text.',
    ].join(' ')
  }
  return 'REFERENCE IMAGE LOCK (CRITICAL): product reference image is the only valid product identity source; directly preserve it, no text-based recreation or lookalike replacement.'
}

function buildCompactHumanPriorityRuleText() {
  return 'HUMAN PRIORITY RULE: adjust human pose, hand, ear, neck, or framing to fit the product; never reshape or restyle the product.'
}

function buildCompactFrameContinuityText(input: { isEnd: boolean; shotIndex: number }) {
  return input.isEnd
    ? 'FRAME CONTINUITY LOCK: ending keyframe continues the provided start frame with same product, model, scene, lighting, background depth, and natural shadows. Do not reconstruct, reinterpret, or rerender the scene.'
    : `FRAME CONTINUITY LOCK: shot ${input.shotIndex + 1} start frame locks the base product, model, scene, background depth, natural shadows, and composition. Treat the image as final visual truth, not a scene to recreate.`
}

function buildStoryboardAngleLockText(shot: ShotSpec, input: { isEnd: boolean }) {
  const cameraText = sanitizeGeneratedVideoPrompt(
    String(shot.cameraDescription || shot.cameraMovement || shot.motion || '').trim(),
    220,
  ) || 'follow the storyboard shot camera direction exactly'
  return [
    'STORYBOARD ANGLE LOCK:',
    input.isEnd
      ? 'Image 3 defines the required continuation angle, crop, framing distance, and composition progression for this ending frame.'
      : 'Image 3 defines the required storyboard angle, crop, framing distance, and composition for this shot.',
    `Camera direction anchor: ${cameraText}.`,
    'Keep the same viewing side, same product-facing direction, same ear/hand/body relation, and same composition intent as the storyboard shot.',
    'Do not invent a new angle, reverse the side, reveal hidden structure, rotate the product, or switch to a different framing logic.',
  ].join(' ')
}

function buildStoryboardSceneAuthorityText(shot: ShotSpec, input: { isEnd: boolean }) {
  const sceneAnchor = compactSceneText(
    [shot.visualDescription, shot.generationPrompt, shot.visualPrompt, shot.visual, shot.cameraDescription],
    'follow the storyboard scene and composition only',
  )
  return [
    'STORYBOARD SCENE AUTHORITY:',
    input.isEnd
      ? 'Use the storyboard continuity image only as the target continuation of scene, angle, crop, and composition.'
      : 'Use the storyboard shot image only as the target source of scene, angle, crop, and composition.',
    `Scene and composition anchor: ${sceneAnchor}.`,
    'The storyboard image may define scene mood, camera distance, crop, hand placement, and pose composition only.',
    'It must not redefine who the model is, and it must not redefine product structure, material, or accessory details.',
  ].join(' ')
}

function buildStoryboardFaceCropLockText(productType: CloneProductType, shot: ShotSpec) {
  const isEarringLike = looksLikeEarringStoryboardShot(productType, shot)
  const wearableLike = isWearableStoryboardShot(productType, shot)
  const modelPresentationShot = isModelPresentationShot(shot)
  if (isEarringLike) {
    return [
      'FRAMING PRIORITY - PRODUCT FIRST:',
      'The product must be the visual center and dominant subject.',
      'The human face must NOT be the focal point.',
      'FACE VISIBILITY CONTROL:',
      'Do NOT reveal the full face.',
      'Only allow partial face, cropped face, tight side profile, or ear/jawline/neck crop.',
      'Keep the eyes out of frame whenever possible.',
      'Avoid full frontal beauty portrait composition, avoid eye contact with the camera, and avoid face occupying center frame.',
      'COMPOSITION LOCK:',
      'The product must occupy the primary focus area, center or rule-of-thirds dominant zone.',
      'The face must stay off-center, partially cropped, or secondary in depth.',
      'JEWELRY PRESENTATION RULE:',
      'Focus on ear, neck, and hand area.',
      'Face is only supporting structure, not the subject.',
      'The product must be larger, clearer, and more visually dominant than facial features.',
    ].join(' ')
  }
  if (wearableLike) {
    return [
      'FRAMING PRIORITY - PRODUCT FIRST:',
      'Do NOT use full face, face-centered framing, or face-dominant composition.',
      'Only allow partial face, side crop, ear-jawline-neck crop, or hand-product crop when human context is necessary.',
      'The product must stay larger, sharper, and more centered than surrounding body or facial features.',
      'Adjust the human pose or crop to fit the product. Never reshape the product to fit the human.',
    ].join(' ')
  }
  if (modelPresentationShot) {
    return 'FRAMING PRIORITY - PRODUCT FIRST: avoid full-face centered portrait framing; prefer partial face, side-angle crop, or off-center face placement so product demonstration remains primary.'
  }
  return 'FACE CROP LOCK: keep the human head out of frame whenever possible.'
}

function hasNoPersonStoryboardSignal(shot?: ShotSpec) {
  const haystack = [
    shot?.visualPrompt,
    shot?.visualDescription,
    shot?.actionDescription,
    shot?.cameraDescription,
    shot?.productFocus,
    shot?.materialNeed,
    shot?.scriptText,
    shot?.onScreenText,
    shot?.narrationText,
    shot?.thumbnailPath,
  ]
    .map((item) => String(item || '').trim().toLowerCase())
    .join('\n')
  if (!haystack) return false
  const handOnlySignal =
    /\bhand only\b|\bhands only\b|\bfingers only\b|\bclose-up of fingers\b|\bcloseup of fingers\b|\btight close-up of fingers\b|\bhand-held product display only\b|\bhand held product display only\b|\bstatic hand-held product display only\b/.test(
      haystack,
    ) && !/\bear\b|\bearlobe\b|\bneck\b|\bclavicle\b|\bjawline\b|\bface\b|\bmodel\b|\bperson\b|\bskin\b|\bwrist\b/.test(haystack)
  return /\bno person\b|\bno model\b|\bproduct only\b|\bproduct-only\b|\btabletop\b|\bflat lay\b|\bflat-lay\b|\bisolated\b|\bwhite background\b|\bpure white background\b|\bpackaging only\b|\bno face\b|\bno ear\b|\bno neck\b|\bno body\b/.test(
    haystack,
  ) || handOnlySignal
}

const STORYBOARD_NO_HUMAN_RULE =
  '- NO HUMAN ADDITIONS: If Image 1 or Image 2 is product-only, no-model, no-person, tabletop, flat-lay, isolated, or packaging-only, do NOT add any hands, fingers, arms, human limbs, or human interaction. Do NOT invent hand gestures, hand posing, or hand actions.'
const STORYBOARD_HUMAN_SUPPORT_RULE =
  '- HUMAN SUPPORT RULE: Only keep human context when it is already required by the reference composition. Never add extra hands, fingers, arms, or human gestures that are not needed to preserve the original product presentation structure.'

function storyboardPromptKind(mode: StoryboardReferenceMode): ClonePromptKind {
  return mode === 'product_closeup' ? 'storyboard_product' : 'storyboard_model'
}

/** Built-in storyboard image template, shown in prompt management as the default version. */
export function getDefaultStoryboardPromptTemplate(mode: StoryboardReferenceMode) {
  return composeStoryboardFrameTransferTemplate(mode, '{{humanSupportRule}}')
}

function buildStoryboardFrameTransferTemplate(mode: StoryboardReferenceMode, shot?: ShotSpec, productType?: CloneProductType) {
  // A user-managed template (scoped to this category, else to all categories) replaces the built-in one.
  const template = getActiveClonePromptTemplate(storyboardPromptKind(mode), productType) ?? getDefaultStoryboardPromptTemplate(mode)
  const filled = fillClonePromptTemplate(template, {
    humanSupportRule: hasNoPersonStoryboardSignal(shot) ? STORYBOARD_NO_HUMAN_RULE : STORYBOARD_HUMAN_SUPPORT_RULE,
    productName: cloneProductDisplayName(productType),
  }).trim()
  // Appended after the (possibly user-edited) template so every template follows the analysed reference look.
  const referenceLook = shot ? buildReferenceLookText(shot) : ''
  return referenceLook ? `${filled}\n\nReference shot look (keep it): ${referenceLook}.` : filled
}

function composeStoryboardFrameTransferTemplate(mode: StoryboardReferenceMode, humanSupportRule: string) {
  const intro =
    mode === 'product_closeup'
      ? [
        'Look at these two reference images and combine them faithfully.',
        '',
        'Image 1 is our product structure and presentation reference.',
        'Image 2 is the reference video frame: it defines the composition, scene, lighting and overall look.',
        '',
        'I need you to place the product presentation from Image 1 into the scene of Image 2, so the result looks like a frame from the same video as Image 2.',
      ]
      : [
        'Look at these two reference images and combine them faithfully.',
        '',
        'Image 1 is our base model and product reference (identity look reference).',
        'Image 2 is the reference video frame: it defines the composition, scene, lighting and overall look.',
        '',
        'I need you to place the model and product from Image 1 into the scene of Image 2, so the result looks like a frame from the same video as Image 2.',
      ]
  const fidelityBlock =
    mode === 'product_closeup'
      ? [
        '2. PRESENTATION STRUCTURE:',
        'Keep the product fully consistent with Image 1, including its visible structure, material, color, finish, proportions, and defining details.',
        humanSupportRule,
        '- SCENE INTEGRATION: Place that same product naturally into the environment, composition, and atmosphere of Image 2 so the final result reads as the same shot as Image 2.',
        '- BODY CONTEXT: If human context is needed, preserve only the minimum local body-part relation required by Image 2 to present the product naturally, such as hand placement or ear/neck/hand relation. Do not infer or recreate a specific person identity from Image 1.',
        '- CLOTHING: Only preserve clothing or accessory context when it is visible and necessary for the Image 2 scene composition. Ignore unrelated fashion details that do not help the product sit naturally in the scene.',
        '- POSTURE AND CROP: Follow the crop, framing tightness, and close-up storytelling intent needed to integrate the product into Image 2 while keeping the product itself visually identical to Image 1.',
      ]
      : [
        '2. MODEL & CLOTHING FIDELITY:',
        "Identify the model in Image 1. Keep the model's appearance clearly consistent with Image 1.",
        '- CLOTHING: Replicate the same clothing from Image 1, including its style, fabric texture, and color scheme. Completely IGNORE the clothing styles, colors, or outfits worn by any person in Image 2. Do not let the fashion from Image 2 influence the final output.',
        '- POSTURE: Keep the same presentation posture, skin tone, and the same faceless or cropped perspective on the specific body part as shown in Image 1.',
      ]
  return [
    ...intro,
    '',
    'Strict Requirements:',
    '1. PRODUCT: Identify the product in Image 1. Keep its design, colors, and original material textures fully consistent with Image 1. Do not let the environment or colors from Image 2 bleed into or contaminate the product. No product redesign or restyling is allowed.',
    '',
    ...fidelityBlock,
    '',
    '3. SCENE AND LIGHT MATCH: Replace the plain studio background of Image 1 with the background surface, setting, framing, light direction, contrast, color tone and depth of field of Image 2. Match the polish level of Image 2: if Image 2 is a casual home video, keep it casual; if Image 2 is a premium close-up with a dark or textured backdrop and directional light, keep that premium look.',
    '',
    '4. TEXT AND LOGO REMOVAL:',
    'Completely ignore, erase, and remove any text, brand logos, watermarks, alphabets, or signages present in Image 2. Do not replicate any words or graphic logos from the background scene. Replace those areas with plain, natural background textures that match the nearby surfaces in Image 2.',
    '',
    'Style: Photorealistic, matching the look of Image 2. Product materials render true to life: real texture, real edges and real highlights that sit on the material surface. No CGI or 3D-render look, no fantasy glow, no starburst or lens-flare effects. Single panel only, no sketches, no animation.',
  ].join('\n').trim()
}

function hasPackagingStoryboardSignal(shot: ShotSpec) {
  const shotType = String(shot.shotType || '').trim().toLowerCase()
  if (shotType === 'packaging') return true
  const haystack = [
    shot.visualPrompt,
    shot.visualDescription,
    shot.actionDescription,
    shot.cameraDescription,
    shot.productFocus,
    shot.materialNeed,
    shot.scriptText,
    shot.onScreenText,
    shot.narrationText,
  ]
    .map((item) => String(item || '').trim().toLowerCase())
    .join('\n')
  return /\bpackaging\b|\bbox\b|\bbottle\b|\btube\b|\bjar\b|\bpackage\b|\blabel\b|\bproduct \+ packaging\b/.test(haystack)
}

function hasLifestyleInteractionStoryboardSignal(productType: CloneProductType, shot: ShotSpec) {
  if (isWearableStoryboardShot(productType, shot)) return true
  const haystack = [
    shot.visualPrompt,
    shot.visualDescription,
    shot.actionDescription,
    shot.cameraDescription,
    shot.productFocus,
    shot.materialNeed,
    shot.scriptText,
    shot.onScreenText,
    shot.narrationText,
  ]
    .map((item) => String(item || '').trim().toLowerCase())
    .join('\n')
  return /\bholding\b|\bwearing\b|\bworn\b|\bpresenting\b|\bshowing\b|\bhand interaction\b|\bhand-held\b|\busage\b|\bdemo\b/.test(
    haystack,
  )
}

export function resolveStoryboardImageTemplateType(input: {
  productType: CloneProductType
  shot: ShotSpec
  explicitTemplateType?: StoryboardImageTemplateType
}): StoryboardImageTemplateType {
  const explicit = String(input.explicitTemplateType || '').trim()
  if (
    explicit === 'general' ||
    explicit === 'jewelry' ||
    explicit === 'ecommerce_packaging' ||
    explicit === 'lifestyle_interaction'
  ) {
    return explicit
  }
  const normalizedType = String(input.productType || '').trim().toLowerCase()
  if (isJewelryProductType(normalizedType)) return 'jewelry'
  if (hasPackagingStoryboardSignal(input.shot)) return 'ecommerce_packaging'
  if (hasLifestyleInteractionStoryboardSignal(input.productType, input.shot)) return 'lifestyle_interaction'
  return 'general'
}

export function buildGptFramePrompt(input: {
  shot: ShotSpec
  productType: CloneProductType
  modelPack?: ModelIdentityPack
  productPoints?: string
  productDescription?: string
  which: 'start' | 'end'
  compiledPrompt?: string
  explicitTemplateType?: StoryboardImageTemplateType
  /** 实际传给出图模型的参考图各是第几张（见 storyboardReferences.ts resolveStoryboardSceneFitRefPlan）；不传就不写图序说明 */
  referenceRoles?: StoryboardFrameReferenceRoles
}) {
  const referenceMode: StoryboardReferenceMode =
    input.shot.storyboardReferenceMode === 'product_closeup' || input.shot.storyboardReferenceMode === 'model_presentation'
      ? input.shot.storyboardReferenceMode
      : resolveStoryboardReferenceMode({
          productType: input.productType,
          shot: input.shot,
          explicitTemplateType: input.explicitTemplateType,
        })
  // 模板（可能是用户在提示词管理里改过的）放最前面；后面追加：图序说明、这一镜具体拍什么、商品要点。
  // 首尾帧共用同一段（不按 which 区分），compiledPrompt 是给视频用的长约束，不拼进出图提示词。
  return [
    buildStoryboardFrameTransferTemplate(referenceMode, input.shot, input.productType),
    buildStoryboardFrameReferenceRoleText(referenceMode, input.referenceRoles),
    buildStoryboardShotContentText(input.shot),
    buildStoryboardProductFactsText(input.productDescription, input.productPoints),
    // 单独一段：商品要点只留前 420 字，大小写在最后会被截掉
    productSizeRule({ kind: sizeKindOf(input.productType), place: 'any', text: sizeTextOf(input.productDescription) }),
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** 实际传给出图模型的参考图图序：Image N 从 1 开始；没有的角色不写 */
export type StoryboardFrameReferenceRoles = {
  identity?: number
  scene?: number
  product?: number
  total: number
}

function compactFramePromptText(value: unknown, maxLength: number) {
  const text = keepEnglishLikeText(value, '').replace(/^[\s.;,]+|[\s.;,]+$/g, '').trim()
  if (!text) return ''
  if (text.length <= maxLength) return text
  const cut = text.slice(0, maxLength)
  const lastStop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '), cut.lastIndexOf(', '))
  return (lastStop > maxLength * 0.5 ? cut.slice(0, lastStop) : cut).trim()
}

/**
 * 图序说明：模板写死 Image 1 / Image 2，模特展示时商品权威图是第 3 张，要说清楚；
 * 场景帧缺失等情况下图序变了，也以这里为准。
 */
export function buildStoryboardFrameReferenceRoleText(mode: StoryboardReferenceMode, roles?: StoryboardFrameReferenceRoles) {
  if (!roles || !roles.total) return ''
  const lines: string[] = [`Attached reference images (${roles.total} in total, in this order):`]
  if (roles.identity) lines.push(`- Image ${roles.identity}: the model identity sheet. Use it only for the person, face, skin tone, hair and outfit.`)
  if (roles.scene) lines.push(`- Image ${roles.scene}: the reference video frame. Copy its composition, camera angle, scene, lighting and the way the product is shown.`)
  if (roles.product) {
    lines.push(
      mode === 'model_presentation'
        ? `- Image ${roles.product}: the authoritative product photo. The product in the result must match Image ${roles.product} exactly (shape, color, material, parts, real-world size). If the product on the model in Image ${roles.identity ?? 1} differs from Image ${roles.product}, follow Image ${roles.product}.`
        : `- Image ${roles.product}: the authoritative product photo. The product in the result must match it exactly (shape, color, material, parts, real-world size).`,
    )
  }
  if (!roles.scene) lines.push('- No reference video frame is attached: keep a natural, simple real-life scene that fits the shot description below.')
  lines.push('If an instruction above refers to an image number that is not listed here, use this list instead. Never show more than one copy of the product unless the reference frame does.')
  return lines.join('\n')
}

/** 这一镜具体拍什么（精简后）：以前出图提示词完全没用到分镜内容 */
export function buildStoryboardShotContentText(shot: ShotSpec) {
  const lines = [
    ['Scene', compactFramePromptText(shot.visualDescription || shot.visualPrompt, 220)],
    ['Action', compactFramePromptText(shot.actionDescription || shot.action, 160)],
    ['Product focus', compactFramePromptText(shot.productFocus, 140)],
    ['Camera', compactFramePromptText(shot.cameraDescription, 120)],
  ]
    .filter(([, value]) => Boolean(value))
    .map(([label, value]) => `- ${label}: ${value}.`)
  if (!lines.length) return ''
  return ['This shot (a still frame, nobody is talking):', ...lines].join('\n')
}

export const sizeTextOf = (description?: string) => String(description || '').match(/Size\/scale:\s*([^\n]+)/i)?.[1] || String(description || '')

/** 商品要点（精简后）：来自绑定商品的分析，告诉模型哪些结构不能改 */
export function buildStoryboardProductFactsText(productDescription?: string, productPoints?: string) {
  const facts = compactFramePromptText(String(productDescription || '').replace(/\n+/g, ' '), 420)
  const points = compactFramePromptText(productPoints, 160)
  if (!facts && !points) return ''
  return ['Product facts (do not change them):', facts ? `- ${facts}` : '', points ? `- Selling point to show: ${points}.` : '']
    .filter(Boolean)
    .join('\n')
}
export async function generateModelIdentityPackImages(input: {
  credentials: ModelCredentials
  outDir: string
  productType: CloneProductType
  productPoints?: string
  modelProfileOptions?: ModelProfileOptions
  productReferenceImagePaths: string[]
  modelReferenceImagePaths?: string[]
  promptMode?: 'identity_grid' | 'model_library'
  onImageGenerated?: (filePath: string, index: number) => Promise<void> | void
}) {
  const profile = mergeModelIdentityProfile(input.productType, input.modelProfileOptions)
  const prompt =
    input.promptMode === 'model_library'
      ? buildModelLibraryPrompt({
          productType: input.productType,
          productPoints: input.productPoints,
          profile,
          hasModelReference: Boolean((input.modelReferenceImagePaths ?? []).length),
        })
      : buildIdentityPackPrompt({
          productType: input.productType,
          productPoints: input.productPoints,
          profile,
          hasModelReference: Boolean((input.modelReferenceImagePaths ?? []).length),
        })
  const request: GenerateImageInput = {
    credentials: input.credentials,
    prompt,
    imagePaths:
      input.promptMode === 'model_library'
        ? [...(input.modelReferenceImagePaths ?? [])]
        : [...input.productReferenceImagePaths, ...(input.modelReferenceImagePaths ?? [])],
    outDir: input.outDir,
    filePrefix: 'model_identity_grid',
  }
  const own = await generateOwnImage(request)
  if (own) {
    await input.onImageGenerated?.(own.path, 0)
    return { profile, imagePaths: [own.path], model: own.model }
  }
  if (
    canUseMockGeneration(input.credentials) &&
    !String(resolveApifoxHubCredentials(input.credentials, 'image')?.apiKey ?? '').trim() &&
    !String(input.credentials.openaiApiKey ?? '').trim() &&
    !String(input.credentials.klingApiKey ?? '').trim() &&
    !String(input.credentials.grsaiApiKey ?? '').trim()
  ) {
    const path = await buildMockImageFromReference({
      credentials: input.credentials,
      prompt: 'mock model identity 3x3 contact sheet',
      imagePaths: input.productReferenceImagePaths,
      outDir: input.outDir,
      filePrefix: 'model_identity_grid',
    })
    const imagePaths = [path]
    await input.onImageGenerated?.(path, 0)
    return { profile, imagePaths, model: 'mock-image' }
  }
  const path = await generateProviderImage(request)
  const imagePaths = [path]
  await input.onImageGenerated?.(path, 0)
  const provider = imageProvider(input.credentials)
  const model = provider === 'kling' ? klingImageModel(input.credentials) : provider === 'grsai' ? grsImageModel(input.credentials) : imageModel(input.credentials)
  return { profile, imagePaths, model }
}

export async function generateGptShotFrameImage(input: {
  credentials: ModelCredentials
  prompt: string
  negativePrompt?: string
  outDir: string
  filePrefix: string
  imagePaths: string[]
  uploadFileNames?: string[]
  uploadKeyPrefixes?: string[]
  normalizeOutput?: 'vertical_9_16' | 'preserve'
  outputSize?: string
}) {
  const own = await generateOwnImage(input)
  if (own) return own.path
  if (
    canUseMockGeneration(input.credentials) &&
    !String(resolveApifoxHubCredentials(input.credentials, 'image')?.apiKey ?? '').trim() &&
    !String(input.credentials.openaiApiKey ?? '').trim() &&
    !String(input.credentials.klingApiKey ?? '').trim() &&
    !String(input.credentials.grsaiApiKey ?? '').trim()
  ) {
    return await buildMockImageFromReference(input)
  }
  return await generateProviderImage(input)
}

export async function generateScopedGptShotFrameImage(input: {
  credentials: ModelCredentials
  prompt: string
  negativePrompt?: string
  outDir: string
  filePrefix: string
  imagePaths: string[]
  uploadFileNames?: string[]
  uploadKeyPrefixes?: string[]
  normalizeOutput?: 'vertical_9_16' | 'preserve'
  outputSize?: string
  providerScope?: GenerateImageProviderScope
}) {
  const refs = input.imagePaths.filter(Boolean)
  // 实况图替换只用前两张（场景 + 商品），缺图照旧由后面报错
  const own =
    input.providerScope !== 'live_photo_replace' ? await generateOwnImage(input) : refs.length >= 2 ? await generateOwnImage({ ...input, imagePaths: refs.slice(0, 2) }) : null
  if (own) return own.path
  if (
    canUseMockGeneration(input.credentials) &&
    !String(resolveApifoxHubCredentials(input.credentials, 'image')?.apiKey ?? '').trim() &&
    !String(input.credentials.openaiApiKey ?? '').trim() &&
    !String(input.credentials.klingApiKey ?? '').trim() &&
    !String(input.credentials.grsaiApiKey ?? '').trim()
  ) {
    return await buildMockImageFromReference(input)
  }
  return await generateProviderImageWithScope(input)
}
