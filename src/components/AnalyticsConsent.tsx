"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import sitemap from "@/app/sitemap";
import { PUBLIC_SITE } from "@/lib/public-site";
import { CONFIRMED_ENQUIRY_EVENT } from "./useConfirmedEnquiryAnalytics";

const GA_MEASUREMENT_ID = "G-3PGGJ0JX4H";
const CONSENT_STORAGE_KEY = "australian-energy-assessments-analytics-consent-v1";
// A previous "granted" value covered only cookieless counts.
const CONSENT_GRANTED = "analytics-cookies-v2";
const PUBLIC_PATHS = new Set(sitemap().map(({ url }) => new URL(url).pathname));
const CONSENT_DENIED = "denied";
const PREFERENCE_CHANGE_EVENT = "australian-energy-assessments:analytics-preference";
const ANALYTICS_SCRIPT_ID = "australian-energy-assessments-google-analytics";
const CONFIGURED_ATTRIBUTE = "data-australian-energy-assessments-analytics";
const CONSENT_DEFAULT_ATTRIBUTE = "data-australian-energy-assessments-consent-default";
const PRIVATE_PATH_PREFIXES = [
  "/account",
  "/creditex",
  "/council",
  "/customer-hub",
  "/direct-trade/dashboard",
  "/direct-trade/messages",
  "/direct-trade/reset-password",
  "/direct-trade/security",
  "/direct-trade/team",
  "/job-information",
  "/operations",
  "/quote-review",
  "/rental-report",
  "/reports/safety",
];

type StoredAnalyticsChoice = typeof CONSENT_GRANTED | typeof CONSENT_DENIED;
type AnalyticsPreference = "unavailable" | "pending" | "enabled" | "disabled" | "browser-disabled";

const privacyControlStyle: CSSProperties = {
  borderTop: "1px solid var(--color-aea-line)",
  display: "grid",
  gap: "12px",
  marginTop: "16px",
  paddingTop: "16px",
};

declare global {
  interface Navigator {
    globalPrivacyControl?: boolean;
    msDoNotTrack?: string;
  }

  interface Window {
    dataLayer?: unknown[];
    doNotTrack?: string;
    gtag?: (...args: unknown[]) => void;
    "ga-disable-G-3PGGJ0JX4H"?: boolean;
  }
}

function parseStoredChoice(value: string | null): StoredAnalyticsChoice | null {
  return value === CONSENT_GRANTED || value === CONSENT_DENIED ? value : null;
}

function readStoredChoice(): StoredAnalyticsChoice | null {
  try {
    return parseStoredChoice(window.localStorage.getItem(CONSENT_STORAGE_KEY));
  } catch {
    return null;
  }
}

function browserRequestsNoTracking() {
  return navigator.globalPrivacyControl === true
    || navigator.doNotTrack === "1"
    || navigator.doNotTrack === "yes"
    || navigator.msDoNotTrack === "1"
    || window.doNotTrack === "1";
}

function readAnalyticsPreference(choice = readStoredChoice()): AnalyticsPreference {
  if (browserRequestsNoTracking()) return "browser-disabled";
  if (choice === CONSENT_DENIED) return "disabled";
  return choice === CONSENT_GRANTED ? "enabled" : "pending";
}

function storeChoice(choice: StoredAnalyticsChoice) {
  try {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, choice);
  } catch {
    // Honouring a refusal is always possible. Without a saved opt-in, keep analytics off.
  }
  window.dispatchEvent(new CustomEvent(PREFERENCE_CHANGE_EVENT, { detail: choice }));
}

function analyticsAllowedOnPath(pathname: string) {
  if (pathname.includes("/print/") || pathname.endsWith("/print") || pathname.includes("/pdf/")) {
    return false;
  }
  return !PRIVATE_PATH_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function pageDetails(pathname: string) {
  return {
    page_location: PUBLIC_SITE.apexUrl + pathname,
    page_referrer: "",
    page_path: pathname,
    page_title: document.title,
  };
}

function ensureGoogleTagFunction() {
  window.dataLayer ??= [];
  window.gtag ??= function () {
    // The Google tag consumes command Arguments objects, as in its official snippet.
    // eslint-disable-next-line prefer-rest-params -- Google does not consume rest-parameter arrays as commands.
    window.dataLayer?.push(arguments);
  };
}

function ensureGoogleConsentDefaults() {
  ensureGoogleTagFunction();
  if (document.documentElement.hasAttribute(CONSENT_DEFAULT_ATTRIBUTE)) return;

  window.gtag?.("consent", "default", {
    ad_personalization: "denied",
    ad_storage: "denied",
    ad_user_data: "denied",
    analytics_storage: "denied",
  });
  document.documentElement.setAttribute(CONSENT_DEFAULT_ATTRIBUTE, "denied");
}

function clearGoogleAnalyticsCookies() {
  const cookieNames = document.cookie
    .split(";")
    .map((cookie) => cookie.split("=", 1)[0]?.trim())
    .filter((name): name is string => Boolean(name && /^_(?:ga|gac|gat|gid)(?:_|$)/.test(name)));

  const domainAttributes = [
    "",
    `; Domain=${window.location.hostname}`,
    "; Domain=.ausenergyassessments.com",
  ];

  for (const name of cookieNames) {
    for (const domainAttribute of domainAttributes) {
      document.cookie = `${name}=; Max-Age=0; Path=/; SameSite=Lax${domainAttribute}`;
    }
  }
}

function enableGoogleAnalytics(pathname: string) {
  const wasConfigured = document.documentElement.hasAttribute(CONFIGURED_ATTRIBUTE);

  window["ga-disable-G-3PGGJ0JX4H"] = false;
  ensureGoogleConsentDefaults();
  window.gtag?.("consent", "update", {
    ad_personalization: "denied",
    ad_storage: "denied",
    ad_user_data: "denied",
    analytics_storage: "granted",
  });

  if (!wasConfigured) {
    window.gtag?.("js", new Date());
    window.gtag?.("config", GA_MEASUREMENT_ID, {
      ...pageDetails(pathname),
      allow_ad_personalization_signals: false,
      allow_google_signals: false,
      anonymize_ip: true,
      send_page_view: false,
      cookie_domain: "none",
      cookie_expires: 60 * 60 * 24 * 90,
      cookie_update: false,
    });
    document.documentElement.setAttribute(CONFIGURED_ATTRIBUTE, "enabled");
  }

  if (!document.getElementById(ANALYTICS_SCRIPT_ID)) {
    const script = document.createElement("script");
    script.id = ANALYTICS_SCRIPT_ID;
    script.async = true;
    script.referrerPolicy = "no-referrer";
    script.src = `https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}`;
    script.addEventListener("error", () => {
      script.remove();
      document.documentElement.removeAttribute(CONFIGURED_ATTRIBUTE);
    }, { once: true });
    document.head.appendChild(script);
  }
}

function disableGoogleAnalytics() {
  window["ga-disable-G-3PGGJ0JX4H"] = true;
  if (document.documentElement.hasAttribute(CONFIGURED_ATTRIBUTE)) {
    window.gtag?.("consent", "update", {
      ad_personalization: "denied",
      ad_storage: "denied",
      ad_user_data: "denied",
      analytics_storage: "denied",
    });
  }
  document.documentElement.removeAttribute(CONFIGURED_ATTRIBUTE);
  clearGoogleAnalyticsCookies();
}

function trackPageView(pathname: string) {
  window.gtag?.("event", "page_view", pageDetails(pathname));
}

function useAnalyticsPreference() {
  const [preference, setPreference] = useState<AnalyticsPreference | undefined>(undefined);

  useEffect(() => {
    const syncPreference = () => setPreference(readAnalyticsPreference());
    const syncCurrentTabPreference = (event: Event) => {
      const choice = event instanceof CustomEvent ? parseStoredChoice(event.detail) : null;
      setPreference(choice === CONSENT_GRANTED && readStoredChoice() !== CONSENT_GRANTED
        ? "unavailable" : readAnalyticsPreference(choice));
    };
    const frame = window.requestAnimationFrame(syncPreference);
    const syncStoredPreference = (event: StorageEvent) => {
      if (event.key === CONSENT_STORAGE_KEY || event.key === null) syncPreference();
    };

    window.addEventListener(PREFERENCE_CHANGE_EVENT, syncCurrentTabPreference);
    window.addEventListener("storage", syncStoredPreference);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener(PREFERENCE_CHANGE_EVENT, syncCurrentTabPreference);
      window.removeEventListener("storage", syncStoredPreference);
    };
  }, []);

  return preference;
}

export function AnalyticsConsent() {
  const pathname = usePathname() || "/";
  const analyticsAllowed = PUBLIC_PATHS.has(pathname) && analyticsAllowedOnPath(pathname);
  const preference = useAnalyticsPreference();
  const lastTrackedPath = useRef<string | null>(null);

  useEffect(() => {
    if (preference === undefined) return;

    if (preference !== "enabled" || !analyticsAllowed || window.location.origin !== PUBLIC_SITE.apexUrl
      || pathname !== window.location.pathname || readAnalyticsPreference() !== "enabled") {
      disableGoogleAnalytics();
      lastTrackedPath.current = null;
      return;
    }

    enableGoogleAnalytics(pathname);
    if (lastTrackedPath.current !== pathname) {
      trackPageView(pathname);
    }
    lastTrackedPath.current = pathname;

    // Standalone previews don't mount this listener or need the site router.
    const countEnquiry = () => {
      if (pathname !== window.location.pathname || window.location.origin !== PUBLIC_SITE.apexUrl
        || readAnalyticsPreference() !== "enabled" || window["ga-disable-G-3PGGJ0JX4H"] !== false
        || !document.documentElement.hasAttribute(CONFIGURED_ATTRIBUTE)) return;
      try {
        window.gtag?.("event", "generate_lead", {
          page_location: PUBLIC_SITE.apexUrl + pathname,
          page_path: pathname,
          page_referrer: "",
        });
      } catch {
        // A broken tag must never turn a saved enquiry into a request to retry.
      }
    };
    window.addEventListener(CONFIRMED_ENQUIRY_EVENT, countEnquiry);
    return () => window.removeEventListener(CONFIRMED_ENQUIRY_EVENT, countEnquiry);
  }, [analyticsAllowed, pathname, preference]);

  if (!analyticsAllowed || preference !== "pending" || pathname === "/privacy") return null;
  return (
    <aside aria-label="Optional analytics" className="aea-analytics-choice">
      <strong>Allow Google Analytics cookies?</strong>
      <p style={{ margin: "4px 0 10px", fontSize: "0.875rem", lineHeight: 1.4 }}>
        Help us count page visits and enquiries. You can change your choice in <a style={{ textDecoration: "underline", color: "inherit" }} href="/privacy#analytics">Privacy</a>.
      </p>
      <CookieChoices />
    </aside>
  );
}

function CookieChoices() {
  return (
    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
      <button className="btn" type="button" style={choiceStyle} onClick={() => storeChoice(CONSENT_GRANTED)}>Allow</button>
      <button className="btn" type="button" style={choiceStyle} onClick={() => storeChoice(CONSENT_DENIED)}>Decline</button>
    </div>
  );
}

const choiceStyle: CSSProperties = { flex: "1 1 80px", padding: "8px", minHeight: "44px" };

export function AnalyticsPrivacyControl() {
  const preference = useAnalyticsPreference();

  if (preference === undefined) {
    return (
      <div className="analytics-privacy-control" style={privacyControlStyle} aria-live="polite">
        <p>Checking this browser&apos;s analytics setting...</p>
      </div>
    );
  }

  if (preference === "unavailable") return <p>This browser could not save your choice. Analytics is off.</p>;

  if (preference === "browser-disabled") {
    return (
      <div className="analytics-privacy-control" style={privacyControlStyle} aria-live="polite">
        <div>
          <strong>Google Analytics cookies are off</strong>
          <p>This browser has asked websites not to track it, so we respect that setting automatically.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="analytics-privacy-control" style={privacyControlStyle} aria-live="polite">
      {preference === "pending" ? (
        <>
          <strong>Allow Google Analytics cookies?</strong>
          <CookieChoices />
        </>
      ) : (
        <>
          <strong>Google Analytics cookies are {preference === "enabled" ? "on" : "off"}</strong>
          <button className="btn" type="button" style={{ justifySelf: "start", minHeight: "44px" }}
            onClick={() => storeChoice(preference === "enabled" ? CONSENT_DENIED : CONSENT_GRANTED)}>
            {preference === "enabled" ? "Turn off analytics cookies" : "Allow analytics cookies"}
          </button>
        </>
      )}
    </div>
  );
}
