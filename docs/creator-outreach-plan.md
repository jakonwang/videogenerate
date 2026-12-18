# 达人邀约 + 达人私信 规划

> 2026-12-17。只是规划，未写代码。参考对象：ScoreHub 插件 3.4.0（用户 Chrome 里已装）。

## 一、ScoreHub 是怎么做的（拆插件看到的）

1. **界面在云端，插件只是"传话的"。** 插件本身只有一个壳：浮窗里嵌了 `app.scorehub.cn` 的网页。云端网页想调 TikTok 时，通过 `page.request / page.cookie / page.dom / timer / task` 这几类指令让插件去做。
2. **所有 TikTok 请求都在已登录的联盟后台页面里发。** 插件往 `affiliate.tiktok.com` 注入一段脚本，用页面自己的 fetch/XHR 发请求，所以自动带上页面的 Cookie 和签名。我们现在的 `pageApi`（`src/main/modules/tiktok-creator-hub/browser.ts`）原理一样。
3. **碰到滑块会被识别出来。** 它专门读返回头里的 `bdturing-verify`、`x-vc-bdturing-parameters`，用来判断是否触发了风控验证（它还会尝试自动过验证码，我们不做，沿用 5.0.251 的"弹按钮让用户自己拖"）。
4. **批量邀约 = 建"定向邀约组"再分批加人。** 能看到的设置：邀约名称（≤20 字，达人看不到）、推广商品和佣金、有效期开始/结束、邀约内容、图片模板；"每批发完等几秒"可调，并提示调小更容易被风控；可以过滤"N 天内邀约过""品牌黑名单""被店铺拉黑"的达人；有执行结果、进度、失败跳过当前批次继续；能同步邀约组的"已接受 / 已推广"人数。
5. **私信 = 批量站内信任务 + 话术模板。** 可以对选中的达人或"样品申请"的达人批量发；达人回复跳到卖家后台看。界面上方显示"TikTok 官方授权 已授权"，说明回复、样品申请的实时同步走的是官方授权接口，发送走页面。
6. **防卡顿的做法。** 它有个"聊天请求优化"开关：限制 TikTok 页面自己的聊天轮询（同时最多 3 个请求），并把聊天长连接的消息攒批处理。原因是联盟后台的聊天页本身很重，开久了会卡。
7. **任务在后台跑。** 关掉面板任务也继续，有定时器保活；任务名默认"批量站内信 + 日期"。

## 二、我们现在有什么

| 已有 | 位置 | 能复用什么 |
| --- | --- | --- |
| 每店铺独立登录窗口（partition） | `tiktok-creator-hub/browser.ts` | 登录、在页面里发请求 |
| 达人广场搜索 + 达人详情 | `service.ts` 里 `marketplace/find`、`marketplace/profile` | 选达人页的数据来源 |
| 达人池、联系状态、等级、拉黑、收藏 | `repo.ts` 的 `ch_pool`、`ch_contacts` | 过滤和去重 |
| 旧"建联插件"（11-15 删掉了） | 提交 `d1d8fd4f` 之前 | 官方 Partner API 的签名、OAuth，以及定向合作、发私信、读会话的接口名（`create_target_collaboration`、`send_im_message`、`get_message_in_the_conversation` 等） |
| 主进程 worker、后台记录库 | `lib/mainWorker.ts`、`backgroundRecordStore` | 让写库不卡界面 |
| 商品批量改价/上下架的队列 | `store-edits/service.ts` | **直接照搬**：每条一行入库、同店铺排队跨店并行、随机间隔、连续 3 次失败停店、滑块停店、重启续跑、停止批次 |
| 卖家后台限速 + 滑块识别 | `seller-inventory/sellerPace.ts`、`seller-inventory/browser.ts` | 每店节奏、看到验证框就暂停 5 分钟、让用户自己拖 |
| 常驻后台页 | `store-products/sellerPages.ts` | 每店一个常驻页面、空闲 2 分钟关闭 |
| Zalo 联系 + 话术模板 | `ChZaloDialog`、`shared/creatorHubContacts.ts` | 模板变量 `{name}{handle}{shop}{followers}`、联系状态 |

缺的：**任何"写"的动作都还没有**（`pageApi` 只允许读接口路径，也没有滑块识别和限速）；没有邀约/私信记录表（"90 天内邀约过"只靠平台返回的标记）；没有消息收件箱。现在的"批量邀约"只是复制达人账号去后台粘贴。

现有的卡顿隐患（这次一起改）：达人池 `listPool` / `listCrm` 每次都整表读出再打分，打开达人详情还会把两张表全读一遍；选达人列表是分页切片不是虚拟滚动；同步进度每 1.5 秒轮询一次。

另外要注意：联盟中心 2027 年春会并入卖家中心（seller-xx.tiktok.com），地址不能写死 `affiliate.tiktok.com`。

## 三、两条发送通道（推荐：页面通道为主，官方接口为辅）

| | A. 页面通道（和 ScoreHub 一样） | B. 官方 Partner API |
| --- | --- | --- |
| 怎么做 | 在店铺登录窗口里调联盟后台自己的接口 | 用旧建联插件那套签名 + 授权 |
| 优点 | 只要登录了就能用，不用申请权限 | 稳定、有文档、不会弹滑块 |
| 缺点 | 接口会改，发多了会弹滑块 | 要每个店铺授权；越南本土店之前查到是"未连接"，要先确认能不能授权 |
| 用在 | 建邀约组、加人、发私信（第一期全部走这里） | 第二期：同步达人回复和样品申请；授权成功的店铺发送也可以切过来 |

**第 0 步必须先做：录接口。** 邀约和私信的请求格式不能猜。做法：在软件里打开某个店铺的联盟后台窗口，你手动发 1 次定向邀约、给 1 个达人发 1 条私信，软件把这几次请求的地址和内容记下来（只记录，不重发）。之后照着这个格式写。目前插件里能确认存在的只有 `/api/v1/oec/affiliate/seller/invitation_group/search/creator`。

## 三点五、已录到的真实接口（12-17，越南店）

### 邀约：把达人加进已有的定向邀约组（4 步，全部是 affiliate.tiktok.com 页面里的 POST，返回 `code:0` 算成功）

1. `POST /api/v1/oec/affiliate/seller/invitation_group/creator/relevancy/prediction`（可选，页面顺带调的）
   `{"scene":3,"invitation_group":{"id":"<组ID>","creator_id_list":[{"base_info":{"creator_id":"","nick_name":"","creator_oec_id":"<达人ID>"}}]}}`
2. `POST /api/v1/oec/affiliate/seller/quota/connection/check` — 查建联额度
   `{"creator_ids":["<达人ID>"]}` → `data.is_pass`、`data.quota`（这家店 `is_unlimited:true`）
3. `POST /api/v1/oec/affiliate/seller/invitation_group/conflict_check` — 查达人是否已在别的组里有同商品
   `{"invitation":{"id":"<组ID>","creator_id_list":[{"base_info":{"creator_id":"<ID>","creator_oec_id":"<ID>","nick_name":"<昵称>"}}],"product_list":[{"product_id":"<商品ID>","item_sold":"0","commission_effective_time":"0","product_status":0,"group_product_status":0,"effective_status":1,"stock":"0","ads_commission_effective_time":"0"}]}}`
4. `POST /api/v1/oec/affiliate/seller/invitation_group/creators_add` — 真正加人
   `{"group_id":"<组ID>","creator_ids":["<达人ID>"]}` → `data.success_cnt / conflict_cnt / invited_cnt`

ScoreHub 的批量方式：每天建很多个组，名字 `定向邀约{日期}_{序号}_sh`，**每组 50 人**，满了开新组。我们照做。

**读邀约组列表**（已录到）：`POST /api/v1/oec/affiliate/seller/invitation_group/search`
`{"search_params":{"query_items":[{"type":4,"key":"<名称关键字>"}],"filter_accept_status":3,"search_group_type":[1,5,3,2,9,7,10]},"invitation_group_status":1,"page_size":50,"cur_page":1}` → `data.invitation_list[]`（`id,name,message,end_time,creator_cnt,product_list,free_sample_rule,group_status`）

**新建邀约组**（从页面脚本 `AffiliateInvitationGroupCreate` 读出来的，未实际提交过）：`POST /api/v1/oec/affiliate/seller/invitation_group/create`
`{"invitation_group":{"name","message","group_type":1,"free_sample_rule":{"has_free_sample":true,"is_free_sample_auto_review":false,"sample_setting_type":0},"end_time":"<毫秒>","product_list":[{"product_id","target_commission":<佣金%×100，如 15%→1500>}],"creator_id_list":[{"base_info":{"creator_id":"","nick_name":"","creator_oec_id":"<达人ID>"}}],"delivery_requirements":{"content_option":1}}}`
建组时可以直接带最多 50 个达人，所以 50 人只要 1 个请求。其他有用的：`invitation_group/sensitive_text_check`（查邀约文案）、`invitation_group/rate_limit_info`、`invitation_group/invitation/limit`。

### 私信：走 TikTok 聊天协议（不是普通接口）

- 读：`POST https://oec-im-tt-sg.tiktokglobalshopv.com/v1/message/get_by_user`（cmd 200）、`/v1/message/get_by_conversation`（cmd 301）、`/v1/conversation/get_group_list`（cmd 690），请求和返回都是 protobuf 二进制
- 长连接 `wss://frontier.byteoversea.com/ws/v2`，帧里 `8.1` 是指令号：610/608 标已读、605 心跳类、2000/2001 正在输入
- **发送 = 长连接指令 100**（已录到，"Ok bạn nhé"）。内层 `8.100` 的字段：
  `1:会话ID(字符串)`、`2:会话类型 2`、`3:会话短ID(数字)`、`4:文本内容`、多个 `5:{key,value}` 扩展（`PIGEON_BIZ_TYPE=1`、`monitor_send_message_platform=pc`、`sender_role=2`、`shop_region=VN`、`sender_im_id=<店铺 IM 账号>`、`sender_im_role=2`、`type=text`、`s:client_message_id=<随机UUID>`）、`6:1000`（消息类型=文本）、`8:<同一个UUID>`
  外层还有 `4:<登录令牌>` 和 `5:{X-Bogus: <签名>}`——**每一帧都有页面算出来的签名，不能自己拼帧发**。
- **结论：私信要让页面自己发**。做法和 ScoreHub 一样（它有 `page.dom.query/click` 能力）：后台打开聊天页 → 打开某个达人的会话 → 把内容填进输入框 → 点 Send → 等指令 100 的回执。慢一点但最稳，签名、登录全由页面处理。
- **和没聊过的达人开会话**：打开 `affiliate/creator/detail?cid=<达人ID>`，点 Invite 右边的聊天图标，页面右侧弹出聊天抽屉并自动建好会话，里面有 "Send a message" 输入框和 Send 按钮。自动发私信就走这条路。
- **平台限制**（抽屉里写的）：达人回复前最多发 5 条；达人不回复，要等最后一条之后 30 天才能再发。

## 四、怎么保证不卡（这是重点）

1. **发送不在界面里做。** 任务引擎放在主进程，任务和每个达人的发送结果写进 SQLite，写库走已有的 worker。界面只订阅进度，**每 0.5 秒合并推一次**，不会一条一条刷。
2. **每个店铺只开一个后台窗口，任务期间一直复用。** 现在 `withAffiliatePage` 每次都新开窗口再关掉，批量时会很慢很卡。改成"店铺工作窗口池"：用完空闲 5 分钟再关。
3. **请求一律带超时，并用 `mainFrame.executeJavaScript`。** 飞瓜那次踩过坑，`webContents.executeJavaScript` 会卡死主进程等待。每个请求 30 秒超时，超时就算失败进入重试，不会把整个软件拖住。
4. **同店铺排队、不同店铺并行。** 一个店铺同时只跑一个任务；最多 3 个店铺同时跑。
5. **表格用虚拟滚动。** 达人广场能搜到几百万人，选人列表、任务明细、消息列表都只渲染看得见的行；勾选只存达人 ID。
6. **收件箱不狂刷。** 只在打开"消息"页时每 60 秒拉一次增量（按游标），关掉就停；新消息只更新红点数字。不打开 TikTok 自己的聊天页面，就不会有它那套重轮询。
7. **重启接着跑。** 任务状态全在库里，软件重开后自动从没发的那个达人继续。
8. **达人池改成按需读。** 分数在同步时算好存进带索引的列，列表按页查询，不再每次整表读出打分；进度改成主进程主动推送，不再 1.5 秒轮询。

## 五、防封号（默认值偏保守，高级设置里能改）

- 每批人数 + 每批间隔（默认间隔 30 秒，再加随机 0–15 秒）
- 每店每天上限（默认邀约 200 人、私信 100 条，具体按录接口后看到的平台限制再调）
- 自动跳过：90 天内邀约过、已合作、拉黑、品牌黑名单、已在本任务里
- 检测到滑块（返回头 `bdturing-verify`）或连续 3 次失败 → **整个店铺任务自动暂停**，弹出"去验证"按钮，用户在打开的窗口里自己拖完再点"继续"
- 话术支持变量（`{达人名}`、`{商品名}`、`{佣金}`），避免每条一模一样；可选"AI 帮我改写成多种说法"（按点数扣）
- 所有发送都留记录：谁、哪个店铺、几点、发了什么、结果

## 六、界面（按"普通用户一眼会用"）

只加两个入口，放进达人管理现有标签栏：

1. **选达人页** 勾选达人后，底部出现一条操作栏：`已选 N 人 · 发邀约 · 发私信 · 加入达人池`。点"发邀约"弹一个三步窗口：
   - 第 1 步 选商品和佣金（默认带上店铺热卖款和上次的佣金）
   - 第 2 步 写邀约内容（默认填上次用的模板，可切换模板）
   - 第 3 步 确认：将发 N 人，自动跳过 M 人（列出原因），预计用时；点"开始"后任务进后台
2. **新标签"邀约与消息"**，里面三块：
   - **任务**：每个任务一行，进度条、成功/跳过/失败数、暂停/继续/停止；点开看每个达人的结果，失败的可以"重发失败的"
   - **消息**：达人回复的收件箱，左边会话列表、右边聊天，可直接回复；未读数显示在标签上
   - **效果**：每个邀约组 已邀约 → 已接受 → 已申样 → 已发视频 → 已出单（接到现有履约率数据）
   - 话术模板、发送节奏这些高级设置收在"设置"里，默认不展开

达人池列表里"合作情况"一列补上：已邀约（日期）/ 已接受 / 已回复。

大改界面前先出效果图给你看。

## 七、分期

| 期 | 内容 | 验收 |
| --- | --- | --- |
| **0** | 录接口：邀约、加人、发私信、读会话、读邀约组状态 | 拿到真实请求格式 |
| **1** | 任务引擎（店铺窗口池、排队、限速、滑块暂停、重启续跑）+ 批量邀约 + 批量私信 + 话术模板 + 任务页 + 收件箱（读回复、直接回复）+ 达人池状态联动 | 真实店铺给 5 个达人发邀约、3 条私信成功，能看到并回复达人消息；发 200 人过程中界面滑动不卡、主进程无长时间阻塞 |
| **2** | 邀约组效果同步（已接受/已推广）、样品申请达人批量发信 | 数字和后台一致 |
| **3** | 官方授权通道（能授权的店铺）、样品申请达人批量发信、邀约效果漏斗、AI 改写话术 | 授权店铺回复实时同步 |
| **4** | 网页版/手机：在网页上建任务，由电脑上的软件代发（店铺登录只在电脑上） | 网页建的任务电脑端能跑完并回写进度 |

## 八、需要你决定的

1. 第一期是否先只做"批量邀约"，私信放第二期？（推荐，邀约量大、价值最直接）
2. 每店每天默认上限给多少比较放心？
3. 第 0 步录接口时，需要你在软件里手动给 1 个达人发 1 次邀约、1 条私信——用哪个店铺、哪个达人？
