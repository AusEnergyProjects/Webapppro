import { getD1 } from "../db";
import { BoundedJsonRequestError, readBoundedJsonRequest } from "../src/lib/bounded-json-request";
import { TradeAccessError } from "../src/lib/trade-access-server";
import { requireTeamCommunicationIdentity } from "../src/lib/trade-communications-access";
import { smsSegments, tradeSmsBody } from "../src/lib/trade-sms";
import { recordSmsConsent, smsWorkspace } from "../src/lib/trade-sms-server";

const deny = () => Response.json({ ok:false, error:"Choose your assigned sample contact." }, { status:403 });

// A local inbox only. No provider credentials, billable sends or delivery jobs.
// Store terminal cancelled records so the ordinary message history never implies delivery.
export async function sampleMessages(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const body: unknown = request.method === "POST" ? await readBoundedJsonRequest(request,8192)
      : { action:"read", customerId:params.get("customerId"), workOrderId:params.get("workOrderId") };
    if (!body || typeof body !== "object" || !("action" in body) || !("customerId" in body)
      || !("workOrderId" in body) || body.customerId !== "office-customer" || body.workOrderId !== "office-job") return deny();
    const {customerId,workOrderId} = body;
    const actor = await requireTeamCommunicationIdentity(request);
    if (actor.ownerUid !== "store-review" || actor.memberId !== "office-review" || !actor.canSendSms) return deny();
    const db = getD1();
    const workspace = await smsWorkspace(actor,customerId,workOrderId,db);
    if (!workspace.customerPhone || workspace.connection?.accountType !== "local") return deny();
    if (request.method === "GET") {
      return Response.json({ ok:true, ...workspace,
        connection:{ ...workspace.connection, number:"Sample inbox only. No SMS sent." } });
    }
    if (body.action === "consent" && "consentNote" in body) {
      await recordSmsConsent(actor,customerId,body.consentNote,workOrderId,db);
      return Response.json({ok:true});
    }
    if (workspace.consent !== "allowed" || body.action !== "send" || !("body" in body) || !("requestId" in body) ||
      typeof body.requestId !== "string" || !/^[a-zA-Z0-9_-]{16,80}$/.test(body.requestId)) return deny();
    const now = new Date().toISOString();
    const text = tradeSmsBody(body.body,"Sample only. No SMS sent");
    await db.prepare(`INSERT INTO trade_sms_messages
      (id,connection_id,recipient_id,firebase_uid,customer_id,direction,body,status,segments,request_id,
       created_at,updated_at,work_order_id,actor_uid,actor_name)
      SELECT ?,'sample-local',r.id,r.firebase_uid,r.customer_id,'outbound',?,'canceled',?,?,?,?,?,?,?
      FROM trade_sms_recipients r WHERE r.connection_id='sample-local' AND r.firebase_uid='store-review'
      AND r.customer_id='office-customer' AND r.consent_at<>'' AND r.opted_out_at='' AND r.phone_number=?
      ON CONFLICT(firebase_uid,request_id) WHERE direction='outbound' DO NOTHING`)
      .bind(crypto.randomUUID(),text,smsSegments(text),body.requestId,
        now,now,workOrderId,actor.actorUid,actor.displayName,workspace.customerPhone).run();
    const history = await smsWorkspace(actor,customerId,workOrderId,db);
    const message = history.messages?.find(item => item.requestId === body.requestId);
    if (!message || message.body !== text) return Response.json({ok:false,error:"Use a new message request."},{status:409});
    return Response.json({ok:true,message});
  } catch (error) {
    if (error instanceof BoundedJsonRequestError || (error instanceof Error && ["SMS_BODY_INVALID","SMS_CONSENT_NOTE_REQUIRED"].includes(error.message)))
      return Response.json({ok:false,error:"Check the sample message."},{status:400});
    if (error instanceof TradeAccessError) return deny();
    if (error instanceof Error && /^(AUTH_REQUIRED|SMS_JOB_ACCESS_REQUIRED|SMS_CUSTOMER_REQUIRED|FIELD_SESSION_(?:REQUIRED|EXPIRED|REVOKED))$/.test(error.message)) return deny();
    throw error;
  }
}
