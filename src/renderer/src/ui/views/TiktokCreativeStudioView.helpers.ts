import { ut } from '@/lib/uiText'
import { localizeVersionText, publishErrorLine, publishErrorRaw } from '@/lib/publishErrorText'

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

export function publisherLocalizeLabel(item: any) {
  const info = item?.localize;
  if (!info) return "";
  return localizeVersionText(info);
}

export const libraryPageSize = 14;

export const regionCorners = ["nw", "ne", "sw", "se"] as const;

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
  if (!value) return ut('k_pub_now');
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return ut('k_pub_now');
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
  if (state === "published") return ut('k_176a2eb4eb17');
  if (state === "draft") return ut('k_0f436818c0b4');
  if (state === "cancelled") return ut('k_a5ffdc95eeb0');
  if (state === "failed") return ut('k_pub_state_failed');
  if (state === "result_unknown") return ut('k_pub_state_unknown');
  if (state === "scheduled") return ut('k_pub_state_scheduled');
  if (state === "prechecking" || state === "uploading" || state === "queued" || state === "publishing") return ut('k_pub_state_publishing');
  return ut('k_0654678dec5f');
}

export function publisherStateTone(state?: string) {
  if (state === "published") return "green";
  if (state === "failed" || state === "result_unknown") return "red";
  if (state === "scheduled" || state === "prechecking" || state === "uploading" || state === "queued" || state === "publishing") return "blue";
  if (state === "draft" || state === "cancelled") return "gray";
  return "amber";
}

export function publisherErrorText(item: any) {
  if (item?.variant?.status === "failed") return publishErrorRaw({ code: "variant_failed", message: item.variant.error });
  if (item?.localize?.status === "failed") return publishErrorRaw({ code: "localize_failed", message: item.localize.error });
  return publishErrorRaw(item?.error);
}

export function publisherFriendlyError(item: any) {
  if (item?.variant?.status === "failed") return publishErrorLine({ code: "variant_failed" });
  if (item?.localize?.status === "failed") return publishErrorLine({ code: "localize_failed" });
  return publishErrorLine(item?.error);
}

export function publisherVariantLabel(item: any) {
  const status = item?.variant?.status;
  if (status === "pending") return ut('k_pub_variant_pending');
  if (status === "rendering") return ut('k_pub_variant_rendering');
  if (status === "failed") return ut('k_pub_variant_failed');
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

/** 状态标签的颜色（km-tag） */
export function shotTone(shot: Shot): "success" | "danger" | "warning" | "info" | "neutral" {
  if (shot.status === "completed") return "success";
  if (shot.status === "failed") return "danger";
  if (shot.status === "requires_manual" || shot.remoteStatus?.startsWith("paused") || shot.awaitingStillPick) return "warning";
  return shot.remoteStatus === "queued" ? "neutral" : "info";
}

/** 卡片上的短时间：今天只写几点，别的日子带上月日 */
export function shotTime(value?: number) {
  if (!value) return "--";
  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, "0");
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return date.toDateString() === new Date().toDateString() ? time : `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${time}`;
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
