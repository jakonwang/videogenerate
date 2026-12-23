import type { Component } from 'vue'
import { Bell, Film, KeyRound, Layers, MessageSquareReply, PackageCheck, Send, ShoppingBag, TrendingDown, TrendingUp, Upload, UserRoundPlus, Video } from 'lucide-vue-next'
import type { AiManagerProposal } from '../../../../../shared/aiManager'

/** 店长每件事的图标，待批准卡片和「做过的事」共用；新增工具漏了图标，类型检查会报错 */
export const AI_MANAGER_TOOL_ICONS: Record<AiManagerProposal['tool'], Component> = {
  variants: Film,
  clone_video: Film,
  publish_drafts: Send,
  publish_submit: Upload,
  ads_stop_loss: TrendingDown,
  ads_scale_up: TrendingUp,
  launch_product: ShoppingBag,
  creator_samples: PackageCheck,
  creator_invite: UserRoundPlus,
  creator_groups: Layers,
  creator_nudge: Video,
  creator_reply: MessageSquareReply,
  creator_spark: KeyRound,
  reminder: Bell,
}
