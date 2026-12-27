"use client";

import { useEffect, useState } from "react";
import { useTradeBusinessFetch } from "./TradeBusinessProvider";
import type { TradeTeamPermissions } from "./TradeTeamSettings";
import styles from "./TradeTeamSettings.module.css";

export type AccessRole = { id: string; revision: number; name: string; permissions: TradeTeamPermissions };

export function TradeTeamRolePicker({ headers, busy, setBusy, draft, selected, changes, canGrant, onSelect }: {
  headers: () => Promise<{ Authorization: string }>;
  busy: boolean;
  setBusy: (operation: string) => void;
  draft: TradeTeamPermissions;
  selected?: AccessRole;
  changes: string[];
  canGrant: (permissions: TradeTeamPermissions) => boolean;
  onSelect: (role?: AccessRole) => void;
}) {
  const fetch = useTradeBusinessFetch();
  const [roles, setRoles] = useState<AccessRole[]>();
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function loadRoles() {
      const response = await fetch("/api/trade-team?view=access_roles", { headers: await headers(), cache: "no-store", signal });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || "Could not load business roles.");
      if (!signal.aborted) { setRoles(result.roles); setError(""); }
    }
    void loadRoles().catch(caught => {
      if (!signal.aborted) setError(caught instanceof Error ? caught.message : "Could not load business roles.");
    });
    return () => controller.abort();
  }, [fetch, headers, reload]);

  const saved = roles?.find(role => role.id === selected?.id);
  const stale = selected && roles && saved?.revision !== selected.revision;
  const restricted = roles?.some(role => !canGrant(role.permissions)) || !canGrant(draft);
  async function change(operation: "add" | "update" | "remove") {
    if (busy || !roles || (operation !== "add" && (!saved || stale))) return;
    const removing = operation === "remove";
    if (operation !== "add" && !window.confirm(removing
      ? "Remove " + saved?.name + " from the role list? Existing staff keep their current access."
      : "Replace " + saved?.name + " with every switch shown here, including individual changes? Existing staff keep their current access.")) return;
    setBusy("role"); setError(""); setMessage("");
    try {
      const response = await fetch("/api/trade-team", {
        method: "POST", headers: { ...await headers(), "Content-Type": "application/json" },
        body: JSON.stringify({
          action: removing ? "remove_access_role" : "save_access_role",
          ...(operation !== "add" && { accessRoleId: saved?.id, accessRoleRevision: saved?.revision }),
          ...(!removing && { name: name.trim() || saved?.name, permissions: draft }),
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || "Could not save the business role.");
      setRoles(result.roles);
      setName("");
      onSelect(result.roles.find((role: AccessRole) => role.id === result.savedId));
      setMessage(removing ? "Role removed. Existing staff access is unchanged." : "Role saved. Save the team member separately to apply these permissions.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save the business role.");
    } finally { setBusy(""); }
  }
  return <section className={styles.permissionEditor} aria-label="Business roles">
    {roles?.length ? <div className={styles.presets} role="group" aria-label="Your saved roles">
      {roles.map(role => <button type="button" key={role.id} disabled={busy || !canGrant(role.permissions)}
        aria-pressed={role.id === selected?.id && !stale} className={role.id === selected?.id && !stale ? styles.primary : styles.secondary}
        onClick={() => { setName(""); setMessage(""); onSelect(role); }}>{role.name}</button>)}
    </div> : null}
    {restricted && <p className={styles.hint}>Only the owner or someone with all the access in a role can save or apply it. You can still adjust individual switches within your authority.</p>}
    {selected && <div className={styles.hint}>
      <strong>{selected.name}</strong> · {changes.length ? "Individual changes" : "No individual changes"}
      {changes.length > 0 && <ul className={styles.changes}>{changes.map(item => <li key={item}>{item}</li>)}</ul>}
      {stale && <p role="alert">This role changed or was removed. Choose a current role or keep these switches as individual access.</p>}
      <button type="button" className={styles.secondary} disabled={busy} onClick={() => onSelect()}>Keep switches without role</button>
    </div>}
    {error && <p className={styles.error} role="alert">{error} <button type="button" disabled={busy} onClick={() => setReload(value => value + 1)}>Reload roles</button></p>}
    {message && <p role="status">{message}</p>}
    <details className={styles.permissionSection}>
      <summary>Save or manage business roles</summary>
      <p className={styles.hint}>Choose a preset or change the switches below, then save them as a role for this business. Select that role for each person and add any individual permissions. Updating a role only changes future selections.</p>
      <label>Role name<input value={name} maxLength={60} placeholder={selected?.name || "e.g. Site inspector"}
        onChange={event => setName(event.target.value)} onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} /></label>
      <div className={styles.actions}>
        <button type="button" className={styles.secondary} disabled={busy || !roles || !name.trim() || !canGrant(draft)} onClick={() => void change("add")}>Save new role</button>
        {saved && !stale && canGrant(saved.permissions) && <>
          <button type="button" className={styles.secondary} disabled={busy || !canGrant(draft)} onClick={() => void change("update")}>Update {saved.name}</button>
          <button type="button" className={styles.secondary} disabled={busy} onClick={() => void change("remove")}>Remove {saved.name}</button>
        </>}
      </div>
    </details>
  </section>;
}
