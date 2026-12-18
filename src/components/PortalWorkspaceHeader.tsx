"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Image from "next/image";
import { AeaProductLink, TLinkBrand } from "./TLinkChrome";
import type { PortalWorkspacePreferencesController } from "./PortalWorkspacePreferences";
import styles from "./PortalWorkspaceHeader.module.css";
import { PortalProfileAvatar } from './PortalProfileAvatar';
import { TLinkWorkspaceBar } from "./TLinkWorkspaceBar";

export function PortalWorkspaceHeader({ context, organisation, displayName, preferences, onSearch, onNotifications, notificationCount, notificationControl, onSettings, onProfile, onSignOut, onPortalSwitch, destinations, onDestination, canSearchJobs = true }: {
  context: string; organisation: string; displayName: string;
  preferences: PortalWorkspacePreferencesController;
  onSearch: (query: string) => boolean; onNotifications?: () => void; notificationCount?: number; notificationControl?: ReactNode;
  onSettings: () => void; onProfile?: () => void; onSignOut: () => void;
  destinations?: readonly { id: string; label: string }[];
  onDestination?: (id: string) => boolean;
  canSearchJobs?: boolean;
  onPortalSwitch?: () => boolean;
}) {
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const term = query.trim().toLowerCase();
  const matches = destinations?.filter(item => item.label.toLowerCase().includes(term)) ?? [];
  const showMatches = Boolean(searchOpen && destinations && onDestination && (term || !canSearchJobs));
  const searchLabel = destinations ? (canSearchJobs ? "Search jobs or open a section" : "Find a section") : "Search jobs and customers";
  function choose(id: string) {
    if (onDestination?.(id)) {
      setQuery("");
      setSearchOpen(false);
      setHighlight(-1);
      input.current?.blur();
    }
  }
  const [accountOpen, setAccountOpen] = useState(false);
  const accountButton = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const header = useRef<HTMLElement>(null);
  useEffect(() => {
    const target = header.current;
    const shell = target?.closest<HTMLElement>("[data-portal-theme]");
    if (!target || !shell) return;
    const measure = () => shell.style.setProperty("--portal-header-height", `${target.offsetHeight}px`);
    measure();
    const observer = new ResizeObserver(measure); observer.observe(target);
    return () => { observer.disconnect(); shell.style.removeProperty("--portal-header-height"); };
  }, []);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") { event.preventDefault(); input.current?.focus(); input.current?.select(); }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  const night = preferences.profile.colourMode === "night";
  return <header ref={header} className={styles.header} aria-label={`${context} header`}>
    <TLinkWorkspaceBar current={preferences.workspace} user={preferences.user} organisation={organisation} displayName={displayName} onBeforeSwitch={onPortalSwitch} />
    <div className={styles.bar}>
      <div className={styles.brand}><TLinkBrand context={context} /></div>
      <form className={styles.search} role="search" aria-label={destinations ? "Find in workspace" : "Search workspace jobs"}
        onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setSearchOpen(false); }}
        onKeyDown={event => {
          if (event.key === "Escape" && showMatches) { event.preventDefault(); setSearchOpen(false); setHighlight(-1); input.current?.focus(); }
        }}
        onSubmit={event => {
          event.preventDefault();
          const selected = showMatches && (matches[highlight] || matches.find(item => item.label.toLowerCase() === term) || (!canSearchJobs && matches[0]));
          if (selected) choose(selected.id);
          else if (canSearchJobs && onSearch(query.trim())) { setSearchOpen(false); setHighlight(-1); }
        }}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg>
        <input ref={input} type="search" aria-label={searchLabel} placeholder={destinations && canSearchJobs ? "Jobs or sections" : searchLabel} value={query} maxLength={120}
          onFocus={() => setSearchOpen(true)}
          onChange={event => { setQuery(event.target.value); setSearchOpen(true); setHighlight(-1); }}
          role={destinations ? "combobox" : undefined} aria-autocomplete={destinations ? "list" : undefined}
          aria-controls={showMatches ? "workspace-results" : undefined} aria-expanded={destinations ? showMatches : undefined}
          aria-activedescendant={showMatches && matches[highlight] ? "workspace-result-" + matches[highlight].id : undefined}
          onKeyDown={event => {
            if (!showMatches || !matches.length || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
            event.preventDefault();
            const index = event.key === "ArrowDown" ? (highlight + 1) % matches.length : (highlight <= 0 ? matches.length : highlight) - 1;
            setHighlight(index);
            event.currentTarget.form?.querySelector("#workspace-result-" + matches[index].id)?.scrollIntoView({ block: "nearest" });
          }} />
        <button type="submit" aria-label="Search workspace" disabled={!canSearchJobs && !matches.length}>{canSearchJobs ? "Search" : "Open"}</button><kbd>Ctrl K</kbd>
        {showMatches && <div className={styles.results}>
          <div role="listbox" id="workspace-results" aria-label="Workspace sections">
            {matches.map((item, index) => <button key={item.id} type="button" role="option" tabIndex={-1}
              aria-selected={highlight === index} id={"workspace-result-" + item.id}
              onMouseDown={event => event.preventDefault()} onClick={() => choose(item.id)}>{item.label}<span aria-hidden="true">→</span></button>)}
          </div>
          {!matches.length && !canSearchJobs && <p role="status">No matching section</p>}
          {canSearchJobs && <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => {
            if (onSearch(query.trim())) { setSearchOpen(false); setHighlight(-1); }
          }}>Search jobs for “{query.trim()}”</button>}
        </div>}
      </form>
      <div className={styles.actions}
        onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setAccountOpen(false); }}
        onKeyDown={event => {
          if (accountOpen && event.key === "Escape") {
            setAccountOpen(false);
            accountButton.current?.focus();
          }
        }}>
        {notificationControl ?? (onNotifications && <button type="button" className={styles.bell} aria-label={notificationCount === undefined ? "Open notifications" : `Open inbox, ${notificationCount} unread alerts`} title="Notifications" onClick={onNotifications}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0v7l-2 3h16l-2-3zM10 21h4M12 1v1"/></svg>{notificationCount !== undefined && notificationCount > 0 && <strong>{notificationCount}</strong>}
        </button>)}
        <button type="button" className={styles.mode} aria-label="Night mode" aria-pressed={night} title={night ? "Switch to day mode" : "Switch to night mode"} disabled={preferences.loading || preferences.savingProfile} onClick={() => void preferences.saveProfile({ ...preferences.profile, colourMode: night ? "day" : "night" })}>
          <span data-selected={!night}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="12" cy="12" r="3.3"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5"/></svg></span>
          <span data-selected={night}><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.4 15.1A8.7 8.7 0 0 1 8.9 3.6 8.8 8.8 0 1 0 20.4 15.1Z"/></svg></span>
        </button>
        <button className={styles.accountToggle} type="button" ref={accountButton} aria-expanded={accountOpen}
          onClick={() => setAccountOpen(value => !value)}>{accountOpen ? "Close" : "Account"}</button>
        <div className={styles.accountPanel} role="group" aria-label="Account options" hidden={!accountOpen}>
          {destinations && <div className={styles.identity}><strong>{displayName}</strong><span>{organisation}</span></div>}
          {onProfile && <button type="button" className={styles.profile} onClick={() => { setAccountOpen(false); onProfile(); }}>{preferences.user && <PortalProfileAvatar workspace={preferences.workspace} user={preferences.user} name={displayName}/>}<span>My profile</span></button>}
          <button type="button" aria-label="Workspace settings" onClick={() => { setAccountOpen(false); onSettings(); }}>Workspace settings</button>
          <a className={styles.app} href="/direct-trade/field-app" aria-label="Get the TLink app"><Image src="/tlink-icon-192.png" width={24} height={24} alt=""/><span>Get the app</span></a>
          <div className={styles.aea}><AeaProductLink placement="trade-portal" /></div>
          <button type="button" onClick={onSignOut}>Sign out</button>
        </div>
      </div>
    </div>
    {preferences.error && <p role="alert" className={styles.error}>{preferences.error} <button type="button" onClick={onSettings}>Open settings</button></p>}
  </header>;
}
