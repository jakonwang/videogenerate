import { assertGmvOnDuty } from './hostBridge'
import { gmvMaxMcpClient } from './mcpClient'
import { text } from './responseParsing'
import { gmvMaxRepo } from './sqlite'
import { isExplicitRejection } from './statusUpdateTool'

/**
 * 达人发来的授权码（Spark Code）填到店铺的广告账户：等于在 TikTok 广告后台用「授权码」添加这条视频。
 * 工具名、参数按官方文档核对过（2026-12）：tt_video_authorize_apply、tt_video_info_get，都只要 advertiser_id + auth_code。
 * 只做授权，不改预算，也不新建广告。
 */
const APPLY = 'tt_video_authorize_apply'
const INFO = 'tt_video_info_get'

export type SparkApplied = { advertiserId: string; itemId?: string; endAt?: number }

const infoOf = (data: any) => {
  const root = data?.data && typeof data.data === 'object' ? data.data : data
  const itemId = text(root?.item_info?.item_id) || undefined
  // 平台给的是 UTC：2017-01-01 00:00:00
  const end = Date.parse(`${text(root?.auth_info?.auth_end_time).replace(' ', 'T')}Z`)
  return { itemId, endAt: Number.isFinite(end) ? end : undefined }
}

/** 店铺在用的广告账户：重复授权过的会有好几条绑定，选连着的、在投计划最多的 */
function bindingOf(storeId: string) {
  const connected = new Set(gmvMaxRepo.listConnections().filter((item) => item.state === 'connected').map((item) => item.id))
  const running = new Map<string, number>()
  for (const item of gmvMaxRepo.listCampaigns()) if (item.operationStatus === 'ENABLE') running.set(item.bindingId, (running.get(item.bindingId) || 0) + 1)
  return gmvMaxRepo.listBindings()
    .filter((item) => item.active && item.storeId === storeId && item.advertiserId && connected.has(item.connectionId))
    .sort((a, b) => (running.get(b.id) || 0) - (running.get(a.id) || 0) || b.updatedAt - a.updatedAt)[0]
}

export async function applySparkCode(input: { storeId: string; code: string }): Promise<SparkApplied> {
  const storeId = text(input?.storeId)
  const code = text(input?.code)
  if (!storeId || !code) throw new Error('CREATOR_HUB_SPARK_UNKNOWN')
  const binding = bindingOf(storeId)
  if (!binding) throw new Error('CREATOR_HUB_SPARK_NO_ADS')
  await assertGmvOnDuty()
  const runtime = await gmvMaxMcpClient.connect(binding.connectionId, false)
  if (!runtime.toolSchemas?.[APPLY]) throw new Error('CREATOR_HUB_SPARK_NO_TOOL')
  // 官方要求把 + 写成 %2B，不然会说码无效；万一这条通道不认，再按原样试一次
  const forms = [...new Set([code.replace(/\+/g, '%2B'), code])]
  const read = async (auth_code: string) => infoOf((await gmvMaxMcpClient.call(binding.connectionId, INFO, { advertiser_id: binding.advertiserId, auth_code })).data)
  let refused: unknown
  for (const auth_code of forms) {
    try {
      await gmvMaxMcpClient.call(binding.connectionId, APPLY, { advertiser_id: binding.advertiserId, auth_code })
    } catch (error) {
      // 超时、断线：不知道成没成，不换写法重发
      if (!isExplicitRejection(error)) throw error
      refused ||= error
      continue
    }
    // 已经填上了；读不到是哪条视频也不算失败
    const info = await read(auth_code).catch(() => ({ itemId: undefined, endAt: undefined }))
    return { advertiserId: binding.advertiserId, ...info }
  }
  const reason = (refused instanceof Error ? refused.message : String(refused)).replace(/^TikTok MCP tool failed: \S+\s*/, '').replace(/[\r\n]+/g, ' ').slice(0, 160)
  throw new Error(`CREATOR_HUB_SPARK_REFUSED:${reason}`)
}
