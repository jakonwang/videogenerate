/** 搬家要重启软件时用：交接时不弹「还有任务在跑」的确认框，否则没人点就一直停不下来 */
import { app } from 'electron'

let forced = false
export const isForcedRestart = () => forced

export function restartApp(input?: { force?: boolean }) {
  forced = Boolean(input?.force)
  // 界面测试里不真的重开，免得留下没人管的窗口
  if (app.isPackaged || process.env.VG_TEST_NO_RELAUNCH !== '1') app.relaunch()
  app.quit()
}
