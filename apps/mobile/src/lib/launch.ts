/**
 * 手机 App 的一键上新：
 * - 新建、进度、挑图都在**服务器引擎**上跑（和网页版一样，电脑关着也能用；视频只能用图生视频）。
 * - 发布计划（自动发的视频和商品）在**电脑**上排队：看计划、全部暂停、恢复账号经「电脑代办」转给电脑。
 * 结果里的图片是引擎里的路径：请引擎传到云端后用签名链接显示。
 */
import { reactive } from 'vue'
import { cloudFileRef } from '@shared/cloud/relay'
import type { LaunchCreateInput, LaunchJob, LaunchJobStatus } from '@shared/productLaunch'
import type { LaunchPublishPlan } from '@shared/productLaunchPublish'
import { cloud } from './session'
import { fileLink } from './fileLinks'

export type LaunchJobView = LaunchJob & { status: LaunchJobStatus }

const engine = <T>(method: string, ...args: unknown[]) => cloud.relay.call<T>('productLaunch', method, args, 'server')
const desktop = <T>(method: string, ...args: unknown[]) => cloud.relay.call<T>('productLaunch', method, args)

export const launchApi = {
  list: () => engine<LaunchJobView[]>('list'),
  get: (id: string) => engine<LaunchJobView | null>('get', id),
  create: (input: LaunchCreateInput) => engine<LaunchJobView>('create', input),
  pick: (input: { jobId: string; itemId: string; video?: string[]; long?: string[] }) => engine<LaunchJobView | null>('pick', input),
  retry: (input: { jobId: string; itemId: string; stage: string }) => engine<LaunchJobView | null>('retry', input),
  plan: () => desktop<LaunchPublishPlan>('publishPlan'),
  setPaused: (paused: boolean) => desktop<unknown>('setPublishPaused', { paused }),
  resumeAccount: (uid: string) => desktop<LaunchPublishPlan>('resumeAccount', { uid }),
  desktopOnline: async () => Boolean((await cloud.relay.status().catch(() => null))?.online),
}

/** 手机上选的云端图片 → 引擎认得的 cloudfile 引用 */
export const launchImageRef = (fileId: string, name = 'product.jpg') => cloudFileRef(fileId, name)

/** 引擎里的图片路径 → 显示用的链接（第一次返回空，拿到后自动刷新；同一路径只请求一次） */
const urls = reactive<Record<string, string>>({})
const asked = new Set<string>()
export function engineImage(path: string | undefined, width = 240) {
  if (!path) return ''
  const key = `${path}|${width}`
  if (urls[key]) return urls[key]
  if (!asked.has(key)) {
    asked.add(key)
    void cloud.relay
      .call<{ fileId: string }>('media', 'publish', [{ path, width }], 'server')
      .then(async (published) => {
        urls[key] = await fileLink(published.fileId)
      })
      .catch(() => asked.delete(key))
  }
  return ''
}
