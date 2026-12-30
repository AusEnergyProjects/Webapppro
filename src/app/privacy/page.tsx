import Link from "next/link";
import { AnalyticsPrivacyControl } from "@/components/AnalyticsConsent";
import { SiteFooter, SiteHeader } from "@/components/ComparatorChrome";
import { buildPlatformMetadata } from "@/lib/public-site";

export const metadata = buildPlatformMetadata({
  path: "/privacy",
  title: "Privacy notice | Australian Energy Assessments",
  description:
    "How Australian Energy Assessments collects, uses, protects and shares account, job, customer and integration information.",
});

const sections = [
  {
    title: "Who this notice covers",
    body: "Australian Energy Assessments operates the public energy tools and trade workspace. This notice covers visitors, households, trade businesses, team members and customers using secure trade workspace links. It explains the information used to provide the service and the choices available to you.",
  },
  {
    title: "Information we collect",
    body: "Depending on the service, we may hold account and business details, authorised customer contacts, service addresses, job and appointment records, quotes, invoices, accounting status, support messages, audit events and files deliberately supplied for a job. We collect only the information needed for the selected workflow.",
  },
  {
    title: "Address search",
    body: "When you start typing an address in a form, the partial address is sent through Australian Energy Assessments to the configured address-search provider, currently Google Maps, so matching Australian addresses can be shown. The provider processes that search text to return matches under its own terms. Australian Energy Assessments does not send address searches to website analytics or add them to its customer or job records. Choosing a result fills the street, suburb, state and postcode fields; you can enter the address manually if no suitable match appears. The selected or manually entered address is stored only if you continue and submit the form, under the sharing choices shown in that workflow.",
    googleAddressSearch: true,
  },
  {
    title: "Optional team location sharing",
    body: "Location sharing is off by default. When you start a shift, your business owner and staff with team management access can see your name, crew, selected vehicle and latest GPS position, time and available accuracy for dispatch. With your permission, the TLink mobile app collects location in the background, including while your phone is locked. Browser sharing only works while the sharing window is visible. Phone locations disappear from the map after two minutes without an update. You can stop at any time. On a phone you can also opt into recurring shifts on selected days in local time, pause for the day or turn off the schedule. Saving estimated mileage is a separate option. Mileage alone uses precise location in the background on your phone without sending positions to the team map. TLink saves the date and estimated distance on the phone for review in Expenses & mileage and does not save a route. Sharing ends automatically after your selected shift of up to 12 hours. TLink replaces the previous position and removes the share on stop or expiry. A paired vehicle can report during its driver’s shift. We keep vehicle connection details and the latest connection time until unpaired. Your tracker provider may collect data independently. The map provider receives requests for the displayed area. Businesses must tell drivers how tracking works and obtain the required permissions.",
  },
  {
    title: "Customer and job maps",
    body: "When an authorised business user opens a customer or job map, addresses for the displayed records are sent from their browser to Google Maps to locate pins. Customer names, contact details, job notes and job descriptions are not included in those address lookups. Google also receives the browser and network information needed to deliver its map. TLink keeps lookup results in memory while the map is open and does not save those coordinates in customer or job records. Existing account permissions continue to control which records and addresses are available. Users can keep working in the list view without opening a map. Measure uses Google Maps or, if unavailable, MapTiler. The active provider receives requests for the displayed area and the address you submit for lookup, including spelling corrections. Opening a separate Google satellite view shares the map centre with Google. Do not include names or contact details in an address search.",
    googleAddressSearch: true,
  },
  {
    title: "How information is used",
    body: "Information is used to provide comparisons and assessments, operate authorised trade workflows, schedule work, prepare quotes and invoices, request evidence, send service messages, reconcile provider status, prevent misuse, meet legal obligations and support account owners. We do not sell personal information or sell household leads.",
  },
  {
    title: "Wattzun AI conversations",
    body: "Up to 40 recent messages, a small conversation summary and the home profile you choose to complete are kept in that browser for up to 30 days so Wattzun AI can continue the discussion across Australian Energy Assessments pages. For an answer, the browser sends the current question, a bounded set of recent conversation turns and a bounded home-profile summary to Australian Energy Assessments' stateless guide endpoint. If you have completed steps in the home energy planner in the same browser tab, it may also send a bounded list of those saved plan answers so you do not need to repeat them. Planner photos, document attachments and contact details are not included in that question context. A PDF or modern Word document deliberately attached for analysis is sent to a separate same-site endpoint, checked as an energy quote or electricity or gas bill, processed transiently and not saved to server storage or sent to an external AI provider. Its filename and extracted text are not added to local chat history, although the short analysis result is retained with that browser's chat until it is cleared or expires. Newer details you tell Wattzun AI override conflicting profile or saved-plan answers. The question endpoint securely sends bounded question context and relevant maintained energy guidance to an external AI processing provider with provider-side response storage disabled. It does not create or read a server-side conversation record, and conversation text is not placed in analytics. You can edit the home profile or clear the browser copy at any time. A random first-party security cookie and short-lived, one-way security counters are used to limit automated misuse. They do not contain conversation text, a raw network address or a cross-device identity and are not used for advertising or visitor analytics. Wattzun AI does not use a visitor fingerprint. The separate basic website analytics described below requires your permission to use analytics cookies and never receives Wattzun AI content. Trade mode does not read a locally saved household profile or plan, another customer or job unless an authorised platform workflow explicitly supplies that context.",
  },
  {
    title: "Calling Wattzun in protected workspaces",
    body: "Authorised workspace users can choose Call Wattzun and allow microphone access. Spoken questions are recorded in short turns and sent to OpenAI for transcription. The current question and bounded conversation context are processed to prepare a reply, and the reply text is sent to OpenAI to generate the clearly identified AI voice. This assistant does not save recordings or conversations to our server. The conversation stays in the open assistant and is cleared when it is closed, the workspace changes or the user signs out. Voice, tone, pace and personality preferences are saved in that browser for the signed-in user and selected workspace. OpenAI applies its own processing and retention terms and may process information outside Australia. Hang up or close the assistant to stop microphone use. These calls do not call a customer, change workspace records or provide regulatory approval.",
  },
  {
    title: "Basic website analytics",
    body: "Australian Energy Assessments uses Google Analytics on public information pages to count visits and learn which information is useful. We also count public enquiries once our service confirms receipt. The count does not include your enquiry reference. Google Analytics receives the public page path and technical details such as browser, device and broad location. Google Analytics stays off until you choose Allow. If you agree, Google sets first-party analytics cookies on this browser for up to 90 days to recognise repeat visits. If you decline, the site does not create Google Analytics cookies. Your choice is stored locally in this browser when available. You can use the site either way. The site sends a manual page view when a public page path changes and turns off the tag's automatic initial page view. Measurement stays disabled on protected account, operations, job-link and report-link pages. We do not send Wattzun AI conversations, form answers, contact details, meter data or uploaded files to Google Analytics. Google signals, advertising storage and advertising personalisation are turned off. Google may process analytics data outside Australia, including in the United States. You can change your choice below. Turning analytics off stops future measurement and clears the analytics cookies on this site. A browser Do Not Track or Global Privacy Control request turns it off automatically.",
    analytics: true,
  },
  {
    title: "Optional Energy Guide contact requests",
    body: "Advice remains available without contact details. If a person explicitly asks Australian Energy Assessments to help with services, the guide creates a separate request containing only the contact, location, selected services, quote facts, explicit unknowns and consent choices entered in that form. It does not attach the raw conversation. Marketing consent is separate and off unless the person actively selects it. Assessment and rental safety enquiries stay with Australian Energy Assessments, including any additional services in the same request. Other requests go only to Australian Energy Assessments unless the person separately chooses trade sharing. A trade-sharing choice records exactly which fields may be disclosed and does not include uploaded files, bills, meter identifiers or raw conversation text.",
  },
  {
    title: "Protected leads and direct customers",
    body: "Australian Energy Assessments keeps the contact and property details entered in a household enquiry in a protected record so we can manage the request and help if needed. Assessment and rental safety enquiries are handled directly by Australian Energy Assessments and are not distributed to other TLink businesses, including when other services are selected in the same enquiry. For other upgrade enquiries, the quick upgrade options form shares the full property address, selected services and any message with approved TLink trade businesses whose services and active service area match the request. Email, name and phone are shared only when the household ticks those choices. Other trade request forms may offer different sharing choices, which are shown before the person agrees and sends the form. Home plans, PDFs, bills, meter data and uploaded documents stay private. Wholesalers do not receive household lead details.",
  },
  {
    title: "Connected services",
    body: "A trade account owner chooses whether to connect Google Calendar, Outlook, Xero, MYOB or QuickBooks. The trade workspace sends only the information needed for the chosen action. The trade workspace remains the operational source of truth, and connected providers apply their own privacy terms. The trade workspace does not offer payment-provider connections or initiate customer payments. Account owners can disconnect a connected calendar or accounting provider from the integration workspace.",
  },
  {
    title: "Business email connections",
    body: "If a trade account owner connects a Google or Microsoft mailbox, authorised team members can use that address for customer communications within their existing permissions. TLink reads the connected account identifier and email address and encrypts stored access and refresh tokens. The connection sends email; it does not read inbox messages or import replies. The provider receives the recipient, subject, message and attachments to send communications such as lead replies, quotes and invoices. TLink retains connection details and submission records, including sender, recipient, subject, acting user, time and provider result, for audit and duplicate-send protection. Disconnecting in business email settings clears the stored tokens and disables further use of the connection. It does not delete sent mail, customer documents or retained submission records. Provider account access can be revoked separately through Google or Microsoft. Contact us to request review or deletion of retained information.",
    googleApiData: true,
  },
  {
    title: "MYOB connection and financial information",
    body: "MYOB activation is subject to provider approval. When available, each business will authorise its own MYOB company file. The connection is limited to locating or creating the customer for a TLink invoice, creating a service invoice, reading its status and balance, and reading accounts and tax codes for mapping. MYOB information and credentials must not be supplied to AI development tools or used to train AI models. Disconnecting removes the stored connection credentials; it does not delete original invoices or records that need to remain for reconciliation, security or a documented legal purpose. Contact us to request a review or deletion of retained information. Security access records are retained for at least 365 days; other records are reviewed against their purpose rather than kept indefinitely.",
  },
  {
    title: "Hosting providers and overseas processing",
    body: "OpenAI Sites provides application hosting using Cloudflare infrastructure, including database and private file storage. Firebase Authentication, provided by Google, handles sign-in information and processes that authentication data in the United States. Hosting, support and other connected providers may also process information overseas. We assess these arrangements and apply contractual, access and security controls; we do not represent this service as exclusively hosted in Australia. Ask us for information about the providers and safeguards relevant to your account.",
  },
  {
    title: "Customer text messages",
    body: "A trade business can connect its own Twilio account to send service text messages to its existing customers. Twilio processes the sender and recipient numbers, message content and delivery information. The authorised business can see its conversation history in TLink. Permission and opt-out records are retained with that conversation; replying STOP prevents further service texts through this connection. This connection does not enrol a customer in a marketing campaign.",
  },
  {
    title: "Compliance audit calls",
    body: "Authorised compliance partner staff can call the customer linked to a job or case using their PC through the calling account connected and paid for by their organisation. Telnyx processes the phone numbers, call connection and audio. Before staff are connected, the customer hears why the call will be recorded and is asked to press 1 to agree. Without that agreement, the call ends without a recording. After agreement, the audit conversation is recorded and saved privately against that audit with its consent, time and integrity records. Only currently authorised audit staff and organisation administrators can play it, and playback access is logged. The calling provider also processes the recording before it is saved to the audit. These providers may process information outside Australia. Recordings are used for the job or case audit and related review, not advertising or automatic compliance approval. Contact us if you need another way to complete the audit or want to request access or correction.",
  },
  {
    title: "Five-minute call bookings",
    body: "The public booking page embeds Calendly. When you choose a call time, Calendly receives the name, email address, booking answers and scheduling details you enter, creates the calendar event for Australian Energy Assessments and sends the related booking notifications. Calendly applies its own privacy terms. Do not enter identity documents, payment details, access codes or unrelated private information in the booking questions.",
  },
  {
    title: "Files, photos and meter information",
    body: "Job evidence is attached only to the authorised job and must not include people, identity documents, number plates, account paperwork or unrelated private information. Customer evidence must relate directly to the requested work and is available only through the authorised job workflow.",
  },
  {
    title: "Emailing a home energy plan",
    body: "A household can request its personalised plan by email without creating an account. The email address is sent to our delivery provider only for the requested delivery. The customer PDF stays private and is not attached to trade notifications or copied into trade CRM leads. The household must confirm that the email address and selected trade-sharing choices are correct before submitting.",
  },
  {
    title: "Storage, security and retention",
    body: "Access is limited by account role and job ownership. Sensitive provider credentials are encrypted or stored as protected runtime secrets and are not placed in customer records. Information is retained only while needed for the service, security, dispute, accounting and legal obligations, then deleted or de-identified where practical.",
  },
  {
    title: "Your choices and contact",
    body: "You can request access to or correction of personal information, withdraw optional communication consent, disconnect a provider or ask a privacy question. Some records must be retained for security, accounting or legal reasons. Contact info@ausenergyassessments.com or call 1300 241 149 so the request can be verified and handled safely.",
  },
];

export default function PrivacyPage() {
  return (
    <main className="wrap trade-information-page">
      <SiteHeader active="direct-trade-dashboard" />
      <header className="trade-information-hero">
        <div>
          <span>Effective 30 December 2026</span>
          <h1>Privacy notice</h1>
          <p>
            This notice explains what Australian Energy Assessments collects,
            why it is needed, who can access it and how to ask for a correction
            or review.
          </p>
          <div>
            <a className="btn" href="/direct-trade/dashboard">
              Open trade workspace
            </a>
            <Link className="btn ghost" href="/">
              Australian Energy Assessments home
            </Link>
          </div>
        </div>
        <aside>
          <strong>Privacy by workflow</strong>
          <p>
            Household details, trade records and connected provider data stay
            within the account and purpose that authorised their use.
          </p>
          <span>No sale of personal information</span>
        </aside>
      </header>

      <section className="trade-information-section" aria-label="Privacy notice">
        <div className="trade-information-grid">
          {sections.map((section) => (
            <article key={section.title} id={section.analytics ? "analytics" : undefined}>
              <h2>{section.title}</h2>
              <p>{section.body}</p>
              {section.googleApiData ? (
                <p>
                  TLink follows the <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener noreferrer">Google API Services User Data Policy</a>,
                  including its Limited Use requirements, when using or transferring
                  information received from Google APIs.
                </p>
              ) : null}
              {section.analytics ? (
                <>
                  <p>
                    <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">
                      Read Google&apos;s privacy policy
                    </a>
                  </p>
                  <AnalyticsPrivacyControl />
                </>
              ) : null}
              {section.googleAddressSearch ? (
                <p>
                  Google Maps services are provided under the Google Maps
                  Platform <a href="https://maps.google.com/help/terms_maps/" target="_blank" rel="noopener noreferrer">Terms of Service</a> and
                  Google <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>.
                </p>
              ) : null}
            </article>
          ))}
        </div>
      </section>

      <section className="trade-information-boundary">
        <div>
          <span>Need a privacy review?</span>
          <h2>Contact the Australian Energy Assessments privacy team</h2>
          <p>
            Email info@ausenergyassessments.com with enough context to locate
            the relevant account or record. Do not email passwords, payment
            card details, identity documents or provider access tokens.
          </p>
        </div>
        <a className="btn" href="mailto:info@ausenergyassessments.com">
          Email privacy support
        </a>
      </section>

      <SiteFooter>
        This notice supports transparent handling under applicable Australian
        privacy law and does not reduce any right that cannot lawfully be
        excluded.
      </SiteFooter>
    </main>
  );
}
