/**
 * 发布接口（服务器对接）：别的系统（如 lumee 商城后台）用 API Key 把云端视频交给电脑端发布中心，
 * 由电脑上配置的 GeeLark 云手机发到 TikTok / Instagram / YouTube / Facebook。
 *
 * 只是电脑代办的一层窄包装：只用发布中心的「账号列表 / 从云端文件建草稿 / 提交 / 刷新」，视频只能是这个账号的云端文件
 * （不能让电脑读本机任意路径），账号只能是 GeeLark 云手机（CreatOK 发布要关联 TikTok Shop 商品，外部系统没有）。
 * 定时由 GeeLark 执行：提交时电脑要在线，到点发布时不需要。
 */
import { cloudFileRef } from '../../../src/shared/cloud/relay'
import { isGeelarkAccount } from '../../../src/shared/geelark'
import { CloudError, badRequest } from './security'
import type { RelayService } from './relay'

const NS = 'tiktokPublisher'
export const PUBLISH_MAX_TEXT = 2200
export const PUBLISH_MAX_IDS = 50

export type PublishAccount = { uid: string; name: string; platform: string; group?: string }
export type PublishPost = { id: string; state: string; error?: string; link?: string; scheduleAt?: string }

function toPost(task: any): PublishPost {
  return {
    id: String(task.id),
    state: String(task.state),
    ...(task.error?.message ? { error: String(task.error.message).slice(0, 500) } : {}),
    ...(task.geelarkShareLink ? { link: String(task.geelarkShareLink) } : {}),
    ...(task.scheduleAt ? { scheduleAt: String(task.scheduleAt) } : {}),
  }
}

export function createPublishApi(relay: RelayService) {
  const run = async <T>(userId: string, method: string, args: unknown[]): Promise<T> => ((await relay.call(userId, { ns: NS, method, args })) as { result: T }).result

  return {
    /** 电脑是否在线，以及可以发布的云手机账号；电脑不在线时账号列表为空 */
    async accounts(userId: string): Promise<{ online: boolean; accounts: PublishAccount[] }> {
      if (!relay.online(userId).online) return { online: false, accounts: [] }
      const list = await run<any[]>(userId, 'connections', []).catch((error: any) => {
        // 没配置发布中心：当成没有账号，不当成错误
        if (/not configured/i.test(String(error?.message))) return []
        throw error
      })
      return {
        online: true,
        accounts: (Array.isArray(list) ? list : [])
          .filter((a) => isGeelarkAccount(String(a?.uid || '')))
          .map((a) => ({ uid: String(a.uid), name: String(a.name || a.uid), platform: String(a.platform || 'tiktok'), ...(a.group ? { group: String(a.group) } : {}) })),
      }
    },

    /** 把一个云端视频交给电脑：建草稿并立即提交给 GeeLark（scheduleAt 为空 = 马上发） */
    async create(userId: string, body: any): Promise<{ post: PublishPost }> {
      const fileId = String(body?.fileId || '')
      const accountUid = String(body?.accountUid || '')
      const caption = String(body?.caption || '').trim()
      const scheduleAt = body?.scheduleAt ? new Date(String(body.scheduleAt)) : null
      if (!/^[A-Za-z0-9_-]{1,120}$/.test(fileId)) throw badRequest('fileId 不合法')
      if (!isGeelarkAccount(accountUid) || accountUid.length > 200) throw badRequest('只能发布到 GeeLark 云手机账号')
      if (!caption) throw badRequest('请填写文案')
      if (caption.length > PUBLISH_MAX_TEXT) throw badRequest(`文案最多 ${PUBLISH_MAX_TEXT} 字`)
      if (scheduleAt && Number.isNaN(scheduleAt.getTime())) throw badRequest('scheduleAt 不合法')
      if (scheduleAt && scheduleAt.getTime() > Date.now() + 90 * 24 * 3600_000) throw badRequest('最多提前 90 天定时')
      // 定时太近（GeeLark 要提前至少 2 分钟）就马上发
      const at = scheduleAt && scheduleAt.getTime() > Date.now() + 3 * 60_000 ? scheduleAt.toISOString() : undefined
      const name = String(body?.fileName || 'video.mp4')
      const [draft] = await run<any[]>(userId, 'createDraftsFromPaths', [{
        paths: [cloudFileRef(fileId, name)],
        defaults: { connectionUid: accountUid, videoTitle: caption, ...(at ? { scheduleAt: at } : {}), aiGenerated: true, sourceRef: String(body?.sourceRef || '').slice(0, 120) || undefined },
      }])
      if (!draft?.id) throw new CloudError('RELAY_FAILED', '电脑端没有建好发布草稿', 502)
      const [submitted] = await run<any[]>(userId, 'submit', [[draft.id]])
      return { post: toPost(submitted ?? draft) }
    },

    /** 查发布状态（先让电脑向 GeeLark 刷新一次） */
    async list(userId: string, ids: string[]): Promise<{ online: boolean; posts: PublishPost[] }> {
      const wanted = new Set(ids.map((id) => id.trim()).filter(Boolean).slice(0, PUBLISH_MAX_IDS))
      if (!wanted.size) return { online: relay.online(userId).online, posts: [] }
      if (!relay.online(userId).online) return { online: false, posts: [] }
      const tasks = await run<any[]>(userId, 'refresh', [])
      return { online: true, posts: (Array.isArray(tasks) ? tasks : []).filter((t) => wanted.has(String(t?.id))).map(toPost) }
    },
  }
}
