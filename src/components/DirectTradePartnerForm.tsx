"use client";

/* eslint-disable @next/next/no-img-element */

import { FormEvent, useEffect, useState } from "react";
import {
  browserPopupRedirectResolver,
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
  type User,
} from "firebase/auth";
import { isValidAbn, normalizeAbn } from "@/lib/trade-abn";
import { firebaseAuth } from "@/lib/firebase-client";
import { requestTLinkPasswordReset, tlinkPasswordResetErrorMessage } from "@/lib/tlink-password-reset-client";
import { FirebaseMfaChallenge, useFirebaseMfaChallenge } from "./FirebaseMfa";
import { Field } from "./ComparatorChrome";
import { useTradeBusinessFetch } from "./TradeBusinessProvider";
import styles from "./DirectTradePartnerForm.module.css";
import { AUSTRALIAN_STATE_CODES } from "@/lib/australian-postcodes.mjs";
import { TRADE_SERVICE_OPTIONS } from "@/lib/energy-service-catalogue.mjs";

import {
  AustralianAddressLookup,
  type AustralianAddressSuggestion,
} from "./AustralianAddressLookup";

const states = AUSTRALIAN_STATE_CODES;
const categories = TRADE_SERVICE_OPTIONS;

type PartnerType = "installer" | "supplier";
type AuthMode = "create" | "signin";

type SavedProfile = {
  businessName?: string;
  abn?: string;
  addressLine1?: string;
  suburb?: string;
  addressState?: string;
  postcode?: string;
  contactName?: string;
  phone?: string;
  partnerType?: PartnerType;
  businessWebsite?: string;
  serviceStates?: string[];
  capabilities?: string[];
  summary?: string;
};

function authMessage(error: unknown) {
  const code = typeof error === "object" && error && "code" in error ? String(error.code) : "";
  if (code.includes("email-already-in-use")) return "That email already has an account. Choose Sign in instead.";
  if (code.includes("invalid-email")) return "Check the email spelling and include the full address, for example name@gmail.com.";
  if (code.includes("invalid-credential") || code.includes("wrong-password")) return "The email or password was not recognised. Check both, use Reset password or try Continue with Google if you used Google to sign up.";
  if (code.includes("network-request-failed")) return "Check your internet connection, then try again.";
  if (code.includes("user-disabled")) return "This account is disabled. Contact TLink support about restoring access.";
  if (code.includes("weak-password")) return "Choose a stronger password with at least eight characters.";
  if (code.includes("popup-closed")) return "Google sign-in was closed before it finished.";
  if (code.includes("popup-blocked")) return "Your browser blocked the Google sign-in window. Allow pop-ups and try again.";
  if (code.includes("too-many-requests")) return "Too many attempts were made. Wait a moment and try again.";
  return "The account action could not be completed. Please try again.";
}

function websiteIssue(raw: string) {
  if (!raw.trim()) return "";
  const message = "Enter the full website starting with https://, without login details, or leave it blank.";
  try {
    const url = new URL(raw.trim());
    return url.protocol === "https:" && url.hostname && !url.username && !url.password && url.href.length <= 300 ? "" : message;
  } catch {
    return message;
  }
}

export function DirectTradePartnerForm({ initialMode = "signin", onSaved, onCancel, onSignOut }: { initialMode?: AuthMode; onSaved: () => void; onCancel?: () => void; onSignOut: () => Promise<void> }) {
  const fetch = useTradeBusinessFetch();
  const { resolver, captureMfaError, clearMfaChallenge } = useFirebaseMfaChallenge();
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authMode, setAuthMode] = useState<AuthMode>(initialMode);
  const [authName, setAuthName] = useState("");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authStatus, setAuthStatus] = useState("");
  const [authAttempted, setAuthAttempted] = useState(false);
  const [partnerType, setPartnerType] = useState<PartnerType>("installer");
  const [businessName, setBusinessName] = useState("");
  const [abn, setAbn] = useState("");
  const [addressLine1, setAddressLine1] = useState("");
  const [suburb, setSuburb] = useState("");
  const [addressState, setAddressState] = useState("");
  const [postcode, setPostcode] = useState("");
  const [businessWebsite, setBusinessWebsite] = useState("");
  const [serviceStates, setServiceStates] = useState<string[]>([]);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [partnerNotes, setPartnerNotes] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [consent, setConsent] = useState(false);
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState("");
  const [statusType, setStatusType] = useState<"" | "ok" | "err">("");
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [profileRetry, setProfileRetry] = useState(0);
  const [profileAttempted, setProfileAttempted] = useState(false);

  useEffect(() => onAuthStateChanged(firebaseAuth, (nextUser) => {
    setUser(nextUser);
    setAuthReady(true);
    if (!nextUser) {
      setProfileLoaded(false);
      setProfileSaved(false);
      setPartnerType("installer");
    }
  }), []);

  useEffect(() => {
    if (!user || profileLoaded) return;
    let cancelled = false;
    async function loadProfile() {
      setProfileError("");
      setName((current) => current || user?.displayName || "");
      setAuthEmail(user?.email || "");
      try {
        const token = await user!.getIdToken();
        const response = await fetch("/api/trade-profile", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "Your business profile could not be loaded.");
        const profile = result.profile as SavedProfile | null;
        if (!cancelled && response.ok && profile) {
          setBusinessName(profile.businessName || "");
          setAbn(profile.abn || "");
          setAddressLine1(profile.addressLine1 || "");
          setSuburb(profile.suburb || "");
          setAddressState(profile.addressState || "");
          setPostcode(profile.postcode || "");
          setName(profile.contactName || user?.displayName || "");
          setPhone(profile.phone || "");
          const savedPartnerType =
            profile.partnerType === "supplier" ? "supplier" : "installer";
          setPartnerType(savedPartnerType);
          setBusinessWebsite(profile.businessWebsite || "");
          setServiceStates(Array.isArray(profile.serviceStates) ? profile.serviceStates : []);
          setSelectedCategories(Array.isArray(profile.capabilities) ? profile.capabilities : []);
          setPartnerNotes(profile.summary || "");
          setConsent(true);
          setProfileSaved(Boolean(
            profile.businessName
            && /^\d{11}$/.test(profile.abn || "")
            && profile.addressLine1
            && profile.suburb
            && profile.addressState
            && /^\d{4}$/.test(profile.postcode || ""),
          ));
        }
      } catch (error) {
        if (!cancelled) setProfileError(error instanceof Error ? error.message : "Your business profile could not be loaded.");
      } finally {
        if (!cancelled) setProfileLoaded(true);
      }
    }
    void loadProfile();
    return () => { cancelled = true; };
  }, [fetch, profileLoaded, profileRetry, user]);

  function toggle(value: string, current: string[], setCurrent: (values: string[]) => void) {
    setCurrent(current.includes(value) ? current.filter((item) => item !== value) : [...current, value]);
  }

  async function useGoogle() {
    setAuthBusy(true);
    setAuthStatus("Opening secure Google sign-in...");
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      await signInWithPopup(firebaseAuth, provider, browserPopupRedirectResolver);
      setAuthStatus("Google account connected. Complete the business profile below.");
    } catch (error) {
      if (!captureMfaError(error)) setAuthStatus(authMessage(error));
    } finally {
      setAuthBusy(false);
    }
  }

  async function sendVerification(account: User, accountNotice = "") {
    try {
      await sendEmailVerification(account, {
        url: new URL("/direct-trade/dashboard", window.location.origin).toString(),
      });
      setAuthStatus(`${accountNotice}We sent a verification link to ${account.email}. Check your inbox and junk/spam folder, confirm your email, then return to TLink. You must verify your email before opening your workspace. You can complete your business details now.`);
    } catch (error) {
      setAuthStatus(`${accountNotice}Your account is created, but the verification email could not be sent. ${authMessage(error)} Use Resend verification email below. Your business details are kept here.`);
    }
  }

  async function resendVerification() {
    if (!user || user.emailVerified) return;
    setAuthBusy(true);
    setAuthStatus("Sending your verification email...");
    try {
      await sendVerification(user);
    } finally {
      setAuthBusy(false);
    }
  }

  const authIssues = {
    accountName: authMode === "create" && !authName.trim() ? "Enter your name." : "",
    email: !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(authEmail.trim()) ? "Enter a full email address, for example name@gmail.com." : "",
    password: authPassword.length < 8 ? "Use a password with at least eight characters." : "",
  };

  async function useEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = authEmail.trim().toLowerCase();
    const invalid = Object.entries(authIssues).find(([, issue]) => issue);
    if (invalid) {
      setAuthAttempted(true);
      setAuthStatus("");
      event.currentTarget.querySelector<HTMLInputElement>(`[name="${invalid[0]}"]`)?.focus();
      return;
    }
    setAuthAttempted(false);

    setAuthBusy(true);
    setAuthStatus(authMode === "create" ? "Creating your secure account..." : "Signing in...");
    try {
      if (authMode === "create") {
        const credential = await createUserWithEmailAndPassword(firebaseAuth, email, authPassword);
        setName(authName.trim());
        setAuthPassword("");
        let accountNotice = "";
        try {
          await updateProfile(credential.user, { displayName: authName.trim() });
        } catch {
          accountNotice = "Your account is created. The login display name could not be saved; your contact name is kept in the business details below. ";
        }
        await sendVerification(credential.user, accountNotice);
      } else {
        await signInWithEmailAndPassword(firebaseAuth, email, authPassword);
        setAuthStatus("Signed in. You can update the business profile below.");
      }
      setAuthPassword("");
    } catch (error) {
      if (!captureMfaError(error)) setAuthStatus(authMessage(error));
    } finally {
      setAuthBusy(false);
    }
  }

  async function resetPassword() {
    const email = authEmail.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      setAuthStatus("Enter your account email first, then choose Reset password.");
      return;
    }
    setAuthBusy(true);
    try {
      await requestTLinkPasswordReset(email, "/direct-trade/dashboard");
      setAuthStatus("Request accepted. If this email has a login, check Inbox and Spam for “Reset your TLink password” from TLink.");
    } catch (error) {
      setAuthStatus(tlinkPasswordResetErrorMessage(error));
    } finally {
      setAuthBusy(false);
    }
  }

  function selectBusinessAddress(selection: AustralianAddressSuggestion) {
    setAddressLine1([selection.addressLine2, selection.addressLine1].filter(Boolean).join(", "));
    setSuburb(selection.suburb);
    setAddressState(selection.addressState);
    setPostcode(selection.postcode);
  }

  const abnIssue = isValidAbn(abn) ? "" : abn.length > 11
    ? "An ABN has 11 digits. Remove the extra digits."
    : abn.length === 11 ? "These digits do not form a valid ABN. Check the number against your registration."
      : "Enter all 11 digits of the ABN. An ACN has only nine digits.";
  const profileIssues = {
    businessName: !businessName.trim() ? "Enter the business name registered to this ABN." : "",
    abn: abnIssue,
    addressLine1: !addressLine1.trim() ? "Enter the street number and name for your business." : "",
    suburb: !suburb.trim() ? "Enter the suburb or locality of the business address." : "",
    addressState: !addressState ? "Choose the state or territory of the business address." : "",
    postcode: !/^\d{4}$/.test(postcode.trim()) ? "Enter all four digits of the business postcode." : "",
    serviceStates: !serviceStates.length ? "Select at least one state or territory where you work." : "",
    capabilities: !selectedCategories.length ? "Select at least one type of work or product you offer." : "",
    businessWebsite: websiteIssue(businessWebsite),
    contactName: !name.trim() ? "Enter the name of the person managing this account." : "",
    phone: phone.replace(/\D/g, "").length < 8 ? "Enter a business contact number with at least eight digits." : "",
    consent: !consent ? "Read the account and contact agreement, then tick the box if you agree." : "",
  };

  type InputName = keyof typeof profileIssues | keyof typeof authIssues;
  function issueFor(field: InputName) {
    if (field === "email" || field === "password" || field === "accountName") return authAttempted && authIssues[field];
    return (profileAttempted || (field === "abn" && abn.length >= 11)) && profileIssues[field];
  }
  function control(field: InputName) {
    return { name: field, "aria-invalid": Boolean(issueFor(field)), "aria-describedby": issueFor(field) ? `trade-${field}-error` : undefined };
  }
  function hint(field: InputName) {
    const issue = issueFor(field);
    return issue ? <small className={styles.issue} id={`trade-${field}-error`}>{issue}</small> : null;
  }

  async function submitProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatusType("err");
    const invalid = Object.entries(profileIssues).find(([, issue]) => issue);
    if (invalid) {
      setProfileAttempted(true);
      setStatus("");
      const field = event.currentTarget.querySelector<HTMLElement>(invalid[0] === "abn" ? "#trade-abn" : `[name="${invalid[0]}"]`);
      if (invalid[0] === "businessWebsite") field?.closest("details")?.setAttribute("open", "");
      field?.focus();
      return;
    }
    setProfileAttempted(false);
    if (!user) { setStatus("Sign in before saving the business profile."); return; }

    setSending(true);
    setStatusType("");
    setStatus("Saving your TLink account...");
    const unconfirmed = "We could not confirm your business profile was saved. Check your internet connection and application status before trying again.";
    try {
      const token = await user.getIdToken();
      const response = await fetch("/api/trade-profile", {
        method: "POST",
        signal: AbortSignal.timeout(25000),
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          partnerType,
          businessName: businessName.trim(),
          abn,
          addressLine1: addressLine1.trim(),
          suburb: suburb.trim(),
          addressState,
          postcode: postcode.trim(),
          businessWebsite: businessWebsite.trim(),
          serviceStates,
          capabilities: selectedCategories,
          summary: partnerNotes,
          contactName: name.trim(),
          phone: phone.trim(),
          consent: true,
        }),
      });
      const result = await response.json();
      if (!response.ok || result?.ok !== true || typeof result.profile?.accessApproved !== "boolean" || typeof result.profile?.emailVerified !== "boolean") {
        setStatusType("err");
        setStatus(typeof result?.error === "string" && result.error.trim() ? result.error : unconfirmed);
        return;
      }
      setProfileSaved(true);
      setStatusType("ok");
      setStatus(
        result.profile?.accessApproved === true
          ? "Your business profile is saved and your approved workspace is ready."
          : result.profile?.emailVerified === false
            ? "Your business profile is saved. Confirm your email before opening your workspace. Check your inbox and junk/spam folder, then open your application status to see the business review decision."
            : "Your business profile has been submitted for review. Protected trade access remains locked until the ABN and required business evidence are approved.",
      );
      onSaved();
    } catch {
      setStatusType("err");
      setStatus(unconfirmed);
    } finally {
      setSending(false);
    }
  }

  if (resolver) return <FirebaseMfaChallenge resolver={resolver} onCancel={clearMfaChallenge} onComplete={() => { clearMfaChallenge(); setAuthStatus("Signed in securely."); }} />;

  return <section className={styles.setup} aria-label={user ? "Business setup" : "TLink sign in"}>
    <header className="crm-page-heading"><div><span>{user ? "Business setup" : "Welcome to TLink"}</span><h1>{user ? "Your business, ready to work" : "Your business starts here"}</h1><p>Free tools for your customers, jobs, team and compliance. No payment details required.</p></div>{onCancel && user && <button type="button" className="crm-back-button" onClick={onCancel}>Back to dashboard</button>}</header>

    {!authReady ? <section className="trade-auth-card trade-auth-loading" aria-live="polite"><span className="trade-auth-loader" aria-hidden="true" /><div><strong>Checking your secure sign-in</strong><p>Loading account options...</p></div></section> : !user ? <section className="trade-auth-card" aria-labelledby="trade-account-title">
      <div className="trade-auth-intro"><h2 id="trade-account-title">{authMode === "create" ? "Create your free TLink account" : "Sign in to your dashboard"}</h2><p>{authMode === "create" ? "Use Google or email, then add your ABN and business details for review. No payment details required." : "Use the same Google account or email you used to sign up."}</p><p>Joining someone else&apos;s team? <a href="/direct-trade/team">Open your team invitation</a> instead of creating a business.</p></div>
      <div className="trade-auth-panel">
        <button className="trade-google-button" type="button" onClick={useGoogle} disabled={authBusy}><img aria-hidden="true" alt="" src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg" />Continue with Google</button>
        <div className="trade-auth-divider"><span>or use email</span></div>
        <div className="trade-auth-tabs" role="group" aria-label="Email account action"><button type="button" aria-pressed={authMode === "create"} className={authMode === "create" ? "selected" : ""} onClick={() => { setAuthMode("create"); setAuthStatus(""); setAuthAttempted(false); }}>Create account</button><button type="button" aria-pressed={authMode === "signin"} className={authMode === "signin" ? "selected" : ""} onClick={() => { setAuthMode("signin"); setAuthStatus(""); setAuthAttempted(false); }}>Sign in</button></div>
        <form className="trade-email-form" onSubmit={useEmail} noValidate>
          {authMode === "create" && <Field label="Your name"><input type="text" {...control("accountName")} value={authName} onChange={(event) => setAuthName(event.target.value)} autoComplete="name" />{hint("accountName")}</Field>}
          <Field label="Business email" hint="Use an address you can open. Gmail is accepted."><input type="email" {...control("email")} value={authEmail} onChange={(event) => setAuthEmail(event.target.value)} autoComplete="email" />{hint("email")}</Field>
          <Field label="Password" hint="Use at least eight characters."><input type="password" minLength={8} {...control("password")} value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} autoComplete={authMode === "create" ? "new-password" : "current-password"} />{hint("password")}</Field>
          {authAttempted && Object.values(authIssues).some(Boolean) && <p className={styles.issue} role="alert">Check the highlighted account details before continuing.</p>}
          <button className="btn trade-account-submit" disabled={authBusy}>{authBusy ? "Please wait..." : authMode === "create" ? "Create free account" : "Sign in"}</button>
          {authMode === "signin" && <button className="trade-reset-link" type="button" onClick={resetPassword} disabled={authBusy}>Reset password</button>}
        </form>
        {authStatus && <p className="trade-auth-status" role="status">{authStatus}</p>}
      </div>
    </section> : !profileLoaded ? <section className="dashboard-state-card" role="status"><p>Loading your business details...</p></section> : profileError ? <section className="dashboard-state-card" role="alert"><h2>Business details could not be loaded</h2><p>{profileError}</p><button type="button" onClick={() => { setProfileLoaded(false); setProfileRetry(value => value + 1); }}>Try again</button></section> : <>
      <section className="trade-signed-in" aria-label="Signed in account"><div><span>{profileSaved ? "Business profile" : "Secure account connected"}</span><strong>{user.email}</strong><small>{profileSaved ? "Keep your business and contact details up to date." : "Complete the business profile to begin review."}</small></div><div className="trade-signed-in-actions"><a href="/direct-trade/security">Account security</a><button type="button" onClick={() => void onSignOut()}>Sign out</button></div></section>
      {!user.emailVerified && <section className="dashboard-state-card" aria-label="Confirm account email"><h2>Confirm your email</h2><p>Check your inbox and junk/spam folder for the verification link sent to {user.email}. You must verify your email before opening your workspace. You can complete your business details now. Email confirmation and business approval are separate steps.</p><button type="button" className="btn" disabled={authBusy} onClick={() => void resendVerification()}>{authBusy ? "Sending..." : "Resend verification email"}</button></section>}
      {authStatus && <p className="trade-auth-status" role="status">{authStatus}</p>}
      <form className="direct-trade-brief" onSubmit={submitProfile} noValidate>
        <section className="direct-trade-form-section" aria-labelledby="partner-business-title"><div className="direct-trade-form-heading"><span>Business details</span><h2 id="partner-business-title">Where you work and what you do</h2><p>A business address is required for account integrity and verification. Approved local business names, suburbs, postcodes and capabilities appear automatically in the local council trade directory. Your street address and private contact details are not included.</p></div><div className="direct-trade-field-grid trade-account-fields"><Field label="Business name"><input required type="text" {...control("businessName")} value={businessName} onChange={(event) => setBusinessName(event.target.value)} autoComplete="organization" />{hint("businessName")}</Field>
          <Field label="ABN">
          <input id="trade-abn" {...control("abn")} required type="text" inputMode="numeric" pattern="[0-9]{11}" value={abn}
            onChange={(event) => setAbn(normalizeAbn(event.target.value))} placeholder="11-digit ABN"
            />
          {hint("abn")}
        </Field>
          <div>
            <AustralianAddressLookup className="f" name="addressLine1" label="Business street address" required
              invalid={Boolean(issueFor("addressLine1"))} describedBy={control("addressLine1")["aria-describedby"]}
              value={addressLine1} onChange={setAddressLine1} onSelect={selectBusinessAddress} />
            {hint("addressLine1")}
          </div>
          <Field label="Suburb or locality"><input required type="text" {...control("suburb")} value={suburb} onChange={(event) => setSuburb(event.target.value)} autoComplete="address-level2" />{hint("suburb")}</Field>
          <Field label="State or territory"><select required {...control("addressState")} value={addressState} onChange={(event) => setAddressState(event.target.value)} autoComplete="address-level1"><option value="">Choose one</option>{states.map((value) => <option value={value} key={value}>{value}</option>)}</select>{hint("addressState")}</Field>
          <Field label="Postcode"><input required type="text" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} {...control("postcode")} value={postcode} onChange={(event) => setPostcode(event.target.value.replace(/\D/g, "").slice(0, 4))} autoComplete="postal-code" />{hint("postcode")}</Field></div>
          <fieldset className="partner-check-group"><legend>States and territories served</legend>{hint("serviceStates")}<div className="partner-chip-grid">{states.map((value) => <label className={serviceStates.includes(value) ? "selected" : ""} key={value}><input type="checkbox" {...control("serviceStates")} checked={serviceStates.includes(value)} onChange={() => toggle(value, serviceStates, setServiceStates)} />{value}</label>)}</div></fieldset>
          <fieldset className="partner-check-group"><legend>{partnerType === "installer" ? "Installation capabilities" : "Product categories"}</legend>{hint("capabilities")}<div className="partner-category-grid">{categories.map(([value, label]) => <label className={selectedCategories.includes(value) ? "selected" : ""} key={value}><input type="checkbox" {...control("capabilities")} checked={selectedCategories.includes(value)} onChange={() => toggle(value, selectedCategories, setSelectedCategories)} />{label}</label>)}</div></fieldset>
          <details><summary>Optional business details</summary><p>You can add your website and summary later by updating this business profile.</p><Field label="Business website" optional="optional" hint="Use the full address starting with https://"><input type="url" maxLength={300} {...control("businessWebsite")} value={businessWebsite} onChange={(event) => setBusinessWebsite(event.target.value)} inputMode="url" placeholder="https://example.com.au" />{hint("businessWebsite")}</Field>
          <Field label={partnerType === "installer" ? "Capabilities and credential summary" : "Products, warranties and support summary"} optional="optional" hint="Maximum 800 characters. Do not upload or paste licence documents, identity records, customer lists, wholesale price files or confidential contracts."><textarea maxLength={800} rows={5} value={partnerNotes} onChange={(event) => setPartnerNotes(event.target.value)} /></Field></details></section>
        <section className="direct-trade-form-section" aria-labelledby="partner-contact-title"><div className="direct-trade-form-heading"><span>Account contact</span><h2 id="partner-contact-title">Who manages this account?</h2><p>This person receives account, profile, verification and suitable-opportunity communication.</p></div><div className="direct-trade-field-grid"><Field label="Contact name"><input required type="text" {...control("contactName")} value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" />{hint("contactName")}</Field>
          <Field label="Account email"><input required type="email" value={user.email || ""} readOnly aria-readonly="true" /></Field>
          <Field label="Business contact number"><input required type="tel" {...control("phone")} value={phone} onChange={(event) => setPhone(event.target.value)} autoComplete="tel" />{hint("phone")}</Field></div><label className="direct-trade-consent"><input type="checkbox" {...control("consent")} checked={consent} onChange={(event) => setConsent(event.target.checked)} /><span>I agree that Australian Energy Assessments, as the operator of TLink, may maintain this business profile, display the approved business details described above to local councils and contact me about account activity, verification and suitable opportunities. Account creation does not replace licensing, accreditation, insurance or scheme requirements.</span></label>{hint("consent")}
          {profileAttempted && Object.values(profileIssues).some(Boolean) && <p className="direct-trade-form-status err" role="alert">Check the highlighted fields above. Your business details have not been submitted yet.</p>}
          <button className="btn direct-trade-submit" disabled={sending}>{sending ? "Saving..." : profileSaved ? "Update business profile" : "Submit business profile for review"}</button>{status && <p className={`direct-trade-form-status ${statusType}`} role={statusType === "err" ? "alert" : "status"}>{status}</p>}</section>
      </form>
    </>}
    <p className={styles.standards}>A valid ABN and the required business evidence must be supplied, reviewed and approved before trade tools become available. <a href="/direct-trade/standards">Marketplace and customer standards</a></p>
  </section>;
}
