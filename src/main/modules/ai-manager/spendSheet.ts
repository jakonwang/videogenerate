import * as XLSX from 'xlsx'
import { localDay, type SpendClipState, type SpendFeature, type SpendItem, type SpendLedger, type SpendUse } from '../../../shared/spendLedger'

export type SpendSheetLang = 'zh' | 'en' | 'vi'
type Words = { sheets: [string, string, string]; day: string[]; clip: string[]; line: string[]; uses: Record<SpendUse, string>; states: Record<SpendClipState, string>; features: Record<SpendFeature, string>; failed: string; basis: { real: string; est: string; known: string; none: string; unsure: string } }
const WORDS: Record<SpendSheetLang, Words> = {
  zh: {
    sheets: ['每天', '每条片', '明细'],
    day: ['日期', '出视频（元）', '出图（元）', '看图（元）', '对话（元）', '合计（元）', '不知道价钱的次数'],
    clip: ['款号', '名称', '状态', '开始', '最后一笔', '出图（张）', '视频（段）', '失败的视频', '出视频（元）', '出图（元）', '看图（元）', '对话（元）', '合计（元）', '不知道价钱的次数', '编号'],
    line: ['时间', '功能', '类型', '平台', '模型', '清晰度', '秒数', '积分', '单价（元）', '金额（元）', '来源', '已退款（元）', '结果', '片子编号', '任务号'],
    uses: { video: '出视频', image: '出图', look: '看图', chat: '对话' },
    states: { good: '审核通过', daily: '日常发', check: '待审', running: '在做', bad: '没做成', rejected: '没通过', gone: '已删除' },
    features: { viral: '爆款复刻', livephoto: '图生视频', clone: '旧版复刻', story: '剧情创意', brand: '品牌模板', scene: '换景', launch: '上新', mix: '混剪', creative: '创意室', publish: '发布', creators: '达人', manager: 'AI 店长', research: '选品', ads: '投放', other: '其他' },
    failed: '失败', basis: { real: '真实扣费', est: '估算', known: '按积分', none: '不知道价钱', unsure: '拿不准，可能和另一笔重复' },
  },
  en: {
    sheets: ['Daily', 'By clip', 'Details'],
    day: ['Date', 'Video (CNY)', 'Image (CNY)', 'Image check (CNY)', 'Chat (CNY)', 'Total (CNY)', 'Calls with no price'],
    clip: ['Product', 'Name', 'Status', 'Started', 'Last charge', 'Images', 'Videos', 'Failed videos', 'Video (CNY)', 'Image (CNY)', 'Image check (CNY)', 'Chat (CNY)', 'Total (CNY)', 'Calls with no price', 'ID'],
    line: ['Time', 'Feature', 'Type', 'Platform', 'Model', 'Resolution', 'Seconds', 'Credits', 'Unit price (CNY)', 'Amount (CNY)', 'Source', 'Refunded (CNY)', 'Result', 'Clip ID', 'Task ID'],
    uses: { video: 'Video', image: 'Image', look: 'Image check', chat: 'Chat' },
    states: { good: 'Approved', daily: 'Daily post', check: 'Waiting for review', running: 'In progress', bad: 'Not finished', rejected: 'Not approved', gone: 'Deleted' },
    features: { viral: 'Viral clone', livephoto: 'Image to video', clone: 'Classic clone', story: 'Story video', brand: 'Brand templates', scene: 'Scene swap', launch: 'Listing', mix: 'Mix', creative: 'Creative studio', publish: 'Publishing', creators: 'Creators', manager: 'AI manager', research: 'Product research', ads: 'Ads', other: 'Other' },
    failed: 'Failed', basis: { real: 'Actual charge', est: 'Estimate', known: 'By credits', none: 'No price', unsure: 'Unsure, may duplicate another charge' },
  },
  vi: {
    sheets: ['Theo ngày', 'Theo video', 'Chi tiết'],
    day: ['Ngày', 'Tạo video (CNY)', 'Tạo ảnh (CNY)', 'Xem ảnh (CNY)', 'Hội thoại (CNY)', 'Tổng (CNY)', 'Số lần chưa có giá'],
    clip: ['Mã hàng', 'Tên', 'Trạng thái', 'Bắt đầu', 'Lần trừ cuối', 'Ảnh', 'Video', 'Video lỗi', 'Tạo video (CNY)', 'Tạo ảnh (CNY)', 'Xem ảnh (CNY)', 'Hội thoại (CNY)', 'Tổng (CNY)', 'Số lần chưa có giá', 'ID'],
    line: ['Thời gian', 'Chức năng', 'Loại', 'Nền tảng', 'Mô hình', 'Độ phân giải', 'Giây', 'Điểm', 'Đơn giá (CNY)', 'Số tiền (CNY)', 'Nguồn', 'Đã hoàn (CNY)', 'Kết quả', 'ID video', 'ID tác vụ'],
    uses: { video: 'Tạo video', image: 'Tạo ảnh', look: 'Xem ảnh', chat: 'Hội thoại' },
    states: { good: 'Đã duyệt', daily: 'Đăng hằng ngày', check: 'Chờ duyệt', running: 'Đang làm', bad: 'Không xong', rejected: 'Không duyệt', gone: 'Đã xóa' },
    features: { viral: 'Sao chép video hot', livephoto: 'Ảnh thành video', clone: 'Sao chép bản cũ', story: 'Video kịch bản', brand: 'Mẫu thương hiệu', scene: 'Đổi cảnh', launch: 'Đăng sản phẩm', mix: 'Ghép video', creative: 'Xưởng sáng tạo', publish: 'Đăng video', creators: 'Nhà sáng tạo', manager: 'AI quản lý', research: 'Chọn hàng', ads: 'Quảng cáo', other: 'Khác' },
    failed: 'Lỗi', basis: { real: 'Đã trừ thật', est: 'Ước tính', known: 'Theo điểm', none: 'Chưa có giá', unsure: 'Chưa chắc, có thể trùng với khoản khác' },
  },
}

const round = (value: number) => Number(value.toFixed(4))
const time = (at: number) => { const day = new Date(at); return `${localDay(at)} ${String(day.getHours()).padStart(2, '0')}:${String(day.getMinutes()).padStart(2, '0')}:${String(day.getSeconds()).padStart(2, '0')}` }
/** 外面来的字当文字存，不让 Excel 当公式算 */
const text = (value?: string): XLSX.CellObject => ({ t: 's', v: value || '', z: '@' })

export function writeSpendSheet(ledger: SpendLedger, items: SpendItem[], lang: SpendSheetLang): Buffer {
  const words = WORDS[lang]
  const days = [words.day, ...ledger.days.map((day) => [day.day, round(day.video), round(day.image), round(day.look), round(day.chat), round(day.total.yuan), day.total.unpriced])]
  const clips = [words.clip, ...ledger.clips.map((clip) => [text(clip.name), text(clip.title), words.states[clip.state], time(clip.from), time(clip.at), clip.images, clip.videos, clip.failedVideos, ...(['video', 'image', 'look', 'chat'] as const).map((use) => round(clip.uses[use].yuan)), round(clip.total.yuan), clip.total.unpriced, text(clip.job)])]
  const lines = [words.line, ...[...items].sort((a, b) => b.at - a.at).map((item) => [
    time(item.at), words.features[item.feature], words.uses[item.use], text(item.platform), text(item.model), text(item.resolution), item.seconds ?? null, item.credits ?? null, item.unitYuan === undefined ? null : round(item.unitYuan), item.yuan === undefined ? null : round(item.yuan),
    item.yuan === undefined ? words.basis.none : item.unsure ? words.basis.unsure : item.real ? words.basis.real : item.est ? words.basis.est : words.basis.known, item.refund ? round(item.refund) : null, item.failed ? words.failed : '', text(item.job), text(item.taskId),
  ])]
  const book = XLSX.utils.book_new()
  ;[days, clips, lines].forEach((rows, index) => {
    const sheet = XLSX.utils.aoa_to_sheet(rows as unknown[][])
    sheet['!cols'] = rows[0]!.map((head) => ({ wch: Math.max(12, String(head).length * 2) }))
    XLSX.utils.book_append_sheet(book, sheet, words.sheets[index]!)
  })
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer
}
