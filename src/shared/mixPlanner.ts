/**
 * 混剪方案规划（电脑端混剪工作台和网页版生产中心共用）：按公式节拍从素材池挑镜头。纯逻辑，不读写文件。
 */
import { blockingClipIssue, effectiveClipRole, liveHeadSec, type ClipRole, type PoolClip, type PoolSource } from './mixPool'
import type { FormulaBeat, MixDraft, MixDraftShot, MixFormula } from './mixFormula'

const MIN_SHOT_SEC = 0.6
const MIN_QUALITY = 30
const FILLER_ROLES: ClipRole[] = ['detail', 'wear', 'demo', 'proof']

const r3 = (n: number) => Math.round(n * 1000) / 1000
const rand = (min: number, max: number) => min + Math.random() * (max - min)

export type PlannerPool = {
  clips: PoolClip[]
  sourceById: Map<string, PoolSource>
}

/** Batch-wide memory so N videos from one pool don't all open with the same hook or reuse the same shots. */
export type BatchUsage = {
  clipUse: Map<string, number>
  hookUse: Map<string, number>
  signatures: string[][]
}

export function createBatchUsage(): BatchUsage {
  return { clipUse: new Map(), hookUse: new Map(), signatures: [] }
}

function usable(pool: PlannerPool, allowAi: boolean) {
  const base = pool.clips.filter(
    (c) =>
      !c.disabled &&
      effectiveClipRole(c) &&
      c.durationSec >= MIN_SHOT_SEC &&
      (c.tags?.quality ?? 50) >= MIN_QUALITY &&
      !blockingClipIssue(c, isLive(pool, c)) &&
      // Showing a different product than the one being sold kills trust (and breaks TikTok Shop rules);
      // a manual role assignment is the user's explicit override.
      (c.tags?.matchesProduct !== false || Boolean(c.roleOverride)),
  )
  const real = base.filter((c) => c.origin !== 'ai')
  // AI shots are a fallback: only used when allowed, or when the pool has no real footage at all.
  return (allowAi || !real.length ? base : real).flatMap((c) => liveHead(pool, c))
}

const isLive = (pool: PlannerPool, clip: PoolClip) => pool.sourceById.get(clip.sourceId)?.kind === 'live_photo'

/** 图生视频只留前半段（后半段容易变款）；模型自己切出来的后半段镜头整个不要 */
function liveHead(pool: PlannerPool, clip: PoolClip): PoolClip[] {
  if (!isLive(pool, clip)) return [clip]
  const end = Math.min(clip.endSec, pool.sourceById.get(clip.sourceId)?.goodUntilSec ?? Infinity, liveHeadSec(Number(pool.sourceById.get(clip.sourceId)?.durationSec || clip.endSec)))
  if (end - clip.startSec < MIN_SHOT_SEC) return []
  return [{ ...clip, endSec: r3(end), durationSec: r3(end - clip.startSec) }]
}

function roleTier(clip: PoolClip, beat: FormulaBeat): number {
  const role = effectiveClipRole(clip)
  if (role === beat.role) return 30
  if (clip.tags?.secondaryRoles?.includes(beat.role)) return 18
  if (role && beat.altRoles?.includes(role)) return 12
  return 0
}

export type PlannerBias = {
  /** Learned per-hook-shot multipliers (≈0.5-1.6) from past results. */
  hookWeights?: Map<string, number>
  /** Force this clip as the opener (winner remakes). */
  pinHookClipId?: string
}

function scoreClip(clip: PoolClip, beat: FormulaBeat, beatIndex: number, usage: BatchUsage, jitter: number, bias?: PlannerBias, prevSourceId?: string) {
  const tier = roleTier(clip, beat)
  if (!tier) return -Infinity
  const t = clip.tags
  const isOpener = beatIndex === 0
  let s = tier + (t?.quality ?? 50) * 0.4
  if (clip.origin === 'real') s += 18
  if (t?.hasText) s -= 10
  if (t?.looksAi && clip.origin !== 'ai') s -= 8
  if (t?.hasProduct === false && beat.role !== 'pain_point' && beat.role !== 'broll') s -= 15
  if (isOpener) {
    s += (t?.hookScore ?? 30) * 0.6
    s -= (usage.hookUse.get(clip.id) ?? 0) * 60
    const w = bias?.hookWeights?.get(clip.id)
    // A proven opener earns back more than the reuse penalty; a proven dud is pushed down.
    if (w !== undefined) s += (w - 1) * 90
  }
  s -= (usage.clipUse.get(clip.id) ?? 0) * 22
  // Two slices of one take back to back read as a single long shot, not a cut.
  if (prevSourceId && clip.sourceId === prevSourceId) s -= 25
  return s + Math.random() * jitter
}

function toShot(clip: PoolClip, beat: FormulaBeat, sourceById: Map<string, PoolSource>, opener: boolean): MixDraftShot {
  const want = rand(beat.durationSec.min, beat.durationSec.max)
  const dur = Math.max(Math.min(MIN_SHOT_SEC, clip.durationSec), Math.min(want, clip.durationSec))
  const slack = Math.max(0, clip.durationSec - dur)
  // Openers start at the beginning of the action; other beats take a random slice of the shot.
  const offset = opener ? Math.min(slack, 0.1) : rand(0, slack)
  const src = sourceById.get(clip.sourceId)
  return {
    clipId: clip.id,
    role: beat.role,
    filePath: clip.filePath,
    thumbnailPath: clip.thumbnailPath,
    startSec: r3(clip.startSec + offset),
    durationSec: r3(dur),
    clipStartSec: clip.startSec,
    clipEndSec: clip.endSec,
    sourceDurationSec: Number(src?.durationSec || clip.endSec),
    origin: clip.origin,
    description: clip.tags?.description,
  }
}

function jaccard(a: string[], b: string[]) {
  const A = new Set(a)
  const B = new Set(b)
  let inter = 0
  for (const x of A) if (B.has(x)) inter++
  const union = A.size + B.size - inter
  return union ? inter / union : 0
}

/** Picks one shot per beat. Returns null when a required beat can't be filled at all. */
function planOnce(pool: PlannerPool, formula: MixFormula, usage: BatchUsage, allowAi: boolean, jitter: number, bias?: PlannerBias) {
  const candidates = usable(pool, allowAi)
  const used = new Set<string>()
  const shots: MixDraftShot[] = []
  const warnings: string[] = []
  formula.beats.forEach((beat, i) => {
    let best: PoolClip | null = null
    let bestScore = -Infinity
    const pinned = shots.length === 0 && bias?.pinHookClipId ? pool.clips.find((c) => c.id === bias.pinHookClipId && !c.disabled) : undefined
    if (pinned) {
      used.add(pinned.id)
      shots.push(toShot(pinned, beat, pool.sourceById, true))
      return
    }
    for (const c of candidates) {
      if (used.has(c.id)) continue
      const prev = shots.length ? pool.clips.find((x) => x.id === shots[shots.length - 1]!.clipId) : undefined
      let s = scoreClip(c, beat, shots.length === 0 ? 0 : i || 1, usage, jitter, bias, prev?.sourceId)
      // 配口播的套路不强制同组，但 AI 镜头优先接同一个人、同一个地方的
      const group = pool.sourceById.get(c.sourceId)?.sceneGroup
      if (prev && c.origin === 'ai' && group && group === pool.sourceById.get(prev.sourceId)?.sceneGroup) s += 25
      if (s > bestScore) {
        bestScore = s
        best = c
      }
    }
    if (!best && shots.length === 0) {
      // No hook-like shot: open with the highest hook score we have rather than fail.
      best = candidates.filter((c) => !used.has(c.id)).sort((a, b) => (b.tags?.hookScore ?? 0) - (a.tags?.hookScore ?? 0))[0] ?? null
      if (best) warnings.push('没有钩子镜头，已用钩子分最高的镜头开场')
    }
    if (!best) {
      if (!beat.optional) warnings.push(`缺少「${beat.role}」镜头，已跳过该段`)
      return
    }
    used.add(best.id)
    shots.push(toShot(best, beat, pool.sourceById, shots.length === 0))
  })
  return { shots, warnings }
}

type PlanInput = { pool: PlannerPool; formula: MixFormula; usage: BatchUsage; allowAi: boolean; bias?: PlannerBias }

/** 一镜到底最短 / 最长几秒 */
const ONE_TAKE_SEC = { min: 4, max: 8 }

const sceneOf = (pool: PlannerPool, clip: PoolClip) => pool.sourceById.get(clip.sourceId)?.sceneGroup || clip.sourceId

/**
 * 同一个人、同一个地方：一条片子只从一组里挑镜头。先每组剪一条，再出没用过的一镜到底，
 * 然后才给镜头多的组换组合再剪；都用完就返回 null，不出重复的、也不跨组凑。
 */
function planSameScene(input: PlanInput): { shots: MixDraftShot[]; warnings: string[] } | null {
  const { pool, formula, usage, bias } = input
  const groups = new Map<string, PoolClip[]>()
  for (const c of usable(pool, input.allowAi)) groups.set(sceneOf(pool, c), [...(groups.get(sceneOf(pool, c)) ?? []), c])
  const pin = bias?.pinHookClipId
  const cutsOf = (list: PoolClip[]) => usage.signatures.filter((sig) => sig.length > 1 && list.some((c) => sig.includes(c.id))).length
  const hasPin = (list: PoolClip[]) => Number(Boolean(pin) && list.some((c) => c.id === pin))

  const cut = (fresh: boolean) => {
    const options = [...groups.values()]
      .filter((list) => list.length >= 2 && (fresh ? cutsOf(list) === 0 : cutsOf(list) < Math.ceil(list.length / 2)))
      .sort((a, b) => hasPin(b) - hasPin(a) || cutsOf(a) - cutsOf(b) || b.length - a.length)
    for (const list of options) {
      const scoped: PlannerPool = { clips: list, sourceById: pool.sourceById }
      // 开场镜头不在这一组就不强求，不能为了它跨组
      const scopedBias = hasPin(list) ? bias : { hookWeights: bias?.hookWeights }
      for (let tries = 0; tries < 5; tries++) {
        const attempt = planOnce(scoped, formula, usage, true, 12 + tries * 20, scopedBias)
        const sig = attempt.shots.map((s) => s.clipId)
        if (sig.length >= 2 && !usage.signatures.some((prev) => jaccard(prev, sig) === 1)) return { shots: attempt.shots, warnings: [] }
      }
    }
    return null
  }

  const oneTake = (fresh: boolean) => {
    const heads = new Set([...groups.values()].flat().map((c) => c.id))
    const options = pool.clips
      .map((c) => {
        const good = pool.sourceById.get(c.sourceId)?.goodUntilSec
        return good && good < c.endSec ? { ...c, endSec: r3(good), durationSec: r3(good - c.startSec) } : c
      })
      .filter((c) => heads.has(c.id) && c.durationSec >= ONE_TAKE_SEC.min && !blockingClipIssue(c))
      .filter((c) => !usage.signatures.some((sig) => (fresh ? sig.includes(c.id) : sig.length === 1 && sig[0] === c.id)))
      .map((c) => ({ c, s: scoreClip(c, { ...formula.beats[0]!, altRoles: FILLER_ROLES.concat('hook', 'unboxing', 'cta') }, 0, usage, 8, bias) + (c.id === pin ? 1000 : 0) }))
      .sort((a, b) => b.s - a.s)
    const best = options[0]?.c
    if (!best) return null
    const shot = toShot(best, { role: effectiveClipRole(best) ?? 'wear', durationSec: { min: ONE_TAKE_SEC.max, max: ONE_TAKE_SEC.max } }, pool.sourceById, true)
    const src = pool.sourceById.get(best.sourceId)
    return { shots: [shot], warnings: src?.kind === 'live_photo' && !src.matchVerified && !src.goodUntilSec ? ['一镜到底用了整条视频，还没和原图比对过，出片前看一眼首饰有没有变样'] : [] }
  }

  if (formula.oneTake) return oneTake(true) ?? oneTake(false)
  return cut(true) ?? oneTake(true) ?? cut(false) ?? oneTake(false)
}

export function planDraftShots(input: PlanInput): { shots: MixDraftShot[]; warnings: string[] } | null {
  if (input.formula.sameScene) return planSameScene(input)
  let attempt = planOnce(input.pool, input.formula, input.usage, input.allowAi, 12, input.bias)
  // Re-roll with more randomness when this cut is too close to one already in the batch.
  for (let tries = 0; tries < 4; tries++) {
    const sig = attempt.shots.map((s) => s.clipId)
    if (!input.usage.signatures.some((prev) => jaccard(prev, sig) > 0.75)) break
    attempt = planOnce(input.pool, input.formula, input.usage, input.allowAi, 30 + tries * 20, input.bias)
    if (tries === 3) attempt.warnings.push('素材不足，这条与本批其他视频镜头重合较多')
  }
  if (attempt.shots.length < 2) return null
  return attempt
}

export function commitUsage(usage: BatchUsage, shots: MixDraftShot[]) {
  shots.forEach((s, i) => {
    usage.clipUse.set(s.clipId, (usage.clipUse.get(s.clipId) ?? 0) + 1)
    if (i === 0) usage.hookUse.set(s.clipId, (usage.hookUse.get(s.clipId) ?? 0) + 1)
  })
  usage.signatures.unshift(shots.map((s) => s.clipId))
}

export function totalOf(shots: MixDraftShot[]) {
  return r3(shots.reduce((a, s) => a + s.durationSec, 0))
}

/**
 * Stretches / trims shot lengths (inside each pool clip's range) so the cut is about `targetSec` long,
 * adding filler shots before the CTA when the clips are simply too short for the voiceover.
 */
export function fitDraftToDuration(input: {
  shots: MixDraftShot[]
  targetSec: number
  pool: PlannerPool
  usage: BatchUsage
  allowAi: boolean
}): { shots: MixDraftShot[]; added: number } {
  let shots = input.shots.map((s) => ({ ...s }))
  const target = Math.max(4, input.targetSec)
  const room = (s: MixDraftShot) => s.clipEndSec - s.clipStartSec

  const grow = () => {
    let total = totalOf(shots)
    for (let it = 0; it < 6 && total < target - 0.05; it++) {
      const growable = shots.filter((s) => room(s) - s.durationSec > 0.05)
      if (!growable.length) break
      const each = (target - total) / growable.length
      for (const s of growable) {
        const next = Math.min(room(s), s.durationSec + each)
        s.durationSec = r3(next)
        // Keep the shot inside its clip: slide the start back when growing past the clip end.
        if (s.startSec + s.durationSec > s.clipEndSec) s.startSec = r3(Math.max(s.clipStartSec, s.clipEndSec - s.durationSec))
      }
      total = totalOf(shots)
    }
    return total
  }

  let total = totalOf(shots)
  if (total > target + 0.3) {
    // Too long: trim proportionally, never below the minimum shot length; the opener keeps its punch.
    const f = target / total
    shots = shots.map((s) => ({ ...s, durationSec: r3(Math.max(MIN_SHOT_SEC, s.durationSec * f)) }))
    return { shots, added: 0 }
  }
  total = grow()

  let added = 0
  const usedIds = new Set(shots.map((s) => s.clipId))
  while (total < target - 0.4 && added < 4) {
    const role = FILLER_ROLES[added % FILLER_ROLES.length]!
    const beat: FormulaBeat = { role, altRoles: FILLER_ROLES.filter((r) => r !== role), durationSec: { min: 1.5, max: 3 } }
    const cands = usable(input.pool, input.allowAi).filter((c) => !usedIds.has(c.id))
    let best: PoolClip | null = null
    let bestScore = -Infinity
    for (const c of cands) {
      const s = scoreClip(c, beat, 1, input.usage, 12)
      if (s > bestScore) {
        bestScore = s
        best = c
      }
    }
    if (!best) break
    usedIds.add(best.id)
    const shot = toShot(best, beat, input.pool.sourceById, false)
    const ctaIdx = shots.length > 1 && shots[shots.length - 1]!.role === 'cta' ? shots.length - 1 : shots.length
    shots.splice(ctaIdx, 0, shot)
    added++
    total = grow()
  }
  return { shots, added }
}

export function newDraft(formula: MixFormula, shots: MixDraftShot[], warnings: string[]): MixDraft {
  return {
    id: globalThis.crypto.randomUUID(),
    formulaId: formula.id,
    formulaName: formula.name,
    shots,
    title: '',
    voiceover: '',
    totalDurationSec: totalOf(shots),
    scriptSource: 'none',
    warnings,
  }
}

/**
 * Splits `count` videos across formulas in proportion to learned weights (largest remainder).
 * Every chosen formula keeps at least one video while count allows, so new angles still get tested.
 */
export function allocateFormulas(formulas: MixFormula[], count: number, weights: Map<string, number> | null) {
  const w = formulas.map((f) => weights?.get(f.id) ?? 1)
  const sum = w.reduce((a, b) => a + b, 0) || 1
  const raw = w.map((x) => (x / sum) * count)
  const counts = raw.map((r) => Math.floor(r))
  let rest = count - counts.reduce((a, b) => a + b, 0)
  const order = raw.map((r, i) => ({ i, frac: r - Math.floor(r), w: w[i]! })).sort((a, b) => b.frac - a.frac || b.w - a.w)
  for (let k = 0; rest > 0; k = (k + 1) % order.length, rest--) counts[order[k]!.i]! += 1
  // Exploration floor: when the batch is big enough, every chosen formula keeps one video, taken from the largest share.
  if (count >= formulas.length) {
    for (let i = 0; i < counts.length; i++) {
      if (counts[i]! > 0) continue
      const donor = counts.indexOf(Math.max(...counts))
      counts[donor]! -= 1
      counts[i] = 1
    }
  }
  // Interleave so a partial batch (or a failed tail) still covers every angle.
  const seq: MixFormula[] = []
  const remaining = [...counts]
  while (seq.length < count) {
    for (let i = 0; i < formulas.length && seq.length < count; i++) {
      if (remaining[i]! > 0) {
        seq.push(formulas[i]!)
        remaining[i]!--
      }
    }
  }
  return { seq, counts }
}

