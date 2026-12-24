import { cloneRepo } from '../clone/repo'
import { cloneService } from '../clone/service'
import { assertOnDuty } from '../moving/duty'
import { configureGmvMaxHost, type GmvMaxHost } from './hostBridge'

/** 主线程上的 GMV MAX 代办实现：直接调用复刻模块。只能由主线程代码引入，worker 里不要 import。 */
export const gmvMaxMainHost: GmvMaxHost = {
  async createCloneDraft(input) {
    const result = await cloneService.createDraftProject(input)
    return { projectId: result.project.id }
  },
  getModelCredentials: () => cloneRepo.getCredentials(),
  assertOnDuty,
}

configureGmvMaxHost(gmvMaxMainHost)
