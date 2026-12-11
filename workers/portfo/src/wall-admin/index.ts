import type { Env } from "../env";
import { handleAuth, limit, requireSession } from "./auth";
import { publishDraft, readDraft, resetDraft, saveDraft } from "./draft";
import { json, reply, RequestError, sha256, uuidPattern } from "./http";
import { createVideoTicket, privateMedia, storeImage } from "./media";
import {
  appendSharedItems,
  createShare,
  listShares,
  readSharedWall,
  requireActiveShare,
  revokeShare,
  saveSharedWall,
  shareTokenDigest,
  validateShare,
} from "./shares";
import { decide, listSubmissions, submissionReceipt, submit } from "./submissions";

const prefix = "/internal/wall-admin";

export async function handleWallAdmin(request: Request, url: URL, env: Env) {
  const key = env.WALL_ADMIN_SERVICE_KEY;
  if (!key) return reply({ error: "The owner service is unavailable." }, 503);
  const supplied = request.headers.get("X-Wall-Service") ?? "";
  const [expected, received] = await Promise.all([sha256(key), sha256(supplied)]);
  if (!supplied || !crypto.subtle.timingSafeEqual(expected, received))
    return reply({ error: "Service authorization required." }, 403);
  const pathname = url.pathname.slice(prefix.length);
  const path = `${request.method} ${pathname}`;
  const token = request.headers.get("X-Wall-Session") ?? "";
  try {
    const auth = await handleAuth(request, env.DB, path, token);
    if (auth) return auth;
    if (path.startsWith("POST /limit/")) {
      const action = pathname.slice("/limit/".length);
      if (action === "change-password") await requireSession(env.DB, token);
      return await limit(env.DB, request, action, key);
    }
    if (path === "POST /submission-receipt") {
      const { id, fingerprint } = await json(request);
      return await submissionReceipt(env.DB, id, fingerprint);
    }
    if (path === "POST /submissions") return await submit(env, await request.formData());

    if (pathname.startsWith("/share/")) {
      const shareDigest = shareTokenDigest(request);
      switch (path) {
        case "GET /share/validate":
          return await validateShare(env.DB, shareDigest);
        case "GET /share/wall":
          return await readSharedWall(env.DB, shareDigest);
        case "POST /share/media": {
          const share = await requireActiveShare(env.DB, shareDigest);
          return reply(await storeImage(env, await request.formData(), false, share.id));
        }
        case "POST /share/video-ticket": {
          const share = await requireActiveShare(env.DB, shareDigest);
          return reply(await createVideoTicket(env, await request.formData(), false, share.id));
        }
        case "POST /share/items":
          return await appendSharedItems(env, shareDigest, await json(request));
        case "PUT /share/wall":
          return await saveSharedWall(env, shareDigest, await json(request));
      }
      return reply({ error: "Route not found." }, 404);
    }

    await requireSession(env.DB, token);
    switch (path) {
      case "GET /draft":
        return reply(await readDraft(env.DB));
      case "PUT /draft": {
        const { version, items } = await json(request);
        return await saveDraft(env.DB, version, items);
      }
      case "POST /publish": {
        const { version, baseRevision } = await json(request);
        return await publishDraft(env, version, baseRevision);
      }
      case "POST /reset": {
        const { version, activeRevision } = await json(request);
        return await resetDraft(env.DB, version, activeRevision);
      }
      case "POST /media":
        return reply(await storeImage(env, await request.formData(), true));
      case "POST /media/video-ticket":
        return reply(await createVideoTicket(env, await request.formData(), true));
      case "GET /submissions":
        return await listSubmissions(env.DB, url.searchParams);
      case "GET /shares":
        return await listShares(env.DB);
      case "POST /shares":
        return await createShare(env.DB, await json(request));
    }
    const revokeId = /^POST \/shares\/([^/]+)\/revoke$/.exec(path)?.[1];
    if (revokeId && uuidPattern.test(revokeId)) return await revokeShare(env.DB, revokeId);
    const media = /^GET \/media\/([a-f0-9]{64})\/(thumbnail|detail|poster|video)$/.exec(path);
    if (media?.[1] && media[2]) return await privateMedia(env, request, media[1], media[2]);
    const review = /^POST \/submissions\/([^/]+)\/decision$/.exec(path)?.[1];
    if (review && uuidPattern.test(review))
      return await decide(env.DB, review, await json(request));
    return reply({ error: "Route not found." }, 404);
  } catch (error) {
    if (error instanceof RequestError) return reply({ error: error.message }, error.status);
    // Avoid logging upstream errors that can contain request-bound values.
    console.error("[wall-admin] private request failed", request.method, pathname.split("/")[1]);
    return reply({ error: "The wall service is temporarily unavailable. Please retry." }, 503);
  }
}
