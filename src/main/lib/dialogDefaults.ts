import type { AppLocale } from '../../shared/locale'

const PICK_FILES: Record<AppLocale, string> = {
  'zh-CN': '选择文件',
  'en-US': 'Select files',
  'vi-VN': 'Chọn tệp',
  'th-TH': 'เลือกไฟล์',
  'id-ID': 'Pilih file',
  'ms-MY': 'Pilih fail',
  'ja-JP': 'ファイルを選択',
  'ko-KR': '파일 선택',
}

const PICK_DIR: Record<AppLocale, string> = {
  'zh-CN': '选择文件夹',
  'en-US': 'Select folder',
  'vi-VN': 'Chọn thư mục',
  'th-TH': 'เลือกโฟลเดอร์',
  'id-ID': 'Pilih folder',
  'ms-MY': 'Pilih folder',
  'ja-JP': 'フォルダーを選択',
  'ko-KR': '폴더 선택',
}

export function defaultOpenDialogTitle(locale: AppLocale, kind: 'pickFiles' | 'pickDir'): string {
  return kind === 'pickDir' ? PICK_DIR[locale] : PICK_FILES[locale]
}
