/** 商品库和店铺商品：不用点界面就能查、能改。 */
import { storeProductSkills } from './storeOpsProduct'
import { storeReadSkills } from './storeOpsRead'
import { storeChangeSkills } from './storeOpsStore'
import { storeSupplySkills } from './storeOpsSupply'
import type { ClaudeSkill } from './types'

export { setStoreOpsTestDependencies } from './storeOpsDeps'
export const storeOpsSkills: ClaudeSkill[] = [...storeReadSkills, ...storeSupplySkills, ...storeProductSkills, ...storeChangeSkills]
