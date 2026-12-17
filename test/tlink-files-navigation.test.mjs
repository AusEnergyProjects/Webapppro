import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as jsx from "react/jsx-runtime";
import { chromium } from "playwright-core";
import { build } from "esbuild";
import { canReviewCustomerDeliveries } from "../src/lib/trade-customer-delivery-exceptions.ts";

// Execute the production TSX and handlers with the same isolated hook pattern as
// the other UI tests. Child services, effects, DOM and requests stay local.
function sourceTree(name) {
  return ts.createSourceFile(name, readFileSync(new URL(`../src/components/${name}`, import.meta.url), "utf8"),
    ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}
const workspace = sourceTree("InstallerCrmWorkspace.tsx");
const fieldPanel = sourceTree("TradeFieldWorkPanel.tsx");
const rentalPicker = sourceTree("TradeRentalActivityPicker.tsx");

function declaration(tree, name) {
  let found;
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) found = node;
    if (!found) ts.forEachChild(node, visit);
  }
  visit(tree);
  assert.ok(found, `Production function ${name} exists`);
  return found;
}

function loadFunction(tree, name, dependencies) {
  const node = declaration(tree, name);
  const compiled = ts.transpileModule(node.getText(tree), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  const require = name => { assert.equal(name, "react/jsx-runtime"); return jsx; };
  return Function("require", "exports", ...Object.keys(dependencies), `${compiled}\nreturn ${name};`)(
    require, exports, ...Object.values(dependencies));
}

function componentStubs(tree, functionName) {
  const result = {};
  function visit(node) {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node))
      && ts.isIdentifier(node.tagName) && /^[A-Z]/.test(node.tagName.text)) result[node.tagName.text] = node.tagName.text;
    ts.forEachChild(node, visit);
  }
  visit(declaration(tree, functionName));
  return result;
}

function hookState() {
  const slots = [];
  let cursor = 0;
  return {
    reset() { cursor = 0; },
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === "function" ? initial() : initial;
      return [slots[index], value => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
    },
    useEffect() {},
    useCallback: callback => callback,
  };
}

const nodes = (tree, predicate) => !tree || typeof tree !== "object" ? [] : Array.isArray(tree)
  ? tree.flatMap(child => nodes(child, predicate))
  : [...(predicate(tree) ? [tree] : []), ...nodes(tree.props?.children, predicate)];
const text = tree => tree == null || typeof tree === "boolean" ? "" : typeof tree !== "object" ? String(tree)
  : Array.isArray(tree) ? tree.map(text).join("") : text(tree.props?.children);
const component = (tree, name) => nodes(tree, node => node.type === name)[0];
const byId = (tree, id) => nodes(tree, node => node.props?.id === id)[0];
const jobTabs = tree => nodes(tree, node => node.type === "nav" && node.props["aria-label"] === "Job card sections")[0];
const fileButton = (tree, label) => nodes(nodes(tree, node => node.type === "nav" && node.props["aria-label"] === "Job files")[0], node => node.type === "button" && text(node) === label)[0];
const tabButton = (tree, label) => nodes(jobTabs(tree), node => node.type === "button" && text(node) === label)[0];

function workspaceHarness({ initialTab = "field", permissions, job: jobOverrides = {}, userUid = "owner",
  business = { ownerUid: "owner", businessName: "Synthetic trade", role: "owner", memberId: "", displayName: "Synthetic owner" } } = {}) {
  const hooks = hookState();
  const frames = [], scrolled = [], focused = [], reloads = [], outcomes = [], assistantRequests = [];
  const job = {
    id: "job-1", workNumber: "TLJ-1", revision: 4, title: "Test job", serviceCategory: "rental-inspection",
    customerSource: "trade_owned", sourceType: "internal", stage: "backlog", pipelineStage: "enquiry",
    appointments: [], notes: [], tasks: [], tags: [], assigneeMemberId: "", jobRegister: { operationalStatus: "scheduled" },
    ...jobOverrides,
  };
  const dependencies = {
    ...componentStubs(workspace, "JobDetail"), ...hooks, canReviewCustomerDeliveries,
    useTradeBusinessFetch: () => async () => { throw new Error("Unexpected request"); },
    useTradeBusiness: () => business,
    requestWattzunAssistant: async request => { assistantRequests.push(request); return true; },
    useJobTimeTracking: () => {},
    nextAppointmentSlot: () => "2026-10-01T09:00", lifecycleLabel: value => value,
    scheduleProposalKey: (...parts) => parts.join(":"), registerStyles: {},
    serviceLabels: {}, pipelineLabels: {}, workStageLabels: {}, appointmentLabels: {},
    jobCustomerBillingStatus: () => "", phoneHref: value => `tel:${value}`,
    dateLabel: value => value || "Not recorded", money: value => String(value || 0),
    window: { requestAnimationFrame(callback) { frames.push(callback); return frames.length; } },
    document: { getElementById: id => ({ scrollIntoView: options => scrolled.push({ id, options }), focus: () => focused.push(id) }) },
  };
  const renderJob = loadFunction(workspace, "JobDetail", dependencies);
  const props = {
    job, initialTab, permissions, sites: [], teamMembers: [], busy: "", user: { uid: userUid, getIdToken: async () => "test-token" },
    onReload: async () => { reloads.push(job.id); },
    onSalesOutcome: job => outcomes.push(job.id),
  };
  return {
    props, render() { hooks.reset(); return renderJob(props); },
    runFrames() { frames.splice(0).forEach(callback => callback()); },
    scrolled, focused, reloads, outcomes, assistantRequests,
  };
}

test("Ask Wattzun selects this job for the authenticated actor in the current business", () => {
  const h = workspaceHarness({ initialTab: "summary", userUid: "synthetic-staff",
    business: { ownerUid: "selected-business-owner", businessName: "Selected trade", role: "member", memberId: "synthetic-member", displayName: "Synthetic staff" },
    job: { id: "selected-job-42" },
  });
  const tree = h.render();
  const ask = nodes(tree, node => node.type === "button" && text(node) === "Ask Wattzun")[0];
  assert.ok(ask);
  assert.equal(h.assistantRequests.length, 0);
  ask.props.onClick();
  assert.deepEqual(h.assistantRequests, [{ userUid: "synthetic-staff", portal: "trade", scopeId: "selected-business-owner",
    mode: "message", workReference: { kind: "trade_job", recordId: "selected-job-42" },
    initialMessage: "Summarise this job, what is missing and the next steps.",
  }]);
  assert.deepEqual(h.reloads, []); assert.deepEqual(h.outcomes, []);
});

test("Ask Wattzun is absent without a selected business or for protected, opportunity and restricted released jobs", () => {
  for (const options of [
    { business: null },
    { job: { customerSource: "platform_private" } },
    { job: { sourceType: "opportunity" } },
    ...[{ canViewQuotes: false, canManageQuotes: true }, { canViewQuotes: true, canManageQuotes: false }]
      .map(permissions => ({ permissions, job: { customerSource: "public_lead_released" } })),
  ]) {
    const h = workspaceHarness({ initialTab: "summary", ...options });
    assert.equal(nodes(h.render(), node => node.type === "button" && text(node) === "Ask Wattzun").length, 0);
    assert.deepEqual(h.assistantRequests, []);
  }
  const permitted = workspaceHarness({ initialTab: "summary", permissions: { canViewQuotes: true, canManageQuotes: true },
    job: { customerSource: "public_lead_released" } });
  assert.equal(nodes(permitted.render(), node => node.type === "button" && text(node) === "Ask Wattzun").length, 1);
});

test("unanswered quotes show the customer decision and an authorised lost action without field-work nags", () => {
  const h = workspaceHarness({ initialTab: "summary", job: { quoteStatus: "sent", pipelineStage: "quoting", salesOutcome: { canMarkLost: true, canReopen: false } } });
  const tree = h.render();
  assert.match(text(tree), /Waiting for the customer/);
  assert.equal(nodes(tree, node => node.props?.["aria-label"] === "Job next steps").length, 0);
  const mark = nodes(tree, node => node.type === "button" && text(node) === "Mark as lost")[0];
  mark.props.onClick(); assert.deepEqual(h.outcomes, ["job-1"]);
  assert.ok(tabButton(tree, "Files")); assert.ok(tabButton(tree, "Schedule"));
});

test("draft quotes offer preparation instead of field-work prompts", () => {
  const tree = workspaceHarness({ initialTab: "summary", job: { quoteStatus: "draft", pipelineStage: "quoting" } }).render();
  assert.match(text(tree), /Prepare the quote/);
  assert.equal(nodes(tree, node => node.props?.["aria-label"] === "Job next steps").length, 0);
});

test("accepted work opens the existing booking, forms and actual costs without a new job", () => {
  const h = workspaceHarness({ initialTab: "summary", job: { quoteStatus: "accepted", pipelineStage: "approved" } });
  let tree = h.render();
  const prep = component(tree, "TradeJobReadinessPanel");
  assert.equal(prep.props.workOrderId, "job-1");
  assert.equal(prep.props.preparation.hasBooking, false);
  assert.equal(nodes(tree, node => node.props?.["aria-label"] === "Job next steps").length, 0);
  prep.props.preparation.onOpenPlan(); tree = h.render();
  assert.equal(tabButton(tree, "Files").props.className, "active");
  assert.equal(byId(tree, "field-work-plan").props.open, true);
  prep.props.onOpenTeam(); tree = h.render();
  assert.equal(tabButton(tree, "Schedule").props.className, "active");
  prep.props.preparation.onOpenFiles(); tree = h.render();
  assert.ok(component(tree, "TradeJobAnswersPanel").props.onAdd);
});

test("accepted planning does not fetch owner cost data for staff or protected jobs", () => {
  for (const options of [{ permissions: { canViewFieldEvidence: true, canViewQuotes: true } }, { job: { customerSource: "platform_private" } }]) {
    const tree = workspaceHarness({ ...options, initialTab: "summary", job: { quoteStatus: "accepted", ...options.job } }).render();
    assert.equal(component(tree, "TradeJobReadinessPanel"), undefined);
  }
});

test("completed work opens email and invoice without another preparation or booking prompt", () => {
  const h = workspaceHarness({ initialTab: "summary", job: { stage: "completed", quoteStatus: "accepted", pipelineStage: "complete" } });
  const tree = h.render();
  assert.equal(component(tree, "TradeJobReadinessPanel"), undefined);
  assert.match(text(tree), /Work complete/);
  assert.equal(nodes(tree, node => node.props?.["aria-label"] === "Job next steps").length, 0);
  nodes(tree, node => node.type === "button" && text(node) === "Email the customer")[0].props.onClick();
  assert.equal(tabButton(h.render(), "Messages").props.className, "active");
});

test("email-capable staff can reach customer updates without SMS or financial access", () => {
  const h = workspaceHarness({ initialTab: "messages", permissions: { canViewCustomers: true, canManageJobs: true, canSendSms: false, canViewQuotes: false, canViewInvoices: false } });
  const tree = h.render();
  assert.equal(tabButton(tree, "Messages").props.className, "active");
  assert.match(text(tree), /Customer email/);
  assert.equal(component(tree, "TradeCustomerSmsPanel"), undefined);
  assert.equal(component(tree, "TradeCustomerDeliveryExceptions"), undefined);
});

test("owners see email exceptions; staff with no communication permission have no Messages tab", () => {
  const owner = workspaceHarness({ initialTab: "messages" }).render();
  assert.equal(component(owner, "TradeCustomerDeliveryExceptions").props.workOrderId, "job-1");
  const staff = workspaceHarness({ initialTab: "messages", permissions: { canViewCustomers: true, canSendSms: false } }).render();
  assert.equal(tabButton(staff, "Messages"), undefined);
  assert.equal(component(staff, "TradeCustomerDeliveryExceptions"), undefined);
});

test("the old handover link opens Files and preserves existing records without a portal action", () => {
  const tree = workspaceHarness({ initialTab: "handover", job: { handoverStatus: "published" } }).render();
  assert.equal(tabButton(tree, "Files").props.className, "active");
  assert.equal(component(tree, "TradeHandoverHistory").props.workOrderId, "job-1");
  assert.equal(component(tree, "TradeHandoverCentre"), undefined);
});

test("lost records keep read-only files and history without operational prompts or commercial mutations", () => {
  const h = workspaceHarness({ initialTab: "summary", job: { stage: "cancelled", pipelineStage: "lost", salesOutcome: { canMarkLost: false, canReopen: true }, tasks: [{ id: "task", status: "pending" }] } });
  let tree = h.render();
  assert.match(text(tree), /No further action is required/);
  assert.equal(nodes(tree, node => node.props?.["aria-label"] === "Job next steps").length, 0);
  assert.equal(tabButton(tree, "Messages"), undefined); assert.equal(tabButton(tree, "Review"), undefined);
  nodes(tree, node => node.type === "button" && text(node) === "Reopen opportunity")[0].props.onClick();
  assert.deepEqual(h.outcomes, ["job-1"]);
  tabButton(tree, "Files").props.onClick(); tree = h.render();
  assert.equal(component(tree, "TradeFieldWorkPanel").props.showProgress, false);
  assert.equal(component(tree, "TradeFieldWorkPanel").props.readOnly, true);
  tabButton(tree, "Quote").props.onClick(); tree = h.render();
  assert.equal(component(tree, "TradeQuotePanel").props.readOnly, true);
  assert.equal(component(tree, "TradeQuotePanel").props.canSend, false);
  tabButton(tree, "Invoice").props.onClick(); tree = h.render();
  assert.equal(component(tree, "TradeQuickInvoicePanel").props.readOnly, true);
  assert.equal(component(tree, "TradeCommercialHandoffPanel"), undefined);
});

test("a lost record without server authority has no reopen action", () => {
  const tree = workspaceHarness({ initialTab: "summary", job: { stage: "cancelled", pipelineStage: "lost", salesOutcome: { canMarkLost: false, canReopen: false } } }).render();
  assert.equal(nodes(tree, node => node.type === "button" && text(node) === "Reopen opportunity").length, 0);
});

test("legacy Field entry opens Files and Forms replaces Answers in the job menu", () => {
  const h = workspaceHarness();
  const tree = h.render();
  assert.equal(tabButton(tree, "Files").props.className, "active");
  assert.equal(nodes(tree, node => node.props?.["aria-label"] === "Job files and forms")[0].props.hidden, false);
  assert.ok(component(tree, "TradeJobFilesPanel"));
  assert.equal(byId(tree, "job-files-field").props.hidden, false);
  assert.equal(byId(tree, "job-files-archive").props.hidden, true);
  const labels = nodes(jobTabs(tree), node => node.type === "button").map(text);
  const more = component(jobTabs(tree), "AccessibleMenu");
  labels.push(...more.props.children(() => {}).map(text));
  assert.ok(labels.includes("Files"));
  for (const obsolete of ["Field work", "Field", "Assessment", "Answers", "Other forms"]) assert.ok(!labels.includes(obsolete), obsolete);
});

test("the rental editor uses only active forms from the selected job's index", () => {
  const forms = [{ key: "rental:one" }, { key: "rental:archived", removed: true }, { key: "safety:two" }];
  const picker = workOrderId => component(workspaceHarness({ job: {
    serviceCategory: "electrical", formIndex: { workOrderId, forms },
  } }).render(), "TradeRentalActivityPicker").props;
  assert.equal(picker("job-1").indexedRentalCount, 1);
  assert.equal(picker("job-1").initiallyAttached, true);
  assert.equal(picker("other").indexedRentalCount, undefined);
  assert.equal(picker("other").initiallyAttached, false);
  const h = workspaceHarness({ job: { formIndex: { workOrderId: "job-1", forms } } });
  assert.equal(component(h.render(), "TradeRentalActivityPicker").props.initiallyAttached, true);
  forms[0].removed = true;
  assert.equal(component(h.render(), "TradeRentalActivityPicker").props.initiallyAttached, false);
  assert.equal(picker("job-1").indexedRentalCount, 0);
  assert.equal(picker("job-1").initiallyAttached, false);
});

test("only opening an editor starts its job requests and returning keeps it mounted", () => {
  const h = workspaceHarness();
  const flags = () => {
    const { loadBusiness, loadSafety } = component(h.render(), "TradeJobFormsPanel").props;
    return [loadBusiness, loadSafety];
  };
  assert.deepEqual(flags(), [false, false]);
  for (const [target, expected] of [
    ["rental:module-1", [false, false]], ["safety:safety-2", [false, true]],
    ["business:form-3", [true, true]], ["rental:module-1", [true, true]],
  ]) {
    tabButton(h.render(), "Forms").props.onClick();
    component(h.render(), "TradeJobAnswersPanel").props.onOpen(target);
    assert.deepEqual(flags(), expected);
  }
});

test("switching file pages keeps the same rental editor and supporting forms mounted", () => {
  const h = workspaceHarness();
  const pickerHooks = hookState();
  const renderPicker = loadFunction(rentalPicker, "TradeRentalActivityPicker", {
    ...pickerHooks, ...componentStubs(rentalPicker, "TradeRentalActivityPicker"),
    useTradeBusinessFetch: () => async () => { throw new Error("Unexpected request"); },
  });
  let tree = h.render();
  tabButton(tree, "Forms").props.onClick();
  component(h.render(), "TradeJobAnswersPanel").props.onOpen("rental:module-1");
  tree = h.render();
  assert.equal(byId(tree, "job-files-rental").props.hidden, false);
  const beforePicker = component(tree, "TradeRentalActivityPicker");
  pickerHooks.reset();
  const beforeEditor = component(renderPicker(beforePicker.props), "TradeRentalInspectionPanel");
  assert.ok(beforeEditor);
  tabButton(tree, "Forms").props.onClick();
  component(h.render(), "TradeJobAnswersPanel").props.onOpen("safety:safety-2");
  tree = h.render();
  assert.equal(byId(tree, "job-files-rental").props.hidden, true);
  assert.equal(component(tree, "TradeJobFormsPanel").props.page, "safety");
  const afterPicker = component(tree, "TradeRentalActivityPicker");
  assert.equal(afterPicker.type, beforePicker.type);
  assert.equal(afterPicker.key, beforePicker.key);
  pickerHooks.reset();
  const afterEditor = component(renderPicker(afterPicker.props), "TradeRentalInspectionPanel");
  assert.ok(afterEditor, "Changing page must not unmount unsaved assessment state");
  assert.equal(afterEditor.type, beforeEditor.type);
  assert.equal(afterEditor.key, beforeEditor.key);
  assert.ok(component(tree, "TradeJobFormsPanel"));
});

test("Files preserves staff visibility, commercial restrictions and imported read-only access", () => {
  const noEvidence = workspaceHarness({ permissions: { canViewFieldEvidence: false } }).render();
  assert.equal(tabButton(noEvidence, "Files"), undefined);
  assert.equal(tabButton(noEvidence, "Forms"), undefined);
  assert.equal(component(workspaceHarness({ initialTab: "answers", permissions: { canViewFieldEvidence: false } }).render(), "TradeJobAnswersPanel"), undefined);
  assert.equal(component(noEvidence, "TradeRentalActivityPicker"), undefined);
  assert.equal(component(noEvidence, "TradeJobFormsPanel"), undefined);
  assert.equal(component(noEvidence, "TradeFieldWorkPanel"), undefined);

  for (const options of [
    { permissions: { canViewFieldEvidence: true, canManageFieldEvidence: false, canViewQuotes: false, canViewInvoices: false } },
    { job: { stage: "imported", pipelineStage: "imported" } },
  ]) {
    const tree = workspaceHarness(options).render();
    for (const name of ["TradeRentalActivityPicker", "TradeJobFormsPanel", "TradeFieldWorkPanel"]) {
      assert.equal(component(tree, name).props.readOnly, true, `${name} is view only`);
    }
    assert.equal(byId(tree, "field-work-plan"), undefined);
    assert.equal(component(tree, "TradePhotoRequestPanel"), undefined);
    if (options.permissions) {
      const files = component(tree, "TradeJobFilesPanel");
      assert.equal(files.props.includeHandover, false);
      assert.equal(files.props.includeQuotes, false);
      assert.equal(files.props.includeInvoices, false);
      assert.equal(component(tree, "TradeHandoverHistory"), undefined);
    }
  }
  const owner = workspaceHarness().render();
  assert.equal(component(owner, "TradeFieldWorkPanel").props.readOnly, false);
  assert.ok(byId(owner, "field-work-plan"));
});

test("field checklist opens all job forms", () => {
  const h = workspaceHarness();
  assert.equal(byId(h.render(), "job-files-forms").props.hidden, true);
  const field = component(h.render(), "TradeFieldWorkPanel");
  const openChecklist = loadFunction(fieldPanel, "openChecklist", { onNavigate: field.props.onNavigate, setNavigationHint() {} });
  openChecklist("forms");
  const tree = h.render();
  assert.equal(tabButton(tree, "Forms").props.className, "active");
  assert.ok(component(tree, "TradeJobAnswersPanel"));
  h.runFrames();
  assert.deepEqual(h.scrolled.map(item => item.id), ["job-section-heading"]);
});

test("a work-plan blocker opens its disclosure before scrolling to the retained target", () => {
  assert.ok(byId(workspaceHarness().render(), "field-work-plan"));
  const events = [];
  class Details {
    open = false;
    scrollIntoView(options) { events.push({ open: this.open, options }); }
  }
  const details = new Details();
  const openChecklist = loadFunction(fieldPanel, "openChecklist", {
    setNavigationHint() {},
    HTMLDetailsElement: Details,
    document: { getElementById(id) { assert.equal(id, "field-work-plan"); return details; } },
  });
  openChecklist("work-plan");
  assert.equal(details.open, true);
  assert.deepEqual(events, [{ open: true, options: { behavior: "smooth", block: "start" } }]);
});

test("Files keeps field records and forms before the archive without a progress checklist", () => {
  const tree = workspaceHarness({ initialTab: "files" }).render();
  const ordered = nodes(tree, node => ["TradeFieldWorkPanel", "TradeJobFormsPanel", "TradeJobFilesPanel"].includes(node.type));
  assert.deepEqual(ordered.map(node => node.type), ["TradeFieldWorkPanel", "TradeJobFormsPanel", "TradeJobFilesPanel"]);
  assert.equal(ordered[0].props.embedded, true);
  assert.equal(ordered[0].props.showProgress, false);
  assert.equal(byId(tree, "job-files-forms").props.hidden, true);
  assert.equal(byId(tree, "job-files-field").props.hidden, true);
  assert.equal(byId(tree, "job-files-archive").props.hidden, false);
  assert.ok(!nodes(tree, node => node.type === "summary").map(text).includes("Time, sign-offs and uploads"), "Requirements are no longer hidden behind an unrelated records disclosure");
});

test("Forms opens the job list without edit rights for read-only staff", () => {
  const h = workspaceHarness({ initialTab: "files", permissions: { canViewFieldEvidence: true, canManageFieldEvidence: false } });
  const before = h.render();
  const labels = nodes(jobTabs(before), node => node.type === "button").map(text);
  assert.equal(labels[labels.indexOf("Files") - 1], "Forms");
  assert.equal(component(before, "TradeJobAnswersPanel"), undefined);
  tabButton(before, "Forms").props.onClick();
  const after = h.render();
  assert.equal(tabButton(after, "Forms").props.className, "active");
  assert.equal(component(after, "TradeJobAnswersPanel").props.workOrderId, "job-1");
  assert.equal(component(after, "TradeFieldWorkPanel"), undefined);
  const files = nodes(after, node => node.props?.["aria-label"] === "Job files and forms")[0];
  assert.equal(files.props.hidden, false);
  assert.equal(component(after, "TradeJobAnswersPanel").props.canManage, false);
  assert.equal(component(after, "TradeJobAnswersPanel").props.onAdd, undefined);
});

for (const [target, anchor] of [["rental-assessment", "job-files-rental"], ["activity-forms", "job-files-activity-records"]]) {
  test(`${target} navigation reveals and focuses its actual section`, () => {
    const h = workspaceHarness({ initialTab: "files" });
    assert.equal(byId(h.render(), "job-files-forms").props.hidden, true);
    component(h.render(), "TradeFieldWorkPanel").props.onNavigate(target);
    const tree = h.render();
    assert.equal(byId(tree, "job-files-forms").props.hidden, true);
    assert.equal(byId(tree, anchor).props.hidden, false);
    h.runFrames();
    assert.deepEqual(h.scrolled.map(item => item.id), [anchor]);
    assert.deepEqual(h.focused, [anchor]);
  });
}

test("a supporting-form save refreshes requirements and the archive without replacing the editor", async () => {
  const h = workspaceHarness({ initialTab: "files" });
  const before = h.render();
  const form = component(before, "TradeJobFormsPanel");
  await form.props.onChanged();
  const after = h.render();
  assert.deepEqual(h.reloads, ["job-1"]);
  assert.equal(component(after, "TradeJobFormsPanel").key, form.key);
  assert.equal(component(after, "TradeJobFormsPanel").type, form.type);
  assert.notEqual(component(after, "TradeFieldWorkPanel").props.refreshKey, component(before, "TradeFieldWorkPanel").props.refreshKey);
  assert.notEqual(component(after, "TradeJobFilesPanel").key, component(before, "TradeJobFilesPanel").key);
});

test("readiness assignment opens this job's schedule rather than the global Team screen", () => {
  const h = workspaceHarness({ initialTab: "files" });
  component(h.render(), "TradeJobReadinessPanel").props.onOpenTeam();
  const schedule = component(h.render(), "TradeScheduleWorkspace");
  assert.ok(schedule);
  assert.equal(schedule.props.variant, "job");
});

test("overview has no duplicate form navigation and old answer links open Forms", () => {
  const before = workspaceHarness({ initialTab: "summary" }).render();
  assert.equal(nodes(before, node => node.type === "button" && text(node) === "Forms and files").length, 0);
  const after = workspaceHarness({ initialTab: "answers" }).render();
  assert.equal(tabButton(after, "Forms").props.className, "active");
  assert.ok(component(after, "TradeJobAnswersPanel"));
});

test("restricted staff cannot follow a field shortcut into hidden commercial tabs", () => {
  const h = workspaceHarness({ initialTab: "files", permissions: { canViewFieldEvidence: true, canManageFieldEvidence: true, canViewQuotes: false, canViewInvoices: false } });
  const panel = component(h.render(), "TradeFieldWorkPanel");
  assert.equal(panel.props.canOpenInvoice, false);
  assert.equal(component(h.render(), "TradeHandoverHistory"), undefined);
  panel.props.onNavigate("invoice");
  assert.equal(tabButton(h.render(), "Files").props.className, "active");
});

function mutationHarness(kind, { readOnly = false, failed = false, changed = async () => {} } = {}) {
  const events = [], requests = [];
  const payload = { ok: !failed, media: [], signoffs: [], timeEntries: [], error: failed ? "Server rejected this change" : undefined };
  const form = {
    entries: kind === "upload" ? [["category", "document"], ["file", new Blob(["test evidence"], { type: "application/pdf" })]]
      : [["signerName", "Test technician"], ["signerRole", "technician"], ["confirmed", "yes"]],
    reset() { events.push("reset"); },
  };
  class FormFixture extends FormData {
    constructor(form) { super(); for (const [name, value] of form.entries) this.append(name, value); }
  }
  const handler = loadFunction(fieldPanel, kind === "upload" ? "upload" : "jsonAction", {
    readOnly, selectedVisitId: "", workOrderId: "job-1", FormData: FormFixture,
    user: { getIdToken: async () => "test-token" },
    fetch: async (url, init) => { requests.push({ url, init }); events.push("response"); return { ok: !failed, json: async () => payload }; },
    setBusy: value => events.push(`busy:${value}`), setStatus: value => events.push(`status:${value}`),
    setData: value => { assert.equal(value, payload); events.push("data"); },
    load: async () => { throw new Error("No alternate visit was selected"); },
    onChanged: async () => { events.push("changed"); await changed(); },
  });
  return {
    events, requests,
    async submit() {
      const event = { preventDefault() {}, currentTarget: form };
      if (kind === "upload") await handler(event);
      else await handler(event, "add_signoff", "Digital sign-off recorded.");
    },
  };
}

for (const kind of ["upload", "sign-off"]) {
  test(`successful ${kind} notifies the parent and invalidates the Files list`, async () => {
    const h = workspaceHarness();
    const before = h.render();
    const beforeFiles = component(before, "TradeJobFilesPanel");
    const mutation = mutationHarness(kind, { changed: component(before, "TradeFieldWorkPanel").props.onChanged });
    await mutation.submit();
    assert.equal(mutation.requests.length, 1);
    assert.equal(mutation.requests[0].url, "/api/trade-field-work");
    assert.equal(mutation.requests[0].init.method, "POST");
    assert.ok(mutation.events.indexOf("changed") > mutation.events.indexOf("data"));
    assert.deepEqual(h.reloads, ["job-1"]);
    assert.notEqual(component(h.render(), "TradeJobFilesPanel").key, beforeFiles.key,
      "The mounted Files list must reload even before the refreshed job revision arrives");
    if (kind === "upload") assert.equal(mutation.requests[0].init.body.get("workOrderId"), "job-1");
    else assert.deepEqual(JSON.parse(mutation.requests[0].init.body), {
      action: "add_signoff", workOrderId: "job-1", signerName: "Test technician", signerRole: "technician", confirmed: true,
    });
  });

  test(`rejected or read-only ${kind} never signals a successful file refresh`, async () => {
    const rejected = mutationHarness(kind, { failed: true });
    await rejected.submit();
    assert.equal(rejected.requests.length, 1);
    assert.ok(rejected.events.includes("status:Server rejected this change"));
    assert.ok(!rejected.events.includes("changed"));
    assert.ok(!rejected.events.includes("reset"));
    const readOnly = mutationHarness(kind, { readOnly: true });
    await readOnly.submit();
    assert.equal(readOnly.requests.length, 0);
    assert.ok(!readOnly.events.includes("changed"));
  });
}

test("each file menu item opens one page while restricted staff cannot add forms", () => {
  const h = workspaceHarness({ initialTab: "files" });
  for (const [label, id] of [["Files and reports", "archive"], ["Field work", "field"]]) {
    fileButton(h.render(), label).props.onClick();
    const tree = h.render();
    assert.equal(fileButton(tree, label).props["aria-current"], "page");
    assert.equal(byId(tree, "job-files-" + id).props.hidden, false);
    assert.equal(byId(tree, "job-files-forms").props.hidden, true);
    assert.equal(fileButton(tree, "Business forms"), undefined);
  }
  for (const [key, id, page] of [["rental:r1","rental"],["safety:g2","forms","safety"],["business:b1","forms","business"],
    ["add","forms","library"],["activity","add-activity"]]) {
    tabButton(h.render(), "Forms").props.onClick();
    const list = component(h.render(), "TradeJobAnswersPanel").props;
    if (key === "add") list.onAdd();
    else if (key === "activity") list.onAddActivity();
    else list.onOpen(key);
    const tree = h.render();
    assert.equal(byId(tree, "job-forms-list").props.hidden, true);
    assert.equal(component(tree, "TradeJobAnswersPanel").props.active, false);
    assert.equal(tabButton(tree, "Forms").props["aria-current"], "page");
    const visible = ["archive", "rental", "forms", "field", "add-activity"].filter(name => byId(tree, "job-files-" + name)?.props.hidden === false);
    assert.deepEqual(visible, [id], key);
    const forms = component(tree, "TradeJobFormsPanel");
    if (page) assert.equal(forms.props.page, page);
    if (key.includes(":")) assert.equal(forms.props.target, key);
    assert.equal(forms.props.libraryOpen, page === "library");
  }
  const restricted = workspaceHarness({ initialTab: "files", permissions: { canViewFieldEvidence: true } }).render();
  for (const label of ["Add activity", "Add form", "Request photos"]) assert.equal(fileButton(restricted, label), undefined);
});

const browserPath = [process.env.TEST_BROWSER_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium", "/usr/bin/google-chrome"].find(path => path && existsSync(path));

test("the job menu lives in the rail and a selected file survives page changes on desktop and phone", {
  skip: !browserPath && "No browser installed for layout checks",
}, async () => {
  const props = workspaceHarness({ initialTab: "files" }).props;
  const stubs = Object.keys(componentStubs(workspace, "JobDetail")).filter(name => name !== "TradeRentalActivityPicker" && name !== "TradeJobAnswersPanel");
  const bundle = await build({
    stdin: { loader: "tsx", resolveDir: process.cwd(), contents: `
      import React, {useState, useCallback, useEffect} from "react";
      import {createRoot} from "react-dom/client";
      import {createPortal} from "react-dom";
      import {TLinkAccountTrigger,TLinkMenuTrigger} from "./src/components/TLinkMenuTrigger";
      const useTradeBusiness = () => null, useTradeBusinessFetch = () => null, useJobTimeTracking = () => {};
      const nextAppointmentSlot = () => "", lifecycleLabel = value => value, scheduleProposalKey = () => "";
      const jobCustomerBillingStatus = () => "", serviceLabels = {}, pipelineLabels = {}, workStageLabels = {}, registerStyles = {};
      ${stubs.map(name => "const " + name + " = () => null;").join("\n")}
      const TradeJobAnswersPanel = ({onOpen}) => <><button onClick={() => onOpen("rental:r1")}>Rental assessment</button>
        <button onClick={() => onOpen("safety:gas1")}>Gas</button></>;
      const TradeRentalActivityPicker = ({active}) => active && <input aria-label="Test photo" type="file"/>;
      ${declaration(workspace, "JobDetail").getText(workspace)}
      function Fixture(){
        const [menu, setMenu] = useState(null);
        return <main className="trade-portal-shell is-installer">
          <header className="dashboard-hero"><div className="trade-portal-brand">TLink</div>
            <button className="tlink-command-launcher">Search</button>
            <TLinkAccountTrigger/><div className="dashboard-account-actions"><button>Sign out</button></div>
          </header>
          <nav className="dashboard-workspace-nav tlink-workspace-nav">
            <TLinkMenuTrigger/><div className="tlink-job-menu" ref={setMenu}/>
            <div className="tlink-nav-group"><button className="active">Jobs</button></div>
          </nav>
          <section className="installer-crm"><div className="crm-view crm-job-workspace">
            <JobDetail {...${JSON.stringify(props)}} jobMenu={menu} backButton={<button>Back to all jobs</button>}/>
          </div></section>
        </main>;
      }
      createRoot(document.getElementById("fixture")).render(<Fixture/>);
    ` }, bundle: true, write: false, define: { "process.env.NODE_ENV": '"production"' },
  });
  const styles = ["globals.css", "protected-workspaces.css", "tlink-colour-mode.css"]
    .map(name => readFileSync(new URL("../src/app/" + name, import.meta.url), "utf8")).join("\n");
  const browser = await chromium.launch({executablePath: browserPath, headless: true});
  try {
    for (const width of [1366, 390]) {
      const page = await browser.newPage({viewport: {width, height: 800}});
      page.setDefaultTimeout(4000);
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.setContent(`<style>${styles}</style><div id="fixture"></div>`);
      await page.addScriptTag({content: bundle.outputFiles[0].text});
      const rail = page.locator(".dashboard-workspace-nav");
      const choose = async name => {
        if (width === 390) await rail.getByRole("button", {name: "Menu", exact: true}).click();
        await rail.getByRole("button", {name, exact: true}).click();
        if (width === 390) assert.ok((await rail.boundingBox()).height <= 72, "The collapsed rail must occupy just one row");
      };
      await page.locator(".tlink-job-menu .crm-job-tabs").waitFor({state: "attached"}).catch(error => assert.fail(errors.join(" ") || error.message));
      assert.equal(await page.locator(".crm-job-card nav").count(), 0);
      const account = page.locator(".tlink-account-trigger");
      const signOut = page.getByRole("button", {name:"Sign out"});
      assert.ok(await account.isVisible());
      assert.ok(!await signOut.isVisible());
      await account.click(); assert.ok(await signOut.isVisible());
      await page.keyboard.press("Escape"); assert.ok(!await signOut.isVisible());
      assert.ok(await account.evaluate(button => button === document.activeElement));
      await account.click(); assert.ok(await signOut.isVisible());
      await account.click(); assert.ok(!await signOut.isVisible());
      await choose("Forms");
      const rentalRow = page.getByRole("button",{name:"Rental assessment"});
      const firstRow = await rentalRow.elementHandle();
      await rentalRow.click();
      const photo = page.getByLabel("Test photo");
      await photo.setInputFiles({name: "draft.jpg", mimeType: "image/jpeg", buffer: Buffer.from("pending")});
      await choose("Forms");
      assert.ok(await firstRow.isVisible(), "Returning to Forms retains the loaded list");
      await page.getByRole("button",{name:"Gas",exact:true}).click();
      assert.equal(await photo.isVisible(), false);
      await choose("Forms");
      await page.getByRole("button",{name:"Rental assessment"}).click();
      assert.equal(await photo.isVisible(), true);
      assert.equal(await photo.evaluate(node => node.files[0]?.name), "draft.jpg");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});

test("job forms render from the job alone and only write on confirmed removal and restore", {
  skip: !browserPath && "No browser installed for layout checks",
}, async () => {
  const { outputFiles } = await build({
    stdin: { loader: "tsx", resolveDir: process.cwd(), contents: `
      import {createRoot} from "react-dom/client";
      import {TradeJobAnswersPanel} from "./src/components/TradeJobAnswersPanel";
      const forms = ["Rental minimum standards", "Gas safety check", "Electrical visual inspection"].map((title,i) => {
        const key = i === 0 ? "rental:1" : "safety:" + i;
        return {title, key, removalKey:key, source:"Record " + i, status:"Draft", removed:false};
      });
      const user = { uid:"tester", getIdToken:async () => "fixture" };
      createRoot(document.getElementById("fixture")).render(
        <TradeJobAnswersPanel active user={user} workOrderId="test-job" canManage onOpen={() => {}}
          initialIndex={{workOrderId:"test-job", forms, hasActivities:false, canManage:true}} />
      );
    ` }, bundle: true, write: false, outdir: "out", jsx:"automatic",
    external: ["@/lib/trade-job-answers"], // Full answer code is intentionally unavailable on first open.
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [{ name: "test-business-request", setup(build) {
      build.onResolve({filter:/^\.\/TradeBusinessProvider$/}, () => ({ path:"request", namespace:"fixture" }));
      build.onLoad({filter:/.*/, namespace:"fixture"}, () => ({contents:`
        window.calls = [];
        const request = async (path, options) => {
          window.calls.push([path, options.method, options.body && JSON.parse(options.body)]);
          return {ok:true, json:async () => ({ok:true})};
        };
        export const useTradeBusinessFetch = () => request;
      `}));
    }}],
  });
  const browser = await chromium.launch({executablePath: browserPath, headless:true});
  try {
    for (const width of [1366, 320]) {
      const page = await browser.newPage({viewport:{width, height:840}});
      page.setDefaultTimeout(3000);
      await page.setContent('<div id="fixture"></div>');
      await page.addStyleTag({content:outputFiles.find(f => f.path.endsWith(".css")).text});
      await page.addScriptTag({content:outputFiles.find(f => f.path.endsWith(".js")).text});
      const gas = page.getByRole("listitem").filter({hasText:"Gas safety check"});
      const action = name => gas.getByRole("button",{name,exact:true}).click();
      await gas.waitFor();
      assert.equal(await page.getByRole("listitem").count(),3);
      await action("Remove");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await action("Cancel");
      assert.deepEqual(await page.evaluate(() => window.calls),[]);
      await action("Remove");
      await action("Confirm removal");
      await page.getByText("Removed forms (1)").waitFor();
      assert.equal(await page.getByRole("listitem").count(),2);
      await page.getByText("Removed forms (1)").click();
      await action("Restore");
      await gas.getByRole("button",{name:"Edit",exact:true}).waitFor();
      assert.equal(await page.getByRole("listitem").count(),3);
      assert.deepEqual(await page.evaluate(() => window.calls),["remove","restore"].map(action => [
        "/api/trade-job-forms", "PATCH", {action, workOrderId:"test-job", formKey:"safety:1"},
      ]));
      await page.close();
    }
  } finally { await browser.close(); }
});
