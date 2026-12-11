import { WORKER_URL, apiUrl } from "~/lib/api";
import { OwnerApiError, ownerRequest } from "./client";

export const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
export const VIDEO_TYPES = new Set(["video/mp4", "video/webm", "video/quicktime"]);
export const MAX_IMAGE_BYTES = 4_000_000;
export const MAX_VIDEO_BYTES = 50_000_000;
export const MEDIA_ACCEPT =
  "image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime,.mov,.m4v";

export function isImageFile(file: File): boolean {
  return IMAGE_TYPES.has(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name);
}

export function detectVideoMime(file: File): string | null {
  if (VIDEO_TYPES.has(file.type)) return file.type;
  if (/\.webm$/i.test(file.name)) return "video/webm";
  if (/\.mov$/i.test(file.name)) return "video/quicktime";
  if (/\.(mp4|m4v)$/i.test(file.name)) return "video/mp4";
  return null;
}

export function isVideoFile(file: File): boolean {
  return detectVideoMime(file) !== null;
}

export function isMediaFile(file: File): boolean {
  return isImageFile(file) || isVideoFile(file);
}

export function formatDuration(seconds?: number): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return "";
  const total = Math.round(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export interface VideoPreviewMetadata {
  width?: number;
  height?: number;
  duration?: number;
  poster?: Blob;
}

export function extractVideoPreview(file: File): Promise<VideoPreviewMetadata> {
  return new Promise((resolve) => {
    if (typeof document === "undefined" || typeof URL === "undefined") {
      resolve({});
      return;
    }
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;

    let finished = false;
    const result: VideoPreviewMetadata = {};
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
      resolve(result);
    };

    const timer = window.setTimeout(finish, 4000);

    const captureFrame = () => {
      try {
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        if (!vw || !vh) {
          finish();
          return;
        }
        const scale = Math.min(1, 600 / Math.max(vw, vh));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(vw * scale));
        canvas.height = Math.max(1, Math.round(vh * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          finish();
          return;
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(
          (blob) => {
            if (blob && blob.size > 0 && blob.size <= 1_800_000) {
              result.poster = blob;
            }
            finish();
          },
          "image/jpeg",
          0.82,
        );
      } catch {
        finish();
      }
    };

    video.addEventListener("loadedmetadata", () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        result.width = video.videoWidth;
        result.height = video.videoHeight;
      }
      if (Number.isFinite(video.duration) && video.duration > 0) {
        result.duration = Math.round(video.duration * 10) / 10;
      }
      const targetTime =
        Number.isFinite(video.duration) && video.duration > 0.2
          ? Math.min(0.5, video.duration / 4)
          : 0;
      try {
        video.currentTime = targetTime;
      } catch {
        captureFrame();
      }
    });

    video.addEventListener("seeked", captureFrame, { once: true });
    video.addEventListener("error", finish, { once: true });
    video.src = url;
  });
}

interface VideoTicketResponse {
  ticket: string;
  mediaId: string;
  contentType: string;
  hasPoster: boolean;
  uploadPath: string;
}

export interface UploadedVideoInfo {
  mediaId: string;
  mimeType: string;
  hasPoster: boolean;
  width?: number;
  height?: number;
  duration?: number;
}

export async function uploadVideoWithTicket(
  file: File,
  ticketUrl: string,
): Promise<UploadedVideoInfo> {
  if (!WORKER_URL) {
    throw new OwnerApiError(503, { error: "Video uploads require PUBLIC_WORKER_URL." });
  }
  const contentType = detectVideoMime(file);
  if (!contentType) {
    throw new OwnerApiError(422, {
      error: `${file.name} must be an MP4, WebM, or MOV video.`,
    });
  }
  if (!file.size || file.size > MAX_VIDEO_BYTES) {
    throw new OwnerApiError(413, {
      error: `${file.name} must be 50 MB or smaller.`,
    });
  }

  const preview = await extractVideoPreview(file);
  const ticketForm = new FormData();
  ticketForm.set("contentType", contentType);
  ticketForm.set("size", String(file.size));
  if (preview.poster) {
    ticketForm.set("poster", preview.poster, "poster.jpg");
  }

  const ticket = await ownerRequest<VideoTicketResponse>(ticketUrl, {
    method: "POST",
    body: ticketForm,
  });

  const upload = await fetch(apiUrl(ticket.uploadPath), {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: file,
  });
  if (!upload.ok) {
    const data = await upload.json().catch(() => ({}));
    throw new OwnerApiError(upload.status, data, upload.headers.get("Retry-After"));
  }

  return {
    mediaId: ticket.mediaId,
    mimeType: contentType,
    hasPoster: ticket.hasPoster,
    ...(preview.width ? { width: preview.width } : {}),
    ...(preview.height ? { height: preview.height } : {}),
    ...(preview.duration !== undefined ? { duration: preview.duration } : {}),
  };
}
