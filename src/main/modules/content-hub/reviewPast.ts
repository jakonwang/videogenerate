import type { ReviewRecord } from './types'

/** 重做以前的结论也摊开成一条条：打回过的原因还要拿来学，不因为重做就忘了 */
export const withPast = (records: ReviewRecord[]): ReviewRecord[] =>
  records.flatMap(({ past, ...item }) => [item, ...(past || []).map((old) => ({ ...item, reason: undefined, note: undefined, claude: undefined, by: undefined, unseen: undefined, ...old }))])
