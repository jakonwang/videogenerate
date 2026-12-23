/**
 * 开关计划用哪个工具。
 *
 * 官方公告：通用的 /campaign/status/update/（现在用的 campaign_status_update）从 2027-02-28 起不再支持 GMV MAX，
 * 换成 GMV MAX 专用的 /campaign/gmv_max/status/update/。MCP 里它叫什么、参数长什么样还没有核实过，
 * 所以只在 TikTok 真的列出这个工具、而且它的参数表我们拼得出来时才用；否则照旧用原来的。
 */
export const STATUS_TOOL_OLD = 'campaign_status_update'
export const STATUS_TOOL_NEW = 'campaign_gmv_max_status_update'

type StatusCall = { tool: string; args: Record<string, unknown> }

export function buildStatusUpdateCalls(input: { toolSchemas?: Record<string, unknown>; advertiserId: string; campaignId: string; operationStatus: unknown }): StatusCall[] {
  const calls: StatusCall[] = []
  const schema = input.toolSchemas?.[STATUS_TOOL_NEW] as { properties?: Record<string, unknown>; required?: string[] } | undefined
  const properties = schema?.properties
  if (properties) {
    const known: Record<string, unknown> = { advertiser_id: input.advertiserId, operation_status: input.operationStatus }
    if ('campaign_ids' in properties) known.campaign_ids = [input.campaignId]
    else known.campaign_id = input.campaignId
    // 拼的每一项它都认、它必填的我们都有，才算拿得准
    if (Object.keys(known).every((key) => key in properties) && (schema.required || []).every((key) => key in known)) calls.push({ tool: STATUS_TOOL_NEW, args: known })
  }
  const oldKnown = !input.toolSchemas || STATUS_TOOL_OLD in input.toolSchemas || !Object.keys(input.toolSchemas).length
  if (oldKnown || !calls.length) calls.push({ tool: STATUS_TOOL_OLD, args: { advertiser_id: input.advertiserId, campaign_ids: [input.campaignId], operation_status: input.operationStatus } })
  return calls
}

/** TikTok 明确回了错误码：这次写入肯定没生效。超时、断线不算 */
export function isExplicitRejection(error: unknown) {
  return /\(code=\d+/.test(error instanceof Error ? error.message : String(error))
}

/** 参数不认（40002）：才换旧接口再试，别的错误不重复写 */
export function isParameterRejection(error: unknown) {
  return /\(code=40002\b/.test(error instanceof Error ? error.message : String(error))
}
