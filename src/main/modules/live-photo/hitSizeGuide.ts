import sharp from 'sharp'

/**
 * 尺寸示意图：按真实比例画一只耳朵（62 毫米高）或一个首饰盒（60 毫米宽），耳环用红色块标出该有多大。
 * 光写毫米数、百分比，出图模型常画大三成到一倍；给它看比例图，一次画对的多很多，不用事后再改小。
 */
export async function drawHitSizeGuide(input: { key: 'touch' | 'box'; mm: number; hangs: boolean; outputPath: string }) {
  const { key, mm, hangs } = input
  const scale = key === 'touch' ? 10 : 11
  const n = (value: number) => Math.round(value * scale * 10) / 10
  // 一只耳环：耳圈（或主体）+ 垂下来的小坠
  const earring = (x: number, y: number) => {
    const main = hangs ? mm * 0.6 : mm
    const wide = Math.min(4, mm * 0.32)
    return `<rect x="${n(x - wide / 2)}" y="${n(y)}" width="${n(wide)}" height="${n(main)}" rx="${n(wide / 2)}" fill="#e0245e"/>${
      hangs ? `<circle cx="${n(x)}" cy="${n(y + main + mm * 0.2)}" r="${n(mm * 0.2)}" fill="#e0245e"/>` : ''}`
  }
  const body = key === 'touch'
    ? `<path d="M ${n(34)} ${n(14)} C ${n(52)} ${n(6)}, ${n(66)} ${n(20)}, ${n(62)} ${n(40)} C ${n(59)} ${n(54)}, ${n(50)} ${n(60)}, ${n(44)} ${n(68)} C ${n(39)} ${n(74)}, ${n(30)} ${n(73)}, ${n(30)} ${n(63)} C ${n(31)} ${n(52)}, ${n(24)} ${n(20)}, ${n(34)} ${n(14)} Z" fill="#f3d9d0" stroke="#8a6a60" stroke-width="5"/>${earring(36.5, 65)}`
    : `<rect x="${n(15)}" y="${n(15)}" width="${n(60)}" height="${n(60)}" rx="${n(7)}" fill="#8a6a50"/><rect x="${n(20)}" y="${n(20)}" width="${n(50)}" height="${n(50)}" rx="${n(4)}" fill="#cfcfcf"/>${earring(36, 45 - mm / 2)}${earring(54, 45 - mm / 2)}`
  const side = n(90)
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}"><rect width="100%" height="100%" fill="#ffffff"/>${body}</svg>`)).jpeg({ quality: 92 }).toFile(input.outputPath)
}
