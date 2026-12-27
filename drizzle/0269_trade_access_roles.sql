CREATE TABLE trade_access_roles (
  owner_uid TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 60),
  permissions_json TEXT NOT NULL CHECK(json_valid(permissions_json) AND json_type(permissions_json) = 'object'),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision >= 1),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(owner_uid, id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX trade_access_roles_name_idx ON trade_access_roles(owner_uid, lower(name));
