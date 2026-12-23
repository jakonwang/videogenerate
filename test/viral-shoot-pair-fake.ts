/** 假看图模型：真商品和新画面并排确认那一问，一律答「真的不同」。要答别的，自己判断 isPair */
export const isPair = (prompt: string) => /should show the same design; it may be drawn wrong/.test(prompt)
export const pairDiffers = {
  parts: Array.from({ length: 12 }, (_, i) => ({ n: i + 1, answer: 'different', real: 5, new: 2, real_made: 'metal', new_made: 'stone' })),
  drop: { real: [[0, 500], [700, 500], [1000, 500]], new: [[0, 500], [300, 500], [1000, 500]], full: true },
}
