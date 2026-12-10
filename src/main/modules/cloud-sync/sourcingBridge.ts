import type { SyncFileRef } from '../../../shared/cloud/sync'
import { SOURCING_TAG_GROUPS, type SourcingProfile, type SourcingTags } from '../../../shared/sourcingPick'
import { brandDirection, type BrandLink } from './brandBridge'

/**
 * 按爆款挑货源的爆款画像在电脑、服务器引擎（网页）之间同步：每个画像一条记录，样图是云端文件。
 * 挑款记录不同步（各端各自一份）。
 */

/** 云端记录里的画像：样图换成云端文件引用 */
export type SyncSourcingProfile = Omit<SourcingProfile, 'sampleImages'> & { samples: SyncFileRef[] }

export type ProfileAction = 'pull' | 'push' | 'delete-local' | 'tombstone' | 'none'

/**
 * 决定这个画像这一轮怎么同步。
 * link：上次两边对齐时的版本（没有表示这台设备还没同步过它）。
 * - 两边都有：谁后改谁为准（同 brandDirection）
 * - 云端删了：本机在那之后又改过就推回去（复活），否则本机也删
 * - 本机删了（以前同步过）：云端在那之后没被别处改过就推墓碑，否则拉回来
 */
export function profileAction(mine: { updatedAt: number } | undefined, theirs: { updatedAt: number; deleted: boolean } | undefined, link: BrandLink | undefined): ProfileAction {
  if (theirs?.deleted) {
    if (!mine) return 'none'
    return !link || mine.updatedAt > link.localUpdatedAt ? 'push' : 'delete-local'
  }
  if (!mine) {
    if (!theirs) return 'none'
    if (link && theirs.updatedAt <= link.cloudUpdatedAt) return 'tombstone'
    return 'pull'
  }
  if (!theirs) return 'push'
  return brandDirection(link ?? { cloudUpdatedAt: 0, localUpdatedAt: 0 }, mine, theirs)
}

export function toSyncProfile(profile: SourcingProfile, samples: SyncFileRef[]): SyncSourcingProfile {
  const { sampleImages: _local, ...rest } = profile
  return { ...rest, samples }
}

export function fromSyncProfile(id: string, data: Partial<SyncSourcingProfile>, sampleImages: string[], updatedAt: number): SourcingProfile {
  return {
    id,
    name: String(data.name || '未命名画像'),
    sampleImages,
    description: String(data.description || ''),
    tags: normalizeTags(data.tags),
    ...(Number(data.maxPrice) > 0 ? { maxPrice: Number(data.maxPrice) } : {}),
    excludeFactories: Array.isArray(data.excludeFactories) ? data.excludeFactories.map(String) : [],
    quantity: Math.max(1, Math.round(Number(data.quantity) || 5)),
    createdAt: Number(data.createdAt) || updatedAt,
    updatedAt: Number(data.updatedAt) || updatedAt,
  }
}

/** 别的版本 / 坏数据的标签：每组都要是 { label, on } 数组，页面才能显示 */
function normalizeTags(value: unknown): SourcingTags {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  return Object.fromEntries(SOURCING_TAG_GROUPS.map(({ key }) => [
    key,
    (Array.isArray(raw[key]) ? (raw[key] as unknown[]) : [])
      .map((tag) => (typeof tag === 'string' ? { label: tag, on: true } : { label: String((tag as { label?: unknown })?.label ?? ''), on: (tag as { on?: unknown })?.on !== false }))
      .filter((tag) => tag.label.trim()),
  ])) as SourcingTags
}
