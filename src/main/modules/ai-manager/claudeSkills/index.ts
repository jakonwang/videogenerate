import { contentSkills } from './content'
import { growthOpsSkills } from './growthOps'
import { overviewSkills } from './overview'
import { storeOpsSkills } from './storeOps'
import type { ClaudeSkill } from './types'

/** 用到时才汇总：技能文件会引用店长的服务，一加载就展开会碰上循环引用 */
export const claudeSkills = (): ClaudeSkill[] => [...overviewSkills, ...contentSkills, ...storeOpsSkills, ...growthOpsSkills]
