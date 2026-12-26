import { getD1 } from "../../../../../db";
import { mfaErrorResponse, adminJson, cleanAdminText, sameOrigin } from "@/lib/admin-server";
import { assignedJob, canAssignJob, requireInstallerTeamAccess } from "@/lib/trade-team-server";
import { canRescheduleWithinScope } from "@/lib/trade-team-permission-policy.mjs";
import { crewMutationGuard, crewScheduleMemberIds } from "@/lib/trade-crews";
import { PATCH as changeSchedule } from "../../trade-schedule/route";
import { scheduleWeekStartForDate } from "@/lib/trade-schedule";
import { jobSyncChangeStatements, nextJobRevision } from "@/lib/trade-team-sync-server";
import { previousTradeScheduleMutationGuardStatement } from "@/lib/trade-compliance-intent-replan-server";
import { cancelAppointmentInConnectedCalendars } from "@/lib/trade-calendar-sync-server";
import { sendDirectAppointmentCalendarInvite } from "@/lib/direct-appointment-invite-server";
import { rentalAssignmentRequiredGates, rentalAssignmentCredentialSql } from "@/lib/trade-rental-credentials";
import { deleteTradeJob, scheduleJobFileCleanup } from "@/lib/trade-job-deletion-server";
import { assertTradeJobCanCancel,tradeJobCancellationGuard } from "@/lib/trade-job-cancellation-server";
import { deriveTradeJobLifecycle } from "@/lib/trade-job-lifecycle";
import { serviceCapabilityIds } from "@/lib/energy-service-catalogue.mjs";

export const runtime = "edge";
type Row = Record<string, unknown>;

async function context(request: Request, workOrderId: string, appointmentId = '', action = '') {
  const access = await requireInstallerTeamAccess(request);
  const job = await assignedJob(access, workOrderId);
  const db = getD1();
  const scheduleMemberIds = crewScheduleMemberIds(access);
  const allVisits = scheduleMemberIds === null || (!access.crewId && action === 'cancel');
  const [visits, customer, outsideCrewVisit] = await Promise.all([
    db.prepare(`SELECT id, revision, status, starts_at, ends_at, assignee_member_id FROM trade_crm_appointments
      WHERE work_order_id = ? AND firebase_uid = ?
        AND (? = 1 OR assignee_member_id IN (SELECT value FROM json_each(?)))
      ORDER BY CASE WHEN status IN ('scheduled', 'en_route', 'arrived', 'in_progress') THEN 0 ELSE 1 END,
        CASE WHEN assignee_member_id = ? THEN 0 ELSE 1 END, starts_at, created_at`)
      .bind(workOrderId, access.ownerUid, allVisits ? 1 : 0, JSON.stringify(scheduleMemberIds || []), access.memberId).all<Row>(),
    db.prepare(`SELECT c.id, c.first_name, c.last_name, c.business_name, c.phone, c.email, c.updated_at
      FROM trade_crm_job_details d JOIN trade_crm_customers c ON c.id = d.crm_customer_id
        AND c.firebase_uid = d.firebase_uid AND c.record_status = 'active'
      WHERE d.work_order_id = ? AND d.firebase_uid = ? AND d.customer_source IN ('trade_owned', 'public_lead_released')`)
      .bind(workOrderId, access.ownerUid).first<Row>(),
    !access.isOwner && access.crewId ? db.prepare(`SELECT 1 outside_crew FROM trade_crm_appointments
      WHERE work_order_id = ? AND firebase_uid = ?
        AND COALESCE(assignee_member_id, '') NOT IN (SELECT value FROM json_each(?)) LIMIT 1`)
      .bind(workOrderId, access.ownerUid, JSON.stringify(scheduleMemberIds || [])).first<Row>() : Promise.resolve(null),
  ]);
  const appointment = appointmentId ? visits.results.find(visit => visit.id === appointmentId) || null : visits.results[0] || null;
  if (appointmentId && !appointment) throw new Error('APPOINTMENT_NOT_FOUND');
  if (['reschedule', 'no_show'].includes(action) && !appointmentId && visits.results.length > 1) throw new Error('APPOINTMENT_SELECTION_REQUIRED');
  const protectedJob = job.source_type === 'opportunity' || !['trade_owned', 'public_lead_released'].includes(job.customer_source);
  const mutable = !protectedJob && !['imported', 'completed', 'cancelled'].includes(job.stage);
  const canReschedule = mutable && canRescheduleWithinScope(access, String(appointment?.assignee_member_id || job.assignee_member_id));
  const active = Boolean(appointment && ['scheduled', 'en_route', 'arrived', 'in_progress'].includes(String(appointment.status)));
  const permissions = { schedule: canReschedule && !active && appointment?.status !== 'no_show',
    reschedule: canReschedule && Boolean(appointment && (active || appointment.status === 'no_show')),
    noShow: canReschedule && active, cancel: mutable && !outsideCrewVisit && (access.isOwner || access.canManageJobs) && canRescheduleWithinScope(access, job.assignee_member_id),
    editCustomer: !protectedJob && Boolean(customer) && (access.isOwner || access.canManageCustomers),
    deleteJob: !protectedJob && job.stage !== 'completed' && (access.isOwner || (!access.crewId && access.canManageJobs)) };
  return { access, job, appointment, visits: visits.results, customer: protectedJob ? null : customer, permissions };
}

function fail(error: unknown) {
  const mfa = mfaErrorResponse(error);
  if (mfa) return mfa;
  if (error instanceof Error && 'code' in error && typeof error.code === 'string' && error.code.startsWith('JOB_DELETE_')) {
    return adminJson({ ok: false, code: error.code, error: error.message }, error.code === 'JOB_DELETE_NOT_ALLOWED' ? 403 : 409);
  }
  const code = error instanceof Error ? error.message : '';
  if (code === 'INVALID_DATE') return adminJson({ ok: false, error: 'Choose a valid appointment date.' }, 400);
  if (code === 'APPOINTMENT_SELECTION_REQUIRED') return adminJson({ ok: false, code, error: 'Choose the visit you want to change.' }, 409);
  if(code.includes('JOB_CANCEL_COMPLETED'))return adminJson({ok:false,error:'A job that has been completed cannot be cancelled. Its completed records must be retained.'},409);
  if (code === 'AUTH_REQUIRED') return adminJson({ ok: false, error: 'Sign in to continue.' }, 401);
  if (['JOB_NOT_FOUND', 'APPOINTMENT_NOT_FOUND'].includes(code)) return adminJson({ ok: false, error: 'Job or appointment not found.' }, 404);
  if (code === 'REVISION_CONFLICT' || code.includes('trade_crm_write_guard_verified_check')) return adminJson({ ok: false, error: 'This job changed. Reopen its actions and try again.', code: 'REVISION_CONFLICT' }, 409);
  if (code === 'JOB_NOT_ASSIGNED') return adminJson({ ok: false, error: 'This job is no longer assigned to you. Refresh your jobs or ask a manager to check the assignment.' }, 403);
  if (code === 'ABN_REVIEW_REQUIRED') return adminJson({ ok: false, error: 'Business verification is still required. Ask the owner to check the ABN review in Business settings.' }, 403);
  if (code === 'EMAIL_VERIFICATION_REQUIRED') return adminJson({ ok: false, error: 'Confirm your email using the link in your inbox, then sign in again.' }, 403);
  if (['TEAM_ACCESS_RECORD_REQUIRED', 'FIELD_ACCESS_REQUIRED', 'ACCOUNT_INACTIVE'].includes(code)) return adminJson({ ok: false, error: 'You need an active team login for this business. Ask the owner to check your access in Team.' }, 403);
  if (code === 'ACTION_NOT_ALLOWED') return adminJson({ ok: false, error: 'The job status or your team access prevents this change. Reopen the job to check its status or ask a manager for help.' }, 403);
  console.error('FIELD_APPOINTMENT_ACTION_FAILED', error instanceof Error ? error.message : 'Unknown error');
  return adminJson({ ok: false, error: 'The appointment action could not be saved. Try again.' }, 500);
}

export async function GET(request: Request) {
  if (!sameOrigin(request)) return adminJson({ ok: false, error: 'Request origin was not accepted.' }, 403);
  try {
    const url = new URL(request.url);
    const { access, job, appointment, visits, customer, permissions } = await context(request,
      cleanAdminText(url.searchParams.get('workOrderId'), 180), cleanAdminText(url.searchParams.get('appointmentId'), 180));
    scheduleJobFileCleanup(getD1());
    const date = cleanAdminText(url.searchParams.get('appointmentDate'), 10) || String(appointment?.starts_at || '').slice(0, 10);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne' }).format(new Date());
    const credentialDate = /^\d{4}-\d{2}-\d{2}$/.test(date) && date > today ? date : today;
    const modules = await getD1().prepare(`SELECT module_key FROM trade_rental_inspection_modules m
      JOIN trade_rental_inspections i ON i.id = m.inspection_id AND i.firebase_uid = m.firebase_uid
      WHERE i.work_order_id = ? AND i.firebase_uid = ? AND m.status <> 'superseded'`).bind(job.id, access.ownerUid).all<Row>();
    const gates = rentalAssignmentRequiredGates(modules.results.map(row => String(row.module_key)));
    const scheduleMemberIds = crewScheduleMemberIds(access);
    const members = permissions.schedule || permissions.reschedule ? await getD1().prepare(`SELECT id, display_name FROM trade_team_members
      WHERE owner_uid = ? AND status = 'active'
        AND (? = 1 OR id IN (SELECT value FROM json_each(?)))
        AND (member_uid = ? OR EXISTS (SELECT 1 FROM json_each(capabilities) WHERE value IN (SELECT value FROM json_each(?))))
        AND (member_uid = ? OR ? = 0 OR EXISTS (SELECT 1 FROM json_each(capabilities) WHERE value IN (SELECT value FROM json_each(?))))
        AND ${rentalAssignmentCredentialSql('trade_team_members.id', 'trade_team_members.owner_uid')}
      ORDER BY display_name COLLATE NOCASE LIMIT 100`).bind(access.ownerUid, scheduleMemberIds === null ? 1 : 0, JSON.stringify(scheduleMemberIds || []),
        access.ownerUid, JSON.stringify(serviceCapabilityIds(String(job.service_category || ''))), access.ownerUid, modules.results.length,
        JSON.stringify(serviceCapabilityIds('rental-inspection')),
        JSON.stringify(gates), credentialDate, credentialDate).all<Row>() : { results: [] };
    return adminJson({ ok: true, job: { id: job.id, revision: Number(job.revision), stage: job.stage },
      appointment: appointment ? { id: appointment.id, revision: Number(appointment.revision), status: appointment.status,
        startsAt: appointment.starts_at, endsAt: appointment.ends_at, memberId: appointment.assignee_member_id } : null,
      appointments: visits.map(visit => ({ id: visit.id, revision: Number(visit.revision), status: visit.status,
        startsAt: visit.starts_at, endsAt: visit.ends_at, memberId: visit.assignee_member_id })),
      permissions, customer: customer ? { id: customer.id, updatedAt: customer.updated_at, firstName: customer.first_name,
        lastName: customer.last_name, businessName: customer.business_name, phone: customer.phone, email: customer.email } : null,
      assignees: members.results.filter(member => canRescheduleWithinScope(access, String(member.id))
        && (member.id === (appointment?.assignee_member_id || job.assignee_member_id)
          || canAssignJob(access, String(appointment?.assignee_member_id || job.assignee_member_id), String(member.id))))
        .map(member => ({ id: member.id, displayName: member.display_name })) });
  } catch (error) { return fail(error); }
}

export async function PATCH(request: Request) {
  if (!sameOrigin(request)) return adminJson({ ok: false, error: 'Request origin was not accepted.' }, 403);
  try {
    const body = await request.json() as Row;
    const action = cleanAdminText(body.action, 40);
    const { access, job, appointment, customer, permissions } = await context(request,
      cleanAdminText(body.workOrderId, 180), cleanAdminText(body.appointmentId, 180), action);
    if (Number(body.expectedRevision) !== Number(job.revision)) throw new Error('REVISION_CONFLICT');
    const db = getD1(); const now = new Date().toISOString();
    if (action === 'delete') {
      if (body.confirmDelete !== true) return adminJson({ ok: false, error: 'Confirm that you want to permanently delete this job.' }, 400);
      if (!permissions.deleteJob) throw new Error('ACTION_NOT_ALLOWED');
      return adminJson(await deleteTradeJob(db, access, job));
    }
    if (action === 'update_customer') {
      if (!permissions.editCustomer || !customer) throw new Error('ACTION_NOT_ALLOWED');
      const patch = body.customer && typeof body.customer === 'object' && !Array.isArray(body.customer) ? body.customer as Row : {};
      if (patch.expectedUpdatedAt !== customer.updated_at) throw new Error('REVISION_CONFLICT');
      const firstName = cleanAdminText(patch.firstName, 80); const lastName = cleanAdminText(patch.lastName, 80);
      const phone = cleanAdminText(patch.phone, 40); const email = cleanAdminText(patch.email, 180).toLowerCase();
      if ((!firstName && !lastName && !customer.business_name) || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return adminJson({ ok: false, error: 'Add a name and check the email address.' }, 400);
      const related = await db.prepare(`SELECT w.id, w.revision, w.assignee_member_id FROM trade_work_orders w
        JOIN trade_crm_job_details d ON d.work_order_id = w.id AND d.firebase_uid = w.firebase_uid
        WHERE d.crm_customer_id = ? AND w.firebase_uid = ? AND w.record_status = 'active'`).bind(customer.id, access.ownerUid).all<Row>();
      const statements = [db.prepare(`UPDATE trade_crm_customers SET first_name = ?, last_name = ?, phone = ?, email = ?, updated_at = ?
        WHERE id = ? AND firebase_uid = ? AND updated_at = ? AND record_status = 'active'`)
        .bind(firstName, lastName, phone, email, now, customer.id, access.ownerUid, customer.updated_at),
        previousTradeScheduleMutationGuardStatement(db, { ownerUid: access.ownerUid, changedAt: now }),
        db.prepare(`UPDATE trade_crm_customer_contacts SET first_name = ?, last_name = ?, phone = ?, email = ?, updated_at = ?
          WHERE customer_id = ? AND firebase_uid = ? AND is_primary = 1 AND record_status = 'active'`)
          .bind(firstName, lastName, phone, email, now, customer.id, access.ownerUid)];
      for (const relatedJob of related.results) statements.push(
        db.prepare(`UPDATE trade_work_orders SET revision = revision + 1, updated_at = ? WHERE id = ? AND firebase_uid = ? AND revision = ?`)
          .bind(now, relatedJob.id, access.ownerUid, relatedJob.revision),
        previousTradeScheduleMutationGuardStatement(db, { ownerUid: access.ownerUid, changedAt: now }),
        ...jobSyncChangeStatements(db, { ownerUid: access.ownerUid, workOrderId: String(relatedJob.id), revision: nextJobRevision(relatedJob.revision), changedAt: now, audienceMemberId: String(relatedJob.assignee_member_id || '') }));
      statements.push(db.prepare(`INSERT INTO trade_work_order_events (id, work_order_id, firebase_uid, event_type, summary, created_at)
        VALUES (?, ?, ?, 'customer_contact_updated', ?, ?)`)
        .bind(crypto.randomUUID(), job.id, access.ownerUid, `Customer contact details updated by ${access.displayName}.`, now));
      await db.batch(statements);
      return adminJson({ ok: true, jobPatch: { revision: nextJobRevision(job.revision), customerName: customer.business_name || [firstName, lastName].filter(Boolean).join(' '), customerPhone: phone, customerEmail: email } });
    }
    if (!['schedule', 'reschedule', 'no_show', 'cancel'].includes(action)) return adminJson({ ok: false, error: 'Unsupported appointment action.' }, 400);
    if (action !== 'cancel' || body.appointmentId) {
      if (appointment ? String(body.appointmentId) !== appointment.id || Number(body.expectedAppointmentRevision) !== Number(appointment.revision)
        : Boolean(body.appointmentId) || Number(body.expectedAppointmentRevision || 0) !== 0) throw new Error('REVISION_CONFLICT');
    }
    if (action === 'schedule' || action === 'reschedule') {
      if (action === 'schedule' ? !permissions.schedule : !permissions.reschedule || !appointment) throw new Error('ACTION_NOT_ALLOWED');
      const memberId = cleanAdminText(body.memberId, 180);
      const currentMemberId = String(appointment?.assignee_member_id || job.assignee_member_id);
      if (!canRescheduleWithinScope(access, memberId)
        || (currentMemberId !== memberId && !canAssignJob(access, currentMemberId, memberId))) {
        return adminJson({ ok: false, error: 'Visit not changed. You don’t have permission to schedule this worker. Ask a manager to change the assignment.' }, 403);
      }
      {
        const modules = await db.prepare(`SELECT module_key FROM trade_rental_inspection_modules m
          JOIN trade_rental_inspections i ON i.id = m.inspection_id AND i.firebase_uid = m.firebase_uid
          WHERE i.work_order_id = ? AND i.firebase_uid = ? AND m.status <> 'superseded'`)
          .bind(job.id, access.ownerUid).all<Row>();
        const gates = rentalAssignmentRequiredGates(modules.results.map(row => String(row.module_key)));
        const date = String(body.startsAt || '').slice(0, 10);
        const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne' }).format(new Date());
        const checkedDate = date > today ? date : today;
        if (modules.results.length) {
          const worker = await db.prepare(`SELECT
            (member_uid = ? OR EXISTS (SELECT 1 FROM json_each(capabilities) WHERE value IN (SELECT value FROM json_each(?)))) AS service_enabled,
            ${rentalAssignmentCredentialSql('trade_team_members.id', 'trade_team_members.owner_uid')} AS credentials_current
            FROM trade_team_members WHERE id = ? AND owner_uid = ? AND status = 'active'`)
            .bind(access.ownerUid, JSON.stringify(serviceCapabilityIds('rental-inspection')), JSON.stringify(gates), checkedDate, checkedDate,
              memberId, access.ownerUid).first<{ service_enabled: number | null; credentials_current: number }>();
          if (!worker?.service_enabled || !worker.credentials_current) {
            const error = !worker ? 'This worker is missing or inactive. Refresh the schedule and select an active worker.'
              : !worker.service_enabled ? 'Rental inspections are not listed for this worker. Choose another worker or check Services performed on site in Team.'
                : 'The worker needs a valid licence or qualification and proof on file for each safety check on the visit date. Check their documents in Team or choose another qualified worker.';
            return adminJson({ ok: false, code: 'RENTAL_ASSIGNEE_CREDENTIAL_REQUIRED', error: `Visit not changed. ${error}` }, 409);
          }
        }
      }
      const scheduleChange = action === 'schedule' ? { action: 'schedule_job', workOrderId: job.id, expectedRevision: job.revision }
        : appointment ? { action: 'schedule_appointment', appointmentId: appointment.id, expectedRevision: appointment.revision, expectedJobRevision: job.revision } : null;
      if (!scheduleChange) throw new Error('ACTION_NOT_ALLOWED');
      const response = await changeSchedule(new Request(request.url, { method: 'PATCH', headers: request.headers, body: JSON.stringify({
        ...scheduleChange,
        startsAt: body.startsAt, durationMinutes: body.durationMinutes,
        memberId: body.memberId, weekStart: scheduleWeekStartForDate(String(body.startsAt || '')) }) }));
      if (!response.ok) return response;
      const result = await response.json() as Row;
      const saved = await db.prepare(`SELECT a.id, a.status, a.starts_at, a.ends_at, w.revision, w.stage, w.scheduled_start, w.scheduled_end,
        w.assignee_member_id, w.assignee_label FROM trade_crm_appointments a
        JOIN trade_work_orders w ON w.id = a.work_order_id AND w.firebase_uid = a.firebase_uid
        WHERE a.work_order_id = ? AND a.firebase_uid = ? AND a.status = 'scheduled' AND (? = '' OR a.id = ?)
        ORDER BY a.updated_at DESC, a.created_at DESC LIMIT 1`).bind(job.id, access.ownerUid,
          action === 'reschedule' ? appointment?.id : '', action === 'reschedule' ? appointment?.id : '').first<Row>();
      const email = action === 'schedule' && saved ? await sendDirectAppointmentCalendarInvite({
        ownerUid: access.ownerUid, actorUid: access.actorUid, appointmentId: String(saved.id), origin: new URL(request.url).origin,
      }) : Array.isArray(result.customerEmails) ? result.customerEmails[0] : null;
      return adminJson({ ok: true, jobPatch: saved ? { revision: Number(saved.revision), stage: saved.stage,
        lifecycleStatus: 'scheduled', appointmentId: saved.id, appointmentStatus: saved.status, appointmentStartsAt: saved.starts_at,
        appointmentEndsAt: saved.ends_at, scheduledStart: saved.scheduled_start, scheduledEnd: saved.scheduled_end,
        assigneeMemberId: saved.assignee_member_id, assigneeLabel: saved.assignee_label } : {},
        calendarSync: result.calendarSync, email });
    }
    if (action === 'no_show' ? !permissions.noShow : !permissions.cancel) throw new Error('ACTION_NOT_ALLOWED');
    if(action==='cancel')await assertTradeJobCanCancel(db,access.ownerUid,job.id);
    const status = action === 'no_show' ? 'no_show' : 'cancelled';
    const crewGuardStatements = [];
    if (!access.isOwner && access.crewId) {
      const guard = crewMutationGuard(access, [String(action === 'cancel' ? job.assignee_member_id : appointment?.assignee_member_id || '')]);
      crewGuardStatements.push(db.prepare(`INSERT INTO trade_crm_write_guards
        (id, firebase_uid, operation_id, step_number, verified, created_at)
        VALUES (?, ?, ?, 1, CASE WHEN ${guard.sql} AND (? = 0 OR NOT EXISTS (
          SELECT 1 FROM trade_crm_appointments crew_visit WHERE crew_visit.work_order_id = ? AND crew_visit.firebase_uid = ?
            AND (COALESCE(crew_visit.assignee_member_id, '') NOT IN (SELECT value FROM json_each(?))
              OR NOT EXISTS (SELECT 1 FROM trade_crew_members visit_membership
                JOIN trade_team_members visit_member ON visit_member.id = visit_membership.member_id
                  AND visit_member.owner_uid = visit_membership.owner_uid AND visit_member.status = 'active'
                WHERE visit_membership.owner_uid = crew_visit.firebase_uid AND visit_membership.crew_id = ?
                  AND visit_membership.member_id = crew_visit.assignee_member_id))
        )) THEN 1 ELSE 0 END, ?)`)
        .bind(crypto.randomUUID(), access.ownerUid, `crew-appointment:${crypto.randomUUID()}`, ...guard.bindings,
          action === 'cancel' ? 1 : 0, job.id, access.ownerUid, JSON.stringify(crewScheduleMemberIds(access) || []), access.crewId, now));
    }
    if (!appointment) {
      const revision = nextJobRevision(job.revision);
      await db.batch([
        ...crewGuardStatements,
        tradeJobCancellationGuard(db,access.ownerUid,job.id),
        db.prepare(`UPDATE trade_work_orders SET stage = 'cancelled', scheduled_start = '', scheduled_end = '', revision = ?, updated_at = ?
          WHERE id = ? AND firebase_uid = ? AND revision = ? AND assignee_member_id = ? AND stage = ?
            AND NOT EXISTS (SELECT 1 FROM trade_crm_appointments a WHERE a.work_order_id = trade_work_orders.id AND a.firebase_uid = trade_work_orders.firebase_uid)`)
          .bind(revision, now, job.id, access.ownerUid, job.revision, job.assignee_member_id, job.stage),
        previousTradeScheduleMutationGuardStatement(db, { ownerUid: access.ownerUid, changedAt: now }),
        db.prepare(`INSERT INTO trade_work_order_events (id, work_order_id, firebase_uid, event_type, summary, created_at)
          VALUES (?, ?, ?, 'job_cancelled', 'Unscheduled job cancelled.', ?)`)
          .bind(crypto.randomUUID(), job.id, access.ownerUid, now),
        ...jobSyncChangeStatements(db, { ownerUid: access.ownerUid, workOrderId: job.id, revision, changedAt: now, audienceMemberId: job.assignee_member_id }),
      ]);
      return adminJson({ ok: true, jobPatch: { revision, stage: status, lifecycleStatus: status,
        scheduledStart: '', scheduledEnd: '', appointmentStartsAt: '', appointmentEndsAt: '' } });
    }
    const otherAppointments = action === 'cancel' ? await db.prepare(`SELECT id, revision FROM trade_crm_appointments
      WHERE work_order_id = ? AND firebase_uid = ? AND id <> ? AND status IN ('scheduled', 'en_route', 'arrived', 'in_progress', 'no_show')`)
      .bind(job.id, access.ownerUid, appointment.id).all<Row>() : { results: [] };
    const revision = nextJobRevision(job.revision);
    const remainingVisitsSql = `EXISTS (SELECT 1 FROM trade_crm_appointments remaining_visit
      WHERE remaining_visit.work_order_id = trade_work_orders.id AND remaining_visit.firebase_uid = trade_work_orders.firebase_uid
        AND remaining_visit.status IN ('scheduled', 'en_route', 'arrived', 'in_progress', 'completed'))`;
    await db.batch([
      ...crewGuardStatements,
      ...(action==='cancel'?[tradeJobCancellationGuard(db,access.ownerUid,job.id)]:[]),
      ...otherAppointments.results.flatMap(other => [
        db.prepare(`UPDATE trade_crm_appointments SET status = 'cancelled', revision = revision + 1, updated_at = ?
          WHERE id = ? AND firebase_uid = ? AND revision = ? AND status IN ('scheduled', 'en_route', 'arrived', 'in_progress', 'no_show')`)
          .bind(now, other.id, access.ownerUid, other.revision),
        previousTradeScheduleMutationGuardStatement(db, { ownerUid: access.ownerUid, changedAt: now }),
      ]),
      db.prepare(`UPDATE trade_crm_appointments SET status = ?, revision = revision + 1, updated_at = ?
        WHERE id = ? AND firebase_uid = ? AND revision = ? AND status = ?`)
        .bind(status, now, appointment.id, access.ownerUid, appointment.revision, appointment.status),
      previousTradeScheduleMutationGuardStatement(db, { ownerUid: access.ownerUid, changedAt: now }),
      db.prepare(`UPDATE trade_work_orders
        SET stage = CASE WHEN ? = 'cancelled' OR NOT ${remainingVisitsSql} THEN ? ELSE stage END,
          scheduled_start = CASE WHEN ? = 'cancelled' OR NOT ${remainingVisitsSql} THEN '' ELSE scheduled_start END,
          scheduled_end = CASE WHEN ? = 'cancelled' OR NOT ${remainingVisitsSql} THEN '' ELSE scheduled_end END,
          revision = ?, updated_at = ?
        WHERE id = ? AND firebase_uid = ? AND revision = ? AND assignee_member_id = ? AND stage = ?`)
        .bind(status, status, status, status, revision, now, job.id, access.ownerUid, job.revision, job.assignee_member_id, job.stage),
      previousTradeScheduleMutationGuardStatement(db, { ownerUid: access.ownerUid, changedAt: now }),
      db.prepare(`INSERT INTO trade_work_order_events (id, work_order_id, firebase_uid, event_type, summary, created_at)
        VALUES (?, ?, ?, ?, ?, ?)`)
        .bind(crypto.randomUUID(), job.id, access.ownerUid, `appointment_${status}`,
          action === 'no_show' ? 'Customer was not available. Ready to contact and reschedule.' : 'Appointment and job cancelled.', now),
      ...jobSyncChangeStatements(db, { ownerUid: access.ownerUid, workOrderId: job.id, revision, changedAt: now,
        audienceMemberId: job.assignee_member_id, previousAudienceMemberId: String(appointment.assignee_member_id || '') }),
    ]);
    const [calendarSync, email] = await Promise.all([
      (async () => {
        const sync = await cancelAppointmentInConnectedCalendars(access.ownerUid, String(appointment.id));
        for (const other of otherAppointments.results) {
          const removed = await cancelAppointmentInConnectedCalendars(access.ownerUid, String(other.id));
          sync.attempted += removed.attempted; sync.synced += removed.synced; sync.failed += removed.failed;
        }
        return sync;
      })(),
      action === 'cancel' ? sendDirectAppointmentCalendarInvite({ ownerUid: access.ownerUid, appointmentId: String(appointment.id), origin: new URL(request.url).origin, change: 'cancelled' }) : Promise.resolve(null),
    ]);
    const saved = await db.prepare('SELECT stage,scheduled_start,scheduled_end FROM trade_work_orders WHERE id=? AND firebase_uid=?')
      .bind(job.id, access.ownerUid).first<Row>();
    if (!saved) throw new Error('JOB_NOT_FOUND');
    return adminJson({ ok: true, jobPatch: { revision, stage: saved.stage,
      lifecycleStatus: deriveTradeJobLifecycle({ workStage: saved.stage, scheduleDate: saved.scheduled_start }).status,
      appointmentId: appointment.id, appointmentStatus: status, scheduledStart: saved.scheduled_start,
      scheduledEnd: saved.scheduled_end, appointmentStartsAt: '', appointmentEndsAt: '' }, calendarSync, email });
  } catch (error) { return fail(error); }
}
