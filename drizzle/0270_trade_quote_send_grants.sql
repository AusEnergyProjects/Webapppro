CREATE TABLE trade_quote_send_grants (
  id TEXT PRIMARY KEY NOT NULL,
  owner_uid TEXT NOT NULL,
  work_order_id TEXT NOT NULL,
  quote_version_id TEXT NOT NULL,
  draft_revision TEXT NOT NULL,
  document_sha256 TEXT NOT NULL CHECK(length(document_sha256) = 64),
  assignee_id TEXT NOT NULL,
  assignee_uid TEXT NOT NULL,
  assignee_revision TEXT NOT NULL,
  authorised_by TEXT NOT NULL,
  authoriser_uid TEXT NOT NULL,
  authorised_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT NOT NULL DEFAULT '',
  revoked_by TEXT NOT NULL DEFAULT '',
  used_at TEXT NOT NULL DEFAULT '',
  used_by TEXT NOT NULL DEFAULT '',
  delivery_id TEXT NOT NULL DEFAULT '',
  CHECK(assignee_id <> authorised_by AND expires_at > authorised_at),
  CHECK(used_at = '' OR revoked_at = '')
);
--> statement-breakpoint
CREATE UNIQUE INDEX trade_quote_send_grants_open
  ON trade_quote_send_grants(owner_uid, work_order_id) WHERE revoked_at = '' AND used_at = '';
