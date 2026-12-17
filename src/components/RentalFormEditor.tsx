"use client";

import { useEffect, useRef, useState } from "react";
import type { ExtraQuestion, RentalFormKind, RentalMaster, RentalQuestion } from "@/lib/rental-form-types";
import styles from "./CreditexActivityWorkPackGovernance.module.css";

const forms: Record<RentalFormKind, string> = {
  minimum_standards: "Rental minimum standards",
  electrical_visual: "Electrical visual inspection",
  electrical: "Electrical safety check (inspection and testing)",
  gas: "Gas safety check",
};
const endpoint = "/api/trade-activity-forms";
type Preview = { pages: string[][]; url: string };
type Props = {
  api: (path: string, init?: RequestInit) => Promise<Record<string, unknown>>;
  actorMode: "creditex" | "admin";
  onDirtyChange: (dirty: boolean) => void;
};

function invalidChoices(choices: string[]) {
  const labels = choices.map(choice => choice.trim().toLowerCase());
  return labels.includes("") || new Set(labels).size !== labels.length;
}

export function RentalFormEditor({ api, actorMode, onDirtyChange }: Props) {
  const [master, setMaster] = useState<RentalMaster>();
  const [index, setIndex] = useState(0);
  const [search, setSearch] = useState("");
  const term = search.trim().toLowerCase();
  const matches = master?.questions.flatMap((question, number) =>
    [question.section, question.label, ...question.extras.map(extra => extra.label)].some(value => value.toLowerCase().includes(term))
      ? [number] : []) || [];
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [page, setPage] = useState(0);
  const map = useRef<HTMLDivElement>(null);
  const current = master?.questions[index];
  const locations = new Map<string, number[]>();
  preview?.pages.forEach((keys, i) => keys.forEach(key => locations.set(key, [...(locations.get(key) || []), i + 1])));
  const sections = [...new Set(matches.map(i => master?.questions[i].section))];
  const nodes = master?.questions.flatMap((q, i) => [q, ...q.extras].map(node => ({ ...node, index: i }))) || [];
  const showingPdf = !!preview && page > 0;
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);
  useEffect(() => {
    const root = map.current;
    const active = root?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!root || !active) return;
    const offset = active.getBoundingClientRect().top - root.getBoundingClientRect().top;
    if (offset < 0 || offset + active.offsetHeight > root.clientHeight) root.scrollTop += offset - 12;
  }, [index, page, master?.kind]);

  function choose(i: number) {
    setPage(0);
    setSearch("");
    setIndex(i);
  }
  const mark = (value: boolean) => { setDirty(value); onDirtyChange(value); };

  async function request(kind: RentalFormKind, action: "open" | "preview" | "publish" = "open") {
    const publish = action === "publish";
    const submit = action !== "open";
    if (busy || (!submit && dirty && !window.confirm("Discard unsaved changes to this rental form?"))) return;
    if (submit && master) {
      const invalid = master.questions.findIndex(q => !q.label.trim() || invalidChoices(q.options.map(o => o.label)) ||
        q.extras.some(extra => !extra.label.trim() || (extra.type === "select" && (extra.options.length < 2 || invalidChoices(extra.options)))));
      if (invalid !== -1) {
        setSearch("");
        setIndex(invalid);
        setMessage("Enter a question and use at least two distinct, non-empty choices for each list.");
        return;
      }
    }
    setBusy(true);
    setMessage("");
    try {
      const result = submit && master
        ? await api(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: publish ? "publish_rental_master" : "preview_rental_master", kind, actorMode, expectedVersion: master.version, questions: master.questions }) })
        : await api(endpoint + "?view=rental_master&actorMode=" + actorMode + "&kind=" + kind);
      if (action === "preview") {
        const sample = result.preview as { pages: string[][]; pdf: string };
        if (!sample?.pages?.length || !sample.pdf) throw new Error("Could not create a report preview.");
        const bytes = Uint8Array.from(atob(sample.pdf), c => c.charCodeAt(0));
        const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
        setPreview({ pages: sample.pages, url });
        const position = sample.pages.findIndex(keys => current && keys.includes(current.key));
        setPage(index > 0 && position >= 0 ? position + 1 : 1);
        return;
      }
      const next = result.master as RentalMaster;
      if (!next || next.kind !== kind || !next.questions?.length) throw new Error("Could not verify the rental form.");
      setPreview(undefined);
      setPage(0);
      setMaster(next);
      setSearch("");
      if (!publish) setIndex(0);
      mark(false);
      if (publish) setMessage("Published for new assessments and their reports.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not update this form.");
    } finally { setBusy(false); }
  }

  function change(patch: Partial<RentalQuestion>) {
    if (!master || busy) return;
    setPreview(undefined);
    setMaster({ ...master, questions: master.questions.map((q, i) => i === index ? { ...q, ...patch } : q) });
    setMessage("");
    mark(true);
  }
  function updateExtra(key: string, patch: Partial<ExtraQuestion>) {
    if (current) change({ extras: current.extras.map(item => item.key === key ? { ...item, ...patch } : item) });
  }
  function add(type: ExtraQuestion["type"]) {
    if (current) change({ extras: [...current.extras, { key: "extra_" + crypto.randomUUID(), type, required: false,
      label: type === "notes" ? "Notes" : "", options: type === "select" ? ["Yes", "No"] : [] }] });
  }

  return <section className={styles.builderSection + " " + styles.masterLibrary + " " + styles.rentalEditor} aria-label="Rental form editor">
    <header><h2>Rental forms</h2></header>
    <div className={styles.masterRowActions}>
      {(Object.keys(forms) as RentalFormKind[]).map(kind => <button type="button" key={kind} disabled={busy || master?.kind === kind}
        aria-pressed={kind === master?.kind} onClick={() => void request(kind)}>{forms[kind]}</button>)}
    </div>
    <div role="status">{busy ? "Working…" : message}</div>
    {master && current && <fieldset disabled={busy} className={styles.masterCreate}>
      <legend>{forms[master.kind]} · {master.version ? "Published version " + master.version : "Built-in form"}</legend>
      <div className={styles.masterRowActions}>
        <button type="button" aria-pressed={!showingPdf} onClick={() => setPage(0)}>Mind map</button>
        <button type="button" aria-pressed={showingPdf} onClick={() => preview ? setPage(locations.get(current.key)?.[0] || 1) : void request(master.kind, "preview")}>Preview report</button>
        {showingPdf && <a href={preview.url + "#page=" + page} target="_blank" rel="noreferrer">Open PDF</a>}
      </div>
      {showingPdf && <small>Sample only. Answers, photos and repeated checks can change the page numbers. Select a question to edit it.</small>}
      <div className={styles.rentalLayout}>
        <aside className={styles.rentalOutline} aria-label={showingPdf ? "Report pages" : "Form mind map"}>
          {!showingPdf && <label>Find a question<input type="search" placeholder="Section or question" value={search} onChange={event => setSearch(event.target.value)} /></label>}
          <div ref={map} className={styles.rentalBranches}>
            {showingPdf ? preview.pages.map((keys, i) =>
              <div key={i}>
                <button type="button" aria-current={page === i + 1} onClick={() => setPage(i + 1)}>Page {i + 1}</button>
                {keys.map(key => {
                  const node = nodes.find(item => item.key === key);
                  return node && <button type="button" key={key} onClick={() => choose(node.index)}>{node.label}</button>;
                })}
              </div>) : sections.map(section =>
              <div key={section}>
                <strong>{section}</strong>
                {matches.filter(i => master.questions[i].section === section).map(i => {
                  const q = master.questions[i];
                  return <button key={q.key} type="button" aria-current={index === i} onClick={() => choose(i)}>
                    {i + 1}. {q.label || "Untitled question"}
                    {q.extras.map(extra => <small key={extra.key}>↳ {extra.label || "New question"}</small>)}
                    {locations.has(q.key) && <small>PDF · {locations.get(q.key)?.join(", ")}</small>}
                  </button>;
                })}
              </div>)}
            {!showingPdf && !matches.length && <div role="status">No matching questions</div>}
          </div>
        </aside>
        {showingPdf ? <iframe key={page} title={"Sample report page " + page} src={preview.url + "#page=" + page + "&view=FitH"} /> :
        <div className={styles.masterCreate}>
      <div className={styles.masterRowActions}>
        <button type="button" disabled={index === 0} onClick={() => { setSearch(""); setIndex(index - 1); }}>Previous</button>
        <strong>{current.section} · Question {index + 1} of {master.questions.length}</strong>
        <button type="button" disabled={index + 1 === master.questions.length} onClick={() => { setSearch(""); setIndex(index + 1); }}>Next</button>
      </div>
      <label>Question<textarea rows={2} maxLength={500} value={current.label} onChange={event => change({ label: event.target.value })} /></label>
      <label>Guidance<textarea rows={2} maxLength={2000} value={current.help} onChange={event => change({ help: event.target.value })} /></label>
      {current.options.length > 0 && <p>Change the wording while keeping the meaning of each result. Required checks and sign-off rules stay in place.</p>}
      {current.options.map((choice, i) => <label key={choice.value}>Answer for {choice.value.replaceAll("_", " ")}
        <input value={choice.label} maxLength={500} onChange={event => change({ options: current.options.map((option, j) =>
          i === j ? { ...option, label: event.target.value } : option) })} /></label>)}
      {current.notes !== undefined && <label><input type="checkbox" checked={current.notes}
        onChange={event => change({ notes: event.target.checked })} /> Include optional report notes</label>}
      {current.extras.map((extra, i) => <fieldset key={extra.key} className={styles.masterCreate}>
        <legend>{extra.type === "notes" ? "Notes" : extra.type === "select" ? "Multiple choice" : "Text answer"} · {i + 1}</legend>
        <label>Report question<input maxLength={240} value={extra.label} onChange={event => updateExtra(extra.key, { label: event.target.value })} /></label>
        {extra.options.map((option, j) => <div className={styles.masterRowActions} key={j}>
          <label>Choice {j + 1}<input maxLength={100} value={option} onChange={event =>
            updateExtra(extra.key, { options: extra.options.map((v, pos) => pos === j ? event.target.value : v) })} /></label>
          <button type="button" disabled={extra.options.length <= 2} onClick={() =>
            updateExtra(extra.key, { options: extra.options.filter((_, pos) => pos !== j) })}>Remove choice</button>
        </div>)}
        {extra.type === "select" && <button type="button" disabled={extra.options.length >= 30} onClick={() =>
          updateExtra(extra.key, { options: [...extra.options, ""] })}>Add choice</button>}
        <label><input type="checkbox" checked={extra.required} onChange={event => updateExtra(extra.key, { required: event.target.checked })} /> Required</label>
        <button type="button" className={styles.masterDelete} onClick={() => change({ extras: current.extras.filter(item => item.key !== extra.key) })}>Remove {extra.type === "notes" ? "notes" : "question"}</button>
      </fieldset>)}
      {current.extras.length < 12 && <div className={styles.masterRowActions}>
        <button type="button" onClick={() => add("text")}>Add text question</button>
        <button type="button" onClick={() => add("select")}>Add multiple choice</button>
        <button type="button" onClick={() => add("notes")}>Add notes</button>
      </div>}
        </div>}
      </div>
      <div className={styles.masterSaveBar}><span>{dirty ? "Unsaved changes · " : ""}Publishing updates new assessments only.</span>
        <div className={styles.masterRowActions}>
          {dirty && <button type="button" onClick={() => void request(master.kind)}>Discard changes</button>}
          <button type="button" className={styles.masterPrimaryAction} disabled={!dirty} onClick={() => void request(master.kind, "publish")}>Save and publish</button>
        </div>
      </div>
    </fieldset>}
  </section>;
}
