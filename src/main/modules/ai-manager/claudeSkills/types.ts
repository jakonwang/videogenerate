/**
 * 「Claude 直接办事」的每一种事都是一个技能，写在本目录里，由 index.ts 汇总给 claudeDo.ts。
 * 会花钱、对外发东西、收不回的，都归到要单独打开的组里，组默认关。
 */
import { CLAUDE_GROUPS } from '../../../../shared/aiManager'
import type { ClaudeDoResult } from '../claudeDo'

/** 技能分组：read 只看不动；其余每组一个开关，默认关（老的五种事仍跟着总开关走） */
export const CLAUDE_SKILL_GROUPS = ['read', ...CLAUDE_GROUPS] as const
export type ClaudeSkillGroup = (typeof CLAUDE_SKILL_GROUPS)[number]

export type ClaudeSkillContext = {
  /** 这份指令的编号 */
  orderId: string
  now: () => number
  wait: (ms: number) => Promise<void>
  /** 办到一半先报个进度 */
  update: (result: ClaudeDoResult) => Promise<void>
  /** 一条里要办好几件时，每办一件前问一下：总开关或这组开关关了、超时了就是 false，剩下的别办，已办的照实写 partial */
  stillOn?: () => Promise<boolean>
  /** 哪组开着（help 用） */
  groupOn?: (group: ClaudeSkillGroup) => Promise<boolean>
}

export type ClaudeSkill = {
  /** 指令里写的 do */
  do: string
  group: ClaudeSkillGroup
  /** 一条指令要看内容才知道归哪组的（批准待办）：按它查开关，没有就用 group */
  groupOf?: (command: any) => Promise<ClaudeSkillGroup>
  /** 给 Claude 看的一句话说明 */
  about: string
  /** 给 Claude 看的一条示例指令 */
  example: Record<string, unknown>
  /** 一份指令里这种事合计最多几个（按 count 算，没写 count 就按条数） */
  max: number
  count?: (command: any) => number
  /** 动手前的格式检查，不对就抛中文原因，整份不做 */
  check?: (command: any) => void
  run: (command: any, context: ClaudeSkillContext) => Promise<ClaudeDoResult>
}
