import { activityCanonical, activityHash } from './trade-activity-forms.ts';
import { activityOptionLabel } from './trade-activity-form-flow.ts';
import { createOfficialSafetyCheckForm, type SafetyEdition } from './official-safety-check-forms.ts';
import { rentalAssessmentTemplateSnapshot } from './trade-rental-assessment.mjs';
import { rentalAssessorCheckPresentation, rentalAssessorHelp } from './rental-assessor-workflow.mjs';
import type { ActivityField, ActivityForm } from './trade-activity-form-types';
import type { SafetyCheckKind } from './job-safety-check';

import type { RentalFormKind, RentalQuestion, ExtraQuestion, RentalMaster } from './rental-form-types';

const invalid = (): never => { throw new Error('INVALID_ACTIVITY_MASTER'); };
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
export function kindOf(raw: unknown): RentalFormKind {
  if (raw === 'minimum_standards' || raw === 'electrical_visual' || raw === 'electrical' || raw === 'gas') return raw;
  return invalid();
}
function baseQuestions(kind: RentalFormKind, edition: SafetyEdition = 'vic-2026-12'): RentalQuestion[] {
  if (kind === 'minimum_standards') {
    const sections = rentalAssessmentTemplateSnapshot([kind]).modules.minimum_standards.sections;
    return sections.flatMap((section: { title: string; checks: { key: string }[] }) => section.checks
      .filter(check => check.key !== 'shower_2027_readiness')
      .map(check => {
        const view = rentalAssessorCheckPresentation(check);
        return { key: check.key, label: view.prompt, section: section.title, help: view.help, notes: true,
          options: check.key === 'showerhead_rating' ? [] : view.outcomeOptions, extras: [] };
      }));
  }
  return createOfficialSafetyCheckForm(kind, 2, edition).fields.map(field => ({
    key: field.key, label: field.label, section: field.section, help: field.help,
    options: field.options.map(value => ({ value, label: activityOptionLabel(value, field.optionLabels?.[value]) })),
    ...(field.key === 'gas.additional_comments' ? { notes: true } : {}), extras: [],
  }));
}
function text(value: unknown, limit: number, allowEmpty = false) {
  if (typeof value !== 'string' || (!allowEmpty && !value.trim()) || value.length > limit || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) return invalid();
  return value.trim();
}

// Only presentation and extra inputs are authorable. Rebuild keys, sections,
// option codes, signers, gates, PDF bindings and repeat groups on the server.
export function validateRentalQuestions(kind: RentalFormKind, raw: unknown): RentalQuestion[] {
  const base = baseQuestions(kind);
  if (!Array.isArray(raw) || raw.length !== base.length) return invalid();
  const keys = new Set<string>();
  return base.map((original, index) => {
    const entry: unknown = raw[index];
    if (!object(entry) || entry.key !== original.key || !Array.isArray(entry.options)
      || entry.options.length !== original.options.length || !Array.isArray(entry.extras) || entry.extras.length > 12
      || original.notes !== undefined && typeof entry.notes !== 'boolean') return invalid();
    const options = entry.options.map((choice: unknown, i: number) => {
      if (!object(choice) || choice.value !== original.options[i].value) return invalid();
      return { value: original.options[i].value, label: text(choice.label, 500) };
    });
    if (new Set(options.map(choice => choice.label.toLowerCase())).size !== options.length) return invalid();
    const extras = entry.extras.map((extra: unknown): ExtraQuestion => {
      if (!object(extra) || typeof extra.type !== 'string' || typeof extra.key !== 'string' || !/^extra_[a-f0-9-]{36}$/.test(extra.key) || keys.has(extra.key)
        || !['text', 'notes', 'select'].includes(extra.type) || typeof extra.required !== 'boolean'
        || !Array.isArray(extra.options) || extra.options.length > 30) return invalid();
      keys.add(extra.key);
      const choices = extra.options.map(value => text(value, 100));
      if (extra.type === 'select' ? choices.length < 2 || new Set(choices.map(v => v.toLowerCase())).size !== choices.length : choices.length) return invalid();
      return { key: extra.key, label: text(extra.label, 240), required: extra.required, options: choices,
        type: extra.type === 'select' || extra.type === 'notes' ? extra.type : 'text' };
    });
    return { ...original, label: text(entry.label, 500), help: text(entry.help, 2000, true), options, extras,
      ...(original.notes !== undefined ? { notes: entry.notes === true } : {}) };
  });
}

const templateId = (kind: RentalFormKind) => 'tlink-rental-' + kind;
export async function rentalMaster(db: D1Database, rawKind: unknown, version?: number): Promise<RentalMaster> {
  const kind = kindOf(rawKind);
  const row = await db.prepare(`SELECT m.form_json, m.form_sha256, m.version FROM trade_activity_field_masters m
    JOIN compliance_organisations o ON o.id=m.organisation_id AND o.organisation_code='CREDITEX-AU'
    WHERE m.activity_template_id=? AND m.variant_id='rental-v1' AND ${version ? 'm.version=?' : "o.status='active'"}
    ORDER BY m.version DESC LIMIT 1`).bind(templateId(kind), ...(version ? [version] : []))
    .first<{ form_json: string; form_sha256: string; version: number }>();
  if (!row) {
    if (version) throw new Error('ACTIVITY_MASTER_INTEGRITY_FAILED');
    return { kind, version: 0, questions: baseQuestions(kind) };
  }
  const saved: RentalMaster = JSON.parse(row.form_json);
  if (activityHash(saved) !== row.form_sha256 || saved.kind !== kind || saved.version !== row.version) throw new Error('ACTIVITY_MASTER_INTEGRITY_FAILED');
  // Verify the original bytes before projecting retired choices out of the editor and new jobs.
  if (kind === 'minimum_standards') return { ...saved, questions: saved.questions.map(question => ({
    ...question, help: rentalAssessorHelp(question.help),
    options: question.options.filter(choice => choice.value !== 'specialist_verification_required'),
  })) };
  if (version || kind === 'electrical_visual') return saved;
  // Merge only unchanged default wording from an older edition. Preserve
  // authored text and additions, including extras on the old visual reference.
  const old = new Map(baseQuestions(kind, 'original').map(q => [q.key, q]));
  const previous = new Map(saved.questions.map(q => [q.key, q]));
  const questions = baseQuestions(kind).map(q => {
    const authored = previous.get(q.key);
    if (!authored) return q;
    const original = old.get(q.key);
    return { ...authored, section: q.section,
      label: authored.label === original?.label ? q.label : authored.label,
      help: authored.help === original?.help ? q.help : authored.help,
      extras: q.key === 'electrical.observations'
        ? [...(previous.get('electrical.visual_record')?.extras || []), ...authored.extras] : authored.extras };
  });
  return { ...saved, questions };
}

export async function publishRentalMaster(db: D1Database, actor: { uid: string; organisationId: string }, body: Record<string, unknown>) {
  const kind = kindOf(body.kind), expected = body.expectedVersion;
  if (typeof expected !== 'number' || !Number.isSafeInteger(expected) || expected < 0) return invalid();
  const master = { kind, version: expected + 1, questions: validateRentalQuestions(kind, body.questions) };
  const result = await db.prepare(`INSERT INTO trade_activity_field_masters
    (id,organisation_id,activity_template_id,variant_id,version,form_json,form_sha256,published_by_uid,published_at)
    SELECT ?,?,?,'rental-v1',?,?,?,?,? WHERE EXISTS(SELECT 1 FROM compliance_organisations WHERE id=? AND organisation_code='CREDITEX-AU' AND status='active')
    AND COALESCE((SELECT MAX(version) FROM trade_activity_field_masters WHERE organisation_id=? AND activity_template_id=? AND variant_id='rental-v1'),0)=?`)
    .bind(crypto.randomUUID(), actor.organisationId, templateId(kind), master.version, activityCanonical(master), activityHash(master),
      actor.uid, new Date().toISOString(), actor.organisationId, actor.organisationId, templateId(kind), expected).run();
  if (result.meta.changes !== 1) throw new Error('ACTIVITY_MASTER_CHANGED');
  return master;
}

export async function publishedSafetyForm(db: D1Database, kind: SafetyCheckKind, version?: number, edition: SafetyEdition = 'vic-2026-12'): Promise<ActivityForm> {
  if (version === 1 || version === 2) return createOfficialSafetyCheckForm(kind, version, edition);
  const master = await rentalMaster(db, kind, version ? version - 2 : undefined);
  return safetyFormForMaster(kind, master, edition);
}

export function safetyFormForMaster(kind: SafetyCheckKind, master: RentalMaster, edition: SafetyEdition = 'vic-2026-12'): ActivityForm {
  const form = createOfficialSafetyCheckForm(kind, 2, edition);
  if (!master.version) return form;
  const questions = new Map(master.questions.map(question => [question.key, question]));
  const fields = form.fields.flatMap((field): ActivityField[] => {
    const q = questions.get(field.key);
    if (!q) return [field];
    const modified = { ...field, label: q.label, help: q.help,
      ...(q.options.length ? { optionLabels: Object.fromEntries(q.options.map(o => [o.value, o.label])) } : {}) };
    const extras = q.extras.map((extra): ActivityField => ({
      ...extra, phase: 'after', section: field.section, type: extra.type === 'select' ? 'select' : 'text',
      help: '', ...(extra.type === 'notes' ? { multiline: true } : {}),
      ...(field.repeatGroup ? { repeatGroup: field.repeatGroup } : {}),
      ...(field.condition ? { condition: field.condition } : {}),
      ...(extra.options.length ? { optionLabels: Object.fromEntries(extra.options.map(value => [value, value])) } : {}),
    }));
    return [...(q.notes === false ? [] : [modified]), ...extras];
  });
  return { ...form, fields, version: 2 + master.version };
}

export async function publishedRentalSnapshot(db: D1Database, keys: string[], scope: string) {
  const snapshot = rentalAssessmentTemplateSnapshot(keys, scope);
  if (!keys.includes('minimum_standards')) return snapshot;
  const master = await rentalMaster(db, 'minimum_standards');
  if (master.version) {
    const questions = new Map(master.questions.map(q => [q.key, q]));
    const standards = snapshot.modules.minimum_standards;
    standards.masterVersion = master.version;
    for (const section of standards.sections) for (const check of section.checks) {
      const q = questions.get(check.key);
      if (!q) continue;
      check.masterQuestion = q;
      check.outcomeOptions = q.options;
      check.prompt = q.label;
      check.help = q.help;
    }
  }
  return snapshot;
}
