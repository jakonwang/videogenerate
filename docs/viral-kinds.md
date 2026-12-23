# 爆款复刻：品类怎么配、以后怎么加新品类

现在有 7 类：耳环、项链、手链、脚链、戒指、手机挂绳（试用）、其他商品（试用）。
「其他商品」是兜底的：手机壳、包、衣服都归它，不套首饰的毫米规则，用商品填的尺寸，没填就照图。

## 一个品类的资料在哪

| 要改什么 | 在哪 |
| --- | --- |
| 商品名怎么认（中、越、英、泰、印尼、马来）、一份几件、参考视频借同品类的还是只照自己的、每天出片默认开关和条数、是不是试用 | `src/shared/viralKinds.ts` 的 `VIRAL_KIND_RULES` |
| 能拍哪些动作、戴哪拿哪、占画面多大、看点、常见画错的地方、怎么数、照哪里量大小 | `src/shared/viralKindSpec.ts`：首饰照 `NECKLACE` 写，不戴在身上的用 `goods()` 填一份 |
| 不是首饰的：商品清单怎么问、两家说法怎么合并（挂绳按类合计，小珠子不数） | `src/shared/viralGoodsFacts.ts` |
| 真实尺寸最大多少毫米（超过就不收） | `src/shared/productSize.ts` 的 `MAX`；类型加进 `MeasuredKind` |
| 界面上的名字 | 8 种语言：`locales/ai-manager/*.json` 的 `production.kinds`，`locales/*.json` 的 `productLibrary.realSize.how` |

每天出片的开关、条数、上限、要不要先过样片，都从 `VIRAL_KIND_RULES` 读，不用另外改。

## 加一个新品类（比如发饰）

1. `viralKinds.ts`：`ViralKind` 加名字；`VIRAL_KIND_RULES` 加一行，先写 `trial: true`、`daily: { enabled: false, perDay: 1 }`。
2. 是首饰的，还要加进 `JewelryKind` 和 `VIRAL_KINDS`；不是首饰的，在 `shootKindOf`、`kindOfTitle` 里加认法。原来被 `productSize.ts` 的 `ACCESSORY` 排除的词（发夹、钥匙扣）要先认、后排除。
3. `viralKindSpec.ts`：写一份 `ViralPieceSpec`，放进 `PIECES`。
4. `productSize.ts`：加尺寸上限。
5. 8 种语言补名字和「怎么量」。
6. 跑 `npx tsc --noEmit -p tsconfig.json`：漏填的地方大多会直接报错。再跑 `viral-shoot-kinds`、`product-size`、`daily-production`、`locale-parity` 四个测试，并把新品类的真实店铺标题加进 `product-size` 测试。
7. 手工复刻一条真片子，看过没问题再去掉 `trial`。

## 规矩

- 耳环的提示词是盲比赢下来的，一个字都不能改，测试会逐字比。
- 新品类默认关。打开以后每款也要先通过一条样片，才会自己接着做。
- 不是首饰的不能混进 `VIRAL_KINDS`：店长算首饰占比、自动发布合格率都按它算。
- 店里没卖的品类不先加：没有真商品，认名字和画得对不对都没法验。
