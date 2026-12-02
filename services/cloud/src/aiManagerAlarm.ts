import { createHmac } from 'node:crypto'
import type { CloudDb } from './db'
import type { SyncService } from './sync'
import { SYNC_COLLECTIONS } from '../../../src/shared/cloud/sync'
import { DESKTOP_STATUS_ID, PRODUCTION_COLLECTIONS } from '../../../src/shared/cloud/production'
import { AI_MANAGER_ALARM_ID, alarmDue, alarmMessage, decisionExpired, type AiManagerAlarmState, type AiManagerDecision, type AiManagerDigest } from '../../../src/shared/cloud/aiManagerSync'

/**
 * AI 店长的云端闹钟：电脑没开时提醒你。
 *
 * 只看打开了「电脑没开时提醒我」的账号（电脑在摘要里带上了飞书机器人地址）。
 * 每 10 分钟看一次：到了每日计划时间过 1 小时、今天还没看店、电脑 15 分钟没上报，就推一条飞书。
 * 哪天提醒过记在用户自己的同步记录里（ai-manager-alarm），一天只推一次，电脑和网页也看得到。
 */

const ALLOWED_HOSTS = new Set(['open.feishu.cn', 'open.larksuite.com'])
const HOOK_PATH = /^\/open-apis\/bot\/v2\/hook\/[A-Za-z0-9-]+$/

/** 只发往飞书官方的机器人地址，别的一律不发 */
export function safeFeishuWebhook(raw: string): string | null {
  try {
    const url = new URL(String(raw || '').trim())
    if (url.protocol !== 'https:' || !ALLOWED_HOSTS.has(url.hostname) || !HOOK_PATH.test(url.pathname)) return null
    return `${url.origin}${url.pathname}`
  } catch {
    return null
  }
}

type Row = { user_id: string; data: string }

export function createAiManagerAlarm(deps: { db: CloudDb; sync: SyncService; now: () => number; fetchImpl?: typeof fetch; desktopOnline?: (userId: string) => boolean }) {
  const fetchImpl = deps.fetchImpl ?? fetch

  function record<T>(userId: string, collection: string, id: string): T | null {
    const row = deps.db.prepare('SELECT data FROM sync_records WHERE user_id = ? AND collection = ? AND id = ? AND deleted = 0').get(userId, collection, id) as { data: string } | undefined
    if (!row) return null
    try {
      return JSON.parse(row.data) as T
    } catch {
      return null
    }
  }

  /** 电脑不在线时你在网页 / 手机上关掉了提醒（还在排队）：照你说的，不推 */
  function turnedOffInQueue(userId: string, now: number) {
    const rows = deps.db.prepare('SELECT data FROM sync_records WHERE user_id = ? AND collection = ? AND deleted = 0').all(userId, SYNC_COLLECTIONS.aiManagerDecisions) as Array<{ data: string }>
    const queued = rows
      .map((row) => { try { return JSON.parse(row.data) as AiManagerDecision } catch { return null } })
      .filter((item): item is AiManagerDecision => Boolean(item && item.kind === 'saveSettings' && !item.result && !decisionExpired(item, now) && item.patch))
      .sort((a, b) => a.decidedAt - b.decidedAt)
    let off = false
    for (const item of queued) {
      if (item.patch!.offlineAlarm === false || item.patch!.enabled === false) off = true
      if (item.patch!.offlineAlarm === true || item.patch!.enabled === true) off = false
    }
    return off
  }

  async function send(webhookUrl: string, secret: string, text: string) {
    const url = safeFeishuWebhook(webhookUrl)
    if (!url) throw new Error('飞书机器人地址无效')
    const body: Record<string, unknown> = { msg_type: 'text', content: { text } }
    if (secret) {
      const timestamp = Math.floor(deps.now() / 1000)
      body.timestamp = String(timestamp)
      body.sign = createHmac('sha256', `${timestamp}\n${secret}`).update('').digest('base64')
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15_000)
    try {
      const response = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(body), signal: controller.signal })
      const json = (await response.json().catch(() => ({}))) as { code?: number; StatusCode?: number; msg?: string }
      if (!response.ok || (json.code ?? json.StatusCode ?? 0) !== 0) throw new Error(`飞书返回错误：${json.msg || `HTTP ${response.status}`}`)
    } finally {
      clearTimeout(timer)
    }
  }

  /** 看一遍所有开了闹钟的账号；返回这次提醒了几个 */
  async function check(): Promise<number> {
    const now = deps.now()
    const rows = deps.db.prepare('SELECT user_id, data FROM sync_records WHERE collection = ? AND id = ? AND deleted = 0').all(SYNC_COLLECTIONS.aiManagerDigest, 'current') as Row[]
    let sent = 0
    for (const row of rows) {
      let digest: AiManagerDigest
      try {
        digest = JSON.parse(row.data) as AiManagerDigest
      } catch {
        continue
      }
      if (!digest?.alarm) continue
      // 电脑还连着电脑代办（例如会员到期不能上传，但电脑开着）：不算没开
      if (deps.desktopOnline?.(row.user_id)) continue
      if (turnedOffInQueue(row.user_id, now)) continue
      const status = record<{ at?: number }>(row.user_id, PRODUCTION_COLLECTIONS.desktopStatus, DESKTOP_STATUS_ID)
      const desktopSeenAt = Math.max(Number(status?.at) || 0, Number(digest.at) || 0)
      const previous = record<AiManagerAlarmState>(row.user_id, SYNC_COLLECTIONS.aiManagerAlarm, AI_MANAGER_ALARM_ID)
      const due = alarmDue({ now, digest, desktopSeenAt, lastSentDay: previous?.lastSentDay })
      if (!due) continue
      const state: AiManagerAlarmState = { lastSentDay: due.day, sentAt: now }
      try {
        await send(digest.alarm.webhookUrl, digest.alarm.secret, alarmMessage({ day: due.day, dailyHour: digest.alarm.dailyHour, desktopSeenAt, tzOffsetMinutes: digest.alarm.tzOffsetMinutes }))
        sent += 1
      } catch (error) {
        // 发失败也记下这天，避免每 10 分钟重试刷屏；错误写进记录给网页看
        state.error = String((error as Error)?.message || error).slice(0, 200)
      }
      deps.sync.push(row.user_id, { changes: [{ collection: SYNC_COLLECTIONS.aiManagerAlarm, id: AI_MANAGER_ALARM_ID, updatedAt: now, deleted: false, data: state }] })
    }
    return sent
  }

  let timer: NodeJS.Timeout | null = null
  return {
    check,
    start() {
      if (timer) return
      timer = setInterval(() => void check().catch((error) => console.warn('[videogen-cloud] AI 店长闹钟失败', error)), 10 * 60_000)
      timer.unref()
    },
    stop() {
      if (timer) clearInterval(timer)
      timer = null
    },
  }
}
