CREATE TABLE review_access_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  name TEXT NOT NULL DEFAULT '审阅成员' CHECK (length(name) BETWEEN 1 AND 80),
  role TEXT NOT NULL CHECK (role IN ('reviewer', 'viewer')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revoked_at TEXT,
  last_operation_id TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX review_access_links_active_id ON review_access_links(id) WHERE revoked_at IS NULL;
--> statement-breakpoint
CREATE TABLE review_link_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  link_id INTEGER NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('create', 'update', 'rotate', 'revoke')),
  actor_id TEXT NOT NULL,
  record_version INTEGER NOT NULL,
  operation_id TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX review_link_audit_link ON review_link_audit(link_id, id);
