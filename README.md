# VideoGenerate（Electron + Vue3 + Node.js）

用于批量生成短视频的桌面工作台，开发环境为 Windows，部署环境可运行在 Linux。
当前仓库遵循前后端分离：

- 渲染层：Vue3 / React 页面与交互
- 主进程：Node.js 业务模块、任务队列、FFmpeg 调度

## 快速开始（Windows PowerShell）

```bash
npm install
npm run setup:fonts   # 首次或 CI 拉取 Noto woff2 到 resources/fonts
npm run dev
```

打包前同样建议执行 `npm run setup:fonts`。`npm run build` 会将字体复制到 `out/main/resources/fonts`。

## 测试

```bash
npm test                        # 全部冒烟测试（test/*.smoke.ts、*.smoke.cjs），默认 4 个并行
npm test -- clone-shot gmv      # 只跑文件名包含任一关键词的
npm test -- --e2e               # 另外跑 test/*.e2e.cjs（先 npm run build）
npm test -- --list              # 只列出会跑哪些
npx tsx test/xxx.smoke.ts       # 单跑一个
```

`test/known-failures.json` 登记了已知失败的测试和原因：它们失败不影响 `npm test` 的结果，只有新出现的失败才算失败。修好一个就从清单里删掉。

## 文档

- `docs/requirements.md`：需求与模块说明、使用说明
- `docs/requirements-2026-05-19-encoding-governance-round10.md`：本轮编码治理记录
