CREATE TABLE trade_message_blocks (
  owner_uid TEXT NOT NULL,
  blocker_member_id TEXT NOT NULL,
  blocked_member_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (owner_uid, blocker_member_id, blocked_member_id),
  CHECK (blocker_member_id <> blocked_member_id)
);
--> statement-breakpoint
CREATE INDEX trade_message_blocks_reverse_idx ON trade_message_blocks(owner_uid, blocked_member_id, blocker_member_id);
--> statement-breakpoint
-- Hide shared chats from the blocker. Only direct chats close for the other person.
-- Original memberships stay intact so unblocking restores access.
CREATE VIEW trade_open_message_participants AS
SELECT p.thread_id, p.owner_uid, p.member_id, p.last_read_sequence
FROM trade_message_participants p
WHERE NOT EXISTS (
  SELECT 1 FROM trade_message_blocks b
  JOIN trade_message_participants peer ON peer.owner_uid = b.owner_uid AND peer.member_id = b.blocked_member_id
  WHERE b.owner_uid = p.owner_uid AND b.blocker_member_id = p.member_id AND peer.thread_id = p.thread_id
) AND NOT EXISTS (
  SELECT 1 FROM trade_message_blocks b
  JOIN trade_message_participants peer ON peer.owner_uid = b.owner_uid AND peer.member_id = b.blocker_member_id
  JOIN trade_message_threads t ON t.id = peer.thread_id AND t.owner_uid = peer.owner_uid AND t.kind = 'dm'
  WHERE b.owner_uid = p.owner_uid AND b.blocked_member_id = p.member_id AND peer.thread_id = p.thread_id
);
