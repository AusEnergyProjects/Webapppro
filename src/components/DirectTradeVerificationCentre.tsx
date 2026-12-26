"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { firebaseAuth } from "@/lib/firebase-client";
import { SiteFooter } from "./ComparatorChrome";
import { TLinkHeader } from "./TLinkChrome";
import styles from "./DirectTradeVerificationCentre.module.css";

type VerificationProfile = {
  businessName: string;
  partnerType: "installer" | "supplier";
  verificationStatus: string;
  businessApprovalApproved: boolean;
  emailVerified: boolean;
  addressLine1: string;
  suburb: string;
  addressState: string;
  postcode: string;
};

type EvidenceDocument = {
  id: string;
  category: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  expiryDate: string;
  status: string;
  createdAt: string;
};

const installerChecks = [
  { category: "business-registration", title: "Legal business identity", text: "Choose a business registration document that shows your registered name and ABN. Include your business address where available." },
  { category: "trade-licence", title: "Trade licence or registration", text: "Add the licence or registration relevant to each regulated work category." },
  { category: "insurance", title: "Insurance", text: "Choose a current insurance certificate showing the insured business, cover and expiry date." },
  { category: "scheme-approval", title: "Scheme-specific approval", text: "Add any installer approval required for certificates, rebates or program participation." },
];

const supplierChecks = [
  { category: "business-registration", title: "Legal business identity", text: "Confirm the supplying business and private business address. Personal identity is not requested here." },
  { category: "product-compliance", title: "Product compliance evidence", text: "Add relevant model certifications and installation conditions." },
  { category: "warranty", title: "Warranty pathway", text: "Add written warranty terms and the claim handling pathway." },
  { category: "australian-support", title: "Australian technical support", text: "Add evidence of local support, replacement pathways and escalation contacts." },
];

function reviewStatus(profile: VerificationProfile) {
  if (profile.businessApprovalApproved) return "Business approved";
  switch (profile.verificationStatus) {
    case "submitted": return "Submitted for review";
    case "under_review": return "Under review";
    case "needs_information": return "More information requested";
    case "rejected": return "Application rejected";
    case "expired": return "Verification expired";
    case "approved": return "Business approval needs confirmation";
    case "evidence_started": return "Evidence started";
    case "not_started": return "Not started";
    default: return "Check your application status";
  }
}

function documentIssue(file: File | null) {
  if (!file?.name) return "Choose a document from your photos or files.";
  if (!file.size) return "This file is empty. Save a new copy or take another photo.";
  if (!["application/pdf", "image/jpeg", "image/png"].includes(file.type)) {
    return "Choose a PDF, JPEG or PNG. For an iPhone HEIC photo, export it as a JPEG or PDF first.";
  }
  if (file.size > 8 * 1024 * 1024) return "This file exceeds 8 MB. Choose a smaller copy or reduce its size while keeping the text readable.";
  return "";
}
function formatBytes(value: number) {
  if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024))} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

export function DirectTradeVerificationCentre() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  useEffect(() => onAuthStateChanged(firebaseAuth, (nextUser) => {
    setUser(nextUser);
    setAuthReady(true);
  }), []);
  return <VerificationWorkspace key={user?.uid} user={user} authReady={authReady} />;
}

function VerificationWorkspace({ user, authReady }: { user: User | null; authReady: boolean }) {
  const [profile, setProfile] = useState<VerificationProfile | null>(null);
  const [documents, setDocuments] = useState<EvidenceDocument[]>([]);
  const [loading, setLoading] = useState(Boolean(user));
  const [saving, setSaving] = useState(false);
  const [category, setCategory] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [retry, setRetry] = useState(0);

  const authorisedFetch = useCallback(async (path: string, init: RequestInit = {}) => {
    if (!user) throw new Error("Sign in to continue.");
    const token = await user.getIdToken();
    return fetch(path, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` }, cache: "no-store" });
  }, [user]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    async function loadWorkspace() {
      setLoading(true);
      setError("");
      try {
        const [profileResponse, documentsResponse] = await Promise.all([
          authorisedFetch("/api/trade-profile"),
          authorisedFetch("/api/trade-verification/documents"),
        ]);
        const profileResult = await profileResponse.json().catch(() => ({}));
        const documentsResult = await documentsResponse.json().catch(() => ({}));
        if (!profileResponse.ok || !profileResult.ok) throw new Error(profileResult.error || "The business profile could not be loaded. Check your connection and try again.");
        if (!documentsResponse.ok || !documentsResult.ok || !Array.isArray(documentsResult.documents)) {
          throw new Error(documentsResult.error || "Verification documents could not be loaded. Check your connection and try again.");
        }
        if (!cancelled) {
          setProfile(profileResult.profile || null);
          setDocuments(documentsResult.documents);
        }
      } catch (loadError) {
        if (!cancelled) setError(loadError instanceof Error && !(loadError instanceof TypeError) ? loadError.message : "Check your internet connection, then try again.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void loadWorkspace();
    return () => { cancelled = true; };
  }, [user, authorisedFetch, retry]);

  const checks = profile?.partnerType === "supplier" ? supplierChecks : installerChecks;
  const categoryLabels = useMemo(() => new Map(checks.map((check) => [check.category, check.title])), [checks]);
  const selected = checks.find(check => check.category === category);
  const fileIssue = documentIssue(file);
  const categoryIssue = attempted && !selected;
  const showFileIssue = Boolean((attempted || file) && fileIssue);

  function clearFeedback() {
    setError("");
    setNotice("");
  }

  async function uploadDocument(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget;
    clearFeedback();
    setAttempted(true);
    if (!selected || !file || fileIssue) {
      form.querySelector<HTMLElement>(!selected ? "select" : 'input[type="file"]')?.focus();
      return;
    }
    setSaving(true);
    try {
      const body = new FormData();
      body.set("category", category);
      body.set("expiryDate", expiryDate);
      body.set("file", file);
      const response = await authorisedFetch("/api/trade-verification/documents", { method: "POST", body });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok || !result.document?.id) {
        setError(result.error || "We could not confirm this upload. Refresh the page and check your stored documents before trying again.");
        return;
      }
      setDocuments((current) => [result.document, ...current]);
      setProfile(current => current && current.verificationStatus !== "approved" ? { ...current, verificationStatus: "under_review" } : current);
      setAttempted(false);
      setCategory("");
      setExpiryDate("");
      setFile(null);
      form.reset();
      setNotice(`${result.document.fileName} uploaded under ${selected.title}. Australian Energy Assessments has been notified. You can add another document if needed.`);
    } catch {
      setError("We could not confirm this upload. Check your connection, refresh the page and check your stored documents before trying again.");
    } finally {
      setSaving(false);
    }
  }

  async function downloadDocument(document: EvidenceDocument) {
    setError("");
    try {
      const response = await authorisedFetch(`/api/trade-verification/documents?download=${encodeURIComponent(document.id)}`);
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error || "The document could not be downloaded.");
      }
      const url = URL.createObjectURL(await response.blob());
      const anchor = window.document.createElement("a");
      anchor.href = url;
      anchor.download = document.fileName;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : "The document could not be downloaded.");
    }
  }

  async function deleteDocument(document: EvidenceDocument) {
    if (saving || !window.confirm(`Remove ${document.fileName} from this verification workspace?`)) return;
    clearFeedback();
    setSaving(true);
    try {
      const response = await authorisedFetch(`/api/trade-verification/documents?id=${encodeURIComponent(document.id)}`, { method: "DELETE" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) throw new Error(result.error || "The document could not be removed. Check your stored documents before trying again.");
      const next = documents.filter((item) => item.id !== document.id);
      setDocuments(next);
      if (!next.length) setProfile(current => current && current.verificationStatus !== "approved" ? { ...current, verificationStatus: "submitted" } : current);
      setNotice("Document removed from private storage.");
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "The document could not be removed.");
    } finally {
      setSaving(false);
    }
  }

  return <main className={`wrap direct-trade-verification-page ${styles.centre}`}>
    <TLinkHeader active="verification" />
    {!authReady || loading ? <section className="dashboard-state-card" aria-live="polite"><p>Preparing the verification centre...</p></section> : !user ? <section className="dashboard-state-card"><span>Account required</span><h1>Sign in to manage verification</h1><p>Verification evidence belongs to the signed-in business account.</p><a className="btn" href="/direct-trade/dashboard?setup=business">Sign in or create an account</a></section> : error && !profile ? <section className="dashboard-state-card"><span>Verification unavailable</span><h1>We could not load this account</h1><p role="alert">{error}</p><button type="button" className="btn" onClick={() => setRetry(value => value + 1)}>Try again</button><a href="/direct-trade/dashboard">Return to dashboard</a></section> : !profile ? <section className="dashboard-state-card"><span>Profile required</span><h1>Complete the business profile first</h1><p>The private business address and role determine the correct verification pathway.</p><a className="btn" href="/direct-trade/dashboard?setup=business">Complete business profile</a></section> : <>
      <header className="verification-hero">
        <div><span>Verification centre</span><h1>{profile.businessName}</h1>
          <p>Upload business documents here for Australian Energy Assessments to review. Each upload notifies the review team. There is no separate submission step.</p>
        </div>
        <aside aria-live="polite"><span>Current status</span><strong>{reviewStatus(profile)}</strong>
          <small>{documents.length} {documents.length === 1 ? "document" : "documents"} stored privately.</small>
          {!profile.emailVerified && <small>Confirm your account email before opening your workspace.</small>}
          {profile.verificationStatus === "needs_information" && <small>Add the requested evidence below. If you are unsure what is missing, contact TLink support.</small>}
          {profile.verificationStatus === "expired" && <small>Add your current evidence for review.</small>}
          {profile.verificationStatus === "rejected" && <small>Contact TLink support about the decision before uploading more evidence.</small>}
          <a className={styles.jump} href="#verification-upload-title">Add a document</a>
        </aside>
      </header>
      <nav className="dashboard-subnav" aria-label="TLink account"><a href="/direct-trade/dashboard">Overview</a><a aria-current="page" href="/direct-trade/dashboard/verification">Verification centre</a><a href="/direct-trade/standards">Standards</a></nav>
      <section className="verification-summary" aria-label="Business verification summary"><article><span>Business</span><strong>{profile.businessName}</strong><small>{profile.suburb}, {profile.addressState} {profile.postcode}</small></article><article><span>Role pathway</span><strong>{profile.partnerType === "supplier" ? "Supplier or wholesaler" : "Trade or service business"}</strong><small>Evidence categories change with role and work category.</small></article><article><span>Privacy</span><strong>Private documents</strong><small>No public file links. Access is limited to your account and authorised reviewers.</small></article></section>
      <section className="dashboard-panel verification-checklist" aria-labelledby="verification-checklist-title"><div className="dashboard-panel-heading"><span>Evidence pathway</span><h2 id="verification-checklist-title">What the review will confirm</h2><p>Add only evidence relevant to the business role and proposed work.</p></div><div>{checks.map((check, index) => { const count = documents.filter((document) => document.category === check.category).length; return <article key={check.category}><span>{String(index + 1).padStart(2, "0")}</span><div><h3>{check.title}</h3><p>{check.text}</p></div><strong>{count ? `${count} uploaded` : "Not added"}</strong></article>; })}</div></section>
      <section className="verification-workspace" aria-labelledby="verification-upload-title">
        <form className="verification-upload" onSubmit={uploadDocument} noValidate aria-busy={saving}>
          <div className="dashboard-panel-heading"><span>Private evidence upload</span><h2 id="verification-upload-title">Add a document</h2><p>PDF, JPEG or PNG only, up to 8 MB. Do not upload personal identity records unless Australian Energy Assessments requests them separately.</p></div>
          <label>Evidence category
            <select value={category} onChange={(event) => { clearFeedback(); setCategory(event.target.value); }}
              disabled={saving} required aria-invalid={categoryIssue} aria-describedby="category-help">
              <option value="">Choose a category</option>
              {checks.map(check => <option value={check.category} key={check.category}>{check.title}</option>)}
            </select>
          </label>
          <p id="category-help" className={categoryIssue ? "form-error" : styles.hint} role={categoryIssue ? "alert" : undefined}>
            {categoryIssue ? "Choose the category that matches this document." : selected?.text || "For a registration certificate, choose Legal business identity."}
          </p>
          <label>Expiry date <small>optional</small><input type="date" disabled={saving} value={expiryDate} onChange={(event) => { clearFeedback(); setExpiryDate(event.target.value); }} /></label>
          <label className="verification-file">Document
            <input type="file" accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png" disabled={saving}
              onChange={(event) => { clearFeedback(); setFile(event.target.files?.[0] || null); }} required
              aria-invalid={showFileIssue} aria-describedby={showFileIssue ? "document-help document-error" : "document-help"} />
            <small id="document-help">{file ? `${file.name} (${formatBytes(file.size)})` : "Choose one PDF, JPEG or PNG file up to 8 MB"}</small>
          </label>
          {showFileIssue && <p className="form-error" id="document-error" role="alert">{fileIssue}</p>}
          <button className="btn" type="submit" disabled={saving}>{saving ? "Please wait..." : "Store document privately for review"}</button>
          {notice ? <p className="verification-notice" role="status">{notice}</p> : null}
          {error ? <p className="form-error" role="alert">{error}</p> : null}
        </form>
        <div className="verification-library">
          <div className="dashboard-panel-heading"><span>Evidence library</span><h2>Your stored documents</h2><p>Check that the correct document appears here after each upload.</p></div>
          {!documents.length ? <div className="verification-empty"><strong>No documents stored</strong><p>Start with business registration evidence, then add the role-specific items you already hold.</p></div> : <div className="verification-document-list">{documents.map((document) => <article key={document.id}><div><span>{categoryLabels.get(document.category) || "Evidence"}</span><strong>{document.fileName}</strong><small>{formatBytes(document.sizeBytes)} · Uploaded {new Date(document.createdAt).toLocaleDateString("en-AU")}{document.expiryDate ? ` · Expires ${new Date(`${document.expiryDate}T00:00:00`).toLocaleDateString("en-AU")}` : ""}</small></div><div><button type="button" onClick={() => void downloadDocument(document)}>Download</button><button type="button" disabled={saving} className="danger" onClick={() => void deleteDocument(document)}>Remove</button></div></article>)}</div>}
        </div>
      </section>
      <section className="verification-boundary"><div><span>Document privacy</span><h2>Private storage, no public document links</h2><p>Only your signed-in business account and authorised reviewers can access these documents. Uploading evidence does not grant approval.</p></div><aside><strong>Keep evidence useful</strong><ul><li>Use current, legible business documents</li><li>Add expiry dates where relevant</li><li>Remove superseded versions</li><li>Keep personal identity records out unless requested</li></ul><a className="btn" href="/direct-trade/dashboard">Return to dashboard</a></aside></section>
    </>}
    <SiteFooter>Verification status is an Australian Energy Assessments marketplace control and does not replace confirmation with the relevant issuing authority.</SiteFooter>
  </main>;
}
