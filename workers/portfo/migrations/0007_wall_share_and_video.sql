ALTER TABLE wall_uploads ADD COLUMN media_kind TEXT NOT NULL DEFAULT 'photo' CHECK (media_kind IN ('photo', 'video'));
ALTER TABLE wall_uploads ADD COLUMN content_type TEXT NOT NULL DEFAULT 'image/webp';
ALTER TABLE wall_uploads ADD COLUMN has_poster INTEGER NOT NULL DEFAULT 0;
ALTER TABLE wall_uploads ADD COLUMN share_id TEXT;

CREATE TABLE wall_share_links (
  id TEXT PRIMARY KEY NOT NULL,
  token_digest TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL DEFAULT '',
  permission TEXT NOT NULL DEFAULT 'edit' CHECK (permission IN ('edit', 'upload')),
  folder_id TEXT NOT NULL DEFAULT 'root',
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  expires_at INTEGER,
  revoked_at INTEGER,
  last_used_at INTEGER,
  use_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX wall_share_links_active ON wall_share_links (revoked_at, created_at DESC);

CREATE TABLE wall_share_contributors (
  share_id TEXT NOT NULL REFERENCES wall_share_links (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  first_seen_at INTEGER NOT NULL DEFAULT (unixepoch()),
  last_seen_at INTEGER NOT NULL DEFAULT (unixepoch()),
  uploads INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (share_id, name)
);

CREATE TABLE wall_video_tickets (
  token_digest TEXT PRIMARY KEY NOT NULL,
  media_id TEXT NOT NULL,
  content_type TEXT NOT NULL CHECK (content_type IN ('video/mp4', 'video/webm', 'video/quicktime')),
  max_bytes INTEGER NOT NULL CHECK (max_bytes > 0 AND max_bytes <= 50000000),
  owner_uploaded INTEGER NOT NULL CHECK (owner_uploaded IN (0, 1)),
  has_poster INTEGER NOT NULL DEFAULT 0 CHECK (has_poster IN (0, 1)),
  share_id TEXT REFERENCES wall_share_links (id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE INDEX wall_video_tickets_expiry ON wall_video_tickets (expires_at);

DROP TRIGGER IF EXISTS wall_index_revision_media;
CREATE TRIGGER wall_index_revision_media
AFTER INSERT ON wall_revisions
BEGIN
  INSERT INTO wall_revision_media (revision_id, media_id)
  SELECT DISTINCT NEW.id, json_extract(value, '$.mediaId')
  FROM json_each(NEW.items_json)
  WHERE json_extract(value, '$.kind') IN ('photo', 'video')
    AND json_extract(value, '$.mediaId') IS NOT NULL;
END;
