/**
 * 把真商品照片对准盖到 AI 画的耳环上（纯程序，不联网、不调用 AI）。
 * 用法：await realPaste(sharp, AI图路径, 框数组, 透明底商品图路径, { mirrorOk?, minScore? })，返回 { ok, score, earrings, png, reason }
 * 只做：平移 / 旋转 / 缩放 / 轻微仿射 + 低频调光。不做局部扭曲，不改商品细节。
 */
type SharpLike = (input: any, opts?: any) => any

export type Box = [number, number, number, number] // 0-1000 比例 [左,上,右,下]
export interface PasteOptions {
  /** 没盖住圈底的那张（同构图、同尺寸）。给了它：在它上面对准，被盖住的地方不贴，并且能分清“被盖住”和“款式不同” */
  before?: string | Buffer
  /** 商品以耳圈平面左右对称（镜像后仍是同一款）才允许设 true，默认不允许 */
  mirrorOk?: boolean
  /** 低于这个分数判不合格，默认 0.55 */
  minScore?: number
  /** 不合格也照样输出贴好的图（只给人看） */
  force?: boolean
  debugDir?: string
  debugName?: string
}
export interface EarringResult {
  /** 用的第几张商品照片（从 0 起） */ photo: number
  /** 外轮廓对得上多少 / 里面的棱线花纹对得上多少（分开看：轮廓低=款式或角度不对，只有花纹低=画糊了） */ outline: number; texture: number
  /** 没盖住那张上的重合度，没给 before 时等于 score */ scoreBefore: number
  sprite: number; mirrored: boolean; score: number
  edge: number; iou: number; tone: number; spill: number; hidden: number
  stretch: number; /** 贴好后与真照片的花纹一致度（高频相关，1=一样） */ same: number; /** 贴之前 AI 画的那只的一致度，用来对比 */ sameBefore: number; /** 贴得自然不自然 0–1（白边、残痕、明暗、清晰度、露出的补底多少），低于 MIN_NATURAL 不采用；没贴时为 0 */ natural: number; rotateDeg: number; scale: number; reason: string
}
/** 自然度门槛：按 19 张的样子定的，不是盲看分数拟合出来的 */
export const MIN_NATURAL = 0.72
/** 贴完花纹一致度低于它就不采用 */
const MIN_SAME = 0.93
export interface PasteResult { ok: boolean; score: number; earrings: EarringResult[]; png: Buffer | null; ms: number; reason: string }

interface Img { w: number; h: number; c: Float32Array } // RGB 交错 0-255
interface Sprite { w: number; h: number; rgb: Float32Array; a: Float32Array; photo?: number; /** 只用来贴的版本：边缘重算过、压缩噪点去掉（对准和打分仍用原样） */ paint?: Sprite } // rgb 已去掉透明边污染
type P6 = number[] // tx,ty,logScale,rot,aniso,shear

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v)

// ---------- 基础图像工具 ----------
function blur(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  if (sigma < 0.3) return src.slice()
  let cur = src
  if (sigma < 2) {
    const r = Math.ceil(sigma * 3), k: number[] = []
    let s = 0
    for (let i = -r; i <= r; i++) { const v = Math.exp(-(i * i) / (2 * sigma * sigma)); k.push(v); s += v }
    for (let i = 0; i < k.length; i++) k[i] /= s
    const t = new Float32Array(w * h), o = new Float32Array(w * h)
    for (let y = 0; y < h; y++) {
      const b = y * w
      for (let x = 0; x < w; x++) { let v = 0; if (x >= r && x < w - r) for (let i = 0; i <= 2 * r; i++) v += k[i] * src[b + x - r + i]; else for (let i = -r; i <= r; i++) v += k[i + r] * src[b + clamp(x + i, 0, w - 1)]; t[b + x] = v }
    }
    for (let i = -r; i <= r; i++) { const q = k[i + r]; for (let y = 0; y < h; y++) { const f = clamp(y + i, 0, h - 1) * w, b = y * w; for (let x = 0; x < w; x++) o[b + x] += q * t[f + x] } }
    return o
  }
  const r = Math.max(1, Math.round(Math.sqrt((12 * sigma * sigma) / 3 + 1) / 2 - 0.5)), n = 2 * r + 1
  for (let pass = 0; pass < 3; pass++) {
    const t = new Float32Array(w * h), o = new Float32Array(w * h)
    for (let y = 0; y < h; y++) {
      let s = 0; const b = y * w
      for (let i = -r; i <= r; i++) s += cur[b + clamp(i, 0, w - 1)]
      for (let x = 0; x < w; x++) { t[b + x] = s / n; s += cur[b + Math.min(w - 1, x + r + 1)] - cur[b + Math.max(0, x - r)] }
    }
    for (let x = 0; x < w; x++) {
      let s = 0
      for (let i = -r; i <= r; i++) s += t[clamp(i, 0, h - 1) * w + x]
      for (let y = 0; y < h; y++) { o[y * w + x] = s / n; s += t[Math.min(h - 1, y + r + 1) * w + x] - t[Math.max(0, y - r) * w + x] }
    }
    cur = o
  }
  return cur
}
const chan = (c: Float32Array, k: number) => { const o = new Float32Array(c.length / 3); for (let i = 0; i < o.length; i++) o[i] = c[i * 3 + k]; return o }
const gray = (c: Float32Array) => { const o = new Float32Array(c.length / 3); for (let i = 0; i < o.length; i++) o[i] = 0.299 * c[i * 3] + 0.587 * c[i * 3 + 1] + 0.114 * c[i * 3 + 2]; return o }
/** 到集合的距离（像素，3-4 倒角），同时给最近点 */
function distTo(set: Uint8Array, w: number, h: number): { d: Float32Array; near: Int32Array } {
  const d = new Float32Array(w * h).fill(1e6), near = new Int32Array(w * h).fill(-1)
  for (let i = 0; i < w * h; i++) if (set[i]) { d[i] = 0; near[i] = i }
  const go = (i: number, j: number, c: number) => { if (d[j] + c < d[i]) { d[i] = d[j] + c; near[i] = near[j] } }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (x) go(i, i - 1, 1); if (y) { go(i, i - w, 1); if (x) go(i, i - w - 1, 1.414); if (x < w - 1) go(i, i - w + 1, 1.414) } }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; if (x < w - 1) go(i, i + 1, 1); if (y < h - 1) { go(i, i + w, 1); if (x) go(i, i + w - 1, 1.414); if (x < w - 1) go(i, i + w + 1, 1.414) } }
  return { d, near }
}
const inv = (m: Uint8Array) => { const o = new Uint8Array(m.length); for (let i = 0; i < m.length; i++) o[i] = m[i] ? 0 : 1; return o }
const dilate = (m: Uint8Array, w: number, h: number, r: number) => { const { d } = distTo(m, w, h), o = new Uint8Array(m.length); for (let i = 0; i < o.length; i++) o[i] = d[i] <= r ? 1 : 0; return o }
const erode = (m: Uint8Array, w: number, h: number, r: number) => inv(dilate(inv(m), w, h, r))
function components(m: Uint8Array, w: number, h: number): { id: Int32Array; list: { n: number; x0: number; y0: number; x1: number; y1: number }[] } {
  const id = new Int32Array(w * h).fill(-1), list: any[] = [], st: number[] = []
  for (let s = 0; s < w * h; s++) {
    if (!m[s] || id[s] >= 0) continue
    const k = list.length, b = { n: 0, x0: w, y0: h, x1: 0, y1: 0 }
    st.push(s); id[s] = k
    while (st.length) {
      const i = st.pop()!, x = i % w, y = (i / w) | 0
      b.n++; b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x); b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y)
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const j = Y * w + X; if (m[j] && id[j] < 0) { id[j] = k; st.push(j) } }
    }
    list.push(b)
  }
  return { id, list }
}

/** 只抹很小的起伏（压缩噪点），刻字、棱线、钻都比它强得多，不受影响 */
function calm(c: Float32Array, a: Float32Array, w: number, h: number): Float32Array {
  const g = blur(gray(c), w, h, 0.6), o = c.slice(), R = 2
  for (let y = R; y < h - R; y++) for (let x = R; x < w - R; x++) {
    const i = y * w + x; if (a[i] < 0.3) continue
    let s = 0, r0 = 0, r1 = 0, r2 = 0
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { const j = i + dy * w + dx, d = (g[j] - g[i]) / 6, q = a[j] < 0.3 ? 0 : Math.exp(-(dx * dx + dy * dy) / 5 - d * d / 2); s += q; r0 += q * c[j * 3]; r1 += q * c[j * 3 + 1]; r2 += q * c[j * 3 + 2] }
    if (s > 0) { o[i * 3] = r0 / s; o[i * 3 + 1] = r1 / s; o[i * 3 + 2] = r2 / s }
  }
  return o
}

// ---------- 真商品图：按连通块拆单只 ----------
export async function loadSprites(sharp: SharpLike, file: string | Buffer): Promise<Sprite[]> {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const w = info.width, h = info.height, m = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) m[i] = data[i * 4 + 3] > 60 ? 1 : 0
  const { id, list } = components(m, w, h)
  const big = Math.max(...list.map((b) => b.n))
  const out: { x: number; s: Sprite }[] = []
  list.forEach((b, k) => {
    if (b.n < big * 0.4) return
    const pad = 4, W = b.x1 - b.x0 + 1 + pad * 2, H = b.y1 - b.y0 + 1 + pad * 2
    const rgb = new Float32Array(W * H * 3), a = new Float32Array(W * H), solid = new Uint8Array(W * H)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const X = x + b.x0 - pad, Y = y + b.y0 - pad
      if (X < 0 || Y < 0 || X >= w || Y >= h) continue
      const i = Y * w + X, j = y * W + x
      if (id[i] >= 0 && id[i] !== k) continue
      a[j] = id[i] === k ? data[i * 4 + 3] / 255 : 0
      for (let c = 0; c < 3; c++) rgb[j * 3 + c] = data[i * 4 + c]
      solid[j] = a[j] > 0.92 ? 1 : 0
    }
    // 抠图时被误抠掉的白色高光：很小、四周全是接近纯白的金属，才补；镂空花纹四周有明暗，不会动
    const thin = new Uint8Array(W * H); for (let j = 0; j < W * H; j++) thin[j] = a[j] <= 0.92 ? 1 : 0
    const hc = components(thin, W, H), rim: number[][] = hc.list.map(() => [])
    for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) { const j = y * W + x; if (!thin[j]) continue; for (const q of [j - 2, j + 2, j - 2 * W, j + 2 * W]) if (!thin[q]) rim[hc.id[j]].push(0.299 * rgb[q * 3] + 0.587 * rgb[q * 3 + 1] + 0.114 * rgb[q * 3 + 2]) }
    const mend = hc.list.map((c, q) => { const t = rim[q].sort((m, n) => m - n); return c.x0 > 0 && c.n > 3 && c.n < b.n * 0.035 && t.length > 5 && t[Math.floor(t.length * 0.1)] > 180 })
    const mended = new Uint8Array(W * H)
    if (mend.some(Boolean)) {
      const hole = new Uint8Array(W * H); for (let j = 0; j < W * H; j++) if (thin[j] && mend[hc.id[j]]) hole[j] = 1
      const f = fillPlate(rgb, W, H, hole); for (let j = 0; j < W * H; j++) if (hole[j]) { mended[j] = 1; a[j] = 1; solid[j] = 1; for (let c = 0; c < 3; c++) rgb[j * 3 + c] = f[j * 3 + c] }
    }
    // 抠图边一圈常带原背景的白，颜色改用往里 1.5 像素处的真商品颜色
    const core = erode(solid, W, H, 1.2), { d, near } = distTo(core, W, H)
    for (let j = 0; j < W * H; j++) if (!core[j] && near[j] >= 0 && d[j] < 6) for (let c = 0; c < 3; c++) rgb[j * 3 + c] = rgb[near[j] * 3 + c]
    // 外轮廓重新算软边：抠图留下的锯齿抹平，往里收半个像素去掉底色；里面的半透明镂空不动
    const outside = new Uint8Array(W * H); { const big = hc.list.map((c) => c.n > b.n * 0.004); for (let j = 0; j < W * H; j++) if (a[j] < 0.5 && (hc.id[j] < 0 || big[hc.id[j]])) outside[j] = 1 }
    const rim2 = distTo(outside, W, H).d
    const pr = rgb.slice(), core2 = erode(solid, W, H, clamp(Math.max(W, H) / 200, 1.5, 2.2)), n2 = distTo(core2, W, H), cm = Float32Array.from(core2), cw = blur(cm, W, H, 1.5), cc3 = [0, 1, 2].map((c) => blur(chan(rgb, c).map((v, i) => v * cm[i]) as Float32Array, W, H, 1.5))
    for (let j = 0; j < W * H; j++) if (!core2[j] && n2.near[j] >= 0 && n2.d[j] < 8 && rim2[j] < 5) for (let c = 0; c < 3; c++) pr[j * 3 + c] = cw[j] > 0.04 ? cc3[c][j] / cw[j] : rgb[n2.near[j] * 3 + c]
    if (mended.some(Boolean)) { // 补过的高光连同毛边一起抹顺，不留碎片
      const z = dilate(mended, W, H, 2.5), zs = blur(Float32Array.from(z), W, H, 1), q = [0, 1, 2].map((c) => blur(chan(pr, c), W, H, 2.2)); for (let j = 0; j < W * H; j++) if (zs[j] > 0 && core2[j]) for (let c = 0; c < 3; c++) pr[j * 3 + c] += (q[c][j] - pr[j * 3 + c]) * zs[j]
    }
    const sm = blur(a, W, H, clamp(Math.max(W, H) / 260, 1, 2)), a2 = new Float32Array(W * H)
    for (let j = 0; j < W * H; j++) a2[j] = rim2[j] < 4 ? clamp((sm[j] - 0.5) / 0.55 + 0.25, 0, 1) : a[j]
    out.push({ x: b.x0, s: { w: W, h: H, rgb, a, paint: { w: W, h: H, rgb: calm(pr, a, W, H), a: a2 } } })
  })
  return out.sort((p, q) => p.x - q.x).map((o) => o.s)
}
function flipOne(s: Sprite): Sprite {
  const rgb = new Float32Array(s.rgb.length), a = new Float32Array(s.a.length)
  for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) { const i = y * s.w + x, j = y * s.w + s.w - 1 - x; a[j] = s.a[i]; for (let c = 0; c < 3; c++) rgb[j * 3 + c] = s.rgb[i * 3 + c] }
  return { w: s.w, h: s.h, rgb, a, photo: s.photo }
}
const flip = (s: Sprite): Sprite => ({ ...flipOne(s), paint: s.paint && flipOne(s.paint) })

// ---------- 配准 ----------
interface Pts { sil: Uint8Array; x: Float32Array; y: Float32Array; nx: Float32Array; ny: Float32Array; wt: Float32Array; n: number; sum: number }
/** 真货的边缘点（外轮廓 + 内部主要棱线），坐标以单只中心为原点 */
const halves = new WeakMap<Sprite, Sprite>()
function half(s: Sprite): Sprite {
  const c = halves.get(s); if (c) return c
  const w = s.w >> 1, h = s.h >> 1, rgb = new Float32Array(w * h * 3), a = new Float32Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = 2 * y * s.w + 2 * x, j = y * w + x; a[j] = (s.a[i] + s.a[i + 1] + s.a[i + s.w] + s.a[i + s.w + 1]) / 4; for (let k = 0; k < 3; k++) rgb[j * 3 + k] = (s.rgb[i * 3 + k] + s.rgb[i * 3 + 3 + k] + s.rgb[(i + s.w) * 3 + k] + s.rgb[(i + s.w) * 3 + 3 + k]) / 4 }
  const o = { w, h, rgb, a }; halves.set(s, o); return o
}
function spritePoints(s: Sprite, sigma: number, max: number, unit = 1): Pts {
  if (sigma >= 1.7) { // 照片比需要的细：缩一半取点，坐标再放回来
    const t = half(s), p = spritePoints(t, sigma / 2, max, unit * 2), ox = t.w - s.w / 2 + 0.5, oy = t.h - s.h / 2 + 0.5
    for (let k = 0; k < p.n; k++) { p.x[k] = p.x[k] * 2 + ox; p.y[k] = p.y[k] * 2 + oy }
    return p
  }
  const g = gray(s.rgb), c = new Float32Array(g.length)
  for (let i = 0; i < g.length; i++) c[i] = g[i] * s.a[i] + 70 * (1 - s.a[i])
  const pad = 0, b = blur(c, s.w, s.h, sigma), A = blur(s.a, s.w, s.h, sigma), P: number[][] = []
  for (let y = 1 + pad; y < s.h - 1; y++) for (let x = 1; x < s.w - 1; x++) {
    const i = y * s.w + x
    const ax = (A[i + 1] - A[i - 1]) * 255, ay = (A[i + s.w] - A[i - s.w]) * 255, am = Math.hypot(ax, ay)
    let gx = b[i + 1] - b[i - 1], gy = b[i + s.w] - b[i - s.w], w = clamp(Math.hypot(gx, gy) / (40 * unit), 0, 1) * 0.6, sil = 0
    if (am * sigma > 60) { gx = ax; gy = ay; w = 1; sil = 1 }
    if (w < 0.2) continue
    const m = Math.hypot(gx, gy)
    P.push([x - s.w / 2, y - s.h / 2, gx / m, gy / m, w, sil])
  }
  const step = Math.max(1, P.length / max), n = Math.floor(P.length / step)
  const o: Pts = { sil: new Uint8Array(n), x: new Float32Array(n), y: new Float32Array(n), nx: new Float32Array(n), ny: new Float32Array(n), wt: new Float32Array(n), n, sum: 0 }
  for (let k = 0; k < n; k++) { const p = P[Math.floor(k * step)]; o.x[k] = p[0]; o.y[k] = p[1]; o.nx[k] = p[2]; o.ny[k] = p[3]; o.wt[k] = p[4]; o.sil[k] = p[5]; o.sum += p[4] }
  return o
}
interface Field { w: number; h: number; u: Float32Array; v: Float32Array }
/** 画面里每一处的边缘方向（双角度，不分明暗方向），带模糊，好让搜索有坡可爬 */
function edgeField(g: Float32Array, w: number, h: number, sigma: number, spread: number): Field {
  const b = blur(g, w, h, sigma), u = new Float32Array(w * h), v = new Float32Array(w * h)
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, gx = b[i + 1] - b[i - 1], gy = b[i + w] - b[i - w], m2 = gx * gx + gy * gy, m = Math.sqrt(m2)
    const k = 1 / (m * (m + 14) + 1e-6)
    u[i] = (gx * gx - gy * gy) * k; v[i] = 2 * gx * gy * k
  }
  const U = blur(u, w, h, spread), V = blur(v, w, h, spread)
  // 归一：除以邻域里的边缘量，避免钻面密集处天然高分
  const mag = new Float32Array(w * h); for (let i = 0; i < mag.length; i++) mag[i] = Math.hypot(u[i], v[i])
  const M = blur(mag, w, h, spread)
  for (let i = 0; i < mag.length; i++) { const k = 1 / (M[i] + 0.12); U[i] *= k; V[i] *= k }
  return { w, h, u: U, v: V }
}
function mat(p: P6): [number, number, number, number] {
  const s = Math.exp(p[2]), c = Math.cos(p[3]), n = Math.sin(p[3]), ax = Math.exp(p[4] / 2) * s, ay = Math.exp(-p[4] / 2) * s, k = p[5]
  // R * [[ax, k*s],[0, ay]]
  return [c * ax, c * k * s - n * ay, n * ax, n * k * s + c * ay]
}
function edgeScore(p: P6, pts: Pts, f: Field, fs: number, skip?: (x: number, y: number) => boolean, only?: 0 | 1): number {
  const [a, b, c, d] = mat(p), det = a * d - b * c
  let s = 0, sum = pts.sum
  for (let k = 0; k < pts.n; k++) {
    if (only !== undefined && pts.sil[k] !== only) { sum -= pts.wt[k]; continue }
    const X = (a * pts.x[k] + b * pts.y[k] + p[0]) * fs, Y = (c * pts.x[k] + d * pts.y[k] + p[1]) * fs
    if (skip && skip((X / fs) | 0, (Y / fs) | 0)) { sum -= pts.wt[k]; continue }
    const xi = X | 0, yi = Y | 0
    if (X < 0 || Y < 0 || xi >= f.w - 1 || yi >= f.h - 1) continue
    let nx = (d * pts.nx[k] - c * pts.ny[k]) / det, ny = (-b * pts.nx[k] + a * pts.ny[k]) / det
    const m2 = nx * nx + ny * ny, fx = X - xi, fy = Y - yi, i = yi * f.w + xi
    const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy
    const u = f.u[i] * w00 + f.u[i + 1] * w10 + f.u[i + f.w] * w01 + f.u[i + f.w + 1] * w11
    const v = f.v[i] * w00 + f.v[i + 1] * w10 + f.v[i + f.w] * w01 + f.v[i + f.w + 1] * w11
    s += pts.wt[k] * (u * (nx * nx - ny * ny) + v * 2 * nx * ny) / m2
  }
  return s / Math.max(1e-6, sum)
}
const MAX_ANISO = 0.22, MAX_SHEAR = 0.16
function penalty(p: P6, s0: number): number {
  const over = (v: number, m: number) => Math.max(0, Math.abs(v) - m)
  return 0.6 * (p[4] * p[4] + p[5] * p[5]) + 40 * (over(p[4], MAX_ANISO) ** 2 + over(p[5], MAX_SHEAR) ** 2) + 20 * (p[2] > s0 ? over(p[2] - s0, 0.42) : over(p[2] - s0, 0.25)) ** 2
}
function nelderMead(f: (p: P6) => number, x0: P6, step: P6, iters: number): { x: P6; v: number } {
  const n = x0.length, S = [{ x: x0.slice(), v: f(x0) }]
  for (let i = 0; i < n; i++) { const x = x0.slice(); x[i] += step[i]; S.push({ x, v: f(x) }) }
  for (let it = 0; it < iters; it++) {
    S.sort((a, b) => a.v - b.v)
    const c = new Array(n).fill(0); for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) c[j] += S[i].x[j] / n
    const W = S[n], at = (t: number) => { const x = c.map((v, j) => v + t * (W.x[j] - v)); return { x, v: f(x) } }
    const r = at(-1)
    if (r.v < S[0].v) { const e = at(-2); S[n] = e.v < r.v ? e : r } else if (r.v < S[n - 1].v) S[n] = r
    else { const k = r.v < W.v ? at(-0.5) : at(0.5); if (k.v < Math.min(r.v, W.v)) S[n] = k; else for (let i = 1; i <= n; i++) { S[i].x = S[i].x.map((v, j) => S[0].x[j] + 0.5 * (v - S[0].x[j])); S[i].v = f(S[i].x) } }
  }
  S.sort((a, b) => a.v - b.v)
  return S[0]
}

interface Crop { x: number; y: number; w: number; h: number; img: Img; box: number[] } // box 为裁片内像素
interface Reg { p: P6; edge: number }
type Fld = { f: Field; fs: number; px: number }
type Seed = { x: P6; v: number; s0: number }
/** 粗找：各角度、大小、位置都试一遍 */
function seek(cr: Crop, sp: Sprite, coarse: Fld): Seed[] {
  const bw = cr.box[2] - cr.box[0], bh = cr.box[3] - cr.box[1], cx = (cr.box[0] + cr.box[2]) / 2, cy = (cr.box[1] + cr.box[3]) / 2
  // 真货在各旋转角下的外接框，用来推初始缩放
  const mx: number[] = [], my: number[] = []
  for (let y = 0; y < sp.h; y += 4) for (let x = 0; x < sp.w; x += 4) if (sp.a[y * sp.w + x] > 0.5) { mx.push(x - sp.w / 2); my.push(y - sp.h / 2) }
  const s1 = Math.max(bw / sp.w, bh / sp.h)
  const P0 = spritePoints(sp, Math.max(0.7, coarse.px / coarse.fs / s1 / 1), 700)
  const cand: { p: P6; v: number; s0: number }[] = []
  for (let deg = -56; deg <= 56; deg += 7) {
    const r = (deg * Math.PI) / 180, c = Math.cos(r), n = Math.sin(r)
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9
    for (let k = 0; k < mx.length; k++) { const X = c * mx[k] - n * my[k], Y = n * mx[k] + c * my[k]; if (X < x0) x0 = X; if (X > x1) x1 = X; if (Y < y0) y0 = Y; if (Y > y1) y1 = Y }
    const s0 = 0.5 * Math.log((bw / (x1 - x0)) * (bh / (y1 - y0)))
    for (const ds of [-0.12, 0, 0.12, 0.26]) {
      const s = Math.exp(s0 + ds), ox = cx - (s * (x0 + x1)) / 2, oy = ds > 0.2 ? cr.box[1] - s * y0 : cy - (s * (y0 + y1)) / 2
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const p = [ox + dx * bw * 0.05, oy + dy * bh * 0.05, s0 + ds, r, 0, 0]
        cand.push({ p, s0, v: -edgeScore(p, P0, coarse.f, coarse.fs) })
      }
    }
  }
  cand.sort((a, b) => a.v - b.v)
  const top: typeof cand = []
  for (const c of cand) { if (top.length >= 6) break; if (top.every((t) => Math.abs(t.p[3] - c.p[3]) > 0.1 || Math.hypot(t.p[0] - c.p[0], t.p[1] - c.p[1]) > bw * 0.09)) top.push(c) }
  const unit = (px: number, r: number): P6 => [px, px, px / r, px / r, px / r, px / r]
  let res = top.map((t) => ({ ...nelderMead((p) => -edgeScore(p, P0, coarse.f, coarse.fs) + penalty(p, t.s0), t.p, unit(bw * 0.04, bw * 0.5), 160), s0: t.s0 }))
  res.sort((a, b) => a.v - b.v)
  return res.slice(0, 3)
}
/** 细调 */
function settle(cr: Crop, sp: Sprite, fields: Fld[], seeds: Seed[], quick = false): Reg {
  const bw = cr.box[2] - cr.box[0], bh = cr.box[3] - cr.box[1], s1 = Math.max(bw / sp.w, bh / sp.h)
  const unit = (px: number, r: number): P6 => [px, px, px / r, px / r, px / r, px / r]
  let res = seeds
  for (let L = 1; L < (quick ? 2 : fields.length); L++) {
    const F = fields[L], P = spritePoints(sp, Math.max(0.6, F.px / F.fs / s1), L === 1 ? 1500 : 3000)
    res = res.map((t) => ({ ...nelderMead((p) => -edgeScore(p, P, F.f, F.fs) + penalty(p, t.s0), t.x, unit((bw * 0.025) / L, bw * 0.5), L === 1 ? 180 : 260), s0: t.s0 }))
    res.sort((a, b) => a.v - b.v)
    if (L === 1) res = res.slice(0, 2)
  }
  const F = fields[fields.length - 1]
  return { p: res[0].x, edge: edgeScore(res[0].x, spritePoints(sp, Math.max(0.6, F.px / F.fs / s1), 4000), F.f, F.fs) }
}

// ---------- 把真货按结果铺到裁片大小（缩小时先柔化防锯齿） ----------
function warp(sp: Sprite, p: P6, w: number, h: number): { rgb: Float32Array; a: Float32Array } {
  const [a, b, c, d] = mat(p), det = a * d - b * c, s = Math.sqrt(Math.abs(det)), sig = s < 1 ? 0.45 * Math.sqrt(1 / (s * s) - 1) : 0
  const A = blur(sp.a, sp.w, sp.h, sig), C = [0, 1, 2].map((k) => blur(chan(sp.rgb, k), sp.w, sp.h, sig))
  const rgb = new Float32Array(w * h * 3), al = new Float32Array(w * h), W = sp.w, H = sp.h
  const cub = (t: number) => { t = Math.abs(t); return t < 1 ? 1.5 * t * t * t - 2.5 * t * t + 1 : t < 2 ? -0.5 * t * t * t + 2.5 * t * t - 4 * t + 2 : 0 }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const X = x - p[0], Y = y - p[1], sx = (d * X - b * Y) / det + W / 2, sy = (-c * X + a * Y) / det + H / 2
    if (sx < 1 || sy < 1 || sx >= W - 2 || sy >= H - 2) continue
    const xi = sx | 0, yi = sy | 0; let av = 0, r = 0, g = 0, bl = 0
    for (let j = -1; j <= 2; j++) { const wy = cub(sy - yi - j), Yj = clamp(yi + j, 0, H - 1) * W; for (let i = -1; i <= 2; i++) { const k = Yj + clamp(xi + i, 0, W - 1), q = wy * cub(sx - xi - i); av += q * A[k]; r += q * C[0][k]; g += q * C[1][k]; bl += q * C[2][k] } }
    const i = y * w + x; al[i] = clamp(av, 0, 1); rgb[i * 3] = clamp(r, 0, 255); rgb[i * 3 + 1] = clamp(g, 0, 255); rgb[i * 3 + 2] = clamp(bl, 0, 255)
  }
  return { rgb, a: al }
}

// ---------- 分清哪些像素是 AI 画的耳环 ----------
function features(c: Float32Array, w: number, h: number): Float32Array[] {
  const g = gray(c), r = chan(c, 0), b = chan(c, 2), gg = chan(c, 1), n = w * h
  const f1 = new Float32Array(n), f2 = new Float32Array(n), f0 = new Float32Array(n)
  for (let i = 0; i < n; i++) { f0[i] = g[i] / 22; f1[i] = ((r[i] - b[i]) / (g[i] + 40)) * 22; f2[i] = ((r[i] - gg[i]) / (g[i] + 40)) * 26 }
  const m = blur(g, w, h, 1.6), q = new Float32Array(n); for (let i = 0; i < n; i++) q[i] = g[i] * g[i]
  const m2 = blur(q, w, h, 1.6), f3 = new Float32Array(n)
  for (let i = 0; i < n; i++) f3[i] = Math.log(1 + Math.sqrt(Math.max(0, m2[i] - m[i] * m[i]))) * 1.3
  return [f0, blur(f1, w, h, 0.8), blur(f2, w, h, 0.8), f3]
}
interface Gmm { mu: number[][]; va: number[][]; pi: number[] }
function fitGmm(F: Float32Array[], idx: number[], K: number): Gmm {
  const D = F.length, step = Math.max(1, Math.floor(idx.length / 4000)), I = idx.filter((_, i) => i % step === 0)
  I.sort((a, b) => F[0][a] - F[0][b])
  let mu = Array.from({ length: K }, (_, k) => F.map((f) => f[I[Math.floor(((k + 0.5) / K) * I.length)]])), lab = new Int32Array(I.length)
  for (let it = 0; it < 12; it++) {
    I.forEach((i, q) => { let b = 1e18, bk = 0; for (let k = 0; k < K; k++) { let s = 0; for (let d = 0; d < D; d++) s += (F[d][i] - mu[k][d]) ** 2; if (s < b) { b = s; bk = k } } lab[q] = bk })
    const N = new Array(K).fill(0), S = mu.map((m) => m.map(() => 0)); I.forEach((i, q) => { N[lab[q]]++; for (let d = 0; d < D; d++) S[lab[q]][d] += F[d][i] })
    mu = mu.map((m, k) => (N[k] ? S[k].map((v) => v / N[k]) : m))
  }
  const N = new Array(K).fill(0), V = mu.map((m) => m.map(() => 0)); I.forEach((i, q) => { N[lab[q]]++; for (let d = 0; d < D; d++) V[lab[q]][d] += (F[d][i] - mu[lab[q]][d]) ** 2 })
  return { mu, va: V.map((v, k) => v.map((x) => x / Math.max(1, N[k]) + 0.12)), pi: N.map((x) => (x + 1) / (I.length + K)) }
}
function nll(g: Gmm, F: Float32Array[], i: number): number {
  let s = 0
  for (let k = 0; k < g.pi.length; k++) { let e = Math.log(g.pi[k]); for (let d = 0; d < F.length; d++) e -= 0.5 * (((F[d][i] - g.mu[k][d]) ** 2) / g.va[k][d] + Math.log(g.va[k][d])); s += Math.exp(e) }
  return -Math.log(s + 1e-12)
}
/** 返回每个像素是 AI 耳环的概率 0-1 */
function segment(cr: Crop, S: Uint8Array, other: Uint8Array, size: number): Float32Array {
  if (size > 230) { // 大图先缩一半分，再放回来，省时间
    const { w, h } = cr, W = w >> 1, H = h >> 1, c = new Float32Array(W * H * 3), s = new Uint8Array(W * H), o = new Uint8Array(W * H)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = 2 * y * w + 2 * x, j = y * W + x; for (let k = 0; k < 3; k++) c[j * 3 + k] = (cr.img.c[i * 3 + k] + cr.img.c[i * 3 + 3 + k] + cr.img.c[(i + w) * 3 + k] + cr.img.c[(i + w) * 3 + 3 + k]) / 4; s[j] = S[i] + S[i + 1] + S[i + w] + S[i + w + 1] >= 2 ? 1 : 0; o[j] = other[i] | other[i + w + 1] }
    const p = segment({ x: 0, y: 0, w: W, h: H, img: { w: W, h: H, c }, box: cr.box }, s, o, size / 2), out = new Float32Array(w * h)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const X = clamp((x - 0.5) / 2, 0, W - 1.001), Y = clamp((y - 0.5) / 2, 0, H - 1.001), xi = X | 0, yi = Y | 0, fx = X - xi, fy = Y - yi, i = yi * W + xi; out[y * w + x] = (p[i] * (1 - fx) + p[i + 1] * fx) * (1 - fy) + (p[i + W] * (1 - fx) + p[i + W + 1] * fx) * fy }
    return out
  }
  const { w, h } = cr, n = w * h, F = features(cr.img.c, w, h)
  const out = distTo(S, w, h).d, ins = distTo(inv(S), w, h).d
  const near = Math.max(3, size * 0.03), far = size * 0.4
  let fg: number[] = [], bg: number[] = []
  for (let i = 0; i < n; i++) { if (other[i]) continue; if (ins[i] > Math.max(1.5, size * 0.012)) fg.push(i); else if (out[i] > near && out[i] < far) bg.push(i) }
  const lo = new Float32Array(n), P = new Float32Array(n), g = gray(cr.img.c), th = new Float32Array(n), nb = [-1, 1, -w, w, -w - 1, -w + 1, w - 1, w + 1]
  if (fg.length > 200 && bg.length > 200) {
    const g0 = fitGmm(F, bg, 6), st = Math.ceil(bg.length / 3000), lim = bg.filter((_, i) => i % st === 0).map((i) => nll(g0, F, i)).sort((a, b) => a - b), cut = lim[Math.floor(lim.length * 0.85)]
    const keep = fg.filter((i) => nll(g0, F, i) > cut); if (keep.length > fg.length * 0.3) fg = keep
  }
  for (let round = 0; round < 3; round++) {
    const gf = fitGmm(F, fg, 6), gb = fitGmm(F, bg, 6)
    for (let i = 0; i < n; i++) {
      if (out[i] > size * 0.13) { lo[i] = -8; continue }
      const u = clamp(nll(gb, F, i) - nll(gf, F, i), -5, 5)
      // 位置先验：真货轮廓里面偏向是耳环，离轮廓越远越不像
      lo[i] = u + (S[i] ? 1.0 : 0.4 - (out[i] / size) * 40)
      if (other[i] && !S[i]) lo[i] = -4
    }
    let q = lo.slice()
    for (let it = 0; it < 12; it++) {
      const t = q.slice(); for (let i = 0; i < n; i++) if (out[i] <= size * 0.13 + 3) th[i] = Math.tanh(q[i] / 2); else th[i] = -1
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        const i = y * w + x; if (lo[i] <= -8) continue
        let s = 0
        for (let z = 0; z < 8; z++) { const j = i + nb[z], dg = g[i] - g[j]; s += (0.25 + 0.75 / (1 + (dg * dg) / 220)) * th[j] }
        t[i] = lo[i] + 0.7 * s
      }
      q = t
    }
    for (let i = 0; i < n; i++) P[i] = 1 / (1 + Math.exp(-clamp(q[i], -20, 20)))
    const nf = fg.filter((i) => P[i] > 0.5); if (nf.length < 80) break
    const occl: number[] = []; for (let i = 0; i < n; i++) if (S[i] && !other[i] && P[i] < 0.2) occl.push(i)
    fg = nf; bg = bg.filter((i) => out[i] > near && P[i] < 0.5).concat(occl); if (bg.length < 80) break
  }
  return P
}

// ---------- 补背景 ----------
function fillPlate(c: Float32Array, w: number, h: number, hole: Uint8Array): Float32Array {
  const known = inv(hole), o = c.slice()
  // 低频：多尺度归一化扩散
  const K0 = new Float32Array(w * h); for (let i = 0; i < K0.length; i++) K0[i] = known[i]
  const val = [0, 1, 2].map(() => new Float32Array(w * h)), done = new Float32Array(w * h)
  const src = [0, 1, 2].map((k) => { const t = chan(c, k); for (let i = 0; i < t.length; i++) t[i] *= K0[i]; return t })
  for (const s of [1.5, 3, 6, 12, 24, 48]) {
    const W = blur(K0, w, h, s), B = src.map((t) => blur(t, w, h, s))
    for (let i = 0; i < W.length; i++) { const g = clamp((W[i] - 0.05) * 4, 0, 1) * (1 - done[i]) + (s === 48 ? 1e-6 : 0); if (g <= 0 || W[i] < 1e-5) continue; for (let k = 0; k < 3; k++) val[k][i] += g * (B[k][i] / W[i]); done[i] += g }
  }
  // 高频：从旁边整块平移过来，不拉丝
  const low = [0, 1, 2].map((k) => { const t = blur(src[k], w, h, 2.5), W = blur(K0, w, h, 2.5); for (let i = 0; i < t.length; i++) t[i] /= W[i] + 1e-6; return t })
  const safe = erode(known, w, h, 3), dirs: [number, number][] = []
  for (const q of [10, 16, 24, 36, 52, 74]) for (let a = 0; a < 12; a++) dirs.push([Math.round(q * Math.cos((a * Math.PI) / 6)), Math.round(q * Math.sin((a * Math.PI) / 6))])
  const lg = low.map((t, k) => t.map((v, i) => (known[i] ? v : val[k][i] / Math.max(1e-6, done[i])))) // 底色
  const cells = new Map<number, { x: number; y: number; e: number }[]>()
  for (let i = 0; i < w * h; i++) {
    if (!hole[i] || done[i] <= 0) continue
    // 同一块 12 像素格子用同一个方向，挑底色最接近的
    const x = i % w, y = (i / w) | 0, cx = clamp(Math.round(x / 12) * 12, 0, w - 1), cy = clamp(Math.round(y / 12) * 12, 0, h - 1), ci = cy * w + cx
    let L = cells.get(ci)
    if (!L) { L = dirs.map(([dx, dy], d) => { const cj = clamp(cy + dy, 0, h - 1) * w + clamp(cx + dx, 0, w - 1); return { x: dx, y: dy, e: Math.abs(lg[0][cj] - lg[0][ci]) + Math.abs(lg[1][cj] - lg[1][ci]) + Math.abs(lg[2][cj] - lg[2][ci]) + d * 0.25 } }).sort((a, b) => a.e - b.e); cells.set(ci, L) }
    let best = -1, q = 0; for (const t of L) { const X = x + t.x, Y = y + t.y; if (X >= 0 && Y >= 0 && X < w && Y < h && safe[Y * w + X]) { best = Y * w + X; q = clamp(1.4 - t.e / 60, 0, 1); break } }
    for (let k = 0; k < 3; k++) o[i * 3 + k] = clamp(val[k][i] / done[i] + (best >= 0 ? q * clamp(c[best * 3 + k] - low[k][best], -14, 14) : 0), 0, 255)
  }
  return o
}

function ncc(a: Float32Array, b: Float32Array, idx: number[]): number {
  let ma = 0, mb = 0; for (const i of idx) { ma += a[i]; mb += b[i] } ma /= idx.length; mb /= idx.length
  let ab = 0, aa = 0, bb = 0; for (const i of idx) { const x = a[i] - ma, y = b[i] - mb; ab += x * y; aa += x * x; bb += y * y }
  return ab / Math.sqrt(aa * bb + 1e-6)
}

// ---------- 主流程 ----------
export async function realPaste(sharp: SharpLike, aiImage: string | Buffer, boxes: Box[], productPng: string | Buffer | (string | Buffer)[], opt: PasteOptions = {}): Promise<PasteResult> {
  const t0 = Date.now(), minScore = opt.minScore ?? 0.55, maxSpill = 0.015
  const { data, info } = await sharp(aiImage).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
  const W = info.width, H = info.height, full = Float32Array.from(data as Uint8Array)
  const sprites: Sprite[] = [], photos = Array.isArray(productPng) ? productPng : [productPng]
  for (let i = 0; i < photos.length; i++) for (const s of await loadSprites(sharp, photos[i])) sprites.push({ ...s, photo: i })
  let fullB: Float32Array | null = null
  if (opt.before) { const b = await sharp(opt.before).removeAlpha().toColourspace('srgb').resize(W, H, { fit: 'fill' }).raw().toBuffer(); fullB = Float32Array.from(b as Uint8Array) }
  if (!boxes.length || !sprites.length) return { ok: false, score: 0, earrings: [], png: null, ms: Date.now() - t0, reason: '没有耳环框，或商品图不是透明底' }
  const cut = (box: Box, full: Float32Array): Crop => {
    const b = [box[0] * W / 1000, box[1] * H / 1000, box[2] * W / 1000, box[3] * H / 1000], m = Math.max(b[2] - b[0], b[3] - b[1]) * 0.45
    const x = Math.max(0, Math.floor(b[0] - m)), y = Math.max(0, Math.floor(b[1] - m)), w = Math.min(W, Math.ceil(b[2] + m)) - x, h = Math.min(H, Math.ceil(b[3] + m)) - y
    const c = new Float32Array(w * h * 3); for (let r = 0; r < h; r++) c.set(full.subarray(((y + r) * W + x) * 3, ((y + r) * W + x + w) * 3), r * w * 3)
    return { x, y, w, h, img: { w, h, c }, box: [b[0] - x, b[1] - y, b[2] - x, b[3] - y] }
  }
  const fieldsOf = (cr: Crop, size: number): Fld[] => {
    const g = gray(cr.img.c)
    const down = (fs: number) => { const w = Math.round(cr.w * fs), h = Math.round(cr.h * fs), b = blur(g, cr.w, cr.h, fs < 1 ? 0.45 / fs : 0), o = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o[y * w + x] = b[Math.min(cr.h - 1, Math.round(y / fs)) * cr.w + Math.min(cr.w - 1, Math.round(x / fs))]; return { o, w, h } }
    const f1 = Math.min(1, 110 / size), f2 = Math.min(1, 220 / size), a = down(f1), b = down(f2)
    return [{ f: edgeField(a.o, a.w, a.h, 0.8, 3.2), fs: f1, px: 0.8 }, { f: edgeField(b.o, b.w, b.h, 0.8, 2.4), fs: f2, px: 0.8 }, { f: edgeField(b.o, b.w, b.h, 0.8, 1.2), fs: f2, px: 0.8 }]
  }
  // 1) 每只分别配准：每张真货都粗试（镜像也试，只用来发现“左右画反”），最像的几张再细调
  const all = sprites.flatMap((s, i) => [false, true].map((mir) => ({ i, mir, sp: mir ? flip(s) : s })))
  const items = boxes.map((box) => {
    const cr = cut(box, full), size = Math.max(cr.box[2] - cr.box[0], cr.box[3] - cr.box[1]), crB = fullB ? cut(box, fullB) : cr, fields = fieldsOf(crB, size)
    const seeds = all.map((s) => ({ ...s, seeds: seek(crB, s.sp, fields[0]) })).sort((a, b) => a.seeds[0].v - b.seeds[0].v)
    const keep = [...seeds.filter((s) => !s.mir).slice(0, 3), ...seeds.filter((s) => s.mir).slice(0, opt.mirrorOk ? 2 : 1)]
    const regs = keep.map((s) => ({ i: s.i, mir: s.mir, sp: s.sp, r: settle(crB, s.sp, fields, s.seeds, s.mir && !opt.mirrorOk) }))
    return { cr, crB, size, regs, fineB: fields[2], fine: fullB ? fieldsOf(cr, size)[2] : fields[2] }
  })
  // 2) 选真货：两只尽量用两张不同的真照片
  const picks = items.map((it) => {
    const best = (m: boolean) => it.regs.filter((r) => r.mir === m).sort((a, b) => b.r.edge - a.r.edge)
    const n = best(false)[0], m = best(true)[0], flipped = !!m && m.r.edge > n.r.edge + 0.05
    return { ...it, use: flipped && opt.mirrorOk ? m : n, flipped }
  })
  if (picks.length === 2 && picks[0].use.i === picks[1].use.i && sprites.length > 1) {
    const alt = picks.map((p) => p.regs.filter((r) => r.mir === p.use.mir && r.i !== p.use.i).sort((a, b) => b.r.edge - a.r.edge)[0]), loss = picks.map((p, k) => (alt[k] ? p.use.r.edge - alt[k].r.edge : 9)), k = loss[0] < loss[1] ? 0 : 1
    if (loss[k] < 0.04) picks[k].use = alt[k]
  }
  const ptsOf = (sp: Sprite, F: Fld, cr: Crop) => spritePoints(sp, Math.max(0.6, F.px / F.fs / Math.max((cr.box[2] - cr.box[0]) / sp.w, (cr.box[3] - cr.box[1]) / sp.h)), 4000)
  // 盖住后那张里耳环可能挪了几个像素、大小差一点：只用上面 60% 再对一次，只许小动
  const placed = picks.map((p) => {
    const pB = p.use.r.p; if (!fullB) return { ...p, pB, pA: pB }
    const pts = ptsOf(p.use.sp, p.fine, p.cr), [, , c, d] = mat(pB); let y0 = 1e9, y1 = -1e9
    for (let k = 0; k < pts.n; k++) { const y = c * pts.x[k] + d * pts.y[k] + pB[1]; if (y < y0) y0 = y; if (y > y1) y1 = y }
    const lim = y0 + (y1 - y0) * 0.6, sz = p.size, f = (q: P6) => { const t = [pB[0] + q[0], pB[1] + q[1], pB[2] + q[2], pB[3] + q[3], pB[4] + q[4], pB[5]]; return -edgeScore(t, pts, p.fine.f, p.fine.fs, (_, y) => y > lim) + 6 * ((q[0] / sz) ** 2 + (q[1] / sz) ** 2) + 8 * (q[2] * q[2] + q[3] * q[3] + q[4] * q[4]) }
    const st = [0, 1, 2].map((v) => nelderMead(f, [0, 0, 0, 0, 0], [(v - 1) * sz * 0.03 || sz * 0.015, (v === 1 ? 1 : -1) * sz * 0.02, 0.02, 0.02, 0.02], 140)).sort((a, b) => a.v - b.v)[0].x
    return { ...p, pB, pA: [pB[0] + st[0], pB[1] + st[1], pB[2] + st[2], pB[3] + st[3], pB[4] + st[4], pB[5]] as P6 }
  })
  const solid = (a: Float32Array) => { const S = new Uint8Array(a.length); for (let i = 0; i < S.length; i++) S[i] = a[i] > 0.5 ? 1 : 0; return S }
  const layers = placed.map((p) => { const L = warp(p.use.sp, p.pA, p.cr.w, p.cr.h), S = new Uint8Array(L.a.length); for (let i = 0; i < S.length; i++) S[i] = L.a[i] > 0.5 ? 1 : 0; return { ...p, L, S } })
  const maskIn = (from: (typeof layers)[0], to: Crop) => { const o = new Uint8Array(to.w * to.h); for (let y = 0; y < from.cr.h; y++) for (let x = 0; x < from.cr.w; x++) if (from.S[y * from.cr.w + x]) { const X = x + from.cr.x - to.x, Y = y + from.cr.y - to.y; if (X >= 0 && Y >= 0 && X < to.w && Y < to.h) o[Y * to.w + X] = 1 } return o }
  // 3) 分割、打分
  const parts = layers.map((p, k) => {
    const { cr, S, size, L } = p, { w, h } = cr, n = w * h, other = new Uint8Array(n)
    layers.forEach((q, j) => { if (j !== k) { const m = dilate(maskIn(q, cr), w, h, 3); for (let i = 0; i < n; i++) if (m[i]) other[i] = 1 } })
    // 没盖住那张：哪里本来是金属
    let wasMetal: Uint8Array | null = null, iouB = 0, edgeB = 0
    if (fullB) {
      const SB = solid(warp(p.use.sp, p.pB, w, h).a), PB = segment(p.crB, SB, other, size), dx = Math.round(p.pA[0] - p.pB[0]), dy = Math.round(p.pA[1] - p.pB[1])
      wasMetal = new Uint8Array(n); let b1 = 0, u1 = 0
      for (let i = 0; i < n; i++) { const m = PB[i] > 0.5; if (m) { const X = (i % w) + dx, Y = ((i / w) | 0) + dy; if (X >= 0 && Y >= 0 && X < w && Y < h) wasMetal[Y * w + X] = 1 } if (other[i]) continue; if (m && SB[i]) b1++; if (m || SB[i]) u1++ }
      iouB = b1 / Math.max(1, u1); edgeB = edgeScore(p.pB, ptsOf(p.use.sp, p.fineB, p.crB), p.fineB.f, p.fineB.fs)
    }
    const P = segment(cr, S, other, size), ai = new Uint8Array(n); for (let i = 0; i < n; i++) ai[i] = P[i] > 0.5 ? 1 : 0
    // 遮挡：真货轮廓里、AI 图却是手/布，并且够厚、和外面的手/布连着
    const notAi = new Uint8Array(n); for (let i = 0; i < n; i++) notAi[i] = P[i] < 0.5 ? 1 : 0
    const thick = Math.max(2.5, size * 0.022), core = erode(notAi, w, h, thick), open = dilate(core, w, h, thick + 0.8)
    const occ = new Uint8Array(n), cand = new Uint8Array(n); for (let i = 0; i < n; i++) cand[i] = open[i] && notAi[i] && S[i] && !other[i] ? 1 : 0
    const inside = distTo(inv(S), w, h).d, cc = components(cand, w, h)
    const sy = cc.list.map(() => 0); let top = h, bot = 0; for (let i = 0; i < n; i++) { const y = (i / w) | 0; if (S[i]) { top = Math.min(top, y); bot = Math.max(bot, y) } if (cand[i]) sy[cc.id[i]] += y }
    const deep = cc.list.map(() => 0); for (let i = 0; i < n; i++) if (cand[i]) deep[cc.id[i]] = Math.max(deep[cc.id[i]], inside[i])
    const under = new Uint8Array(n) // 盖住线以下（含轮廓外）
    for (let q = 0; q < cc.list.length; q++) {
      const N = cc.list[q].n, my = sy[q] / N, big = N > size * size * 0.002
      const yes = !wasMetal && big && deep[q] > Math.max(4, size * 0.055) && my > top + (bot - top) * 0.62
      if (yes) for (let i = 0; i < n; i++) if (cand[i] && cc.id[i] === q) occ[i] = 1
    }
    let coverWhy = '', lineY: Float32Array | null = null
    if (wasMetal) {
      // 盖住线：某一列里原来是金属、现在紧挨着剩下的金属往下全没了，交界处就是线上的一点；再连成一条线
      const pt: [number, number][] = [], minRun = Math.max(3, size * 0.03)
      for (let x = 0; x < w; x++) {
        let y = h - 1; while (y >= 0 && !wasMetal[y * w + x]) y--
        if (y < top + (bot - top) * 0.55 || other[y * w + x]) continue
        let y1 = y; while (y1 > 0 && !ai[y1 * w + x] && y - y1 < size * 0.6) y1--
        if (ai[y1 * w + x] && y - y1 >= minRun && y1 > top + (bot - top) * 0.45) { let run = 0; for (let q = y1 + 1; q <= y; q++) run += wasMetal[q * w + x]; if (run / (y - y1) > 0.7) pt.push([x, y1 + 1]) }
      }
      if (pt.length > size * 0.06) {
        const med = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1], sl: number[] = []
        for (let a = 0; a < pt.length; a++) for (let b = a + 1; b < pt.length; b++) if (pt[b][0] - pt[a][0] > size * 0.12) sl.push((pt[b][1] - pt[a][1]) / (pt[b][0] - pt[a][0]))
        let k = sl.length > 20 ? clamp(med(sl), -0.9, 0.9) : 0, c = med(pt.map((p) => p[1] - k * p[0]))
        { // 斜度再拿画面里那条布边核一遍：沿线上下亮度差最整齐的才对，两边露出来的布边也算进来
          const g = blur(gray(cr.img.c), w, h, 1.3), xm = med(pt.map((p) => p[0])), ym = k * xm + c, line = (K: number, C: number) => { let t = 0, m = 0; for (let x = 2; x < w - 2; x++) { const y = Math.round(K * x + C); if (y < 3 || y >= h - 3 || other[y * w + x]) continue; t += g[(y + 2) * w + x] - g[(y - 2) * w + x]; m++ } return m > size * 0.5 ? Math.abs(t / m) : 0 }
          const near = (K: number) => { let b = 0, bc = ym - K * xm; for (let d = -Math.round(size * 0.05); d <= size * 0.05; d++) { const v = line(K, ym - K * xm + d); if (v > b) { b = v; bc = ym - K * xm + d } } return { v: b, c: bc } }
          let top1 = near(k), bk = k; const v0 = top1.v; for (let K = -0.5; K <= 0.5; K += 0.02) { const t = near(K); if (t.v > top1.v) { top1 = t; bk = K } }
          const kept = pt.filter((p) => Math.abs(p[1] - bk * p[0] - top1.c) < Math.max(3, size * 0.05)).length
          if (top1.v > v0 * 1.25 && top1.v > 6 && kept >= pt.length * 0.5) { k = bk; c = top1.c }
        }
        const good = pt.filter((p) => Math.abs(p[1] - k * p[0] - c) < Math.max(3, size * 0.05))
        if (good.length < pt.length * 0.5) coverWhy = '盖住的边找不准'
        // 直线打底，有实测点的地方跟着实测走（指腹是弯的）
        lineY = new Float32Array(w)
        for (let x = 0; x < w; x++) {
          let a = 0.6, b = 0; for (const p of good) { const e = Math.exp(-(((p[0] - x) / (size * 0.05)) ** 2) / 2); a += e; b += e * (p[1] - k * p[0] - c) }
          lineY[x] = k * x + c + b / a - Math.max(1, size * 0.015)
          for (let y = Math.max(0, Math.round(lineY[x])); y < h; y++) { const i = y * w + x; under[i] = 1; occ[i] = 1 }
        }
      }
    }
    if (!wasMetal) { const o3 = dilate(occ, w, h, 3); for (let i = 0; i < n; i++) if (o3[i] && (notAi[i] || P[i] < 0.7) && !other[i]) occ[i] = 1 } // 边界多盖一点，不留细线
    let sN = 0, both = 0, uni = 0, hid = 0
    for (let i = 0; i < n; i++) { if (S[i]) sN++; if (occ[i]) { if (S[i]) hid++; continue } if (other[i] || under[i]) continue; if (S[i] && ai[i]) both++; if (S[i] || ai[i]) uni++ }
    const idx: number[] = []; for (let i = 0; i < n; i++) if (S[i] && ai[i] && !occ[i] && !other[i]) idx.push(i)
    const tone = idx.length > 50 ? ncc(blur(gray(cr.img.c), w, h, size * 0.012), blur(gray(L.rgb), w, h, size * 0.012), idx) : 0
    const outD = distTo(S, w, h).d; let sp = 0; const far = new Uint8Array(n); for (let i = 0; i < n; i++) if (ai[i] && !other[i] && !under[i] && outD[i] > Math.max(3, size * 0.035)) far[i] = 1
    { const t = Math.max(1, size * 0.008), f = dilate(erode(far, w, h, t), w, h, t); for (let i = 0; i < n; i++) if (f[i]) sp++ } // 细线（布的折痕、阴影线）不算
    const spill = sp / Math.max(1, sN), pts = ptsOf(p.use.sp, p.fine, cr), skip = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? false : occ[y * w + x] > 0)
    const edge = edgeScore(p.pA, pts, p.fine.f, p.fine.fs, skip), outline = edgeScore(p.pA, pts, p.fine.f, p.fine.fs, skip, 1), texture = edgeScore(p.pA, pts, p.fine.f, p.fine.fs, skip, 0)
    return { ...p, spill, edge, outline, texture, iouB, edgeB, coverWhy, see: { amt: new Float32Array(0), tone: [] as Float32Array[] }, LP: warp(p.use.sp.paint ?? p.use.sp, p.pA, w, h), lineY, ai, P, occ, under, other, iou: both / Math.max(1, uni), hidden: hid / Math.max(1, sN), tone, idx }
  })
  const mark = (edge: number, iou: number) => clamp(0.55 * clamp((edge - 0.2) / 0.5, 0, 1) + 0.45 * clamp((iou - 0.5) / 0.4, 0, 1), 0, 1)
  const earrings: EarringResult[] = parts.map((p) => {
    const pp = p.pA, edge = p.edge, after = mark(edge, p.iou), scoreBefore = fullB ? mark(p.edgeB, p.iouB) : after
    // 两张画的是同一对：露出部分的轮廓要过关，对得准不准取两张里看得清的那张
    const score = fullB && p.iou >= 0.8 ? Math.max(after, scoreBefore) : after
    let reason = ''
    if (p.flipped && !opt.mirrorOk) reason = '左右画反'
    else if (!fullB && p.hidden > 0.03 && score < Math.max(minScore, 0.65)) reason = '有一块对不上，分不清是被挡住还是款式不同'
    else if (score < minScore) reason = '和真货轮廓/棱线对不上'
    else if (p.spill > maxSpill) reason = 'AI 画的露在真货外面太多'
    else if (p.coverWhy) reason = p.coverWhy
    else if (fullB && scoreBefore < 0.4) reason = '没盖住那张就和真货对不上'
    else if (p.hidden > (fullB ? 0.45 : 0.35)) reason = '遮挡太多'
    return { photo: p.use.sp.photo ?? 0, outline: p.outline, texture: p.texture, scoreBefore, sprite: p.use.i, mirrored: p.use.mir, score, edge, iou: p.iou, tone: p.tone, spill: p.spill, hidden: p.hidden, stretch: Math.max(Math.abs(pp[4]), Math.abs(pp[5])), same: 0, sameBefore: 0, natural: 0, rotateDeg: (pp[3] * 180) / Math.PI, scale: Math.exp(pp[2]), reason }
  })
  const score = Math.min(...earrings.map((e) => e.score)), bad = earrings.map((e, i) => (e.reason ? `第${i + 1}只${e.reason}` : '')).filter(Boolean); let ok = !bad.length
  const done = (png: Buffer | null): PasteResult => ({ ok, score, earrings, png, ms: Date.now() - t0, reason: bad.join('；') })
  if (!ok && !opt.force) return done(null)
  // 3.5) 花边里的镂空：照片里一小块平平的灰，AI 图同一处也是平的，就换成画面里那个底色（只换底色，花边不动）
  for (const p of parts) {
    const { w, h } = p.cr, n = w * h, src = p.cr.img.c, g = gray(p.L.rgb), v = (x: Float32Array) => { const a = blur(x, w, h, 1.2), b = blur(x.map((t) => t * t) as Float32Array, w, h, 1.2); return b.map((t, i) => t - a[i] * a[i]) as Float32Array }
    const vS = v(g), vA = v(gray(src)), flat = new Uint8Array(n); for (let i = 0; i < n; i++) if (p.S[i] && !p.occ[i] && vS[i] < 30 && g[i] > 90 && g[i] < 225) flat[i] = 1
    const cc = components(flat, w, h), med = (t: number[]) => t.sort((a, b) => a - b)[t.length >> 1] ?? 0, mem: number[][] = cc.list.map(() => []); for (let i = 0; i < n; i++) if (flat[i]) mem[cc.id[i]].push(i)
    const amt = new Float32Array(n), tone = [0, 1, 2].map(() => new Float32Array(n)); p.see = { amt, tone }
    mem.forEach((m, k) => { const b = cc.list[k]; if (m.length < Math.max(12, p.idx.length * 0.0008) || m.length > p.idx.length * 0.012 || m.length < (b.x1 - b.x0 + 1) * (b.y1 - b.y0 + 1) * 0.35 || med(m.map((i) => vA[i])) > 120) return
      const own = new Uint8Array(n); for (const i of m) own[i] = 1; const rg = dilate(own, w, h, 4), ring: number[] = []; for (let i = 0; i < n; i++) if (rg[i] && !own[i]) ring.push(vS[i]); if (med(ring) < 350) return // 四周得是花边，光面金属不动
      const d = [0, 1, 2].map((c) => med(m.map((i) => src[i * 3 + c]))); for (const i of m) { amt[i] = 1; for (let c = 0; c < 3; c++) tone[c][i] = d[c] } })
    const soft = blur(amt, w, h, 0.7); for (let i = 0; i < n; i++) amt[i] *= soft[i]
  }
  // 4) 先把 AI 画的耳环从背景里擦掉（只擦耳环本身，影子留着）
  const holeF = new Uint8Array(W * H)
  for (const p of parts) {
    const { w, h, x, y } = p.cr, o2 = distTo(p.S, w, h).d, op = dilate(erode(p.ai, w, h, 2), w, h, 3), sus = p.ai.map((v, i) => (v && (op[i] || o2[i] < 3) ? 1 : 0)) as Uint8Array; for (let i = 0; i < sus.length; i++) if (p.P[i] > 0.5 && o2[i] < p.size * 0.045) sus[i] = 1
    const m = dilate(sus, w, h, 2 + p.size * 0.004); for (let i = 0; i < w * h; i++) if (!p.under[i] && (m[i] || (p.S[i] && !p.occ[i])) && !p.occ[i]) holeF[(y + ((i / w) | 0)) * W + x + (i % w)] = 1 }
  // 擦完还留着的碎痕（洞边上比周围背景毛得多的点）一起擦；被洞围住的小岛也擦
  for (const p of parts) {
    const { w, h, x, y } = p.cr, n = w * h, hl = new Uint8Array(n), at = (i: number) => (y + ((i / w) | 0)) * W + x + (i % w); for (let i = 0; i < n; i++) hl[i] = holeF[at(i)]
    const g = gray(p.cr.img.c), kn = Float32Array.from(inv(hl)), t = blur(g.map((v, i) => v * kn[i]) as Float32Array, w, h, 1.5), k = blur(kn, w, h, 1.5), od = distTo(hl, w, h).d, far: number[] = []
    const hp = g.map((v, i) => Math.abs(v - t[i] / (k[i] + 1e-6))) as Float32Array; for (let i = 0; i < n; i++) if (od[i] > p.size * 0.06 && od[i] < p.size * 0.3 && !p.other[i]) far.push(hp[i])
    far.sort((a, b) => a - b); const lim = Math.max(6, (far[Math.floor(far.length * 0.95)] ?? 4) * 1.6), bad = new Uint8Array(n)
    for (let i = 0; i < n; i++) if (!hl[i] && !p.under[i] && !p.other[i] && od[i] < p.size * 0.04 && hp[i] > lim) bad[i] = 1
    const grow = dilate(bad, w, h, 2); for (let i = 0; i < n; i++) if (grow[i] && !p.under[i] && !p.other[i]) { hl[i] = 1; holeF[at(i)] = 1 }
    const shut = inv(dilate(inv(dilate(hl, w, h, 2)), w, h, 2)); for (let i = 0; i < n; i++) if (shut[i] && !hl[i] && !p.under[i] && !p.other[i]) { hl[i] = 1; holeF[at(i)] = 1 }
    const isl = components(inv(hl), w, h); for (let i = 0; i < n; i++) if (!hl[i] && !p.under[i] && !p.other[i] && isl.list[isl.id[i]].n < Math.max(30, p.size * p.size * 0.0025)) holeF[at(i)] = 1
  }
  const X0 = Math.min(...parts.map((p) => p.cr.x)), Y0 = Math.min(...parts.map((p) => p.cr.y)), X1 = Math.max(...parts.map((p) => p.cr.x + p.cr.w)), Y1 = Math.max(...parts.map((p) => p.cr.y + p.cr.h)), rw = X1 - X0, rh = Y1 - Y0
  const reg = new Float32Array(rw * rh * 3), rhole = new Uint8Array(rw * rh)
  for (let y = 0; y < rh; y++) { reg.set(full.subarray(((y + Y0) * W + X0) * 3, ((y + Y0) * W + X1) * 3), y * rw * 3); rhole.set(holeF.subarray((y + Y0) * W + X0, (y + Y0) * W + X1), y * rw) }
  const plate = fillPlate(reg, rw, rh, rhole), res = plate.slice()
  // 5) 前后关系：两只重叠时，哪只和 AI 图更像哪只在前
  const order = parts.map((_, i) => i)
  if (parts.length === 2) {
    const [a, b] = parts, ga = gray(a.cr.img.c), la = gray(a.L.rgb), mb = maskIn(b, a.cr), ov: number[] = []
    for (let i = 0; i < mb.length; i++) if (mb[i] && a.S[i]) ov.push(i)
    if (ov.length > 60) { const lb = new Float32Array(ga.length); const gb = gray(b.L.rgb); for (const i of ov) { const X = (i % a.cr.w) + a.cr.x - b.cr.x, Y = ((i / a.cr.w) | 0) + a.cr.y - b.cr.y; lb[i] = gb[Y * b.cr.w + X] } if (ncc(ga, la, ov) > ncc(ga, lb, ov)) order.reverse() }
  }
  // 6) 调光、贴
  for (const k of order) {
    const p = parts[k], { w, h } = p.cr, n = w * h, { L, size } = p, LP = p.LP, src = p.cr.img.c
    const K = new Float32Array(n); for (const i of p.idx) K[i] = 1
    const bl = (v: Float32Array, s: number) => { const t = v.slice(); for (let i = 0; i < n; i++) t[i] *= K[i]; return blur(t, w, h, s) }
    const gA = gray(src), mean = (v: Float32Array) => p.idx.reduce((s, i) => s + v[i], 0) / Math.max(1, p.idx.length)
    const L3 = [0, 1, 2].map((c) => chan(LP.rgb, c)), gS = gray(LP.rgb), mA = mean(gA), mS = mean(gS)
    // 亮暗分布：单调曲线，把真货照片的亮度分布对到画面里的金属上
    const qs = [0.02, 0.1, 0.25, 0.4, 0.55, 0.7, 0.85, 0.97], srt = (v: Float32Array) => { const t = Float32Array.from(p.idx.map((i) => v[i])).sort(); return qs.map((q) => t[Math.floor(q * (t.length - 1))]) }
    const kx = [0], ky = [0], qa = srt(gA), qq = srt(gS)
    qs.forEach((_, i) => { const x = Math.max(qq[i], kx[kx.length - 1] + 3), y0 = 0.85 * qa[i] + 0.15 * qq[i] * (mA / mS), py = ky[ky.length - 1], dx = x - kx[kx.length - 1]; kx.push(x); ky.push(clamp(y0, py + dx * 0.3, py + dx * 2.2)) })
    kx.push(Math.max(256, kx[kx.length - 1] + 3)); ky.push(Math.max(ky[ky.length - 1] + 4, Math.min(253, ky[ky.length - 1] + 25)))
    const curve = (v: number) => { let i = 1; while (i < kx.length - 1 && v > kx[i]) i++; return ky[i - 1] + ((ky[i] - ky[i - 1]) * (v - kx[i - 1])) / (kx[i] - kx[i - 1]) }
    const depS = distTo(inv(p.S), w, h).d, depA = distTo(inv(p.ai), w, h).d
    const hpS = (() => { const b = blur(gS, w, h, 3); return gS.map((x, i) => x - b[i]) as Float32Array })(), deep = p.idx.filter((i) => depS[i] > 3)
    const hfE = (v: Float32Array) => { const b = blur(v, w, h, 1); return Math.sqrt(deep.reduce((s, i) => s + (v[i] - b[i]) ** 2, 0) / Math.max(1, deep.length)) }, eA = hfE(gA)
    // 大面积的明暗和偏色跟着 AI 图走，花纹棱线用真照片的；花纹一致度不够就少跟一点
    let lum: Float32Array = new Float32Array(n), gains: Float32Array[] = []
    for (const f of [0.05, 0.075, 0.11]) {
      const sig = size * f, KW = blur(K, w, h, sig), t = new Float32Array(n); for (let i = 0; i < n; i++) t[i] = curve(gS[i])
      const lA = bl(gA, sig), lT = bl(t, sig); gains = [0, 1, 2].map((c) => { const a = bl(chan(src, c), size * 0.08), b = bl(L3[c], size * 0.08), ga = bl(gA, size * 0.08), gb = bl(gS, size * 0.08); return a.map((v, i) => clamp(((v + 1) / (ga[i] + 1)) / ((b[i] + 1) / (gb[i] + 1)), 0.86, 1.16)) as Float32Array })
      for (let i = 0; i < n; i++) lum[i] = t[i] * (KW[i] > 0.02 ? clamp((lA[i] + 1) / (lT[i] + 1), 0.55, 1.6) : 1)
      // 边上一圈：金属转过去的地方 AI 图暗多少（或亮多少），真货也一样
      const D = Math.max(4, Math.round(size * 0.025)), pa = new Float64Array(D + 1), ps = new Float64Array(D + 1), na = new Float64Array(D + 1), ns = new Float64Array(D + 1)
      for (const i of p.idx) { const x = Math.min(D, Math.floor(depA[i])), y = Math.min(D, Math.floor(depS[i])); pa[x] += gA[i]; na[x]++; ps[y] += lum[i]; ns[y]++ }
      const rim = Array.from({ length: D + 1 }, (_, d) => (na[d] > 8 && ns[d] > 8 ? clamp((pa[d] / na[d] / (pa[D] / na[D])) / (ps[d] / ns[d] / (ps[D] / ns[D])), 0.6, 1.02) : 1)); rim[1] = Math.min(rim[1], 0.95); rim[0] = Math.min(rim[1], 0.86)
      for (let i = 0; i < n; i++) if (p.S[i] && depS[i] < D) { const d = depS[i], k = Math.floor(d); lum[i] *= rim[k] + (rim[Math.min(D, k + 1)] - rim[k]) * (d - k) }
      const e = hpS, b3 = blur(lum, w, h, 3), z = lum.map((x, i) => x - b3[i]) as Float32Array
      if (ncc(z, e, deep) > 0.95) break
    }
    // 清晰度对齐画面：太锐就柔，太糊就提一点
    let soft = 0; for (const q of [0.4, 0.55, 0.7, 0.85, 1, 1.15]) { if (hfE(soft ? blur(lum, w, h, soft) : lum) <= eA * 1.02) break; soft = q }
    if (soft) lum = blur(lum, w, h, soft)
    else { const b = blur(lum, w, h, 1.2), k = clamp((eA / Math.max(0.5, hfE(lum)) - 1.03) * 1.05, 0, 0.9); if (k > 0) lum = lum.map((v, i) => { const d = v - b[i]; return v + k * d * clamp(Math.abs(d) / 4, 0.25, 1) }) as Float32Array } // 很小的起伏少提，免得把噪点提出来
    // 噪点：和周围背景一样多
    const ring: number[] = []; { const o = distTo(p.ai, w, h).d, b = blur(gA, w, h, 0.8); for (let i = 0; i < n; i++) if (o[i] > 6 && o[i] < size * 0.35 && !p.other[i]) ring.push(Math.abs(gA[i] - b[i])) } ring.sort((a, b) => a - b)
    const grain = clamp((ring[Math.floor(ring.length * 0.35)] ?? 0) * 1.5, 0, 2.2); let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff }
    // 盖住的地方：边界跟着 AI 图里绒毛/指腹的真实边缘走，不是一刀切
    const occS = new Float32Array(n), band = Math.max(3, size * 0.03)
    if (p.lineY) {
      const fz = (() => { const t = new Float32Array(w); let q = 3; for (let x = 0; x < w; x++) { q = (q * 1103515245 + 12345) & 0x7fffffff; t[x] = q / 0x7fffffff - 0.5 } return blur(t, w, 1, 0.9) })(), pS = blur(p.P, w, h, 1), hair = clamp(grain, 0.5, 2) * 2.2
      for (let x = 0; x < w; x++) {
        let Y = p.lineY[x] - 0.5 // AI 图里金属在线上面一点就没了，说明那里布已经盖上来
        for (let y = Math.round(Y) - 1; y > Y - band && y > 0; y--) { if (pS[y * w + x] > 0.35 || !p.S[y * w + x]) break; if (y <= Y - band + 1) break; if (pS[Math.max(0, y - 1) * w + x] > 0.35) { Y = y; break } }
        Y += fz[x] * hair
        for (let y = Math.max(0, Math.floor(Y - 4)); y < h; y++) occS[y * w + x] = clamp((y - Y) / 2.6 + 0.5, 0, 1)
      }
    } else for (let i = 0; i < n; i++) occS[i] = p.occ[i]
    const oB = blur(occS, w, h, 0.7), near = new Float32Array(n).fill(1e6); if (p.hidden > 0.01) { const t = new Uint8Array(n); for (let i = 0; i < n; i++) t[i] = oB[i] > 0.5 ? 1 : 0; near.set(distTo(t, w, h).d) }
    const bandR = (a: number, b: number) => { let t = 0, c = 0; for (const i of p.idx) if (near[i] > a && near[i] <= b) { t += gA[i] / Math.max(8, lum[i]); c++ } return c > 12 ? t / c : 1 }
    const dark = p.hidden > 0.01 ? clamp(bandR(0.5, size * 0.02) / bandR(size * 0.04, size * 0.1), 0.55, 0.85) : 1
    const aB = blur(LP.a, w, h, 0.5)
    for (let i = 0; i < n; i++) {
      const al = clamp((aB[i] - 0.2) / 0.68, 0, 1) * (1 - oB[i]); if (al <= 0.002) continue
      const X = (i % w) + p.cr.x - X0, Y = ((i / w) | 0) + p.cr.y - Y0, j = (Y * rw + X) * 3, noise = grain * (rnd() + rnd() + rnd() - 1.5) * 1.4
      const l0 = gS[i], l1 = lum[i] * (dark < 1 ? 1 - (1 - dark) * Math.exp(-near[i] / (size * 0.022)) : 1), sat = clamp(l1 / Math.max(20, l0), 0.4, 1.3)
      for (let c = 0; c < 3; c++) {
        let v = (l1 + (L3[c][i] - l0) * sat) * gains[c][i] + noise
        if (p.see.amt[i] > 0) v += (p.see.tone[c][i] - v) * p.see.amt[i]
        if (v > 238) v = 238 + 17 * (1 - Math.exp(-(v - 238) / 17))
        res[j + c] = res[j + c] * (1 - al) + clamp(v, 0, 255) * al
      }
    }
  }
  // 验收：贴完的像素和真照片逐点比
  parts.forEach((p, k) => {
    const { w, h } = p.cr, n = w * h, hp = (v: Float32Array) => { const b = blur(v, w, h, 3); return v.map((x, i) => x - b[i]) as Float32Array }
    const g = new Float32Array(n); for (let i = 0; i < n; i++) { const j = ((((i / w) | 0) + p.cr.y - Y0) * rw + (i % w) + p.cr.x - X0) * 3; g[i] = 0.299 * res[j] + 0.587 * res[j + 1] + 0.114 * res[j + 2] }
    const ins = distTo(inv(p.S), w, h).d, id: number[] = []; for (let i = 0; i < n; i++) if (ins[i] > 3 && !p.occ[i] && !p.other[i]) id.push(i)
    if (id.length > 50) { const t = hp(gray(p.L.rgb)); earrings[k].same = ncc(hp(g), t, id); earrings[k].sameBefore = ncc(hp(gray(p.cr.img.c)), t, id) }
  })
  const outB = Buffer.from(data as Uint8Array)
  for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) for (let c = 0; c < 3; c++) outB[((y + Y0) * W + x + X0) * 3 + c] = Math.round(clamp(res[(y * rw + x) * 3 + c], 0, 255))
  // 自然度：和 AI 原图同一处比
  parts.forEach((p, k) => {
    const { w, h } = p.cr, n = w * h, g = new Float32Array(n), halo = new Float32Array(n), A = gray(p.cr.img.c), oD = distTo(p.S, w, h).d, iD = distTo(inv(p.S), w, h).d, aD = distTo(p.ai, w, h).d, aI = distTo(inv(p.ai), w, h).d
    let ex = 0, sn = 0
    for (let i = 0; i < n; i++) {
      const X = (i % w) + p.cr.x, Y = ((i / w) | 0) + p.cr.y, j = ((Y - Y0) * rw + X - X0) * 3, lum = (v: Float32Array) => 0.299 * v[j] + 0.587 * v[j + 1] + 0.114 * v[j + 2]
      g[i] = lum(res); halo[i] = Math.max(0, g[i] - lum(plate)); if (p.S[i]) sn++; else if (holeF[Y * W + X] && !p.other[i] && oD[i] > 2.5) ex++
    }
    const hp = (v: Float32Array) => { const b = blur(v, w, h, 1.2); return v.map((x, i) => Math.abs(x - b[i])) as Float32Array }, hg = hp(g), ha = hp(A)
    const avg = (v: Float32Array, f: (i: number) => boolean) => { let t = 0, c = 0; for (let i = 0; i < n; i++) if (!p.other[i] && !p.under[i] && f(i)) { t += v[i]; c++ } return c ? t / c : 0 }
    const far = avg(hg, (i) => oD[i] > p.size * 0.08 && aD[i] > p.size * 0.08 && oD[i] < p.size * 0.3), dirt = avg(hg, (i) => oD[i] > 2.5 && oD[i] < p.size * 0.06) / (far + 0.5) // 周围残痕
    const bg = blur(g, w, h, p.size * 0.05), ba = blur(A, w, h, p.size * 0.05), tone = avg(bg.map((v, i) => Math.abs(v - ba[i])) as Float32Array, (i) => iD[i] > 3) / (avg(A, (i) => iD[i] > 3) + 1)
    const sharpness = avg(hg, (i) => iD[i] > 3) / (avg(ha, (i) => iD[i] > 3 && aI[i] > 3) + 0.5)
    earrings[k].natural = clamp(1 - Math.min(0.35, 0.05 * avg(halo, (i) => oD[i] > 0.5 && oD[i] < 2.6)) - 5 * tone - 0.6 * Math.abs(Math.log(Math.max(0.05, sharpness))) - 0.6 * Math.max(0, ex / Math.max(1, sn) - 0.12) - 0.25 * Math.max(0, dirt - 1), 0, 1)
    const why = earrings[k].natural < MIN_NATURAL ? '贴得不自然' : earrings[k].same < MIN_SAME ? '贴完花纹走样' : ''
    if (why) { ok = false; earrings[k].reason ||= why; bad.push(`第${k + 1}只${why}`) }
  })
  if (!ok && !opt.force) return done(null)
  if (opt.debugDir) { const b = Buffer.alloc(W * H * 3); b.set(data as Uint8Array); for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) for (let c = 0; c < 3; c++) b[((y + Y0) * W + x + X0) * 3 + c] = Math.round(clamp(plate[(y * rw + x) * 3 + c], 0, 255)); await sharp(b, { raw: { width: W, height: H, channels: 3 } }).png().toFile(`${opt.debugDir}/${opt.debugName ?? 'dbg'}-plate.png`) }
  if (opt.debugDir) for (const [k, p] of parts.entries()) {
    const b = Buffer.alloc(p.cr.w * p.cr.h * 3); for (let i = 0; i < p.S.length; i++) { const v = p.cr.img.c; b[i * 3] = p.ai[i] ? 255 : v[i * 3] * 0.6; b[i * 3 + 1] = p.S[i] ? 255 : v[i * 3 + 1] * 0.6; b[i * 3 + 2] = p.occ[i] ? 255 : v[i * 3 + 2] * 0.6 }
    await sharp(b, { raw: { width: p.cr.w, height: p.cr.h, channels: 3 } }).png().toFile(`${opt.debugDir}/${opt.debugName ?? 'dbg'}-${k}.png`)
  }
  return done(await sharp(outB, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer())
}
