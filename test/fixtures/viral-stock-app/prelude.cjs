/**
 * 测试程序的入口：先把会打扰人、会出网、要等很久的几处管住，再照常打开真的主进程。
 * 不改业务代码；10 分钟一轮的定时改成几秒一轮。
 */
const { app, net, BrowserWindow, Notification } = require('electron')
const http = require('node:http')
const https = require('node:https')

if (!process.env.VIDEOGENERATE_USER_DATA_DIR || !process.env.VIDEOGENERATE_DATA_DIR) throw new Error('没给临时数据目录，不能打开')

// 只准连本机：漏了哪处没换成假的，也花不了钱
const local = (url) => /^(127\.0\.0\.1|localhost|\[?::1\]?)$/.test(url.hostname)
const refuse = (url) => { console.warn('[e2e] 拦下出网', url.host); return new Error('fetch failed: e2e 不联网') }
const realFetch = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input.url ?? String(input))
  if (/^https?:$/.test(url.protocol) && !local(url)) throw refuse(url)
  return realFetch(input, init)
}
for (const lib of [http, https]) {
  for (const name of ['request', 'get']) {
    const real = lib[name]
    lib[name] = function (...args) {
      const [first] = args
      const url = first instanceof URL || typeof first === 'string' ? new URL(String(first)) : new URL(`http://${first.hostname || String(first.host || 'localhost').split(':')[0]}`)
      if (!local(url)) throw refuse(url)
      return real.apply(this, args)
    }
  }
}
net.fetch = globalThis.fetch
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND , EXCLUDE 127.0.0.1 , EXCLUDE localhost')

// 不弹通知、不抢焦点、放在屏幕外面：电脑前的人可能正在用
Notification.isSupported = () => false
app.setLoginItemSettings = () => undefined
Object.assign(BrowserWindow.prototype, {
  show() { this.showInactive() },
  focus() {},
  moveTop() {},
  center() { this.setPosition(-4000, 40) },
})

const realInterval = globalThis.setInterval
const round = Number(process.env.VG_E2E_ROUND_MS) || 3000
globalThis.setInterval = (run, ms, ...rest) => realInterval(run, ms === 10 * 60_000 ? round : ms, ...rest)

require('./out/main/bootstrap.js')
