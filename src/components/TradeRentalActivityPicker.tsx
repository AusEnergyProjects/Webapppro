"use client";

import { useTradeBusinessFetch } from "./TradeBusinessProvider";
import { useCallback, useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { TradeRentalInspectionPanel } from "./TradeRentalInspectionPanel";

type Choice = { id: string; title: string; added: boolean; unavailableReason: string };
type Catalogue = { ok?: boolean; revision: number; canAdd: boolean; unavailableReason: string;
  rentalModules: Choice[]; rentalVisits?: Choice[]; message?: string; error?: string };
export function TradeRentalActivityPicker({ moduleId, user, workOrderId, refreshKey, readOnly, active, initiallyAttached, indexedRentalCount,
  open, onOpenChange, onChanged, onAttachmentChanged }: { user: User; workOrderId: string; refreshKey: number; readOnly: boolean;
  moduleId?: string; open?: boolean; onOpenChange?: (open: boolean) => void;
  active: boolean; initiallyAttached: boolean; indexedRentalCount?: number; onChanged: () => Promise<void>; onAttachmentChanged: (attached: boolean) => void }) {
  const fetch = useTradeBusinessFetch();
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null);
  const [selection, setSelection] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const request = useCallback(async (body?: Record<string, unknown>, signal?: AbortSignal) => {
    const token = await user.getIdToken();
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const response = await fetch(body ? "/api/field/job-activities" : `/api/field/job-activities?workOrderId=${encodeURIComponent(workOrderId)}`, {
      method: body ? "POST" : "GET", signal, cache: "no-store",
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify({ ...body, workOrderId }) : undefined,
    });
    const result: Catalogue = await response.json();
    if (!response.ok || !result.ok) throw new Error(result.error || "The assessment library could not be loaded.");
    return result;
  }, [fetch, user, workOrderId]);
  // An indexed job already tells us which assessments are attached. Fetch choices only for the picker.
  const needsCatalogue = open !== false || indexedRentalCount === undefined;
  useEffect(() => {
    if (!needsCatalogue) return;
    const controller = new AbortController();
    void request(undefined, controller.signal).then((next) => {
      if (controller.signal.aborted) return;
      setCatalogue(next); onAttachmentChanged(next.rentalModules.some((item) => item.added));
    }).catch((error) => { if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : "The assessment library could not be loaded."); });
    return () => controller.abort();
  }, [needsCatalogue, request, refreshKey, attempt, onAttachmentChanged]);
  const choices = [...(catalogue?.rentalVisits || []).map((entry) => ({ ...entry, kind: "rental_visit" })),
    ...(catalogue?.rentalModules || []).map((entry) => ({ ...entry, kind: "rental" }))];
  const selected = choices.find((entry) => `${entry.kind}:${entry.id}` === selection);
  const moduleCount = indexedRentalCount ?? catalogue?.rentalModules.filter(entry => entry.added).length
    ?? (initiallyAttached ? 1 : 0);
  const attached = moduleCount > 0 || Boolean(moduleId);
  async function add() {
    if (!catalogue || !selected || readOnly || busy || selected.added || selected.unavailableReason) return;
    setBusy(true); setMessage("");
    try {
      const next = await request({ kind: selected.kind, expectedRevision: catalogue.revision,
        ...(selected.kind === "rental_visit" ? { presetKey: selected.id } : { moduleKey: selected.id }) });
      setCatalogue(next); setSelection(""); setMessage(next.message || "The visit forms are attached.");
      onAttachmentChanged(next.rentalModules.some((entry) => entry.added));
      await onChanged();
    } catch (error) { setMessage(error instanceof Error ? error.message : "The form could not be attached. Refresh and try again."); }
    finally { setBusy(false); }
  }
  return <section hidden={!active} aria-label="Rental assessments and safety visits">
    {!readOnly && <details hidden={open === false} className="crm-field-secondary" open={open ?? !attached} onToggle={(event) => { if (event.currentTarget.open !== open) onOpenChange?.(event.currentTarget.open); }}>
      <summary>Add activity</summary><p>Choose individual checks or a visit bundle. One report covers the work performed on this visit.</p>
      <label><span>Assessment or safety visit</span><select value={selection} disabled={busy || !catalogue?.canAdd} onChange={(event) => setSelection(event.target.value)}>
        <option value="">Choose services</option>{choices.map((entry) => <option key={`${entry.kind}:${entry.id}`} value={`${entry.kind}:${entry.id}`}>{entry.title}{entry.added ? " (attached)" : ""}</option>)}
      </select></label>
      {selected?.unavailableReason && <p role="status">{selected.unavailableReason}</p>}
      {catalogue?.unavailableReason && <p>{catalogue.unavailableReason}</p>}
      <button type="button" className="btn" disabled={busy || !selected || selected.added || Boolean(selected.unavailableReason)} onClick={() => void add()}>{busy ? "Adding..." : "Add to this job"}</button>
      <button type="button" disabled={busy} onClick={() => setAttempt((value) => value + 1)}>Refresh available forms</button>
    </details>}
    {message && <p role="status">{message}</p>}
    {active && attached && <div hidden={open === true}><TradeRentalInspectionPanel moduleId={moduleId} key={workOrderId + ":" + moduleCount} user={user} workOrderId={workOrderId} readOnly={readOnly} onChanged={onChanged} /></div>}
  </section>;
}
