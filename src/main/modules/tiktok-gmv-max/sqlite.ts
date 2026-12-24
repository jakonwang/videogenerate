import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { isMainThread } from 'node:worker_threads'
import { getAppPaths } from '../../lib/paths'
import { normalizeGmvMaxReportRate } from './reportContract'
import { adMoney } from './adCurrency'
import { adFactorOf } from '../money/adFees'
import type {
  GmvMaxAccountBinding,
  GmvMaxAuditRecord,
  GmvMaxCampaign,
  GmvMaxConnection,
  GmvMaxDailyMetric,
  GmvMaxPolicy,
  GmvMaxRecommendation,
  GmvMaxOptimizationRun,
  GmvMaxStoreCost,
  GmvMaxProductCost,
  GmvMaxCreativeMetric,
  GmvMaxRuleGroup,
  GmvMaxRuleBinding,
  GmvMaxListEntry,
  GmvMaxSessionSnapshot,
  GmvMaxActionLock,
  GmvMaxBacktestResult,
  GmvMaxNotificationConfig,
  GmvMaxNotificationRecord,
  GmvMaxRealtimeSample,
  GmvMaxRealtimeWindowSummary,
  GmvMaxCreativeAsset,
  GmvMaxLearningSnapshot,
  GmvMaxActionOutcome,
  GmvMaxCreativeInsight,
  GmvMaxPortfolioPlan,
  GmvMaxSchedulerState,
  GmvMaxSopInstance,
  GmvMaxMatureAssessment,
  GmvMaxSopIntervention,
  GmvMaxSopAutomationRun,
  GmvMaxSopTask,
  GmvMaxSupplementalMetric,
  GmvMaxWinnerDna,
  GmvMaxSyncProgress,
  GmvMaxDecisionSnapshot,
  GmvMaxExperiment,
  GmvMaxProductProfile,
  GmvMaxCoachRun,
} from './types'
import { GMV_MAX_CREATIVE_SEGMENTS, type GmvMaxCreativeSegment } from './types'

/** Adds days to a YYYY-MM-DD string (UTC calendar math, no time zone shift). */
function shiftIsoDay(day: string, days: number) {
  const date = new Date(`${day}T00:00:00.000Z`)
  if (Number.isNaN(date.getTime())) return day
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

type Statement = { run(...params: unknown[]): unknown; get(...params: unknown[]): unknown; all(...params: unknown[]): unknown[] }
type Database = { exec(sql: string): unknown; prepare(sql: string): Statement; close?: () => unknown }
type DatabaseCtor = new (path: string) => Database

let database: Database | null = null

const schema = `
CREATE TABLE IF NOT EXISTS gmv_connections (id TEXT PRIMARY KEY, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_bindings (id TEXT PRIMARY KEY, connection_id TEXT NOT NULL, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_campaigns (id TEXT PRIMARY KEY, binding_id TEXT NOT NULL, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_metrics (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, stat_date TEXT NOT NULL, synced_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_policies (campaign_id TEXT PRIMARY KEY, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_recommendations (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, status TEXT NOT NULL, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_audits (id TEXT PRIMARY KEY, campaign_id TEXT, status TEXT NOT NULL, created_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_optimization_runs (id TEXT PRIMARY KEY, binding_id TEXT NOT NULL, local_date TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_store_costs (id TEXT PRIMARY KEY, store_id TEXT NOT NULL, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_product_costs (id TEXT PRIMARY KEY, store_id TEXT NOT NULL, product_id TEXT NOT NULL, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_creative_metrics (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, stat_date TEXT NOT NULL, synced_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_creative_assets (id TEXT PRIMARY KEY, store_id TEXT NOT NULL, synced_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_realtime_samples (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, stat_date TEXT NOT NULL, synced_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_realtime_window_summaries (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, local_date TEXT NOT NULL, window_key TEXT NOT NULL, created_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_rule_groups (id TEXT PRIMARY KEY, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_rule_bindings (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_list_entries (id TEXT PRIMARY KEY, store_id TEXT NOT NULL, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_session_snapshots (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, synced_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_action_locks (campaign_id TEXT NOT NULL, action_type TEXT NOT NULL, expires_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY (campaign_id, action_type));
CREATE TABLE IF NOT EXISTS gmv_backtest_results (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_notification_configs (id TEXT PRIMARY KEY, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_notification_records (id TEXT PRIMARY KEY, status TEXT NOT NULL, created_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_learning_snapshots (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, analyzed_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_action_outcomes (id TEXT PRIMARY KEY, recommendation_id TEXT NOT NULL, campaign_id TEXT NOT NULL, measured_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_creative_insights (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, analyzed_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_portfolio_plans (id TEXT PRIMARY KEY, store_id TEXT NOT NULL, analyzed_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_runtime_state (id TEXT PRIMARY KEY, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_sop_instances (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, status TEXT NOT NULL, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_mature_assessments (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, sop_instance_id TEXT NOT NULL, stat_date TEXT NOT NULL, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_sop_interventions (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, sop_instance_id TEXT NOT NULL, status TEXT NOT NULL, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_sop_automation_runs (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, sop_instance_id TEXT NOT NULL, local_date TEXT NOT NULL, status TEXT NOT NULL, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_sop_tasks (id TEXT PRIMARY KEY, sop_instance_id TEXT NOT NULL, local_date TEXT NOT NULL, status TEXT NOT NULL, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_supplemental_metrics (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, stat_date TEXT NOT NULL, source TEXT NOT NULL, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_decision_snapshots (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, sop_instance_id TEXT NOT NULL, priority TEXT NOT NULL, evaluated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_experiments (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, sop_instance_id TEXT NOT NULL, state TEXT NOT NULL, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_product_profiles (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, store_id TEXT NOT NULL, product_id TEXT, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_coach_runs (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, sop_instance_id TEXT, status TEXT NOT NULL, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_winner_dna (id TEXT PRIMARY KEY, sop_instance_id TEXT NOT NULL, campaign_id TEXT NOT NULL, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_sync_jobs (id TEXT PRIMARY KEY, status TEXT NOT NULL, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gmv_schema_migrations (id TEXT PRIMARY KEY, applied_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_gmv_metrics_campaign_date ON gmv_metrics(campaign_id, stat_date DESC);
CREATE INDEX IF NOT EXISTS idx_gmv_metrics_normalized_date ON gmv_metrics(substr(stat_date, 1, 10), campaign_id);
CREATE INDEX IF NOT EXISTS idx_gmv_recommendations_campaign ON gmv_recommendations(campaign_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_gmv_audits_created ON gmv_audits(created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_gmv_runs_binding_date ON gmv_optimization_runs(binding_id, local_date);
CREATE INDEX IF NOT EXISTS idx_gmv_product_costs_store ON gmv_product_costs(store_id, product_id);
CREATE INDEX IF NOT EXISTS idx_gmv_creative_metrics_campaign_date ON gmv_creative_metrics(campaign_id, stat_date DESC);
CREATE INDEX IF NOT EXISTS idx_gmv_creative_metrics_normalized_date ON gmv_creative_metrics(substr(stat_date, 1, 10), campaign_id);
CREATE INDEX IF NOT EXISTS idx_gmv_realtime_campaign_date ON gmv_realtime_samples(campaign_id, stat_date, synced_at DESC);
CREATE INDEX IF NOT EXISTS idx_gmv_realtime_summary_campaign_window ON gmv_realtime_window_summaries(campaign_id, local_date, window_key);
CREATE INDEX IF NOT EXISTS idx_gmv_notifications_created ON gmv_notification_records(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gmv_learning_campaign_date ON gmv_learning_snapshots(campaign_id, analyzed_at DESC);
CREATE INDEX IF NOT EXISTS idx_gmv_outcomes_campaign_date ON gmv_action_outcomes(campaign_id, measured_at DESC);
CREATE INDEX IF NOT EXISTS idx_gmv_creative_insights_campaign_date ON gmv_creative_insights(campaign_id, analyzed_at DESC);
CREATE INDEX IF NOT EXISTS idx_gmv_portfolio_store_date ON gmv_portfolio_plans(store_id, analyzed_at DESC);
CREATE INDEX IF NOT EXISTS idx_gmv_sop_instances_campaign ON gmv_sop_instances(campaign_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_gmv_mature_assessments_instance ON gmv_mature_assessments(sop_instance_id, stat_date DESC);
CREATE INDEX IF NOT EXISTS idx_gmv_sop_interventions_instance ON gmv_sop_interventions(sop_instance_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_gmv_sop_automation_runs_instance ON gmv_sop_automation_runs(sop_instance_id, local_date DESC);
CREATE INDEX IF NOT EXISTS idx_gmv_sop_tasks_instance_date ON gmv_sop_tasks(sop_instance_id, local_date DESC);
CREATE INDEX IF NOT EXISTS idx_gmv_supplemental_campaign_date ON gmv_supplemental_metrics(campaign_id, stat_date DESC);
CREATE INDEX IF NOT EXISTS idx_gmv_decisions_instance_date ON gmv_decision_snapshots(sop_instance_id, evaluated_at DESC);
CREATE INDEX IF NOT EXISTS idx_gmv_decisions_priority_date ON gmv_decision_snapshots(priority, evaluated_at DESC);
CREATE INDEX IF NOT EXISTS idx_gmv_experiments_instance_state ON gmv_experiments(sop_instance_id, state, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_gmv_profiles_campaign_product ON gmv_product_profiles(campaign_id, product_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_gmv_coach_runs_campaign_date ON gmv_coach_runs(campaign_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_gmv_winner_dna_campaign ON gmv_winner_dna(campaign_id, updated_at DESC);
`

const CREATIVE_RATE_RATIO_MIGRATION = '2026-07-29-creative-rate-ratios'
const CREATIVE_METRIC_QUERY_COLUMNS_MIGRATION = '2026-07-31-creative-metric-query-columns'
const REALTIME_WINDOW_SUMMARY_MIGRATION = '2026-08-04-realtime-window-summaries'
const CREATIVE_METRIC_AGGREGATE_COLUMNS_MIGRATION = '2026-07-31-creative-metric-aggregate-columns'
const COACH_TABLES_MIGRATION = '2026-08-03-gmv-coach-tables'

function migrateCreativeRatesToRatios(db: Database) {
  const applied = db.prepare('SELECT id FROM gmv_schema_migrations WHERE id = ?').get(CREATIVE_RATE_RATIO_MIGRATION)
  if (applied) return

  const rateSources: Array<[keyof GmvMaxCreativeMetric, string]> = [
    ['conversionRate', 'ad_conversion_rate'],
    ['play2sRate', 'ad_video_view_rate_2s'],
    ['playDepth', 'ad_video_view_rate_6s'],
    ['play25Rate', 'ad_video_view_rate_p25'],
    ['play50Rate', 'ad_video_view_rate_p50'],
    ['play75Rate', 'ad_video_view_rate_p75'],
    ['play100Rate', 'ad_video_view_rate_p100'],
  ]
  const update = db.prepare('UPDATE gmv_creative_metrics SET payload = ? WHERE id = ?')

  db.exec('BEGIN IMMEDIATE;')
  try {
    for (const row of db.prepare('SELECT id, payload FROM gmv_creative_metrics').all() as Array<{ id: string; payload: string }>) {
      const metric = JSON.parse(String(row.payload)) as GmvMaxCreativeMetric
      const mutableMetric = metric as unknown as Record<string, unknown>
      const raw = metric.raw || {}
      const rawCtr = raw.product_click_rate || raw.ad_click_rate
      let changed = false
      if (rawCtr !== undefined && rawCtr !== null && String(rawCtr).trim()) {
        metric.ctr = normalizeGmvMaxReportRate(rawCtr)
        changed = true
      }
      for (const [field, source] of rateSources) {
        const value = raw[source]
        if (value === undefined || value === null || !String(value).trim()) continue
        mutableMetric[field] = normalizeGmvMaxReportRate(value)
        changed = true
      }
      if (changed) update.run(JSON.stringify(metric), row.id)
    }
    db.prepare('INSERT INTO gmv_schema_migrations (id, applied_at) VALUES (?, ?)').run(CREATIVE_RATE_RATIO_MIGRATION, Date.now())
    db.exec('COMMIT;')
  } catch (error) {
    db.exec('ROLLBACK;')
    throw error
  }
}

function migrateCreativeMetricQueryColumns(db: Database) {
  const applied = db.prepare('SELECT id FROM gmv_schema_migrations WHERE id = ?').get(CREATIVE_METRIC_QUERY_COLUMNS_MIGRATION)
  if (applied) return
  const columns = new Set((db.prepare('PRAGMA table_info(gmv_creative_metrics)').all() as Array<{ name: string }>).map((item) => String(item.name)))
  db.exec('BEGIN IMMEDIATE;')
  try {
    if (!columns.has('creative_id')) db.exec("ALTER TABLE gmv_creative_metrics ADD COLUMN creative_id TEXT NOT NULL DEFAULT '';")
    if (!columns.has('item_group_id')) db.exec("ALTER TABLE gmv_creative_metrics ADD COLUMN item_group_id TEXT NOT NULL DEFAULT '';")
    if (!columns.has('store_id')) db.exec("ALTER TABLE gmv_creative_metrics ADD COLUMN store_id TEXT NOT NULL DEFAULT '';")
    if (!columns.has('source')) db.exec("ALTER TABLE gmv_creative_metrics ADD COLUMN source TEXT NOT NULL DEFAULT '';")
    db.exec(`
      UPDATE gmv_creative_metrics SET
        creative_id = COALESCE(json_extract(payload, '$.creativeId'), ''),
        item_group_id = COALESCE(json_extract(payload, '$.itemGroupId'), ''),
        store_id = COALESCE(json_extract(payload, '$.storeId'), ''),
        source = COALESCE(json_extract(payload, '$.source'), '')
    `)
    db.exec('CREATE INDEX IF NOT EXISTS idx_gmv_creative_metrics_scope_date ON gmv_creative_metrics(campaign_id, item_group_id, stat_date DESC);')
    db.exec('CREATE INDEX IF NOT EXISTS idx_gmv_creative_metrics_creative_date ON gmv_creative_metrics(campaign_id, creative_id, item_group_id, stat_date DESC, synced_at DESC);')
    db.prepare('INSERT INTO gmv_schema_migrations (id, applied_at) VALUES (?, ?)').run(CREATIVE_METRIC_QUERY_COLUMNS_MIGRATION, Date.now())
    db.exec('COMMIT;')
  } catch (error) {
    db.exec('ROLLBACK;')
    throw error
  }
}

function migrateCreativeMetricAggregateColumns(db: Database) {
  const applied = db.prepare('SELECT id FROM gmv_schema_migrations WHERE id = ?').get(CREATIVE_METRIC_AGGREGATE_COLUMNS_MIGRATION)
  if (applied) return
  const columns = new Set((db.prepare('PRAGMA table_info(gmv_creative_metrics)').all() as Array<{ name: string }>).map((item) => String(item.name)))
  db.exec('BEGIN IMMEDIATE;')
  try {
    if (!columns.has('stat_day')) db.exec("ALTER TABLE gmv_creative_metrics ADD COLUMN stat_day TEXT NOT NULL DEFAULT '';")
    if (!columns.has('cost')) db.exec('ALTER TABLE gmv_creative_metrics ADD COLUMN cost REAL NOT NULL DEFAULT 0;')
    if (!columns.has('gross_revenue')) db.exec('ALTER TABLE gmv_creative_metrics ADD COLUMN gross_revenue REAL NOT NULL DEFAULT 0;')
    if (!columns.has('orders')) db.exec('ALTER TABLE gmv_creative_metrics ADD COLUMN orders REAL NOT NULL DEFAULT 0;')
    if (!columns.has('ctr')) db.exec('ALTER TABLE gmv_creative_metrics ADD COLUMN ctr REAL NOT NULL DEFAULT 0;')
    if (!columns.has('conversion_rate')) db.exec('ALTER TABLE gmv_creative_metrics ADD COLUMN conversion_rate REAL NOT NULL DEFAULT 0;')
    if (!columns.has('play_2s_rate')) db.exec('ALTER TABLE gmv_creative_metrics ADD COLUMN play_2s_rate REAL NOT NULL DEFAULT 0;')
    if (!columns.has('play_depth')) db.exec('ALTER TABLE gmv_creative_metrics ADD COLUMN play_depth REAL NOT NULL DEFAULT 0;')
    db.exec(`
      UPDATE gmv_creative_metrics SET
        stat_day = substr(stat_date, 1, 10),
        cost = CAST(COALESCE(json_extract(payload, '$.cost'), '0') AS REAL),
        gross_revenue = CAST(COALESCE(json_extract(payload, '$.grossRevenue'), '0') AS REAL),
        orders = CAST(COALESCE(json_extract(payload, '$.orders'), '0') AS REAL),
        ctr = CAST(COALESCE(json_extract(payload, '$.ctr'), '0') AS REAL),
        conversion_rate = CAST(COALESCE(json_extract(payload, '$.conversionRate'), '0') AS REAL),
        play_2s_rate = CAST(COALESCE(json_extract(payload, '$.play2sRate'), '0') AS REAL),
        play_depth = CAST(COALESCE(json_extract(payload, '$.playDepth'), '0') AS REAL)
    `)
    db.exec('CREATE INDEX IF NOT EXISTS idx_gmv_creative_metrics_day_scope ON gmv_creative_metrics(stat_day, campaign_id, store_id, source);')
    db.prepare('INSERT INTO gmv_schema_migrations (id, applied_at) VALUES (?, ?)').run(CREATIVE_METRIC_AGGREGATE_COLUMNS_MIGRATION, Date.now())
    db.exec('COMMIT;')
  } catch (error) {
    db.exec('ROLLBACK;')
    throw error
  }
}

function migrateCoachTables(db: Database) {
  const applied = db.prepare('SELECT id FROM gmv_schema_migrations WHERE id = ?').get(COACH_TABLES_MIGRATION)
  if (applied) return
  db.exec('BEGIN IMMEDIATE;')
  try {
    db.exec('CREATE TABLE IF NOT EXISTS gmv_product_profiles (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, store_id TEXT NOT NULL, product_id TEXT, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);')
    db.exec('CREATE TABLE IF NOT EXISTS gmv_coach_runs (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, sop_instance_id TEXT, status TEXT NOT NULL, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);')
    db.exec('CREATE INDEX IF NOT EXISTS idx_gmv_profiles_campaign_product ON gmv_product_profiles(campaign_id, product_id, updated_at DESC);')
    db.exec('CREATE INDEX IF NOT EXISTS idx_gmv_coach_runs_campaign_date ON gmv_coach_runs(campaign_id, updated_at DESC);')
    db.prepare('INSERT INTO gmv_schema_migrations (id, applied_at) VALUES (?, ?)').run(COACH_TABLES_MIGRATION, Date.now())
    db.exec('COMMIT;')
  } catch (error) {
    db.exec('ROLLBACK;')
    throw error
  }
}

function migrateRealtimeWindowSummaryTables(db: Database) {
  const applied = db.prepare('SELECT id FROM gmv_schema_migrations WHERE id = ?').get(REALTIME_WINDOW_SUMMARY_MIGRATION)
  if (applied) return
  db.exec('BEGIN IMMEDIATE;')
  try {
    db.exec('CREATE TABLE IF NOT EXISTS gmv_realtime_window_summaries (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, local_date TEXT NOT NULL, window_key TEXT NOT NULL, created_at INTEGER NOT NULL, payload TEXT NOT NULL);')
    db.exec('CREATE INDEX IF NOT EXISTS idx_gmv_realtime_summary_campaign_window ON gmv_realtime_window_summaries(campaign_id, local_date, window_key);')
    db.prepare('INSERT INTO gmv_schema_migrations (id, applied_at) VALUES (?, ?)').run(REALTIME_WINDOW_SUMMARY_MIGRATION, Date.now())
    db.exec('COMMIT;')
  } catch (error) {
    db.exec('ROLLBACK;')
    throw error
  }
}

/**
 * 素材日报有几十万行，每行 payload 有好几 KB。页面上的汇总只用到下面这些列，全放进一个索引里，
 * 查询就不用再去翻 payload（投放首页、数据分析、AI 店长从几秒降到零点几秒）。
 * 表达式必须和查询里的写法一字不差，索引才用得上。
 */
const CREATIVE_NAME_SQL = "json_extract(payload, '$.creativeName')"
const CREATIVE_STATUS_SQL = "json_extract(payload, '$.status')"
const CREATIVE_ITEM_SQL = "json_extract(payload, '$.itemId')"
const CREATIVE_IMPRESSIONS_SQL = "json_extract(payload, '$.productImpressions')"
const CREATIVE_CLICKS_SQL = "json_extract(payload, '$.productClicks')"
const CREATIVE_COVER_INDEX = 'idx_gmv_creative_metrics_cover2'
/** 超过这么多行，第一次建索引要好几秒：不能在主线程建，等投放的后台线程来建 */
const COVER_INDEX_INLINE_ROWS = 20_000

function hasCreativeCoverIndex(db: Database) {
  return Boolean(db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'index' AND name = ?").get(CREATIVE_COVER_INDEX))
}

function ensureCreativeCoverIndex(db: Database) {
  if (hasCreativeCoverIndex(db)) return
  if (isMainThread) {
    const last = db.prepare('SELECT MAX(rowid) AS n FROM gmv_creative_metrics').get() as { n: number | null } | undefined
    if (Number(last?.n || 0) > COVER_INDEX_INLINE_ROWS) return
  }
  db.exec(`CREATE INDEX IF NOT EXISTS ${CREATIVE_COVER_INDEX} ON gmv_creative_metrics(
    stat_day, campaign_id, creative_id, item_group_id, store_id, source, stat_date, synced_at, cost, gross_revenue, orders, ctr,
    ${CREATIVE_NAME_SQL}, ${CREATIVE_STATUS_SQL}, ${CREATIVE_ITEM_SQL},
    conversion_rate, play_2s_rate, play_depth, ${CREATIVE_IMPRESSIONS_SQL}, ${CREATIVE_CLICKS_SQL})`)
  // 上一版字段少，有了新的就不用留着
  db.exec('DROP INDEX IF EXISTS idx_gmv_creative_metrics_cover')
}

/** 还缺上面那个索引（数据多、又是在主线程打开的库）：启动后交给后台线程建 */
export function gmvNeedsCoverIndex() {
  return !hasCreativeCoverIndex(getDatabase())
}

function getDatabase() {
  if (database) return database
  const dbDir = getAppPaths().dbDir
  if (!existsSync(dbDir)) mkdirSync(dbDir, { recursive: true })
  let DatabaseSync: DatabaseCtor
  try {
    DatabaseSync = (require('node:sqlite') as { DatabaseSync: DatabaseCtor }).DatabaseSync
  } catch {
    DatabaseSync = require('better-sqlite3') as DatabaseCtor
  }
  database = new DatabaseSync(join(dbDir, 'tiktok-gmv-max.sqlite'))
  database.exec('PRAGMA journal_mode = WAL;')
  database.exec('PRAGMA synchronous = NORMAL;')
  // 每个连接默认能占 16MB 缓存，好几个库加起来不少
  database.exec('PRAGMA cache_size = -4000;')
  database.exec(schema)
  migrateCreativeRatesToRatios(database)
  migrateCreativeMetricQueryColumns(database)
  migrateCreativeMetricAggregateColumns(database)
  migrateCoachTables(database)
  migrateRealtimeWindowSummaryTables(database)
  // Lets the creatives page check "any spend before this day" per video without scanning all metrics.
  database.exec('CREATE INDEX IF NOT EXISTS idx_gmv_creative_metrics_creative_day ON gmv_creative_metrics(creative_id, stat_day);')
  ensureCreativeCoverIndex(database)
  return database
}

const withAdFactor = (item: GmvMaxStoreCost): GmvMaxStoreCost => ({ ...item, adFactor: adFactorOf(item.storeId) })

function list<T>(table: string, orderBy = 'updated_at DESC'): T[] {
  return getDatabase().prepare(`SELECT payload FROM ${table} ORDER BY ${orderBy}`).all().map((row: any) => JSON.parse(String(row.payload)))
}

/** 每次写库加一：读得慢的汇总（AI 店长看板等）按它缓存，数据没变就不重算 */
let dataVersion = 0
export function gmvDataVersion() {
  return dataVersion
}

/** 投放库有没有变过：别的线程写的看 data_version，自己写的看 total_changes */
export function gmvDataStamp() {
  const db = getDatabase()
  const other = db.prepare('PRAGMA data_version').get() as { data_version: number }
  const own = db.prepare('SELECT total_changes() AS n').get() as { n: number }
  return `${other.data_version}:${own.n}`
}

/** 素材日报单独计数：同步进度等别的写入不让下面的缓存失效 */
let creativeMetricsVersion = 0
/** 素材日报有没有变：自己写的看计数，别的线程写的看 data_version */
function creativeStamp() {
  const db = getDatabase()
  const other = db.prepare('PRAGMA data_version').get() as { data_version: number }
  const last = db.prepare('SELECT MAX(rowid) AS n FROM gmv_creative_metrics').get() as { n: number | null }
  return `${creativeMetricsVersion}:${other.data_version}:${last.n || 0}`
}

/** 每个素材（计划 + 素材 + 商品）从头到现在的合计，SOP 工作台用 */
export type GmvCreativeScopeTotal = {
  campaignId: string; creativeId: string; itemGroupId: string; samples: number; days: number; firstDay: string; lastDay: string
  cost: number; revenue: number; orders: number; ctr: number; conversionRate: number; play2sRate: number; playDepth: number
  impressions: number; clicks: number; syncedAt: number; latestRow: number
}
let scopeTotals: { stamp: string; rows: GmvCreativeScopeTotal[] } | null = null
/** 成本页的商品花费：翻页、换筛选时区间没变，不用重算 */
let productSpends: { key: string; json: string } | null = null

const CREATIVE_LITE_TTL_MS = 60_000
const CREATIVE_LITE_PAGE = 20_000
let creativeLiteCache: { version: number; at: number; promise: Promise<GmvMaxCreativeMetric[]> } | null = null

async function readCreativeMetricsLite() {
  const statement = getDatabase().prepare(`SELECT rowid AS r, json_set(json_remove(payload, '$.raw'), '$.raw', json_patch('{}', json_object(
      'product_name', json_extract(payload, '$.raw.product_name'),
      'product_title', json_extract(payload, '$.raw.product_title'),
      'item_group_name', json_extract(payload, '$.raw.item_group_name'),
      'item_name', json_extract(payload, '$.raw.item_name')
    ))) AS p
    FROM gmv_creative_metrics WHERE rowid > ? ORDER BY rowid LIMIT ?`)
  const metrics: GmvMaxCreativeMetric[] = []
  let lastRowId = 0
  for (;;) {
    const rows = statement.all(lastRowId, CREATIVE_LITE_PAGE) as Array<{ r: number; p: string }>
    for (const row of rows) metrics.push(JSON.parse(String(row.p)) as GmvMaxCreativeMetric)
    if (rows.length < CREATIVE_LITE_PAGE) break
    lastRowId = Number(rows[rows.length - 1]!.r)
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
  // 和 listCreativeMetrics 一样按日期从新到旧
  metrics.sort((left, right) => (left.statDate < right.statDate ? 1 : left.statDate > right.statDate ? -1 : 0))
  return metrics
}

function upsert(table: string, columns: string[], values: unknown[], payload: unknown) {
  dataVersion += 1
  const names = [...columns, 'payload']
  const placeholders = names.map(() => '?').join(', ')
  getDatabase().prepare(`INSERT OR REPLACE INTO ${table} (${names.join(', ')}) VALUES (${placeholders})`).run(...values, JSON.stringify(payload))
}

const backtestSummaries = new Map<string, GmvMaxBacktestResult>()

export const gmvMaxRepo = {
  listConnections: () => list<GmvMaxConnection>('gmv_connections'),
  saveConnection(item: GmvMaxConnection) { upsert('gmv_connections', ['id', 'updated_at'], [item.id, item.updatedAt], item); return item },
  removeConnection(id: string) { dataVersion += 1; getDatabase().prepare('DELETE FROM gmv_connections WHERE id = ?').run(id) },
  listBindings: () => list<GmvMaxAccountBinding>('gmv_bindings'),
  listBindingsByIds(ids: string[]) {
    const uniqueIds = [...new Set(ids.filter(Boolean))]
    if (!uniqueIds.length) return [] as GmvMaxAccountBinding[]
    return getDatabase().prepare(`SELECT payload FROM gmv_bindings WHERE id IN (${uniqueIds.map(() => '?').join(', ')}) ORDER BY updated_at DESC`)
      .all(...uniqueIds)
      .map((row: any) => JSON.parse(String(row.payload)) as GmvMaxAccountBinding)
  },
  saveBinding(item: GmvMaxAccountBinding) { upsert('gmv_bindings', ['id', 'connection_id', 'updated_at'], [item.id, item.connectionId, item.updatedAt], item); return item },
  listCampaigns: () => list<GmvMaxCampaign>('gmv_campaigns'),
  listCampaignsByIds(ids: string[]) {
    const uniqueIds = [...new Set(ids.filter(Boolean))]
    if (!uniqueIds.length) return [] as GmvMaxCampaign[]
    return getDatabase().prepare(`SELECT payload FROM gmv_campaigns WHERE id IN (${uniqueIds.map(() => '?').join(', ')}) ORDER BY updated_at DESC`)
      .all(...uniqueIds)
      .map((row: any) => JSON.parse(String(row.payload)) as GmvMaxCampaign)
  },
  saveCampaign(item: GmvMaxCampaign) { upsert('gmv_campaigns', ['id', 'binding_id', 'updated_at'], [item.id, item.bindingId, item.lastSyncedAt], item); return item },
  listMetrics(campaignId?: string) {
    if (!campaignId) return list<GmvMaxDailyMetric>('gmv_metrics', 'stat_date DESC')
    return getDatabase().prepare('SELECT payload FROM gmv_metrics WHERE campaign_id = ? ORDER BY stat_date ASC').all(campaignId).map((row: any) => JSON.parse(String(row.payload)) as GmvMaxDailyMetric)
  },
  /** 某个计划最近 limit 天的日报，从新到旧 */
  listRecentMetrics(campaignId: string, limit: number) {
    return getDatabase().prepare('SELECT payload FROM gmv_metrics WHERE campaign_id = ? ORDER BY stat_date DESC LIMIT ?').all(campaignId, limit).map((row: any) => JSON.parse(String(row.payload)) as GmvMaxDailyMetric)
  },
  /** 素材日报加总（同一素材同一天只取最后一次同步的那行），计划日报缺数据时用它估投放总额 */
  creativeTotalsRange(startDate: string, endDate: string) {
    const f = adMoney().storeFactorSql()
    const row = getDatabase().prepare(`SELECT COALESCE(SUM(cost * f), 0) AS cost, COALESCE(SUM(gross_revenue * f), 0) AS revenue FROM (
      SELECT cost, gross_revenue, ${f.expr} AS f, MAX(synced_at) FROM gmv_creative_metrics WHERE stat_day >= ? AND stat_day <= ?
      GROUP BY campaign_id, creative_id, item_group_id, stat_day)`).get(...f.params, startDate, endDate) as { cost: number; revenue: number } | undefined
    return { cost: Number(row?.cost) || 0, revenue: Number(row?.revenue) || 0 }
  },
  /** 按 TikTok 商品加总素材日报（同一素材同一天只取最后一次同步）：算利润用 */
  creativeTotalsByProduct(startDate: string, endDate: string) {
    const f = adMoney().storeFactorSql()
    const rows = getDatabase().prepare(`SELECT item_group_id AS productId, COALESCE(SUM(cost * f), 0) AS cost, COALESCE(SUM(gross_revenue * f), 0) AS revenue FROM (
      SELECT item_group_id, cost, gross_revenue, ${f.expr} AS f, MAX(synced_at) FROM gmv_creative_metrics WHERE stat_day >= ? AND stat_day <= ? AND item_group_id != ''
      GROUP BY campaign_id, creative_id, item_group_id, stat_day) GROUP BY item_group_id`).all(...f.params, startDate, endDate) as Array<{ productId: string; cost: number; revenue: number }>
    return rows.map((row) => ({ productId: String(row.productId), cost: Number(row.cost) || 0, revenue: Number(row.revenue) || 0 }))
  },
  /** 素材日报里 TikTok 带回来的币种（账户元数据没同步到币种时，靠它知道每个店铺用什么钱） */
  /** 某个店铺素材日报里 TikTok 带回来的币种：只看最近 60 天（走 stat_day 索引），别扫整张表 */
  creativeStoreCurrency(storeId: string) {
    const since = new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10)
    const row = getDatabase().prepare(`SELECT json_extract(payload, '$.raw.metrics.currency') AS currency
      FROM gmv_creative_metrics WHERE stat_day >= ? AND store_id = ? AND json_extract(payload, '$.raw.metrics.currency') <> '' LIMIT 1`)
      .get(since, storeId) as { currency: string | null } | undefined
    return String(row?.currency || '').trim().toUpperCase()
  },
  /** 计划日报、素材日报各自最新到哪一天（YYYY-MM-DD，没有数据为空） */
  /** 每个广告账户从 sinceDate 起最后一天有数据的日期，和最后一次写入投放数据的时间 */
  metricCoverage(sinceDate: string) {
    const db = getDatabase()
    const rows = db.prepare("SELECT json_extract(payload, '$.advertiserId') AS advertiser, MAX(substr(stat_date, 1, 10)) AS day FROM gmv_metrics WHERE substr(stat_date, 1, 10) >= ? GROUP BY advertiser").all(sinceDate) as Array<{ advertiser: string | null; day: string | null }>
    const synced = db.prepare('SELECT MAX(synced_at) AS at FROM gmv_metrics').get() as { at: number | null } | undefined
    const lastDateByAdvertiser = new Map<string, string>()
    for (const row of rows) if (row.advertiser && row.day) lastDateByAdvertiser.set(String(row.advertiser), String(row.day))
    return { lastDateByAdvertiser, lastSyncAt: Number(synced?.at) || undefined }
  },
  latestMetricDays() {
    const db = getDatabase()
    const campaign = db.prepare('SELECT MAX(substr(stat_date, 1, 10)) AS day FROM gmv_metrics').get() as { day: string | null } | undefined
    const creative = db.prepare('SELECT MAX(stat_day) AS day FROM gmv_creative_metrics').get() as { day: string | null } | undefined
    return { campaign: String(campaign?.day || ''), creative: String(creative?.day || '') }
  },
  listMetricsRange(startDate: string, endDate: string, campaignIds?: string[]) {
    const ids = [...new Set((campaignIds || []).filter(Boolean))]
    const campaignClause = ids.length ? ` AND campaign_id IN (${ids.map(() => '?').join(', ')})` : ''
    return getDatabase().prepare(`SELECT payload FROM gmv_metrics WHERE substr(stat_date, 1, 10) >= ? AND substr(stat_date, 1, 10) <= ?${campaignClause} ORDER BY stat_date DESC`)
      .all(startDate, endDate, ...ids)
      .map((row: any) => JSON.parse(String(row.payload)) as GmvMaxDailyMetric)
  },
  saveMetric(item: GmvMaxDailyMetric) { upsert('gmv_metrics', ['id', 'campaign_id', 'stat_date', 'synced_at'], [item.id, item.campaignId, item.statDate, item.syncedAt], item); return item },
  listPolicies: () => list<GmvMaxPolicy>('gmv_policies'),
  getPolicy(campaignId: string) {
    const row = getDatabase().prepare('SELECT payload FROM gmv_policies WHERE campaign_id = ?').get(campaignId) as any
    return row ? JSON.parse(String(row.payload)) as GmvMaxPolicy : null
  },
  savePolicy(item: GmvMaxPolicy) { upsert('gmv_policies', ['campaign_id', 'updated_at'], [item.campaignId, item.updatedAt], item); return item },
  listRecommendations: () => list<GmvMaxRecommendation>('gmv_recommendations'),
  /** 只读一个计划的建议（有索引），别为一个计划把全部建议读一遍 */
  listCampaignRecommendations(campaignId: string) {
    return getDatabase().prepare('SELECT payload FROM gmv_recommendations WHERE campaign_id = ? ORDER BY updated_at DESC').all(campaignId).map((row: any) => JSON.parse(String(row.payload)) as GmvMaxRecommendation)
  },
  listRecommendationsRange(startAt: number, endAt: number) {
    return getDatabase().prepare("SELECT payload FROM gmv_recommendations WHERE CAST(json_extract(payload, '$.createdAt') AS INTEGER) >= ? AND CAST(json_extract(payload, '$.createdAt') AS INTEGER) <= ? ORDER BY updated_at DESC").all(startAt, endAt).map((row: any) => JSON.parse(String(row.payload)) as GmvMaxRecommendation)
  },
  listRecentRecommendations(limit = 200) {
    return getDatabase().prepare('SELECT payload FROM gmv_recommendations ORDER BY updated_at DESC LIMIT ?').all(Math.max(1, Math.trunc(limit))).map((row: any) => JSON.parse(String(row.payload)) as GmvMaxRecommendation)
  },
  recommendationStatusCounts() {
    const rows = getDatabase().prepare('SELECT status, COUNT(*) AS total FROM gmv_recommendations GROUP BY status').all() as Array<{ status: string; total: number }>
    return Object.fromEntries(rows.map((row) => [String(row.status), Number(row.total)])) as Record<string, number>
  },
  pendingRecommendationCountsByCampaign() {
    const rows = getDatabase().prepare("SELECT campaign_id AS campaignId, COUNT(*) AS total FROM gmv_recommendations WHERE status IN ('pending', 'approved', 'executing') GROUP BY campaign_id").all() as Array<{ campaignId: string; total: number }>
    return new Map(rows.map((row) => [String(row.campaignId), Number(row.total)]))
  },
  getRecommendation(id: string) { const row = getDatabase().prepare('SELECT payload FROM gmv_recommendations WHERE id = ?').get(id) as any; return row ? JSON.parse(String(row.payload)) as GmvMaxRecommendation : null },
  saveRecommendation(item: GmvMaxRecommendation) { upsert('gmv_recommendations', ['id', 'campaign_id', 'status', 'updated_at'], [item.id, item.campaignId, item.status, item.updatedAt], item); return item },
  listAudits: () => list<GmvMaxAuditRecord>('gmv_audits', 'created_at DESC'),
  hasAudit(id: string) {
    return Boolean(getDatabase().prepare('SELECT 1 FROM gmv_audits WHERE id = ?').get(id))
  },
  listAuditsRange(startAt: number, endAt: number) {
    return getDatabase().prepare('SELECT payload FROM gmv_audits WHERE created_at >= ? AND created_at <= ? ORDER BY created_at DESC').all(startAt, endAt).map((row: any) => JSON.parse(String(row.payload)) as GmvMaxAuditRecord)
  },
  listRecentAudits(limit = 200) {
    return getDatabase().prepare('SELECT payload FROM gmv_audits ORDER BY created_at DESC LIMIT ?').all(Math.max(1, Math.trunc(limit))).map((row: any) => JSON.parse(String(row.payload)) as GmvMaxAuditRecord)
  },
  saveAudit(item: GmvMaxAuditRecord) { upsert('gmv_audits', ['id', 'campaign_id', 'status', 'created_at'], [item.id, item.campaignId || null, item.status, item.createdAt], item); return item },
  listOptimizationRuns: () => list<GmvMaxOptimizationRun>('gmv_optimization_runs', 'created_at DESC'),
  saveOptimizationRun(item: GmvMaxOptimizationRun) { upsert('gmv_optimization_runs', ['id', 'binding_id', 'local_date', 'status', 'created_at'], [item.id, item.bindingId, item.localDate, item.status, item.createdAt], item); return item },
  listStoreCosts: () => list<GmvMaxStoreCost>('gmv_store_costs').map(withAdFactor),
  listStoreCostsByStoreIds(storeIds: string[]) {
    const uniqueIds = [...new Set(storeIds.filter(Boolean))]
    if (!uniqueIds.length) return [] as GmvMaxStoreCost[]
    return getDatabase().prepare(`SELECT payload FROM gmv_store_costs WHERE store_id IN (${uniqueIds.map(() => '?').join(', ')}) ORDER BY updated_at DESC`)
      .all(...uniqueIds)
      .map((row: any) => withAdFactor(JSON.parse(String(row.payload)) as GmvMaxStoreCost))
  },
  saveStoreCost({ adFactor: _read, ...item }: GmvMaxStoreCost) { upsert('gmv_store_costs', ['id', 'store_id', 'updated_at'], [item.id, item.storeId, item.updatedAt], item); return item },
  listProductCosts: () => list<GmvMaxProductCost>('gmv_product_costs'),
  /** Name and image of catalog products, for showing a product picture next to the videos that sell it. */
  listProductImages(storeIds: string[], productIds: string[]) {
    const uniqueStoreIds = [...new Set(storeIds.filter(Boolean))]
    const uniqueProductIds = [...new Set(productIds.filter(Boolean))]
    if (!uniqueStoreIds.length || !uniqueProductIds.length) return [] as Array<{ storeId: string; productId: string; productName: string; imageUrl: string }>
    return (getDatabase().prepare(`
      SELECT store_id, product_id, json_extract(payload, '$.productName') AS product_name, json_extract(payload, '$.imageUrl') AS image_url
      FROM gmv_product_costs
      WHERE store_id IN (${uniqueStoreIds.map(() => '?').join(', ')}) AND product_id IN (${uniqueProductIds.map(() => '?').join(', ')})
    `).all(...uniqueStoreIds, ...uniqueProductIds) as Array<{ store_id: string; product_id: string; product_name: string | null; image_url: string | null }>)
      .map((row) => ({ storeId: String(row.store_id), productId: String(row.product_id), productName: String(row.product_name || ''), imageUrl: String(row.image_url || '') }))
  },
  listProductCostsForScope(storeIds: string[], campaignIds: string[]) {
    const uniqueStoreIds = [...new Set(storeIds.filter(Boolean))]
    const uniqueCampaignIds = [...new Set(campaignIds.filter(Boolean))]
    if (!uniqueStoreIds.length) return [] as GmvMaxProductCost[]
    const campaignClause = uniqueCampaignIds.length
      ? ` AND (COALESCE(json_extract(payload, '$.campaignId'), '') = '' OR json_extract(payload, '$.campaignId') IN (${uniqueCampaignIds.map(() => '?').join(', ')}))`
      : ''
    return getDatabase().prepare(`SELECT payload FROM gmv_product_costs WHERE store_id IN (${uniqueStoreIds.map(() => '?').join(', ')})${campaignClause} ORDER BY updated_at DESC`)
      .all(...uniqueStoreIds, ...uniqueCampaignIds)
      .map((row: any) => JSON.parse(String(row.payload)) as GmvMaxProductCost)
  },
  listProductCostsPage(input?: { page?: number; pageSize?: number; storeId?: string; campaignId?: string; scope?: string; completeness?: string; search?: string; sortBy?: string; sortDirection?: 'asc' | 'desc'; startDate?: string; endDate?: string }) {
    const page = Math.max(1, Math.trunc(Number(input?.page || 1)))
    const pageSize = Math.max(1, Math.min(100, Math.trunc(Number(input?.pageSize || 25))))
    const effectiveCostFields = ['purchaseCost', 'firstMileCost', 'lastMileCost', 'warehousingCost', 'platformCommissionRate', 'creatorCommissionRate', 'expectedReturnRate', 'returnLossRate']
    const effectiveValue = (field: string) => `COALESCE(NULLIF(TRIM(CAST(json_extract(pc.payload, '$.${field}') AS TEXT)), ''), NULLIF(TRIM(CAST(json_extract(sc.payload, '$.${field}') AS TEXT)), ''))`
    const variantEffectiveValue = (field: string) => `COALESCE(NULLIF(TRIM(CAST(json_extract(variant.value, '$.${field}') AS TEXT)), ''), ${effectiveValue(field)})`
    const sellingPrice = "CAST(COALESCE(NULLIF(TRIM(CAST(json_extract(pc.payload, '$.sellingPrice') AS TEXT)), ''), '0') AS REAL)"
    const variantCount = "COALESCE(json_array_length(json_extract(pc.payload, '$.variants')), 0)"
    const catalogHasRange = "CAST(COALESCE(json_extract(pc.payload, '$.catalogMinPrice'), '0') AS REAL) <> CAST(COALESCE(json_extract(pc.payload, '$.catalogMaxPrice'), '0') AS REAL)"
    const hasMultipleSkus = `(CAST(COALESCE(json_extract(pc.payload, '$.skuCount'), '0') AS INTEGER) > 1 OR ${catalogHasRange})`
    const invalidVariant = `EXISTS (SELECT 1 FROM json_each(COALESCE(json_extract(pc.payload, '$.variants'), '[]')) AS variant WHERE CAST(COALESCE(json_extract(variant.value, '$.sellingPrice'), '0') AS REAL) <= 0 OR ${effectiveCostFields.map((field) => `${variantEffectiveValue(field)} IS NULL`).join(' OR ')})`
    const completenessExpression = `CASE WHEN ${variantCount} > 0 AND NOT ${invalidVariant} THEN 1 WHEN ${variantCount} = 0 AND NOT (${hasMultipleSkus}) AND ${sellingPrice} > 0 AND ${effectiveCostFields.map((field) => `${effectiveValue(field)} IS NOT NULL`).join(' AND ')} THEN 1 ELSE 0 END`
    const from = "gmv_product_costs pc LEFT JOIN gmv_store_costs sc ON sc.id = (SELECT latest.id FROM gmv_store_costs latest WHERE latest.store_id = pc.store_id ORDER BY latest.updated_at DESC LIMIT 1)"
    const conditions: string[] = []
    const parameters: Array<string | number> = []
    if (input?.storeId && input.storeId !== 'all') { conditions.push('pc.store_id = ?'); parameters.push(input.storeId) }
    if (input?.campaignId && input.campaignId !== 'all') { conditions.push("json_extract(pc.payload, '$.campaignId') = ?"); parameters.push(input.campaignId) }
    if (input?.scope === 'campaign') conditions.push("COALESCE(json_extract(pc.payload, '$.campaignId'), '') <> ''")
    if (input?.scope === 'store_default') conditions.push("COALESCE(json_extract(pc.payload, '$.campaignId'), '') = ''")
    const search = String(input?.search || '').trim().toLowerCase()
    if (search) {
      conditions.push("(LOWER(COALESCE(json_extract(pc.payload, '$.productName'), '')) LIKE ? OR LOWER(pc.product_id) LIKE ?)")
      parameters.push(`%${search}%`, `%${search}%`)
    }
    // 统计按店铺 / 系列 / 搜索算，不随「缺成本 / 已填全」切换变（那几个数要做筛选胶囊上的数字）
    const baseWhere = conditions.length ? ` WHERE ${conditions.join(' AND ')}` : ''
    const baseParameters = [...parameters]
    if (input?.completeness === 'complete') conditions.push(`${completenessExpression} = 1`)
    if (input?.completeness === 'incomplete') conditions.push(`${completenessExpression} = 0`)
    // 区间内每个商品的花费（店铺币种），来自素材日报；系列覆盖那条只算那个系列的花费
    const isoDay = (value: unknown, fallback: string) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? String(value) : fallback)
    const endDay = isoDay(input?.endDate, new Date().toISOString().slice(0, 10))
    const startDay = isoDay(input?.startDate, new Date(Date.parse(`${endDay}T00:00:00Z`) - 29 * 86_400_000).toISOString().slice(0, 10))
    const spendKey = `${startDay}:${endDay}:${creativeStamp()}`
    if (productSpends?.key !== spendKey) {
      const rows = getDatabase().prepare(`SELECT item_group_id AS pid, store_id AS sid, campaign_id AS cid, SUM(cost) AS spend FROM (
        SELECT item_group_id, store_id, campaign_id, cost, MAX(synced_at) FROM gmv_creative_metrics WHERE stat_day >= ? AND stat_day <= ? AND item_group_id != ''
        GROUP BY campaign_id, creative_id, item_group_id, stat_day) GROUP BY item_group_id, store_id, campaign_id`).all(startDay, endDay) as Array<{ pid: string; sid: string; cid: string; spend: number }>
      productSpends = { key: spendKey, json: JSON.stringify(rows.map((row) => [row.pid, row.sid, row.cid, row.spend])) }
    }
    const spendCte = "WITH sp AS MATERIALIZED (SELECT json_extract(value, '$[0]') AS pid, json_extract(value, '$[1]') AS sid, json_extract(value, '$[2]') AS cid, json_extract(value, '$[3]') AS spend FROM json_each(?)) "
    const spendParameters = [productSpends.json]
    const spendExpression = "(SELECT COALESCE(SUM(sp.spend), 0) FROM sp WHERE sp.pid = pc.product_id AND (sp.sid = pc.store_id OR sp.sid = '') AND (COALESCE(json_extract(pc.payload, '$.campaignId'), '') = '' OR sp.cid = json_extract(pc.payload, '$.campaignId')))"
    const sortExpressions: Record<string, string> = {
      spend: spendExpression,
      updatedAt: 'pc.updated_at',
      completeness: completenessExpression,
      productName: "LOWER(COALESCE(json_extract(pc.payload, '$.productName'), pc.product_id))",
      sellingPrice,
      purchaseCost: `CAST(COALESCE(${effectiveValue('purchaseCost')}, '0') AS REAL)`,
      platformCommissionRate: `CAST(COALESCE(${effectiveValue('platformCommissionRate')}, '0') AS REAL)`,
      expectedReturnRate: `CAST(COALESCE(${effectiveValue('expectedReturnRate')}, '0') AS REAL)`,
    }
    const sortExpression = sortExpressions[String(input?.sortBy || '')] || 'pc.updated_at'
    const direction = input?.sortDirection === 'asc' ? 'ASC' : 'DESC'
    const where = conditions.length ? ` WHERE ${conditions.join(' AND ')}` : ''
    const totalRow = getDatabase().prepare(`SELECT COUNT(*) AS total FROM ${from}${where}`).get(...parameters) as { total: number }
    const rows = getDatabase().prepare(`${spendCte}SELECT pc.payload, ${spendExpression} AS spend FROM ${from}${where} ORDER BY ${sortExpression} ${direction}, pc.id ASC LIMIT ? OFFSET ?`)
      .all(...spendParameters, ...parameters, pageSize, (page - 1) * pageSize)
      .map((row: any) => ({ ...(JSON.parse(String(row.payload)) as GmvMaxProductCost), spend: Number(row.spend) || 0 }))
    const summaryRows = getDatabase().prepare(`${spendCte}SELECT scope, complete, store_id, COUNT(*) AS total, SUM(CASE WHEN spend > 0 THEN 1 ELSE 0 END) AS spending, COALESCE(SUM(spend), 0) AS spend FROM (
      SELECT CASE WHEN COALESCE(json_extract(pc.payload, '$.campaignId'), '') = '' THEN 'store_default' ELSE 'campaign' END AS scope, ${completenessExpression} AS complete, pc.store_id AS store_id, ${spendExpression} AS spend FROM ${from}${baseWhere}
    ) GROUP BY scope, complete, store_id`).all(...spendParameters, ...baseParameters) as Array<{ scope: string; complete: number; store_id: string; total: number; spending: number; spend: number }>
    const summary = { campaignOverrides: 0, storeDefaults: 0, complete: 0, incomplete: 0, incompleteSpending: 0, incompleteSpendByStore: {} as Record<string, number>, startDate: startDay, endDate: endDay }
    for (const row of summaryRows) {
      if (row.scope === 'campaign') summary.campaignOverrides += Number(row.total)
      if (row.scope === 'store_default') summary.storeDefaults += Number(row.total)
      if (Number(row.complete)) summary.complete += Number(row.total)
      else {
        summary.incomplete += Number(row.total)
        summary.incompleteSpending += Number(row.spending) || 0
        summary.incompleteSpendByStore[row.store_id] = (summary.incompleteSpendByStore[row.store_id] || 0) + (Number(row.spend) || 0)
      }
    }
    return { items: rows, total: Number(totalRow.total || 0), page, pageSize, summary }
  },
  resolveProductCost(storeId: string, campaignId: string, productId: string) {
    const row = getDatabase().prepare("SELECT payload FROM gmv_product_costs WHERE store_id = ? AND product_id = ? ORDER BY CASE WHEN json_extract(payload, '$.campaignId') = ? THEN 0 WHEN COALESCE(json_extract(payload, '$.campaignId'), '') = '' THEN 1 ELSE 2 END, updated_at DESC LIMIT 1")
      .get(storeId, productId, campaignId) as any
    if (!row) return null
    const item = JSON.parse(String(row.payload)) as GmvMaxProductCost
    return item.campaignId === campaignId || !item.campaignId ? item : null
  },
  saveProductCost(item: GmvMaxProductCost) { upsert('gmv_product_costs', ['id', 'store_id', 'product_id', 'updated_at'], [item.id, item.storeId, item.productId, item.updatedAt], item); return item },
  saveProductCosts(items: GmvMaxProductCost[]) {
    if (!items.length) return []
    const db = getDatabase()
    db.exec('BEGIN IMMEDIATE;')
    try {
      for (const item of items) {
        upsert('gmv_product_costs', ['id', 'store_id', 'product_id', 'updated_at'], [item.id, item.storeId, item.productId, item.updatedAt], item)
      }
      db.exec('COMMIT;')
      return items
    } catch (error) {
      db.exec('ROLLBACK;')
      throw error
    }
  },
  removeProductCost(id: string) { dataVersion += 1; getDatabase().prepare('DELETE FROM gmv_product_costs WHERE id = ?').run(id) },
  listCreativeMetrics: () => list<GmvMaxCreativeMetric>('gmv_creative_metrics', 'stat_date DESC'),
  /**
   * 全部素材日报，但不带 TikTok 原始返回（raw 占每行约 2/3）：只留算商品名用的几个字段。
   * 素材日报有几十万行，一次性读完要 10 秒、1 GB 以上内存，而且卡住整个软件（5.0.208 同步投放数据时卡死、崩溃）。
   * 这里分页读，每页之间让出主线程；同一份数据 60 秒内复用（同步后重算 SOP、刷新工作台各要一次）。
   */
  listCreativeScopeTotals(): GmvCreativeScopeTotal[] {
    const stamp = creativeStamp()
    if (scopeTotals?.stamp === stamp) return scopeTotals.rows
    const db = getDatabase()
    // 字段全在覆盖索引里，不读每行的原始数据；分组字段前的 + 是不让它改走按素材排的旧索引
    const rows = db.prepare(`SELECT campaign_id AS campaignId, creative_id AS creativeId, item_group_id AS itemGroupId,
        COUNT(*) AS samples, COUNT(DISTINCT stat_day) AS days, MIN(stat_day) AS firstDay, MAX(stat_day) AS lastDay,
        SUM(cost) AS cost, SUM(gross_revenue) AS revenue, SUM(orders) AS orders, AVG(ctr) AS ctr, AVG(conversion_rate) AS conversionRate,
        AVG(play_2s_rate) AS play2sRate, AVG(play_depth) AS playDepth,
        SUM(CAST(COALESCE(${CREATIVE_IMPRESSIONS_SQL}, 0) AS REAL)) AS impressions, SUM(CAST(COALESCE(${CREATIVE_CLICKS_SQL}, 0) AS REAL)) AS clicks,
        MAX(synced_at) AS syncedAt, 0 AS latestRow
      FROM gmv_creative_metrics WHERE stat_day >= '' GROUP BY +campaign_id, +creative_id, +item_group_id`).all() as GmvCreativeScopeTotal[]
    const byKey = new Map(rows.map((row) => [`${row.campaignId}:${row.creativeId}:${row.itemGroupId}`, row]))
    // 只有一个 MAX 时，SQLite 保证 rowid 取的就是最新那一行
    const latest = db.prepare(`SELECT campaign_id AS c, creative_id AS v, item_group_id AS p, rowid AS r, MAX(stat_date || printf('%020d', synced_at)) AS newest
      FROM gmv_creative_metrics WHERE stat_day >= '' GROUP BY +campaign_id, +creative_id, +item_group_id`).all() as Array<{ c: string; v: string; p: string; r: number }>
    for (const row of latest) { const total = byKey.get(`${row.c}:${row.v}:${row.p}`); if (total) total.latestRow = Number(row.r) }
    scopeTotals = { stamp, rows }
    return rows
  },
  creativeMetricsByRow(rowIds: number[]) {
    const result = new Map<number, GmvMaxCreativeMetric>()
    for (let index = 0; index < rowIds.length; index += 500) {
      const chunk = rowIds.slice(index, index + 500)
      for (const row of getDatabase().prepare(`SELECT rowid AS r, payload FROM gmv_creative_metrics WHERE rowid IN (${chunk.map(() => '?').join(', ')})`).all(...chunk) as Array<{ r: number; payload: string }>) result.set(Number(row.r), JSON.parse(String(row.payload)))
    }
    return result
  },
  listCreativeMetricsLite(): Promise<GmvMaxCreativeMetric[]> {
    const version = creativeMetricsVersion
    const now = Date.now()
    if (creativeLiteCache && creativeLiteCache.version === version && now - creativeLiteCache.at < CREATIVE_LITE_TTL_MS) return creativeLiteCache.promise
    const promise = readCreativeMetricsLite()
    creativeLiteCache = { version, at: now, promise }
    promise.catch(() => { if (creativeLiteCache?.promise === promise) creativeLiteCache = null })
    // 用完就放掉，别一直占着几百 MB
    const timer = setTimeout(() => { if (creativeLiteCache?.promise === promise) creativeLiteCache = null }, CREATIVE_LITE_TTL_MS)
    timer.unref?.()
    return promise
  },
  /** 某个投放计划的素材日报（带 raw），不用读整张表 */
  listCreativeMetricsForCampaign(campaignId: string) {
    return getDatabase().prepare('SELECT payload FROM gmv_creative_metrics WHERE campaign_id = ? ORDER BY stat_date DESC')
      .all(campaignId)
      .map((row: any) => JSON.parse(String(row.payload)) as GmvMaxCreativeMetric)
  },
  /** 按 id 取素材日报的原始返回（只给需要封面、视频地址的那几行用） */
  creativeMetricRaws(ids: string[]) {
    const unique = [...new Set(ids.filter(Boolean))]
    const result = new Map<string, Record<string, unknown>>()
    const db = getDatabase()
    for (let index = 0; index < unique.length; index += 500) {
      const chunk = unique.slice(index, index + 500)
      const rows = db.prepare(`SELECT id, json_extract(payload, '$.raw') AS raw FROM gmv_creative_metrics WHERE id IN (${chunk.map(() => '?').join(', ')})`).all(...chunk) as Array<{ id: string; raw: string | null }>
      for (const row of rows) {
        try {
          const raw = row.raw ? JSON.parse(String(row.raw)) : {}
          if (raw && typeof raw === 'object' && !Array.isArray(raw)) result.set(String(row.id), raw)
        } catch {
          // 坏数据当没有
        }
      }
    }
    return result
  },
  listCreativeMetricsRange(startDate: string, endDate: string, input?: { campaignIds?: string[]; storeId?: string; source?: string }) {
    const conditions = ['stat_day >= ?', 'stat_day <= ?']
    const parameters: string[] = [startDate, endDate]
    const campaignIds = [...new Set((input?.campaignIds || []).filter(Boolean))]
    if (campaignIds.length) {
      conditions.push(`campaign_id IN (${campaignIds.map(() => '?').join(', ')})`)
      parameters.push(...campaignIds)
    }
    if (input?.storeId && input.storeId !== 'all') { conditions.push('store_id = ?'); parameters.push(input.storeId) }
    if (input?.source && input.source !== 'all') { conditions.push('source = ?'); parameters.push(input.source) }
    return getDatabase().prepare(`SELECT payload FROM gmv_creative_metrics WHERE ${conditions.join(' AND ')} ORDER BY stat_date DESC`)
      .all(...parameters)
      .map((row: any) => JSON.parse(String(row.payload)) as GmvMaxCreativeMetric)
  },
  /** Daily creative rows for a set of TikTok Shop product ids (item_group_id), across every campaign. */
  listCreativeDailyForProducts(productIds: string[] | 'all', startDate: string, endDate: string) {
    const ids = productIds === 'all' ? [] : [...new Set(productIds.map((id) => String(id || '').trim()).filter(Boolean))]
    if (productIds !== 'all' && !ids.length) return []
    const scope = productIds === 'all' ? "item_group_id <> ''" : `item_group_id IN (${ids.map(() => '?').join(', ')})`
    const f = adMoney().storeFactorSql()
    return getDatabase().prepare(`SELECT campaign_id AS campaignId, creative_id AS creativeId, item_group_id AS productId, stat_day AS statDay,
        MAX(cost * ${f.expr}) AS cost, MAX(gross_revenue * ${f.expr}) AS grossRevenue, MAX(orders) AS orders,
        MAX(COALESCE(${CREATIVE_NAME_SQL}, '')) AS creativeName
      FROM gmv_creative_metrics
      WHERE stat_day >= ? AND stat_day <= ? AND ${scope}
      GROUP BY campaign_id, creative_id, item_group_id, stat_day`)
      .all(...f.params, ...f.params, startDate, endDate, ...ids) as Array<{ campaignId: string; creativeId: string; productId: string; statDay: string; cost: number; grossRevenue: number; orders: number; creativeName: string }>
  },
  /** 指定的计划、指定的素材每天的数（按利润复盘用）；同一素材同一天按最大值 */
  creativeDailyFor(input: { campaignIds: string[]; creativeIds: string[] }, startDate: string, endDate: string) {
    const f = adMoney().storeFactorSql()
    const out = new Map<string, { campaignId: string; creativeId: string; productId: string; statDay: string; cost: number; revenue: number }>()
    for (const [column, all] of [['campaign_id', input.campaignIds], ['creative_id', input.creativeIds]] as const) {
      for (let i = 0; i < all.length; i += 400) {
        const ids = all.slice(i, i + 400)
        const rows = getDatabase().prepare(`SELECT campaign_id AS campaignId, creative_id AS creativeId, item_group_id AS productId, stat_day AS statDay,
            MAX(cost * ${f.expr}) AS cost, MAX(gross_revenue * ${f.expr}) AS revenue
          FROM gmv_creative_metrics WHERE ${column} IN (${ids.map(() => '?').join(', ')}) AND stat_day >= ? AND stat_day <= ? AND item_group_id <> ''
          GROUP BY campaign_id, creative_id, item_group_id, stat_day`)
          .all(...f.params, ...f.params, ...ids, startDate, endDate) as Array<{ campaignId: string; creativeId: string; productId: string; statDay: string; cost: number; revenue: number }>
        for (const row of rows) out.set([row.campaignId, row.creativeId, row.productId, row.statDay].join('|'), { campaignId: String(row.campaignId), creativeId: String(row.creativeId), productId: String(row.productId), statDay: String(row.statDay), cost: Number(row.cost) || 0, revenue: Number(row.revenue) || 0 })
      }
    }
    return [...out.values()]
  },
  /** 币种传空不筛。每个商品的花费、成交和有花费的视频素材数（不算商品图卡）；同一素材同一天按最大值，和上面一致 */
  listProductAdTotals(startDate: string, endDate: string, currency: string) {
    const f = adMoney().storeFactorSql()
    // 不筛币种时别带上这个条件：它要读每行的 payload，索引就用不上了
    const currencyClause = currency ? "AND COALESCE(json_extract(payload, '$.raw.metrics.currency'), ?) = ?" : ''
    return getDatabase().prepare(`SELECT productId, SUM(cost) AS spend, SUM(revenue) AS revenue, SUM(orders) AS orders, COUNT(DISTINCT CASE WHEN cost > 0 AND creativeId GLOB '[0-9]*' THEN creativeId END) AS creatives FROM (
        SELECT campaign_id, creative_id AS creativeId, item_group_id AS productId, stat_day, MAX(cost * ${f.expr}) AS cost, MAX(gross_revenue * ${f.expr}) AS revenue, MAX(orders) AS orders
        FROM gmv_creative_metrics
        WHERE stat_day >= ? AND stat_day <= ? AND item_group_id <> '' ${currencyClause}
        GROUP BY campaign_id, creative_id, item_group_id, stat_day) GROUP BY productId`)
      .all(...f.params, ...f.params, startDate, endDate, ...(currency ? [currency, currency] : [])) as Array<{ productId: string; spend: number; revenue: number; orders: number; creatives: number }>
  },
  /** AI 店长看板：每个商品每天的花费、成交、出单（同一素材同一天按最大值，和上面一致） */
  productDailyRange(startDate: string, endDate: string) {
    const f = adMoney().storeFactorSql()
    return (getDatabase().prepare(`SELECT productId, stat_day AS statDay, SUM(cost) AS cost, SUM(revenue) AS revenue, SUM(orders) AS orders,
        COUNT(DISTINCT CASE WHEN cost > 0 AND creativeId GLOB '[0-9]*' THEN creativeId END) AS creatives FROM (
        SELECT creative_id AS creativeId, item_group_id AS productId, stat_day, MAX(cost * ${f.expr}) AS cost, MAX(gross_revenue * ${f.expr}) AS revenue, MAX(orders) AS orders
        FROM gmv_creative_metrics WHERE stat_day >= ? AND stat_day <= ? AND item_group_id <> ''
        GROUP BY campaign_id, creative_id, item_group_id, stat_day) GROUP BY productId, stat_day`)
      .all(...f.params, ...f.params, startDate, endDate) as Array<{ productId: string; statDay: string; cost: number; revenue: number; orders: number; creatives: number }>)
      .map((row) => ({ productId: String(row.productId), statDay: String(row.statDay), cost: Number(row.cost) || 0, revenue: Number(row.revenue) || 0, orders: Number(row.orders) || 0, creatives: Number(row.creatives) || 0 }))
  },
  /** AI 店长看板：视频素材每天的花费和点击率（看素材是不是在变弱） */
  creativeDailyRange(startDate: string, endDate: string) {
    const f = adMoney().storeFactorSql()
    return (getDatabase().prepare(`SELECT creative_id AS creativeId, item_group_id AS productId, stat_day AS statDay, MAX(cost * ${f.expr}) AS cost, MAX(gross_revenue * ${f.expr}) AS revenue,
        MAX(COALESCE(ctr, 0)) AS ctr,
        MAX(COALESCE(${CREATIVE_NAME_SQL}, '')) AS creativeName
      FROM gmv_creative_metrics WHERE stat_day >= ? AND stat_day <= ? AND creative_id GLOB '[0-9]*'
      GROUP BY campaign_id, creative_id, item_group_id, stat_day
      ORDER BY campaign_id, creative_id, item_group_id, stat_day`)
      .all(...f.params, ...f.params, startDate, endDate) as Array<{ creativeId: string; productId: string; statDay: string; cost: number; revenue: number; ctr: number; creativeName: string }>)
      .map((row) => ({ creativeId: String(row.creativeId), productId: String(row.productId || ''), statDay: String(row.statDay), cost: Number(row.cost) || 0, revenue: Number(row.revenue) || 0, ctr: Number(row.ctr) || 0, creativeName: String(row.creativeName || '') }))
  },
  /** 指定几条视频到现在一共花了多少、卖了多少（同一素材同一天按最大值） */
  creativeTotalsByIds(creativeIds: string[]) {
    const ids = [...new Set(creativeIds.map((id) => String(id || '').trim()).filter(Boolean))]
    const f = adMoney().storeFactorSql()
    const out: Array<{ creativeId: string; spend: number; revenue: number; orders: number }> = []
    for (let i = 0; i < ids.length; i += 400) {
      const chunk = ids.slice(i, i + 400)
      const rows = getDatabase().prepare(`SELECT creativeId, SUM(cost) AS spend, SUM(revenue) AS revenue, SUM(orders) AS orders FROM (
          SELECT creative_id AS creativeId, MAX(cost * ${f.expr}) AS cost, MAX(gross_revenue * ${f.expr}) AS revenue, MAX(orders) AS orders
          FROM gmv_creative_metrics WHERE creative_id IN (${chunk.map(() => '?').join(', ')})
          GROUP BY campaign_id, creative_id, item_group_id, stat_day) GROUP BY creativeId`)
        .all(...f.params, ...f.params, ...chunk) as Array<{ creativeId: string; spend: number; revenue: number; orders: number }>
      out.push(...rows.map((row) => ({ creativeId: String(row.creativeId), spend: Number(row.spend) || 0, revenue: Number(row.revenue) || 0, orders: Number(row.orders) || 0 })))
    }
    return out
  },
  /** 商品图和名字（成本表里同步来的），不分店铺 */
  productImagesByIds(productIds: string[]) {
    const ids = [...new Set(productIds.map((id) => String(id || '').trim()).filter(Boolean))]
    if (!ids.length) return [] as Array<{ productId: string; productName: string; imageUrl: string }>
    return (getDatabase().prepare(`SELECT product_id, MAX(COALESCE(json_extract(payload, '$.productName'), '')) AS product_name, MAX(COALESCE(json_extract(payload, '$.imageUrl'), '')) AS image_url
      FROM gmv_product_costs WHERE product_id IN (${ids.map(() => '?').join(', ')}) GROUP BY product_id`)
      .all(...ids) as Array<{ product_id: string; product_name: string | null; image_url: string | null }>)
      .map((row) => ({ productId: String(row.product_id), productName: String(row.product_name || ''), imageUrl: String(row.image_url || '') }))
  },
  /** Only the fields needed for "latest status per creative", without parsing whole metric payloads. */
  listCreativeStatusesRange(startDate: string, endDate: string, campaignIds: string[]) {
    const ids = [...new Set(campaignIds.filter(Boolean))]
    if (!ids.length) return []
    return getDatabase().prepare(`SELECT campaign_id AS campaignId, COALESCE(${CREATIVE_ITEM_SQL}, creative_id) AS itemKey, stat_date AS statDate, ${CREATIVE_STATUS_SQL} AS status FROM gmv_creative_metrics WHERE stat_day >= ? AND stat_day <= ? AND +campaign_id IN (${ids.map(() => '?').join(', ')})`)
      .all(startDate, endDate, ...ids) as Array<{ campaignId: string; itemKey: string; statDate: string; status: string | null }>
  },
  /** 核对停素材成没成用：只读指定几条素材最近的状态 */
  listCreativeStatusRows(campaignId: string, creativeIds: string[], productIds: string[], since: string) {
    if (!creativeIds.length) return []
    const scope = productIds.length ? ` AND item_group_id IN (${productIds.map(() => '?').join(', ')})` : ''
    return getDatabase().prepare(`SELECT campaign_id AS campaignId, creative_id AS itemKey, item_group_id AS product, stat_date AS statDate, synced_at AS syncedAt, cost, ${CREATIVE_STATUS_SQL} AS status FROM gmv_creative_metrics WHERE campaign_id = ? AND creative_id IN (${creativeIds.map(() => '?').join(', ')}) AND stat_day >= ?${scope}`)
      .all(campaignId, ...creativeIds, since, ...productIds) as Array<{ campaignId: string; itemKey: string; product: string; statDate: string; syncedAt: number; cost: number; status: string | null }>
  },
  /** 算毛利用的素材汇总：每个计划、每个商品一行，只有花费、成交、出单（不读 payload） */
  listCreativeProfitTotals(startDate: string, endDate: string, campaignIds: string[]) {
    const ids = [...new Set(campaignIds.filter(Boolean))]
    // `+campaign_id`：别让数据库按计划去走旧索引（那样每行都要读 payload），按日期走覆盖索引
    const scope = ids.length ? ` AND +campaign_id IN (${ids.map(() => '?').join(', ')})` : ''
    const rows = getDatabase().prepare(`SELECT campaign_id AS campaignId, item_group_id AS itemGroupId, MAX(store_id) AS storeId, MAX(stat_date) AS statDate,
        SUM(cost) AS cost, SUM(gross_revenue) AS revenue, SUM(orders) AS orders
      FROM gmv_creative_metrics WHERE stat_day >= ? AND stat_day <= ?${scope}
      GROUP BY campaign_id, item_group_id`)
      .all(startDate, endDate, ...ids) as Array<{ campaignId: string; itemGroupId: string; storeId: string; statDate: string; cost: number; revenue: number; orders: number }>
    return rows.map((row) => ({ campaignId: String(row.campaignId), itemGroupId: String(row.itemGroupId || ''), storeId: String(row.storeId || ''), statDate: String(row.statDate), cost: Number(row.cost) || 0, revenue: Number(row.revenue) || 0, orders: Number(row.orders) || 0 }))
  },
  /** 商品分析用：每个计划、每个商品、每天一行，外加这段时间有多少条素材（不读 payload） */
  listCreativeProductDaily(startDate: string, endDate: string, campaignIds: string[]) {
    const ids = [...new Set(campaignIds.filter(Boolean))]
    if (!ids.length) return { days: [], creativeCounts: new Map<string, number>() }
    const where = `stat_day >= ? AND stat_day <= ? AND +campaign_id IN (${ids.map(() => '?').join(', ')})`
    const days = getDatabase().prepare(`SELECT campaign_id AS campaignId, item_group_id AS itemGroupId, stat_date AS statDate, MAX(store_id) AS storeId,
        SUM(cost) AS cost, SUM(gross_revenue) AS revenue, SUM(orders) AS orders
      FROM gmv_creative_metrics WHERE ${where}
      GROUP BY campaign_id, item_group_id, stat_date ORDER BY stat_date DESC`)
      .all(startDate, endDate, ...ids) as Array<{ campaignId: string; itemGroupId: string; statDate: string; storeId: string; cost: number; revenue: number; orders: number }>
    const counts = getDatabase().prepare(`SELECT campaign_id AS campaignId, item_group_id AS itemGroupId, COUNT(DISTINCT creative_id) AS n
      FROM gmv_creative_metrics WHERE ${where} GROUP BY campaign_id, item_group_id`)
      .all(startDate, endDate, ...ids) as Array<{ campaignId: string; itemGroupId: string; n: number }>
    return { days, creativeCounts: new Map(counts.map((row) => [`${row.campaignId}:${row.itemGroupId}`, Number(row.n) || 0])) }
  },
  /** 成本表里没有名字的商品，从素材日报的原始返回里找名字（最新一天的优先） */
  creativeProductNames(startDate: string, endDate: string, productIds: string[]) {
    const names = new Map<string, string>()
    const ids = [...new Set(productIds.filter(Boolean))]
    for (let index = 0; index < ids.length; index += 500) {
      const chunk = ids.slice(index, index + 500)
      const rows = getDatabase().prepare(`SELECT campaign_id AS campaignId, item_group_id AS itemGroupId,
          COALESCE(NULLIF(json_extract(payload, '$.raw.product_name'), ''), NULLIF(json_extract(payload, '$.raw.product_title'), ''), NULLIF(json_extract(payload, '$.raw.item_group_name'), ''), NULLIF(json_extract(payload, '$.raw.item_name'), '')) AS name
        FROM gmv_creative_metrics WHERE stat_day >= ? AND stat_day <= ? AND item_group_id IN (${chunk.map(() => '?').join(', ')}) ORDER BY stat_date DESC`)
        .all(startDate, endDate, ...chunk) as Array<{ campaignId: string; itemGroupId: string; name: string | null }>
      for (const row of rows) {
        const key = `${row.campaignId}:${row.itemGroupId}`
        const name = String(row.name ?? '').trim()
        if (name && !names.has(key)) names.set(key, name)
      }
    }
    return names
  },
  listCreativeMetricAggregatesRange(startDate: string, endDate: string, input?: { campaignIds?: string[]; storeId?: string; source?: string }) {
    const conditions = ['stat_day >= ?', 'stat_day <= ?']
    const parameters: string[] = [startDate, endDate]
    const campaignIds = [...new Set((input?.campaignIds || []).filter(Boolean))]
    if (campaignIds.length) {
      conditions.push(`campaign_id IN (${campaignIds.map(() => '?').join(', ')})`)
      parameters.push(...campaignIds)
    }
    if (input?.storeId && input.storeId !== 'all') { conditions.push('store_id = ?'); parameters.push(input.storeId) }
    if (input?.source && input.source !== 'all') { conditions.push('source = ?'); parameters.push(input.source) }
    const rows = getDatabase().prepare(`
      WITH ranked AS (
        SELECT payload, campaign_id, creative_id, item_group_id, stat_date, stat_day,
          cost, gross_revenue, orders, ctr, conversion_rate, play_2s_rate, play_depth,
          ROW_NUMBER() OVER (
            PARTITION BY campaign_id, creative_id, item_group_id
            ORDER BY stat_date DESC, synced_at DESC
          ) AS row_rank
        FROM gmv_creative_metrics
        WHERE ${conditions.join(' AND ')}
      )
      SELECT
        MAX(CASE WHEN row_rank = 1 THEN payload END) AS sample_payload,
        SUM(cost) AS cost,
        SUM(gross_revenue) AS revenue,
        SUM(orders) AS orders,
        AVG(ctr) AS ctr,
        AVG(conversion_rate) AS conversion_rate,
        AVG(play_2s_rate) AS play_2s_rate,
        AVG(play_depth) AS play_depth,
        COUNT(*) AS samples,
        COUNT(DISTINCT stat_day) AS days
      FROM ranked
      GROUP BY campaign_id, creative_id, item_group_id
    `).all(...parameters) as any[]
    return rows.map((row) => ({
      sample: JSON.parse(String(row.sample_payload)) as GmvMaxCreativeMetric,
      cost: Number(row.cost) || 0,
      revenue: Number(row.revenue) || 0,
      orders: Number(row.orders) || 0,
      ctr: Number(row.ctr) || 0,
      conversionRate: Number(row.conversion_rate) || 0,
      play2sRate: Number(row.play_2s_rate) || 0,
      playDepth: Number(row.play_depth) || 0,
      samples: Number(row.samples) || 0,
      days: Number(row.days) || 0,
    }))
  },
  listCreativeMetricAggregatePage(startDate: string, endDate: string, input?: {
    page?: number
    pageSize?: number
    campaignIds?: string[]
    storeId?: string
    source?: string
    state?: string
    segment?: string
    search?: string
    minSpend?: number
    minOrders?: number
    minRoi?: number
    maxCpa?: number
    minCtr?: number
    sortBy?: string
    sortDirection?: 'asc' | 'desc'
  }) {
    const page = Math.max(1, Math.trunc(Number(input?.page || 1)))
    const pageSize = Math.max(1, Math.min(100, Math.trunc(Number(input?.pageSize || 25))))
    const baseConditions = ['cm.stat_day >= ?', 'cm.stat_day <= ?']
    const baseParameters: Array<string | number> = [startDate, endDate]
    const campaignIds = [...new Set((input?.campaignIds || []).filter(Boolean))]
    if (campaignIds.length) {
      baseConditions.push(`cm.campaign_id IN (${campaignIds.map(() => '?').join(', ')})`)
      baseParameters.push(...campaignIds)
    }
    if (input?.storeId && input.storeId !== 'all') { baseConditions.push('cm.store_id = ?'); baseParameters.push(input.storeId) }
    if (input?.source && input.source !== 'all') { baseConditions.push('cm.source = ?'); baseParameters.push(input.source) }

    const filters: string[] = []
    const filterParameters: Array<string | number> = []
    // Metric filters shared by the fast aggregate query and the enriched query.
    const metricFilters: string[] = []
    const metricParameters: Array<string | number> = []
    const search = String(input?.search || '').trim().toLowerCase()
    if (search) {
      filters.push(`(LOWER((SELECT m.payload FROM gmv_creative_metrics m WHERE m.rowid = enriched.metric_row)) LIKE ? OR LOWER(campaign_name) LIKE ? OR LOWER(asset_name) LIKE ?)`)
      filterParameters.push(`%${search}%`, `%${search}%`, `%${search}%`)
    }
    // A comma-separated list lets one simple status tab cover several intelligence states (e.g. "winner,stable").
    const states = [...new Set(String(input?.state || '').split(',').map((item) => item.trim()).filter((item) => item && item !== 'all'))]
    if (states.length) {
      const placeholders = states.map(() => '?').join(', ')
      filters.push(`(intelligence_state IN (${placeholders}) OR derived_label IN (${placeholders}))`)
      filterParameters.push(...states, ...states)
    }
    if (Number(input?.minSpend) > 0) { metricFilters.push('cost >= ?'); metricParameters.push(Number(input?.minSpend)) }
    if (Number(input?.minOrders) > 0) { metricFilters.push('orders >= ?'); metricParameters.push(Number(input?.minOrders)) }
    if (Number(input?.minRoi) > 0) { metricFilters.push('roi >= ?'); metricParameters.push(Number(input?.minRoi)) }
    if (Number(input?.maxCpa) > 0) { metricFilters.push('cpa <= ?'); metricParameters.push(Number(input?.maxCpa)) }
    if (Number(input?.minCtr) > 0) { metricFilters.push('ctr >= ?'); metricParameters.push(Number(input?.minCtr)) }
    filters.push(...metricFilters)
    filterParameters.push(...metricParameters)

    const sortExpressions: Record<string, string> = {
      creativeName: 'asset_name', grossRevenue: 'revenue', cost: 'cost', orders: 'orders', roi: 'roi', cpa: 'cpa',
      ctr: 'ctr', playDepth: 'play_depth', intelligenceScore: 'intelligence_score', intelligenceRoiTrend: 'intelligence_roi_trend',
    }
    const sortExpression = sortExpressions[String(input?.sortBy || '')] || 'revenue'
    const sortDirection = input?.sortDirection === 'asc' ? 'ASC' : 'DESC'
    const requiresEnrichment = Boolean(input?.state && input.state !== 'all')
      || ['creativeName', 'intelligenceScore', 'intelligenceRoiTrend'].includes(String(input?.sortBy || ''))

    if (!requiresEnrichment) {
      // Plain-language segments from the ad data itself, so they work before any product cost is entered:
      // new = first spend ever falls in the last 7 days of the range, no_orders = spent without orders,
      // earning = 3+ orders and ROI at least 80% of the scope's own ROI, average = everything else.
      const newSince = shiftIsoDay(endDate, -6)
      const segment = GMV_MAX_CREATIVE_SEGMENTS.includes(String(input?.segment) as GmvMaxCreativeSegment) ? String(input?.segment) : ''
      const scopedFilters = [...metricFilters]
      const scopedParameters: Array<string | number> = [...metricParameters]
      if (search) {
        scopedFilters.unshift(`(aggregated.creative_id LIKE ? OR aggregated.item_group_id LIKE ?
          OR aggregated.campaign_id IN (SELECT c.id FROM gmv_campaigns c WHERE LOWER(COALESCE(json_extract(c.payload, '$.name'), '')) LIKE ?)
          OR (aggregated.store_id, aggregated.item_group_id) IN (SELECT pc.store_id, pc.product_id FROM gmv_product_costs pc
            WHERE LOWER(COALESCE(json_extract(pc.payload, '$.productName'), '')) LIKE ?)
          OR (aggregated.store_id, aggregated.creative_id) IN (SELECT ca.store_id, json_extract(ca.payload, '$.creativeId') FROM gmv_creative_assets ca
            WHERE COALESCE(json_extract(ca.payload, '$.campaignId'), '') = '' AND LOWER(COALESCE(json_extract(ca.payload, '$.name'), '')) LIKE ?)
          OR (aggregated.store_id, aggregated.creative_id, aggregated.campaign_id) IN (SELECT ca.store_id, json_extract(ca.payload, '$.creativeId'), json_extract(ca.payload, '$.campaignId') FROM gmv_creative_assets ca
            WHERE LOWER(COALESCE(json_extract(ca.payload, '$.name'), '')) LIKE ?))`)
        // 名字对得上的计划、商品、素材先各查一次再比对；逐个素材去翻这几张表要好几分钟
        // The creative (video) name lives in gmv_creative_assets; the enriched path searches it as asset_name.
        scopedParameters.unshift(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`)
      }
      const segmentedSql = `
        WITH aggregated AS (
          SELECT cm.campaign_id, cm.creative_id, cm.item_group_id,
            MAX(cm.store_id) AS store_id,
            MIN(cm.stat_day) AS first_day,
            SUM(cm.cost) AS cost,
            SUM(cm.gross_revenue) AS revenue,
            SUM(cm.orders) AS orders,
            AVG(cm.ctr) AS ctr,
            AVG(cm.conversion_rate) AS conversion_rate,
            AVG(cm.play_2s_rate) AS play_2s_rate,
            AVG(cm.play_depth) AS play_depth,
            COUNT(*) AS samples,
            COUNT(DISTINCT cm.stat_day) AS days
          FROM gmv_creative_metrics cm
          WHERE ${baseConditions.join(' AND ')}
          GROUP BY cm.campaign_id, cm.creative_id, cm.item_group_id
        ), scoped AS (
          SELECT aggregated.*,
            CASE WHEN aggregated.cost > 0 THEN aggregated.revenue / aggregated.cost ELSE 0 END AS roi,
            CASE WHEN aggregated.orders > 0 THEN aggregated.cost / aggregated.orders ELSE 0 END AS cpa
          FROM aggregated
          ${scopedFilters.length ? `WHERE ${scopedFilters.join(' AND ')}` : ''}
        ), totals AS (
          SELECT CASE WHEN SUM(cost) > 0 THEN SUM(revenue) / SUM(cost) ELSE 0 END AS scope_roi FROM scoped
        ), segmented AS MATERIALIZED (
          SELECT scoped.*, totals.scope_roi,
            CASE
              WHEN scoped.first_day >= ? AND NOT EXISTS (
                SELECT 1 FROM gmv_creative_metrics earlier
                WHERE earlier.creative_id = scoped.creative_id AND earlier.stat_day < scoped.first_day
                  AND earlier.campaign_id = scoped.campaign_id
              ) THEN 'new'
              WHEN scoped.orders = 0 AND scoped.cost > 0 THEN 'no_orders'
              WHEN scoped.orders >= 3 AND scoped.roi >= totals.scope_roi * 0.8 THEN 'earning'
              ELSE 'average'
            END AS segment
          FROM scoped, totals
        )
      `
      const segmentedParameters = [...baseParameters, ...scopedParameters, newSince]
      const combined = getDatabase().prepare(`${segmentedSql}
        SELECT seg.segments_json, page.* FROM (
          SELECT json_group_array(json_object('segment', segment, 'total', total, 'cost', cost, 'revenue', revenue, 'orders', orders, 'scope_roi', scope_roi)) AS segments_json FROM (
            SELECT segment, COUNT(*) AS total, SUM(cost) AS cost, SUM(revenue) AS revenue, SUM(orders) AS orders, MAX(scope_roi) AS scope_roi FROM segmented GROUP BY segment)
        ) seg LEFT JOIN (
        SELECT *, COUNT(*) OVER() AS total_count, SUM(cost) OVER() AS total_cost,
          SUM(revenue) OVER() AS total_revenue, SUM(orders) OVER() AS total_orders
        FROM segmented ${segment ? 'WHERE segment = ?' : ''}
        ORDER BY ${sortExpression} ${sortDirection}, creative_id ASC
        LIMIT ? OFFSET ?
        ) page ON 1 ORDER BY ${sortExpression} ${sortDirection}, creative_id ASC
      `).all(...segmentedParameters, ...(segment ? [segment] : []), pageSize, (page - 1) * pageSize) as any[]
      // 各分段的合计跟这一页一起算，不用把整段统计跑两遍
      const rows = combined.filter((row) => row.creative_id !== null)
      const segmentRows = JSON.parse(String(combined[0]?.segments_json || '[]')) as Array<{ segment: string; total: number; cost: number; revenue: number; orders: number; scope_roi: number }>
      const segments = Object.fromEntries(GMV_MAX_CREATIVE_SEGMENTS.map((key) => [key, 0])) as Record<GmvMaxCreativeSegment, number>
      const overall = { count: 0, cost: 0, revenue: 0, orders: 0, roi: 0 }
      for (const entry of segmentRows) {
        if (entry.segment in segments) segments[entry.segment as GmvMaxCreativeSegment] = Number(entry.total) || 0
        overall.count += Number(entry.total) || 0
        overall.cost += Number(entry.cost) || 0
        overall.revenue += Number(entry.revenue) || 0
        overall.orders += Number(entry.orders) || 0
        overall.roi = Number(entry.scope_roi) || 0
      }
      const sampleStatement = getDatabase().prepare(`
        SELECT payload FROM gmv_creative_metrics
        WHERE campaign_id = ? AND creative_id = ? AND item_group_id = ? AND stat_day >= ? AND stat_day <= ?
        ORDER BY stat_date DESC, synced_at DESC LIMIT 1
      `)
      const summary = rows[0] || { total_count: 0, total_cost: 0, total_revenue: 0, total_orders: 0 }
      return {
        items: rows.map((row) => {
          const sample = sampleStatement.get(row.campaign_id, row.creative_id, row.item_group_id, startDate, endDate) as { payload?: string } | undefined
          return {
            sample: JSON.parse(String(sample?.payload || '{}')) as GmvMaxCreativeMetric,
            cost: Number(row.cost) || 0,
            revenue: Number(row.revenue) || 0,
            orders: Number(row.orders) || 0,
            ctr: Number(row.ctr) || 0,
            conversionRate: Number(row.conversion_rate) || 0,
            play2sRate: Number(row.play_2s_rate) || 0,
            playDepth: Number(row.play_depth) || 0,
            samples: Number(row.samples) || 0,
            days: Number(row.days) || 0,
            segment: String(row.segment) as GmvMaxCreativeSegment,
          }
        }),
        total: Number(summary.total_count) || 0,
        summary: { cost: Number(summary.total_cost) || 0, revenue: Number(summary.total_revenue) || 0, orders: Number(summary.total_orders) || 0 },
        segments,
        overall,
        page,
        pageSize,
      }
    }

    // 中间只带行号和名字，原始数据等分好页再按行取；几张对照表先整理成一行一条，才能按键直接找到
    const commonSql = `
      WITH ranked AS (
        SELECT cm.rowid AS metric_row, cm.store_id, ${CREATIVE_NAME_SQL} AS creative_name, cm.campaign_id, cm.creative_id, cm.item_group_id, cm.stat_date, cm.stat_day, cm.synced_at,
          cm.cost, cm.gross_revenue, cm.orders, cm.ctr, cm.conversion_rate, cm.play_2s_rate, cm.play_depth,
          ROW_NUMBER() OVER (
            PARTITION BY +cm.campaign_id, +cm.creative_id, +cm.item_group_id
            ORDER BY cm.stat_date DESC, cm.synced_at DESC
          ) AS row_rank
        FROM gmv_creative_metrics cm ${hasCreativeCoverIndex(getDatabase()) ? `INDEXED BY ${CREATIVE_COVER_INDEX}` : ''}
        WHERE ${baseConditions.join(' AND ')}
      ), aggregated AS MATERIALIZED (
        SELECT campaign_id, creative_id, item_group_id,
          MAX(CASE WHEN row_rank = 1 THEN metric_row END) AS metric_row,
          MAX(CASE WHEN row_rank = 1 THEN store_id END) AS store_id,
          MAX(CASE WHEN row_rank = 1 THEN creative_name END) AS creative_name,
          SUM(cost) AS cost,
          SUM(gross_revenue) AS revenue,
          SUM(orders) AS orders,
          AVG(ctr) AS ctr,
          AVG(conversion_rate) AS conversion_rate,
          AVG(play_2s_rate) AS play_2s_rate,
          AVG(play_depth) AS play_depth,
          COUNT(*) AS samples,
          COUNT(DISTINCT stat_day) AS days
        FROM ranked
        GROUP BY campaign_id, creative_id, item_group_id
      ), latest_insights AS MATERIALIZED (
        SELECT * FROM (SELECT campaign_id, CAST(json_extract(payload, '$.creativeId') AS TEXT) AS creative_id, CAST(COALESCE(json_extract(payload, '$.itemGroupId'), '') AS TEXT) AS item_group_id,
          json_extract(payload, '$.state') AS state, json_extract(payload, '$.score') AS score, json_extract(payload, '$.roiTrendPercent') AS roi_trend,
          ROW_NUMBER() OVER (
            PARTITION BY campaign_id, json_extract(payload, '$.creativeId'), COALESCE(json_extract(payload, '$.itemGroupId'), '')
            ORDER BY analyzed_at DESC
          ) AS row_rank
        FROM gmv_creative_insights) WHERE row_rank = 1
      ), latest_learning AS MATERIALIZED (
        SELECT * FROM (SELECT campaign_id, json_extract(payload, '$.profitFloor') AS profit_floor, ROW_NUMBER() OVER (PARTITION BY campaign_id ORDER BY analyzed_at DESC) AS row_rank
        FROM gmv_learning_snapshots) WHERE row_rank = 1
      ), latest_assets AS MATERIALIZED (
        SELECT * FROM (SELECT store_id, CAST(json_extract(payload, '$.creativeId') AS TEXT) AS creative_id, CAST(COALESCE(json_extract(payload, '$.campaignId'), '') AS TEXT) AS campaign_id,
          json_extract(payload, '$.name') AS name,
          ROW_NUMBER() OVER (
            PARTITION BY store_id, json_extract(payload, '$.creativeId'), COALESCE(json_extract(payload, '$.campaignId'), '')
            ORDER BY synced_at DESC
          ) AS row_rank
        FROM gmv_creative_assets) WHERE row_rank = 1
      ), enriched AS (
        SELECT aggregated.*,
          CASE WHEN aggregated.cost > 0 THEN aggregated.revenue / aggregated.cost ELSE 0 END AS roi,
          CASE WHEN aggregated.orders > 0 THEN aggregated.cost / aggregated.orders ELSE 0 END AS cpa,
          COALESCE(li.state, 'testing') AS intelligence_state,
          CAST(COALESCE(li.score, '0') AS REAL) AS intelligence_score,
          CAST(COALESCE(li.roi_trend, '0') AS REAL) AS intelligence_roi_trend,
          COALESCE(json_extract(c.payload, '$.name'), aggregated.campaign_id) AS campaign_name,
          COALESCE(
            NULLIF(aggregated.creative_name, ''),
            NULLIF(campaign_asset.name, ''),
            NULLIF(default_asset.name, ''),
            aggregated.creative_id
          ) AS asset_name,
          CASE
            WHEN aggregated.orders >= 3 AND (CASE WHEN aggregated.cost > 0 THEN aggregated.revenue / aggregated.cost ELSE 0 END) >= CAST(COALESCE(ll.profit_floor, json_extract(p.payload, '$.minRoi'), '0') AS REAL) THEN 'winner'
            WHEN aggregated.orders = 0 AND CAST(COALESCE(json_extract(p.payload, '$.creativeTestBudget'), '0') AS REAL) > 0 AND aggregated.cost >= CAST(COALESCE(json_extract(p.payload, '$.creativeTestBudget'), '0') AS REAL) THEN 'waste'
            WHEN aggregated.orders < 3 AND (CAST(COALESCE(json_extract(p.payload, '$.creativeTestBudget'), '0') AS REAL) <= 0 OR aggregated.cost < CAST(COALESCE(json_extract(p.payload, '$.creativeTestBudget'), '0') AS REAL)) THEN 'testing'
            ELSE 'watch'
          END AS derived_label
        FROM aggregated
        LEFT JOIN gmv_campaigns c ON c.id = aggregated.campaign_id
        LEFT JOIN gmv_policies p ON p.campaign_id = aggregated.campaign_id
        LEFT JOIN latest_learning ll ON ll.campaign_id = aggregated.campaign_id
        LEFT JOIN latest_assets campaign_asset ON campaign_asset.store_id = aggregated.store_id
          AND campaign_asset.creative_id = aggregated.creative_id AND campaign_asset.campaign_id = aggregated.campaign_id
        LEFT JOIN latest_assets default_asset ON default_asset.store_id = aggregated.store_id
          AND default_asset.creative_id = aggregated.creative_id AND default_asset.campaign_id = ''
        LEFT JOIN latest_insights li ON li.campaign_id = aggregated.campaign_id
          AND li.creative_id = aggregated.creative_id AND li.item_group_id = aggregated.item_group_id
      ), filtered AS (
        SELECT * FROM enriched${filters.length ? ` WHERE ${filters.join(' AND ')}` : ''}
      )
    `
    const parameters = [...baseParameters, ...filterParameters]
    const rows = getDatabase().prepare(`${commonSql} SELECT page.*, (SELECT m.payload FROM gmv_creative_metrics m WHERE m.rowid = page.metric_row) AS sample_payload FROM (
      SELECT *, COUNT(*) OVER() AS total_count, SUM(cost) OVER() AS total_cost, SUM(revenue) OVER() AS total_revenue, SUM(orders) OVER() AS total_orders
      FROM filtered ORDER BY ${sortExpression} ${sortDirection}, asset_name ASC LIMIT ? OFFSET ?) page ORDER BY ${sortExpression} ${sortDirection}, asset_name ASC`)
      .all(...parameters, pageSize, (page - 1) * pageSize) as any[]
    const summary = rows[0] || { total_count: 0, total_cost: 0, total_revenue: 0, total_orders: 0 }
    return {
      items: rows.map((row) => ({
        sample: JSON.parse(String(row.sample_payload)) as GmvMaxCreativeMetric,
        cost: Number(row.cost) || 0,
        revenue: Number(row.revenue) || 0,
        orders: Number(row.orders) || 0,
        ctr: Number(row.ctr) || 0,
        conversionRate: Number(row.conversion_rate) || 0,
        play2sRate: Number(row.play_2s_rate) || 0,
        playDepth: Number(row.play_depth) || 0,
        samples: Number(row.samples) || 0,
        days: Number(row.days) || 0,
      })),
      total: Number(summary.total_count) || 0,
      summary: { cost: Number(summary.total_cost) || 0, revenue: Number(summary.total_revenue) || 0, orders: Number(summary.total_orders) || 0 },
      page,
      pageSize,
    }
  },
  saveCreativeMetric(item: GmvMaxCreativeMetric) {
    creativeMetricsVersion += 1
    upsert(
      'gmv_creative_metrics',
      ['id', 'campaign_id', 'creative_id', 'item_group_id', 'store_id', 'source', 'stat_date', 'stat_day', 'cost', 'gross_revenue', 'orders', 'ctr', 'conversion_rate', 'play_2s_rate', 'play_depth', 'synced_at'],
      [item.id, item.campaignId, item.creativeId, item.itemGroupId || '', item.storeId, item.source, item.statDate, item.statDate.slice(0, 10), Number(item.cost) || 0, Number(item.grossRevenue) || 0, Number(item.orders) || 0, Number(item.ctr) || 0, Number(item.conversionRate) || 0, Number(item.play2sRate) || 0, Number(item.playDepth) || 0, item.syncedAt],
      item,
    )
    return item
  },
  removeCreativeMetric(id: string) { dataVersion += 1; creativeMetricsVersion += 1; getDatabase().prepare('DELETE FROM gmv_creative_metrics WHERE id = ?').run(id) },
  listCreativeAssets: () => list<GmvMaxCreativeAsset>('gmv_creative_assets', 'synced_at DESC'),
  listCreativeAssetsForScope(input: { storeIds: string[]; campaignIds?: string[]; creativeIds?: string[] }) {
    const storeIds = [...new Set(input.storeIds.filter(Boolean))]
    const campaignIds = [...new Set((input.campaignIds || []).filter(Boolean))]
    const creativeIds = [...new Set((input.creativeIds || []).filter(Boolean))]
    if (!storeIds.length) return [] as GmvMaxCreativeAsset[]
    const conditions = [`store_id IN (${storeIds.map(() => '?').join(', ')})`]
    const parameters: string[] = [...storeIds]
    if (campaignIds.length) {
      conditions.push(`(COALESCE(json_extract(payload, '$.campaignId'), '') = '' OR json_extract(payload, '$.campaignId') IN (${campaignIds.map(() => '?').join(', ')}))`)
      parameters.push(...campaignIds)
    }
    if (creativeIds.length) {
      conditions.push(`json_extract(payload, '$.creativeId') IN (${creativeIds.map(() => '?').join(', ')})`)
      parameters.push(...creativeIds)
    }
    return getDatabase().prepare(`SELECT payload FROM gmv_creative_assets WHERE ${conditions.join(' AND ')} ORDER BY synced_at DESC`)
      .all(...parameters)
      .map((row: any) => JSON.parse(String(row.payload)) as GmvMaxCreativeAsset)
  },
  saveCreativeAsset(item: GmvMaxCreativeAsset) { upsert('gmv_creative_assets', ['id', 'store_id', 'synced_at'], [item.id, item.storeId, item.syncedAt], item); return item },
  /** Cheap change marker per campaign (sample count and newest sync time), used to cache pacing results. */
  realtimeSampleVersions() {
    const rows = getDatabase().prepare('SELECT campaign_id, COUNT(*) AS total, MAX(synced_at) AS latest FROM gmv_realtime_samples GROUP BY campaign_id').all() as Array<{ campaign_id: string; total: number; latest: number }>
    return new Map(rows.map((row) => [String(row.campaign_id), `${row.total}:${row.latest}`]))
  },
  /** 某天以前的采样有没有变（旧采样的小结按它复用） */
  realtimeSampleVersionsBefore(day: string) {
    const rows = getDatabase().prepare('SELECT campaign_id, COUNT(*) AS total, MAX(synced_at) AS latest FROM gmv_realtime_samples WHERE stat_date < ? GROUP BY campaign_id').all(day) as Array<{ campaign_id: string; total: number; latest: number }>
    return new Map(rows.map((row) => [String(row.campaign_id), `${row.total}:${row.latest}`]))
  },
  /** 某个计划从某天起（或某天以前）的采样；实时采样攒了几万条，别每次都整份读 */
  listRealtimeSamplesSplit(campaignId: string, side: 'from' | 'before', day: string) {
    return getDatabase().prepare(`SELECT payload FROM gmv_realtime_samples WHERE campaign_id = ? AND stat_date ${side === 'from' ? '>=' : '<'} ? ORDER BY synced_at ASC`)
      .all(campaignId, day).map((row: any) => JSON.parse(String(row.payload)) as GmvMaxRealtimeSample)
  },
  listRealtimeSamples(campaignId?: string) {
    if (!campaignId) return list<GmvMaxRealtimeSample>('gmv_realtime_samples', 'synced_at DESC')
    return getDatabase().prepare('SELECT payload FROM gmv_realtime_samples WHERE campaign_id = ? ORDER BY synced_at ASC').all(campaignId).map((row: any) => JSON.parse(String(row.payload)) as GmvMaxRealtimeSample)
  },
  saveRealtimeSample(item: GmvMaxRealtimeSample) { upsert('gmv_realtime_samples', ['id', 'campaign_id', 'stat_date', 'synced_at'], [item.id, item.campaignId, item.statDate, item.syncedAt], item); return item },
  listRealtimeWindowSummaries(campaignId?: string) {
    const query = campaignId
      ? 'SELECT payload FROM gmv_realtime_window_summaries WHERE campaign_id = ? ORDER BY local_date ASC, window_key ASC'
      : 'SELECT payload FROM gmv_realtime_window_summaries ORDER BY local_date ASC, window_key ASC'
    const rows = campaignId ? getDatabase().prepare(query).all(campaignId) : getDatabase().prepare(query).all()
    return rows.map((row: any) => JSON.parse(String(row.payload)) as GmvMaxRealtimeWindowSummary)
  },
  saveRealtimeWindowSummary(item: GmvMaxRealtimeWindowSummary) {
    upsert('gmv_realtime_window_summaries', ['id', 'campaign_id', 'local_date', 'window_key', 'created_at'], [item.id, item.campaignId, item.localDate, item.windowKey, item.createdAt], item)
    return item
  },
  removeRealtimeSamplesBefore(cutoff: number) {
    const result = getDatabase().prepare('DELETE FROM gmv_realtime_samples WHERE synced_at < ?').run(cutoff) as { changes?: number }
    return Number(result?.changes || 0)
  },
  listRuleGroups: () => list<GmvMaxRuleGroup>('gmv_rule_groups'),
  saveRuleGroup(item: GmvMaxRuleGroup) { upsert('gmv_rule_groups', ['id', 'updated_at'], [item.id, item.updatedAt], item); return item },
  removeRuleGroup(id: string) { getDatabase().prepare('DELETE FROM gmv_rule_groups WHERE id = ?').run(id); getDatabase().prepare('DELETE FROM gmv_rule_bindings WHERE payload LIKE ?').run(`%\"ruleGroupId\":\"${id}\"%`) },
  listRuleBindings: () => list<GmvMaxRuleBinding>('gmv_rule_bindings'),
  saveRuleBinding(item: GmvMaxRuleBinding) { upsert('gmv_rule_bindings', ['id', 'campaign_id', 'updated_at'], [item.id, item.campaignId, item.updatedAt], item); return item },
  removeRuleBindingsForCampaign(campaignId: string) { getDatabase().prepare('DELETE FROM gmv_rule_bindings WHERE campaign_id = ?').run(campaignId) },
  listListEntries: () => list<GmvMaxListEntry>('gmv_list_entries'),
  listListEntriesForScope(storeIds: string[], campaignIds: string[]) {
    const uniqueStoreIds = [...new Set(storeIds.filter(Boolean))]
    const uniqueCampaignIds = [...new Set(campaignIds.filter(Boolean))]
    if (!uniqueStoreIds.length) return [] as GmvMaxListEntry[]
    const campaignClause = uniqueCampaignIds.length
      ? ` AND (COALESCE(json_extract(payload, '$.campaignId'), '') = '' OR json_extract(payload, '$.campaignId') IN (${uniqueCampaignIds.map(() => '?').join(', ')}))`
      : ''
    return getDatabase().prepare(`SELECT payload FROM gmv_list_entries WHERE store_id IN (${uniqueStoreIds.map(() => '?').join(', ')})${campaignClause} ORDER BY updated_at DESC`)
      .all(...uniqueStoreIds, ...uniqueCampaignIds)
      .map((row: any) => JSON.parse(String(row.payload)) as GmvMaxListEntry)
  },
  listListEntriesPage(input?: { page?: number; pageSize?: number; storeId?: string; campaignId?: string; mode?: string; entityType?: string; search?: string }) {
    const page = Math.max(1, Math.trunc(Number(input?.page || 1)))
    const pageSize = Math.max(1, Math.min(100, Math.trunc(Number(input?.pageSize || 25))))
    const conditions: string[] = []
    const parameters: Array<string | number> = []
    if (input?.storeId && input.storeId !== 'all') { conditions.push('store_id = ?'); parameters.push(input.storeId) }
    if (input?.campaignId && input.campaignId !== 'all') { conditions.push("json_extract(payload, '$.campaignId') = ?"); parameters.push(input.campaignId) }
    if (input?.mode && input.mode !== 'all') { conditions.push("json_extract(payload, '$.mode') = ?"); parameters.push(input.mode) }
    if (input?.entityType && input.entityType !== 'all') { conditions.push("json_extract(payload, '$.entityType') = ?"); parameters.push(input.entityType) }
    const search = String(input?.search || '').trim().toLowerCase()
    if (search) {
      conditions.push("(LOWER(COALESCE(json_extract(payload, '$.label'), '')) LIKE ? OR LOWER(COALESCE(json_extract(payload, '$.entityId'), '')) LIKE ?)")
      parameters.push(`%${search}%`, `%${search}%`)
    }
    const where = conditions.length ? ` WHERE ${conditions.join(' AND ')}` : ''
    const totalRow = getDatabase().prepare(`SELECT COUNT(*) AS total FROM gmv_list_entries${where}`).get(...parameters) as { total: number }
    const rows = getDatabase().prepare(`SELECT payload FROM gmv_list_entries${where} ORDER BY updated_at DESC, id ASC LIMIT ? OFFSET ?`)
      .all(...parameters, pageSize, (page - 1) * pageSize)
      .map((row: any) => JSON.parse(String(row.payload)) as GmvMaxListEntry)
    return { items: rows, total: Number(totalRow.total || 0), page, pageSize }
  },
  saveListEntry(item: GmvMaxListEntry) { upsert('gmv_list_entries', ['id', 'store_id', 'updated_at'], [item.id, item.storeId, item.updatedAt], item); return item },
  removeListEntry(id: string) { getDatabase().prepare('DELETE FROM gmv_list_entries WHERE id = ?').run(id) },
  listSessions: () => list<GmvMaxSessionSnapshot>('gmv_session_snapshots', 'synced_at DESC'),
  saveSession(item: GmvMaxSessionSnapshot) { upsert('gmv_session_snapshots', ['id', 'campaign_id', 'synced_at'], [item.id, item.campaignId, item.syncedAt], item); return item },
  getActionLock(campaignId: string, actionType: string) { const row = getDatabase().prepare('SELECT payload FROM gmv_action_locks WHERE campaign_id = ? AND action_type = ?').get(campaignId, actionType) as any; return row ? JSON.parse(String(row.payload)) as GmvMaxActionLock : null },
  listActionLocks: () => list<GmvMaxActionLock>('gmv_action_locks'),
  saveActionLock(item: GmvMaxActionLock) { upsert('gmv_action_locks', ['campaign_id', 'action_type', 'expires_at', 'updated_at'], [item.campaignId, item.actionType, item.expiresAt, item.updatedAt], item); return item },
  removeActionLock(campaignId: string, actionType: string) { getDatabase().prepare('DELETE FROM gmv_action_locks WHERE campaign_id = ? AND action_type = ?').run(campaignId, actionType) },
  /** 启动时清掉不会再看的旧记录：规则页只显示最近 5 次回测；30 天前已作废、也没被引用的 SOP 任务 */
  pruneStaleRecords(now = Date.now()) {
    const db = getDatabase()
    const before = new Date(now - 30 * 86_400_000).toISOString().slice(0, 10)
    const backtests = db.prepare('DELETE FROM gmv_backtest_results WHERE id NOT IN (SELECT id FROM gmv_backtest_results ORDER BY created_at DESC LIMIT 5)').run() as { changes: number | bigint }
    const tasks = db.prepare(`DELETE FROM gmv_sop_tasks WHERE status = 'superseded' AND local_date < ?
      AND id NOT IN (SELECT json_extract(payload, '$.taskId') FROM gmv_sop_automation_runs WHERE json_extract(payload, '$.taskId') IS NOT NULL)
      AND id NOT IN (SELECT json_extract(payload, '$.taskId') FROM gmv_sop_interventions WHERE json_extract(payload, '$.taskId') IS NOT NULL)`).run(before) as { changes: number | bigint }
    return { backtests: Number(backtests.changes), tasks: Number(tasks.changes) }
  },
  listBacktests: () => list<GmvMaxBacktestResult>('gmv_backtest_results', 'created_at DESC'),
  listRecentBacktests(limit = 20) {
    return getDatabase().prepare('SELECT payload FROM gmv_backtest_results ORDER BY created_at DESC LIMIT ?')
      .all(Math.max(1, Math.trunc(limit)))
      .map((row: any) => JSON.parse(String(row.payload)) as GmvMaxBacktestResult)
  },
  listRecentBacktestSummaries(limit = 5) {
    const recent = getDatabase().prepare('SELECT id, created_at FROM gmv_backtest_results ORDER BY created_at DESC LIMIT ?').all(Math.max(1, Math.trunc(limit))) as Array<{ id: string; created_at: number }>
    const statement = getDatabase().prepare(`
      SELECT id, created_at,
        json_extract(payload, '$.campaignId') AS campaign_id,
        json_extract(payload, '$.startDate') AS start_date,
        json_extract(payload, '$.endDate') AS end_date,
        json_extract(payload, '$.actionCount') AS action_count,
        json_extract(payload, '$.scaleUpCount') AS scale_up_count,
        json_extract(payload, '$.scaleDownCount') AS scale_down_count,
        json_extract(payload, '$.holdCount') AS hold_count,
        json_extract(payload, '$.blockedCount') AS blocked_count,
        json_extract(payload, '$.stageTransitions') AS stage_transitions,
        json_extract(payload, '$.productGateBlockCount') AS product_gate_block_count,
        json_extract(payload, '$.productQualifiedDays') AS product_qualified_days,
        json_extract(payload, '$.productTestingDays') AS product_testing_days,
        json_extract(payload, '$.productRiskDays') AS product_risk_days,
        json_extract(payload, '$.productCostBlockedDays') AS product_cost_blocked_days,
        json_extract(payload, '$.productEvidenceMissingDays') AS product_evidence_missing_days,
        json_extract(payload, '$.projectedProfitDelta') AS projected_profit_delta
      FROM gmv_backtest_results WHERE id = ?
    `)
    const summarize = (row: any) => ({
      id: String(row.id),
      campaignId: row.campaign_id ? String(row.campaign_id) : undefined,
      startDate: String(row.start_date || ''),
      endDate: String(row.end_date || ''),
      actionCount: Number(row.action_count) || 0,
      scaleUpCount: Number(row.scale_up_count) || 0,
      scaleDownCount: Number(row.scale_down_count) || 0,
      holdCount: Number(row.hold_count) || 0,
      blockedCount: Number(row.blocked_count) || 0,
      stageTransitions: Number(row.stage_transitions) || 0,
      productGateBlockCount: Number(row.product_gate_block_count) || 0,
      productQualifiedDays: Number(row.product_qualified_days) || 0,
      productTestingDays: Number(row.product_testing_days) || 0,
      productRiskDays: Number(row.product_risk_days) || 0,
      productCostBlockedDays: Number(row.product_cost_blocked_days) || 0,
      productEvidenceMissingDays: Number(row.product_evidence_missing_days) || 0,
      projectedProfitDelta: String(row.projected_profit_delta || '0'),
      details: {},
      createdAt: Number(row.created_at) || 0,
    }) satisfies GmvMaxBacktestResult
    // 一条回测结果有 1 MB 多，存下来就不再变：算过的小结记着
    const summaries = recent.map(({ id, created_at }) => {
      const key = `${id}:${created_at}`
      const summary = backtestSummaries.get(key) || summarize(statement.get(id))
      return [key, summary] as const
    })
    backtestSummaries.clear()
    for (const [key, summary] of summaries) backtestSummaries.set(key, summary)
    return summaries.map(([, summary]) => ({ ...summary }))
  },
  saveBacktest(item: GmvMaxBacktestResult) { upsert('gmv_backtest_results', ['id', 'created_at'], [item.id, item.createdAt], item); return item },
  listNotificationConfigs: () => list<GmvMaxNotificationConfig>('gmv_notification_configs'),
  saveNotificationConfig(item: GmvMaxNotificationConfig) { upsert('gmv_notification_configs', ['id', 'updated_at'], [item.id, item.updatedAt], item); return item },
  listNotifications: () => list<GmvMaxNotificationRecord>('gmv_notification_records', 'created_at DESC'),
  listRecentNotifications(limit = 100) {
    return getDatabase().prepare('SELECT payload FROM gmv_notification_records ORDER BY created_at DESC LIMIT ?')
      .all(Math.max(1, Math.trunc(limit)))
      .map((row: any) => JSON.parse(String(row.payload)) as GmvMaxNotificationRecord)
  },
  saveNotification(item: GmvMaxNotificationRecord) { upsert('gmv_notification_records', ['id', 'status', 'created_at'], [item.id, item.status, item.createdAt], item); return item },
  getRuntimeState() {
    const row = getDatabase().prepare('SELECT payload FROM gmv_runtime_state WHERE id = ?').get('default') as any
    return row ? JSON.parse(String(row.payload)) as GmvMaxSchedulerState : null
  },
  saveRuntimeState(item: GmvMaxSchedulerState) {
    upsert('gmv_runtime_state', ['id', 'updated_at'], ['default', item.updatedAt], item)
    return item
  },
  /** Small keyed JSON records (V2 settings, manual change log) stored next to the scheduler state. */
  getRuntimeRecord<T>(id: string): T | null {
    const row = getDatabase().prepare('SELECT payload FROM gmv_runtime_state WHERE id = ?').get(id) as any
    return row ? JSON.parse(String(row.payload)) as T : null
  },
  saveRuntimeRecord<T>(id: string, payload: T) {
    upsert('gmv_runtime_state', ['id', 'updated_at'], [id, Date.now()], payload)
    return payload
  },
  listLearningSnapshots(campaignId?: string) {
    if (!campaignId) return list<GmvMaxLearningSnapshot>('gmv_learning_snapshots', 'analyzed_at DESC')
    return getDatabase().prepare('SELECT payload FROM gmv_learning_snapshots WHERE campaign_id = ? ORDER BY analyzed_at DESC').all(campaignId).map((row: any) => JSON.parse(String(row.payload)) as GmvMaxLearningSnapshot)
  },
  /** 每个计划最新一次的学习期快照（历史快照有一万多条，不全读） */
  listLatestLearningSnapshots() {
    return getDatabase().prepare(`SELECT payload FROM gmv_learning_snapshots WHERE rowid IN (
        SELECT (SELECT rowid FROM gmv_learning_snapshots latest WHERE latest.campaign_id = campaigns.campaign_id ORDER BY analyzed_at DESC LIMIT 1)
        FROM (SELECT DISTINCT campaign_id FROM gmv_learning_snapshots) campaigns)
      ORDER BY analyzed_at DESC`).all().map((row: any) => JSON.parse(String(row.payload)) as GmvMaxLearningSnapshot)
  },
  listLearningSnapshotsForCampaigns(campaignIds: string[]) {
    const uniqueIds = [...new Set(campaignIds.filter(Boolean))]
    if (!uniqueIds.length) return [] as GmvMaxLearningSnapshot[]
    return getDatabase().prepare(`SELECT payload FROM gmv_learning_snapshots WHERE campaign_id IN (${uniqueIds.map(() => '?').join(', ')}) ORDER BY analyzed_at DESC`)
      .all(...uniqueIds)
      .map((row: any) => JSON.parse(String(row.payload)) as GmvMaxLearningSnapshot)
  },
  saveLearningSnapshot(item: GmvMaxLearningSnapshot) { upsert('gmv_learning_snapshots', ['id', 'campaign_id', 'analyzed_at'], [item.id, item.campaignId, item.analyzedAt], item); return item },
  listActionOutcomes(campaignId?: string) {
    if (!campaignId) return list<GmvMaxActionOutcome>('gmv_action_outcomes', 'measured_at DESC')
    return getDatabase().prepare('SELECT payload FROM gmv_action_outcomes WHERE campaign_id = ? ORDER BY measured_at DESC').all(campaignId).map((row: any) => JSON.parse(String(row.payload)) as GmvMaxActionOutcome)
  },
  saveActionOutcome(item: GmvMaxActionOutcome) { upsert('gmv_action_outcomes', ['id', 'recommendation_id', 'campaign_id', 'measured_at'], [item.id, item.recommendationId, item.campaignId, item.measuredAt], item); return item },
  listCreativeInsights: () => list<GmvMaxCreativeInsight>('gmv_creative_insights', 'analyzed_at DESC'),
  listCreativeInsightsForCampaigns(campaignIds: string[]) {
    const uniqueIds = [...new Set(campaignIds.filter(Boolean))]
    if (!uniqueIds.length) return [] as GmvMaxCreativeInsight[]
    return getDatabase().prepare(`SELECT payload FROM gmv_creative_insights WHERE campaign_id IN (${uniqueIds.map(() => '?').join(', ')}) ORDER BY analyzed_at DESC`)
      .all(...uniqueIds)
      .map((row: any) => JSON.parse(String(row.payload)) as GmvMaxCreativeInsight)
  },
  saveCreativeInsight(item: GmvMaxCreativeInsight) { upsert('gmv_creative_insights', ['id', 'campaign_id', 'analyzed_at'], [item.id, item.campaignId, item.analyzedAt], item); return item },
  clearCreativeInsights() { getDatabase().prepare('DELETE FROM gmv_creative_insights').run() },
  listPortfolioPlans: () => list<GmvMaxPortfolioPlan>('gmv_portfolio_plans', 'analyzed_at DESC'),
  getPortfolioPlan(id: string) { const row = getDatabase().prepare('SELECT payload FROM gmv_portfolio_plans WHERE id = ?').get(id) as any; return row ? JSON.parse(String(row.payload)) as GmvMaxPortfolioPlan : null },
  savePortfolioPlan(item: GmvMaxPortfolioPlan) { upsert('gmv_portfolio_plans', ['id', 'store_id', 'analyzed_at'], [item.id, item.storeId, item.analyzedAt], item); return item },
  clearPortfolioPlans() { getDatabase().prepare('DELETE FROM gmv_portfolio_plans').run() },
  clearPortfolioDrafts() { getDatabase().prepare("DELETE FROM gmv_portfolio_plans WHERE payload LIKE '%\"status\":\"proposed\"%' OR payload LIKE '%\"status\":\"blocked\"%'").run() },
  listSopInstances: () => list<GmvMaxSopInstance>('gmv_sop_instances'),
  getSopInstance(id: string) { const row = getDatabase().prepare('SELECT payload FROM gmv_sop_instances WHERE id = ?').get(id) as any; return row ? JSON.parse(String(row.payload)) as GmvMaxSopInstance : null },
  saveSopInstance(item: GmvMaxSopInstance) { upsert('gmv_sop_instances', ['id', 'campaign_id', 'status', 'updated_at'], [item.id, item.campaignId, item.status, item.updatedAt], item); return item },
  listMatureAssessments: () => list<GmvMaxMatureAssessment>('gmv_mature_assessments'),
  saveMatureAssessment(item: GmvMaxMatureAssessment) { upsert('gmv_mature_assessments', ['id', 'campaign_id', 'sop_instance_id', 'stat_date', 'updated_at'], [item.id, item.campaignId, item.sopInstanceId, item.statDate, item.updatedAt], item); return item },
  listSopInterventions: () => list<GmvMaxSopIntervention>('gmv_sop_interventions'),
  getSopIntervention(id: string) { const row = getDatabase().prepare('SELECT payload FROM gmv_sop_interventions WHERE id = ?').get(id) as any; return row ? JSON.parse(String(row.payload)) as GmvMaxSopIntervention : null },
  saveSopIntervention(item: GmvMaxSopIntervention) { upsert('gmv_sop_interventions', ['id', 'campaign_id', 'sop_instance_id', 'status', 'updated_at'], [item.id, item.campaignId, item.sopInstanceId, item.status, item.updatedAt], item); return item },
  listSopAutomationRuns: () => list<GmvMaxSopAutomationRun>('gmv_sop_automation_runs'),
  saveSopAutomationRun(item: GmvMaxSopAutomationRun) { upsert('gmv_sop_automation_runs', ['id', 'campaign_id', 'sop_instance_id', 'local_date', 'status', 'updated_at'], [item.id, item.campaignId, item.sopInstanceId, item.localDate, item.status, item.updatedAt], item); return item },
  listSopTasks: () => list<GmvMaxSopTask>('gmv_sop_tasks'),
  /** 已作废的占八成，谁也不看，别读出来 */
  listActiveSopTasks: () => (getDatabase().prepare("SELECT payload FROM gmv_sop_tasks WHERE status <> 'superseded' ORDER BY updated_at DESC").all() as Array<{ payload: string }>).map((row) => JSON.parse(String(row.payload)) as GmvMaxSopTask),
  saveSopTask(item: GmvMaxSopTask) { upsert('gmv_sop_tasks', ['id', 'sop_instance_id', 'local_date', 'status', 'updated_at'], [item.id, item.sopInstanceId, item.localDate, item.status, item.updatedAt], item); return item },
  getSopTask(id: string) { const row = getDatabase().prepare('SELECT payload FROM gmv_sop_tasks WHERE id = ?').get(id) as any; return row ? JSON.parse(String(row.payload)) as GmvMaxSopTask : null },
  listSupplementalMetrics: () => list<GmvMaxSupplementalMetric>('gmv_supplemental_metrics'),
  saveSupplementalMetric(item: GmvMaxSupplementalMetric) { upsert('gmv_supplemental_metrics', ['id', 'campaign_id', 'stat_date', 'source', 'updated_at'], [item.id, item.campaignId, item.statDate, item.source, item.updatedAt], item); return item },
  saveSupplementalMetrics(items: GmvMaxSupplementalMetric[]) {
    if (!items.length) return []
    const db = getDatabase()
    db.exec('BEGIN IMMEDIATE;')
    try {
      for (const item of items) upsert('gmv_supplemental_metrics', ['id', 'campaign_id', 'stat_date', 'source', 'updated_at'], [item.id, item.campaignId, item.statDate, item.source, item.updatedAt], item)
      db.exec('COMMIT;')
      return items
    } catch (error) {
      db.exec('ROLLBACK;')
      throw error
    }
  },
  listDecisionSnapshots: () => list<GmvMaxDecisionSnapshot>('gmv_decision_snapshots', 'evaluated_at DESC'),
  saveDecisionSnapshot(item: GmvMaxDecisionSnapshot) { upsert('gmv_decision_snapshots', ['id', 'campaign_id', 'sop_instance_id', 'priority', 'evaluated_at'], [item.id, item.campaignId, item.sopInstanceId, item.priority, item.evaluatedAt], item); return item },
  listExperiments: () => list<GmvMaxExperiment>('gmv_experiments', 'updated_at DESC'),
  getExperiment(id: string) { const row = getDatabase().prepare('SELECT payload FROM gmv_experiments WHERE id = ?').get(id) as any; return row ? JSON.parse(String(row.payload)) as GmvMaxExperiment : null },
  saveExperiment(item: GmvMaxExperiment) { upsert('gmv_experiments', ['id', 'campaign_id', 'sop_instance_id', 'state', 'updated_at'], [item.id, item.campaignId, item.sopInstanceId, item.state, item.updatedAt], item); return item },
  listProductProfiles: () => list<GmvMaxProductProfile>('gmv_product_profiles', 'updated_at DESC'),
  getProductProfile(id: string) { const row = getDatabase().prepare('SELECT payload FROM gmv_product_profiles WHERE id = ?').get(id) as any; return row ? JSON.parse(String(row.payload)) as GmvMaxProductProfile : null },
  saveProductProfile(item: GmvMaxProductProfile) { upsert('gmv_product_profiles', ['id', 'campaign_id', 'store_id', 'product_id', 'updated_at'], [item.id, item.campaignId, item.storeId, item.productId || '', item.updatedAt], item); return item },
  listCoachRuns: () => list<GmvMaxCoachRun>('gmv_coach_runs', 'updated_at DESC'),
  getCoachRun(id: string) { const row = getDatabase().prepare('SELECT payload FROM gmv_coach_runs WHERE id = ?').get(id) as any; return row ? JSON.parse(String(row.payload)) as GmvMaxCoachRun : null },
  saveCoachRun(item: GmvMaxCoachRun) { upsert('gmv_coach_runs', ['id', 'campaign_id', 'sop_instance_id', 'status', 'updated_at'], [item.id, item.campaignId, item.sopInstanceId || '', item.status, item.updatedAt], item); return item },
  listWinnerDna: () => list<GmvMaxWinnerDna>('gmv_winner_dna'),
  getWinnerDna(id: string) { const row = getDatabase().prepare('SELECT payload FROM gmv_winner_dna WHERE id = ?').get(id) as any; return row ? JSON.parse(String(row.payload)) as GmvMaxWinnerDna : null },
  saveWinnerDna(item: GmvMaxWinnerDna) { upsert('gmv_winner_dna', ['id', 'sop_instance_id', 'campaign_id', 'updated_at'], [item.id, item.sopInstanceId, item.campaignId, item.updatedAt], item); return item },
  listSyncJobs: () => list<GmvMaxSyncProgress>('gmv_sync_jobs'),
  getSyncJob(id: string) { const row = getDatabase().prepare('SELECT payload FROM gmv_sync_jobs WHERE id = ?').get(id) as any; return row ? JSON.parse(String(row.payload)) as GmvMaxSyncProgress : null },
  saveSyncJob(item: GmvMaxSyncProgress) { upsert('gmv_sync_jobs', ['id', 'status', 'updated_at'], [item.jobId, item.status, item.updatedAt], item); return item },
}

export function closeGmvMaxSqlite() {
  database?.close?.()
  database = null
}
