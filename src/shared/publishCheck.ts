/** 「视频发布」页手动提交前的检查结果。规则和自动发布是同一套（publishGuard.ts），这里只说查到什么，界面按语言写。 */
export type PublishCheckReason = {
  /**
   * kin 同一批画面发在、排在别的号；home 这款指定了别的号；style 这款一直在别的号发；style_many 这款在几个号发过、没有这个号；
   * own 参考是自家旧片，只能回原来的号；own_other 参考是自家另一个号发过的；own_nodate 查不到旧片哪天发的；own_wait 没隔满 30 天；
   * copy 和原片很像；file_unsure 同一个文件交过、说不准发出去没有；file_planned 同一个文件另一条还排着；failed 这条没检查成
   */
  key: 'kin' | 'home' | 'style' | 'style_many' | 'own' | 'own_other' | 'own_nodate' | 'own_wait' | 'copy' | 'file_unsure' | 'file_planned' | 'failed'
  /** 该发的、发过的那个号；查不到就空着 */
  name?: string
  /** 哪天发的、排在哪天 */
  at?: number
  /** 到哪天才隔满 */
  until?: number
  /** 像在哪里（出图那边写的原话） */
  text?: string
}
/** sent 已经发过；later 已经交给平台、还没到时间；batch 和这次要发的另一条是同一个文件 */
export type PublishCheckBlock = { key: 'sent' | 'later' | 'batch'; name?: string; at?: number; /** batch：另一条是哪个任务 */ with?: string }
export type PublishCheckItem = {
  id: string
  /** 同一个文件发过了：不能发，没有「照样发」 */
  blocked?: PublishCheckBlock
  reasons: PublishCheckReason[]
  /** 改到这个号就没有问题了 */
  move?: { uid: string; name: string }
  /** 画面没来得及比 */
  late?: true
}
/** 只列有话要说的；没问题的不在里面 */
export type PublishCheck = { items: PublishCheckItem[] }
export type PublishCheckInput = { ids: string[]; /** 现在连着的号 */ accounts: Array<{ uid: string; name: string }> }
