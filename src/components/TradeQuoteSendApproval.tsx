"use client";

import { useCallback, useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { useTradeBusinessFetch } from "./TradeBusinessProvider";

type GrantDetails = {
  worker?: { id: string; name: string } | null;
  current?: { id: string; expiresAt: string; name: string } | null;
  approval?: { id: string; quoteNumber: string; versionNumber: number; expiresAt: string } | null;
};
type Review = { quoteVersionId: string; expectedUpdatedAt: string; customerEmail: string; confirmed: boolean };
type Props = { user: User; workOrderId: string } & (
  { mode: "mine" } | { mode: "manage"; review?: Review; busy: boolean; setBusy: (action: string) => void;
    completed: (message: string) => void }
);

export function TradeQuoteSendApproval(props: Props) {
  const { user, workOrderId, mode } = props;
  const fetch = useTradeBusinessFetch();
  const [details, setDetails] = useState<GrantDetails>({});
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const request = useCallback(async (body?: Record<string, unknown>, signal?: AbortSignal) => {
    const token = await user.getIdToken();
    const query = body ? "" : `?approval=${mode}&workOrderId=${encodeURIComponent(workOrderId)}`;
    const response = await fetch("/api/trade-quotes" + query, {
      signal, cache: "no-store", method: body ? "POST" : "GET",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: body ? JSON.stringify({ ...body, workOrderId }) : undefined,
    });
    const result: GrantDetails & { ok?: boolean; error?: string } = await response.json();
    if (!response.ok || !result.ok) throw new Error(result.error || "Could not confirm this action. Check the job before trying again.");
    return result;
  }, [fetch, mode, user, workOrderId]);

  useEffect(() => {
    const controller = new AbortController();
    request(undefined, controller.signal).then(result => {
      if (!controller.signal.aborted) setDetails(result);
    }).catch(() => {
      if (controller.signal.aborted) return;
      setDetails({});
      if (mode === "manage") setError("Could not check one-off sending access. Reload the saved quote before delegating it.");
    });
    return () => controller.abort();
  }, [request, mode]);

  const { worker, current, approval } = details;
  async function apply() {
    if (sending || (props.mode === "manage" && props.busy)) return;
    setSending(true); setError("");
    if (props.mode === "manage") props.setBusy("quote_approval");
    try {
      if (props.mode === "mine" && approval && confirm) {
        await request({ action: "send_approved_quote", approvalId: approval.id, consentConfirmed: true });
        setDetails({});
        setMessage("Quote submitted for delivery. The office can check its email status.");
      } else if (props.mode === "manage" && current) {
        await request({ action: "revoke_quote_send", approvalId: current.id });
        setDetails({});
        props.completed("One-off sending permission removed.");
      } else if (props.mode === "manage" && worker && props.review?.confirmed) {
        const { quoteVersionId, expectedUpdatedAt, customerEmail } = props.review;
        await request({ action: "approve_quote_send", assigneeId: worker.id, quoteVersionId, expectedUpdatedAt, customerEmail, consentConfirmed: true });
        props.completed(`${worker.name} can send this version once. No email has been sent yet.`);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not confirm this change. Refresh the job to check.");
    } finally {
      setSending(false);
      if (props.mode === "manage") props.setBusy("");
    }
  }

  if (message) return <p role="status" className="trade-import-status">{message}</p>;
  if (props.mode === "mine") return approval ? <section className="crm-job-next-actions" aria-label="Approved quote">
    <div><h4>Approved quote {approval.quoteNumber} · Version {approval.versionNumber}</h4>
      <p>The price and recipient are locked. Send once before {new Date(approval.expiresAt).toLocaleString("en-AU")}.</p>
      {error && <p role="alert">{error}</p>}
    </div>
    <div className="crm-job-next-actions-buttons">{confirm ?
      <><button type="button" disabled={sending} onClick={() => setConfirm(false)}>Cancel</button>
        <button type="button" disabled={sending} onClick={() => void apply()}>{sending ? "Submitting..." : "Confirm email to saved recipient"}</button></> :
      <button type="button" onClick={() => setConfirm(true)}>Send approved quote</button>}</div>
  </section> : null;
  if (!current && (!props.review || !worker)) return error ? <p role="alert">{error}</p> : null;
  return <div className="trade-quote-actions">
    <small>{current ? `${current.name} can send this quote once until ${new Date(current.expiresAt).toLocaleString("en-AU")}. Saving changes cancels approval.`
      : `Let ${worker?.name}, the assigned worker, send this version once within 24 hours or until the quote expires. The recipient and quote stay locked.`}</small>
    <button type="button" disabled={props.busy || sending || (!current && !props.review?.confirmed)}
      onClick={() => void apply()}>{current ? "Revoke approval" : "Approve one send"}</button>
    {error && <p role="alert">{error}</p>}
  </div>;
}
