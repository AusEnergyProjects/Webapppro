"use client";

import { useEffect, useState } from "react";
import { CREDITEX_NAMED_OWNER_EMAIL, CREDITEX_NAMED_OWNER_NAME } from "@/lib/creditex-field-master-access";

const endpoint = "/api/admin/creditex-owner-verification";
type Api = (path: string, init?: RequestInit) => Promise<Record<string, unknown>>;
type Review = { state: "self" | "unavailable" | "verified" } | { state: "review"; membershipId: string };

function readReview(result: Record<string, unknown>): Review {
  const { state, membershipId } = result;
  if (result.ok === true) {
    if (state === "review" && typeof membershipId === "string" && membershipId) return { state, membershipId };
    if (state === "self" || state === "unavailable" || state === "verified") return { state };
  }
  throw new Error("Could not confirm the Creditex identity status. Reload Team.");
}

export function AdminCreditexOwnerVerification({ api }: { api: Api }) {
  const [review, setReview] = useState<Review | null>(null);
  const [method, setMethod] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    api(endpoint, { signal: controller.signal }).then(readReview).then(result => {
      if (!controller.signal.aborted) setReview(result);
    }).catch(() => {
      if (!controller.signal.aborted) setError("Could not load the Creditex identity check. Reload Team.");
    });
    return () => controller.abort();
  }, [api]);

  async function verify() {
    if (review?.state !== "review" || !method || !confirmed || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = readReview(await api(endpoint, {
        method: "POST",
        body: JSON.stringify({ membershipId: review.membershipId, confirmed, method }),
      }));
      if (result.state !== "verified") throw new Error("Verification was not confirmed. Reload Team.");
      setReview(result);
    } catch (reason) {
      setConfirmed(false);
      setError(reason instanceof Error ? reason.message : "Could not confirm verification. Reload Team.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="admin-panel admin-owner-check" aria-label="Creditex identity">
    <h2>Creditex identity</h2>
    {error && <p role="alert">{error}</p>}
    {!review && !error && <p role="status">Checking owner status…</p>}
    {review?.state === "verified" && <p role="status">{CREDITEX_NAMED_OWNER_NAME} is verified. Reload Creditex to use the updated access.</p>}
    {review?.state === "unavailable" && <p>Check the named administrator in Creditex → Team before verifying this account.</p>}
    {review?.state === "self" && <p>A different platform owner must sign in to verify your identity for independent Creditex reviews. GEMS product updates use your existing administrator access.</p>}
    {review?.state === "review" && <details>
      <summary>Verify {CREDITEX_NAMED_OWNER_NAME}</summary>
      <p>{CREDITEX_NAMED_OWNER_EMAIL}</p>
      <p>This permanent check enables Creditex approvals allowed by the existing administrator role, including governance reviews. Stop if anyone else uses this login.</p>
      <label>How did you check their identity?
        <select value={method} disabled={busy} onChange={event => { setMethod(event.target.value); setConfirmed(false); }}>
          <option value="">Choose a method</option>
          <option value="in_person">In person</option>
          <option value="video_call">Live video call</option>
        </select>
      </label>
      <label className="admin-check-filter">
        <input type="checkbox" checked={confirmed} disabled={busy || !method} onChange={event => setConfirmed(event.target.checked)} />
        I independently checked {CREDITEX_NAMED_OWNER_NAME} against business records and confirmed only he controls this login.
      </label>
      <div className="admin-alert-controls">
        <button type="button" disabled={!method || !confirmed || busy} onClick={() => void verify()}>
          {busy ? "Recording check…" : "Record permanent verification"}
        </button>
      </div>
    </details>}
  </section>;
}
