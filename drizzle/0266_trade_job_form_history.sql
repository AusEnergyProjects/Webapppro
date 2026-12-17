CREATE TABLE trade_job_form_removals (
  owner_uid TEXT NOT NULL,
  work_order_id TEXT NOT NULL,
  form_key TEXT NOT NULL,
  actor_uid TEXT NOT NULL,
  removed_at TEXT NOT NULL,
  PRIMARY KEY (owner_uid, work_order_id, form_key)
);
--> statement-breakpoint
CREATE TABLE trade_job_form_revisions (
  owner_uid TEXT NOT NULL,
  work_order_id TEXT NOT NULL,
  form_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  answers TEXT NOT NULL CHECK (json_valid(answers) AND json_type(answers) = 'object'),
  actor_uid TEXT NOT NULL,
  completed_at TEXT NOT NULL,
  PRIMARY KEY (owner_uid, work_order_id, form_id, revision)
);
