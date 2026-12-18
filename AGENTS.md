# AGENTS.md

工作流程必须遵循：

1. 获取目标页面的代码或截图
2. 根据设计稿，在当前项目中实现页面
3. 不允许直接把生成的 HTML 原样粘贴进生产代码（除非明确要求）
4. 必须按照当前项目的组件结构、框架规范（React/Vue/Next等）重写
5. 尽量复用已有组件
6. 保持设计稿的布局、间距、颜色、层级一致
7. 完成后运行项目并验证页面效果
## 设计规范：KLIPMILL Design System 1.0（全局，必须遵循）

规范原文在 `docs/design-system/`（KLIPMILL.pdf、klipmill.css、klipmill.json、contrast.csv）。

1. 颜色、尺寸、字号、圆角、动效、层级一律引用 `--km-*` 变量（`src/renderer/src/design-system/km-tokens.css`），页面和组件里不写十六进制颜色，不自定义新的颜色。
2. 旧变量 `--theme-*`、`--stat-*`、`--sem-*` 只是别名，都指向 `--km-*`；新代码直接用 `--km-*`。
3. 优先复用公共组件：`ui-kit.css` 里的 `vg-btn` / `vg-input` / `vg-select` / `vg-pill` / `vg-chip` / `vg-count` / `vg-seg` / `vg-tabs` / `vg-table` / `vg-card` / `vg-dialog` / `vg-menu` / `vg-notice`，以及 `km-components.css` 里的 `km-tag`、`km-filter`（标准状态筛选栏）、`km-metric`（指标卡）、`km-banner`。没有合适的组件时先补公共组件，再在页面使用。
4. 关键规则：
   - 主色 `--km-brand` 只给当前最重要的一个动作和选中状态；每个操作区只放一个实心主按钮，按钮文字用 `--km-ink`。
   - 状态色按含义选：success 完成/放量/盈利，info 运行/维持/提示，warning 待审批/优化/中风险，danger 失败/止损/高风险，ai AI 建议，neutral 已用/暂停/历史。一项状态只突出一次，不用整圈彩色边框、渐变、外发光。
   - 圆角：标签 6、按钮和输入框 8、卡片 12、弹窗 16。控件高 36（紧凑 32），表头 44，表格行 64（紧凑 52）。
   - 金额、数量、比率右对齐并用等宽数字；金额默认白色，确认亏损才用 danger。
   - 品牌插画只在工作总览保留，业务页页头不放装饰图；页头图标只用线条图标。
   - 进度条只在进行中显示，完成后移除；图片上不贴「已使用」之类的黄色标签。
5. 深色（dark-teal）是规范本身；浅色和黑白主题用同名变量的浅色数值，所以只要引用 `--km-*`，所有主题自动可用。
