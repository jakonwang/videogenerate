import { readModuleSourceSync } from './moduleSource'

/** 复刻服务的全部源码文本（service.ts 在前，接着是 clone 目录下的其它模块，见 moduleSource.ts） */
export function readCloneServiceSourceSync() {
  return readModuleSourceSync('clone')
}

export async function readCloneServiceSource() {
  return readCloneServiceSourceSync()
}
