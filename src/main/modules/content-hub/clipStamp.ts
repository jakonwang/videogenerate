import { statSync } from 'node:fs'
import type { ReviewRecord } from './types'

/** 成片文件的指纹：重做会覆盖同一个文件名，大小和修改时间会变。文件不在是空的 */
export function clipStamp(path: string | undefined): string | undefined {
  const file = path ? statSync(path, { throwIfNoEntry: false }) : undefined
  return file && `${file.size}-${Math.round(file.mtimeMs)}`
}

/** 审核以后文件换过没有。以前审的没记指纹：只有爆款拍法、剧情创意会原地覆盖，文件比审核晚才算换过；文件不在交给别处说 */
export function clipChanged(record: Pick<ReviewRecord, 'ref' | 'stamp' | 'decidedAt'> | undefined, path: string | undefined): boolean {
  const file = record && path ? statSync(path, { throwIfNoEntry: false }) : undefined
  if (!record || !file) return false
  if (record.stamp) return record.stamp !== clipStamp(path)
  return /^(viral|story):/.test(record.ref) && Boolean(record.decidedAt) && file.mtimeMs > record.decidedAt!
}
