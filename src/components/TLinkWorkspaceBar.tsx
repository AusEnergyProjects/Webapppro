"use client";

import { useEffect, useRef, type ReactNode } from "react";
import type { User } from "firebase/auth";
import { TLINK_PORTALS, type TlinkPortalId } from "@/lib/tlink-portals";
import { TLinkPortalSwitcher } from "./TLinkPortalSwitcher";
import styles from "./TLinkWorkspaceBar.module.css";

export function TLinkWorkspaceBar({ current, user, organisation, displayName, actions, error, onBeforeSwitch, businessContext = false }: {
  current: TlinkPortalId;
  user: User | null;
  organisation?: string;
  displayName?: string;
  actions?: ReactNode;
  error?: string;
  onBeforeSwitch?: () => boolean;
  businessContext?: boolean;
}) {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = bar.current, container = element?.parentElement;
    if (!element || !container) return;
    const measure = () => container.style.setProperty("--tlink-workspace-bar-height", `${element.offsetHeight}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => { observer.disconnect(); container.style.removeProperty("--tlink-workspace-bar-height"); };
  }, []);
  const title = TLINK_PORTALS.find(portal => portal.id === current)?.label;
  return <div ref={bar} className={styles.bar} data-tlink-workspace-bar data-workspace-portal={current} data-tlink-business-switcher={businessContext || undefined}>
    <details className={styles.disclosure} onKeyDown={event => {
      if (event.key === "Escape" && event.currentTarget.open) {
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary")?.focus();
      }
    }}>
      <summary>
        <span>Dashboard</span>
        <strong>{title}</strong>
        <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="m4 6 4 4 4-4" /></svg>
      </summary>
      <div className={styles.panel}>
        <div className={styles.context}>
          <span>Working with <strong>{organisation || title}</strong></span>
          {user && <span data-tlink-welcome>{displayName ? `Welcome ${displayName}` : "Welcome"}</span>}
        </div>
        <div className={styles.tools}>
          {actions && <div className={styles.actions}>{actions}</div>}
          <div className={styles.selector}><TLinkPortalSwitcher current={current} user={user} onBeforeSwitch={onBeforeSwitch} /></div>
        </div>
      </div>
    </details>
    {error && <p className={styles.error} role="alert">{error}</p>}
  </div>;
}
