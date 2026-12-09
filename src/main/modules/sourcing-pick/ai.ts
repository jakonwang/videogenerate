import { extractJsonObjectText } from '../clone/aiResponse'
import { cloneService } from '../clone/service'
import { callVision, effectiveModel, resolveVisionTarget, type VisionPart, type VisionTarget } from '../mix-pool/tagger'
import {
  emptySourcingTags,
  normalizeAiScore,
  onTags,
  SOURCING_TAG_GROUPS,
  type AiItemScore,
  type SourcingProfile,
  type SourcingTagGroupKey,
  type SourcingTags,
} from '../../../shared/sourcingPick'

export async function sourcingVisionTarget(): Promise<VisionTarget> {
  const target = resolveVisionTarget(await cloneService.getModelCredentials().catch(() => null))
  if (!target) throw new Error('还没有可用的 AI 模型：请先登录云端账号，或在设置里配置对话模型')
  return target
}

export { effectiveModel }

const PROFILE_SYSTEM = `你是跨境电商选品专家，擅长从卖得好的商品图里总结爆款特征。
只输出 JSON，不要解释。`

/** 从爆款样图 + 描述里提炼画像标签 */
export async function extractProfileTags(target: VisionTarget, input: { sampleImages: string[]; description: string }): Promise<SourcingTags> {
  if (!input.sampleImages.length && !input.description.trim()) throw new Error('请先放几张爆款图，或写一句描述')
  const parts: VisionPart[] = [
    {
      text: `下面是 ${input.sampleImages.length} 张卖得好的爆款商品图。${input.description.trim() ? `用户补充：${input.description.trim()}` : ''}
请总结它们共同的爆款特征，用于去批发货源里找同类款。每组 2–8 个简短中文词（2–5 个字）：
- elements：造型元素（如 蝴蝶、蝴蝶结、四叶草、珐琅小花、皇冠、爱心）
- colors：主色（如 粉、紫、海蓝、银白）
- craft：材质工艺（如 锆石微镶、滴油珐琅、开口可调、细圈）
- style：风格（如 精致小巧、少女甜美）
- avoid：这类爆款明显不该有的特征（如 素圈、宽面粗犷、大logo）
输出：{"elements":[],"colors":[],"craft":[],"style":[],"avoid":[]}`,
    },
    ...input.sampleImages.slice(0, 12).map((imagePath) => ({ imagePath })),
  ]
  const raw = await callVision(target, PROFILE_SYSTEM, parts, 120_000)
  const parsed = JSON.parse(extractJsonObjectText(raw) || '{}') as Record<string, unknown>
  const tags = emptySourcingTags()
  for (const group of SOURCING_TAG_GROUPS) {
    const list = Array.isArray(parsed[group.key]) ? (parsed[group.key] as unknown[]) : []
    const seen = new Set<string>()
    tags[group.key as SourcingTagGroupKey] = list
      .map((item) => String(item).trim().slice(0, 12))
      .filter((label) => label && !seen.has(label) && seen.add(label))
      .slice(0, 10)
      .map((label) => ({ label, on: true }))
  }
  return tags
}

const SCORE_SYSTEM = `你是跨境电商选品买手，按「爆款画像」给批发货源的商品图打分，帮老板挑出最容易卖爆的款。
打分要拉开差距，严格按画像，不要都给中间分。只输出 JSON。`

export function categoryOptions(profile: SourcingProfile) {
  return [...onTags(profile.tags, 'elements').slice(0, 10), '其他']
}

/** 一批候选图打分：返回下标 → 分数 */
export async function scoreBatch(
  target: VisionTarget,
  profile: SourcingProfile,
  candidates: Array<{ imagePath: string; title: string; price?: number }>,
): Promise<Map<number, AiItemScore>> {
  const tags = profile.tags
  const line = (key: SourcingTagGroupKey) => onTags(tags, key).join('、') || '（不限）'
  const samples = profile.sampleImages.slice(0, 4)
  const parts: VisionPart[] = [
    {
      text: `【爆款画像】
元素：${line('elements')}
颜色：${line('colors')}
工艺：${line('craft')}
风格：${line('style')}
不要：${line('avoid')}
${profile.description.trim() ? `补充：${profile.description.trim()}\n` : ''}${samples.length ? `接下来先给 ${samples.length} 张爆款样图作参照，再给 ${candidates.length} 张候选商品图。` : `接下来给 ${candidates.length} 张候选商品图。`}`,
    },
    ...samples.flatMap((imagePath, i) => [{ text: `爆款样图 ${i + 1}` }, { imagePath }] as VisionPart[]),
    ...candidates.flatMap((item, i) => [
      { text: `候选 #${i + 1}${item.title ? `：${item.title.slice(0, 40)}` : ''}${item.price !== undefined ? `（¥${item.price}）` : ''}` },
      { imagePath: item.imagePath },
    ] as VisionPart[]),
    {
      text: `给每个候选打分：
- element（0–40）：和爆款画像元素/颜色/工艺/风格的吻合度，命中「不要」的特征给 0–8
- finesse（0–25）：看起来精致不廉价、做工细节好、图片有质感
- tags：命中的画像标签（从上面的词里选，最多 4 个）
- category：从【${categoryOptions(profile).join('、')}】里选一个
- reason：一句话理由（20 字以内），说清像哪点、为什么好卖或为什么不行
输出：{"items":[{"k":1,"element":0,"finesse":0,"tags":[],"category":"","reason":""}]}，k 是候选编号，每个候选都要有。`,
    },
  ]
  const raw = await callVision(target, SCORE_SYSTEM, parts, 180_000)
  const parsed = JSON.parse(extractJsonObjectText(raw) || '{}') as { items?: Array<Record<string, unknown>> }
  const out = new Map<number, AiItemScore>()
  for (const item of parsed.items || []) {
    const k = Number(item.k) - 1
    if (Number.isInteger(k) && k >= 0 && k < candidates.length) out.set(k, normalizeAiScore(item))
  }
  return out
}
