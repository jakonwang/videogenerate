import { mixPoolRepo } from '../mix-pool/repo'
import type { MixLedgerMaking, MixMoveKind } from '../../../shared/mixInsights'

/** 从镜头一路找回素材和图生视频任务，说清这条成片是怎么做的 */
export async function describeMaking(clipIds: string[], formulaId: string): Promise<MixLedgerMaking | undefined> {
  if (!clipIds.length) return undefined
  const clips = await mixPoolRepo.getClips([...new Set(clipIds)])
  if (!clips.length) return undefined
  const { sources } = await mixPoolRepo.listAll()
  const byId = new Map(sources.map((s) => [s.id, s]))
  const used = [...new Set(clips.map((c) => c.sourceId))].map((id) => byId.get(id)).filter((s) => s !== undefined)
  // 没分过组的素材各算各的
  const sceneGroups = [...new Set(used.map((s) => s.sceneGroup || s.id))]
  const videoModels = new Set<string>()
  const moves = new Set<MixMoveKind>()
  const { livePhotoRepo } = await import('../live-photo/repo')
  for (const s of used) {
    if (s.kind !== 'live_photo' || !s.ref) continue
    const item = await livePhotoRepo.get(s.ref).catch(() => null)
    if (!item) continue
    const model = item.videoModelId || item.videoPromptSent?.model || item.videoTaskModel
    if (model) videoModels.add(model)
    const shot = item.shotGroup?.key
    moves.add(shot === 'box' ? 'held' : shot === 'puton' ? 'touch' : shot && shot !== 'main' ? shot : item.styleReference ? 'template' : 'gentle')
  }
  const oneTake = formulaId === 'builtin:one_take' || clipIds.length === 1
  return {
    cut: oneTake ? 'one_take' : sceneGroups.length === 1 ? 'same_scene' : 'multi_scene',
    sceneGroups,
    videoModels: [...videoModels],
    moves: [...moves],
  }
}
