"use client";

import { useRef } from "react";
import { PUBLIC_SITE } from "@/lib/public-site";

export const CONFIRMED_ENQUIRY_EVENT = "australian-energy-assessments:confirmed-enquiry";

export function useConfirmedEnquiryAnalytics() {
  const pathname = typeof window === "undefined" ? null : window.location.pathname;
  const counted = useRef(new Set<string>());

  return (result: { ok?: unknown; reference?: unknown; filtered?: unknown; duplicate?: unknown }) => {
    // The same submission returns the same reference on retry. Keep it in this
    // form only, never in events, cookies or browser storage.
    const { reference } = result;
    if (result.ok !== true || result.filtered || result.duplicate
      || typeof reference !== "string" || !/^AEA-\d{8}-[A-F0-9]{16}$/.test(reference)
      || counted.current.has(reference)) return;
    if (!pathname || pathname !== window.location.pathname || window.location.origin !== PUBLIC_SITE.apexUrl
      || window["ga-disable-G-3PGGJ0JX4H"] !== false) return;

    counted.current.add(reference);
    window.dispatchEvent(new Event(CONFIRMED_ENQUIRY_EVENT));
  };
}
