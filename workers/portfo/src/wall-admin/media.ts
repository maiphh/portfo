import type { Env } from "../env";
import { digest, mediaPattern, reply, RequestError } from "./http";

export interface ImageInfo {
  mediaId: string;
  width: number;
  height: number;
}

export interface VideoTicketInfo {
  ticket: string;
  mediaId: string;
  contentType: string;
  hasPoster: boolean;
  uploadPath: string;
}

export const VIDEO_CONTENT_TYPES = new Set(["video/mp4", "video/webm", "video/quicktime"]);
export const MAX_VIDEO_BYTES = 50_000_000;
const VIDEO_TICKET_SECONDS = 600;
const MAX_POSTER_BYTES = 1_000_000;

function randomHex() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function storeImage(
  env: Env,
  form: FormData,
  owner: boolean,
  shareId?: string,
): Promise<ImageInfo> {
  const mediaId = form.get("mediaId");
  const width = Number(form.get("width"));
  const height = Number(form.get("height"));
  const thumbnail = form.get("thumbnail");
  const detail = form.get("detail");
  if (
    typeof mediaId !== "string" ||
    !mediaPattern.test(mediaId) ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width * height > 40_000_000 ||
    !(thumbnail instanceof File) ||
    !(detail instanceof File) ||
    !thumbnail.size ||
    !detail.size ||
    thumbnail.size + detail.size > 17_000_000 ||
    thumbnail.type !== "image/webp" ||
    detail.type !== "image/webp"
  )
    throw new RequestError(422, "Invalid normalized photo.");
  // The service-protected gateway assigns the ID from the normalized contents.
  // Concurrent writers for an ID write identical bytes.
  await Promise.all([
    env.WALL_MEDIA.put(`wall/${mediaId}/thumbnail.webp`, await thumbnail.arrayBuffer(), {
      httpMetadata: { contentType: "image/webp" },
    }),
    env.WALL_MEDIA.put(`wall/${mediaId}/detail.webp`, await detail.arrayBuffer(), {
      httpMetadata: { contentType: "image/webp" },
    }),
  ]);
  await env.DB.prepare(
    `INSERT INTO wall_uploads (media_id, owner_uploaded, media_kind, content_type, has_poster, share_id)
     VALUES (?, ?, 'photo', 'image/webp', 0, ?)
     ON CONFLICT (media_id) DO UPDATE SET
       owner_uploaded = MAX(owner_uploaded, excluded.owner_uploaded),
       share_id = COALESCE(wall_uploads.share_id, excluded.share_id)`,
  )
    .bind(mediaId, Number(owner), shareId ?? null)
    .run();
  return { mediaId, width, height };
}

export async function serveR2Video(
  bucket: R2Bucket,
  key: string,
  request: Request,
  cacheControl: string,
): Promise<Response | null> {
  const rangeHeader = request.headers.get("Range");
  if (rangeHeader) {
    const head = await bucket.head(key);
    if (!head) return null;
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match || (!match[1] && !match[2]) || head.size === 0) {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${head.size}`, "Cache-Control": cacheControl },
      });
    }
    const rawStart = match[1];
    const rawEnd = match[2];
    let start: number;
    let end: number;
    if (rawStart && rawEnd) {
      start = Number(rawStart);
      end = Math.min(Number(rawEnd), head.size - 1);
    } else if (rawStart) {
      start = Number(rawStart);
      end = head.size - 1;
    } else {
      const suffix = Number(rawEnd);
      start = suffix === 0 ? head.size : Math.max(0, head.size - suffix);
      end = head.size - 1;
    }
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      start >= head.size ||
      start > end
    ) {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${head.size}`, "Cache-Control": cacheControl },
      });
    }
    const length = end - start + 1;
    const object = await bucket.get(key, { range: { offset: start, length } });
    if (!object) return null;
    return new Response(object.body, {
      status: 206,
      headers: {
        "Content-Type": object.httpMetadata?.contentType || "video/mp4",
        "Content-Length": String(length),
        "Content-Range": `bytes ${start}-${end}/${head.size}`,
        "Accept-Ranges": "bytes",
        "Cache-Control": cacheControl,
        "X-Content-Type-Options": "nosniff",
        ETag: object.httpEtag,
      },
    });
  }

  const object = await bucket.get(key);
  if (!object) return null;
  return new Response(object.body, {
    headers: {
      "Content-Type": object.httpMetadata?.contentType || "video/mp4",
      "Content-Length": String(object.size),
      "Accept-Ranges": "bytes",
      "Cache-Control": cacheControl,
      "X-Content-Type-Options": "nosniff",
      ETag: object.httpEtag,
    },
  });
}

export function hasValidVideoMagic(bytes: Uint8Array, contentType: string): boolean {
  if (contentType === "video/mp4" || contentType === "video/quicktime") {
    return (
      bytes.length >= 12 &&
      bytes[4] === 0x66 &&
      bytes[5] === 0x74 &&
      bytes[6] === 0x79 &&
      bytes[7] === 0x70
    );
  }
  if (contentType === "video/webm") {
    return (
      bytes.length >= 4 &&
      bytes[0] === 0x1a &&
      bytes[1] === 0x45 &&
      bytes[2] === 0xdf &&
      bytes[3] === 0xa3
    );
  }
  return false;
}

export async function createVideoTicket(
  env: Env,
  form: FormData,
  owner: boolean,
  shareId?: string,
): Promise<VideoTicketInfo> {
  const contentType = form.get("contentType");
  const size = Number(form.get("size"));
  const poster = form.get("poster");
  if (
    typeof contentType !== "string" ||
    !VIDEO_CONTENT_TYPES.has(contentType) ||
    !Number.isInteger(size) ||
    size < 1 ||
    size > MAX_VIDEO_BYTES ||
    (poster !== null &&
      (!(poster instanceof File) ||
        !poster.size ||
        poster.size > MAX_POSTER_BYTES ||
        poster.type !== "image/webp"))
  ) {
    throw new RequestError(422, "Choose an MP4, WebM, or MOV video up to 50 MB.");
  }

  const mediaId = randomHex();
  const ticket = randomHex();
  const tokenDigest = await digest(ticket);
  const hasPoster = poster instanceof File;
  if (hasPoster) {
    await env.WALL_MEDIA.put(`wall/${mediaId}/poster.webp`, await poster.arrayBuffer(), {
      httpMetadata: { contentType: "image/webp" },
    });
  }

  await env.DB.batch([
    env.DB.prepare("DELETE FROM wall_video_tickets WHERE expires_at <= unixepoch()"),
    env.DB.prepare(
      `INSERT INTO wall_video_tickets
       (token_digest, media_id, content_type, max_bytes, owner_uploaded, has_poster, share_id, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, unixepoch() + ?)`,
    ).bind(
      tokenDigest,
      mediaId,
      contentType,
      MAX_VIDEO_BYTES,
      Number(owner),
      Number(hasPoster),
      shareId ?? null,
      VIDEO_TICKET_SECONDS,
    ),
  ]);

  return {
    ticket,
    mediaId,
    contentType,
    hasPoster,
    uploadPath: `/wall/upload/${ticket}`,
  };
}

interface ConsumedTicket {
  mediaId: string;
  contentType: string;
  maxBytes: number;
  ownerUploaded: number;
  hasPoster: number;
  shareId: string | null;
}

export async function handleVideoUpload(request: Request, ticket: string, env: Env) {
  if (request.method !== "PUT") {
    return reply({ error: "Use PUT." }, 405, { Allow: "PUT" });
  }
  if (!mediaPattern.test(ticket)) {
    return reply({ error: "Upload ticket is invalid or expired." }, 401);
  }

  const tokenDigest = await digest(ticket);
  const row = await env.DB.prepare(
    `UPDATE wall_video_tickets
     SET used_at = unixepoch()
     WHERE token_digest = ?
       AND used_at IS NULL
       AND expires_at > unixepoch()
       AND (
         share_id IS NULL OR EXISTS (
           SELECT 1 FROM wall_share_links
           WHERE id = wall_video_tickets.share_id
             AND revoked_at IS NULL
             AND (expires_at IS NULL OR expires_at > unixepoch())
         )
       )
     RETURNING media_id AS mediaId, content_type AS contentType, max_bytes AS maxBytes,
               owner_uploaded AS ownerUploaded, has_poster AS hasPoster, share_id AS shareId`,
  )
    .bind(tokenDigest)
    .first<ConsumedTicket>();

  if (!row) {
    return reply({ error: "Upload ticket is invalid or expired." }, 401);
  }

  const headerLengthRaw = request.headers.get("Content-Length");
  const headerLength = headerLengthRaw !== null ? Number(headerLengthRaw) : null;
  if (headerLength !== null) {
    if (!Number.isInteger(headerLength) || headerLength < 1) {
      return reply({ error: "Invalid video upload size." }, 400);
    }
    if (headerLength > row.maxBytes) {
      return reply({ error: "Video must be 50 MB or smaller." }, 413);
    }
  }

  const reader = request.body?.getReader();
  if (!reader) {
    return reply({ error: "Video body is required." }, 400);
  }

  const headChunks: Uint8Array[] = [];
  let headBytesTotal = 0;
  let streamDone = false;
  try {
    while (headBytesTotal < 12) {
      const { value, done } = await reader.read();
      if (done) {
        streamDone = true;
        break;
      }
      if (value?.byteLength) {
        headChunks.push(value);
        headBytesTotal += value.byteLength;
        if (headBytesTotal > row.maxBytes) {
          void reader.cancel().catch(() => {});
          return reply({ error: "Video must be 50 MB or smaller." }, 413);
        }
      }
    }

    const headBuffer = new Uint8Array(headBytesTotal);
    let offset = 0;
    for (const chunk of headChunks) {
      headBuffer.set(chunk, offset);
      offset += chunk.byteLength;
    }

    if (!headBuffer.byteLength) {
      return reply({ error: "Video body is required." }, 400);
    }
    if (!hasValidVideoMagic(headBuffer, row.contentType)) {
      void reader.cancel().catch(() => {});
      return reply({ error: "Unsupported or corrupted video file." }, 422);
    }

    const key = `wall/${row.mediaId}/video`;
    if (headerLength !== null && headBuffer.byteLength <= headerLength) {
      const fixed = new FixedLengthStream(headerLength);
      const writer = fixed.writable.getWriter();
      const putPromise = env.WALL_MEDIA.put(key, fixed.readable, {
        httpMetadata: { contentType: row.contentType },
      });

      let written = 0;
      try {
        await writer.write(headBuffer);
        written += headBuffer.byteLength;
        if (!streamDone) {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            if (!value?.byteLength) continue;
            written += value.byteLength;
            if (written > headerLength || written > row.maxBytes) {
              throw new RequestError(413, "Video exceeds declared upload size.");
            }
            await writer.write(value);
          }
        }
        if (written !== headerLength) {
          throw new RequestError(400, "Incomplete video upload.");
        }
        await writer.close();
        await putPromise;
      } catch (err) {
        void reader.cancel().catch(() => {});
        void writer.abort(err).catch(() => {});
        await putPromise.catch(() => {});
        await env.WALL_MEDIA.delete(key).catch(() => {});
        if (err instanceof RequestError) return reply({ error: err.message }, err.status);
        throw err;
      }
    } else {
      const chunks: Uint8Array[] = [headBuffer];
      let total = headBuffer.byteLength;
      if (!streamDone) {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          if (!value?.byteLength) continue;
          total += value.byteLength;
          if (total > row.maxBytes) {
            void reader.cancel().catch(() => {});
            return reply({ error: "Video must be 50 MB or smaller." }, 413);
          }
          chunks.push(value);
        }
      }
      const combined = new Uint8Array(total);
      let pos = 0;
      for (const chunk of chunks) {
        combined.set(chunk, pos);
        pos += chunk.byteLength;
      }
      await env.WALL_MEDIA.put(key, combined, {
        httpMetadata: { contentType: row.contentType },
      });
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Lock already released or cancelled.
    }
  }

  await env.DB.prepare(
    `INSERT INTO wall_uploads (media_id, owner_uploaded, media_kind, content_type, has_poster, share_id)
     VALUES (?, ?, 'video', ?, ?, ?)
     ON CONFLICT (media_id) DO UPDATE SET
       owner_uploaded = MAX(owner_uploaded, excluded.owner_uploaded),
       has_poster = MAX(has_poster, excluded.has_poster),
       share_id = COALESCE(wall_uploads.share_id, excluded.share_id)`,
  )
    .bind(row.mediaId, row.ownerUploaded, row.contentType, row.hasPoster, row.shareId)
    .run();

  return reply({
    mediaId: row.mediaId,
    contentType: row.contentType,
    hasPoster: Boolean(row.hasPoster),
  });
}

export async function privateMedia(env: Env, request: Request, id: string, variant: string) {
  const known = await env.DB.prepare(
    `SELECT 1 FROM wall_uploads WHERE media_id = ?
     UNION ALL SELECT 1 FROM wall_revision_media WHERE media_id = ? LIMIT 1`,
  )
    .bind(id, id)
    .first();
  if (!known) throw new RequestError(404, "Media not found.");

  if (variant === "video") {
    const response = await serveR2Video(env.WALL_MEDIA, `wall/${id}/video`, request, "no-store");
    if (!response) throw new RequestError(404, "Video not found.");
    return response;
  }

  const object = await env.WALL_MEDIA.get(`wall/${id}/${variant}.webp`);
  if (!object) throw new RequestError(404, "Image not found.");
  return new Response(object.body, {
    headers: {
      "Content-Type": "image/webp",
      "Content-Length": String(object.size),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
