/**
 * 商品是给谁戴的。男款照女生拍，买家一看就不对（c2cdb391：男士黑面耳扣拍成女生长指甲）。
 * 没写明、商品图也看不出来的，照原来的拍，提示词一个字不动。
 */
export type ViralWearer = 'man'

/**
 * 只认说得清的。不算男款的：tráng men / phủ men（珐琅）、nam châm（磁吸）、Việt Nam / Viet-Nam、đá Nam Hồng（南红）、
 * 「2 nam 1」、男友风、送男友、男朋友送的
 */
const MEN = /(?<!\p{L})(?:(?:for|cho)\s+men(?!\p{L})|m[ae]n['’]s(?!\p{L})|mens(?!\p{L})|(?:đàn ông|con trai|pria|lelaki|cowok)(?!\p{L})|(?<!(?:vi[eệ]t|miền|phía|tây|đông|\d)[\s\-–_]*)nam(?!\p{L}|[\s\-–_]*(?:\d|(?:châm|cham|định|phi|mỹ|bộ|hồng|hong|kinh)(?!\p{L}))))|ผู้ชาย|男(?!友|朋友|票|盆友|闺蜜)/iu
const WOMEN = /(?<!\p{L})(?:nữ|bạn gái|con gái|phụ nữ|nam\s*[&,/+\-]?\s*nu|wom[ae]n(?:['’]?s)?|ladies|girls?|girlfriend|female|unisex|couples?|cặp đôi|wanita|perempuan|cewek)(?!\p{L})|ผู้หญิง|女|情侣|中性/iu

/** 标题里写明了的：男款 man；写了女款、男女都行的 any；没写 undefined */
export function titleWearer(texts: string[]): ViralWearer | 'any' | undefined {
  const text = texts.join(' ; ').normalize('NFC')
  return WOMEN.test(text) ? 'any' : MEN.test(text) ? 'man' : undefined
}

/** 接在商品图找位置那一问后面，不多花一次看图 */
export const WEARER_ASK = 'Also add to the same JSON "wearer": who wears it in the photo. "man" only when it is plainly a man (beard or sideburns, a man\'s haircut, jaw, neck or hand), "woman" when plainly a woman, otherwise "unclear".'

/** 男款拍法卡里的人：参考视频多半是女生，只借动作和构图 */
export const MAN_PERSON = 'a good-looking young adult Vietnamese man, about 24, short neat black hair cut clear of the ears, clean-shaven, masculine jaw and neck, a man\'s broader hands with short trimmed bare fingernails without polish, plain dark crew-neck cotton T-shirt'

/** 画面检查时多看一眼 */
export const MAN_CHECK = 'The wearer must be a MAN: ok is also false ("fault":"person") when the ear, face, neck or hand is plainly a woman\'s, for example long, shaped or painted nails, long hair, make-up or a woman\'s top.'

const MAN_RULE = 'THE WEARER IS A MAN, this is men\'s jewelry: a man\'s ear, neck and hands, short trimmed bare nails without polish, short hair, a man\'s plain clothes, no make-up. When a reference image shows a woman, take only the pose, the framing and the light from it, never her hands, nails, hair or clothes.'
const capital = (sample: string, word: string) => (sample[0] === sample[0]!.toUpperCase() ? word[0]!.toUpperCase() + word.slice(1) : word)

/** 拼好的提示词换成男生的说法；不是男款原样返回 */
export function fitWearer(wearer: ViralWearer | undefined, prompt: string, rule = true): string {
  if (wearer !== 'man' || !prompt) return prompt
  const text = prompt
    .replace(/tucks (?:her|his) hair behind the ear with (?:her|his) fingertips, and the hair swings/g, 'runs his fingertips once along his short hair above the ear')
    .replace(/Pretty and natural/g, 'Good-looking and natural')
    .replace(/very fair skin with a cool pinkish tint, not tanned, not yellow/g, 'clear natural skin, not yellow')
    .replace(/an adult woman's hand is about 175 mm long and 75 mm wide/g, "an adult man's hand is about 190 mm long and 85 mm wide")
    // 手模那句写的是修长手指、杏仁形亮甲，和男款正好相反
    .replace(/Hands of a 22-year-old hand model:[^.]*\./g, 'Hands of a man of about 24: broader palms and fingers, natural knuckles, real skin texture, short trimmed bare nails without polish.')
    .replace(/The same plain manicure on every finger/g, 'The same short bare nails on every finger')
    .replace(/\bWOMAN\b/g, 'MAN')
    .replace(/\b(woman|girl)\b/gi, (word) => capital(word, 'man'))
    .replace(/\bwomen\b/gi, (word) => capital(word, 'men'))
    .replace(/\bshe\b/gi, (word) => capital(word, 'he'))
    .replace(/\bherself\b/gi, (word) => capital(word, 'himself'))
    .replace(/\bher\b(?=\s*(?:[.,;:)]|$|and\b|is\b))/gim, (word) => capital(word, 'him'))
    .replace(/\bher\b/gi, (word) => capital(word, 'his'))
  return rule ? `${text}\n${MAN_RULE}` : text
}
