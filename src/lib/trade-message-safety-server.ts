import { getD1 } from "../../db";
import { createAdminNotification } from "./admin-notifications";
import { messageActorGuard, messageParticipantGuard } from "./trade-message-media-access";
import { messageReportReasons } from "./trade-message-safety";
import type { MessageActor } from "./trade-messages-server";
import { tradeTeamPersonalNameSql } from "./trade-team-personal-name";

function identifier(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.length > 180 || /[\x00-\x1f\x7f]/.test(value)) {
    throw new Error("MESSAGE_SAFETY_INVALID");
  }
  return value;
}

export async function blockedTeamMembers(actor: MessageActor, db: D1Database = getD1()) {
  const guard = messageActorGuard(actor);
  const rows = await db.prepare(`SELECT b.blocked_member_id id, ${tradeTeamPersonalNameSql("m")} name
    FROM trade_message_blocks b JOIN trade_team_members m ON m.owner_uid=b.owner_uid AND m.id=b.blocked_member_id
    WHERE b.owner_uid=? AND b.blocker_member_id=? AND ${guard.sql} ORDER BY name,b.blocked_member_id`)
    .bind(actor.ownerUid, actor.memberId, ...guard.values).all<{ id: string; name: string }>();
  return rows.results;
}

export async function changeMessageSafety(actor: MessageActor, input: Record<string, unknown>, db: D1Database = getD1()) {
  const target = identifier(input.memberId);
  if (target === actor.memberId) throw new Error("MESSAGE_SAFETY_INVALID");
  if (input.action === "unblock") {
    const guard = messageActorGuard(actor);
    const result = await db.prepare(`DELETE FROM trade_message_blocks
      WHERE owner_uid=? AND blocker_member_id=? AND blocked_member_id=? AND ${guard.sql}`)
      .bind(actor.ownerUid, actor.memberId, target, ...guard.values).run();
    if (!result.meta.changes) throw new Error("MESSAGE_ACCESS_REQUIRED");
    return;
  }

  const threadId = identifier(input.threadId);
  const guard = messageParticipantGuard(actor, threadId);
  const peer = `FROM trade_message_participants peer WHERE peer.thread_id=? AND peer.owner_uid=?
    AND peer.member_id=? AND ${guard.sql}`;
  const values = [threadId, actor.ownerUid, target, ...guard.values];
  if (input.action === "block") {
    // Check both participants and the active session inside the write, including field PIN sessions.
    const result = await db.prepare(`INSERT INTO trade_message_blocks
      (owner_uid,blocker_member_id,blocked_member_id,created_at)
      SELECT peer.owner_uid, ?, peer.member_id, ? ${peer}`)
      .bind(actor.memberId, new Date().toISOString(), ...values).run();
    if (!result.meta.changes) throw new Error("MESSAGE_ACCESS_REQUIRED");
    return;
  }

  const reason = messageReportReasons.find(value => value === input.reason);
  if (input.action !== "report" || !reason) throw new Error("MESSAGE_SAFETY_INVALID");
  const messageId = input.messageId === undefined ? "" : identifier(input.messageId);
  const allowed = await db.prepare(`SELECT 1 ${peer} AND (?='' OR EXISTS (
    SELECT 1 FROM trade_internal_messages item WHERE item.thread_id=peer.thread_id
      AND item.owner_uid=peer.owner_uid AND item.actor_member_id=peer.member_id AND item.id=?))`)
    .bind(...values, messageId, messageId).first();
  if (!allowed) throw new Error("MESSAGE_ACCESS_REQUIRED");

  // Delivery channels receive a short notice. The private inbox gets record references only.
  const key = JSON.stringify([actor.ownerUid, actor.memberId, target, threadId, messageId, reason]);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
  await createAdminNotification({
    eventKey: "team-safety:" + Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join(""),
    eventType: "trade.chat_report", category: "security", priority: "high", requiresAction: true,
    title: messageId ? "Reported TLink message" : "Reported TLink team member",
    summary: reason + ". Review the reported record and follow up with the reporting member.",
    actorType: "installer", actorUid: actor.actorUid,
    entityType: messageId ? "trade_internal_message" : "trade_team_member", entityId: messageId || target,
    metadata: { ownerUid: actor.ownerUid, reporterMemberId: actor.memberId, reportedMemberId: target, threadId },
  });
}
