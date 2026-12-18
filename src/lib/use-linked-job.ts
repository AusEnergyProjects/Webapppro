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
  expiry: number;
  response: Promise<Response | Error>;
};

export type TakeLinkedJob = (id: string, user: User, request: typeof fetch, signal: AbortSignal) => Promise<Response> | undefined;

// Only one unclaimed request can exist per mounted list or incoming link.
// It never crosses a business, identity, foreground session or job boundary.
export type LinkedJobStart = { request: typeof fetch; take: TakeLinkedJob };

export function useJobOpening(user: User | null, request: typeof fetch, start?: LinkedJobStart) {
  const pending = useRef<Opening | null>(null);
  const discard = useCallback(() => {
    const item = pending.current;
    if (!item) return;
    window.clearTimeout(item.expiry);
    item.controller.abort();
    pending.current = null;
  }, []);

  useEffect(() => {
    document.addEventListener("visibilitychange", discard);
    return () => {
      document.removeEventListener("visibilitychange", discard);
      discard();
    };
  }, [discard, user, request]);

  const prepare = useCallback((id: string, lifetime = 4000) => {
    if (!id || !user || document.visibilityState !== "visible") return;
    if (pending.current?.id === id) return;
    discard();
    const controller = new AbortController();
    const response = (start?.take(id, user, start.request, controller.signal) ?? readJob(request, user, id, controller.signal))
      .catch(reason => reason instanceof Error ? reason : new Error("The job could not be opened."));
    const expiry = window.setTimeout(discard, lifetime);
    pending.current = { id, user, request, controller, response, expiry };
  }, [discard, user, request, start]);

  const take = useCallback<TakeLinkedJob>((jobId, actor, businessRequest, signal) => {
    const item = pending.current;
    if (!item || item.id !== jobId || item.user !== actor || item.request !== businessRequest) return;
    window.clearTimeout(item.expiry);
    pending.current = null;
    signal.addEventListener("abort", () => item.controller.abort(), { once: true });
    return item.response.then(result => {
      signal.throwIfAborted();
      if (result instanceof Error) throw result;
      return result;
    });
  }, []);

  return { prepare, take, discard };
}

export function useLinkedJob(id: string, user: User | null, request: typeof fetch, start?: LinkedJobStart): TakeLinkedJob {
  const { prepare, take, discard } = useJobOpening(user, request, start);
  useEffect(() => {
    if (id) prepare(id, 15000);
    return discard;
  }, [id, prepare, discard]);
  return take;
}
