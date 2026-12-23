import type { Source } from '../types'
import { createAgentRunSource } from './agentRun'
import { createManagerSource } from './manager'
import { createReviewSource } from './review'

export { collectNotices } from './notices'
export { autoPublishOn } from './review'

export const createSources = (): Source[] => [createReviewSource(), createManagerSource(), createAgentRunSource()]
