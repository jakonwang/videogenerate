import { LOCALIZE_LANGUAGES } from '../../../../shared/localize'
import { friendlyPublishError } from '../../../../shared/publishMatrix'

export type Account = {
  id: string;
  name: string;
  priority: number;
  enabled: boolean;
  state: string;
  credit?: number;
  cookieCount: number;
  lastError?: string;
  updatedAt: number;
};

export type Product = {
  id: string;
  name: string;
  /** 款号 */
  code?: string;
  coverImagePath?: string;
  livePhotoReferenceImagePath?: string;
};

export type Material = {
  id: string;
  localImagePath: string;
  boundProductId?: string;
  usageStatus: string;
  materialOrigin?: "original" | "derived";
};

export type PromptVersion = {
  id: string;
  name: string;
  version: number;
  prompt: string;
  promptHash: string;
  active: boolean;
  createdAt: number;
  updatedAt: number;
};

export type LogItem = {
  id: string;
  level: "info" | "success" | "error";
  message: string;
  time: number;
};

export type RequestTrace = {
  stage: "upload" | "create" | "check";
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: unknown;
  capturedAt: number;
};

export type ReplacementRegion = {
  x: number;
  y: number;
  width: number;
  height: number;
  source?: "auto" | "manual";
  revision?: number;
  updatedAt?: number;
};

export type QualityReport = {
  score?: number;
  decision?: string;
  hardFailures?: string[];
};

export type SubtitlePresetId = "viral-hook" | "deal-punch" | "premium-drop";

export type SubtitleCaptionStyle = {
  fontName: string;
  fontSize: number;
  fontColor: string;
  strokeColor: string;
  strokeWidth: number;
  shadowColor: string;
  shadowBlur: number;
  position: "top" | "center" | "bottom";
  textAlign: "left" | "center" | "right";
  safeMargin: number;
  maxLines: number;
  maxWidthRatio: number;
  lineGap: number;
  bottomMargin: number;
};

export type Shot = {
  shotId: string;
  shotIndex: number;
  imagePath: string;
  referenceImagePath?: string;
  preparedImagePath?: string;
  imagePreparation?: {
    promptVersion?: number;
    promptVersionId?: string;
    promptHash?: string;
    imagePromptPreview?: unknown;
    replacementRegion?: ReplacementRegion;
    generationAttempts?: Array<{ outputPath?: string }>;
    generationAttemptCount?: number;
    qualityReport?: QualityReport;
    generatedStillPath?: string;
  };
  imageRetryCount?: number;
  imageRetryLimit?: number;
  imageRetryMode?: 'auto' | 'manual_once';
  imageValidationBypassed?: boolean;
  awaitingStillPick?: boolean;
  accountId?: string;
  officialTaskId?: string;
  officialVideoId?: string;
  remoteStatus?: string;
  status: string;
  resultVideoPath?: string;
  posterPath?: string;
  lastError?: string;
  logs: LogItem[];
  requestTrace?: RequestTrace[];
  subtitleVideoPath?: string;
  subtitleCoverImagePath?: string;
  subtitleJobId?: string;
  subtitleAppliedAt?: number;
  exportedAt?: number;
  exportedVideoPath?: string;
  createdAt: number;
  updatedAt: number;
};

export type Task = {
  id: string;
  productId?: string;
  productName?: string;
  status: string;
  totalShots: number;
  completedShots: number;
  failedShots: number;
  waitingShots: number;
  shots: Shot[];
  logs: LogItem[];
  updatedAt: number;
};

export const zoomPercentOptions = [10, 20, 30, 40, 50, 60, 70, 80] as const;

export const publisherProductsPageSize = 20;

export const publisherPickerPageSize = 12;

export const LOCALIZE_STAGE_LABEL: Record<string, string> = { recognizing: "识别原片语音", translating: "AI 改写成当地说法", voicing: "配音", rendering: "合成视频" };

export function publisherLocalizeLabel(item: any) {
  const info = item?.localize;
  if (!info) return "";
  const name = `${LOCALIZE_LANGUAGES[info.language as keyof typeof LOCALIZE_LANGUAGES]?.label || info.language}版`;
  if (info.status === "pending") return `${name} · 排队中`;
  if (info.status === "rendering") return `${name} · ${LOCALIZE_STAGE_LABEL[info.stage] || "生成中"}`;
  if (info.status === "failed") return `${name} · 生成失败`;
  return info.noSpeech ? `${name} · 原片没人说话，只翻译了文案` : name;
}

export const libraryPageSize = 12;

export const regionCorners = ["nw", "ne", "sw", "se"] as const;

export const libraryFilterOptions = ["all", "running", "failed", "paused", "success_not_exported", "success_exported", "success_not_subtitled"] as const;

export function previewSrc(path?: string, thumbWidth?: number) {
  const value = String(path || "").trim();
  if (!value) return "";
  if (/^(https?:|data:|blob:|vg:)/i.test(value)) return value;
  // `&w=` asks the vg:// protocol for a cached, downscaled thumbnail.
  const thumb = thumbWidth ? `&w=${thumbWidth}` : "";
  return `vg://file?path=${encodeURIComponent(value)}${thumb}`;
}

export function generatedImagePath(shot?: Shot) {
  if (!shot) return "";
  const attempts = [...(shot.imagePreparation?.generationAttempts || [])].reverse();
  return String(
    shot.preparedImagePath ||
      shot.imagePreparation?.generatedStillPath ||
      attempts.find((attempt) => String(attempt?.outputPath || "").trim())?.outputPath ||
      "",
  ).trim();
}

export function shotPreviewPath(shot?: Shot) {
  if (!shot) return "";
  const generatedPath = generatedImagePath(shot);
  if (shot.status === "requires_manual" && generatedPath) return generatedPath;
  return String(
    shot.subtitleCoverImagePath ||
      shot.posterPath ||
      generatedPath ||
      shot.referenceImagePath ||
      shot.imagePath ||
      "",
  ).trim();
}

export function publisherPosterSrc(item: any) {
  const poster = String(item?.posterPath || '').trim()
  return poster ? previewSrc(poster) : ''
}

export function fileName(path?: string) {
  return (
    String(path || "")
      .replace(/\\/g, "/")
      .split("/")
      .pop() || "--"
  );
}

export function formatTime(value?: number) {
  return value
    ? new Date(value).toLocaleString("zh-CN", { hour12: false })
    : "--";
}

export function toPublisherDateTimeInput(value?: string | number) {
  const date = value ? new Date(value) : new Date(Date.now() + 3600000);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatPublisherSchedule(value?: string | number) {
  if (!value) return "立即发布";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "立即发布";
  return date
    .toLocaleString("zh-CN", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
    .replace(/\//g, "-");
}

export function publisherStateLabel(state?: string) {
  if (state === "published") return "已发布";
  if (state === "draft") return "草稿";
  if (state === "failed") return "发布失败";
  if (state === "result_unknown") return "结果未知";
  if (state === "scheduled") return "已排期";
  if (state === "prechecking" || state === "uploading" || state === "queued" || state === "publishing") return "发布中";
  return "待发布";
}

export function publisherStateTone(state?: string) {
  if (state === "published") return "green";
  if (state === "failed" || state === "result_unknown") return "red";
  if (state === "scheduled" || state === "prechecking" || state === "uploading" || state === "queued" || state === "publishing") return "blue";
  if (state === "draft") return "gray";
  return "amber";
}

export function publisherErrorText(item: any) {
  const error = item?.error;
  if (!error) return "";
  return [
    error.message,
    error.reason,
    error.stage,
    error.request_id || error.requestId
      ? `request_id: ${error.request_id || error.requestId}`
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function publisherFriendlyError(item: any) {
  if (item?.variant?.status === "failed") return friendlyPublishError(`变体 ${item.variant.error || ""}`);
  if (item?.localize?.status === "failed") return friendlyPublishError(`外语版 ${item.localize.error || ""}`);
  return item?.error ? friendlyPublishError(item.error.message) : "";
}

export function publisherVariantLabel(item: any) {
  const status = item?.variant?.status;
  if (status === "pending") return "等待生成变体";
  if (status === "rendering") return "正在生成变体";
  if (status === "failed") return "变体生成失败";
  return "";
}

export function toPlainPublisherMusic(value: any) {
  if (!value || typeof value !== "object") return undefined;
  return {
    id: String(value.id || ""),
    title: String(value.title || ""),
    ...(value.author ? { author: String(value.author) } : {}),
    ...(value.url ? { url: String(value.url) } : {}),
    ...(value.duration !== undefined ? { duration: value.duration } : {}),
    ...(value.cover_url ? { cover_url: String(value.cover_url) } : {}),
    ...(value.play_url ? { play_url: String(value.play_url) } : {}),
  };
}

export function toPlainPublisherTags(value: any) {
  return Array.isArray(value)
    ? value.map((tag) => String(tag)).filter(Boolean)
    : undefined;
}

export function statusTone(shot: Shot) {
  return shot.status === "completed"
    ? "status-completed"
    : shot.status === "failed"
      ? "status-failed"
      : shot.remoteStatus?.startsWith("paused") || shot.awaitingStillPick
        ? "status-paused"
        : "status-processing";
}

export function shotStateClass(shot: Shot) {
  const tone = statusTone(shot);
  return tone === "status-completed" ? "ts-state--ok" : tone === "status-failed" ? "ts-state--err" : tone === "status-paused" ? "ts-state--warn" : "ts-state--run";
}

export function accountTone(account: Account) {
  if (!account.enabled) return "";
  if (account.state === "ready") return "ts-state--ok";
  if (account.state === "insufficient_credit") return "ts-state--warn";
  if (account.state === "expired" || account.state === "error") return "ts-state--err";
  return "ts-state--run";
}

export function canContinueWithVideo(shot: Shot) {
  return Boolean(
    shot.status === 'requires_manual' &&
      !shot.officialTaskId &&
      String(shot.lastError || '').includes('[image_retry_exhausted]') &&
      generatedImagePath(shot),
  );
}

export function canRetryImageOnce(shot: Shot) {
  return Boolean(
    shot.status === 'requires_manual' &&
      !shot.officialTaskId &&
      String(shot.lastError || '').includes('[image_retry_exhausted]') &&
      (shot.referenceImagePath || shot.imagePath),
  )
}

export function canCorrectRegion(shot: Shot) {
  return (
    !shot.officialTaskId &&
    Boolean(shot.referenceImagePath || shot.imagePath) &&
    Boolean(shot.lastError?.includes("[image_retry_exhausted]"))
  );
}

export function imageAttemptCount(shot: Shot) {
  return (
    shot.imagePreparation?.generationAttempts?.length ??
    shot.imagePreparation?.generationAttemptCount ??
    0
  );
}

export function qualityScore(shot: Shot) {
  const score = Number(shot.imagePreparation?.qualityReport?.score);
  return Number.isFinite(score) ? score.toFixed(3) : "--";
}

export function qualityFailures(shot: Shot) {
  return shot.imagePreparation?.qualityReport?.hardFailures?.join(", ") || "--";
}

export function clampRegion(value: number, minimum: number, maximum: number) {
  return Math.max(minimum, Math.min(maximum, value));
}

export function defaultSubtitleTitleForItems(
  items: Array<{ task: Task; shot: Shot }>,
) {
  return (
    items
      .map(({ task, shot }) =>
        String(task.productName || shot.shotId || "").trim(),
      )
      .find(Boolean) || "TikTok Creative Studio"
  );
}

export function requestTraceJson(shot?: Shot | null) {
  return JSON.stringify(
    {
      imagePreparation: shot?.imagePreparation || null,
      officialRequests: shot?.requestTrace || [],
    },
    null,
    2,
  );
}

export function shuffledPublisherMusic(items: any[]) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const randomIndex = Math.floor(Math.random() * (index + 1));
    [result[index], result[randomIndex]] = [result[randomIndex], result[index]];
  }
  return result;
}

export function publisherLivePhotoPath(item: any) {
  return String(
    item?.subtitleVideoPath ||
      item?.livePhotoVideoPath ||
      item?.previewVideoPath ||
      item?.motionVideoPath ||
      "",
  ).trim();
}

export function publisherMusicUrl(item: any) {
  return String(
    item?.play_url ||
      item?.play_uri ||
      item?.playUrl ||
      item?.preview_url ||
      item?.preview_uri ||
      item?.previewUrl ||
      item?.audio_url ||
      item?.audio_uri ||
      item?.audioUrl ||
      item?.music_url ||
      item?.music_uri ||
      item?.musicUrl ||
      item?.stream_url ||
      item?.stream_uri ||
      item?.streamUrl ||
      item?.url ||
      "",
  ).trim();
}
