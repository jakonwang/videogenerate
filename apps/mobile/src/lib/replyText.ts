import { chineseFor } from '../../../../src/shared/creatorInbox'

export const CHINESE_REPLY_REFUSED = '这是中文，达人看不懂；先翻译再发'

/** 这句是达人看不懂的中文（不知道对方说什么话就当越南语）。日文里有汉字也有不少假名，不算中文 */
export function isChineseReply(text: string, lang = 'vi') {
  const letters = (text.match(/\p{L}/gu) || []).length
  const kana = (text.match(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu) || []).length
  return chineseFor(text, lang) && kana / Math.max(1, letters) < 0.2
}
