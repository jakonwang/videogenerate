/**
 * 搬家：把这台电脑的数据打包带走、在新电脑恢复，并保证同一时间只有一台在干活。
 *
 * 打包和恢复都在「软件刚打开、什么都还没启动」时做：设置页点了之后软件重启，只开一个搬家小窗口。
 * 没打过包的电脑没有 lineage，下面的检查全都不做，和以前一样。
 */

export const MOVING_PACKAGE_VERSION = 1
export const MOVING_MANIFEST = 'klipmill-move.json'
/** 云端同步里的集合（服务器按格式放行，不用改服务器） */
export const DUTY_COLLECTION = 'desktop-duty'

/** 包里的 klipmill-move.json；最后才写，没有它就是没打完 */
export type MovingManifest = {
  version: typeof MOVING_PACKAGE_VERSION
  /** 同一份数据的编号：搬来搬去都不变 */
  lineage: string
  appVersion: string
  platform: string
  fromName: string
  /** 原来的数据目录，恢复时用来改写数据里的文件位置 */
  dataDir: string
  createdAt: number
  files: number
  bytes: number
}

export type MovingJob =
  | { kind: 'pack'; dest: string; startedAt: number }
  | { kind: 'restore'; source: string; target: string; startedAt: number }

/** userData/duty.json：只属于这台电脑，永远不打进包里 */
export type DutyState = {
  installId: string
  lineage?: string
  /** active 在干活；standby 待命，除了搬家小窗口什么都不启动 */
  role: 'active' | 'standby'
  /** 为什么待命 */
  reason?: 'packed' | 'restored' | 'taken'
  /** taken：被哪台接手的 */
  takenBy?: string
  packedTo?: string
  /** restored：恢复前这台原有的数据留在哪 */
  keptOld?: string
  job?: MovingJob
}

/** 云端：谁在干活，记录编号 = lineage */
export type DutyHolder = { installId: string; name: string; at: number }
/** 云端：每台自己的状态，记录编号 = `${lineage}.${installId}`，只由那一台写 */
export type DutyStatus = { installId: string; name: string; state: 'active' | 'standby'; at: number }

export type MovingProgress = {
  phase: 'scan' | 'copy' | 'rewrite' | 'finish'
  doneFiles: number
  totalFiles: number
  doneBytes: number
  totalBytes: number
}

/** 搬家小窗口现在该显示什么 */
export type MovingView =
  | { screen: 'packing'; dest: string; progress: MovingProgress | null }
  | { screen: 'restoring'; source: string; progress: MovingProgress | null }
  | { screen: 'job-failed'; kind: 'pack' | 'restore'; message: string }
  /** 待命：可以点「让这台接手」 */
  | { screen: 'standby'; reason: DutyState['reason']; packedTo?: string; keptOld?: string; holderName?: string; loggedIn: boolean; account?: string; message?: string }
  /** 已经在接手，等另一台停下 */
  | { screen: 'taking'; holderName: string; waitedMs: number; canForce: boolean }
  /** 本来是这台在干活，但打开时连不上云端 / 没登录，确认不了有没有被接手 */
  | { screen: 'checking'; loggedIn: boolean; message?: string }

/** missingBytes：还差多少空间，够了就是 0 */
export type MovingPlan = { bytes: number; files: number; freeBytes: number; enough: boolean; missingBytes: number; dest: string }
export type MovingSourceInfo = {
  source: string
  manifest: MovingManifest
  target: string
  freeBytes: number
  enough: boolean
  missingBytes: number
  /** 这台电脑上已经有数据（会原样留着，不删） */
  hasData: boolean
}
export type MovingResult<T = object> = ({ ok: true } & T) | { ok: false; error: string }

/** 设置页用 + 搬家小窗口用；preload 里挂在 window.api.moving，IPC 通道是 `moving:<方法名>` */
export type MovingApi = {
  /** 设置页 */
  pickPackDest: () => Promise<MovingResult<{ plan: MovingPlan }> | null>
  startPack: (input: { dest: string }) => Promise<MovingResult>
  pickPackage: () => Promise<MovingResult<{ info: MovingSourceInfo }> | null>
  pickTarget: (input: { source: string }) => Promise<MovingResult<{ info: MovingSourceInfo }> | null>
  startRestore: (input: { source: string; target: string }) => Promise<MovingResult>
  /** 搬家小窗口 */
  getView: () => Promise<MovingView>
  retryJob: () => Promise<MovingResult>
  cancelJob: () => Promise<MovingResult>
  /** 让这台接手；force：另一台没回应，用户确认已经关掉了 */
  takeOver: (input?: { force?: boolean }) => Promise<MovingResult>
  cancelTakeOver: () => Promise<MovingResult>
  /** checking 时：用户确认另一台没开，照常打开 */
  openAnyway: () => Promise<MovingResult>
  openFolder: (input: { which: 'package' | 'old' }) => Promise<MovingResult>
  quit: () => Promise<void>
  onView: (handler: (view: MovingView) => void) => () => void
  /** 界面偏好存在浏览器存储里，由小窗口读出来 / 写回去（登录类的键不带） */
  onUiPrefs: (handler: (request: { id: number; write?: Record<string, string> }) => void) => () => void
  sendUiPrefs: (input: { id: number; prefs: Record<string, string> }) => Promise<void>
}
