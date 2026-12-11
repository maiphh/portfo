import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import migration from "../migrations/0002_personal_wall.sql?raw";
import adminMigration from "../migrations/0003_wall_admin.sql?raw";
import folderHintMigration from "../migrations/0004_wall_submission_folder.sql?raw";
import visitorNameMigration from "../migrations/0005_wall_visitor_name.sql?raw";
import shareVideoMigration from "../migrations/0007_wall_share_and_video.sql?raw";
import { handle } from "../src/index";
import { digest as sha256Hex } from "../src/wall-admin/http";
import { env } from "./env";

const key = "local-wall-admin-test-key";
const sessionToken = "a".repeat(64);
const hash = (char: string) => `scrypt-v1$${char.repeat(32)}$${char.repeat(128)}`;
const thumbnail = new File(["thumbnail"], "thumbnail.webp", { type: "image/webp" });
const detail = new File(["detail"], "detail.webp", { type: "image/webp" });
const poster = new File(["poster"], "poster.webp", { type: "image/webp" });

// Minimal valid MP4 header (`ftypisom`) + payload bytes for magic-byte and Range tests.
const mp4Bytes = new Uint8Array([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
  0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31,
]);
// Minimal valid WebM EBML header (`0x1a 0x45 0xdf 0xa3`).
const webmBytes = new Uint8Array([
  0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81,
]);

beforeAll(async () => {
  const [tables, trigger] = migration.split(/(?=CREATE TRIGGER)/);
  if (!tables || !trigger) throw new Error("Missing wall schema");
  await env.DB.batch(
    `${tables}\n${adminMigration}`
      .split(";")
      .filter((sql) => sql.trim())
      .map((sql) => env.DB.prepare(sql.trim())),
  );
  await env.DB.prepare(trigger.trim()).run();
  await env.DB.prepare(folderHintMigration.trim()).run();
  await env.DB.prepare(visitorNameMigration.trim()).run();
  const [shareTables, shareTrigger] = shareVideoMigration.split(/(?=DROP TRIGGER)/);
  if (!shareTables || !shareTrigger) throw new Error("Missing share/video schema");
  await env.DB.batch(
    shareTables
      .split(";")
      .filter((sql) => sql.trim())
      .map((sql) => env.DB.prepare(sql.trim())),
  );
  const [dropTrigger, createTrigger] = shareTrigger.split(/(?=CREATE TRIGGER)/);
  if (dropTrigger?.trim()) await env.DB.prepare(dropTrigger.trim()).run();
  if (createTrigger?.trim()) await env.DB.prepare(createTrigger.trim()).run();
});

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("UPDATE wall_active SET revision_id = NULL"),
    ...[
      "wall_video_tickets",
      "wall_share_contributors",
      "wall_share_links",
      "wall_submissions",
      "wall_uploads",
      "wall_publish_receipts",
      "wall_draft",
      "wall_revisions",
      "admin_sessions",
      "admin_credentials",
      "wall_admin_limits",
    ].map((table) => env.DB.prepare(`DELETE FROM ${table}`)),
  ]);
  const objects = await env.WALL_MEDIA.list();
  if (objects.objects.length) await env.WALL_MEDIA.delete(objects.objects.map((item) => item.key));
});

async function request(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await handle(
    new Request(new URL(path, "https://worker.test"), init),
    { ...env, WALL_ADMIN_SERVICE_KEY: key },
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

function internal(
  path: string,
  method = "GET",
  payload?: FormData | Record<string, unknown>,
  extraHeaders: Record<string, string> = {},
) {
  const headers = new Headers({
    "X-Wall-Service": key,
    "X-Wall-Session": sessionToken,
    ...extraHeaders,
  });
  if (payload && !(payload instanceof FormData)) headers.set("Content-Type", "application/json");
  return request(`/internal/wall-admin${path}`, {
    method,
    headers,
    body: payload instanceof FormData ? payload : payload && JSON.stringify(payload),
  });
}

async function shareCall(
  path: string,
  shareToken: string,
  method = "GET",
  payload?: FormData | Record<string, unknown>,
) {
  const tokenDigest = await sha256Hex(shareToken);
  return internal(path, method, payload, {
    "X-Wall-Session": "",
    "X-Wall-Share": tokenDigest,
  });
}

async function signIn() {
  expect((await internal("/credential", "POST", { hash: hash("a") })).status).toBe(200);
  expect((await internal("/session", "POST", { digest: sessionToken, version: 1 })).status).toBe(
    200,
  );
}

describe("wall share links and video support", () => {
  it("creates, lists, validates, and revokes share links without leaking raw tokens", async () => {
    await signIn();
    const createRes = await internal("/shares", "POST", {
      label: "Trip album",
      permission: "edit",
      folderId: "root",
      expiresInHours: 24,
    });
    expect(createRes.status).toBe(201);
    const created = await createRes.json<{
      id: string;
      token: string;
      label: string;
      permission: string;
      folderId: string;
    }>();
    expect(created.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(created.label).toBe("Trip album");

    const listRes = await internal("/shares");
    expect(listRes.status).toBe(200);
    const listed = await listRes.json<{ shares: Array<Record<string, unknown>> }>();
    expect(listed.shares).toHaveLength(1);
    expect(listed.shares[0]?.token).toBeUndefined();
    expect(listed.shares[0]?.token_digest).toBeUndefined();

    expect((await shareCall("/share/validate", created.token)).status).toBe(200);

    const revokeRes = await internal(`/shares/${created.id}/revoke`, "POST");
    expect(revokeRes.status).toBe(200);
    expect((await shareCall("/share/validate", created.token)).status).toBe(410);
  });

  it("uploads videos via single-use tickets, validates magic bytes, streams ranges, and appends directly to live wall", async () => {
    await signIn();
    const created = await (
      await internal("/shares", "POST", { label: "Friends", permission: "edit" })
    ).json<{ id: string; token: string }>();

    // Issue video ticket through share link
    const ticketForm = new FormData();
    ticketForm.set("contentType", "video/mp4");
    ticketForm.set("size", String(mp4Bytes.byteLength));
    ticketForm.set("poster", poster);
    const ticketRes = await shareCall("/share/video-ticket", created.token, "POST", ticketForm);
    expect(ticketRes.status).toBe(200);
    const ticket = await ticketRes.json<{
      ticket: string;
      mediaId: string;
      hasPoster: boolean;
      uploadPath: string;
    }>();
    expect(ticket.hasPoster).toBe(true);

    // Invalid magic bytes rejected
    const badTicketForm = new FormData();
    badTicketForm.set("contentType", "video/webm");
    badTicketForm.set("size", "12");
    const badTicket = await (
      await shareCall("/share/video-ticket", created.token, "POST", badTicketForm)
    ).json<{ uploadPath: string }>();
    const badUpload = await request(badTicket.uploadPath, {
      method: "PUT",
      headers: { "Content-Type": "video/webm", "Content-Length": "12" },
      body: new Uint8Array(12),
    });
    expect(badUpload.status).toBe(422);

    // Valid MP4 upload succeeds once, then ticket cannot be reused
    const uploadRes = await request(ticket.uploadPath, {
      method: "PUT",
      headers: {
        "Content-Type": "video/mp4",
        "Content-Length": String(mp4Bytes.byteLength),
      },
      body: mp4Bytes,
    });
    expect(uploadRes.status).toBe(200);
    const reuseRes = await request(ticket.uploadPath, {
      method: "PUT",
      headers: { "Content-Type": "video/mp4", "Content-Length": String(mp4Bytes.byteLength) },
      body: mp4Bytes,
    });
    expect(reuseRes.status).toBe(401);

    // Also upload WebM video as owner
    const webmTicketForm = new FormData();
    webmTicketForm.set("contentType", "video/webm");
    webmTicketForm.set("size", String(webmBytes.byteLength));
    const webmTicket = await (
      await internal("/media/video-ticket", "POST", webmTicketForm)
    ).json<{ mediaId: string; uploadPath: string }>();
    expect(
      (
        await request(webmTicket.uploadPath, {
          method: "PUT",
          headers: { "Content-Type": "video/webm", "Content-Length": String(webmBytes.byteLength) },
          body: webmBytes,
        })
      ).status,
    ).toBe(200);

    // Share user uploads photo and appends photo + video directly to live wall without owner verification
    const photoId = "d".repeat(64);
    const photoForm = new FormData();
    photoForm.set("mediaId", photoId);
    photoForm.set("width", "120");
    photoForm.set("height", "90");
    photoForm.set("thumbnail", thumbnail);
    photoForm.set("detail", detail);
    expect((await shareCall("/share/media", created.token, "POST", photoForm)).status).toBe(200);

    const appendRes = await shareCall("/share/items", created.token, "POST", {
      contributorName: "Mina",
      newItems: [
        {
          kind: "video",
          title: "Sunset clip",
          parent: "root",
          mediaId: ticket.mediaId,
          mimeType: "video/mp4",
          hasPoster: true,
          duration: 12.5,
          width: 1280,
          height: 720,
          text: "At the beach",
        },
        {
          kind: "photo",
          title: "Snapshot",
          parent: "root",
          mediaId: photoId,
          width: 120,
          height: 90,
          text: "Nice day",
        },
      ],
    });
    expect(appendRes.status).toBe(200);

    // Public wall immediately reflects both items and streams video + Range + poster
    const publicWall = await (
      await request("/wall")
    ).json<{
      revision: string;
      items: Array<{ id: string; kind: string; addedBy?: string; mediaId?: string }>;
    }>();
    expect(publicWall.items).toHaveLength(2);
    expect(publicWall.items.map((i) => i.addedBy)).toEqual(["Mina", "Mina"]);

    const fullVideo = await request(`/wall/media/${ticket.mediaId}/video`);
    expect(fullVideo.status).toBe(200);
    expect(fullVideo.headers.get("Content-Type")).toBe("video/mp4");
    expect(fullVideo.headers.get("Accept-Ranges")).toBe("bytes");
    expect(new Uint8Array(await fullVideo.arrayBuffer())).toEqual(mp4Bytes);

    const partialVideo = await request(`/wall/media/${ticket.mediaId}/video`, {
      headers: { Range: "bytes=4-11" },
    });
    expect(partialVideo.status).toBe(206);
    expect(partialVideo.headers.get("Content-Range")).toBe(`bytes 4-11/${mp4Bytes.byteLength}`);
    expect(new Uint8Array(await partialVideo.arrayBuffer())).toEqual(mp4Bytes.slice(4, 12));

    const badRange = await request(`/wall/media/${ticket.mediaId}/video`, {
      headers: { Range: "bytes=999-1000" },
    });
    expect(badRange.status).toBe(416);

    const posterRes = await request(`/wall/media/${ticket.mediaId}/poster`);
    expect(posterRes.status).toBe(200);
    expect(posterRes.headers.get("Content-Type")).toBe("image/webp");

    // Clean owner draft automatically syncs to the live wall containing share items
    const draft = await (
      await internal("/draft")
    ).json<{ version: number; items: Array<{ title: string }> }>();
    expect(draft.items.map((i) => i.title)).toEqual(["Sunset clip", "Snapshot"]);

    // Share contributor tracking recorded
    const shares = await (
      await internal("/shares")
    ).json<{ shares: Array<{ contributors: Array<{ name: string; uploads: number }> }> }>();
    expect(shares.shares[0]?.contributors).toMatchObject([{ name: "Mina", uploads: 2 }]);

    // Unpublishing removes public access to video
    const saveEmpty = await internal("/draft", "PUT", { version: draft.version, items: [] });
    expect(saveEmpty.status).toBe(200);
    expect(
      (
        await internal("/publish", "POST", {
          version: draft.version + 1,
          baseRevision: publicWall.revision,
        })
      ).status,
    ).toBe(200);
    expect((await request(`/wall/media/${ticket.mediaId}/video`)).status).toBe(404);
  });

  it("enforces upload-only permission, folder scope, and optimistic concurrency", async () => {
    await signIn();
    const ownerFolder = {
      id: "trip-folder",
      parent: "root",
      kind: "folder",
      title: "Trip",
      x: 10,
      y: 20,
      description: "",
    };
    const ownerNote = {
      id: "owner-note",
      parent: "root",
      kind: "note",
      title: "Owner note",
      text: "Mine",
      x: 50,
      y: 60,
    };
    expect(
      (await internal("/draft", "PUT", { version: 1, items: [ownerFolder, ownerNote] })).status,
    ).toBe(200);
    const pub = await (
      await internal("/publish", "POST", { version: 2, baseRevision: null })
    ).json<{ revision: string }>();

    // Folder-scoped upload-only share
    const scopedShare = await (
      await internal("/shares", "POST", {
        label: "Trip uploads",
        permission: "upload",
        folderId: "trip-folder",
      })
    ).json<{ id: string; token: string }>();

    // Cannot add outside assigned folder
    const outsideAdd = await shareCall("/share/items", scopedShare.token, "POST", {
      contributorName: "Alex",
      newItems: [{ kind: "note", parent: "root", title: "Root note", text: "Nope" }],
    });
    expect(outsideAdd.status).toBe(403);

    // Can add inside assigned folder
    const insideAdd = await shareCall("/share/items", scopedShare.token, "POST", {
      contributorName: "Alex",
      newItems: [{ kind: "note", parent: "trip-folder", title: "Inside", text: "Yes" }],
    });
    expect(insideAdd.status).toBe(200);
    const afterAdd = await insideAdd.json<{
      revision: string;
      items: Array<Record<string, unknown>>;
    }>();
    expect(afterAdd.items).toHaveLength(3);

    // Upload-only share cannot modify owner's note
    const modifyOwner = await shareCall("/share/wall", scopedShare.token, "PUT", {
      contributorName: "Alex",
      baseRevision: afterAdd.revision,
      items: afterAdd.items.filter((item) => item.id !== "owner-note"),
    });
    expect(modifyOwner.status).toBe(403);

    // Stale baseRevision returns 409
    const staleSave = await shareCall("/share/wall", scopedShare.token, "PUT", {
      contributorName: "Alex",
      baseRevision: pub.revision,
      items: afterAdd.items,
    });
    expect(staleSave.status).toBe(409);

    // Edit permission share can edit & move items
    const editShare = await (
      await internal("/shares", "POST", { label: "Co-editor", permission: "edit" })
    ).json<{ token: string }>();
    const editedItems = afterAdd.items.map((item) =>
      item.id === "owner-note" ? { ...item, x: 300, y: 400 } : item,
    );
    const editSave = await shareCall("/share/wall", editShare.token, "PUT", {
      contributorName: "Sam",
      baseRevision: afterAdd.revision,
      items: editedItems,
    });
    expect(editSave.status).toBe(200);
  });
});
