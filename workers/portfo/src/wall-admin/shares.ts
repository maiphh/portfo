import type { Env } from "../env";
import { requireEligibleMedia, validateDraft, verifyMediaObjectsInR2, type Item } from "./draft";
import { digest, mediaPattern, reply, RequestError, uuidPattern } from "./http";

export interface ShareInfo {
  id: string;
  label: string;
  permission: "edit" | "upload";
  folderId: string;
  createdAt: number;
  expiresAt: number | null;
}

interface ShareRow extends ShareInfo {
  revokedAt: number | null;
  lastUsedAt: number | null;
  useCount: number;
}

interface ContributorRow {
  shareId: string;
  name: string;
  firstSeenAt: number;
  lastSeenAt: number;
  uploads: number;
}

export function shareTokenDigest(request: Request): string {
  const token = request.headers.get("X-Wall-Share") ?? "";
  if (!mediaPattern.test(token)) {
    throw new RequestError(401, "Share authorization required.");
  }
  return token;
}

export async function requireActiveShare(db: D1Database, tokenDigest: string): Promise<ShareInfo> {
  const row = await db
    .prepare(
      `SELECT id, label, permission, folder_id AS folderId, created_at AS createdAt,
              expires_at AS expiresAt, revoked_at AS revokedAt
       FROM wall_share_links WHERE token_digest = ?`,
    )
    .bind(tokenDigest)
    .first<ShareRow>();
  if (!row) throw new RequestError(404, "Share link not found.");
  if (row.revokedAt !== null) throw new RequestError(410, "This share link was revoked.");
  const now = Math.floor(Date.now() / 1000);
  if (row.expiresAt !== null && row.expiresAt <= now) {
    throw new RequestError(410, "This share link has expired.");
  }
  return {
    id: row.id,
    label: row.label,
    permission: row.permission,
    folderId: row.folderId,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
  };
}

async function readLiveWall(db: D1Database): Promise<{ revision: string | null; items: Item[] }> {
  const row = await db
    .prepare(
      `SELECT revisions.id AS revision, revisions.items_json AS itemsJson
       FROM wall_active AS active
       JOIN wall_revisions AS revisions ON revisions.id = active.revision_id
       WHERE active.singleton = 1`,
    )
    .first<{ revision: string; itemsJson: string }>();
  return row
    ? { revision: row.revision, items: JSON.parse(row.itemsJson) as Item[] }
    : { revision: null, items: [] };
}

export async function listShares(db: D1Database) {
  const [{ results: shareRows }, { results: contributorRows }] = await Promise.all([
    db
      .prepare(
        `SELECT id, label, permission, folder_id AS folderId, created_at AS createdAt,
                expires_at AS expiresAt, revoked_at AS revokedAt,
                last_used_at AS lastUsedAt, use_count AS useCount
         FROM wall_share_links
         ORDER BY created_at DESC, rowid DESC
         LIMIT 100`,
      )
      .all<ShareRow>(),
    db
      .prepare(
        `SELECT share_id AS shareId, name, first_seen_at AS firstSeenAt,
                last_seen_at AS lastSeenAt, uploads
         FROM wall_share_contributors
         ORDER BY last_seen_at DESC`,
      )
      .all<ContributorRow>(),
  ]);

  const byShare = new Map<string, Omit<ContributorRow, "shareId">[]>();
  for (const row of contributorRows) {
    const list = byShare.get(row.shareId) ?? [];
    list.push({
      name: row.name,
      firstSeenAt: row.firstSeenAt,
      lastSeenAt: row.lastSeenAt,
      uploads: row.uploads,
    });
    byShare.set(row.shareId, list);
  }

  return reply({
    shares: shareRows.map((row) => ({
      ...row,
      contributors: byShare.get(row.id) ?? [],
    })),
  });
}

function generateShareToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export async function createShare(db: D1Database, body: Record<string, unknown>) {
  const label = typeof body.label === "string" ? body.label.trim() : "";
  if (label.length > 100) {
    throw new RequestError(422, "Label must be 100 characters or fewer.");
  }
  const permission = body.permission === undefined ? "edit" : body.permission;
  if (permission !== "edit" && permission !== "upload") {
    throw new RequestError(422, "Choose edit or upload permission.");
  }
  const folderId = body.folderId === undefined ? "root" : body.folderId;
  if (
    typeof folderId !== "string" ||
    (folderId !== "root" && !/^[A-Za-z0-9_-]{1,100}$/.test(folderId))
  ) {
    throw new RequestError(422, "Choose a valid folder.");
  }
  if (folderId !== "root") {
    const [live, draft] = await Promise.all([
      readLiveWall(db),
      db
        .prepare("SELECT items_json AS itemsJson FROM wall_draft WHERE singleton = 1")
        .first<{ itemsJson: string }>(),
    ]);
    const hasInLive = live.items.some((item) => item.id === folderId && item.kind === "folder");
    const draftItems = draft ? (JSON.parse(draft.itemsJson) as Item[]) : [];
    const hasInDraft = draftItems.some((item) => item.id === folderId && item.kind === "folder");
    if (!hasInLive && !hasInDraft) {
      throw new RequestError(422, "Choose an existing folder.");
    }
  }

  let expiresAt: number | null = null;
  if (
    body.expiresInHours !== undefined &&
    body.expiresInHours !== null &&
    body.expiresInHours !== ""
  ) {
    const hours = Number(body.expiresInHours);
    if (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 365) {
      throw new RequestError(422, "Choose an expiry between 1 hour and 1 year.");
    }
    expiresAt = Math.floor(Date.now() / 1000) + Math.round(hours * 3600);
  }

  const id = crypto.randomUUID();
  const token = generateShareToken();
  const tokenDigest = await digest(token);
  const row = await db
    .prepare(
      `INSERT INTO wall_share_links (id, token_digest, label, permission, folder_id, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)
       RETURNING id, label, permission, folder_id AS folderId, created_at AS createdAt, expires_at AS expiresAt`,
    )
    .bind(id, tokenDigest, label, permission, folderId, expiresAt)
    .first<ShareInfo>();

  if (!row) throw new Error("Failed to create share link");
  return reply({ ...row, token }, 201);
}

export async function revokeShare(db: D1Database, id: string) {
  if (!uuidPattern.test(id)) throw new RequestError(404, "Share link not found.");
  const row = await db
    .prepare(
      `UPDATE wall_share_links
       SET revoked_at = COALESCE(revoked_at, unixepoch())
       WHERE id = ?
       RETURNING id, revoked_at AS revokedAt`,
    )
    .bind(id)
    .first<{ id: string; revokedAt: number }>();
  if (!row) throw new RequestError(404, "Share link not found.");
  return reply(row);
}

export async function validateShare(db: D1Database, tokenDigest: string) {
  const share = await requireActiveShare(db, tokenDigest);
  return reply(share);
}

export async function readSharedWall(db: D1Database, tokenDigest: string) {
  const share = await requireActiveShare(db, tokenDigest);
  const wall = await readLiveWall(db);
  return reply({ share, ...wall });
}

function subtreeIds(items: Item[], rootId: string): Set<string> {
  const ids = new Set([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const item of items) {
      if (ids.has(item.parent) && !ids.has(item.id)) {
        ids.add(item.id);
        changed = true;
      }
    }
  }
  return ids;
}

function sameItem(a: Item, b: Item) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function assertShareScope(share: ShareInfo, currentItems: Item[], nextItems: Item[]) {
  const currentMap = new Map(currentItems.map((item) => [item.id, item]));
  const nextMap = new Map(nextItems.map((item) => [item.id, item]));

  if (share.folderId !== "root") {
    const scopeFolder = currentMap.get(share.folderId);
    if (scopeFolder) {
      const nextScope = nextMap.get(share.folderId);
      if (!nextScope || !sameItem(scopeFolder, nextScope)) {
        throw new RequestError(403, "This share link cannot modify its root folder.");
      }
    }
    const currentAllowed = subtreeIds(currentItems, share.folderId);
    const nextAllowed = subtreeIds(nextItems, share.folderId);
    for (const item of currentItems) {
      if (!currentAllowed.has(item.id) || item.id === share.folderId) {
        const nextItem = nextMap.get(item.id);
        if (!nextItem || !sameItem(item, nextItem)) {
          throw new RequestError(
            403,
            "This share link only allows changes inside its assigned folder.",
          );
        }
      }
    }
    for (const item of nextItems) {
      const existing = currentMap.get(item.id);
      if (!existing || !sameItem(existing, item)) {
        if (!nextAllowed.has(item.id) || item.id === share.folderId) {
          throw new RequestError(
            403,
            "This share link only allows changes inside its assigned folder.",
          );
        }
      }
    }
  }

  if (share.permission === "upload") {
    for (const item of currentItems) {
      if (item.shareId !== share.id) {
        const nextItem = nextMap.get(item.id);
        if (!nextItem || !sameItem(item, nextItem)) {
          throw new RequestError(
            403,
            "This share link only allows editing items uploaded through it.",
          );
        }
      }
    }
    for (const item of nextItems) {
      if (!currentMap.has(item.id) && item.shareId !== share.id) {
        throw new RequestError(403, "New items must belong to this share link.");
      }
    }
  }
}

function commitLiveWallStatements(
  db: D1Database,
  shareId: string,
  contributorName: string,
  baseRevision: string | null,
  nextRevision: string,
  serialized: string,
  uploadDelta: number,
) {
  return [
    db
      .prepare(
        `INSERT INTO wall_revisions (id, items_json)
         SELECT ?, ?
         WHERE (SELECT revision_id FROM wall_active WHERE singleton = 1) IS ?
           AND EXISTS (
             SELECT 1 FROM wall_share_links
             WHERE id = ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > unixepoch())
           )`,
      )
      .bind(nextRevision, serialized, baseRevision, shareId),
    db
      .prepare(
        `UPDATE wall_active
         SET revision_id = ?
         WHERE singleton = 1
           AND revision_id IS ?
           AND EXISTS (SELECT 1 FROM wall_revisions WHERE id = ?)`,
      )
      .bind(nextRevision, baseRevision, nextRevision),
    db
      .prepare(
        `UPDATE wall_share_links
         SET last_used_at = unixepoch(), use_count = use_count + ?
         WHERE id = ?
           AND EXISTS (SELECT 1 FROM wall_active WHERE singleton = 1 AND revision_id = ?)`,
      )
      .bind(Math.max(1, uploadDelta), shareId, nextRevision),
    db
      .prepare(
        `INSERT INTO wall_share_contributors (share_id, name, first_seen_at, last_seen_at, uploads)
         SELECT ?, ?, unixepoch(), unixepoch(), ?
         WHERE EXISTS (SELECT 1 FROM wall_active WHERE singleton = 1 AND revision_id = ?)
         ON CONFLICT (share_id, name) DO UPDATE SET
           last_seen_at = unixepoch(),
           uploads = uploads + excluded.uploads`,
      )
      .bind(shareId, contributorName, uploadDelta, nextRevision),
  ];
}

function parseContributorName(value: unknown): string {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name || name.length > 100) {
    throw new RequestError(422, "Enter your name (up to 100 characters).");
  }
  return name;
}

export async function appendSharedItems(
  env: Env,
  tokenDigest: string,
  body: Record<string, unknown>,
) {
  const contributorName = parseContributorName(body.contributorName);
  const rawNew = body.newItems;
  if (!Array.isArray(rawNew) || rawNew.length < 1 || rawNew.length > 120) {
    throw new RequestError(422, "Add between 1 and 120 items at a time.");
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    const share = await requireActiveShare(env.DB, tokenDigest);
    const live = await readLiveWall(env.DB);
    const existingIds = new Set(live.items.map((item) => item.id));
    const countsByParent = new Map<string, number>();
    for (const item of live.items) {
      countsByParent.set(item.parent, (countsByParent.get(item.parent) ?? 0) + 1);
    }

    const stamped: Item[] = [];
    for (const entry of rawNew) {
      if (!entry || typeof entry !== "object") {
        throw new RequestError(422, "Check item fields.");
      }
      const candidate = { ...(entry as Record<string, unknown>) };
      let id =
        typeof candidate.id === "string" &&
        /^[A-Za-z0-9_-]{1,100}$/.test(candidate.id) &&
        candidate.id !== "root"
          ? candidate.id
          : `s${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
      while (existingIds.has(id)) {
        id = `s${Date.now()}${Math.random().toString(36).slice(2, 7)}`;
      }
      existingIds.add(id);

      const parent =
        typeof candidate.parent === "string" && candidate.parent
          ? candidate.parent
          : share.folderId;
      let x = typeof candidate.x === "number" ? candidate.x : Number.NaN;
      let y = typeof candidate.y === "number" ? candidate.y : Number.NaN;
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        const slot = countsByParent.get(parent) ?? 0;
        countsByParent.set(parent, slot + 1);
        x = (slot % 4) * 200;
        y = Math.floor(slot / 4) * 220;
      }

      stamped.push({
        ...(candidate as unknown as Item),
        id,
        parent,
        x,
        y,
        addedBy: contributorName,
        shareId: share.id,
      });
    }

    const validated = await validateDraft([...live.items, ...stamped]);
    assertShareScope(share, live.items, validated.items);
    await requireEligibleMedia(env.DB, validated.media);
    await verifyMediaObjectsInR2(env.WALL_MEDIA, validated.photos, validated.videos);

    const nextRevision = crypto.randomUUID();
    const mediaUploads = stamped.filter(
      (item) => item.kind === "photo" || item.kind === "video",
    ).length;
    const [inserted, activated] = await env.DB.batch(
      commitLiveWallStatements(
        env.DB,
        share.id,
        contributorName,
        live.revision,
        nextRevision,
        validated.serialized,
        mediaUploads,
      ),
    );
    if (inserted?.meta.changes && activated?.meta.changes) {
      return reply({
        revision: nextRevision,
        items: validated.items,
        added: stamped.map((item) => item.id),
      });
    }
  }

  const latest = await readLiveWall(env.DB);
  return reply(
    {
      error: "The wall was updated concurrently. Please try again.",
      revision: latest.revision,
      items: latest.items,
    },
    409,
  );
}

export async function saveSharedWall(env: Env, tokenDigest: string, body: Record<string, unknown>) {
  const share = await requireActiveShare(env.DB, tokenDigest);
  const contributorName = parseContributorName(body.contributorName);
  const baseRevision = body.baseRevision;
  if (!(baseRevision === null || typeof baseRevision === "string")) {
    throw new RequestError(400, "Expected base revision.");
  }

  const live = await readLiveWall(env.DB);
  if (live.revision !== baseRevision) {
    return reply(
      {
        error: "The wall was updated by someone else. Reload to continue.",
        revision: live.revision,
        items: live.items,
      },
      409,
    );
  }

  const validated = await validateDraft(body.items);
  assertShareScope(share, live.items, validated.items);
  await requireEligibleMedia(env.DB, validated.media);
  await verifyMediaObjectsInR2(env.WALL_MEDIA, validated.photos, validated.videos);

  const currentIds = new Set(live.items.map((item) => item.id));
  const uploadDelta = validated.items.filter(
    (item) => !currentIds.has(item.id) && (item.kind === "photo" || item.kind === "video"),
  ).length;

  const nextRevision = crypto.randomUUID();
  const [inserted, activated] = await env.DB.batch(
    commitLiveWallStatements(
      env.DB,
      share.id,
      contributorName,
      baseRevision,
      nextRevision,
      validated.serialized,
      uploadDelta,
    ),
  );
  if (inserted?.meta.changes && activated?.meta.changes) {
    return reply({ revision: nextRevision, items: validated.items });
  }

  await requireActiveShare(env.DB, tokenDigest);
  const latest = await readLiveWall(env.DB);
  return reply(
    {
      error: "The wall was updated by someone else. Reload to continue.",
      revision: latest.revision,
      items: latest.items,
    },
    409,
  );
}
