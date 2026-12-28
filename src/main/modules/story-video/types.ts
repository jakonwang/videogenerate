import type { StoryCast, StoryCheck, StoryGenre, StoryHeard, StoryIdea, StoryKind, StoryLine, StoryShot, StoryTake, StoryVoice } from '../../../shared/storyVideo'

/** 流程（service.ts）和引擎（engine.ts）之间的约定；测试时整个引擎换成假的 */

export type StoryProduct = { id: string; name: string; /** 清楚的商品图，本机路径，最好的在前，最多 3 张 */ photos: string[]; /** 中文品类，例如 戒指 */ kindLabel?: string; /** 真实大小，毫米 */ sizeMm?: number }
/** 上一集：人物的图已经抄进这一条自己的文件夹。place 是开头那张图的英文说明，人物写成 p1、p2 */
export type StoryLast = { no: number; name: string; title: string; cast: StoryCast[]; place: string; story: string[] }
export type StoryBrief = { genre?: StoryGenre; last?: StoryLast; jobId: string; kind: StoryKind; voice: StoryVoice; language: string; wish?: string; product: StoryProduct; /** 每次真要花钱前问一下：返回 false 就别再花，抛 refused 的错误 */ mayGoOn?: () => boolean }
/** ok=false 且 unsure：看了但说不准，不是不合格。平台没回答、余额或密钥不对要抛错，由流程决定再问还是停 */
export type StoryVerdict = { ok: boolean; unsure?: true; problem?: string; /** 重画、重拍时加给出图词的英文要求 */ fix?: string }

export type StoryEngine = {
  /** 商品库里的商品 → 出图能用的商品；没有清楚的图就抛中文错误 */
  product: (productId: string) => Promise<StoryProduct>
  /** 固定给 3 个，不和 avoid 里的重样 */
  think: (input: StoryBrief & { avoid: string[] }) => Promise<StoryIdea[]>
  /** 写人物和分镜；编号由引擎给，镜头和人物的编号不重复、只含字母数字 */
  write: (input: StoryBrief & { idea: StoryIdea }) => Promise<{ cast: StoryCast[]; shots: StoryShot[] }>
  translate: (input: { jobId: string; line: StoryLine; from: 'text' | 'zh'; language: string }) => Promise<StoryLine>
  /** 下面三个各花一次出图钱（morph 花两次），画好存到 outPath */
  drawCast: (input: StoryBrief & { cast: StoryCast; note?: string; outPath: string }) => Promise<void>
  /** morph 时先画尾帧（lastOutPath），再照尾帧改出首帧 */
  drawShot: (input: StoryBrief & { shot: StoryShot; cast: StoryCast[]; note?: string; outPath: string; lastOutPath?: string }) => Promise<{ images: number }>
  /** 商品款式、大小、多余的字、人数对不对 */
  checkImage: (input: StoryBrief & { shot: StoryShot; cast: StoryCast[]; path: string; lastPath?: string }) => Promise<StoryVerdict>
  /** 能用的视频模型，最好的在前；一个都没有就抛中文错误 */
  videoModels: () => Promise<string[]>
  /** 返回平台任务编号。断在半路、可能已扣费的错误带 unsure: true；平台明确退回的带 refused: true */
  submitVideo: (input: StoryBrief & { shot: StoryShot; cast: StoryCast[]; path: string; lastPath?: string; modelId: string; note?: string }) => Promise<string>
  queryVideo: (input: { modelId: string; taskId: string }) => Promise<{ status: 'running' | 'done' | 'failed'; url?: string; error?: string; /** 平台查不到这个任务了：可能早做好、扣过钱 */ gone?: boolean }>
  /** 下载地址已经失效（403、404、410）的错误带 linkGone: true；其他错误会接着下载 */
  download: (url: string, path: string) => Promise<{ sec: number }>
  /** 听写成了、画面没看成时，抛的错误带上 heard。商品有没有变形；要开口的听写核对台词，不开口的不能有人说话 */
  checkTake: (input: StoryBrief & { shot: StoryShot; cast?: StoryCast[]; path: string; imagePath: string }) => Promise<StoryVerdict & { heard?: StoryHeard[] }>
  /** 旁白配音、字幕、剪辑、响度，存成 outPath 和封面 */
  compose: (input: StoryBrief & { cast: StoryCast[]; shots: Array<{ shot: StoryShot; take: StoryTake }>; workDir: string; outPath: string; coverPath: string }) => Promise<{ sec: number }>
  /** 成片总检查；短剧多一项「看不看得懂」 */
  checkFinal: (input: StoryBrief & { cast: StoryCast[]; shots: Array<{ shot: StoryShot; take: StoryTake }>; path: string }) => Promise<StoryCheck[]>
}
