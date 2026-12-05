CREATE TABLE review_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL COLLATE NOCASE,
  user_id TEXT,
  display_name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK (role IN ('reviewer', 'viewer')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revoked_at TEXT,
  last_operation_id TEXT NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX review_members_active_email ON review_members(email) WHERE revoked_at IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX review_members_active_user ON review_members(user_id) WHERE revoked_at IS NULL AND user_id IS NOT NULL;
--> statement-breakpoint
CREATE TABLE review_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id TEXT NOT NULL,
  creation_hash TEXT NOT NULL,
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 4000),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'resolved')),
  page_key TEXT NOT NULL,
  page_label TEXT NOT NULL,
  anchor_json TEXT NOT NULL,
  context_json TEXT NOT NULL,
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  deleted_at TEXT,
  deleted_by TEXT,
  last_operation_id TEXT NOT NULL,
  UNIQUE (author_id, client_id)
);
--> statement-breakpoint
CREATE INDEX review_comments_active_id ON review_comments(id) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX review_comments_page_status ON review_comments(page_key, status, id) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE TABLE review_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('comment', 'member')),
  entity_id INTEGER NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('create', 'edit', 'status', 'delete', 'invite', 'role', 'revoke')),
  actor_id TEXT NOT NULL,
  record_version INTEGER NOT NULL,
  operation_id TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX review_audit_entity ON review_audit(entity_type, entity_id, id);
