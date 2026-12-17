import { useCallback, useEffect, useRef } from "react";
import type { User } from "firebase/auth";

export async function readJob(request: typeof fetch, user: User, id: string, signal: AbortSignal) {
  const token = await user.getIdToken();
  signal.throwIfAborted();
  return request(`/api/trade-crm?mode=detail&resource=job&id=${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal,
  });
}

type Opening = {
  id: string;
  user: User;
  request: typeof fetch;
  controller: AbortController;
  response: Promise<Response | Error>;
};

export type TakeLinkedJob = (id: string, user: User, request: typeof fetch, signal: AbortSignal) => Promise<Response> | undefined;

// Start a linked job alongside the profile read. Never share a result across
// sessions, businesses, navigation changes, refreshes or background tabs.
export function useLinkedJob(id: string, user: User | null, request: typeof fetch): TakeLinkedJob {
  const pending = useRef<Opening | null>(null);
  useEffect(() => {
    if (!id || !user || document.visibilityState !== "visible") return;
    const controller = new AbortController();
    const response = readJob(request, user, id, controller.signal)
      .catch(reason => reason instanceof Error ? reason : new Error("The job could not be opened."));
    pending.current = { id, user, request, controller, response };
    const discard = () => {
      if (pending.current?.controller !== controller) return;
      controller.abort();
      pending.current = null;
    };
    // Expire unclaimed reads (for example, if a permission gate stays open).
    const expiry = window.setTimeout(discard, 15000);
    document.addEventListener("visibilitychange", discard);
    return () => {
      window.clearTimeout(expiry);
      document.removeEventListener("visibilitychange", discard);
      discard();
    };
  }, [id, user, request]);

  return useCallback((jobId, actor, businessRequest, signal) => {
    const item = pending.current;
    if (!item || item.id !== jobId || item.user !== actor || item.request !== businessRequest) return;
    pending.current = null;
    signal.addEventListener("abort", () => item.controller.abort(), { once: true });
    return item.response.then(result => {
      signal.throwIfAborted();
      if (result instanceof Error) throw result;
      return result;
    });
  }, []);
}
