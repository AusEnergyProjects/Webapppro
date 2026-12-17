import { adminJson, sameOrigin } from "../src/lib/admin-server";
import { BoundedJsonRequestError, readBoundedJsonRequest } from "../src/lib/bounded-json-request";
import { TradeAccessError } from "../src/lib/trade-access-server";
import { requireTeamCommunicationAccess } from "../src/lib/trade-communications-access";
import { leaveTeamCall, reserveTeamCallIce, startTeamCall } from "../src/lib/trade-team-calls-server";

const denied = () => adminJson({ ok:false, error:"Only your sample conversation is available." },403);

// The seeded colleague has no device. Exercise a real outgoing call and its
// unanswered timeout, without a push, a paid TURN allocation or a second party.
export async function sampleCall(request: Request) {
  if (!sameOrigin(request)) return denied();
  try {
    const actor = await requireTeamCommunicationAccess(request);
    if (actor.ownerUid !== "store-review" || !/^tech-[0-9a-f]{32}$/.test(actor.memberId)) return denied();
    const body = await readBoundedJsonRequest(request,4096);
    if (!body || typeof body !== "object" || !("action" in body) || !("sessionId" in body)) return denied();
    const {memberId} = actor;
    if (body.action === "start") {
      if (!("threadId" in body) || body.threadId !== "chat-"+memberId.slice(5) ||
          !("requestId" in body) || !("mode" in body)) return denied();
      const call = await startTeamCall(actor,body);
      return adminJson({ok:true,memberId,call});
    }
    if (!("callId" in body)) return denied();
    if (body.action === "ice") {
      const {expiresAt} = await reserveTeamCallIce(actor,body.callId,body.sessionId);
      return adminJson({ok:true,memberId,expiresAt,iceServers:[{urls:"stun:global.stun.twilio.com:3478"}]});
    }
    if (body.action === "leave") {
      const call = await leaveTeamCall(actor,body.callId,body.sessionId);
      return adminJson({ok:true,memberId,call});
    }
    return denied();
  } catch (error) {
    if (error instanceof BoundedJsonRequestError) return adminJson({ok:false,error:"Invalid call request."},error.status);
    if (error instanceof TradeAccessError) return denied();
    if (error instanceof Error) {
      if (/^(AUTH_REQUIRED|FIELD_SESSION_(?:REQUIRED|EXPIRED|REVOKED)|CALL_(?:ACCESS_REQUIRED|SESSION_REPLACED))$/.test(error.message)) return denied();
      if (error.message === "CALL_INPUT_INVALID") return adminJson({ok:false,error:"Invalid call request."},400);
      if (/^CALL_(?:RATE_LIMIT|ALREADY_ACTIVE|ENDED|REQUEST_CONFLICT|RECIPIENT_UNAVAILABLE|PRESENCE_UNAVAILABLE)$/.test(error.message)) {
        return adminJson({ok:false,code:error.message,error:"The sample call is unavailable. Check your status and try again later."},
          error.message === "CALL_RATE_LIMIT" ? 429 : 409);
      }
    }
    throw error;
  }
}
