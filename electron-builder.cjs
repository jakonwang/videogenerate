/**
 * 桌面端打包配置（electron-builder 会自动读取本文件）。
 *
 * node_modules 只打主进程真正会加载的包：页面代码已经被 Vite 打进 out/renderer，
 * React / Vue / Remotion / Next 这些依赖服务器还要用，所以留在 package.json 的 dependencies，
 * 但不进安装包。白名单按 out/main 里的 require 自动算出，见 scripts/desktop-runtime-modules.cjs。
 */
const { desktopRuntimeModulePatterns } = require('./scripts/desktop-runtime-modules.cjs')

module.exports = {
  appId: 'com.videogenerate.app',
  productName: 'Klipmill',
  npmRebuild: false,
  directories: {
    output: 'release',
  },
  files: [
    'out/**/*',
    'package.json',
    '!node_modules/**/*',
    ...desktopRuntimeModulePatterns(__dirname),
    '!node_modules/**/*.map',
    '!node_modules/**/*.d.ts',
    '!node_modules/**/*.md',
    '!node_modules/better-sqlite3/deps/**/*',
    '!node_modules/better-sqlite3/src/**/*',
    '!node_modules/better-sqlite3/test/**/*',
    '!node_modules/ffprobe-static/bin/linux/**/*',
    '!node_modules/ffprobe-static/bin/win32/ia32/**/*',
  ],
  // Chromium 自带 55 种界面语言；应用只支持中文、英文、越南语
  electronLanguages: ['zh-CN', 'zh-TW', 'en-US', 'vi'],
  afterPack: 'scripts/after-pack-prune.cjs',
  extraResources: [
    {
      from: 'resources/icon-brand-green.png',
      to: 'icon-brand.png',
    },
  ],
  asarUnpack: [
    'node_modules/better-sqlite3/build/Release/*.node',
    'node_modules/sharp/**',
    'node_modules/@img/**',
    'node_modules/ffmpeg-static/**',
    'node_modules/ffprobe-static/bin/win32/x64/**',
    'node_modules/ffprobe-static/bin/darwin/**',
  ],
  win: {
    icon: 'resources/icon-brand-green.png',
    extraResources: [
      {
        from: 'tmp/creatok-cli/win/package/bin/creatok.exe',
        to: 'creatok/creatok.exe',
      },
    ],
    target: [
      {
        target: 'nsis',
        arch: ['x64'],
      },
    ],
    artifactName: '${productName}-${version}-Setup.${ext}',
  },
  nsis: {
    include: 'resources/installer.nsh',
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    allowElevation: true,
    deleteAppDataOnUninstall: false,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    runAfterFinish: true,
  },
  mac: {
    icon: 'resources/icon-brand-green.png',
    category: 'public.app-category.video',
    target: [{ target: 'dmg' }, { target: 'zip' }],
    artifactName: '${productName}-${version}-mac-${arch}.${ext}',
    identity: '-',
    hardenedRuntime: false,
    gatekeeperAssess: false,
    extraResources: [
      {
        from: 'tmp/creatok-cli/mac/package/bin',
        to: 'creatok',
        filter: ['creatok'],
      },
    ],
  },
  dmg: {
    artifactName: '${productName}-${version}-mac-${arch}.${ext}',
  },
  publish: {
    provider: 'generic',
    url: 'https://update.example.com',
  },
}
