/** 首饰剪法选镜头：一条片子只用同一组；问题镜头不用；图生视频只用前半段；不够就一镜到底；用完就停。 */
import assert from 'node:assert/strict'
import { BUILTIN_FORMULAS } from '../src/shared/mixFormula'
import { blockingClipIssue, liveHeadSec, type PoolClip, type PoolSource } from '../src/shared/mixPool'
import { commitUsage, createBatchUsage, planDraftShots, type PlannerPool } from '../src/shared/mixPlanner'
import { parseSceneGroups } from '../src/main/modules/mix-pool/sceneGroup'

const formula = BUILTIN_FORMULAS.find((f) => f.id === 'builtin:jewelry_cuts')!
assert.ok(formula.sameScene)

type Spec = { id: string; group?: string; issues?: string[]; role?: string; dur?: number; override?: string; verified?: boolean }
function makePool(specs: Spec[]): PlannerPool {
  const sourceById = new Map<string, PoolSource>()
  const clips = specs.map((s) => {
    const dur = s.dur ?? 6
    sourceById.set(`src-${s.id}`, { id: `src-${s.id}`, kind: 'live_photo', durationSec: dur, sceneGroup: s.group, matchVerified: s.verified } as PoolSource)
    return {
      id: s.id, sourceId: `src-${s.id}`, filePath: `${s.id}.mp4`, startSec: 0, endSec: dur, durationSec: dur, origin: 'ai', thumbnailPath: '', framePaths: [],
      roleOverride: s.override,
      tags: { role: s.role ?? 'wear', secondaryRoles: [], quality: 88, hookScore: 50, hasProduct: true, matchesProduct: true, issues: s.issues ?? [] },
    } as unknown as PoolClip
  })
  return { clips, sourceById }
}
function planAll(pool: PlannerPool, count: number) {
  const usage = createBatchUsage()
  const out = []
  for (let i = 0; i < count; i++) {
    const plan = planDraftShots({ pool, formula, usage, allowAi: true })
    if (!plan) break
    commitUsage(usage, plan.shots)
    out.push(plan)
  }
  return out
}

for (let round = 0; round < 40; round++) {
  const pool = makePool([
    { id: 'a1', group: 'A' }, { id: 'a2', group: 'A', role: 'detail' }, { id: 'a3', group: 'A', role: 'demo' }, { id: 'a4', group: 'A' },
    { id: 'b1', group: 'B' }, { id: 'b2', group: 'B', role: 'unboxing', dur: 8 },
    { id: 'c1', group: 'C', verified: true }, { id: 'd1' },
    { id: 'bad', group: 'A', issues: ['手部有重影'] }, { id: 'mark', group: 'B', issues: ['右下角有水印'] },
  ])
  const plans = planAll(pool, 30)
  const sigs = plans.map((p) => p.shots.map((s) => s.clipId).sort().join())
  assert.equal(new Set(sigs).size, sigs.length, '不出一样的')
  assert.ok(plans.length >= 6 && plans.length < 30, `素材用完就停：${plans.length}`)
  for (const p of plans) {
    assert.equal(new Set(p.shots.map((s) => pool.sourceById.get(`src-${s.clipId}`)!.sceneGroup ?? s.clipId)).size, 1, '一条片子只有一组')
    assert.ok(!p.shots.some((s) => s.clipId === 'bad' || s.clipId === 'mark'), '问题镜头不用')
    if (p.shots.length > 1) {
      assert.ok(p.shots.length <= 4)
      for (const s of p.shots) {
        assert.ok(s.durationSec >= 2.4 && s.durationSec <= 3.55, `节奏 ${s.durationSec}`)
        assert.ok(s.startSec + s.durationSec <= liveHeadSec(s.sourceDurationSec) + 0.01, '只用前半段')
      }
    } else assert.ok(p.shots[0]!.durationSec >= 5.5, '一镜到底用整条')
  }
  // 前两条分别用两个能剪的组
  assert.deepEqual(plans.slice(0, 2).map((p) => p.shots[0]!.clipId[0]).sort(), ['a', 'b'])
  const c = plans.find((p) => p.shots[0]!.clipId === 'c1')!
  const d = plans.find((p) => p.shots[0]!.clipId === 'd1')!
  assert.equal(c.warnings.length, 0)
  assert.equal(d.warnings.length, 1, '没比对过要提醒')
}

// 复刻爆款：指定的开场镜头所在的组先用
const pinPool = makePool([{ id: 'a1', group: 'A' }, { id: 'a2', group: 'A' }, { id: 'a3', group: 'A' }, { id: 'b1', group: 'B' }, { id: 'b2', group: 'B' }])
const pinned = planDraftShots({ pool: pinPool, formula, usage: createBatchUsage(), allowAi: true, bias: { pinHookClipId: 'b2' } })!
assert.equal(pinned.shots[0]!.clipId, 'b2')
assert.ok(pinned.shots.every((s) => s.clipId.startsWith('b')))

// 末尾才出现的问题：剪前半段时可以用，一镜到底不能用；手动给过用途的不拦；实拍镜头不拦
const clip = (over: object) => ({ origin: 'ai', tags: { issues: ['尾帧有重影'] }, ...over }) as unknown as PoolClip
assert.equal(blockingClipIssue(clip({}), true), null)
assert.ok(blockingClipIssue(clip({})))
assert.equal(blockingClipIssue(clip({ roleOverride: 'wear' })), null)
assert.equal(blockingClipIssue(clip({ origin: 'real' })), null)
assert.ok(blockingClipIssue(clip({ tags: { issues: ['中段商品出画'] } }), true))
assert.ok(blockingClipIssue(clip({ tags: { issues: ['耳上其他款式耳饰干扰'] } }), true))
assert.equal(blockingClipIssue(clip({ tags: { issues: ['戒指较抢眼', '耳环占画面较小'] } })), null)

// 分组答案：漏掉、重复、越界的编号各自单独一组
assert.deepEqual(parseSceneGroups('{"groups":[[1,3],[2,3,99]]}', 4), [0, 1, 0, 2])
assert.equal(parseSceneGroups('nope', 3), null)
console.log('mix same scene smoke ok')

// 「一镜到底」：有几条能用的视频就出几条，每条一个镜头；坏的不用
{
  const oneTake = BUILTIN_FORMULAS.find((f) => f.id === 'builtin:one_take')!
  const pool = makePool([{ id: 'x1', group: 'X' }, { id: 'x2', group: 'X', dur: 8 }, { id: 'y1' }, { id: 'short', dur: 3 }, { id: 'broken', issues: ['手部有重影'] }])
  const usage = createBatchUsage()
  const got: string[] = []
  for (let i = 0; i < 8; i++) {
    const plan = planDraftShots({ pool, formula: oneTake, usage, allowAi: true })
    if (!plan) break
    commitUsage(usage, plan.shots)
    assert.equal(plan.shots.length, 1)
    got.push(plan.shots[0]!.clipId)
  }
  assert.deepEqual(got.sort(), ['x1', 'x2', 'y1'])
}
