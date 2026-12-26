import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";
import * as jsx from "react/jsx-runtime";
import { ENERGY_SERVICE_CATALOGUE } from "../src/lib/energy-service-catalogue.mjs";
import * as trainingSections from "../src/lib/training-service-sections.mjs";

const source = fs.readFileSync(new URL("../src/components/TradeTrainingWorkspace.tsx", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText.replaceAll('require("./TradeBusinessProvider")', '({ useTradeBusinessFetch: () => fetch, useTradeBusiness: () => null })');
const reviewSource = fs.readFileSync(new URL("../src/components/CreditexOnboardingReviewWorkspace.tsx", import.meta.url), "utf8");
const reviewCompiled = ts.transpileModule(reviewSource, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText.replaceAll('require("./TradeBusinessProvider")', '({ useTradeBusinessFetch: () => fetch, useTradeBusiness: () => null })');
const user = { uid: "learner-a", getIdToken: async () => "test-token" };
const business = { status: "approved", revision: 1, insuranceExpiresOn: "2027-01-01", approved: true, blockedReasons: [] };
const course = (availability = "active") => ({ id: "veu-6", version: "reviewed-v1", title: "Activity 6 heating and cooling", serviceCategory: "heating-cooling", activityTemplateIds: ["veu-6"], estimatedMinutes: 25,
  passPercent: 100, validityDays: 365, assessmentAvailable: true, assessmentUnavailableReason: "", availability, status: "required", completion: null,
  lessons: [{ title: "Consumer protection", body: "Check the activity 6 requirements.", sourceIds: ["esc"] }, { title: "Commissioning", body: "Retain actual commissioning evidence.", sourceIds: ["esc"] }],
  sources: [{ id: "esc", title: "Official Activity 6 guidance", url: "https://www.esc.vic.gov.au/activity-6" }] });
const attempt = { id: "attempt-1", moduleId: "veu-6", version: "reviewed-v1", expiresAt: "2027-01-01T10:00:00Z", questions: [
  { id: "q-consent", prompt: "When is customer consent needed?", critical: true, options: [{ id: "before", text: "Before the relevant agreement" }, { id: "after", text: "After the installation" }] },
  { id: "q-photo", prompt: "Which commissioning evidence is retained?", critical: true, options: [{ id: "actual", text: "The actual installation" }, { id: "stock", text: "A stock image" }] },
] };
const text = (node) => node == null || typeof node === "boolean" ? "" : typeof node === "string" || typeof node === "number" ? String(node) : Array.isArray(node) ? node.map(text).join(" ") : text(node.props?.children);
function nodes(node, predicate) {
  if (!node || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap((child) => nodes(child, predicate));
  return [...(predicate(node) ? [node] : []), ...nodes(node.props?.children, predicate)];
}
const flush = () => new Promise((resolve) => setImmediate(resolve));

function harness(responder, component = "TradeTrainingWorkspace", props = {}, runtime = {}) {
  const state = []; const effects = []; const requests = []; let cursor = 0; let initial = true;
  const hooks = {
    useState(value) { const index = cursor++; if (!(index in state)) state[index] = typeof value === "function" ? value() : value; return [state[index], (next) => { state[index] = typeof next === "function" ? next(state[index]) : next; }]; },
    useRef(value) { const index = cursor++; if (!(index in state)) state[index] = { current: value }; return state[index]; },
    useCallback(callback) { return callback; },
    useEffect(callback) { if (initial) effects.push(callback); },
  };
  const exports = {};
  const fetch = async (url, init = {}) => { requests.push({ url, ...init }); const result = await responder(url, init); return result.response || { ok: result.ok !== false, headers: new Headers({ "content-type": "application/json" }), json: async () => result }; };
  const require = (id) => id === "react" ? hooks : id === "react/jsx-runtime" ? jsx : id === "@/lib/energy-service-catalogue.mjs" ? { ENERGY_SERVICE_CATALOGUE } : id === "@/lib/training-service-sections.mjs" ? trainingSections : id === "./TrainingServiceGuide" ? { TrainingServiceGuide: () => null } : id.endsWith(".module.css") ? { default: new Proxy({}, { get: (_, key) => String(key) }) } : (() => { throw new Error(`Unexpected client runtime import: ${id}`); })();
  Function("require", "exports", "fetch", "setTimeout", "clearTimeout", "window", component === "CreditexOnboardingReviewWorkspace" ? reviewCompiled : compiled)(require, exports, fetch, runtime.setTimeout || setTimeout, runtime.clearTimeout || clearTimeout, runtime.window);
  const render = () => { cursor = 0; const tree = exports[component]({ user, api: responder, canReview: true, ...props }); initial = false; return tree; };
  return { requests, render, async mount() { render(); for (const effect of effects) effect(); await flush(); return render(); } };
}
const button = (tree, name) => nodes(tree, (node) => node.type === "button" && text(node).includes(name))[0];

async function learn(h) {
  let tree = await h.mount(); button(tree, "Open learning material").props.onClick(); tree = h.render();
  assert.equal(button(tree, "Start assessment"), undefined);
  button(tree, "I have read this. Continue").props.onClick({ detail: 1 });
  return h.render();
}

test("learner reads exact source-linked lessons before an active assessment can start", async () => {
  const h = harness(async (_url, init) => init.method ? { ok: true, attempt } : { ok: true, business, memberId: "member-a", modules: [course()] });
  let tree = await learn(h);
  assert.equal(button(tree, "Start assessment").props.disabled, false);
  assert.ok(nodes(tree, (node) => node.type === "a" && node.props.href === "https://www.esc.vic.gov.au/activity-6").length);
  button(tree, "Start assessment").props.onClick({ detail: 1 }); await flush(); tree = h.render();
  assert.deepEqual(JSON.parse(h.requests.at(-1).body), { action: "start", moduleId: "veu-6" });
  assert.equal(nodes(tree, (node) => node.type === "legend").length, 1);
  assert.ok(text(tree).includes("When is customer consent needed?"));
  assert.ok(!text(tree).includes("Which commissioning evidence is retained?"));
  assert.equal(button(tree, "Next question").props.disabled, true);
});

test("six lessons require six explicit acknowledgements and the final action starts the assessment", async () => {
  const lessonCourse = { ...course(), lessons: Array.from({ length: 6 }, (_, index) => ({ ...course().lessons[0], title: `Installation lesson ${index + 1}` })) };
  const h = harness(async (_url, init) => init.method ? { ok: true, attempt } : { ok: true, business, memberId: "member-a", modules: [lessonCourse] });
  let tree = await h.mount(); button(tree, "Open learning material").props.onClick(); tree = h.render();
  for (let index = 0; index < 6; index++) {
    assert.match(text(tree), new RegExp(`Lesson\\s+${index + 1}\\s+of\\s+6`));
    assert.equal(h.requests.filter(item => item.method).length, 0, "no assessment starts before every lesson is acknowledged");
    assert.equal(nodes(tree, node => node.type === "input" && node.props.type === "checkbox").length, 0);
    assert.equal(button(tree, "Next lesson"), undefined, "unread lessons cannot be skipped");
    const action = button(tree, index === 5 ? "I have read this. Start assessment" : "I have read this. Continue");
    assert.equal(action.props.disabled, false); action.props.onClick({ detail: 1 }); await flush(); tree = h.render();
  }
  assert.equal(h.requests.filter(item => item.method).length, 1);
  assert.match(text(tree), /Question\s+1\s+of\s+2/);
});

test("rapid lesson clicks cannot skip an unread lesson and earlier lessons remain reviewable", async () => {
  const lessonCourse = { ...course(), lessons: [...course().lessons, { title: "Final checks", body: "Check everything.", sourceIds: [] }] };
  const h = harness(async () => ({ ok: true, business, memberId: "member-a", modules: [lessonCourse] }));
  let tree = await h.mount(); button(tree, "Open learning material").props.onClick(); tree = h.render();
  const firstAction = button(tree, "I have read this. Continue");
  firstAction.props.onClick({ detail: 1 }); firstAction.props.onClick({ detail: 1 }); tree = h.render();
  assert.match(text(tree), /Lesson\s+2\s+of\s+3/); assert.match(text(tree), /1\s+marked read/);
  button(tree, "I have read this. Continue").props.onClick({ detail: 2 }); tree = h.render();
  assert.match(text(tree), /Lesson\s+2\s+of\s+3/, "the second click of a double click cannot acknowledge the next lesson");
  button(tree, "Previous lesson").props.onClick(); tree = h.render();
  assert.match(text(tree), /Lesson\s+1\s+of\s+3/);
  button(tree, "I have read this. Continue").props.onClick({ detail: 0 }); tree = h.render();
  assert.match(text(tree), /Lesson\s+2\s+of\s+3/, "keyboard activation still advances after reviewing a lesson");
  assert.equal(h.requests.filter(item => item.method).length, 0);
});

test("a failed assessment start keeps acknowledgements and retries once without rereading", async () => {
  let rejectStart; let starts = 0;
  const h = harness(async (_url, init) => {
    if (!init.method) return { ok: true, business, memberId: "member-a", modules: [course()] };
    starts++;
    if (starts === 1) return new Promise((_resolve, reject) => { rejectStart = reject; });
    return { ok: true, attempt };
  });
  let tree = await learn(h); const action = button(tree, "I have read this. Start assessment");
  action.props.onClick({ detail: 1 }); action.props.onClick({ detail: 1 }); await flush(); tree = h.render();
  assert.equal(starts, 1); assert.equal(button(tree, "Starting...").props.disabled, true);
  rejectStart(new Error("Temporary connection interruption.")); await flush(); tree = h.render();
  assert.match(text(tree), /Temporary connection interruption/); assert.match(text(tree), /2\s+marked read/);
  assert.equal(button(tree, "Start assessment").props.disabled, false);
  button(tree, "Start assessment").props.onClick({ detail: 1 }); await flush(); tree = h.render();
  assert.equal(starts, 2); assert.match(text(tree), /Question\s+1\s+of\s+2/);
});

test("a changed curriculum cannot reuse acknowledgements from its previous version", async () => {
  let lessonCourse = course();
  const h = harness(async (_url, init) => init.method ? { ok: true, attempt } : { ok: true, business, memberId: "member-a", modules: [lessonCourse] });
  let tree = await learn(h);
  lessonCourse = { ...lessonCourse, version: "reviewed-v2" };
  button(tree, "Refresh status").props.onClick(); await flush(); tree = h.render();
  button(tree, "I have read this. Start assessment").props.onClick({ detail: 1 }); await flush(); tree = h.render();
  assert.equal(h.requests.filter(item => item.method).length, 0);
  assert.match(text(tree), /Lesson\s+1\s+of\s+2/); assert.match(text(tree), /1\s+marked read/);
  assert.equal(button(tree, "Start assessment"), undefined);
});

test("passed modules remain reviewable without acknowledgements or another assessment", async () => {
  const h = harness(async () => ({ ok: true, business, memberId: "member-a", modules: [{ ...course(), status: "passed" }] }));
  let tree = await h.mount();
  nodes(tree, node => node.type === "select" && node.props["aria-label"] === "Training status")[0].props.onChange({ target: { value: "passed" } }); tree = h.render();
  button(tree, "Review learning material").props.onClick(); tree = h.render();
  assert.equal(button(tree, "I have read"), undefined); assert.equal(button(tree, "Start assessment"), undefined);
  button(tree, "Next lesson").props.onClick(); tree = h.render();
  assert.match(text(tree), /Lesson\s+2\s+of\s+2/); assert.match(text(tree), /Your learning pass is recorded/);
  button(tree, "Previous lesson").props.onClick(); tree = h.render();
  assert.match(text(tree), /Lesson\s+1\s+of\s+2/); assert.equal(h.requests.filter(item => item.method).length, 0);
});

test("wrong answers explain the correct choice and prevent progression until corrected", async () => {
  const checks = [];
  const h = harness(async (_url, init) => {
    if (!init.method) return { ok: true, business, memberId: "member-a", modules: [course()] };
    const body = JSON.parse(init.body); if (body.action === "start") return { ok: true, attempt };
    assert.equal(body.action, "check"); checks.push(body);
    return { ok: true, feedback: { questionId: body.questionId, correct: body.answer === "before", correctAnswer: "Before the relevant agreement", explanation: "Get informed permission before the agreement, so the customer knows what they are accepting.", sourceIds: ["esc"] } };
  });
  let tree = await learn(h); button(tree, "Start assessment").props.onClick({ detail: 1 }); await flush(); tree = h.render();
  nodes(tree, node => node.type === "input" && node.props.value === "after")[0].props.onChange(); await flush(); tree = h.render();
  assert.deepEqual(checks[0], { action: "check", attemptId: "attempt-1", questionId: "q-consent", answer: "after" });
  assert.match(text(tree), /Incorrect answer/); assert.match(text(tree), /Get informed permission before the agreement/);
  assert.equal(button(tree, "Next question").props.disabled, true);
  nodes(tree, node => node.type === "input" && node.props.value === "before")[0].props.onChange(); await flush(); tree = h.render();
  assert.equal(button(tree, "Next question").props.disabled, false);
  assert.equal(nodes(tree, node => node.type === "fieldset")[0].props.disabled, true, "server-confirmed answers cannot be changed");
  button(tree, "Next question").props.onClick(); tree = h.render();
  assert.match(text(tree), /Which commissioning evidence is retained/);
  button(tree, "Previous question").props.onClick(); tree = h.render();
  assert.equal(nodes(tree, node => node.type === "input" && node.props.value === "before")[0].props.checked, true);
  assert.equal(checks.length, 2);
});

test("all 25 answers are checked before completion and the first-answer percentage remains visible", async () => {
  const questions = Array.from({ length: 25 }, (_, index) => ({ id: `question-${index}`, prompt: `Activity 6 requirement ${index + 1}`, critical: true, options: [{ id: `answer-${index}`, text: "The current requirement" }, { id: `other-${index}`, text: "A different requirement" }] }));
  let submissions = 0; let checks = 0;
  const courseModule = course();
  const h = harness(async (_url, init) => {
    if (!init.method) return { ok: true, business, memberId: "member-a", modules: [courseModule] };
    const body = JSON.parse(init.body);
    if (body.action === "start") return { ok: true, attempt: { ...attempt, questions } };
    if (body.action === "check") { checks++; return { ok: true, feedback: { questionId: body.questionId, correct: body.answer.startsWith("answer-"), correctAnswer: "The current requirement", explanation: "Keep the evidence from the actual job.", sourceIds: ["esc"] } }; }
    assert.equal(body.action, "submit"); assert.equal(Object.keys(body.answers).length, 25); submissions++;
    courseModule.status = "passed"; courseModule.completion = { reference: "TL-CX-TRAIN-CURRENT-PASS", passedAt: "2026-09-19", expiresAt: "2027-09-19", revokedAt: "" };
    return { ok: true, result: { passed: true, scorePercent: 100, firstTryScorePercent: 96, criticalPassed: true, reference: courseModule.completion.reference, expiresAt: courseModule.completion.expiresAt } };
  });
  let tree = await learn(h); button(tree, "Start assessment").props.onClick({ detail: 1 }); await flush(); tree = h.render();
  nodes(tree, node => node.type === "input" && node.props.value === "other-0")[0].props.onChange(); await flush(); tree = h.render();
  assert.equal(button(tree, "Next question").props.disabled, true);
  for (let index = 0; index < 25; index++) {
    assert.match(text(tree), new RegExp(`Question\\s+${index + 1}\\s+of\\s+25`));
    nodes(tree, node => node.type === "input" && node.props.value === `answer-${index}`)[0].props.onChange(); await flush(); tree = h.render();
    if (index < 24) { button(tree, "Next question").props.onClick(); tree = h.render(); }
  }
  assert.equal(button(tree, "Submit assessment").props.disabled, false);
  button(tree, "Submit assessment").props.onClick(); await flush(); tree = h.render();
  assert.equal(checks, 26); assert.equal(submissions, 1);
  assert.match(text(tree), /Your score:\s+100\s*%/); assert.match(text(tree), /First answers:\s+96\s*%/);
  assert.match(text(tree), /TL-CX-TRAIN-CURRENT-PASS/); assert.match(text(tree), /1\s+of\s+1\s+activity modules passed/);
  assert.equal(button(tree, "Start assessment"), undefined);
});

test("large programme catalogues page activity cards and filter by exact programme and search", async () => {
  const modules = Array.from({ length: 30 }, (_, index) => ({ ...course(), id: `test-${index}`, title: `Specific module ${index}`, programCode: index < 15 ? "VEU" : "ACT-SHS" }));
  const h = harness(async () => ({ ok: true, business, memberId: "member-a", modules }));
  let tree = await h.mount();
  const openButtons = () => nodes(tree, (node) => node.type === "button" && text(node) === "Open learning material");
  assert.equal(openButtons().length, 12);
  button(tree, "Show 12 more").props.onClick(); tree = h.render(); assert.equal(openButtons().length, 24);
  nodes(tree, (node) => node.type === "select" && node.props["aria-label"] === "Program")[0].props.onChange({ target: { value: "ACT SHS" } }); tree = h.render();
  assert.equal(openButtons().length, 12); assert.match(text(tree), /15\s+matching activities/);
  nodes(tree, (node) => node.type === "input" && node.props.type === "search")[0].props.onChange({ target: { value: "module 22" } }); tree = h.render();
  assert.equal(openButtons().length, 1); assert.ok(text(tree).includes("Specific module 22"));
  assert.ok(!text(tree).includes("Specific module 21"));
});

test("to-do list shows unfinished training first and keeps passed references available by status", async () => {
  const completed = { ...course(), id: "sres-ashp", title: "Completed heat-pump learning", status: "passed",
    completion: { reference: "TL-CX-TRAIN-PASSED", passedAt: "2026-09-18", expiresAt: "2027-01-01", revokedAt: "" } };
  const h = harness(async () => ({ ok: true, business, memberId: "member-a", modules: [completed, course("awaiting_review")] }));
  let tree = await h.mount();
  assert.match(text(tree), /1\s+training\s+task\s+to do/);
  assert.ok(text(tree).includes("Activity 6 heating and cooling"));
  assert.ok(!text(tree).includes("Completed heat-pump learning"));
  const statusSelect = () => nodes(tree, (node) => node.type === "select" && node.props["aria-label"] === "Training status")[0];
  statusSelect().props.onChange({ target: { value: "passed" } }); tree = h.render();
  assert.ok(text(tree).includes("Completed heat-pump learning"));
  assert.ok(text(tree).includes("TL-CX-TRAIN-PASSED"));
  assert.ok(!text(tree).includes("Activity 6 heating and cooling"));
  statusSelect().props.onChange({ target: { value: "all" } }); tree = h.render();
  assert.ok(text(tree).includes("Completed heat-pump learning"));
  assert.ok(text(tree).includes("Activity 6 heating and cooling"));
});

test("personal training remains visible when the business has not enabled the service", async () => {
  const h = harness(async () => ({ ok: true, business, memberId: "member-a", modules: [{ ...course(), businessServiceEnabled: false }] }));
  const tree = await h.mount();
  assert.ok(text(tree).includes("You can study this activity now"));
  assert.ok(text(tree).includes("before starting rebate work"));
  assert.ok(button(tree, "Open learning material"));
});

test("declared activities without a curriculum stay visible as locked with no assessment action", async () => {
  const h = harness(async () => ({ ok: true, business, memberId: "member-a", modules: [], unavailableActivities: [{ id: "special-one", title: "Special work", programCode: "NSW-ESS", serviceCategory: "other", status: "unavailable", message: "Current training is not reviewed." }] }));
  const tree = await h.mount();
  assert.ok(text(tree).includes("Special work")); assert.ok(text(tree).includes("These activities remain locked"));
  assert.equal(button(tree, "Start assessment"), undefined); assert.equal(button(tree, "Open learning material"), undefined);
});

test("complete courses permit assessment after all lessons without a manual review gate", async () => {
  const h = harness(async (_url, init) => init.method ? { ok: true, attempt } : { ok: true, business, memberId: "member-a", modules: [course("awaiting_review")] });
  let tree = await learn(h);
  assert.equal(button(tree, "Start assessment").props.disabled, false);
  assert.equal(button(tree, "Next lesson"), undefined);
  assert.match(text(tree), /I have read this. Start assessment/);
  assert.match(text(tree), /final lesson opens your assessment/);
  assert.doesNotMatch(text(tree), /Programme approval pending|review and activate this exact curriculum/);
  button(tree, "Start assessment").props.onClick({ detail: 1 }); await flush(); tree = h.render();
  assert.match(text(tree), /Question\s+1\s+of\s+2/);
  assert.equal(h.requests.filter(request => request.method === "POST").length, 1);
});

test("a server-confirmed pass displays the returned completion reference and learning feedback", async () => {
  const h = harness(async (_url, init) => {
    if (!init.method) return { ok: true, business, memberId: "member-a", modules: [course()] };
    const body = JSON.parse(init.body); if (body.action === "start") return { ok: true, attempt };
    if (body.action === "check") return { ok: true, feedback: { questionId: body.questionId, correct: true, correctAnswer: "The current requirement", explanation: "Retain informed customer consent before the agreement.", sourceIds: ["esc"] } };
    return { ok: true, result: { passed: true, scorePercent: 100, criticalPassed: true, reference: "TL-CX-TRAIN-SERVER-REFERENCE", expiresAt: "2027-01-01", feedback: [{ questionId: "q-consent", prompt: "When is customer consent needed?", correct: true, correctAnswer: "Before the relevant agreement", explanation: "Retain informed customer consent before the agreement.", sourceIds: ["esc"] }] } };
  });
  let tree = await learn(h); button(tree, "Start assessment").props.onClick({ detail: 1 }); await flush(); tree = h.render();
  nodes(tree, (node) => node.type === "input" && node.props.value === "before")[0].props.onChange(); await flush(); tree = h.render();
  button(tree, "Next question").props.onClick(); tree = h.render();
  nodes(tree, (node) => node.type === "input" && node.props.value === "actual")[0].props.onChange(); await flush(); tree = h.render();
  button(tree, "Submit assessment").props.onClick(); await flush(); tree = h.render();
  assert.ok(text(tree).includes("TL-CX-TRAIN-SERVER-REFERENCE"));
  assert.ok(text(tree).includes("Retain informed customer consent before the agreement."));
  assert.ok(text(tree).includes("not a government certificate, licence or accreditation"));
});

test("partial curriculum explains the assessment block after every lesson is read", async () => {
  const h = harness(async () => ({ ok: true, business, memberId: "member-a", modules: [{ ...course("awaiting_review"), status: "awaiting_review", assessmentAvailable: false, assessmentUnavailableReason: "Current official installation requirements are incomplete." }] }));
  let tree = await learn(h);
  assert.equal(button(tree, "Start assessment"), undefined);
  assert.match(text(tree), /Current official installation requirements are incomplete/);
  button(tree, "I have read this lesson").props.onClick({ detail: 1 }); await flush(); tree = h.render();
  assert.match(text(tree), /Lessons complete/);
  assert.equal(button(tree, "Start assessment"), undefined);
  assert.equal(h.requests.filter(request => request.method === "POST").length, 0);
});

test("learning completion retains its reference and served-state explanation without a manual approval label", async () => {
  const completed = { ...course("awaiting_review"), status: "passed", completion: { reference: "LEARNING-PENDING-APPROVAL", expiresAt: "2027-01-01" } };
  const h = harness(async () => ({ ok: true, business, memberId: "member-a", trainingServiceStates: ["VIC", "NSW"], modules: [completed] }));
  let tree = await h.mount();
  nodes(tree, node => node.type === "select" && node.props["aria-label"] === "Training status")[0].props.onChange({ target: { value: "passed" } }); tree = h.render();
  assert.match(text(tree), /LEARNING-PENDING-APPROVAL/); assert.doesNotMatch(text(tree), /Programme approval pending/);
  assert.match(text(tree), /Training for\s+VIC, NSW/); assert.match(text(tree), /0\s+training\s+tasks\s+to do/);
});

test("internal review notes never become learner source links", async () => {
  const withInternal = course(); withInternal.sources.push({ id: "creditex-review", title: "Internal review notes", url: "/creditex-resources/creditex-source-review.md" });
  withInternal.lessons[0].sourceIds.push("creditex-review");
  const h = harness(async () => ({ ok: true, business, memberId: "member-a", modules: [withInternal] }));
  let tree = await h.mount(); button(tree, "Open learning material").props.onClick(); tree = h.render();
  const links = nodes(tree, node => node.type === "a");
  assert.ok(links.some(node => node.props.href === "https://www.esc.vic.gov.au/activity-6"));
  assert.ok(!links.some(node => node.props.href.includes("creditex-source-review.md")));
  assert.doesNotMatch(text(tree), /Internal review notes/);
});

test("non-owner onboarding renders status without private application controls", async () => {
  const h = harness(async () => ({ ok: true, actor: { isOwner: false, displayName: "Team member", memberId: "member-a" }, business }), "TradeCreditexOnboarding");
  const tree = await h.mount();
  assert.ok(text(tree).includes("The business owner manages the application and private documents"));
  assert.equal(nodes(tree, (node) => node.type === "input" || node.type === "form").length, 0);
});

const draftBusiness = { status: "draft", revision: 4, insuranceExpiresOn: "", approved: false, blockedReasons: [] };
const oldApplication = () => ({ legalName: "Previous Company Pty Ltd", acn: "123456789", hasWebsite: false, website: "", address: "1 Main Street", insuranceDocumentId: "insurance-1", insuranceExpiresOn: "2027-01-01", priorProposalDocumentId: "", doesNswWork: false, contractorLicenceDocumentId: "", director: { name: "Alex Owner", address: "1 Main Street", email: "alex@example.com", mobile: "0412345678", idDocumentId: "id-1", selfieDocumentId: "selfie-1" }, directorIsGuarantor: true, guarantor: { name: "", address: "", email: "", mobile: "", idDocumentId: "", selfieDocumentId: "", position: "" }, witness: { name: "Sam Witness", position: "Witness", email: "sam@example.com" }, acceptedPrivacy: true });
const ownerSetup = (application = oldApplication()) => ({ ok: true, actor: { isOwner: true, displayName: "Alex", memberId: "owner" }, business: draftBusiness, application, documents: [] });
const field = (tree, title) => nodes(tree, node => node.props?.title === title)[0];
const submitSetup = async h => { nodes(h.render(), node => node.type === "form")[0].props.onSubmit({ preventDefault() {} }); await flush(); return h.render(); };
const fileGroup = (tree, kind) => nodes(tree, node => node.props?.role === "group" &&
  nodes(node.props.children, child => child.type === "input" && child.props.type === "file" && child.props.name === kind).length)[0];
function selectDocument(h, kind, file) {
  const input = nodes(fileGroup(h.render(), kind), node => node.type === "input" && node.props.type === "file")[0];
  assert.equal(input.props.accept, "application/pdf,image/jpeg,image/png");
  input.props.onChange({ target: { files: [file] } });
  return fileGroup(h.render(), kind);
}

const rebateChoice = tree => nodes(nodes(tree, node => node.type === "label" && text(node).includes("I plan to do rebate work"))[0], node => node.type === "input")[0];

test("new businesses see required Creditex documents only after selecting rebate work", async () => {
  const h = harness(async () => ({ ...ownerSetup(null), business: { ...draftBusiness, status: "not_started", revision: 0, blockedReasons: ["Add a director identity document."] } }),
    "TradeCreditexOnboarding", { servesNsw: true });
  let tree = await h.mount();
  assert.match(text(tree), /Rebate work through Creditex requires a completed application and training/);
  assert.match(text(tree), /Job bookings can go ahead before these steps are complete/);
  assert.doesNotMatch(text(tree), /optional|Finish business setup|director identity document|NSW contractor licence|selfie/i);
  assert.equal(rebateChoice(tree).props.checked, false);
  rebateChoice(tree).props.onChange({ target: { checked: true } });
  tree = h.render();
  assert.match(text(tree), /Add a director identity document/);
  assert.match(text(tree), /service area includes NSW/);
  assert.equal(rebateChoice(tree).props.checked, true);
  field(tree, "Business address").props.onChange("Retained draft address");
  rebateChoice(tree).props.onChange({ target: { checked: false } });
  tree = h.render();
  assert.equal(nodes(tree, node => node.type === "form").length, 0);
  assert.doesNotMatch(text(tree), /director identity document|Retained draft address/i);
  rebateChoice(tree).props.onChange({ target: { checked: true } });
  assert.equal(field(h.render(), "Business address").props.value, "Retained draft address");
  assert.equal(h.requests.length, 1);
});

test("saving rebate setup remembers intent without rewriting or withdrawing a draft or completed application on toggle", async () => {
  let record = ownerSetup(null);
  const h = harness(async (_url, init) => {
    if (init.method === "PUT") record = ownerSetup(JSON.parse(init.body).application);
    return record;
  }, "TradeCreditexOnboarding");
  rebateChoice(await h.mount()).props.onChange({ target: { checked: true } });
  field(h.render(), "Business address").props.onChange("Saved address");
  button(h.render(), "Save progress").props.onClick();
  await flush();
  assert.equal(h.requests.filter(request => request.method === "PUT").length, 1);
  for (const approved of [false, true]) {
    const saved = harness(async () => ({ ...record, business: { ...record.business, approved } }), "TradeCreditexOnboarding");
    const tree = await saved.mount();
    assert.equal(rebateChoice(tree).props.checked, true);
    assert.equal(rebateChoice(tree).props.disabled, approved);
    const open = button(tree, approved ? "View Creditex record" : "Continue Creditex application");
    assert.equal(open.props["aria-expanded"], false);
    open.props.onClick();
    assert.equal(field(saved.render(), "Business address").props.value, "Saved address");
    if (!approved) {
      rebateChoice(saved.render()).props.onChange({ target: { checked: false } });
      assert.match(text(saved.render()), /saved Creditex record is unchanged/);
    }
    assert.equal(saved.requests.length, 1);
  }
});

test("Creditex shows the server's blocked personal domain at the relevant field before submission", async () => {
  const draft = oldApplication();
  draft.director.email = "first@Personal.example";
  draft.witness.email = "second@personal.example";
  const h = harness(async () => ({ ...ownerSetup(draft), personalEmailDomains: ["personal.example"] }),
    "TradeCreditexOnboarding", { initialExpanded: true });
  const tree = await h.mount();
  for (const title of ["Business email", "Witness business email"]) {
    const input = field(tree, title);
    assert.match(input.props.error, /company email address.*personal\.example/);
    assert.doesNotMatch(input.props.error, /first@|second@/);
    const rendered = input.type(input.props);
    assert.equal(nodes(rendered, node => node.type === "input")[0].props["aria-invalid"], true);
    assert.equal(nodes(rendered, node => node.props?.role === "status").length, 1);
    input.props.onChange("work@trade.example");
  }
  assert.equal(field(h.render(), "Business email").props.error, undefined);
  assert.equal(field(h.render(), "Witness business email").props.error, undefined);
  assert.equal(h.requests.length, 1);
});

test("NSW Creditex uploads attach to the correct saved fields and completion submits that exact revision", async () => {
  const draft = { ...oldApplication(), acn: "004085616", acceptedCompliance: true };
  const h = harness(async (_url, init) => {
    if (!init.method) return ownerSetup(draft);
    if (init.body instanceof FormData) {
      const kind = init.body.get("kind");
      return { ok: true, document: { id: "saved-" + kind, kind, fileName: kind + ".pdf" } };
    }
    if (init.method === "PUT") return { ok: true, business: { ...draftBusiness, revision: 5 } };
    return { ok: true, business: { ...business, revision: 6, status: "completed" } };
  }, "TradeCreditexOnboarding", { servesNsw: true });
  const tree = await h.mount();
  button(tree, "Continue Creditex application").props.onClick();
  for (const kind of ["insurance", "director_id", "director_selfie", "contractor_licence", "partnership_agreement"]) {
    const current = selectDocument(h, kind, new File(["test"], kind + ".pdf", { type: "application/pdf" }));
    assert.match(text(current), /Selected on this device/);
    assert.equal(button(h.render(), "Complete Creditex setup").props.disabled, true);
    button(current, "Upload document").props.onClick();
    await flush();
    assert.equal(h.requests.at(-1).body.get("kind"), kind);
    assert.match(text(fileGroup(h.render(), kind)), /Uploaded privately. Save progress to attach/);
  }
  const result = await submitSetup(h);
  const writes = h.requests.filter(request => request.method && !(request.body instanceof FormData));
  assert.deepEqual(writes.map(request => request.method), ["PUT", "POST"]);
  const saved = JSON.parse(writes[0].body).application;
  assert.equal(saved.insuranceDocumentId, "saved-insurance");
  assert.equal(saved.director.idDocumentId, "saved-director_id");
  assert.equal(saved.director.selfieDocumentId, "saved-director_selfie");
  assert.equal(saved.contractorLicenceDocumentId, "saved-contractor_licence");
  assert.equal(saved.agreementDocumentId, "saved-partnership_agreement");
  assert.deepEqual(JSON.parse(writes[1].body), { action: "submit", expectedRevision: 5 });
  assert.match(text(result), /Creditex setup complete/);
  assert.match(text(fileGroup(result, "insurance")), /Attached to the saved application/);
});

test("Creditex explains the company email rule before upload and allows a draft while each role gets a work address", async () => {
  const app = oldApplication();
  app.directorIsGuarantor = false;
  app.director.email = "person@GMAIL.COM";
  app.guarantor.email = "person@outlook.com";
  app.witness.email = "witness@invalid";
  const h = harness(async () => ({ ...ownerSetup(app), personalEmailDomains: ["gmail.com", "outlook.com"] }),
    "TradeCreditexOnboarding", { initialExpanded: true });
  const tree = await h.mount();
  assert.ok(text(tree).indexOf("Gmail") >= 0 && text(tree).indexOf("Gmail") < text(tree).indexOf("2. Business details"));
  const emails = nodes(tree, node => node.props?.emailRole);
  assert.deepEqual(emails.map(node => node.props.emailRole), ["director", "guarantor", "witness"]);
  assert.match(emails[0].props.error, /director.*gmail\.com.*work address/);
  assert.match(emails[1].props.error, /guarantor.*outlook\.com/);
  assert.match(emails[2].props.error, /witness.*yourcompany/);
  field(tree, "Business address").props.onChange("Updated address");
  await submitSetup(h);
  assert.equal(h.requests.length, 1, "no upload, draft mutation or completion with a blocked address");
  button(h.render(), "Save progress").props.onClick(); await flush();
  assert.deepEqual(h.requests.map(item => item.method), [undefined, "PUT"]);
  assert.equal(JSON.parse(h.requests[1].body).application.address, "Updated address");
});

test("private uploads reject unsupported sizes and formats locally, retaining the saved attachment", async () => {
  const h = harness(async () => ownerSetup(), "TradeCreditexOnboarding", { initialExpanded: true });
  const tree = await h.mount();
  assert.match(text(fileGroup(tree, "director_selfie")), /PDF, JPEG or PNG, up to 12 MB/);
  for (const [file, reason] of [
    [new File(["x"], "photo.heic", { type: "image/heic" }), /export a JPEG/],
    [new File([], "empty.pdf", { type: "application/pdf" }), /file is empty/],
    [{ name: "too-large.png", type: "image/png", size: 12 * 1024 * 1024 + 1 }, /smaller copy/],
  ]) {
    const group = selectDocument(h, "director_selfie", file);
    assert.match(text(group), reason);
    assert.equal(button(group, "Upload document"), undefined);
    assert.equal(nodes(group, node => node.type === "select")[0].props.value, "selfie-1");
    await submitSetup(h);
    button(group, "Clear selection").props.onClick();
    assert.equal(button(h.render(), "Complete Creditex setup").props.disabled, false);
  }
  assert.equal(h.requests.length, 1);
});

test("lost upload acknowledgement allows a read-only check and explicit selection without losing local changes or posting twice", async () => {
  const app = oldApplication();
  app.directorIsGuarantor = false;
  app.guarantor.email = "guarantor@example.com";
  const retained = { id: "private-copy", kind: "guarantor_id", fileName: "identity.pdf" };
  let sent = false;
  const h = harness(async (_url, init) => {
    if (!init.method) return sent ? { ...ownerSetup(app), documents: [retained] } : ownerSetup(app);
    if (init.body instanceof FormData) { sent = true; throw new Error("Connection interrupted."); }
    return { ok: true, business: { ...draftBusiness, revision: 5 } };
  }, "TradeCreditexOnboarding", { initialExpanded: true });
  field(await h.mount(), "Business address").props.onChange("Retained local address");
  const selected = selectDocument(h, "guarantor_id", new File(["test"], "identity.pdf", { type: "application/pdf" }));
  const upload = button(selected, "Upload document");
  upload.props.onClick(); upload.props.onClick(); await flush();
  const issue = fileGroup(h.render(), "guarantor_id");
  assert.match(text(issue), /identity.pdf.*Connection interrupted/);
  assert.equal(button(issue, "Upload document"), undefined);
  button(issue, "Check uploads").props.onClick(); await flush();
  assert.deepEqual(h.requests.map(item => item.method), [undefined, "POST", undefined]);
  const group = fileGroup(h.render(), "guarantor_id");
  const picker = nodes(group, node => node.type === "select")[0];
  assert.equal(picker.props.value, "", "the owner must identify the uploaded file");
  assert.equal(nodes(picker, node => node.type === "option" && node.props.value === retained.id).length, 1);
  picker.props.onChange({ target: { value: retained.id } });
  button(h.render(), "Save progress").props.onClick(); await flush();
  const saved = JSON.parse(h.requests.at(-1).body);
  assert.equal(saved.expectedRevision, 4);
  assert.equal(saved.application.address, "Retained local address");
  assert.equal(saved.application.guarantor.idDocumentId, retained.id);
  assert.equal(saved.application.director.idDocumentId, "id-1");
  assert.equal(h.requests.filter(item => item.method === "POST").length, 1);
  assert.match(text(fileGroup(h.render(), "guarantor_id")), /Attached to the saved application/);
});

test("unconfirmed Creditex uploads keep the file and offer a check without another upload", async () => {
  for (const fail of [
    () => { throw new TypeError("Load failed"); },
    () => ({ response: new Response("{", { headers: { "content-type": "application/json" } }) }),
    () => ({ ok: true, document: {} }),
  ]) {
    const h = harness(async (_url, init) => init.method ? fail() : ownerSetup(), "TradeCreditexOnboarding", { initialExpanded: true });
    await h.mount();
    const group = selectDocument(h, "insurance", new File(["test"], "cover.pdf", { type: "application/pdf" }));
    button(group, "Upload document").props.onClick(); await flush();
    const result = fileGroup(h.render(), "insurance");
    assert.match(text(result), /cover.pdf.*could not confirm the upload.*Check uploads/);
    assert.ok(button(result, "Check uploads"));
    assert.equal(h.requests.filter(item => item.method).length, 1);
  }
});

test("Creditex draft and completion distinguish missing confirmations from training errors", async () => {
  for (const action of ["PUT", "POST"]) {
    for (const fail of [
      () => { throw new TypeError("Failed to fetch"); },
      () => ({ response: new Response("<html>Unavailable</html>", { status: 502 }) }),
      () => ({ ok: true, business: { approved: true } }),
      () => new Promise(() => {}),
    ]) {
      let timeout;
      const runtime = { setTimeout(callback) { timeout = callback; return 1; }, clearTimeout() { timeout = null; } };
      const h = harness(async (_url, init) => init.method ? fail() : ownerSetup(), "TradeCreditexOnboarding", { initialExpanded: true }, runtime);
      const tree = await h.mount();
      if (action === "PUT") field(tree, "Business address").props.onChange("Unsaved address");
      await submitSetup(h);
      if (timeout) { timeout(); await flush(); }
      const result = h.render();
      assert.match(text(result), action === "PUT" ? /could not confirm your Creditex draft was saved.*saved details/ : /could not confirm that Creditex setup was completed.*check your status/);
      assert.doesNotMatch(text(result), /Failed to fetch|same attempt|answers are still here|Creditex setup complete/);
      if (action === "PUT") assert.equal(field(result, "Business address").props.value, "Unsaved address");
      assert.deepEqual(h.requests.map(item => item.method), [undefined, action]);
    }
  }
});

test("the Creditex field error appears once and clears while the owner corrects it", async () => {
  const message = "To submit to Creditex, provide a business email on a company domain for the director.";
  const h = harness(async (_url, init) => init.method === "POST"
    ? { ok: false, code: "ONBOARDING_INCOMPLETE", error: message }
    : { ...ownerSetup(), business: { ...draftBusiness, blockedReasons: [message] } },
    "TradeCreditexOnboarding", { initialExpanded: true });
  await h.mount();
  const tree = await submitSetup(h);
  assert.equal(text(tree).split(message).length - 1, 1);
  assert.equal(nodes(tree, node => node.props?.role === "alert").length, 1);
  field(tree, "Business email").props.onChange("director@company.example");
  assert.ok(!text(h.render()).includes(message));
});

test("NSW licence selection follows the saved business region or an explicit NSW choice", async () => {
  const licenceFields = tree => nodes(tree, node => node.type === "label" && text(node).startsWith("NSW contractor licence"));
  const nsw = harness(async () => ownerSetup(), "TradeCreditexOnboarding", { initialExpanded: true, servesNsw: true });
  const nswTree = await nsw.mount();
  assert.match(text(nswTree), /service area includes NSW/);
  assert.equal(licenceFields(nswTree).length, 1);
  const vic = harness(async () => ownerSetup(), "TradeCreditexOnboarding", { initialExpanded: true, servesNsw: false });
  const vicTree = await vic.mount();
  assert.equal(licenceFields(vicTree).length, 0);
  const optIn = nodes(vicTree, node => node.type === "label" && text(node).includes("performs work in NSW"))[0];
  nodes(optIn, node => node.type === "input")[0].props.onChange({ target: { checked: true } });
  assert.equal(licenceFields(vic.render()).length, 1);
});

test("old saved onboarding gets unsigned defaults and a usable agreement placeholder", async () => {
  const h = harness(async () => ownerSetup(), "TradeCreditexOnboarding", { initialExpanded: true });
  const tree = await h.mount();
  assert.match(text(tree), /Creditex partnership agreement: document to be supplied/);
  assert.match(text(tree), /save your business details and complete training now/);
  assert.match(text(tree), /For TLink account access, check your ABN review/);
  assert.ok(nodes(tree, node => node.type === "a" && node.props.href === "/direct-trade/dashboard/verification").length);
  assert.match(text(tree), /does not sign a contract/);
  assert.doesNotMatch(text(tree), /Awaiting approval|Approval pending|Awaiting Creditex review/i);
  const agreement = nodes(tree, node => node.type === "label" && text(node).startsWith("Signed Creditex partnership agreement"))[0];
  assert.equal(nodes(agreement, node => node.type === "select")[0].props.value, "");
  const declaration = nodes(tree, node => node.type === "label" && text(node).includes("uploaded Creditex partnership agreement is signed"))[0];
  assert.equal(nodes(declaration, node => node.type === "input")[0].props.checked, false);
  assert.equal(h.requests.filter(request => request.method).length, 0);
});

test("one complete-setup action saves changed details then submits the returned revision", async () => {
  let releaseSave;
  const savePending = new Promise(resolve => { releaseSave = resolve; });
  const h = harness(async (_url, init) => {
    if (!init.method) return ownerSetup();
    if (init.method === "PUT") { await savePending; return { ok: true, business: { ...draftBusiness, revision: 5 } }; }
    return { ok: true, business: { ...draftBusiness, status: "completed", revision: 6, approved: true, completionReference: "TL-CX-BUSINESS-REAL-RECORD", completedAt: "2026-09-19T01:00:00Z" } };
  }, "TradeCreditexOnboarding", { initialExpanded: true });
  let tree = await h.mount(); field(tree, "Pty Ltd company legal name").props.onChange("Current Company Pty Ltd");
  tree = await submitSetup(h);
  assert.equal(nodes(tree, node => node.type === "fieldset")[0].props.disabled, true);
  assert.equal(h.requests.filter(request => request.method === "POST").length, 0);
  releaseSave(); await flush(); tree = h.render();
  const mutations = h.requests.filter(request => request.method);
  assert.deepEqual(mutations.map(request => request.method), ["PUT", "POST"]);
  const saved = JSON.parse(mutations[0].body);
  assert.equal(saved.expectedRevision, 4); assert.equal(saved.application.legalName, "Current Company Pty Ltd");
  assert.deepEqual(JSON.parse(mutations[1].body), { action: "submit", expectedRevision: 5 });
  assert.match(text(tree), /TL-CX-BUSINESS-REAL-RECORD/); assert.match(text(tree), /Creditex setup complete/);
  assert.equal(button(tree, "Complete Creditex setup").props.disabled, true);
});

test("save failure preserves changed fields and never submits an old revision", async () => {
  let saves = 0;
  const h = harness(async (_url, init) => {
    if (!init.method) return ownerSetup();
    if (init.method === "PUT") { saves++; return saves === 1 ? { ok: false, error: "Connection interrupted while saving." } : { ok: true, business: { ...draftBusiness, revision: 5 } }; }
    return { ok: true, business: { ...draftBusiness, revision: 6, status: "completed", approved: true } };
  }, "TradeCreditexOnboarding", { initialExpanded: true });
  let tree = await h.mount(); field(tree, "Pty Ltd company legal name").props.onChange("Retained Company Pty Ltd");
  tree = await submitSetup(h);
  assert.match(text(tree), /Connection interrupted while saving/);
  assert.equal(field(tree, "Pty Ltd company legal name").props.value, "Retained Company Pty Ltd");
  assert.equal(h.requests.filter(request => request.method === "POST").length, 0);
  assert.equal(button(tree, "Save progress").props.disabled, false);
  await submitSetup(h);
  const writes = h.requests.filter(request => request.method === "PUT").map(request => JSON.parse(request.body));
  assert.deepEqual(writes.map(write => write.expectedRevision), [4, 4]);
  assert.deepEqual(JSON.parse(h.requests.at(-1).body), { action: "submit", expectedRevision: 5 });
});

test("completion failure retains the saved revision and retries without repeating the save", async () => {
  let completes = 0;
  const h = harness(async (_url, init) => {
    if (!init.method) return ownerSetup();
    if (init.method === "PUT") return { ok: true, business: { ...draftBusiness, revision: 5 } };
    completes++; return completes === 1 ? { ok: false, error: "Signed agreement is required." } : { ok: true, business: { ...draftBusiness, revision: 6, status: "completed", approved: true } };
  }, "TradeCreditexOnboarding", { initialExpanded: true });
  let tree = await h.mount(); field(tree, "Business address").props.onChange("2 Retained Street");
  tree = await submitSetup(h);
  assert.match(text(tree), /Signed agreement is required/);
  assert.equal(field(tree, "Business address").props.value, "2 Retained Street");
  assert.equal(button(tree, "Save progress").props.disabled, true);
  await submitSetup(h);
  assert.equal(h.requests.filter(request => request.method === "PUT").length, 1);
  assert.deepEqual(h.requests.filter(request => request.method === "POST").map(request => JSON.parse(request.body).expectedRevision), [5, 5]);
});

test("new setup persists prefilled business details without accepting declarations", async () => {
  const h = harness(async (_url, init) => !init.method ? ownerSetup(null) : init.method === "PUT" ? { ok: true, business: { ...draftBusiness, revision: 5 } } : { ok: false, error: "Complete the declarations." }, "TradeCreditexOnboarding", { initialExpanded: true, businessName: "Prefilled Company Pty Ltd", businessAddress: "10 Prefilled Street" });
  const tree = await h.mount(); assert.equal(button(tree, "Save progress").props.disabled, false); await submitSetup(h);
  const request = h.requests.find(request => request.method === "PUT");
  const saved = JSON.parse(request.body).application;
  assert.equal(saved.legalName, "Prefilled Company Pty Ltd"); assert.equal(saved.address, "10 Prefilled Street");
  assert.equal(saved.acceptedPrivacy, false); assert.equal(saved.acceptedCompliance, false); assert.equal(saved.agreementDocumentId, "");
  assert.equal(h.requests.some(request => request.method === "POST"), false);
  assert.match(text(h.render()), /Draft saved. Add the director business email/);
  assert.match(field(h.render(), "Witness business email").props.error, /witness/);
});

test("training is reachable for owners and staff and learner bundles never import the answer bank", () => {
  const read = (name) => fs.readFileSync(new URL(`../src/components/${name}`, import.meta.url), "utf8");
  assert.match(read("DirectTradeDashboard.tsx"), /workspace === "tasks" \|\| workspace === "training"\) && <TradeTasksAndTraining/);
  assert.match(read("TradeTeamPortal.tsx"), /portalView === "tasks" \|\| portalView === "training"\) && <TradeTasksAndTraining/);
  assert.match(read("TradeTasksAndTraining.tsx"), /tab === 'tasks' \? <><TradeTrainingSummary user=\{user\} onOpenTraining=\{\(\) => onTab\('training'\)\} \/><TradeTasksWorkspace user=\{user\} \/><\/> : <TradeTrainingWorkspace user=\{user\}/);
  assert.match(read("TradeTeamPortal.tsx"), /onOpenOwnTraining=\{\(\) => setPortalView\("training"\)\}/);
  assert.match(read("DirectTradeDashboard.tsx"), /onOpenOwnTraining=\{\(\) => setWorkspace\("training"\)\}/);
  assert.doesNotMatch(read("DirectTradePartnerForm.tsx"), /<TradeCreditexOnboarding/);
  assert.match(read("TradeBusinessSettingsWorkspace.tsx"), /<TradeCreditexOnboarding user=\{user\}/);
  assert.doesNotMatch(source, /correctOptionId|TRAINING_MODULES|creditex-training-curriculum|localStorage/);
  assert.match(source, /result\?\.feedback/);
  assert.match(read("CreditexOnboardingReviewWorkspace.tsx"), /expectedVersion: curriculum\.version, expectedHash: curriculum\.contentHash/);
});

test("reviewer sees exact source gaps and can withdraw but cannot activate incomplete curriculum", async () => {
  const partial = { ...course("awaiting_review"), contentHash: "retained-hash", reviewUpdatedAt: "", questions: [],
    sourceCoverage: { status: "partial", gaps: ["Current activity assignment template has not been verified."] } };
  const h = harness(async () => ({ applications: [], modules: [partial], completions: [] }), "CreditexOnboardingReviewWorkspace");
  let tree = await h.mount(); button(tree, "Curriculum review").props.onClick(); tree = h.render();
  nodes(tree, (node) => node.type === "select")[0].props.onChange({ target: { value: partial.id } }); tree = h.render();
  assert.ok(text(tree).includes("Current activity assignment template has not been verified."));
  assert.ok(text(tree).includes("Source review is incomplete. Activation is locked."));
  assert.equal(button(tree, "Record curriculum decision").props.disabled, true);
  nodes(tree, (node) => node.type === "select" && node.props.name === "action")[0].props.onChange({ target: { value: "withdraw_module" } }); tree = h.render();
  assert.equal(button(tree, "Record curriculum decision").props.disabled, false);
});

test("blank service scope gives a setup action without suggesting approval", async () => {
  const h = harness(async () => ({ ok: true, business, memberId: "member-a", modules: [] }));
  const tree = await h.mount();
  assert.ok(text(tree).includes("service selections in Business settings"));
  assert.ok(text(tree).includes("capabilities in Team"));
  assert.ok(text(tree).includes("An empty list does not approve government program work"));
  assert.equal(button(tree, "Start assessment"), undefined);
});

test("reopening a module resumes at its saved unfinished question with earlier feedback retained", async () => {
  const prior = { questionId: 'q-consent', correct: true, correctAnswer: 'Before the relevant agreement', explanation: 'Get consent first.', sourceIds: ['esc'] };
  const pending = { questionId: 'q-photo', correct: false, correctAnswer: 'The actual installation', explanation: 'The photo must show the work at this property.', sourceIds: ['esc'] };
  const h = harness(async (_url, init) => init.method
    ? { ok: true, attempt: { ...attempt, answers: { 'q-consent': 'before', 'q-photo': 'stock' }, feedback: { 'q-consent': prior, 'q-photo': pending } } }
    : { ok: true, business, memberId: 'member-a', modules: [course()] });
  let tree = await learn(h); button(tree, 'Start assessment').props.onClick({ detail: 1 }); await flush(); tree = h.render();
  assert.match(text(tree), /Question\s+2\s+of\s+2/);
  assert.match(text(tree), /The photo must show the work at this property/);
  assert.equal(nodes(tree, node => node.type === 'input' && node.props.value === 'stock')[0].props.checked, true);
  assert.equal(button(tree, 'Submit assessment').props.disabled, true);
  button(tree, 'Previous question').props.onClick(); tree = h.render();
  assert.match(text(tree), /Get consent first/);
  assert.equal(nodes(tree, node => node.type === 'input' && node.props.value === 'before')[0].props.checked, true);
});

test("a stalled submit times out, keeps checked answers, and retries the same attempt", async () => {
  const timers = new Map(); let nextTimer = 0; let submissions = 0; const submitted = [];
  const runtime = { setTimeout(callback, milliseconds) { assert.equal(milliseconds, 25000); timers.set(++nextTimer, callback); return nextTimer; }, clearTimeout(id) { timers.delete(id); } };
  const h = harness(async (_url, init) => {
    if (!init.method) return { ok: true, business, memberId: 'member-a', modules: [course()] };
    const body = JSON.parse(init.body);
    if (body.action === 'start') return { ok: true, attempt };
    if (body.action === 'check') return { ok: true, feedback: { questionId: body.questionId, correct: true, correctAnswer: 'Correct answer', explanation: 'Explanation.', sourceIds: ['esc'] } };
    submissions++; submitted.push(body);
    if (submissions === 1) return new Promise(() => {});
    return { ok: true, result: { passed: true, scorePercent: 100, firstTryScorePercent: 100, criticalPassed: true, reference: 'SAVED-AFTER-RETRY', expiresAt: '2027-01-01' } };
  }, 'TradeTrainingWorkspace', {}, runtime);
  let tree = await learn(h); button(tree, 'Start assessment').props.onClick({ detail: 1 }); await flush(); tree = h.render();
  nodes(tree, node => node.type === 'input' && node.props.value === 'before')[0].props.onChange(); await flush(); tree = h.render();
  button(tree, 'Next question').props.onClick(); tree = h.render();
  nodes(tree, node => node.type === 'input' && node.props.value === 'actual')[0].props.onChange(); await flush(); tree = h.render();
  button(tree, 'Submit assessment').props.onClick(); await flush(); tree = h.render();
  assert.equal(button(tree, 'Submitting...').props.disabled, true);
  assert.equal(timers.size, 1); [...timers.values()][0](); await flush(); tree = h.render();
  assert.match(text(tree), /connection took too long/); assert.match(text(tree), /answers are still here/);
  assert.equal(button(tree, 'Submit assessment').props.disabled, false);
  assert.equal(nodes(tree, node => node.type === 'input' && node.props.value === 'actual')[0].props.checked, true);
  button(tree, 'Submit assessment').props.onClick(); await flush(); tree = h.render();
  assert.deepEqual(submitted[1], submitted[0]); assert.match(text(tree), /SAVED-AFTER-RETRY/); assert.equal(timers.size, 0);
});

test("a non-JSON response releases answer checking and keeps the selected answer available to retry", async () => {
  let checks = 0;
  const h = harness(async (_url, init) => {
    if (!init.method) return { ok: true, business, memberId: 'member-a', modules: [course()] };
    const body = JSON.parse(init.body); if (body.action === 'start') return { ok: true, attempt };
    checks++;
    if (checks === 1) return { response: new Response('<html>Temporary proxy error</html>', { headers: { 'content-type': 'text/html' }, status: 503 }) };
    return { ok: true, feedback: { questionId: body.questionId, correct: true, correctAnswer: 'Before the relevant agreement', explanation: 'Get consent first.', sourceIds: ['esc'] } };
  });
  let tree = await learn(h); button(tree, 'Start assessment').props.onClick({ detail: 1 }); await flush(); tree = h.render();
  nodes(tree, node => node.type === 'input' && node.props.value === 'before')[0].props.onChange(); await flush(); tree = h.render();
  assert.match(text(tree), /service did not return a result/);
  assert.equal(button(tree, 'Next question').props.disabled, true);
  assert.equal(nodes(tree, node => node.type === 'input' && node.props.value === 'before')[0].props.checked, true);
  button(tree, 'Check selected answer').props.onClick(); await flush(); tree = h.render();
  assert.equal(button(tree, 'Next question').props.disabled, false); assert.equal(checks, 2);
});


test("training uses canonical service groups and keeps activity requirements and completion counts distinct", async () => {
  const modules = [course(), { ...course(), id: "veu-48", title: "Activity 48 ceiling insulation", serviceCategory: "insulation", activityTemplateIds: ["veu-48"] },
    { ...course(), id: "veu-6-done", title: "Previous heating activity", status: "passed" }];
  const h = harness(async () => ({ ok: true, business, memberId: "member-a", trainingServiceStates: ["VIC"], modules }));
  let tree = await h.mount();
  const groups = () => nodes(tree, node => node.type === "details" && node.props.className === "serviceGroup");
  assert.equal(groups().length, 2);
  assert.match(text(groups()[0]), /Heating and cooling/); assert.match(text(groups()[0]), /1\s+of\s+2\s+modules passed/);
  assert.match(text(groups()[0]), /Required for\s+Heating and cooling\s+jobs using this activity under\s+VEU/);
  assert.match(text(groups()[1]), /Insulation/); assert.doesNotMatch(text(groups()[1]), /Activity 6 heating/);
  assert.match(text(tree), /Training for\s+VIC/); assert.doesNotMatch(text(tree), /NSW ESS/);
  nodes(tree, node => node.type === "select" && node.props["aria-label"] === "Service category")[0].props.onChange({ target: { value: "insulation" } }); tree = h.render();
  assert.equal(groups().length, 1); assert.equal(groups()[0].props.open, true); assert.match(text(groups()[0]), /Activity 48/);
  nodes(tree, node => node.type === "select" && node.props["aria-label"] === "Service category")[0].props.onChange({ target: { value: "" } }); tree = h.render();
  nodes(tree, node => node.type === "input" && node.props.type === "search")[0].props.onChange({ target: { value: "Heating and cooling" } }); tree = h.render();
  assert.equal(groups().length, 1); assert.match(text(groups()[0]), /Activity 6/);
});

test('Other activities are separate named sections with precise filtering and custom form membership', async () => {
  const modules = [
    { ...course(), id: 'veu-26', title: 'Activity 26', serviceCategory: 'other', activityTemplateIds: ['veu-26'] },
    { ...course(), id: 'veu-32', title: 'Activity 32', serviceCategory: 'other', activityTemplateIds: ['veu-32'] },
    { ...course(), id: 'custom-one', title: 'Extra checks', serviceCategory: 'other', trainingSection: 'pool-pumps', activityTemplateIds: [] },
  ];
  const h = harness(async () => ({ ok: true, business, memberId: 'member-a', modules }));
  let tree = await h.mount();
  const groups = nodes(tree, node => node.type === 'details' && node.props.className === 'serviceGroup');
  assert.equal(groups.length, 2);
  assert.match(text(groups[0]), /Commercial refrigeration/); assert.match(text(groups[0]), /Activity 32/);
  assert.match(text(groups[1]), /Pool and spa pumps/); assert.match(text(groups[1]), /Activity 26/); assert.match(text(groups[1]), /Extra checks/);
  nodes(tree, node => node.type === 'select' && node.props['aria-label'] === 'Service category')[0].props.onChange({ target: { value: 'other:pool-pumps' } }); tree = h.render();
  assert.doesNotMatch(text(tree), /Activity 32/); assert.match(text(tree), /Activity 26/);
});

test('module links open only assigned learning material once and never start assessments automatically', async () => {
  const modules = [course(), { ...course(), id: 'veu-48', title: 'Activity 48', serviceCategory: 'insulation', activityTemplateIds: ['veu-48'] }];
  const h = harness(async () => ({ ok: true, business, memberId: 'member-a', modules }), 'TradeTrainingWorkspace', {}, { window: { location: { search: '?workspace=training&module=veu-48' } } });
  let tree = await h.mount();
  assert.ok(nodes(tree, node => node.type === 'section' && node.props['aria-label'] === 'Activity 48 learning and assessment').length);
  assert.equal(button(tree, 'Start assessment'), undefined);
  button(tree, 'Open learning material').props.onClick(); tree = h.render();
  button(tree, 'Refresh status').props.onClick(); await flush(); tree = h.render();
  assert.ok(nodes(tree, node => node.type === 'section' && node.props['aria-label'] === 'Activity 6 heating and cooling learning and assessment').length);
  assert.equal(h.requests.filter(item => item.method).length, 0);
  const unknown = harness(async () => ({ ok: true, business, memberId: 'member-a', modules: [course()] }), 'TradeTrainingWorkspace', {}, { window: { location: { search: '?module=not-assigned' } } });
  assert.equal(button(await unknown.mount(), 'Start assessment'), undefined);
});


test("office-only staff receive a clear booking explanation without installation modules or empty-list warnings", async () => {
  const h = harness(async () => ({ ok: true, business, memberId: "office-a", officeOnly: true, selectedMember: { isOwner: false }, modules: [], trainingServiceStates: ["VIC"] }));
  const tree = await h.mount();
  assert.match(text(tree), /No installation training needed/);
  assert.match(text(tree), /book and manage work within your access permissions/);
  assert.match(text(tree), /For rebate work, the business must be eligible and the technician must have current training and credentials/);
  assert.doesNotMatch(text(tree), /An empty list does not approve|0\s+of\s+0\s+activity modules passed|No activity modules are assigned/);
  assert.equal(nodes(tree, node => node.type === 'section' && node.props['aria-label'] === 'Your activity modules').length, 0);
  assert.equal(button(tree, 'Start assessment'), undefined);
});

test("owners reuse their own current pass while on-site staff retain their own training requirement", async () => {
  const passedCourse = { ...course(), status: "passed", completion: { reference: "OWNER-CURRENT-PASS", expiresAt: "2027-01-01" } };
  const owner = harness(async () => ({ ok: true, business, memberId: "owner", officeOnly: false, selectedMember: { isOwner: true }, modules: [passedCourse] }));
  let tree = await owner.mount();
  assert.match(text(tree), /pass counts for both the business training requirement and your own on-site work/);
  assert.match(text(tree), /complete each current module once/);
  assert.match(text(tree), /Any other on-site team member must earn their own pass/);
  assert.match(text(tree), /1\s+of\s+1\s+activity modules passed/);
  nodes(tree, node => node.type === 'select' && node.props['aria-label'] === 'Training status')[0].props.onChange({ target: { value: 'passed' } }); tree = owner.render();
  assert.match(text(tree), /OWNER-CURRENT-PASS/); assert.equal(button(tree, 'Open learning material'), undefined);
  const worker = harness(async () => ({ ok: true, business, memberId: "worker", officeOnly: false, selectedMember: { isOwner: false }, modules: [course()] }));
  const workerTree = await worker.mount(); assert.ok(button(workerTree, 'Open learning material'));
  assert.doesNotMatch(text(workerTree), /No installation training needed|Your current activity pass counts/);
});

test('service region guidance directs owners to Business and technicians to their Team profile', async () => {
  const overview = { ok: true, business, memberId: 'member-a', modules: [course()], trainingServiceStates: ['VIC'] };
  const owner = await harness(async () => ({ ...overview, selectedMember: { isOwner: true } })).mount();
  assert.match(text(owner), /Change your business regions in Business > Services and areas/);
  assert.doesNotMatch(text(owner), /change your regions in Team/);
  const worker = await harness(async () => ({ ...overview, selectedMember: { isOwner: false } })).mount();
  assert.match(text(worker), /Team > your profile > Service regions/);
  assert.match(text(worker), /Only regions the business also serves apply/);
});

test("team overview labels office-only members without a misleading zero-of-zero pass count", async () => {
  const h = harness(async () => ({ ok: true, business, memberId: "owner", modules: [], team: [{ memberId: "office", displayName: "Office Scheduler", officeOnly: true, modules: [] }, { memberId: "field", displayName: "Installer", officeOnly: false, modules: [{ id: "veu-6", title: "Activity 6", status: "required" }] }] }));
  let tree = await h.mount();
  assert.match(text(tree), /Office Scheduler\s+·\s+Office only · no installation training required/);
  assert.doesNotMatch(text(tree), /Office Scheduler\s+·\s+0\/0/);
  button(tree, 'Office Scheduler').props.onClick(); tree = h.render();
  assert.match(text(tree), /business and assigned technician must meet the activity requirements/);
});
