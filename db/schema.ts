import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, primaryKey, real, sqliteTable, sqliteView, text, uniqueIndex } from "drizzle-orm/sqlite-core";
export * from "./trade-work-time-schema";
export * from "./trade-crews-schema";
export * from "./trade-fleet-schema";
export * from "./trade-swms-schema";
export * from "./trade-business-tasks-schema";
export * from "./trade-member-engagement-schema";
export * from "./portal-workspace-profile-schema";
export * from "./portal-team-workspace-schema";
export * from "./creditex-job-audit-schema";
export * from "./form-compliance-schema";
export * from "./rental-correction-schema";

export const tradeMapLocationCache = sqliteTable("trade_map_location_cache", {
  ownerUid: text("owner_uid").notNull(), addressKey: text("address_key").notNull(), address: text("address").notNull(),
  provider: text("provider").notNull().default("gnaf"), sourceVersion: text("source_version").notNull().default(""), sourceId: text("source_id").notNull().default(""),
  status: text("status").notNull().default("pending"), lat: real("lat"), lng: real("lng"),
  approximate: integer("approximate").notNull().default(0), reason: text("reason").notNull().default(""),
  checkedAt: text("checked_at").notNull().default(""), expiresAt: text("expires_at").notNull().default(""),
  leaseToken: text("lease_token").notNull().default(""), leaseExpiresAt: text("lease_expires_at").notNull().default(""),
  retryAfter: text("retry_after").notNull().default(""),
}, t => [primaryKey({ columns: [t.ownerUid, t.addressKey] }),
  index("trade_map_location_cache_expiry_idx").on(t.expiresAt).where(sql`${t.provider}='google' AND ${t.expiresAt}<>''`),
  index("trade_map_location_cache_lease_idx").on(t.ownerUid, t.leaseToken).where(sql`${t.leaseToken}<>''`),
  check("trade_map_location_cache_provider", sql`${t.provider} IN ('google','gnaf')`),
  check("trade_map_location_cache_status", sql`${t.status} IN ('pending','located','unlocated','error')`),
  check("trade_map_location_cache_approximate", sql`${t.approximate} IN (0,1)`),
  check("trade_map_location_cache_key", sql`length(${t.addressKey}) BETWEEN 1 AND 1000`),
  check("trade_map_location_cache_address", sql`length(${t.address}) BETWEEN 1 AND 1000`),
  check("trade_map_location_cache_source", sql`(${t.provider}='google' AND ${t.sourceVersion}='' AND ${t.sourceId}='') OR (${t.provider}='gnaf' AND ${t.expiresAt}='' AND (${t.status} NOT IN ('located','unlocated') OR length(${t.sourceVersion}) BETWEEN 1 AND 180))`),
  check("trade_map_location_cache_position", sql`(${t.status}='located' AND ${t.lat} BETWEEN -55 AND -9 AND ${t.lng} BETWEEN 96 AND 169 AND ${t.lat} IS NOT NULL AND ${t.lng} IS NOT NULL AND ((${t.provider}='google' AND ${t.expiresAt}<>'') OR (${t.provider}='gnaf' AND length(${t.sourceId}) BETWEEN 1 AND 180))) OR (${t.status}<>'located' AND ${t.lat} IS NULL AND ${t.lng} IS NULL)`),
]);

export const tradeEmailConnections = sqliteTable("trade_email_connections", {
  ownerUid: text("owner_uid").primaryKey().notNull(), id: text("id").notNull().unique(),
  provider: text("provider").notNull(), externalId: text("external_id").notNull(), senderEmail: text("sender_email").notNull(),
  displayName: text("display_name").notNull(), encryptedCredentials: text("encrypted_credentials").notNull(), status: text("status").notNull(),
  refreshLock: text("refresh_lock").notNull().default(""), refreshLockUntil: text("refresh_lock_until").notNull().default(""),
  lastTestAt: text("last_test_at").notNull().default(""), lastError: text("last_error").notNull().default(""),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, t => [check("trade_email_connection_provider", sql`${t.provider} IN ('google','microsoft')`),
  check("trade_email_connection_status", sql`${t.status} IN ('connected','reconnect_required','disconnected')`)]);

export const tradeEmailOauthStates = sqliteTable("trade_email_oauth_states", {
  ownerUid: text("owner_uid").primaryKey().notNull(), provider: text("provider").notNull(), stateHash: text("state_hash").notNull().unique(),
  browserHash: text("browser_hash").notNull(), encryptedVerifier: text("encrypted_verifier").notNull(), redirectUri: text("redirect_uri").notNull(),
  expiresAt: text("expires_at").notNull(), consumedAt: text("consumed_at").notNull().default(""),
}, t => [check("trade_email_state_provider", sql`${t.provider} IN ('google','microsoft')`)]);

export const tradeEmailSubmissions = sqliteTable("trade_email_submissions", {
  id: text("id").primaryKey().notNull(), ownerUid: text("owner_uid").notNull(), actorUid: text("actor_uid").notNull(),
  connectionId: text("connection_id").notNull(), requestKey: text("request_key").notNull(), contentHash: text("content_hash").notNull(),
  senderEmail: text("sender_email").notNull(), recipientEmail: text("recipient_email").notNull(), subject: text("subject").notNull(),
  provider: text("provider").notNull(), status: text("status").notNull(), providerMessageId: text("provider_message_id").notNull().default(""),
  errorCode: text("error_code").notNull().default(""), retryAfter: text("retry_after").notNull().default(""),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, t => [uniqueIndex("trade_email_submissions_owner_request").on(t.ownerUid, t.requestKey),
  index("trade_email_submissions_owner_created").on(t.ownerUid, t.createdAt),
  check("trade_email_submission_provider", sql`${t.provider} IN ('google','microsoft','resend')`),
  check("trade_email_submission_status", sql`${t.status} IN ('sending','accepted','failed','uncertain')`)]);

export const tradeAccounts = sqliteTable("trade_accounts", {
  firebaseUid: text("firebase_uid").primaryKey(),
  email: text("email").notNull(),
  businessName: text("business_name").notNull(),
  abn: text("abn").notNull().default(""),
  addressLine1: text("address_line_1").notNull().default(""),
  suburb: text("suburb").notNull().default(""),
  addressState: text("address_state").notNull().default(""),
  postcode: text("postcode").notNull().default(""),
  contactName: text("contact_name").notNull(),
  managerName: text("manager_name").notNull().default(""),
  phone: text("phone").notNull().default(""),
  partnerType: text("partner_type").notNull().default("installer"),
  businessWebsite: text("business_website").notNull().default(""),
  googleBusinessProfileUrl: text("google_business_profile_url").notNull().default(""),
  serviceStates: text("service_states").notNull().default("[]"),
  capabilities: text("capabilities").notNull().default("[]"),
  summary: text("summary").notNull().default(""),
  accountStatus: text("account_status").notNull().default("active"),
  verificationStatus: text("verification_status").notNull().default("not_started"),
  verifiedAbn: text("verified_abn").notNull().default(""),
  verificationReviewId: text("verification_review_id").notNull().default(""),
  verificationReviewedAt: text("verification_reviewed_at").notNull().default(""),
  verificationReviewedByUid: text("verification_reviewed_by_uid").notNull().default(""),
  availabilityStatus: text("availability_status").notNull().default("paused"),
  serviceBasePostcode: text("service_base_postcode").notNull().default(""),
  serviceRadiusKm: integer("service_radius_km").notNull().default(50),
  emailOpportunities: integer("email_opportunities", { mode: "boolean" }).notNull().default(true),
  emailWeeklySummary: integer("email_weekly_summary", { mode: "boolean" }).notNull().default(true),
  brandThemeKey: text("brand_theme_key").notNull().default("emerald_navy"),
  brandBorderStyle: text("brand_border_style").notNull().default("soft"),
  logoObjectKey: text("logo_object_key").notNull().default(""),
  logoContentType: text("logo_content_type").notNull().default(""),
  bannerObjectKey: text("banner_object_key").notNull().default(""),
  bannerContentType: text("banner_content_type").notNull().default(""),
  documentBusinessName: text("document_business_name").notNull().default(""),
  documentPhone: text("document_phone").notNull().default(""),
  documentEmail: text("document_email").notNull().default(""),
  bannerCropXBasisPoints: integer("banner_crop_x_basis_points").notNull().default(0),
  bannerCropYBasisPoints: integer("banner_crop_y_basis_points").notNull().default(0),
  bannerCropWidthBasisPoints: integer("banner_crop_width_basis_points").notNull().default(10000),
  bannerCropHeightBasisPoints: integer("banner_crop_height_basis_points").notNull().default(10000),
  quoteEmailSubjectTemplate: text("quote_email_subject_template").notNull().default("{business_name} sent quote {quote_number}"),
  quoteEmailIntro: text("quote_email_intro").notNull().default("Thank you for the opportunity to quote for your project. Review the scope, choices and total below."),
  quoteDefaultTerms: text("quote_default_terms").notNull().default(""),
  invoicePaymentAccountName: text("invoice_payment_account_name").notNull().default(""),
  invoicePaymentBsb: text("invoice_payment_bsb").notNull().default(""),
  invoicePaymentAccountNumber: text("invoice_payment_account_number").notNull().default(""),
  invoicePaymentReference: text("invoice_payment_reference").notNull().default(""),
  invoiceDefaultTerms: text("invoice_default_terms").notNull().default(""),
  accountClosedAt: text("account_closed_at").notNull().default(""),
  isSynthetic: integer("is_synthetic", { mode: "boolean" }).notNull().default(false),
  settingsUpdatedAt: text("settings_updated_at").notNull().default(""),
  consentVersion: text("consent_version").notNull(),
  consentAt: text("consent_at").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("trade_accounts_eligibility_idx").on(table.partnerType, table.accountStatus, table.verificationStatus, table.verifiedAbn, table.firebaseUid),
  uniqueIndex("trade_accounts_verified_abn_unique_idx").on(table.verifiedAbn).where(sql`${table.verifiedAbn} <> ''`),
  index("trade_accounts_admin_type_updated_idx").on(table.partnerType, table.updatedAt, table.firebaseUid),
  index("trade_accounts_admin_status_updated_idx").on(table.accountStatus, table.updatedAt, table.firebaseUid),
  index("trade_accounts_admin_verification_updated_idx").on(table.verificationStatus, table.updatedAt, table.firebaseUid),
  index("trade_accounts_business_nocase_idx").on(sql`${table.businessName} COLLATE NOCASE`, table.firebaseUid),
]);

export const tradeSupplierLocations = sqliteTable("trade_supplier_locations", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  locationName: text("location_name").notNull(),
  locationType: text("location_type").notNull().default("warehouse"),
  addressLine1: text("address_line_1").notNull(),
  suburb: text("suburb").notNull(),
  addressState: text("address_state").notNull(),
  postcode: text("postcode").notNull(),
  salesEmail: text("sales_email").notNull().default(""),
  contactNumber: text("contact_number").notNull().default(""),
  dispatchNotes: text("dispatch_notes").notNull().default(""),
  serviceStatesJson: text("service_states_json").notNull().default("[]"),
  recordStatus: text("record_status").notNull().default("active"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_supplier_locations_owner_name_idx").on(table.firebaseUid, table.locationName),
  index("trade_supplier_locations_owner_status_idx").on(table.firebaseUid, table.recordStatus, table.addressState, table.postcode),
]);

export const tradeAccountServiceAreas = sqliteTable("trade_account_service_areas", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  position: integer("position").notNull(),
  postcode: text("postcode").notNull(),
  radiusKm: integer("radius_km").notNull(),
  recordStatus: text("record_status").notNull().default("active"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_account_service_areas_owner_position_idx").on(table.firebaseUid, table.position),
  uniqueIndex("trade_account_service_areas_owner_postcode_idx").on(table.firebaseUid, table.postcode).where(sql`${table.recordStatus} = 'active'`),
  index("trade_account_service_areas_owner_status_idx").on(table.firebaseUid, table.recordStatus, table.position),
]);

export const tradeAccountClosureRequests = sqliteTable("trade_account_closure_requests", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  status: text("status").notNull().default("closed"),
  reason: text("reason").notNull().default(""),
  retentionNoticeVersion: text("retention_notice_version").notNull(),
  requestedAt: text("requested_at").notNull(),
  completedAt: text("completed_at").notNull().default(""),
  recoveredAt: text("recovered_at").notNull().default(""),
  recoveredByUid: text("recovered_by_uid").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_account_closure_requests_owner_closed_idx")
    .on(table.firebaseUid)
    .where(sql`${table.status} = 'closed'`),
  index("trade_account_closure_requests_owner_status_idx").on(table.firebaseUid, table.status, table.requestedAt),
  index("trade_account_closure_requests_status_idx").on(table.status, table.requestedAt),
]);

export const leadRateLimits = sqliteTable("lead_rate_limits", {
  clientHash: text("client_hash").primaryKey(),
  timestamps: text("timestamps").notNull().default("[]"),
  version: integer("version").notNull().default(0),
  updatedAt: integer("updated_at").notNull(),
}, (table) => [
  index("lead_rate_limits_updated_idx").on(table.updatedAt),
]);

export const surgeModelUsageState = sqliteTable("surge_model_usage_state", {
  scopeHash: text("scope_hash").primaryKey(),
  stateJson: text("state_json").notNull(),
  version: integer("version").notNull().default(0),
  updatedAt: integer("updated_at").notNull(),
}, (table) => [
  index("surge_model_usage_state_updated_idx").on(table.updatedAt),
  check("surge_model_usage_state_scope_hash_check", sql`
    length(${table.scopeHash}) = 64
    AND ${table.scopeHash} = lower(${table.scopeHash})
    AND ${table.scopeHash} NOT GLOB '*[^0-9a-f]*'
  `),
  check("surge_model_usage_state_json_check", sql`
    json_valid(${table.stateJson})
    AND json_type(${table.stateJson}) = 'object'
    AND length(${table.stateJson}) BETWEEN 2 AND 131072
  `),
  check("surge_model_usage_state_version_check", sql`${table.version} >= 0`),
  check("surge_model_usage_state_updated_check", sql`${table.updatedAt} >= 0`),
]);

export const verificationDocuments = sqliteTable("verification_documents", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  category: text("category").notNull(),
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  objectKey: text("object_key").notNull().unique(),
  expiryDate: text("expiry_date").notNull().default(""),
  status: text("status").notNull().default("uploaded"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("verification_documents_owner_idx").on(table.firebaseUid),
]);

export const adminUsers = sqliteTable("admin_users", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  email: text("email").notNull(),
  displayName: text("display_name").notNull().default(""),
  role: text("role").notNull().default("support"),
  status: text("status").notNull().default("active"),
  invitedByUid: text("invited_by_uid").notNull().default(""),
  lastLoginAt: text("last_login_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("admin_users_firebase_uid_idx").on(table.firebaseUid),
  uniqueIndex("admin_users_email_idx").on(table.email),
  index("admin_users_status_idx").on(table.status),
]);

export const adminAuditLog = sqliteTable("admin_audit_log", {
  id: text("id").primaryKey(),
  adminUid: text("admin_uid").notNull(),
  action: text("action").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  summary: text("summary").notNull(),
  metadata: text("metadata").notNull().default("{}"),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("admin_audit_log_created_idx").on(table.createdAt),
  index("admin_audit_log_admin_idx").on(table.adminUid),
  index("admin_audit_log_entity_idx").on(table.entityType, table.entityId),
]);

export const adminNotifications = sqliteTable("admin_notifications", {
  id: text("id").primaryKey(),
  eventKey: text("event_key").notNull(),
  eventType: text("event_type").notNull(),
  category: text("category").notNull(),
  priority: text("priority").notNull().default("normal"),
  title: text("title").notNull(),
  summary: text("summary").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  actorType: text("actor_type").notNull().default("system"),
  actorUid: text("actor_uid").notNull().default(""),
  requiresAction: integer("requires_action", { mode: "boolean" }).notNull().default(false),
  status: text("status").notNull().default("open"),
  readAt: text("read_at").notNull().default(""),
  readByUid: text("read_by_uid").notNull().default(""),
  resolvedAt: text("resolved_at").notNull().default(""),
  resolvedByUid: text("resolved_by_uid").notNull().default(""),
  resolutionNote: text("resolution_note").notNull().default(""),
  binnedAt: text("binned_at").notNull().default(""),
  binnedByUid: text("binned_by_uid").notNull().default(""),
  assignedToUid: text("assigned_to_uid").notNull().default(""),
  assignedAt: text("assigned_at").notNull().default(""),
  dueAt: text("due_at").notNull().default(""),
  metadata: text("metadata").notNull().default("{}"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("admin_notifications_event_key_idx").on(table.eventKey),
  index("admin_notifications_status_idx").on(table.status, table.createdAt),
  index("admin_notifications_action_idx").on(table.requiresAction, table.status, table.createdAt),
  index("admin_notifications_category_idx").on(table.category, table.createdAt),
  index("admin_notifications_entity_idx").on(table.entityType, table.entityId),
  index("admin_notifications_assignee_idx").on(table.assignedToUid, table.status, table.dueAt),
  index("admin_notifications_due_idx").on(table.status, table.dueAt),
  index("admin_notifications_bin_idx").on(table.binnedAt, table.status, table.createdAt),
]);

export const adminNotificationDeliveries = sqliteTable("admin_notification_deliveries", {
  id: text("id").primaryKey(),
  notificationId: text("notification_id").notNull(),
  channel: text("channel").notNull().default("webhook"),
  status: text("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: text("next_attempt_at").notNull().default(""),
  lastAttemptAt: text("last_attempt_at").notNull().default(""),
  deliveredAt: text("delivered_at").notNull().default(""),
  lastError: text("last_error").notNull().default(""),
  responseCode: integer("response_code").notNull().default(0),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("admin_notification_deliveries_notification_channel_idx").on(table.notificationId, table.channel),
  index("admin_notification_deliveries_status_idx").on(table.status, table.nextAttemptAt),
  index("admin_notification_deliveries_notification_idx").on(table.notificationId, table.createdAt),
]);

export const adminUsabilityPilots = sqliteTable("admin_usability_pilots", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  goal: text("goal").notNull(),
  targetParticipants: integer("target_participants").notNull().default(5),
  status: text("status").notNull().default("recruiting"),
  startsAt: text("starts_at").notNull().default(""),
  endsAt: text("ends_at").notNull().default(""),
  successCriteria: text("success_criteria").notNull().default("[]"),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("admin_usability_pilots_status_idx").on(table.status, table.updatedAt),
]);

export const adminUsabilityPilotParticipants = sqliteTable("admin_usability_pilot_participants", {
  id: text("id").primaryKey(),
  pilotId: text("pilot_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  slotNumber: integer("slot_number").notNull(),
  businessNameSnapshot: text("business_name_snapshot").notNull(),
  baselineSystem: text("baseline_system").notNull().default(""),
  teamSize: integer("team_size").notNull().default(1),
  primaryTrade: text("primary_trade").notNull().default(""),
  status: text("status").notNull().default("invited"),
  ownerUid: text("owner_uid").notNull().default(""),
  nextAction: text("next_action").notNull().default(""),
  invitedAt: text("invited_at").notNull(),
  completedAt: text("completed_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("admin_usability_pilot_participant_account_idx").on(table.pilotId, table.firebaseUid),
  uniqueIndex("admin_usability_pilot_participant_slot_idx").on(table.pilotId, table.slotNumber),
  index("admin_usability_pilot_participant_status_idx").on(table.pilotId, table.status, table.updatedAt),
]);

export const adminUsabilityPilotSessions = sqliteTable("admin_usability_pilot_sessions", {
  id: text("id").primaryKey(),
  pilotId: text("pilot_id").notNull(),
  participantId: text("participant_id").notNull(),
  sessionType: text("session_type").notNull(),
  status: text("status").notNull().default("scheduled"),
  scheduledAt: text("scheduled_at").notNull().default(""),
  completedAt: text("completed_at").notNull().default(""),
  durationMinutes: integer("duration_minutes").notNull().default(0),
  tasksAttempted: integer("tasks_attempted").notNull().default(0),
  tasksCompleted: integer("tasks_completed").notNull().default(0),
  easeScore: integer("ease_score").notNull().default(0),
  confidenceScore: integer("confidence_score").notNull().default(0),
  feedback: text("feedback").notNull().default(""),
  observedFrictions: text("observed_frictions").notNull().default("[]"),
  nextAction: text("next_action").notNull().default(""),
  facilitatorUid: text("facilitator_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("admin_usability_pilot_sessions_participant_idx").on(table.participantId, table.scheduledAt),
  index("admin_usability_pilot_sessions_status_idx").on(table.pilotId, table.status, table.scheduledAt),
]);

export const tradeAccountNotes = sqliteTable("trade_account_notes", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  note: text("note").notNull(),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("trade_account_notes_owner_idx").on(table.firebaseUid, table.createdAt),
]);

export const tradeAccountVerificationReviews = sqliteTable("trade_account_verification_reviews", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  abn: text("abn").notNull(),
  businessName: text("business_name").notNull(),
  partnerType: text("partner_type").notNull(),
  legalEntityName: text("legal_entity_name").notNull(),
  decision: text("decision").notNull(),
  reviewMethod: text("review_method").notNull(),
  sourceReference: text("source_reference").notNull().default(""),
  note: text("note").notNull(),
  reviewedByUid: text("reviewed_by_uid").notNull(),
  reviewedAt: text("reviewed_at").notNull(),
}, (table) => [
  index("trade_account_verification_reviews_owner_idx").on(table.firebaseUid, table.reviewedAt),
  index("trade_account_verification_reviews_reviewer_idx").on(table.reviewedByUid, table.reviewedAt),
]);

export const customerAccountNotes = sqliteTable("customer_account_notes", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  note: text("note").notNull(),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("customer_account_notes_owner_idx").on(table.firebaseUid, table.createdAt),
]);

export const tradeWorkOrders = sqliteTable("trade_work_orders", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  partnerType: text("partner_type").notNull(),
  workType: text("work_type").notNull().default("job"),
  sourceType: text("source_type").notNull().default("internal"),
  sourceReference: text("source_reference").notNull().default(""),
  workNumber: text("work_number").notNull(),
  title: text("title").notNull(),
  serviceCategory: text("service_category").notNull().default("other"),
  serviceCategories: text("service_categories").notNull().default("[]"),
  siteArea: text("site_area").notNull().default(""),
  stage: text("stage").notNull().default("backlog"),
  priority: text("priority").notNull().default("standard"),
  scheduledStart: text("scheduled_start").notNull().default(""),
  scheduledEnd: text("scheduled_end").notNull().default(""),
  assigneeMemberId: text("assignee_member_id").notNull().default(""),
  assigneeLabel: text("assignee_label").notNull().default(""),
  revision: integer("revision").notNull().default(1),
  recordStatus: text("record_status").notNull().default("active"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_work_orders_sales_owner_id_idx").on(table.firebaseUid, table.id),
  uniqueIndex("trade_work_orders_owner_number_idx").on(table.firebaseUid, table.workNumber),
  uniqueIndex("trade_work_orders_tlink_job_number_idx").on(table.workNumber).where(sql`${table.workNumber} GLOB 'TLJ-*'`),
  index("trade_work_orders_owner_stage_idx").on(table.firebaseUid, table.recordStatus, table.stage, table.updatedAt),
  index("trade_work_orders_source_idx").on(table.firebaseUid, table.sourceType, table.sourceReference),
]);

export const tradeActivityCustomerDocumentDeliveries = sqliteTable("trade_activity_customer_document_deliveries", {
  id: text("id").primaryKey(),
  workOrderId: text("work_order_id").notNull().references(() => tradeWorkOrders.id, { onDelete: "restrict" }),
  appointmentId: text("appointment_id").notNull().references(() => tradeCrmAppointments.id, { onDelete: "restrict" }),
  firebaseUid: text("firebase_uid").notNull(),
  recipientEmailSha256: text("recipient_email_sha256").notNull(),
  activityBindings: text("activity_bindings").notNull(),
  documentIds: text("document_ids").notNull(),
  documentSha256Set: text("document_sha256_set").notNull(),
  packSha256: text("pack_sha256").notNull(),
  deliveryGeneration: integer("delivery_generation").notNull(),
  retryOfDeliveryId: text("retry_of_delivery_id").notNull().default(""),
  provider: text("provider").notNull().default("resend"),
  providerMessageId: text("provider_message_id").notNull().default(""),
  providerStatus: text("provider_status").notNull().default(""),
  idempotencyKey: text("idempotency_key").notNull(),
  status: text("status").notNull().default("queued"),
  acceptedAt: text("accepted_at").notNull().default(""),
  sentAt: text("sent_at").notNull().default(""),
  deliveredAt: text("delivered_at").notNull().default(""),
  failedAt: text("failed_at").notNull().default(""),
  lastError: text("last_error").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_activity_customer_document_delivery_generation_idx").on(
    table.workOrderId,
    table.appointmentId,
    table.firebaseUid,
    table.recipientEmailSha256,
    table.packSha256,
    table.deliveryGeneration,
  ),
  uniqueIndex("trade_activity_customer_document_delivery_idempotency_idx").on(table.idempotencyKey),
  uniqueIndex("trade_activity_customer_document_delivery_provider_idx")
    .on(table.provider, table.providerMessageId)
    .where(sql`${table.providerMessageId} <> ''`),
  index("trade_activity_customer_document_delivery_job_idx").on(
    table.firebaseUid,
    table.workOrderId,
    table.appointmentId,
    table.deliveryGeneration,
  ),
  index("trade_activity_customer_document_delivery_status_idx").on(table.status, table.updatedAt),
  check("trade_activity_customer_document_delivery_recipient_hash_check", sql`length(${table.recipientEmailSha256}) = 64 AND ${table.recipientEmailSha256} = lower(${table.recipientEmailSha256}) AND ${table.recipientEmailSha256} NOT GLOB '*[^0-9a-f]*'`),
  check("trade_activity_customer_document_delivery_activity_bindings_check", sql`json_valid(${table.activityBindings}) AND json_type(${table.activityBindings}) = 'array' AND json_array_length(${table.activityBindings}) > 0`),
  check("trade_activity_customer_document_delivery_document_ids_check", sql`json_valid(${table.documentIds}) AND json_type(${table.documentIds}) = 'array' AND json_array_length(${table.documentIds}) > 0`),
  check("trade_activity_customer_document_delivery_document_hashes_check", sql`json_valid(${table.documentSha256Set}) AND json_type(${table.documentSha256Set}) = 'array' AND json_array_length(${table.documentSha256Set}) = json_array_length(${table.documentIds})`),
  check("trade_activity_customer_document_delivery_pack_hash_check", sql`length(${table.packSha256}) = 64 AND ${table.packSha256} = lower(${table.packSha256}) AND ${table.packSha256} NOT GLOB '*[^0-9a-f]*'`),
  check("trade_activity_customer_document_delivery_generation_check", sql`${table.deliveryGeneration} > 0`),
  check("trade_activity_customer_document_delivery_provider_check", sql`${table.provider} = 'resend'`),
  check("trade_activity_customer_document_delivery_status_check", sql`${table.status} IN ('queued','sending','provider_accepted','sent','delivered','failed','bounced','complained','suppressed')`),
  check("trade_activity_customer_document_delivery_binding_check", sql`(${table.providerMessageId} = '' AND ${table.status} IN ('queued','sending','failed','suppressed')) OR (${table.providerMessageId} <> '' AND ${table.status} IN ('provider_accepted','sent','delivered','failed','bounced','complained','suppressed'))`),
  check("trade_activity_customer_document_delivery_accepted_check", sql`(${table.status} IN ('provider_accepted','sent','delivered') AND ${table.acceptedAt} <> '' AND datetime(${table.acceptedAt}) IS NOT NULL) OR (${table.status} NOT IN ('provider_accepted','sent','delivered'))`),
  check("trade_activity_customer_document_delivery_failed_check", sql`(${table.status} IN ('failed','bounced','complained','suppressed') AND ${table.failedAt} <> '' AND datetime(${table.failedAt}) IS NOT NULL) OR (${table.status} NOT IN ('failed','bounced','complained','suppressed'))`),
  check("trade_activity_customer_document_delivery_time_check", sql`(${table.acceptedAt} = '' OR datetime(${table.acceptedAt}) IS NOT NULL) AND (${table.sentAt} = '' OR datetime(${table.sentAt}) IS NOT NULL) AND (${table.deliveredAt} = '' OR datetime(${table.deliveredAt}) IS NOT NULL) AND (${table.failedAt} = '' OR datetime(${table.failedAt}) IS NOT NULL) AND datetime(${table.createdAt}) IS NOT NULL AND datetime(${table.updatedAt}) IS NOT NULL`),
]);

export const tradeActivityCustomerDocumentDeliveryEvents = sqliteTable("trade_activity_customer_document_delivery_events", {
  id: text("id").primaryKey(),
  deliveryId: text("delivery_id").notNull().references(() => tradeActivityCustomerDocumentDeliveries.id, { onDelete: "restrict" }),
  providerEventKey: text("provider_event_key").notNull(),
  eventType: text("event_type").notNull(),
  providerStatus: text("provider_status").notNull().default(""),
  summary: text("summary").notNull(),
  occurredAt: text("occurred_at").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("trade_activity_customer_document_delivery_events_provider_idx").on(table.providerEventKey),
  index("trade_activity_customer_document_delivery_events_delivery_idx").on(table.deliveryId, table.occurredAt),
  check("trade_activity_customer_document_delivery_events_identity_check", sql`trim(${table.providerEventKey}) <> '' AND trim(${table.eventType}) <> ''`),
  check("trade_activity_customer_document_delivery_events_time_check", sql`datetime(${table.occurredAt}) IS NOT NULL AND datetime(${table.createdAt}) IS NOT NULL`),
]);

export const tradeWorkOrderComplianceIntents = sqliteTable("trade_work_order_compliance_intents", {
  id: text("id").primaryKey(),
  workOrderId: text("work_order_id").notNull(),
  intentKey: text("intent_key").notNull().default("primary"),
  installerUid: text("installer_uid").notNull(),
  complianceOrganisationId: text("compliance_organisation_id").notNull().default(""),
  programTemplateId: text("program_template_id").notNull(),
  activityTemplateId: text("activity_template_id").notNull(),
  programCode: text("program_code").notNull(),
  registryActivityCode: text("registry_activity_code").notNull().default(""),
  serviceCategory: text("service_category").notNull(),
  siteJurisdiction: text("site_jurisdiction").notNull(),
  plannedStart: text("planned_start").notNull().default(""),
  catalogueReviewedOn: text("catalogue_reviewed_on").notNull(),
  intentSnapshot: text("intent_snapshot").notNull(),
  intentSnapshotSha256: text("intent_snapshot_sha256").notNull(),
  status: text("status").notNull().default("planned"),
  complianceCaseId: text("compliance_case_id").notNull().default(""),
  revision: integer("revision").notNull().default(1),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_compliance_intent_work_key_revision_idx").on(table.workOrderId, table.intentKey, table.revision),
  uniqueIndex("trade_compliance_intent_active_work_key_idx").on(table.workOrderId, table.intentKey).where(sql`${table.status} = 'planned'`),
  uniqueIndex("trade_compliance_intent_case_idx").on(table.complianceCaseId).where(sql`${table.complianceCaseId} <> ''`),
  index("trade_compliance_intent_installer_status_idx").on(table.installerUid, table.status, table.updatedAt),
  index("trade_compliance_intent_creditex_queue_idx").on(table.complianceOrganisationId, table.status, table.plannedStart, table.updatedAt),
  check("trade_compliance_intent_identity_check", sql`trim(${table.workOrderId}) <> '' AND trim(${table.installerUid}) <> '' AND trim(${table.complianceOrganisationId}) <> '' AND trim(${table.programTemplateId}) <> '' AND trim(${table.activityTemplateId}) <> '' AND trim(${table.programCode}) <> '' AND trim(${table.serviceCategory}) <> '' AND ${table.siteJurisdiction} IN ('ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA') AND ${table.revision} > 0`),
  check("trade_compliance_intent_status_check", sql`${table.status} IN ('planned', 'case_linked', 'superseded')`),
  check("trade_compliance_intent_case_check", sql`(${table.status} = 'case_linked' AND trim(${table.complianceCaseId}) <> '') OR (${table.status} <> 'case_linked' AND ${table.complianceCaseId} = '')`),
  check("trade_compliance_intent_snapshot_check", sql`json_valid(${table.intentSnapshot}) AND json_extract(${table.intentSnapshot}, '$.contract') = 'tlink-creditex-job-intent-v1' AND json_extract(${table.intentSnapshot}, '$.program.templateId') = ${table.programTemplateId} AND json_extract(${table.intentSnapshot}, '$.activity.templateId') = ${table.activityTemplateId} AND json_extract(${table.intentSnapshot}, '$.program.programCode') = ${table.programCode} AND json_extract(${table.intentSnapshot}, '$.activity.serviceCategory') = ${table.serviceCategory} AND json_extract(${table.intentSnapshot}, '$.siteJurisdiction') = ${table.siteJurisdiction} AND json_extract(${table.intentSnapshot}, '$.catalogueReviewedOn') = ${table.catalogueReviewedOn} AND length(${table.intentSnapshotSha256}) = 64 AND lower(${table.intentSnapshotSha256}) NOT GLOB '*[^0-9a-f]*' AND ${table.intentSnapshotSha256} = lower(${table.intentSnapshotSha256})`),
  check("trade_compliance_intent_time_check", sql`datetime(${table.createdAt}) IS NOT NULL AND datetime(${table.updatedAt}) IS NOT NULL`),
]);

export const tradeTeamMembers = sqliteTable("trade_team_members", {
  id: text("id").primaryKey(),
  ownerUid: text("owner_uid").notNull(),
  memberUid: text("member_uid").notNull().default(""),
  email: text("email").notNull(),
  displayName: text("display_name").notNull(),
  firstName: text("first_name").notNull().default(""),
  lastName: text("last_name").notNull().default(""),
  phone: text("phone").notNull().default(""),
  fieldUsername: text("field_username").notNull().default(""),
  fieldUsernameNormalized: text("field_username_normalized").notNull().default(""),
  scheduleColour: text("schedule_colour").notNull().default("emerald"),
  capabilities: text("capabilities").notNull().default("[]"),
  role: text("role").notNull().default("technician"),
  serviceStates: text("service_states"),
  canCreateJobs: integer("can_create_jobs", { mode: "boolean" }).notNull().default(false),
  canManageJobs: integer("can_manage_jobs", { mode: "boolean" }).notNull().default(false),
  canAssignJobs: integer("can_assign_jobs", { mode: "boolean" }).notNull().default(false),
  jobScope: text("job_scope").notNull().default("own"),
  canViewLeads: integer("can_view_leads", { mode: "boolean" }).notNull().default(false),
  canManageLeads: integer("can_manage_leads", { mode: "boolean" }).notNull().default(false),
  canViewCustomers: integer("can_view_customers", { mode: "boolean" }).notNull().default(false),
  canManageCustomers: integer("can_manage_customers", { mode: "boolean" }).notNull().default(false),
  canViewQuotes: integer("can_view_quotes", { mode: "boolean" }).notNull().default(false),
  canManageQuotes: integer("can_manage_quotes", { mode: "boolean" }).notNull().default(false),
  canSendQuotes: integer("can_send_quotes", { mode: "boolean" }).notNull().default(false),
  canViewInvoices: integer("can_view_invoices", { mode: "boolean" }).notNull().default(false),
  canManageInvoices: integer("can_manage_invoices", { mode: "boolean" }).notNull().default(false),
  canViewPriceBook: integer("can_view_price_book", { mode: "boolean" }).notNull().default(false),
  canSendSms: integer("can_send_sms", { mode: "boolean" }).notNull().default(false),
  canReceiveCustomerQaNotifications: integer("can_receive_customer_qa_notifications", { mode: "boolean" }).notNull().default(false),
  canManagePriceBook: integer("can_manage_price_book", { mode: "boolean" }).notNull().default(false),
  canApplyDiscounts: integer("can_apply_discounts", { mode: "boolean" }).notNull().default(false),
  scheduleScope: text("schedule_scope").notNull().default("own"),
  canRescheduleJobs: integer("can_reschedule_jobs", { mode: "boolean" }).notNull().default(false),
  canManageTeam: integer("can_manage_team", { mode: "boolean" }).notNull().default(false),
  canEditTeamPermissions: integer("can_edit_team_permissions", { mode: "boolean" }).notNull().default(false),
  canViewFieldEvidence: integer("can_view_field_evidence", { mode: "boolean" }).notNull().default(false),
  canManageFieldEvidence: integer("can_manage_field_evidence", { mode: "boolean" }).notNull().default(false),
  canManageForms: integer("can_manage_forms", { mode: "boolean" }).notNull().default(false),
  canRunReports: integer("can_run_reports", { mode: "boolean" }).notNull().default(false),
  canSearchCustomers: integer("can_search_customers", { mode: "boolean" }).notNull().default(false),
  status: text("status").notNull().default("invited"),
  invitedAt: text("invited_at").notNull(),
  acceptedAt: text("accepted_at").notNull().default(""),
  lastActiveAt: text("last_active_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_team_members_owner_id_idx").on(table.ownerUid, table.id),
  uniqueIndex("trade_team_members_owner_email_idx").on(table.ownerUid, table.email).where(sql`${table.email} <> ''`),
  uniqueIndex("trade_team_members_owner_field_username_idx").on(table.ownerUid, table.fieldUsernameNormalized).where(sql`${table.fieldUsernameNormalized} <> ''`),
  index("trade_team_members_owner_member_idx").on(table.ownerUid, table.memberUid),
  index("trade_team_members_member_status_idx").on(table.memberUid, table.status, table.updatedAt),
  index("trade_team_members_owner_status_idx").on(table.ownerUid, table.status, table.updatedAt),
  check("trade_team_members_permissions_check", sql`${table.canCreateJobs} IN (0, 1) AND ${table.canManageJobs} IN (0, 1) AND ${table.canAssignJobs} IN (0, 1) AND ${table.jobScope} IN ('own', 'team') AND ${table.canViewCustomers} IN (0, 1) AND ${table.canManageCustomers} IN (0, 1) AND ${table.canViewQuotes} IN (0, 1) AND ${table.canManageQuotes} IN (0, 1) AND ${table.canSendQuotes} IN (0, 1) AND ${table.canViewInvoices} IN (0, 1) AND ${table.canManageInvoices} IN (0, 1) AND ${table.canViewPriceBook} IN (0, 1) AND ${table.canManagePriceBook} IN (0, 1) AND ${table.canApplyDiscounts} IN (0, 1) AND ${table.scheduleScope} IN ('own', 'team') AND ${table.canRescheduleJobs} IN (0, 1) AND ${table.canManageTeam} IN (0, 1) AND ${table.canEditTeamPermissions} IN (0, 1) AND ${table.canViewFieldEvidence} IN (0, 1) AND ${table.canManageFieldEvidence} IN (0, 1) AND ${table.canRunReports} IN (0, 1) AND ${table.canSearchCustomers} IN (0, 1) AND (${table.canManageCustomers} = 0 OR ${table.canViewCustomers} = 1) AND (${table.canManageQuotes} = 0 OR ${table.canViewQuotes} = 1) AND (${table.canSendQuotes} = 0 OR ${table.canManageQuotes} = 1) AND (${table.canManageInvoices} = 0 OR ${table.canViewInvoices} = 1) AND (${table.canManagePriceBook} = 0 OR ${table.canViewPriceBook} = 1) AND (${table.canManageFieldEvidence} = 0 OR ${table.canViewFieldEvidence} = 1) AND (${table.canEditTeamPermissions} = 0 OR ${table.canManageTeam} = 1)`),
  check("trade_team_members_capabilities_check", sql`json_valid(${table.capabilities}) AND json_type(${table.capabilities}) = 'array'`),
  check("trade_team_members_service_states_check", sql`${table.serviceStates} IS NULL OR (json_valid(${table.serviceStates}) AND json_type(${table.serviceStates}) = 'array' AND json_array_length(${table.serviceStates}) BETWEEN 1 AND 8)`),
  check("trade_team_members_schedule_colour_check", sql`${table.scheduleColour} IN ('emerald', 'teal', 'blue', 'violet', 'amber', 'rose')`),
  check("trade_team_members_permission_editor_check", sql`${table.canEditTeamPermissions} = 0 OR ${table.canManageTeam} = 1`),
  check("trade_team_members_manage_forms_check", sql`${table.canManageForms} IN (0, 1)`),
  check("trade_team_members_customer_qa_notifications_check", sql`${table.canReceiveCustomerQaNotifications} IN (0, 1)`),
]);

export const tradeSalesSettings = sqliteTable("trade_sales_settings", {
  ownerUid: text("owner_uid").primaryKey().notNull(), stagesJson: text("stages_json").notNull(),
  revision: integer("revision").notNull().default(1), updatedAt: text("updated_at").notNull(),
}, table => [
  check("trade_sales_settings_stages_check", sql`json_valid(${table.stagesJson}) AND json_type(${table.stagesJson})='array' AND json_array_length(${table.stagesJson}) BETWEEN 1 AND 12`),
  check("trade_sales_settings_revision_check", sql`${table.revision} >= 1`),
]);

export const tradeSalesJobMetadata = sqliteTable("trade_sales_job_metadata", {
  ownerUid: text("owner_uid").notNull(), workOrderId: text("work_order_id").notNull(), stageId: text("stage_id").notNull().default(""),
  ownerMemberId: text("owner_member_id"), expectedCloseOn: text("expected_close_on").notNull().default(""),
  lastContactOn: text("last_contact_on").notNull().default(""), nextActionOn: text("next_action_on").notNull().default(""),
  revision: integer("revision").notNull().default(1), updatedAt: text("updated_at").notNull(),
}, table => [
  primaryKey({ columns: [table.ownerUid, table.workOrderId] }),
  foreignKey({ columns: [table.ownerUid, table.workOrderId], foreignColumns: [tradeWorkOrders.firebaseUid, tradeWorkOrders.id] }).onDelete("restrict"),
  foreignKey({ columns: [table.ownerUid, table.ownerMemberId], foreignColumns: [tradeTeamMembers.ownerUid, tradeTeamMembers.id] }).onDelete("restrict"),
  index("trade_sales_job_metadata_stage_idx").on(table.ownerUid, table.stageId, table.workOrderId),
  index("trade_sales_job_metadata_owner_idx").on(table.ownerUid, table.ownerMemberId, table.nextActionOn, table.workOrderId),
  check("trade_sales_job_metadata_revision_check", sql`${table.revision} >= 1`),
]);

export const tradeTeamMemberFiles = sqliteTable("trade_team_member_files", {
  id: text("id").primaryKey(),
  ownerUid: text("owner_uid").notNull(),
  teamMemberId: text("team_member_id").notNull().references(() => tradeTeamMembers.id, { onDelete: "restrict" }),
  category: text("category").notNull(),
  ownerPrivate: integer("owner_private").notNull().default(0),
  description: text("description").notNull().default(""),
  title: text("title").notNull().default(""),
  expiresAt: text("expires_at").notNull().default(""),
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  sha256: text("sha256").notNull(),
  objectKey: text("object_key").notNull().unique(),
  status: text("status").notNull().default("uploading"),
  cleanupAttempts: integer("cleanup_attempts").notNull().default(0),
  nextCleanupAt: text("next_cleanup_at").notNull().default(""),
  lastCleanupError: text("last_cleanup_error").notNull().default(""),
  uploadedByUid: text("uploaded_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  deletedAt: text("deleted_at").notNull().default(""),
}, (table) => [
  index("trade_team_member_files_member_status_idx").on(table.ownerUid, table.teamMemberId, table.status, table.createdAt),
  index("trade_team_member_files_cleanup_idx").on(table.status, table.nextCleanupAt),
  index("trade_team_member_files_expiry_idx").on(table.status, table.expiresAt, table.ownerUid, table.teamMemberId),
  check("trade_team_member_files_category_check", sql`${table.category} IN ('id', 'licence', 'compliance', 'training', 'insurance', 'other')`),
  check("trade_team_member_files_owner_private_check", sql`${table.ownerPrivate} IN (0,1)`),
  check("trade_team_member_files_content_type_check", sql`${table.contentType} IN ('application/pdf', 'image/jpeg', 'image/png')`),
  check("trade_team_member_files_size_check", sql`${table.sizeBytes} > 0 AND ${table.sizeBytes} <= 12582912`),
  check("trade_team_member_files_sha256_check", sql`length(${table.sha256}) = 64 AND ${table.sha256} = lower(${table.sha256}) AND ${table.sha256} NOT GLOB '*[^0-9a-f]*'`),
  check("trade_team_member_files_status_check", sql`${table.status} IN ('uploading', 'active', 'cleanup_pending', 'deleted')`),
  check("trade_team_member_files_cleanup_attempts_check", sql`${table.cleanupAttempts} >= 0`),
  check("trade_team_member_files_object_key_check", sql`length(${table.objectKey}) BETWEEN 1 AND 512 AND ${table.objectKey} NOT GLOB '*[^A-Za-z0-9._/-]*'`),
  check("trade_team_member_files_expiry_check", sql`${table.expiresAt} = '' OR (date(${table.expiresAt}) = ${table.expiresAt} AND length(${table.expiresAt}) = 10)`),
  check("trade_team_member_files_time_check", sql`datetime(${table.createdAt}) IS NOT NULL AND datetime(${table.updatedAt}) IS NOT NULL AND (${table.deletedAt} = '' OR datetime(${table.deletedAt}) IS NOT NULL)`),
]);

export const tradeTeamMemberCredentials = sqliteTable("trade_team_member_credentials", {
  id: text("id").primaryKey(),
  ownerUid: text("owner_uid").notNull(),
  teamMemberId: text("team_member_id").notNull().references(() => tradeTeamMembers.id, { onDelete: "restrict" }),
  credentialType: text("credential_type").notNull(),
  rentalGate: text("rental_gate").notNull().default(""),
  name: text("name").notNull(),
  credentialNumber: text("credential_number").notNull().default(""),
  issuer: text("issuer").notNull().default(""),
  jurisdiction: text("jurisdiction").notNull().default(""),
  expiresAt: text("expires_at").notNull().default(""),
  status: text("status").notNull().default("active"),
  fileId: text("file_id").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("trade_team_member_credentials_member_idx").on(table.ownerUid, table.teamMemberId, table.status, table.expiresAt),
  uniqueIndex("trade_team_member_credentials_file_idx").on(table.fileId).where(sql`${table.fileId} <> ''`),
  check("trade_team_member_credentials_type_check", sql`${table.credentialType} IN ('licence', 'registration', 'training', 'accreditation', 'insurance', 'other')`),
  check("trade_team_member_credentials_rental_gate_check", sql`${table.rentalGate} IN ('', 'licensed_electrician', 'licensed_gasfitter', 'licensed_plumber', 'registered_plumber', 'refrigerant_handler', 'suitably_qualified_smoke_alarm_worker', 'sres_installer_accreditation', 'sres_designer_accreditation')`),
  check("trade_team_member_credentials_jurisdiction_check", sql`${table.jurisdiction} IN ('', 'ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA', 'NATIONAL')`),
  check("trade_team_member_credentials_sres_national_check", sql`${table.rentalGate} NOT IN ('sres_installer_accreditation', 'sres_designer_accreditation') OR (${table.credentialType} = 'accreditation' AND ${table.jurisdiction} = 'NATIONAL')`),
  check("trade_team_member_credentials_specialist_role_type_check", sql`(${table.rentalGate} <> 'licensed_plumber' OR ${table.credentialType} = 'licence') AND (${table.rentalGate} <> 'registered_plumber' OR ${table.credentialType} = 'registration') AND (${table.rentalGate} <> 'refrigerant_handler' OR ${table.credentialType} = 'licence')`),
  check("trade_team_member_credentials_status_check", sql`${table.status} IN ('active', 'expired', 'suspended', 'archived')`),
  check("trade_team_member_credentials_expiry_check", sql`${table.expiresAt} = '' OR (date(${table.expiresAt}) = ${table.expiresAt} AND length(${table.expiresAt}) = 10)`),
  check("trade_team_member_credentials_time_check", sql`datetime(${table.createdAt}) IS NOT NULL AND datetime(${table.updatedAt}) IS NOT NULL`),
]);

export const tradeTeamDocumentExpiryWarnings = sqliteTable("trade_team_document_expiry_warnings", {
  id: text("id").primaryKey(),
  eventKey: text("event_key").notNull().unique(),
  ownerUid: text("owner_uid").notNull(),
  teamMemberId: text("team_member_id").notNull().references(() => tradeTeamMembers.id, { onDelete: "restrict" }),
  fileId: text("file_id").notNull().references(() => tradeTeamMemberFiles.id, { onDelete: "restrict" }),
  documentTitle: text("document_title").notNull(),
  memberName: text("member_name").notNull(),
  expiresAt: text("expires_at").notNull(),
  emailStatus: text("email_status").notNull().default("pending"),
  emailAttempts: integer("email_attempts").notNull().default(0),
  emailNextAttemptAt: text("email_next_attempt_at").notNull().default(""),
  emailLastAttemptAt: text("email_last_attempt_at").notNull().default(""),
  emailProvider: text("email_provider").notNull().default(""),
  emailProviderMessageId: text("email_provider_message_id").notNull().default(""),
  emailIdempotencyKey: text("email_idempotency_key").notNull(),
  emailLastError: text("email_last_error").notNull().default(""),
  emailedAt: text("emailed_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_team_document_expiry_warnings_revision_idx").on(table.ownerUid, table.fileId, table.expiresAt),
  index("trade_team_document_expiry_warnings_owner_time_idx").on(table.ownerUid, table.createdAt, table.id),
  index("trade_team_document_expiry_warnings_email_queue_idx").on(table.emailStatus, table.emailNextAttemptAt, table.createdAt),
  check("trade_team_document_expiry_warnings_expiry_check", sql`date(${table.expiresAt}) = ${table.expiresAt} AND length(${table.expiresAt}) = 10`),
  check("trade_team_document_expiry_warnings_email_status_check", sql`${table.emailStatus} IN ('pending', 'sending', 'sent', 'failed', 'skipped')`),
  check("trade_team_document_expiry_warnings_email_attempts_check", sql`${table.emailAttempts} >= 0`),
  check("trade_team_document_expiry_warnings_idempotency_check", sql`length(${table.emailIdempotencyKey}) = 64 AND ${table.emailIdempotencyKey} = lower(${table.emailIdempotencyKey}) AND ${table.emailIdempotencyKey} NOT GLOB '*[^0-9a-f]*'`),
  check("trade_team_document_expiry_warnings_time_check", sql`datetime(${table.createdAt}) IS NOT NULL AND datetime(${table.updatedAt}) IS NOT NULL`),
]);

export const tradeAccessRoles = sqliteTable("trade_access_roles", {
  ownerUid: text("owner_uid").notNull(),
  id: text("id").notNull(),
  name: text("name").notNull(),
  permissionsJson: text("permissions_json").notNull(),
  revision: integer("revision").notNull().default(1),
  updatedBy: text("updated_by").notNull(),
  updatedAt: text("updated_at").notNull(),
}, table => [
  primaryKey({ columns: [table.ownerUid, table.id] }),
  uniqueIndex("trade_access_roles_name_idx").on(table.ownerUid, sql`lower(${table.name})`),
  check("trade_access_roles_name", sql`length(trim(${table.name})) BETWEEN 1 AND 60`),
  check("trade_access_roles_permissions", sql`json_valid(${table.permissionsJson}) AND json_type(${table.permissionsJson}) = 'object'`),
  check("trade_access_roles_revision", sql`${table.revision} >= 1`),
]);

export const tradeTeamMemberEvents = sqliteTable("trade_team_member_events", {
  id: text("id").primaryKey(),
  ownerUid: text("owner_uid").notNull(),
  teamMemberId: text("team_member_id").notNull().references(() => tradeTeamMembers.id, { onDelete: "restrict" }),
  actorUid: text("actor_uid").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  eventType: text("event_type").notNull(),
  metadata: text("metadata").notNull().default("{}"),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("trade_team_member_events_member_time_idx").on(table.ownerUid, table.teamMemberId, table.createdAt),
  index("trade_team_member_events_entity_time_idx").on(table.ownerUid, table.entityType, table.entityId, table.createdAt),
  check("trade_team_member_events_entity_check", sql`${table.entityType} IN ('member', 'file', 'credential')`),
  check("trade_team_member_events_metadata_check", sql`json_valid(${table.metadata})`),
  check("trade_team_member_events_time_check", sql`datetime(${table.createdAt}) IS NOT NULL`),
]);

export const tradeTeamInvites = sqliteTable("trade_team_invites", {
  id: text("id").primaryKey(),
  teamMemberId: text("team_member_id").notNull(),
  ownerUid: text("owner_uid").notNull(),
  tokenHash: text("token_hash").notNull(),
  expiresAt: text("expires_at").notNull(),
  consumedAt: text("consumed_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("trade_team_invites_token_idx").on(table.tokenHash),
  index("trade_team_invites_member_idx").on(table.teamMemberId, table.expiresAt),
  index("trade_team_invites_owner_idx").on(table.ownerUid, table.expiresAt),
]);

export const tradeFieldAccessCodes = sqliteTable("trade_field_access_codes", {
  id: text("id").primaryKey(),
  ownerUid: text("owner_uid").notNull(),
  teamMemberId: text("team_member_id").notNull().references(() => tradeTeamMembers.id, { onDelete: "restrict" }),
  normalizedName: text("normalized_name").notNull(),
  pinSalt: text("pin_salt").notNull(),
  pinHash: text("pin_hash").notNull(),
  status: text("status").notNull().default("active"),
  expiresAt: text("expires_at").notNull(),
  consumedAt: text("consumed_at").notNull().default(""),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("trade_field_access_codes_name_status_idx").on(table.normalizedName, table.status, table.expiresAt),
  index("trade_field_access_codes_member_status_idx").on(table.ownerUid, table.teamMemberId, table.status, table.expiresAt),
  check("trade_field_access_codes_status_check", sql`${table.status} IN ('active', 'consumed', 'revoked', 'expired')`),
  check("trade_field_access_codes_hash_check", sql`length(${table.pinSalt}) BETWEEN 16 AND 128 AND length(${table.pinHash}) = 64 AND lower(${table.pinHash}) = ${table.pinHash} AND ${table.pinHash} NOT GLOB '*[^0-9a-f]*'`),
  check("trade_field_access_codes_time_check", sql`datetime(${table.expiresAt}) IS NOT NULL AND datetime(${table.createdAt}) IS NOT NULL AND datetime(${table.updatedAt}) IS NOT NULL AND (${table.consumedAt} = '' OR datetime(${table.consumedAt}) IS NOT NULL)`),
]);

export const tradeFieldAccessAttempts = sqliteTable("trade_field_access_attempts", {
  keyHash: text("key_hash").primaryKey(),
  attempts: integer("attempts").notNull().default(0),
  windowStartedAt: text("window_started_at").notNull(),
  lockedUntil: text("locked_until").notNull().default(""),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("trade_field_access_attempts_updated_idx").on(table.updatedAt),
  check("trade_field_access_attempts_hash_check", sql`length(${table.keyHash}) = 64 AND lower(${table.keyHash}) = ${table.keyHash} AND ${table.keyHash} NOT GLOB '*[^0-9a-f]*'`),
  check("trade_field_access_attempts_bounds_check", sql`${table.attempts} BETWEEN 0 AND 100`),
  check("trade_field_access_attempts_time_check", sql`datetime(${table.windowStartedAt}) IS NOT NULL AND datetime(${table.updatedAt}) IS NOT NULL AND (${table.lockedUntil} = '' OR datetime(${table.lockedUntil}) IS NOT NULL)`),
]);

export const tradeFieldSessions = sqliteTable("trade_field_sessions", {
  id: text("id").primaryKey(),
  ownerUid: text("owner_uid").notNull(),
  teamMemberId: text("team_member_id").notNull().references(() => tradeTeamMembers.id, { onDelete: "restrict" }),
  tokenHash: text("token_hash").notNull(),
  deviceId: text("device_id").notNull(),
  platform: text("platform").notNull(),
  appVersion: text("app_version").notNull(),
  deviceName: text("device_name").notNull().default("Field device"),
  status: text("status").notNull().default("active"),
  expiresAt: text("expires_at").notNull(),
  lastSeenAt: text("last_seen_at").notNull(),
  revokedAt: text("revoked_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_field_sessions_token_idx").on(table.tokenHash),
  index("trade_field_sessions_member_status_idx").on(table.ownerUid, table.teamMemberId, table.status, table.expiresAt),
  index("trade_field_sessions_device_status_idx").on(table.ownerUid, table.deviceId, table.status, table.expiresAt),
  check("trade_field_sessions_status_check", sql`${table.status} IN ('active', 'revoked', 'expired')`),
  check("trade_field_sessions_platform_check", sql`${table.platform} IN ('ios', 'android')`),
  check("trade_field_sessions_hash_check", sql`length(${table.tokenHash}) = 64 AND lower(${table.tokenHash}) = ${table.tokenHash} AND ${table.tokenHash} NOT GLOB '*[^0-9a-f]*'`),
  check("trade_field_sessions_time_check", sql`datetime(${table.expiresAt}) IS NOT NULL AND datetime(${table.lastSeenAt}) IS NOT NULL AND datetime(${table.createdAt}) IS NOT NULL AND datetime(${table.updatedAt}) IS NOT NULL AND (${table.revokedAt} = '' OR datetime(${table.revokedAt}) IS NOT NULL)`),
]);

export const tradeTeamSyncChanges = sqliteTable("trade_team_sync_changes", {
  sequence: integer("sequence").primaryKey({ autoIncrement: true }),
  ownerUid: text("owner_uid").notNull(),
  audienceMemberId: text("audience_member_id").notNull().default(""),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  operation: text("operation").notNull().default("upsert"),
  revision: integer("revision").notNull().default(1),
  changedAt: text("changed_at").notNull(),
}, (table) => [
  index("trade_team_sync_changes_owner_sequence_idx").on(table.ownerUid, table.audienceMemberId, table.sequence),
  index("trade_team_sync_changes_entity_idx").on(table.ownerUid, table.entityType, table.entityId, table.sequence),
]);

export const tradeOfflineActions = sqliteTable("trade_offline_actions", {
  id: text("id").primaryKey(),
  ownerUid: text("owner_uid").notNull(),
  actorUid: text("actor_uid").notNull(),
  memberId: text("member_id").notNull().default(""),
  deviceId: text("device_id").notNull().default(""),
  clientActionId: text("client_action_id").notNull(),
  payloadHash: text("payload_hash").notNull(),
  actionType: text("action_type").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  baseRevision: integer("base_revision").notNull().default(0),
  resultRevision: integer("result_revision").notNull().default(0),
  status: text("status").notNull().default("applied"),
  leaseUntil: text("lease_until").notNull().default(""),
  errorCode: text("error_code").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull().default(""),
}, (table) => [
  uniqueIndex("trade_offline_actions_owner_client_idx").on(table.ownerUid, table.clientActionId),
  index("trade_offline_actions_actor_idx").on(table.ownerUid, table.actorUid, table.createdAt),
  index("trade_offline_actions_entity_idx").on(table.ownerUid, table.entityType, table.entityId, table.createdAt),
]);

export const tradeMobileDevices = sqliteTable("trade_mobile_devices", {
  id: text("id").primaryKey(),
  ownerUid: text("owner_uid").notNull(),
  actorUid: text("actor_uid").notNull(),
  memberId: text("member_id").notNull().default(""),
  deviceId: text("device_id").notNull(),
  platform: text("platform").notNull(),
  deviceName: text("device_name").notNull().default("Field device"),
  appVersion: text("app_version").notNull(),
  pushProvider: text("push_provider").notNull().default("fcm"),
  pushToken: text("push_token").notNull().default(""),
  voipPushToken: text("voip_push_token").notNull().default(""),
  nativeCallCapable: integer("native_call_capable").notNull().default(0),
  pushTokenUpdatedAt: text("push_token_updated_at").notNull().default(""),
  status: text("status").notNull().default("active"),
  registeredAt: text("registered_at").notNull(),
  lastSeenAt: text("last_seen_at").notNull(),
  revokedAt: text("revoked_at").notNull().default(""),
  revokedByUid: text("revoked_by_uid").notNull().default(""),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_mobile_devices_owner_device_idx").on(table.ownerUid, table.deviceId),
  index("trade_mobile_devices_owner_status_idx").on(table.ownerUid, table.status, table.updatedAt),
  index("trade_mobile_devices_actor_status_idx").on(table.actorUid, table.status, table.lastSeenAt),
  index("trade_mobile_devices_member_status_idx").on(table.ownerUid, table.memberId, table.status),
  check("trade_mobile_devices_native_call_capable_check", sql`${table.nativeCallCapable} IN (0, 1)`),
]);

export const tradeMobilePushOutbox = sqliteTable("trade_mobile_push_outbox", {
  id: text("id").primaryKey(),
  ownerUid: text("owner_uid").notNull(),
  audienceMemberId: text("audience_member_id").notNull(),
  eventKey: text("event_key").notNull(),
  eventType: text("event_type").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  payload: text("payload").notNull().default("{}"),
  status: text("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: text("next_attempt_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_mobile_push_outbox_event_idx").on(table.eventKey),
  index("trade_mobile_push_outbox_pending_idx").on(table.status, table.nextAttemptAt, table.createdAt),
  index("trade_mobile_push_outbox_audience_idx").on(table.ownerUid, table.audienceMemberId, table.createdAt),
]);

export const tradeMobileUploadSessions = sqliteTable("trade_mobile_upload_sessions", {
  id: text("id").primaryKey(),
  ownerUid: text("owner_uid").notNull(),
  actorUid: text("actor_uid").notNull(),
  memberId: text("member_id").notNull().default(""),
  deviceId: text("device_id").notNull(),
  clientUploadId: text("client_upload_id").notNull(),
  metadataHash: text("metadata_hash").notNull(),
  workOrderId: text("work_order_id").notNull(),
  objectKey: text("object_key").notNull(),
  uploadId: text("upload_id").notNull(),
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  category: text("category").notNull().default("progress"),
  caption: text("caption").notNull().default(""),
  evidenceEnvelope: text("evidence_envelope").notNull().default("{}"),
  originalSha256: text("original_sha256").notNull().default(""),
  partSizeBytes: integer("part_size_bytes").notNull(),
  status: text("status").notNull().default("initiated"),
  mediaId: text("media_id").notNull().default(""),
  expiresAt: text("expires_at").notNull(),
  completedAt: text("completed_at").notNull().default(""),
  lastError: text("last_error").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_mobile_upload_sessions_owner_client_idx").on(table.ownerUid, table.clientUploadId),
  uniqueIndex("trade_mobile_upload_sessions_object_idx").on(table.objectKey),
  index("trade_mobile_upload_sessions_device_idx").on(table.ownerUid, table.deviceId, table.status, table.updatedAt),
  index("trade_mobile_upload_sessions_job_idx").on(table.ownerUid, table.workOrderId, table.createdAt),
  index("trade_mobile_upload_sessions_expiry_idx").on(table.status, table.expiresAt),
  check("trade_mobile_upload_sessions_evidence_envelope_check", sql`json_valid(${table.evidenceEnvelope})`),
  check("trade_mobile_upload_sessions_original_hash_check", sql`${table.originalSha256} = '' OR (length(${table.originalSha256}) = 64 AND lower(${table.originalSha256}) NOT GLOB '*[^0-9a-f]*')`),
]);

export const tradeMobileUploadFinalisationGuards = sqliteTable("trade_mobile_upload_finalisation_guards", {
  id: text("id").primaryKey(),
  ownerUid: text("owner_uid").notNull(),
  sessionId: text("session_id").notNull(),
  stepNumber: integer("step_number").notNull(),
  verified: integer("verified").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("trade_mobile_upload_finalisation_guards_session_step_idx").on(table.sessionId, table.stepNumber),
  index("trade_mobile_upload_finalisation_guards_owner_time_idx").on(table.ownerUid, table.createdAt, table.id),
  check("trade_mobile_upload_finalisation_guards_owner_check", sql`trim(${table.ownerUid}) <> ''`),
  check("trade_mobile_upload_finalisation_guards_session_check", sql`trim(${table.sessionId}) <> ''`),
  check("trade_mobile_upload_finalisation_guards_step_check", sql`${table.stepNumber} > 0`),
  check("trade_mobile_upload_finalisation_guards_verified_check", sql`${table.verified} = 1`),
]);

export const tradeMobileUploadParts = sqliteTable("trade_mobile_upload_parts", {
  id: text("id").primaryKey(),
  sessionId: text("session_id").notNull(),
  partNumber: integer("part_number").notNull(),
  etag: text("etag").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_mobile_upload_parts_session_part_idx").on(table.sessionId, table.partNumber),
  index("trade_mobile_upload_parts_session_idx").on(table.sessionId, table.partNumber),
]);

export const tradeCrmCounters = sqliteTable("trade_crm_counters", {
  firebaseUid: text("firebase_uid").notNull(),
  counterKey: text("counter_key").notNull(),
  lastValue: integer("last_value").notNull().default(0),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_counters_owner_key_idx").on(table.firebaseUid, table.counterKey),
]);

export const tradeCrmWriteGuards = sqliteTable("trade_crm_write_guards", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  operationId: text("operation_id").notNull(),
  stepNumber: integer("step_number").notNull(),
  verified: integer("verified").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_write_guards_operation_step_idx").on(table.operationId, table.stepNumber),
  index("trade_crm_write_guards_owner_time_idx").on(table.firebaseUid, table.createdAt, table.id),
  check("trade_crm_write_guard_identity_check", sql`trim(${table.firebaseUid}) <> '' AND trim(${table.operationId}) <> '' AND ${table.stepNumber} > 0`),
  check("trade_crm_write_guard_verified_check", sql`${table.verified} = 1`),
  check("trade_crm_write_guard_time_check", sql`datetime(${table.createdAt}) IS NOT NULL`),
]);

export const tradeWorkOrderTasks = sqliteTable("trade_work_order_tasks", {
  id: text("id").primaryKey(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  title: text("title").notNull(),
  dueAt: text("due_at").notNull().default(""),
  status: text("status").notNull().default("pending"),
  completedAt: text("completed_at").notNull().default(""),
  revision: integer("revision").notNull().default(1),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("trade_work_order_tasks_owner_idx").on(table.firebaseUid, table.status, table.dueAt),
  index("trade_work_order_tasks_order_idx").on(table.workOrderId, table.sortOrder, table.createdAt),
]);

export const tradeWorkOrderEvents = sqliteTable("trade_work_order_events", {
  actorUid: text("actor_uid").notNull().default(""),
  id: text("id").primaryKey(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  eventType: text("event_type").notNull(),
  summary: text("summary").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("trade_work_order_events_owner_idx").on(table.firebaseUid, table.createdAt),
  index("trade_work_order_events_order_idx").on(table.workOrderId, table.createdAt),
]);

export const tradeHandoverPacks = sqliteTable("trade_handover_packs", {
  id: text("id").primaryKey(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  customerProjectId: text("customer_project_id").notNull().default(""),
  serviceCategory: text("service_category").notNull().default("other"),
  status: text("status").notNull().default("draft"),
  submittedAt: text("submitted_at").notNull().default(""),
  publishedAt: text("published_at").notNull().default(""),
  reviewNote: text("review_note").notNull().default(""),
  reviewedByUid: text("reviewed_by_uid").notNull().default(""),
  reviewedAt: text("reviewed_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_handover_packs_work_order_idx").on(table.workOrderId),
  index("trade_handover_packs_owner_idx").on(table.firebaseUid, table.status, table.updatedAt),
  index("trade_handover_packs_customer_project_idx").on(table.customerProjectId, table.status, table.publishedAt),
]);

export const tradeInstalledAssets = sqliteTable("trade_installed_assets", {
  id: text("id").primaryKey(),
  handoverPackId: text("handover_pack_id").notNull(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  crmCustomerId: text("crm_customer_id").notNull().default(""),
  serviceSiteId: text("service_site_id").notNull().default(""),
  sourceType: text("source_type").notNull().default("handover"),
  sourceReference: text("source_reference").notNull().default(""),
  reviewStatus: text("review_status").notNull().default("pending_review"),
  assetStatus: text("asset_status").notNull().default("active"),
  assetLabel: text("asset_label").notNull().default(""),
  commissioningReference: text("commissioning_reference").notNull().default(""),
  assetCategory: text("asset_category").notNull(),
  brand: text("brand").notNull(),
  modelNumber: text("model_number").notNull(),
  serialNumber: text("serial_number").notNull().default(""),
  quantity: integer("quantity").notNull().default(1),
  installedAt: text("installed_at").notNull().default(""),
  warrantyProvider: text("warranty_provider").notNull().default(""),
  warrantyReference: text("warranty_reference").notNull().default(""),
  warrantyStart: text("warranty_start").notNull().default(""),
  warrantyEnd: text("warranty_end").notNull().default(""),
  supplierProductId: text("supplier_product_id").notNull().default(""),
  recordStatus: text("record_status").notNull().default("active"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("trade_installed_assets_pack_idx").on(table.handoverPackId, table.recordStatus, table.createdAt),
  index("trade_installed_assets_owner_idx").on(table.firebaseUid, table.workOrderId, table.recordStatus),
  index("trade_installed_assets_warranty_idx").on(table.firebaseUid, table.warrantyEnd),
  index("trade_installed_assets_customer_idx").on(table.firebaseUid, table.crmCustomerId, table.assetStatus, table.updatedAt),
  index("trade_installed_assets_site_idx").on(table.firebaseUid, table.serviceSiteId, table.assetStatus, table.updatedAt),
  index("trade_installed_assets_review_idx").on(table.firebaseUid, table.reviewStatus, table.updatedAt),
]);

export const tradeJobNotificationReads = sqliteTable("trade_job_notification_reads", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  notificationKey: text("notification_key").notNull(),
  readByUid: text("read_by_uid").notNull(),
  readAt: text("read_at").notNull(),
}, (table) => [
  uniqueIndex("trade_job_notification_reads_actor_key_idx").on(table.firebaseUid, table.readByUid, table.notificationKey),
  index("trade_job_notification_reads_actor_time_idx").on(table.firebaseUid, table.readByUid, table.readAt),
]);

export const tradeTeamWorkingHours = sqliteTable("trade_team_working_hours", {
  id: text("id").primaryKey(),
  ownerUid: text("owner_uid").notNull(),
  teamMemberId: text("team_member_id").notNull(),
  weekday: integer("weekday").notNull(),
  startMinute: integer("start_minute").notNull(),
  endMinute: integer("end_minute").notNull(),
  isAvailable: integer("is_available", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_team_working_hours_member_day_idx").on(table.ownerUid, table.teamMemberId, table.weekday),
  index("trade_team_working_hours_owner_day_idx").on(table.ownerUid, table.weekday, table.teamMemberId),
]);

export const tradeTeamUnavailability = sqliteTable("trade_team_unavailability", {
  id: text("id").primaryKey(),
  ownerUid: text("owner_uid").notNull(),
  teamMemberId: text("team_member_id").notNull(),
  startsAt: text("starts_at").notNull(),
  endsAt: text("ends_at").notNull(),
  reason: text("reason").notNull().default("Unavailable"),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("trade_team_unavailability_owner_range_idx").on(table.ownerUid, table.startsAt, table.endsAt),
  index("trade_team_unavailability_member_range_idx").on(table.ownerUid, table.teamMemberId, table.startsAt, table.endsAt),
]);

export const tradeComplianceItems = sqliteTable("trade_compliance_items", {
  id: text("id").primaryKey(),
  handoverPackId: text("handover_pack_id").notNull(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  templateKey: text("template_key").notNull(),
  label: text("label").notNull(),
  guidance: text("guidance").notNull().default(""),
  status: text("status").notNull().default("pending"),
  completedAt: text("completed_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_compliance_items_pack_key_idx").on(table.handoverPackId, table.templateKey),
  index("trade_compliance_items_owner_idx").on(table.firebaseUid, table.workOrderId, table.status),
]);

export const tradeHandoverDocuments = sqliteTable("trade_handover_documents", {
  id: text("id").primaryKey(),
  handoverPackId: text("handover_pack_id").notNull(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  category: text("category").notNull(),
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  objectKey: text("object_key").notNull().unique(),
  customerVisible: integer("customer_visible", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("trade_handover_documents_pack_idx").on(table.handoverPackId, table.createdAt),
  index("trade_handover_documents_owner_idx").on(table.firebaseUid, table.workOrderId, table.createdAt),
]);

export const tradeAssetServicePlans = sqliteTable("trade_asset_service_plans", {
  id: text("id").primaryKey(),
  assetId: text("asset_id").notNull(),
  handoverPackId: text("handover_pack_id").notNull(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  serviceType: text("service_type").notNull(),
  cadenceMonths: integer("cadence_months").notNull(),
  nextDueAt: text("next_due_at").notNull(),
  status: text("status").notNull().default("active"),
  jobTemplateId: text("job_template_id").notNull().default(""),
  autoCreateEnabled: integer("auto_create_enabled", { mode: "boolean" }).notNull().default(false),
  jobLeadDays: integer("job_lead_days").notNull().default(14),
  lastGeneratedDueAt: text("last_generated_due_at").notNull().default(""),
  lastGeneratedWorkOrderId: text("last_generated_work_order_id").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_asset_service_plans_asset_type_idx").on(table.assetId, table.serviceType),
  index("trade_asset_service_plans_owner_due_idx").on(table.firebaseUid, table.status, table.nextDueAt),
  index("trade_asset_service_plans_pack_idx").on(table.handoverPackId, table.status, table.nextDueAt),
]);

export const tradeServiceJobGenerations = sqliteTable("trade_service_job_generations", {
  id: text("id").primaryKey(),
  servicePlanId: text("service_plan_id").notNull(),
  sourceWorkOrderId: text("source_work_order_id").notNull(),
  generatedWorkOrderId: text("generated_work_order_id").notNull().default(""),
  firebaseUid: text("firebase_uid").notNull(),
  dueAt: text("due_at").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("trade_service_job_generations_plan_due_idx").on(table.servicePlanId, table.dueAt),
  index("trade_service_job_generations_owner_idx").on(table.firebaseUid, table.createdAt),
  index("trade_service_job_generations_work_idx").on(table.generatedWorkOrderId),
]);

export const tradeAssetServiceEvents = sqliteTable("trade_asset_service_events", {
  id: text("id").primaryKey(),
  servicePlanId: text("service_plan_id").notNull(),
  assetId: text("asset_id").notNull(),
  handoverPackId: text("handover_pack_id").notNull(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  eventType: text("event_type").notNull().default("service_completed"),
  servicedAt: text("serviced_at").notNull(),
  summary: text("summary").notNull().default(""),
  providerReference: text("provider_reference").notNull().default(""),
  nextDueAt: text("next_due_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("trade_asset_service_events_plan_idx").on(table.servicePlanId, table.servicedAt),
  index("trade_asset_service_events_asset_idx").on(table.assetId, table.servicedAt),
  index("trade_asset_service_events_owner_idx").on(table.firebaseUid, table.createdAt),
]);

export const tradeServiceFollowUps = sqliteTable("trade_service_follow_ups", {
  id: text("id").primaryKey(),
  servicePlanId: text("service_plan_id").notNull(),
  assetId: text("asset_id").notNull(),
  crmCustomerId: text("crm_customer_id").notNull(),
  serviceSiteId: text("service_site_id").notNull(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  dueAt: text("due_at").notNull(),
  status: text("status").notNull().default("preparing"),
  assigneeMemberId: text("assignee_member_id").notNull().default(""),
  suppressionReason: text("suppression_reason").notNull().default(""),
  internalNotes: text("internal_notes").notNull().default(""),
  reminderSubject: text("reminder_subject").notNull().default(""),
  reminderBody: text("reminder_body").notNull().default(""),
  revision: integer("revision").notNull().default(0),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_service_follow_ups_plan_due_idx").on(table.firebaseUid, table.servicePlanId, table.dueAt),
  index("trade_service_follow_ups_owner_status_due_idx").on(table.firebaseUid, table.status, table.dueAt),
  index("trade_service_follow_ups_owner_assignee_due_idx").on(table.firebaseUid, table.assigneeMemberId, table.dueAt),
  index("trade_service_follow_ups_owner_customer_site_idx").on(table.firebaseUid, table.crmCustomerId, table.serviceSiteId),
  index("trade_service_follow_ups_report_due_idx").on(table.dueAt, table.status, table.assigneeMemberId),
]);

export const tradeServiceFollowUpEvents = sqliteTable("trade_service_follow_up_events", {
  id: text("id").primaryKey(),
  followUpId: text("follow_up_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  actorUid: text("actor_uid").notNull(),
  eventType: text("event_type").notNull(),
  summary: text("summary").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("trade_service_follow_up_events_record_idx").on(table.followUpId, table.createdAt),
  index("trade_service_follow_up_events_owner_idx").on(table.firebaseUid, table.createdAt),
]);

export const serviceReminderChannelSettings = sqliteTable("service_reminder_channel_settings", {
  channel: text("channel").primaryKey(),
  provider: text("provider").notNull(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
  senderLabel: text("sender_label").notNull().default("Australian Energy Assessments"),
  dailyLimit: integer("daily_limit").notNull().default(100),
  revision: integer("revision").notNull().default(0),
  updatedByUid: text("updated_by_uid").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("service_reminder_channel_settings_enabled_idx").on(table.enabled, table.channel),
]);

export const serviceReminderDeliveries = sqliteTable("service_reminder_deliveries", {
  id: text("id").primaryKey(),
  followUpId: text("follow_up_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  customerUid: text("customer_uid").notNull(),
  assetId: text("asset_id").notNull(),
  channel: text("channel").notNull(),
  provider: text("provider").notNull(),
  contentRevision: integer("content_revision").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  status: text("status").notNull().default("queued"),
  attempts: integer("attempts").notNull().default(0),
  providerMessageId: text("provider_message_id").notNull().default(""),
  providerStatus: text("provider_status").notNull().default(""),
  lastError: text("last_error").notNull().default(""),
  queuedAt: text("queued_at").notNull(),
  sentAt: text("sent_at").notNull().default(""),
  deliveredAt: text("delivered_at").notNull().default(""),
  failedAt: text("failed_at").notNull().default(""),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("service_reminder_deliveries_idempotency_idx").on(table.idempotencyKey),
  uniqueIndex("service_reminder_deliveries_provider_message_idx").on(table.provider, table.providerMessageId),
  index("service_reminder_deliveries_follow_up_idx").on(table.followUpId, table.createdAt),
  index("service_reminder_deliveries_owner_status_idx").on(table.firebaseUid, table.status, table.createdAt),
  index("service_reminder_deliveries_customer_channel_idx").on(table.customerUid, table.channel, table.createdAt),
  index("service_reminder_deliveries_report_time_idx").on(table.createdAt, table.channel, table.status),
]);

export const serviceReminderDeliveryEvents = sqliteTable("service_reminder_delivery_events", {
  id: text("id").primaryKey(),
  deliveryId: text("delivery_id").notNull(),
  providerEventKey: text("provider_event_key").notNull(),
  eventType: text("event_type").notNull(),
  providerStatus: text("provider_status").notNull().default(""),
  summary: text("summary").notNull(),
  occurredAt: text("occurred_at").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("service_reminder_delivery_events_provider_idx").on(table.providerEventKey),
  index("service_reminder_delivery_events_delivery_idx").on(table.deliveryId, table.occurredAt),
]);

export const appointmentNotificationEvents = sqliteTable("appointment_notification_events", {
  id: text("id").primaryKey(),
  eventKey: text("event_key").notNull(),
  appointmentId: text("appointment_id").notNull(),
  workOrderId: text("work_order_id").notNull(),
  proposalId: text("proposal_id").notNull(),
  projectId: text("project_id").notNull(),
  installerUid: text("installer_uid").notNull(),
  customerUid: text("customer_uid").notNull(),
  eventType: text("event_type").notNull(),
  appointmentRevision: integer("appointment_revision").notNull(),
  startsAt: text("starts_at").notNull(),
  endsAt: text("ends_at").notNull(),
  summary: text("summary").notNull(),
  occurredAt: text("occurred_at").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("appointment_notification_events_key_idx").on(table.eventKey),
  index("appointment_notification_events_appointment_idx").on(table.appointmentId, table.appointmentRevision),
  index("appointment_notification_events_project_idx").on(table.customerUid, table.projectId, table.occurredAt),
]);

export const appointmentNotificationDeliveries = sqliteTable("appointment_notification_deliveries", {
  id: text("id").primaryKey(),
  eventId: text("event_id").notNull(),
  appointmentId: text("appointment_id").notNull(),
  audience: text("audience").notNull(),
  recipientUid: text("recipient_uid").notNull(),
  channel: text("channel").notNull(),
  provider: text("provider").notNull(),
  contentRevision: integer("content_revision").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  status: text("status").notNull().default("queued"),
  eligibilityReason: text("eligibility_reason").notNull().default(""),
  attempts: integer("attempts").notNull().default(0),
  providerMessageId: text("provider_message_id").notNull().default(""),
  providerStatus: text("provider_status").notNull().default(""),
  lastError: text("last_error").notNull().default(""),
  queuedAt: text("queued_at").notNull(),
  sentAt: text("sent_at").notNull().default(""),
  deliveredAt: text("delivered_at").notNull().default(""),
  failedAt: text("failed_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("appointment_notification_deliveries_idempotency_idx").on(table.idempotencyKey),
  uniqueIndex("appointment_notification_deliveries_provider_message_idx").on(table.provider, table.providerMessageId),
  index("appointment_notification_deliveries_event_idx").on(table.eventId, table.audience, table.channel),
  index("appointment_notification_deliveries_status_idx").on(table.status, table.updatedAt),
  index("appointment_notification_deliveries_recipient_idx").on(table.recipientUid, table.channel, table.createdAt),
]);

export const appointmentNotificationDeliveryEvents = sqliteTable("appointment_notification_delivery_events", {
  id: text("id").primaryKey(),
  deliveryId: text("delivery_id").notNull(),
  providerEventKey: text("provider_event_key").notNull(),
  eventType: text("event_type").notNull(),
  providerStatus: text("provider_status").notNull().default(""),
  summary: text("summary").notNull(),
  occurredAt: text("occurred_at").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("appointment_notification_delivery_events_provider_idx").on(table.providerEventKey),
  index("appointment_notification_delivery_events_delivery_idx").on(table.deliveryId, table.occurredAt),
]);

export const customerServiceReminderContacts = sqliteTable("customer_service_reminder_contacts", {
  customerUid: text("customer_uid").primaryKey(),
  mobileE164: text("mobile_e164").notNull().default(""),
  mobileVerifiedAt: text("mobile_verified_at").notNull().default(""),
  pendingMobileE164: text("pending_mobile_e164").notNull().default(""),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("customer_service_reminder_contacts_mobile_idx").on(table.mobileE164),
]);

export const customerServiceReminderOptOuts = sqliteTable("customer_service_reminder_opt_outs", {
  id: text("id").primaryKey(),
  customerUid: text("customer_uid").notNull(),
  channel: text("channel").notNull(),
  source: text("source").notNull(),
  providerReference: text("provider_reference").notNull().default(""),
  optedOutAt: text("opted_out_at").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("customer_service_reminder_opt_outs_customer_channel_idx").on(table.customerUid, table.channel),
  index("customer_service_reminder_opt_outs_channel_idx").on(table.channel, table.optedOutAt),
  index("customer_service_reminder_opt_outs_report_time_idx").on(table.optedOutAt, table.channel),
]);

export const customerAssetLifecyclePreferences = sqliteTable("customer_asset_lifecycle_preferences", {
  id: text("id").primaryKey(),
  customerUid: text("customer_uid").notNull(),
  assetId: text("asset_id").notNull(),
  remindersEnabled: integer("reminders_enabled", { mode: "boolean" }).notNull().default(true),
  emailEnabled: integer("email_enabled", { mode: "boolean" }).notNull().default(false),
  smsEnabled: integer("sms_enabled", { mode: "boolean" }).notNull().default(false),
  reminderLeadDays: integer("reminder_lead_days").notNull().default(30),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("customer_asset_lifecycle_preferences_owner_asset_idx").on(table.customerUid, table.assetId),
  index("customer_asset_lifecycle_preferences_owner_idx").on(table.customerUid, table.updatedAt),
]);

export const assetSafetyNotices = sqliteTable("asset_safety_notices", {
  id: text("id").primaryKey(),
  createdByUid: text("created_by_uid").notNull(),
  title: text("title").notNull(),
  summary: text("summary").notNull(),
  severity: text("severity").notNull().default("advisory"),
  assetCategory: text("asset_category").notNull().default(""),
  brand: text("brand").notNull().default(""),
  modelNumber: text("model_number").notNull().default(""),
  sourceUrl: text("source_url").notNull(),
  sourceLabel: text("source_label").notNull().default("Official safety source"),
  effectiveAt: text("effective_at").notNull().default(""),
  expiresAt: text("expires_at").notNull().default(""),
  status: text("status").notNull().default("draft"),
  publishedAt: text("published_at").notNull().default(""),
  withdrawnAt: text("withdrawn_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("asset_safety_notices_status_idx").on(table.status, table.publishedAt),
  index("asset_safety_notices_scope_idx").on(table.assetCategory, table.brand, table.modelNumber),
]);

export const assetSafetyAcknowledgements = sqliteTable("asset_safety_acknowledgements", {
  id: text("id").primaryKey(),
  noticeId: text("notice_id").notNull(),
  assetId: text("asset_id").notNull(),
  customerUid: text("customer_uid").notNull(),
  status: text("status").notNull().default("acknowledged"),
  acknowledgedAt: text("acknowledged_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("asset_safety_acknowledgements_owner_notice_asset_idx").on(table.customerUid, table.noticeId, table.assetId),
  index("asset_safety_acknowledgements_notice_idx").on(table.noticeId, table.acknowledgedAt),
  index("asset_safety_acknowledgements_owner_idx").on(table.customerUid, table.updatedAt),
]);

export const customerAssetOwnerships = sqliteTable("customer_asset_ownerships", {
  id: text("id").primaryKey(),
  handoverPackId: text("handover_pack_id").notNull(),
  customerUid: text("customer_uid").notNull(),
  activeKey: text("active_key"),
  status: text("status").notNull().default("active"),
  sourceType: text("source_type").notNull().default("original"),
  transferId: text("transfer_id").notNull().default(""),
  startedAt: text("started_at").notNull(),
  endedAt: text("ended_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("customer_asset_ownerships_active_key_idx").on(table.activeKey),
  index("customer_asset_ownerships_owner_idx").on(table.customerUid, table.status, table.updatedAt),
  index("customer_asset_ownerships_pack_idx").on(table.handoverPackId, table.startedAt),
]);

export const customerAssetTransferRequests = sqliteTable("customer_asset_transfer_requests", {
  id: text("id").primaryKey(),
  handoverPackId: text("handover_pack_id").notNull(),
  fromCustomerUid: text("from_customer_uid").notNull(),
  toCustomerUid: text("to_customer_uid").notNull().default(""),
  claimCodeHash: text("claim_code_hash").notNull(),
  status: text("status").notNull().default("awaiting_recipient"),
  senderConsentAt: text("sender_consent_at").notNull(),
  recipientConsentAt: text("recipient_consent_at").notNull().default(""),
  expiresAt: text("expires_at").notNull(),
  reviewNote: text("review_note").notNull().default(""),
  reviewedByUid: text("reviewed_by_uid").notNull().default(""),
  reviewedAt: text("reviewed_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("customer_asset_transfer_requests_code_idx").on(table.claimCodeHash),
  index("customer_asset_transfer_requests_pack_idx").on(table.handoverPackId, table.status, table.updatedAt),
  index("customer_asset_transfer_requests_sender_idx").on(table.fromCustomerUid, table.status, table.updatedAt),
  index("customer_asset_transfer_requests_recipient_idx").on(table.toCustomerUid, table.status, table.updatedAt),
  index("customer_asset_transfer_requests_expiry_idx").on(table.status, table.expiresAt),
]);

export const customerAssetTransferEvents = sqliteTable("customer_asset_transfer_events", {
  id: text("id").primaryKey(),
  transferId: text("transfer_id").notNull(),
  eventType: text("event_type").notNull(),
  actorType: text("actor_type").notNull(),
  actorUid: text("actor_uid").notNull().default(""),
  summary: text("summary").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("customer_asset_transfer_events_transfer_idx").on(table.transferId, table.createdAt),
  index("customer_asset_transfer_events_actor_idx").on(table.actorUid, table.createdAt),
]);

export const tradeHandoverCorrections = sqliteTable("trade_handover_corrections", {
  id: text("id").primaryKey(),
  handoverPackId: text("handover_pack_id").notNull(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  assetId: text("asset_id").notNull(),
  versionNumber: integer("version_number").notNull(),
  fieldKey: text("field_key").notNull(),
  previousValue: text("previous_value").notNull().default(""),
  proposedValue: text("proposed_value").notNull().default(""),
  reason: text("reason").notNull(),
  status: text("status").notNull().default("submitted"),
  submittedAt: text("submitted_at").notNull(),
  publishedAt: text("published_at").notNull().default(""),
  reviewNote: text("review_note").notNull().default(""),
  reviewedByUid: text("reviewed_by_uid").notNull().default(""),
  reviewedAt: text("reviewed_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_handover_corrections_pack_version_idx").on(table.handoverPackId, table.versionNumber),
  index("trade_handover_corrections_owner_idx").on(table.firebaseUid, table.status, table.updatedAt),
  index("trade_handover_corrections_pack_idx").on(table.handoverPackId, table.status, table.versionNumber),
  index("trade_handover_corrections_asset_idx").on(table.assetId, table.versionNumber),
]);

export const tradeOpportunities = sqliteTable("trade_opportunities", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  projectType: text("project_type").notNull(),
  suburb: text("suburb").notNull().default(""),
  postcode: text("postcode").notNull().default(""),
  state: text("state").notNull(),
  serviceCategories: text("service_categories").notNull().default("[]"),
  priority: text("priority").notNull().default("standard"),
  timing: text("timing").notNull().default("planning"),
  quoteWindowValue: integer("quote_window_value").notNull().default(30),
  quoteWindowUnit: text("quote_window_unit").notNull().default("days"),
  requestedCompletion: text("requested_completion").notNull().default("flexible"),
  requestedWorkBy: text("requested_work_by").notNull().default(""),
  customerSector: text("customer_sector").notNull().default("unclassified"),
  summary: text("summary").notNull(),
  status: text("status").notNull().default("draft"),
  sourceReference: text("source_reference").notNull().default(""),
  contactLimit: integer("contact_limit").notNull().default(2),
  maximumConnectedInstallers: integer("maximum_connected_installers").notNull().default(3),
  expiresAt: text("expires_at").notNull().default(""),
  expiredAt: text("expired_at").notNull().default(""),
  createdByUid: text("created_by_uid").notNull(),
  isSynthetic: integer("is_synthetic", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("trade_opportunities_status_idx").on(table.status, table.updatedAt, table.id),
  index("trade_opportunities_state_idx").on(table.state, table.status, table.updatedAt, table.id),
  index("trade_opportunities_title_nocase_idx").on(sql`${table.title} COLLATE NOCASE`, table.updatedAt, table.id),
  index("trade_opportunities_expiry_idx").on(table.status, table.expiresAt, table.id),
  uniqueIndex("trade_opportunities_source_reference_idx")
    .on(table.sourceReference).where(sql`${table.sourceReference} <> ''`),
]);

export const tradeOpportunityMatches = sqliteTable("trade_opportunity_matches", {
  id: text("id").primaryKey(),
  opportunityId: text("opportunity_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  status: text("status").notNull().default("offered"),
  adminNote: text("admin_note").notNull().default(""),
  partnerNote: text("partner_note").notNull().default(""),
  matchedCategories: text("matched_categories").notNull().default("[]"),
  distanceMetres: integer("distance_metres").notNull().default(0),
  allocationRank: integer("allocation_rank").notNull().default(0),
  matchSource: text("match_source").notNull().default("manual"),
  contactAttemptCount: integer("contact_attempt_count").notNull().default(0),
  lastContactAt: text("last_contact_at").notNull().default(""),
  connectedAt: text("connected_at").notNull().default(""),
  matchedByUid: text("matched_by_uid").notNull(),
  matchedAt: text("matched_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_opportunity_matches_unique_idx").on(table.opportunityId, table.firebaseUid),
  index("trade_opportunity_matches_owner_idx").on(table.firebaseUid, table.updatedAt),
  index("trade_opportunity_matches_firebase_matched_idx").on(table.firebaseUid, table.matchedAt),
  index("trade_opportunity_matches_firebase_status_opportunity_idx")
    .on(table.firebaseUid, table.status, table.opportunityId),
  index("trade_opportunity_matches_opportunity_idx").on(table.opportunityId),
  index("trade_opportunity_matches_status_idx").on(table.status),
]);

export const publicTradeLeadContactReleases = sqliteTable("public_trade_lead_contact_releases", {
  id: text("id").primaryKey(),
  opportunityId: text("opportunity_id").notNull(),
  sourceReference: text("source_reference").notNull(),
  status: text("status").notNull().default("active"),
  noticeVersion: text("notice_version").notNull(),
  consentPurpose: text("consent_purpose").notNull(),
  disclosedFields: text("disclosed_fields").notNull().default("[]"),
  customerName: text("customer_name").notNull(),
  customerFirstName: text("customer_first_name").notNull().default(""),
  customerLastName: text("customer_last_name").notNull().default(""),
  customerEmail: text("customer_email").notNull().default(""),
  customerPhone: text("customer_phone").notNull().default(""),
  customerUnitNumber: text("customer_unit_number").notNull().default(""),
  customerStreetAddress: text("customer_street_address").notNull().default(""),
  customerSuburb: text("customer_suburb").notNull().default(""),
  customerAddressState: text("customer_address_state").notNull().default(""),
  postcode: text("postcode").notNull(),
  customerMessage: text("customer_message").notNull().default(""),
  grantedAt: text("granted_at").notNull(),
  withdrawnAt: text("withdrawn_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("public_trade_lead_contact_releases_opportunity_idx").on(table.opportunityId),
  uniqueIndex("public_trade_lead_contact_releases_source_idx").on(table.sourceReference),
  index("public_trade_lead_contact_releases_status_idx").on(table.status, table.updatedAt),
]);

export const publicTradeLeadQuotePreparations = sqliteTable("public_trade_lead_quote_preparations", {
  id: text("id").primaryKey(),
  opportunityId: text("opportunity_id").notNull(),
  sourceReference: text("source_reference").notNull(),
  status: text("status").notNull().default("active"),
  version: text("version").notNull(),
  questionAnswers: text("question_answers").notNull().default("[]"),
  photoPromptIds: text("photo_prompt_ids").notNull().default("[]"),
  expectedPhotoCount: integer("expected_photo_count").notNull().default(0),
  uploadKeyHash: text("upload_key_hash").notNull().default(""),
  noticeVersion: text("notice_version").notNull(),
  consentPurpose: text("consent_purpose").notNull(),
  grantedAt: text("granted_at").notNull(),
  withdrawnAt: text("withdrawn_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("public_trade_lead_quote_preparations_opportunity_idx").on(table.opportunityId),
  uniqueIndex("public_trade_lead_quote_preparations_source_idx").on(table.sourceReference),
  index("public_trade_lead_quote_preparations_status_idx").on(table.status, table.updatedAt),
  check("public_trade_lead_quote_preparations_status_check", sql`${table.status} IN ('active', 'withdrawn')`),
  check("public_trade_lead_quote_preparations_answers_check", sql`json_valid(${table.questionAnswers}) AND json_type(${table.questionAnswers}) = 'array'`),
  check("public_trade_lead_quote_preparations_prompts_check", sql`json_valid(${table.photoPromptIds}) AND json_type(${table.photoPromptIds}) = 'array'`),
  check("public_trade_lead_quote_preparations_count_check", sql`${table.expectedPhotoCount} >= 0 AND ${table.expectedPhotoCount} <= 12`),
  check("public_trade_lead_quote_preparations_key_check", sql`${table.uploadKeyHash} = '' OR (length(${table.uploadKeyHash}) = 64 AND lower(${table.uploadKeyHash}) NOT GLOB '*[^0-9a-f]*')`),
]);

export const publicTradeLeadQuotePhotos = sqliteTable("public_trade_lead_quote_photos", {
  id: text("id").primaryKey(),
  opportunityId: text("opportunity_id").notNull(),
  clientUploadId: text("client_upload_id").notNull(),
  promptId: text("prompt_id").notNull(),
  promptLabel: text("prompt_label").notNull(),
  serviceCategories: text("service_categories").notNull().default("[]"),
  contentType: text("content_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  objectKey: text("object_key").notNull(),
  sha256: text("sha256").notNull(),
  privacyStatus: text("privacy_status").notNull().default("metadata-stripped"),
  status: text("status").notNull().default("pending"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("public_trade_lead_quote_photos_client_idx").on(table.opportunityId, table.clientUploadId),
  uniqueIndex("public_trade_lead_quote_photos_object_idx").on(table.objectKey),
  index("public_trade_lead_quote_photos_opportunity_idx").on(table.opportunityId, table.status, table.createdAt),
  check("public_trade_lead_quote_photos_services_check", sql`json_valid(${table.serviceCategories}) AND json_type(${table.serviceCategories}) = 'array'`),
  check("public_trade_lead_quote_photos_type_check", sql`${table.contentType} IN ('image/jpeg', 'image/png')`),
  check("public_trade_lead_quote_photos_size_check", sql`${table.sizeBytes} > 0 AND ${table.sizeBytes} <= 8388608`),
  check("public_trade_lead_quote_photos_hash_check", sql`length(${table.sha256}) = 64 AND lower(${table.sha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("public_trade_lead_quote_photos_status_check", sql`${table.status} IN ('pending', 'active', 'deleted', 'purged')`),
]);

export const publicTradeLeadQuotePhotoEvents = sqliteTable("public_trade_lead_quote_photo_events", {
  actorUid: text("actor_uid").notNull().default(""),
  id: text("id").primaryKey(),
  photoId: text("photo_id").notNull(),
  opportunityId: text("opportunity_id").notNull(),
  matchId: text("match_id").notNull(),
  installerUid: text("installer_uid").notNull(),
  eventType: text("event_type").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("public_trade_lead_quote_photo_events_photo_idx").on(table.photoId, table.createdAt),
  index("public_trade_lead_quote_photo_events_match_idx").on(table.matchId, table.createdAt),
  check("public_trade_lead_quote_photo_events_type_check", sql`${table.eventType} = 'viewed'`),
]);

export const tradeCrmJobMediaCleanup = sqliteTable("trade_crm_job_media_cleanup", {
  uploadId: text("upload_id").notNull().default(""),
  objectKey: text("object_key").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  workOrderId: text("work_order_id").notNull(),
  attemptId: text("attempt_id").notNull(),
  claimToken: text("claim_token").notNull().default(""),
  status: text("status").notNull().default("staged"),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: text("next_attempt_at").notNull(),
  lastError: text("last_error").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("trade_crm_job_media_cleanup_due_idx").on(table.status, table.nextAttemptAt, table.createdAt, table.objectKey),
  check("trade_crm_job_media_cleanup_object_key_check", sql`length(${table.objectKey}) BETWEEN 1 AND 512 AND ${table.objectKey} NOT GLOB '*[^A-Za-z0-9._/-]*'`),
  check("trade_crm_job_media_cleanup_status_check", sql`${table.status} IN ('staged', 'claimed', 'retry')`),
  check("trade_crm_job_media_cleanup_attempts_check", sql`${table.attempts} >= 0`),
  check("trade_crm_job_media_cleanup_time_check", sql`datetime(${table.nextAttemptAt}) IS NOT NULL AND datetime(${table.createdAt}) IS NOT NULL AND datetime(${table.updatedAt}) IS NOT NULL`),
]);

export const tradeCrmJobMediaEvents = sqliteTable("trade_crm_job_media_events", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  workOrderId: text("work_order_id").notNull(),
  jobMediaId: text("job_media_id").notNull(),
  actorUid: text("actor_uid").notNull(),
  actorMemberId: text("actor_member_id").notNull(),
  eventType: text("event_type").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("trade_crm_job_media_events_job_idx").on(table.firebaseUid, table.workOrderId, table.createdAt, table.id),
  check("trade_crm_job_media_events_type_check", sql`${table.eventType} = 'viewed'`),
  check("trade_crm_job_media_events_time_check", sql`datetime(${table.createdAt}) IS NOT NULL`),
]);

export const publicTradeLeadQuoteUploadLimits = sqliteTable("public_trade_lead_quote_upload_limits", {
  clientSourceHash: text("client_source_hash").primaryKey(),
  timestamps: text("timestamps").notNull().default("[]"),
  version: integer("version").notNull().default(0),
  updatedAt: integer("updated_at").notNull(),
}, (table) => [
  index("public_trade_lead_quote_upload_limits_updated_idx").on(table.updatedAt),
  check("public_trade_lead_quote_upload_limits_timestamps_check", sql`json_valid(${table.timestamps}) AND json_type(${table.timestamps}) = 'array'`),
]);

export const publicPlanLeadIntakes = sqliteTable("public_plan_lead_intakes", {
  id: text("id").primaryKey(),
  sourceReference: text("source_reference").notNull(),
  submissionFingerprint: text("submission_fingerprint").notNull(),
  payloadObjectKey: text("payload_object_key").notNull(),
  status: text("status").notNull().default("pending"),
  opportunityId: text("opportunity_id").notNull().default(""),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: text("next_attempt_at").notNull().default(""),
  lastAttemptAt: text("last_attempt_at").notNull().default(""),
  completedAt: text("completed_at").notNull().default(""),
  failedAt: text("failed_at").notNull().default(""),
  lastError: text("last_error").notNull().default(""),
  payloadDeletedAt: text("payload_deleted_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("public_plan_lead_intakes_source_idx").on(table.sourceReference),
  uniqueIndex("public_plan_lead_intakes_payload_idx").on(table.payloadObjectKey),
  index("public_plan_lead_intakes_status_idx").on(table.status, table.nextAttemptAt, table.createdAt),
  check("public_plan_lead_intakes_fingerprint_check", sql`length(${table.submissionFingerprint}) = 64 AND lower(${table.submissionFingerprint}) NOT GLOB '*[^0-9a-f]*'`),
  check("public_plan_lead_intakes_status_check", sql`${table.status} IN ('pending', 'processing', 'completed', 'failed')`),
  check("public_plan_lead_intakes_attempts_check", sql`${table.attempts} >= 0`),
  check("public_plan_lead_intakes_created_at_check", sql`datetime(${table.createdAt}) IS NOT NULL`),
  check("public_plan_lead_intakes_updated_at_check", sql`datetime(${table.updatedAt}) IS NOT NULL`),
]);

export const publicPlanCustomerEmailDeliveries = sqliteTable("public_plan_customer_email_deliveries", {
  id: text("id").primaryKey(),
  intakeId: text("intake_id").notNull(),
  sourceReference: text("source_reference").notNull(),
  status: text("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: text("next_attempt_at").notNull().default(""),
  provider: text("provider").notNull().default("resend"),
  providerMessageId: text("provider_message_id").notNull().default(""),
  providerStatus: text("provider_status").notNull().default(""),
  recipientEmailHash: text("recipient_email_hash").notNull().default(""),
  idempotencyKey: text("idempotency_key").notNull(),
  subject: text("subject").notNull().default(""),
  body: text("body").notNull().default(""),
  attachmentObjectKey: text("attachment_object_key").notNull().default(""),
  attachmentFilename: text("attachment_filename").notNull().default(""),
  attachmentContentType: text("attachment_content_type").notNull().default("application/pdf"),
  attachmentSizeBytes: integer("attachment_size_bytes").notNull().default(0),
  attachmentSha256: text("attachment_sha256").notNull().default(""),
  attachmentDeletedAt: text("attachment_deleted_at").notNull().default(""),
  attachmentCleanupNextAttemptAt: text("attachment_cleanup_next_attempt_at").notNull().default(""),
  lastAttemptAt: text("last_attempt_at").notNull().default(""),
  sentAt: text("sent_at").notNull().default(""),
  deliveredAt: text("delivered_at").notNull().default(""),
  failedAt: text("failed_at").notNull().default(""),
  lastError: text("last_error").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("public_plan_customer_email_intake_idx").on(table.intakeId),
  uniqueIndex("public_plan_customer_email_source_idx").on(table.sourceReference),
  uniqueIndex("public_plan_customer_email_idempotency_idx").on(table.idempotencyKey),
  uniqueIndex("public_plan_customer_email_provider_idx").on(table.provider, table.providerMessageId)
    .where(sql`${table.providerMessageId} <> ''`),
  index("public_plan_customer_email_status_idx").on(table.status, table.nextAttemptAt, table.createdAt),
  index("public_plan_customer_email_recipient_idx").on(table.recipientEmailHash, table.createdAt),
  check("public_plan_customer_email_status_check", sql`${table.status} IN ('pending', 'generating', 'sending', 'sent', 'delivered', 'failed', 'provider_failed', 'bounced', 'complained', 'suppressed', 'waiting_for_channel')`),
  check("public_plan_customer_email_attempts_check", sql`${table.attempts} >= 0`),
  check("public_plan_customer_email_attachment_size_check", sql`${table.attachmentSizeBytes} >= 0`),
  check("public_plan_customer_email_created_at_check", sql`datetime(${table.createdAt}) IS NOT NULL`),
  check("public_plan_customer_email_updated_at_check", sql`datetime(${table.updatedAt}) IS NOT NULL`),
]);

export const publicPlanCustomerEmailDeliveryEvents = sqliteTable("public_plan_customer_email_delivery_events", {
  id: text("id").primaryKey(),
  deliveryId: text("delivery_id").notNull(),
  providerEventKey: text("provider_event_key").notNull(),
  eventType: text("event_type").notNull(),
  providerStatus: text("provider_status").notNull().default(""),
  summary: text("summary").notNull(),
  occurredAt: text("occurred_at").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("public_plan_customer_email_events_provider_idx").on(table.providerEventKey),
  index("public_plan_customer_email_events_delivery_idx").on(table.deliveryId, table.occurredAt),
  check("public_plan_customer_email_events_occurred_at_check", sql`datetime(${table.occurredAt}) IS NOT NULL`),
  check("public_plan_customer_email_events_created_at_check", sql`datetime(${table.createdAt}) IS NOT NULL`),
]);

export const publicPlanCustomerEmailSuppressions = sqliteTable("public_plan_customer_email_suppressions", {
  emailHash: text("email_hash").primaryKey(),
  reason: text("reason").notNull(),
  provider: text("provider").notNull().default("resend"),
  providerStatus: text("provider_status").notNull(),
  providerMessageId: text("provider_message_id").notNull().default(""),
  suppressedAt: text("suppressed_at").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  check("public_plan_customer_email_suppressions_suppressed_at_check", sql`datetime(${table.suppressedAt}) IS NOT NULL`),
  check("public_plan_customer_email_suppressions_created_at_check", sql`datetime(${table.createdAt}) IS NOT NULL`),
  check("public_plan_customer_email_suppressions_updated_at_check", sql`datetime(${table.updatedAt}) IS NOT NULL`),
]);

export const publicPlanInternalRelayDeliveries = sqliteTable("public_plan_internal_relay_deliveries", {
  id: text("id").primaryKey(),
  intakeId: text("intake_id").notNull(),
  sourceReference: text("source_reference").notNull(),
  status: text("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: text("next_attempt_at").notNull().default(""),
  idempotencyKey: text("idempotency_key").notNull(),
  providerStatus: text("provider_status").notNull().default(""),
  lastAttemptAt: text("last_attempt_at").notNull().default(""),
  sentAt: text("sent_at").notNull().default(""),
  failedAt: text("failed_at").notNull().default(""),
  lastError: text("last_error").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("public_plan_internal_relay_intake_idx").on(table.intakeId),
  uniqueIndex("public_plan_internal_relay_source_idx").on(table.sourceReference),
  uniqueIndex("public_plan_internal_relay_idempotency_idx").on(table.idempotencyKey),
  index("public_plan_internal_relay_status_idx").on(table.status, table.nextAttemptAt, table.createdAt),
  check("public_plan_internal_relay_status_check", sql`${table.status} IN ('pending', 'sending', 'sent', 'failed', 'waiting_for_channel')`),
  check("public_plan_internal_relay_attempts_check", sql`${table.attempts} >= 0`),
  check("public_plan_internal_relay_created_at_check", sql`datetime(${table.createdAt}) IS NOT NULL`),
  check("public_plan_internal_relay_updated_at_check", sql`datetime(${table.updatedAt}) IS NOT NULL`),
]);

export const publicPlanInternalRelayDeliveryEvents = sqliteTable("public_plan_internal_relay_delivery_events", {
  id: text("id").primaryKey(),
  deliveryId: text("delivery_id").notNull(),
  eventKey: text("event_key").notNull(),
  eventType: text("event_type").notNull(),
  summary: text("summary").notNull(),
  occurredAt: text("occurred_at").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("public_plan_internal_relay_events_key_idx").on(table.eventKey),
  index("public_plan_internal_relay_events_delivery_idx").on(table.deliveryId, table.occurredAt),
  check("public_plan_internal_relay_events_occurred_at_check", sql`datetime(${table.occurredAt}) IS NOT NULL`),
  check("public_plan_internal_relay_events_created_at_check", sql`datetime(${table.createdAt}) IS NOT NULL`),
]);

export const customerOpportunityDispatchJobs = sqliteTable("customer_opportunity_dispatch_jobs", {
  id: text("id").primaryKey(),
  opportunityId: text("opportunity_id").notNull(),
  adminNotificationId: text("admin_notification_id").notNull(),
  status: text("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: text("next_attempt_at").notNull().default(""),
  claimedAt: text("claimed_at").notNull().default(""),
  completedAt: text("completed_at").notNull().default(""),
  failedAt: text("failed_at").notNull().default(""),
  lastError: text("last_error").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("customer_opportunity_dispatch_jobs_opportunity_idx").on(table.opportunityId),
  index("customer_opportunity_dispatch_jobs_status_idx").on(table.status, table.nextAttemptAt, table.createdAt),
]);

export const tradeOpportunityNotificationDeliveries = sqliteTable("trade_opportunity_notification_deliveries", {
  id: text("id").primaryKey(),
  matchId: text("match_id").notNull(),
  status: text("status").notNull().default("pending"),
  eligibilityReason: text("eligibility_reason").notNull().default(""),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: text("next_attempt_at").notNull().default(""),
  provider: text("provider").notNull().default("resend"),
  providerMessageId: text("provider_message_id").notNull().default(""),
  providerStatus: text("provider_status").notNull().default(""),
  recipientEmailHash: text("recipient_email_hash").notNull().default(""),
  idempotencyKey: text("idempotency_key").notNull().default(""),
  subject: text("subject").notNull().default(""),
  body: text("body").notNull().default(""),
  enqueuedAt: text("enqueued_at").notNull(),
  lastAttemptAt: text("last_attempt_at").notNull().default(""),
  sentAt: text("sent_at").notNull().default(""),
  deliveredAt: text("delivered_at").notNull().default(""),
  failedAt: text("failed_at").notNull().default(""),
  lastError: text("last_error").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_opportunity_notification_deliveries_match_idx").on(table.matchId),
  uniqueIndex("trade_opportunity_notification_deliveries_idempotency_idx")
    .on(table.idempotencyKey).where(sql`${table.idempotencyKey} <> ''`),
  uniqueIndex("trade_opportunity_notification_deliveries_provider_message_idx")
    .on(table.provider, table.providerMessageId).where(sql`${table.providerMessageId} <> ''`),
  index("trade_opportunity_notification_deliveries_status_idx").on(table.status, table.nextAttemptAt, table.enqueuedAt),
  index("trade_opportunity_notification_deliveries_recipient_idx").on(table.recipientEmailHash, table.createdAt),
]);

export const tradeOpportunityNotificationDeliveryEvents = sqliteTable("trade_opportunity_notification_delivery_events", {
  id: text("id").primaryKey(),
  deliveryId: text("delivery_id").notNull(),
  providerEventKey: text("provider_event_key").notNull(),
  eventType: text("event_type").notNull(),
  providerStatus: text("provider_status").notNull().default(""),
  summary: text("summary").notNull(),
  occurredAt: text("occurred_at").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("trade_opportunity_notification_delivery_events_provider_idx").on(table.providerEventKey),
  index("trade_opportunity_notification_delivery_events_delivery_idx").on(table.deliveryId, table.occurredAt),
]);

export const tradeOpportunityEmailSuppressions = sqliteTable("trade_opportunity_email_suppressions", {
  emailHash: text("email_hash").primaryKey(),
  reason: text("reason").notNull(),
  provider: text("provider").notNull().default("resend"),
  providerStatus: text("provider_status").notNull(),
  providerMessageId: text("provider_message_id").notNull().default(""),
  suppressedAt: text("suppressed_at").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("trade_opportunity_email_suppressions_time_idx").on(table.suppressedAt),
]);

export const tradeCrmCustomers = sqliteTable("trade_crm_customers", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  customerNumber: text("customer_number").notNull(),
  customerType: text("customer_type").notNull().default("residential"),
  firstName: text("first_name").notNull().default(""),
  lastName: text("last_name").notNull().default(""),
  businessName: text("business_name").notNull().default(""),
  businessNumber: text("business_number").notNull().default(""),
  email: text("email").notNull().default(""),
  phone: text("phone").notNull().default(""),
  addressLine1: text("address_line_1").notNull().default(""),
  addressLine2: text("address_line_2").notNull().default(""),
  suburb: text("suburb").notNull().default(""),
  addressState: text("address_state").notNull().default(""),
  postcode: text("postcode").notNull().default(""),
  tags: text("tags").notNull().default("[]"),
  privateNotes: text("private_notes").notNull().default(""),
  recordStatus: text("record_status").notNull().default("active"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_customers_owner_number_idx").on(table.firebaseUid, table.customerNumber),
  index("trade_crm_customers_owner_status_idx").on(table.firebaseUid, table.recordStatus, table.updatedAt),
  index("trade_crm_customers_owner_created_idx").on(table.firebaseUid, table.recordStatus, table.createdAt, table.id),
  index("trade_crm_customers_owner_name_idx").on(table.firebaseUid, table.lastName, table.businessName),
]);

export const tradeCrmEnquiries = sqliteTable("trade_crm_enquiries", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  sourceType: text("source_type").notNull().default("direct"),
  sourceReference: text("source_reference").notNull().default(""),
  externalRecordId: text("external_record_id").notNull().default(""),
  opportunityMatchId: text("opportunity_match_id").notNull().default(""),
  status: text("status").notNull().default("new"),
  customerId: text("customer_id").notNull().default(""),
  customerContactId: text("customer_contact_id").notNull().default(""),
  serviceSiteId: text("service_site_id").notNull().default(""),
  customerType: text("customer_type").notNull().default("residential"),
  firstName: text("first_name").notNull().default(""),
  lastName: text("last_name").notNull().default(""),
  businessName: text("business_name").notNull().default(""),
  businessNumber: text("business_number").notNull().default(""),
  email: text("email").notNull().default(""),
  phone: text("phone").notNull().default(""),
  addressLine1: text("address_line_1").notNull().default(""),
  addressLine2: text("address_line_2").notNull().default(""),
  suburb: text("suburb").notNull().default(""),
  addressState: text("address_state").notNull().default(""),
  postcode: text("postcode").notNull().default(""),
  serviceCategory: text("service_category").notNull().default("other"),
  serviceCategories: text("service_categories").notNull().default("[]"),
  description: text("description").notNull().default(""),
  urgency: text("urgency").notNull().default("standard"),
  preferredDate: text("preferred_date").notNull().default(""),
  serviceRegion: text("service_region").notNull().default(""),
  assignedLabel: text("assigned_label").notNull().default(""),
  nextFollowUpAt: text("next_follow_up_at").notNull().default(""),
  lostReason: text("lost_reason").notNull().default(""),
  protectedSource: integer("protected_source", { mode: "boolean" }).notNull().default(false),
  duplicateDecision: text("duplicate_decision").notNull().default("unchecked"),
  recordStatus: text("record_status").notNull().default("active"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_enquiries_owner_source_idx").on(table.firebaseUid, table.sourceType, table.sourceReference),
  index("trade_crm_enquiries_owner_status_idx").on(table.firebaseUid, table.recordStatus, table.status, table.updatedAt),
  index("trade_crm_enquiries_owner_external_idx").on(table.firebaseUid, table.externalRecordId),
  index("trade_crm_enquiries_customer_idx").on(table.firebaseUid, table.customerId, table.updatedAt),
]);

export const tradeCrmEnquiryMessages = sqliteTable("trade_crm_enquiry_messages", {
  id: text("id").primaryKey(),
  enquiryId: text("enquiry_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  channel: text("channel").notNull().default("note"),
  direction: text("direction").notNull().default("internal"),
  subject: text("subject").notNull().default(""),
  body: text("body").notNull(),
  occurredAt: text("occurred_at").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("trade_crm_enquiry_messages_owner_idx").on(table.firebaseUid, table.enquiryId, table.occurredAt),
]);

export const tradeCrmEnquiryAttachments = sqliteTable("trade_crm_enquiry_attachments", {
  id: text("id").primaryKey(),
  enquiryId: text("enquiry_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull().default("application/octet-stream"),
  sizeBytes: integer("size_bytes").notNull().default(0),
  objectKey: text("object_key").notNull().default(""),
  status: text("status").notNull().default("metadata_only"),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("trade_crm_enquiry_attachments_owner_idx").on(table.firebaseUid, table.enquiryId, table.createdAt),
]);

export const tradeCrmEnquiryEvents = sqliteTable("trade_crm_enquiry_events", {
  id: text("id").primaryKey(),
  enquiryId: text("enquiry_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  eventType: text("event_type").notNull(),
  summary: text("summary").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("trade_crm_enquiry_events_owner_idx").on(table.firebaseUid, table.enquiryId, table.createdAt),
]);

export const tradeCrmCustomerContacts = sqliteTable("trade_crm_customer_contacts", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  customerId: text("customer_id").notNull(),
  firstName: text("first_name").notNull().default(""),
  lastName: text("last_name").notNull().default(""),
  roleLabel: text("role_label").notNull().default(""),
  email: text("email").notNull().default(""),
  phone: text("phone").notNull().default(""),
  isPrimary: integer("is_primary").notNull().default(0),
  recordStatus: text("record_status").notNull().default("active"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("trade_crm_customer_contacts_owner_customer_idx").on(table.firebaseUid, table.customerId, table.recordStatus),
  index("trade_crm_customer_contacts_owner_email_idx").on(table.firebaseUid, table.email),
  index("trade_crm_customer_contacts_owner_phone_idx").on(table.firebaseUid, table.phone),
]);

export const tradeCrmServiceSites = sqliteTable("trade_crm_service_sites", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  customerId: text("customer_id").notNull(),
  siteLabel: text("site_label").notNull().default("Primary site"),
  addressLine1: text("address_line_1").notNull().default(""),
  addressLine2: text("address_line_2").notNull().default(""),
  suburb: text("suburb").notNull().default(""),
  addressState: text("address_state").notNull().default(""),
  postcode: text("postcode").notNull().default(""),
  addressEntryMode: text("address_entry_mode").notNull().default("manual_pending_review"),
  addressProvider: text("address_provider").notNull().default(""),
  addressProviderReference: text("address_provider_reference").notNull().default(""),
  addressFormatted: text("address_formatted").notNull().default(""),
  addressVerifiedAt: text("address_verified_at").notNull().default(""),
  accessInstructions: text("access_instructions").notNull().default(""),
  parkingInstructions: text("parking_instructions").notNull().default(""),
  hazardNotes: text("hazard_notes").notNull().default(""),
  isPrimary: integer("is_primary").notNull().default(0),
  recordStatus: text("record_status").notNull().default("active"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("trade_crm_service_sites_owner_customer_idx").on(table.firebaseUid, table.customerId, table.recordStatus),
  index("trade_crm_service_sites_owner_postcode_idx").on(table.firebaseUid, table.postcode),
  index("trade_crm_service_sites_address_verification_idx").on(table.firebaseUid, table.addressEntryMode, table.addressVerifiedAt),
]);

export const tradeCrmSiteContacts = sqliteTable("trade_crm_site_contacts", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  serviceSiteId: text("service_site_id").notNull(),
  customerContactId: text("customer_contact_id").notNull(),
  roleLabel: text("role_label").notNull().default("Service contact"),
  isPrimary: integer("is_primary").notNull().default(0),
  recordStatus: text("record_status").notNull().default("active"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_site_contacts_owner_site_contact_idx").on(table.firebaseUid, table.serviceSiteId, table.customerContactId),
  index("trade_crm_site_contacts_owner_contact_idx").on(table.firebaseUid, table.customerContactId, table.recordStatus),
]);

export const tradeCrmJobDetails = sqliteTable("trade_crm_job_details", {
  id: text("id").primaryKey(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  crmCustomerId: text("crm_customer_id").notNull().default(""),
  serviceSiteId: text("service_site_id").notNull().default(""),
  customerSource: text("customer_source").notNull().default("internal"),
  pipelineStage: text("pipeline_stage").notNull().default("enquiry"),
  buildingType: text("building_type").notNull().default("not_sure"),
  description: text("description").notNull().default(""),
  customerReference: text("customer_reference").notNull().default(""),
  nextAction: text("next_action").notNull().default(""),
  tags: text("tags").notNull().default("[]"),
  estimatedValueCents: integer("estimated_value_cents").notNull().default(0),
  quotedValueCents: integer("quoted_value_cents").notNull().default(0),
  invoicedValueCents: integer("invoiced_value_cents").notNull().default(0),
  paidValueCents: integer("paid_value_cents").notNull().default(0),
  quoteStatus: text("quote_status").notNull().default("not_started"),
  invoiceStatus: text("invoice_status").notNull().default("not_started"),
  paymentDueAt: text("payment_due_at").notNull().default(""),
  acceptedDisclosureSnapshot: text("accepted_disclosure_snapshot").notNull().default("{}"),
  acceptedDisclosureSha256: text("accepted_disclosure_sha256").notNull().default(""),
  acceptedDisclosureAt: text("accepted_disclosure_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_job_details_work_order_idx").on(table.workOrderId),
  index("trade_crm_job_details_owner_pipeline_idx").on(table.firebaseUid, table.pipelineStage, table.updatedAt),
  index("trade_crm_job_details_customer_idx").on(table.crmCustomerId, table.updatedAt),
  check("trade_crm_job_details_accepted_disclosure_snapshot_check", sql`json_valid(${table.acceptedDisclosureSnapshot}) AND json_type(${table.acceptedDisclosureSnapshot}) = 'object' AND length(${table.acceptedDisclosureSnapshot}) <= 65536`),
  check("trade_crm_job_details_accepted_disclosure_sha256_check", sql`${table.acceptedDisclosureSha256} = '' OR (length(${table.acceptedDisclosureSha256}) = 64 AND ${table.acceptedDisclosureSha256} = lower(${table.acceptedDisclosureSha256}) AND ${table.acceptedDisclosureSha256} NOT GLOB '*[^0-9a-f]*')`),
  check("trade_crm_job_details_accepted_disclosure_at_check", sql`${table.acceptedDisclosureAt} = '' OR datetime(${table.acceptedDisclosureAt}) IS NOT NULL`),
]);

export const tradePriceBookItems = sqliteTable("trade_price_book_items", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  itemCode: text("item_code").notNull(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  itemType: text("item_type").notNull(),
  category: text("category").notNull().default(""),
  unitLabel: text("unit_label").notNull().default("each"),
  solarPanelJson: text("solar_panel_json").notNull().default("null"),
  coverageM2PerUnitMilli: integer("coverage_m2_per_unit_milli"),
  supplierCostCentsExGst: integer("supplier_cost_cents_ex_gst").notNull().default(0),
  sellPriceCentsExGst: integer("sell_price_cents_ex_gst").notNull(),
  taxCode: text("tax_code").notNull().default("gst"),
  markupBasisPoints: integer("markup_basis_points").notNull().default(0),
  marginBasisPoints: integer("margin_basis_points").notNull().default(0),
  expectedDurationMinutes: integer("expected_duration_minutes").notNull().default(0),
  requiredSkill: text("required_skill").notNull().default(""),
  supplierName: text("supplier_name").notNull().default(""),
  supplierSku: text("supplier_sku").notNull().default(""),
  supplierProductId: text("supplier_product_id").notNull().default(""),
  recordStatus: text("record_status").notNull().default("active"),
  priceRevision: integer("price_revision").notNull().default(1),
  createdByUid: text("created_by_uid").notNull(),
  updatedByUid: text("updated_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_price_book_items_owner_code_idx").on(table.firebaseUid, table.itemCode),
  index("trade_price_book_items_owner_status_name_idx").on(table.firebaseUid, table.recordStatus, table.name),
  index("trade_price_book_items_owner_type_idx").on(table.firebaseUid, table.recordStatus, table.itemType, table.updatedAt),
  index("trade_price_book_items_supplier_product_idx").on(table.supplierProductId, table.recordStatus),
  check("trade_price_book_items_category_length", sql`length(${table.category}) <= 80`),
  check("trade_price_book_items_coverage_check", sql`${table.coverageM2PerUnitMilli} IS NULL OR ${table.coverageM2PerUnitMilli} BETWEEN 1 AND 999999000`),
]);

export const tradePriceBookPriceHistory = sqliteTable("trade_price_book_price_history", {
  id: text("id").primaryKey(),
  priceBookItemId: text("price_book_item_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  priceRevision: integer("price_revision").notNull(),
  supplierCostCentsExGst: integer("supplier_cost_cents_ex_gst").notNull(),
  sellPriceCentsExGst: integer("sell_price_cents_ex_gst").notNull(),
  taxCode: text("tax_code").notNull(),
  markupBasisPoints: integer("markup_basis_points").notNull(),
  marginBasisPoints: integer("margin_basis_points").notNull(),
  changeType: text("change_type").notNull(),
  changedByUid: text("changed_by_uid").notNull(),
  changedAt: text("changed_at").notNull(),
}, (table) => [
  uniqueIndex("trade_price_book_price_history_revision_idx").on(table.priceBookItemId, table.priceRevision),
  index("trade_price_book_price_history_owner_changed_idx").on(table.firebaseUid, table.changedAt),
]);

export const tradeJobPackets = sqliteTable("trade_job_packets", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  packetCode: text("packet_code").notNull(),
  name: text("name").notNull(),
  serviceCategory: text("service_category").notNull().default("other"),
  jobTemplateId: text("job_template_id").notNull().default(""),
  suggestedCrewSize: integer("suggested_crew_size").notNull().default(1),
  recordStatus: text("record_status").notNull().default("draft"),
  revision: integer("revision").notNull().default(1),
  createdByUid: text("created_by_uid").notNull(),
  updatedByUid: text("updated_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_job_packets_owner_code_idx").on(table.firebaseUid, table.packetCode),
  uniqueIndex("trade_job_packets_owner_name_idx").on(table.firebaseUid, table.name),
  index("trade_job_packets_owner_status_idx").on(table.firebaseUid, table.recordStatus, table.updatedAt),
]);

export const tradeJobPacketItems = sqliteTable("trade_job_packet_items", {
  id: text("id").primaryKey(),
  packetId: text("packet_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  position: integer("position").notNull(),
  priceBookItemId: text("price_book_item_id").notNull(),
  quantityMilli: integer("quantity_milli").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("trade_job_packet_items_position_idx").on(table.packetId, table.position),
  uniqueIndex("trade_job_packet_items_price_idx").on(table.packetId, table.priceBookItemId),
  index("trade_job_packet_items_owner_idx").on(table.firebaseUid, table.packetId),
]);

export const tradeJobPacketForms = sqliteTable("trade_job_packet_forms", {
  id: text("id").primaryKey(),
  packetId: text("packet_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  position: integer("position").notNull(),
  templateKey: text("template_key").notNull(),
  templateVersion: integer("template_version").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("trade_job_packet_forms_position_idx").on(table.packetId, table.position),
  uniqueIndex("trade_job_packet_forms_template_idx").on(table.packetId, table.templateKey, table.templateVersion),
  index("trade_job_packet_forms_owner_idx").on(table.firebaseUid, table.packetId),
]);

export const tradeCrmQuotes = sqliteTable("trade_crm_quotes", {
  id: text("id").primaryKey(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  crmCustomerId: text("crm_customer_id").notNull(),
  serviceSiteId: text("service_site_id").notNull(),
  quoteNumber: text("quote_number").notNull(),
  currentVersionNumber: integer("current_version_number").notNull().default(1),
  status: text("status").notNull().default("draft"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_quotes_owner_work_idx").on(table.firebaseUid, table.workOrderId),
  uniqueIndex("trade_crm_quotes_owner_number_idx").on(table.firebaseUid, table.quoteNumber),
  index("trade_crm_quotes_customer_idx").on(table.firebaseUid, table.crmCustomerId, table.updatedAt),
]);

export const tradeCrmQuoteVersions = sqliteTable("trade_crm_quote_versions", {
  productDocumentsJson: text("product_documents_json").notNull().default("[]"),
  equipmentJson: text("equipment_json").notNull().default(""),
  roofDesignId: text("roof_design_id").notNull().default(""),
  roofImageJson: text("roof_image_json").notNull().default(""),
  id: text("id").primaryKey(),
  quoteId: text("quote_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  versionNumber: integer("version_number").notNull(),
  status: text("status").notNull().default("draft"),
  acceptanceEmail: text("acceptance_email").notNull().default(""),
  subtotalCents: integer("subtotal_cents").notNull().default(0),
  taxCents: integer("tax_cents").notNull().default(0),
  totalCents: integer("total_cents").notNull().default(0),
  terms: text("terms").notNull().default(""),
  customerMessage: text("customer_message").notNull().default(""),
  documentSnapshotJson: text("document_snapshot_json").notNull().default(""),
  issuedPdfObjectKey: text("issued_pdf_object_key").notNull().default(""),
  issuedPdfSha256: text("issued_pdf_sha256").notNull().default(""),
  issuedPdfSizeBytes: integer("issued_pdf_size_bytes").notNull().default(0),
  validUntil: text("valid_until").notNull().default(""),
  consentStatement: text("consent_statement").notNull().default(""),
  issuedAt: text("issued_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_quote_versions_quote_version_idx").on(table.quoteId, table.versionNumber),
  index("trade_crm_quote_versions_owner_idx").on(table.firebaseUid, table.status, table.updatedAt),
  index("trade_crm_quote_versions_acceptance_email_idx").on(table.acceptanceEmail, table.status, table.issuedAt),
]);

export const tradeCrmQuoteItems = sqliteTable("trade_crm_quote_items", {
  id: text("id").primaryKey(),
  quoteVersionId: text("quote_version_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  position: integer("position").notNull(),
  lineType: text("line_type").notNull(),
  description: text("description").notNull(),
  quantityMilli: integer("quantity_milli").notNull(),
  unitPriceCents: integer("unit_price_cents").notNull(),
  taxCode: text("tax_code").notNull(),
  subtotalCents: integer("subtotal_cents").notNull(),
  taxCents: integer("tax_cents").notNull(),
  totalCents: integer("total_cents").notNull(),
  priceBookItemId: text("price_book_item_id").notNull().default(""),
  priceBookItemType: text("price_book_item_type").notNull().default(""),
  unitCostCentsExGst: integer("unit_cost_cents_ex_gst").notNull().default(0),
  markupBasisPoints: integer("markup_basis_points").notNull().default(0),
  marginBasisPoints: integer("margin_basis_points").notNull().default(0),
  jobPacketId: text("job_packet_id").notNull().default(""),
  jobPacketRevision: integer("job_packet_revision").notNull().default(0),
  jobPacketLineId: text("job_packet_line_id").notNull().default(""),
  sectionHeading: text("section_heading").notNull().default("Included work"),
  quoteChoiceId: text("quote_choice_id").notNull().default(""),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_quote_items_version_position_idx").on(table.quoteVersionId, table.position),
  index("trade_crm_quote_items_owner_idx").on(table.firebaseUid, table.quoteVersionId),
]);

export const tradeCrmQuoteExecutionSnapshots = sqliteTable("trade_crm_quote_execution_snapshots", {
  id: text("id").primaryKey(), quoteVersionId: text("quote_version_id").notNull(), firebaseUid: text("firebase_uid").notNull(),
  sourceKind: text("source_kind").notNull().default("manual_quote"), packetsJson: text("packets_json").notNull().default("[]"),
  solarStockJson: text("solar_stock_json").notNull().default(""),
  expectedDurationMinutes: integer("expected_duration_minutes").notNull().default(0), suggestedCrewSize: integer("suggested_crew_size").notNull().default(1),
  requiredCapabilitiesJson: text("required_capabilities_json").notNull().default("[]"), createdAt: text("created_at").notNull(),
}, (table) => [uniqueIndex("trade_crm_quote_execution_snapshots_version_idx").on(table.quoteVersionId), index("trade_crm_quote_execution_snapshots_owner_idx").on(table.firebaseUid, table.createdAt)]);

export const tradeCrmQuoteChoices = sqliteTable("trade_crm_quote_choices", {
  id: text("id").primaryKey(),
  quoteVersionId: text("quote_version_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  position: integer("position").notNull(),
  choiceKey: text("choice_key").notNull(),
  choiceKind: text("choice_kind").notNull(),
  groupKey: text("group_key").notNull(),
  name: text("name").notNull(),
  summary: text("summary").notNull().default(""),
  recommended: integer("recommended", { mode: "boolean" }).notNull().default(false),
  subtotalCents: integer("subtotal_cents").notNull().default(0),
  taxCents: integer("tax_cents").notNull().default(0),
  totalCents: integer("total_cents").notNull().default(0),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_quote_choices_version_key_idx").on(table.quoteVersionId, table.choiceKey),
  uniqueIndex("trade_crm_quote_choices_version_position_idx").on(table.quoteVersionId, table.position),
  index("trade_crm_quote_choices_owner_version_idx").on(table.firebaseUid, table.quoteVersionId),
]);

export const tradeCrmQuoteAcceptances = sqliteTable("trade_crm_quote_acceptances", {
  id: text("id").primaryKey(),
  quoteId: text("quote_id").notNull(),
  quoteVersionId: text("quote_version_id").notNull(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  crmCustomerId: text("crm_customer_id").notNull(),
  customerFirebaseUid: text("customer_firebase_uid").notNull(),
  actorEmail: text("actor_email").notNull(),
  actorEmailVerified: integer("actor_email_verified", { mode: "boolean" }).notNull().default(false),
  actorAuthTime: integer("actor_auth_time").notNull().default(0),
  actorSignInProvider: text("actor_sign_in_provider").notNull().default(""),
  decision: text("decision").notNull(),
  consentStatement: text("consent_statement").notNull(),
  selectedChoiceIdsJson: text("selected_choice_ids_json").notNull().default("[]"),
  selectedSubtotalCents: integer("selected_subtotal_cents").notNull().default(0),
  selectedTaxCents: integer("selected_tax_cents").notNull().default(0),
  selectedTotalCents: integer("selected_total_cents").notNull().default(0),
  selectionSummary: text("selection_summary").notNull().default(""),
  signerName: text("signer_name").notNull().default(""),
  actorType: text("actor_type").notNull().default("verified_account"),
  quoteLinkId: text("quote_link_id").notNull().default(""),
  tokenIssue: integer("token_issue").notNull().default(0),
  commercialReference: text("commercial_reference").notNull().default(""),
  currency: text("currency").notNull().default("AUD"),
  decisionRequestId: text("decision_request_id").notNull().default(""),
  decisionPayloadSha256: text("decision_payload_sha256").notNull().default(""),
  resultInvoiceId: text("result_invoice_id").notNull().default(""),
  invoiceCreationStatus: text("invoice_creation_status").notNull().default("not_applicable"),
  invoiceCreationErrorCode: text("invoice_creation_error_code").notNull().default(""),
  decidedAt: text("decided_at").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_quote_acceptances_version_idx").on(table.quoteVersionId),
  uniqueIndex("trade_crm_quote_acceptances_decision_request_idx")
    .on(table.quoteLinkId, table.tokenIssue, table.decisionRequestId)
    .where(sql`${table.decisionRequestId} <> ''`),
  index("trade_crm_quote_acceptances_owner_idx").on(table.firebaseUid, table.workOrderId, table.decidedAt),
  index("trade_crm_quote_acceptances_customer_idx").on(table.customerFirebaseUid, table.decidedAt),
]);

export const tradeCrmCommercialHandovers = sqliteTable("trade_crm_commercial_handovers", {
  id: text("id").primaryKey(),
  acceptanceId: text("acceptance_id").notNull(),
  quoteId: text("quote_id").notNull(),
  quoteVersionId: text("quote_version_id").notNull(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  crmCustomerId: text("crm_customer_id").notNull(),
  commercialReference: text("commercial_reference").notNull(),
  currency: text("currency").notNull().default("AUD"),
  scopeSnapshotJson: text("scope_snapshot_json").notNull().default("[]"),
  termsSnapshot: text("terms_snapshot").notNull().default(""),
  subtotalCents: integer("subtotal_cents").notNull(),
  taxCents: integer("tax_cents").notNull(),
  totalCents: integer("total_cents").notNull(),
  depositKind: text("deposit_kind").notNull().default("percentage"),
  depositBasisPoints: integer("deposit_basis_points").notNull().default(1000),
  depositFixedCents: integer("deposit_fixed_cents").notNull().default(0),
  depositAmountCents: integer("deposit_amount_cents").notNull().default(0),
  status: text("status").notNull().default("accepted"),
  acceptedAt: text("accepted_at").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_commercial_handovers_acceptance_idx").on(table.acceptanceId),
  uniqueIndex("trade_crm_commercial_handovers_reference_idx").on(table.firebaseUid, table.commercialReference),
  index("trade_crm_commercial_handovers_work_idx").on(table.firebaseUid, table.workOrderId, table.acceptedAt),
]);

export const tradeCrmAcceptedInvoices = sqliteTable("trade_crm_accepted_invoices", {
  id: text("id").primaryKey(),
  acceptanceId: text("acceptance_id").notNull(),
  commercialHandoffId: text("commercial_handoff_id").notNull(),
  quoteId: text("quote_id").notNull(),
  quoteVersionId: text("quote_version_id").notNull(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  crmCustomerId: text("crm_customer_id").notNull(),
  invoiceNumber: text("invoice_number").notNull(),
  currency: text("currency").notNull().default("AUD"),
  documentLabel: text("document_label").notNull().default("Invoice"),
  sourceSnapshotSha256: text("source_snapshot_sha256").notNull(),
  documentSnapshotJson: text("document_snapshot_json").notNull(),
  subtotalCents: integer("subtotal_cents").notNull(),
  taxCents: integer("tax_cents").notNull(),
  totalCents: integer("total_cents").notNull(),
  dueAt: text("due_at").notNull(),
  status: text("status").notNull().default("issued"),
  issueBlockerCode: text("issue_blocker_code").notNull().default(""),
  paymentSnapshotJson: text("payment_snapshot_json").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_accepted_invoices_acceptance_idx").on(table.acceptanceId),
  uniqueIndex("trade_crm_accepted_invoices_handoff_idx").on(table.commercialHandoffId),
  uniqueIndex("trade_crm_accepted_invoices_quote_version_idx").on(table.quoteVersionId),
  uniqueIndex("trade_crm_accepted_invoices_owner_number_idx").on(table.firebaseUid, table.invoiceNumber),
  uniqueIndex("trade_crm_accepted_invoices_owner_job_unique_idx").on(table.firebaseUid, table.workOrderId),
  index("trade_crm_accepted_invoices_owner_job_idx").on(table.firebaseUid, table.workOrderId, table.updatedAt),
  check("trade_crm_accepted_invoices_identity_check", sql`trim(${table.id}) <> '' AND trim(${table.acceptanceId}) <> '' AND trim(${table.commercialHandoffId}) <> '' AND trim(${table.quoteId}) <> '' AND trim(${table.quoteVersionId}) <> '' AND trim(${table.workOrderId}) <> '' AND trim(${table.firebaseUid}) <> '' AND trim(${table.crmCustomerId}) <> '' AND trim(${table.invoiceNumber}) <> ''`),
  check("trade_crm_accepted_invoices_currency_check", sql`${table.currency} = 'AUD'`),
  check("trade_crm_accepted_invoices_label_check", sql`${table.documentLabel} IN ('Invoice', 'Tax Invoice')`),
  check("trade_crm_accepted_invoices_hash_check", sql`length(${table.sourceSnapshotSha256}) = 64 AND ${table.sourceSnapshotSha256} = lower(${table.sourceSnapshotSha256}) AND ${table.sourceSnapshotSha256} NOT GLOB '*[^0-9a-f]*'`),
  check("trade_crm_accepted_invoices_document_check", sql`json_valid(${table.documentSnapshotJson}) AND json_type(${table.documentSnapshotJson}) = 'object' AND json_extract(${table.documentSnapshotJson}, '$.schemaVersion') = 'trade-accepted-invoice-v1' AND json_extract(${table.documentSnapshotJson}, '$.invoice.id') = ${table.id} AND json_extract(${table.documentSnapshotJson}, '$.invoice.number') = ${table.invoiceNumber} AND json_extract(${table.documentSnapshotJson}, '$.invoice.documentLabel') = ${table.documentLabel} AND json_extract(${table.documentSnapshotJson}, '$.invoice.currency') = ${table.currency} AND json_extract(${table.documentSnapshotJson}, '$.invoice.dueAt') = ${table.dueAt} AND json_extract(${table.documentSnapshotJson}, '$.source.snapshotSha256') = ${table.sourceSnapshotSha256} AND json_extract(${table.documentSnapshotJson}, '$.totals.subtotalCents') = ${table.subtotalCents} AND json_extract(${table.documentSnapshotJson}, '$.totals.taxCents') = ${table.taxCents} AND json_extract(${table.documentSnapshotJson}, '$.totals.totalCents') = ${table.totalCents}`),
  check("trade_crm_accepted_invoices_payment_check", sql`json_valid(${table.paymentSnapshotJson}) AND json_type(${table.paymentSnapshotJson}) = 'object' AND json(${table.paymentSnapshotJson}) = json(json_extract(${table.documentSnapshotJson}, '$.payment')) AND ((json_extract(${table.paymentSnapshotJson}, '$.available') = 0 AND json_extract(${table.paymentSnapshotJson}, '$.method') = 'unavailable') OR (${table.status} = 'issued' AND json_extract(${table.paymentSnapshotJson}, '$.available') = 1 AND json_extract(${table.paymentSnapshotJson}, '$.method') = 'bank_transfer' AND trim(coalesce(json_extract(${table.paymentSnapshotJson}, '$.accountName'), '')) <> '' AND trim(coalesce(json_extract(${table.paymentSnapshotJson}, '$.bsb'), '')) <> '' AND trim(coalesce(json_extract(${table.paymentSnapshotJson}, '$.accountNumber'), '')) <> ''))`),
  check("trade_crm_accepted_invoices_totals_check", sql`${table.subtotalCents} BETWEEN -100000000 AND 100000000 AND ${table.taxCents} BETWEEN -100000000 AND 100000000 AND ${table.totalCents} BETWEEN 1 AND 100000000 AND ${table.subtotalCents} + ${table.taxCents} = ${table.totalCents}`),
  check("trade_crm_accepted_invoices_status_check", sql`(${table.status} = 'issued' AND ${table.issueBlockerCode} = '') OR (${table.status} = 'attention_required' AND trim(${table.issueBlockerCode}) <> '')`),
  check("trade_crm_accepted_invoices_due_check", sql`length(${table.dueAt}) = 10 AND date(${table.dueAt}) = ${table.dueAt}`),
  check("trade_crm_accepted_invoices_time_check", sql`datetime(${table.createdAt}) IS NOT NULL AND datetime(${table.updatedAt}) IS NOT NULL`),
]);

export const tradeStockItems = sqliteTable("trade_stock_items", {
  itemId: text("item_id").primaryKey().notNull(), firebaseUid: text("firebase_uid").notNull(),
  tracked: integer("tracked", { mode: "boolean" }).notNull().default(true), onHandMilli: integer("on_hand_milli").notNull().default(0),
  lowStockMilli: integer("low_stock_milli").notNull().default(0), revision: integer("revision").notNull().default(1), updatedAt: text("updated_at").notNull(),
}, (table) => [index("trade_stock_items_owner_idx").on(table.firebaseUid, table.tracked),
  check("trade_stock_items_bounds", sql`${table.tracked} IN (0,1) AND ${table.onHandMilli} BETWEEN 0 AND 1000000000 AND ${table.lowStockMilli} BETWEEN 0 AND 1000000000 AND ${table.revision}>0`)]);

export const tradeStockReservations = sqliteTable("trade_stock_reservations", {
  requirementId: text("requirement_id").primaryKey().notNull(), itemId: text("item_id").notNull(), firebaseUid: text("firebase_uid").notNull(),
  workOrderId: text("work_order_id").notNull(), quantityMilli: integer("quantity_milli").notNull(), updatedAt: text("updated_at").notNull(),
}, (table) => [index("trade_stock_reservations_item_idx").on(table.firebaseUid, table.itemId), check("trade_stock_reservations_quantity", sql`${table.quantityMilli} BETWEEN 0 AND 1000000000`)]);

export const tradeStockOperations = sqliteTable("trade_stock_operations", {
  id: text("id").primaryKey().notNull(), firebaseUid: text("firebase_uid").notNull(), operationId: text("operation_id").notNull(), itemId: text("item_id").notNull(),
  action: text("action").notNull(), payloadJson: text("payload_json").notNull(), expectedRevision: integer("expected_revision").notNull(), actorUid: text("actor_uid").notNull(), createdAt: text("created_at").notNull(),
}, (table) => [uniqueIndex("trade_stock_operations_replay_idx").on(table.firebaseUid, table.operationId),
  check("trade_stock_operations_valid", sql`${table.action} IN ('enable','configure','receive','count','disable','reserve','release') AND json_valid(${table.payloadJson}) AND ${table.expectedRevision}>=0`)]);

export const tradeStockMovements = sqliteTable("trade_stock_movements", {
  id: text("id").primaryKey().notNull(), itemId: text("item_id").notNull(), firebaseUid: text("firebase_uid").notNull(), action: text("action").notNull(),
  quantityMilli: integer("quantity_milli").notNull(), changeMilli: integer("change_milli").notNull(), onHandMilli: integer("on_hand_milli").notNull(),
  workOrderId: text("work_order_id").notNull().default(""), requirementId: text("requirement_id").notNull().default(""), note: text("note").notNull().default(""),
  actorUid: text("actor_uid").notNull(), createdAt: text("created_at").notNull(),
}, (table) => [index("trade_stock_movements_item_idx").on(table.firebaseUid, table.itemId, table.createdAt),
  check("trade_stock_movements_valid", sql`${table.action} IN ('enable','configure','receive','count','disable','reserve','release','use','return') AND ${table.onHandMilli} BETWEEN 0 AND 1000000000`)]);

export const tradeStockActualIssues = sqliteTable("trade_stock_actual_issues", {
  requirementId: text("requirement_id").primaryKey().notNull(), itemId: text("item_id").notNull(), firebaseUid: text("firebase_uid").notNull(), workOrderId: text("work_order_id").notNull(),
  baselineMilli: integer("baseline_milli").notNull(), issuedMilli: integer("issued_milli").notNull(), note: text("note").notNull().default(""), actorUid: text("actor_uid").notNull(), updatedAt: text("updated_at").notNull(),
}, (table) => [index("trade_stock_actual_issues_item_idx").on(table.firebaseUid, table.itemId), check("trade_stock_actual_issues_quantity", sql`${table.baselineMilli} BETWEEN 0 AND 1000000000 AND ${table.issuedMilli} BETWEEN 0 AND 1000000000`)]);

export const tradeCrmJobPlans = sqliteTable("trade_crm_job_plans", {
  id: text("id").primaryKey(),
  commercialHandoffId: text("commercial_handoff_id").notNull(),
  quoteVersionId: text("quote_version_id").notNull(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  commercialReference: text("commercial_reference").notNull(),
  sourceKind: text("source_kind").notNull().default("manual_quote"),
  status: text("status").notNull().default("planning"),
  acceptedSubtotalCents: integer("accepted_subtotal_cents").notNull(),
  acceptedTaxCents: integer("accepted_tax_cents").notNull(),
  acceptedTotalCents: integer("accepted_total_cents").notNull(),
  budgetCostCents: integer("budget_cost_cents").notNull().default(0),
  budgetMarginCents: integer("budget_margin_cents").notNull().default(0),
  expectedDurationMinutes: integer("expected_duration_minutes").notNull().default(0),
  suggestedCrewSize: integer("suggested_crew_size").notNull().default(1),
  depositRequirement: text("deposit_requirement").notNull().default("optional"),
  readyAt: text("ready_at").notNull().default(""),
  completedAt: text("completed_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_job_plans_handoff_idx").on(table.commercialHandoffId),
  index("trade_crm_job_plans_work_idx").on(table.firebaseUid, table.workOrderId, table.updatedAt),
]);

export const tradeCrmJobPlanPhases = sqliteTable("trade_crm_job_plan_phases", {
  id: text("id").primaryKey(),
  jobPlanId: text("job_plan_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  position: integer("position").notNull(),
  title: text("title").notNull(),
  customerDescription: text("customer_description").notNull(),
  sourcePacketId: text("source_packet_id").notNull().default(""),
  sourcePacketRevision: integer("source_packet_revision").notNull().default(0),
  expectedDurationMinutes: integer("expected_duration_minutes").notNull().default(0),
  status: text("status").notNull().default("pending"), completedAt: text("completed_at").notNull().default(""),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull().default(""),
}, (table) => [
  uniqueIndex("trade_crm_job_plan_phases_position_idx").on(table.jobPlanId, table.position),
  index("trade_crm_job_plan_phases_owner_idx").on(table.firebaseUid, table.jobPlanId),
]);

export const tradeCrmJobPlanRequirements = sqliteTable("trade_crm_job_plan_requirements", {
  id: text("id").primaryKey(),
  jobPlanId: text("job_plan_id").notNull(),
  jobPlanPhaseId: text("job_plan_phase_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  position: integer("position").notNull(),
  requirementType: text("requirement_type").notNull(),
  sourceId: text("source_id").notNull().default(""),
  description: text("description").notNull(),
  quantityMilli: integer("quantity_milli").notNull().default(1000),
  unitCostCents: integer("unit_cost_cents").notNull().default(0),
  totalCostCents: integer("total_cost_cents").notNull().default(0),
  expectedDurationMinutes: integer("expected_duration_minutes").notNull().default(0),
  requiredCapability: text("required_capability").notNull().default(""),
  status: text("status").notNull().default("required"),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_job_plan_requirements_position_idx").on(table.jobPlanId, table.position),
  index("trade_crm_job_plan_requirements_owner_idx").on(table.firebaseUid, table.jobPlanId, table.requirementType),
]);

export const tradeCrmJobActuals = sqliteTable("trade_crm_job_actuals", {
  id: text("id").primaryKey(), jobPlanId: text("job_plan_id").notNull(), jobPlanPhaseId: text("job_plan_phase_id").notNull(),
  jobPlanRequirementId: text("job_plan_requirement_id").notNull(), workOrderId: text("work_order_id").notNull(), firebaseUid: text("firebase_uid").notNull(),
  actualType: text("actual_type").notNull(), quantityMilli: integer("quantity_milli").notNull().default(0), durationMinutes: integer("duration_minutes").notNull().default(0),
  totalCostCents: integer("total_cost_cents").notNull().default(0), note: text("note").notNull().default(""), recordedByUid: text("recorded_by_uid").notNull(),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (table) => [uniqueIndex("trade_crm_job_actuals_requirement_idx").on(table.jobPlanRequirementId), index("trade_crm_job_actuals_work_idx").on(table.firebaseUid, table.workOrderId, table.updatedAt), index("trade_crm_job_actuals_plan_idx").on(table.jobPlanId, table.actualType)]);

export const tradeCrmQuoteLinks = sqliteTable("trade_crm_quote_links", {
  id: text("id").primaryKey(), quoteId: text("quote_id").notNull(), quoteVersionId: text("quote_version_id").notNull(),
  workOrderId: text("work_order_id").notNull(), firebaseUid: text("firebase_uid").notNull(), crmCustomerId: text("crm_customer_id").notNull(),
  tokenHash: text("token_hash").notNull(), encryptedToken: text("encrypted_token").notNull().default(""), tokenIssue: integer("token_issue").notNull().default(1),
  status: text("status").notNull().default("active"), expiresAt: text("expires_at").notNull(), revokedAt: text("revoked_at").notNull().default(""),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (table) => [uniqueIndex("trade_crm_quote_links_version_idx").on(table.quoteVersionId), index("trade_crm_quote_links_owner_idx").on(table.firebaseUid, table.workOrderId, table.updatedAt), index("trade_crm_quote_links_expiry_idx").on(table.status, table.expiresAt)]);

export const tradeCrmQuoteEvents = sqliteTable("trade_crm_quote_events", {
  id: text("id").primaryKey(), quoteLinkId: text("quote_link_id").notNull().default(""), quoteId: text("quote_id").notNull(), quoteVersionId: text("quote_version_id").notNull(),
  workOrderId: text("work_order_id").notNull(), firebaseUid: text("firebase_uid").notNull(), eventType: text("event_type").notNull(), actorType: text("actor_type").notNull().default("system"),
  summary: text("summary").notNull().default(""), evidenceKey: text("evidence_key").notNull(), occurredAt: text("occurred_at").notNull(),
}, (table) => [uniqueIndex("trade_crm_quote_events_evidence_idx").on(table.evidenceKey), index("trade_crm_quote_events_version_idx").on(table.quoteVersionId, table.occurredAt), index("trade_crm_quote_events_owner_idx").on(table.firebaseUid, table.workOrderId, table.occurredAt)]);

export const tradeCrmQuoteQuestions = sqliteTable("trade_crm_quote_questions", {
  id: text("id").primaryKey(), quoteLinkId: text("quote_link_id").notNull(), quoteId: text("quote_id").notNull(), quoteVersionId: text("quote_version_id").notNull(),
  workOrderId: text("work_order_id").notNull(), firebaseUid: text("firebase_uid").notNull(), question: text("question").notNull(), answer: text("answer").notNull().default(""),
  status: text("status").notNull().default("open"), askedAt: text("asked_at").notNull(), answeredAt: text("answered_at").notNull().default(""), answeredByUid: text("answered_by_uid").notNull().default(""),
}, (table) => [index("trade_crm_quote_questions_version_idx").on(table.quoteVersionId, table.askedAt), index("trade_crm_quote_questions_owner_idx").on(table.firebaseUid, table.status, table.askedAt)]);

export const tradeCrmQuoteDeliveries = sqliteTable("trade_crm_quote_deliveries", {
  id: text("id").primaryKey(), quoteLinkId: text("quote_link_id").notNull(), quoteVersionId: text("quote_version_id").notNull(), workOrderId: text("work_order_id").notNull(), firebaseUid: text("firebase_uid").notNull(), crmCustomerId: text("crm_customer_id").notNull(),
  channel: text("channel").notNull(), provider: text("provider").notNull(), status: text("status").notNull().default("queued"), recipientPreview: text("recipient_preview").notNull().default(""),
  consentBasis: text("consent_basis").notNull().default(""), idempotencyKey: text("idempotency_key").notNull(), providerMessageId: text("provider_message_id").notNull().default(""), providerStatus: text("provider_status").notNull().default(""),
  attempts: integer("attempts").notNull().default(0), lastError: text("last_error").notNull().default(""), sentAt: text("sent_at").notNull().default(""), deliveredAt: text("delivered_at").notNull().default(""),
  recipientRole: text("recipient_role").notNull().default("acceptance"), subjectSnapshot: text("subject_snapshot").notNull().default(""),
  emailContentSha256: text("email_content_sha256").notNull().default(""), attachmentFilename: text("attachment_filename").notNull().default(""),
  attachmentSha256: text("attachment_sha256").notNull().default(""),
  emailRendererRevision: integer("email_renderer_revision").notNull().default(1),
  recipientEmailSha256: text("recipient_email_sha256").notNull().default(""), providerIdempotencyKey: text("provider_idempotency_key").notNull().default(""),
  publicOrigin: text("public_origin").notNull().default(""),
  queuedAt: text("queued_at").notNull().default(""), nextAttemptAt: text("next_attempt_at").notNull().default(""),
  lastAttemptAt: text("last_attempt_at").notNull().default(""), leaseExpiresAt: text("lease_expires_at").notNull().default(""),
  failureCode: text("failure_code").notNull().default(""),
  retryOfDeliveryId: text("retry_of_delivery_id").notNull().default(""),
  deliveryGeneration: integer("delivery_generation").notNull().default(1),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_quote_deliveries_idempotency_idx").on(table.idempotencyKey),
  index("trade_crm_quote_deliveries_version_idx").on(table.quoteVersionId, table.createdAt),
  index("trade_crm_quote_deliveries_outbox_idx").on(table.status, table.nextAttemptAt, table.createdAt),
  uniqueIndex("trade_crm_quote_deliveries_retry_generation_idx").on(table.retryOfDeliveryId, table.deliveryGeneration)
    .where(sql`${table.retryOfDeliveryId} <> ''`),
]);

export const tradeIssuedDocumentCleanup = sqliteTable("trade_issued_document_cleanup", {
  objectKey: text("object_key").primaryKey(),
  documentKind: text("document_kind").notNull(),
  documentId: text("document_id").notNull(),
  revision: integer("revision").notNull(),
  sha256: text("sha256").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  status: text("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: text("next_attempt_at").notNull(),
  lastError: text("last_error").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("trade_issued_document_cleanup_due_idx").on(table.status, table.nextAttemptAt),
  check("trade_issued_document_cleanup_object_key_check", sql`length(${table.objectKey}) BETWEEN 1 AND 512 AND ${table.objectKey} NOT GLOB '*[^A-Za-z0-9._/-]*'`),
  check("trade_issued_document_cleanup_kind_check", sql`${table.documentKind} IN ('quote', 'invoice')`),
  check("trade_issued_document_cleanup_document_id_check", sql`length(${table.documentId}) BETWEEN 1 AND 180 AND ${table.documentId} NOT GLOB '*[^A-Za-z0-9._-]*'`),
  check("trade_issued_document_cleanup_revision_check", sql`${table.revision} > 0`),
  check("trade_issued_document_cleanup_sha256_check", sql`length(${table.sha256}) = 64 AND ${table.sha256} = lower(${table.sha256}) AND ${table.sha256} NOT GLOB '*[^0-9a-f]*'`),
  check("trade_issued_document_cleanup_size_check", sql`${table.sizeBytes} >= 5 AND ${table.sizeBytes} <= 12582912`),
  check("trade_issued_document_cleanup_status_check", sql`${table.status} IN ('staged', 'pending')`),
  check("trade_issued_document_cleanup_attempts_check", sql`${table.attempts} >= 0`),
  check("trade_issued_document_cleanup_next_attempt_check", sql`datetime(${table.nextAttemptAt}) IS NOT NULL`),
  check("trade_issued_document_cleanup_created_check", sql`datetime(${table.createdAt}) IS NOT NULL`),
  check("trade_issued_document_cleanup_updated_check", sql`datetime(${table.updatedAt}) IS NOT NULL`),
]);

export const tradeCrmAppointments = sqliteTable("trade_crm_appointments", {
  id: text("id").primaryKey(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  appointmentType: text("appointment_type").notNull().default("site_visit"),
  title: text("title").notNull(),
  startsAt: text("starts_at").notNull(),
  endsAt: text("ends_at").notNull().default(""),
  assigneeMemberId: text("assignee_member_id").notNull().default(""),
  assigneeLabel: text("assignee_label").notNull().default(""),
  status: text("status").notNull().default("scheduled"),
  travelStartedAt: text("travel_started_at").notNull().default(""),
  arrivedAt: text("arrived_at").notNull().default(""),
  workStartedAt: text("work_started_at").notNull().default(""),
  completedAt: text("completed_at").notNull().default(""),
  lastTransitionByUid: text("last_transition_by_uid").notNull().default(""),
  notes: text("notes").notNull().default(""),
  revision: integer("revision").notNull().default(1),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("trade_crm_appointments_owner_start_idx").on(table.firebaseUid, table.status, table.startsAt),
  index("trade_crm_appointments_work_order_idx").on(table.workOrderId, table.startsAt),
  index("trade_crm_appointments_assignee_start_idx").on(table.firebaseUid, table.assigneeMemberId, table.status, table.startsAt),
  index("trade_crm_appointments_register_latest_idx").on(table.workOrderId, table.firebaseUid, table.startsAt, table.id),
]);

export const tradeCrmAppointmentRevisions = sqliteTable("trade_crm_appointment_revisions", {
  id: text("id").primaryKey(),
  appointmentId: text("appointment_id").notNull(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  revision: integer("revision").notNull(),
  startsAt: text("starts_at").notNull(),
  endsAt: text("ends_at").notNull().default(""),
  assigneeMemberId: text("assignee_member_id").notNull().default(""),
  assigneeLabel: text("assignee_label").notNull().default(""),
  changeSource: text("change_source").notNull(),
  sourceReference: text("source_reference").notNull().default(""),
  changedByUid: text("changed_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_appointment_revisions_item_revision_idx").on(table.appointmentId, table.revision),
  index("trade_crm_appointment_revisions_owner_idx").on(table.firebaseUid, table.appointmentId, table.createdAt),
]);

export const tradeCrmAppointmentRescheduleRequests = sqliteTable("trade_crm_appointment_reschedule_requests", {
  id: text("id").primaryKey(),
  appointmentId: text("appointment_id").notNull(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  crmCustomerId: text("crm_customer_id").notNull(),
  customerFirebaseUid: text("customer_firebase_uid").notNull(),
  actorEmail: text("actor_email").notNull(),
  status: text("status").notNull().default("pending"),
  activeKey: text("active_key").notNull().default(""),
  preferredWindows: text("preferred_windows").notNull().default("[]"),
  reason: text("reason").notNull().default(""),
  accessNotes: text("access_notes").notNull().default(""),
  requestedAppointmentRevision: integer("requested_appointment_revision").notNull(),
  originalStartsAt: text("original_starts_at").notNull(),
  originalEndsAt: text("original_ends_at").notNull().default(""),
  originalAssigneeMemberId: text("original_assignee_member_id").notNull().default(""),
  originalAssigneeLabel: text("original_assignee_label").notNull().default(""),
  proposedStartsAt: text("proposed_starts_at").notNull().default(""),
  proposedEndsAt: text("proposed_ends_at").notNull().default(""),
  proposedAssigneeMemberId: text("proposed_assignee_member_id").notNull().default(""),
  proposedAssigneeLabel: text("proposed_assignee_label").notNull().default(""),
  decisionNote: text("decision_note").notNull().default(""),
  revision: integer("revision").notNull().default(1),
  requestedAt: text("requested_at").notNull(),
  decidedByUid: text("decided_by_uid").notNull().default(""),
  decidedAt: text("decided_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_appointment_reschedule_active_idx").on(table.appointmentId, table.activeKey),
  index("trade_crm_appointment_reschedule_owner_idx").on(table.firebaseUid, table.status, table.updatedAt),
  index("trade_crm_appointment_reschedule_customer_idx").on(table.customerFirebaseUid, table.updatedAt),
]);

export const tradeCrmAppointmentRescheduleEvents = sqliteTable("trade_crm_appointment_reschedule_events", {
  id: text("id").primaryKey(),
  requestId: text("request_id").notNull(),
  appointmentId: text("appointment_id").notNull(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  actorType: text("actor_type").notNull(),
  actorUid: text("actor_uid").notNull(),
  eventType: text("event_type").notNull(),
  requestRevision: integer("request_revision").notNull(),
  fromStartsAt: text("from_starts_at").notNull().default(""),
  fromEndsAt: text("from_ends_at").notNull().default(""),
  toStartsAt: text("to_starts_at").notNull().default(""),
  toEndsAt: text("to_ends_at").notNull().default(""),
  summary: text("summary").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("trade_crm_appointment_reschedule_events_request_idx").on(table.requestId, table.createdAt),
  index("trade_crm_appointment_reschedule_events_owner_idx").on(table.firebaseUid, table.createdAt),
]);

export const tradeCrmJobTemplates = sqliteTable("trade_crm_job_templates", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  name: text("name").notNull(),
  title: text("title").notNull().default(""),
  serviceCategory: text("service_category").notNull().default("other"),
  priority: text("priority").notNull().default("standard"),
  description: text("description").notNull().default(""),
  taskTitles: text("task_titles").notNull().default("[]"),
  recordStatus: text("record_status").notNull().default("active"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("trade_crm_job_templates_owner_idx").on(table.firebaseUid, table.recordStatus, table.updatedAt),
  uniqueIndex("trade_crm_job_templates_owner_name_idx").on(table.firebaseUid, table.name),
]);

export const tradeDataImportBatches = sqliteTable("trade_data_import_batches", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  partnerType: text("partner_type").notNull(),
  importType: text("import_type").notNull(),
  fileName: text("file_name").notNull(),
  fileSizeBytes: integer("file_size_bytes").notNull().default(0),
  rowCount: integer("row_count").notNull().default(0),
  readyCount: integer("ready_count").notNull().default(0),
  warningCount: integer("warning_count").notNull().default(0),
  duplicateCount: integer("duplicate_count").notNull().default(0),
  errorCount: integer("error_count").notNull().default(0),
  importedCount: integer("imported_count").notNull().default(0),
  skippedCount: integer("skipped_count").notNull().default(0),
  failedCount: integer("failed_count").notNull().default(0),
  status: text("status").notNull().default("preview"),
  committedAt: text("committed_at").notNull().default(""),
  rollbackUntil: text("rollback_until").notNull().default(""),
  rolledBackAt: text("rolled_back_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("trade_data_import_batches_owner_idx").on(table.firebaseUid, table.createdAt),
  index("trade_data_import_batches_status_idx").on(table.firebaseUid, table.status, table.updatedAt),
]);

export const tradeDataImportRows = sqliteTable("trade_data_import_rows", {
  id: text("id").primaryKey(),
  batchId: text("batch_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  rowNumber: integer("row_number").notNull(),
  rowKey: text("row_key").notNull().default(""),
  normalizedData: text("normalized_data").notNull(),
  validationStatus: text("validation_status").notNull(),
  issues: text("issues").notNull().default("[]"),
  resolution: text("resolution").notNull().default("import"),
  resultStatus: text("result_status").notNull().default("pending"),
  targetEntityType: text("target_entity_type").notNull().default(""),
  targetEntityId: text("target_entity_id").notNull().default(""),
  error: text("error").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_data_import_rows_batch_row_idx").on(table.batchId, table.rowNumber),
  index("trade_data_import_rows_batch_status_idx").on(table.batchId, table.validationStatus, table.resultStatus),
  index("trade_data_import_rows_target_idx").on(table.firebaseUid, table.targetEntityType, table.targetEntityId),
]);

export const tradeJobFormRemovals = sqliteTable("trade_job_form_removals", {
  ownerUid: text("owner_uid").notNull(),
  workOrderId: text("work_order_id").notNull(),
  formKey: text("form_key").notNull(),
  actorUid: text("actor_uid").notNull(),
  removedAt: text("removed_at").notNull(),
}, (table) => [primaryKey({ columns: [table.ownerUid, table.workOrderId, table.formKey] })]);

export const tradeJobFormRevisions = sqliteTable("trade_job_form_revisions", {
  ownerUid: text("owner_uid").notNull(),
  workOrderId: text("work_order_id").notNull(),
  formId: text("form_id").notNull(),
  revision: integer("revision").notNull(),
  answers: text("answers").notNull(),
  actorUid: text("actor_uid").notNull(),
  completedAt: text("completed_at").notNull(),
}, (table) => [primaryKey({ columns: [table.ownerUid, table.workOrderId, table.formId, table.revision] }),
  check("positive_revision", sql`revision > 0`),
  check("object_answers", sql`json_valid(answers) AND json_type(answers) = 'object'`)]);

export const tradeJobForms = sqliteTable("trade_job_forms", {
  id: text("id").primaryKey(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  templateKey: text("template_key").notNull(),
  templateVersion: integer("template_version").notNull(),
  templateName: text("template_name").notNull(),
  jurisdiction: text("jurisdiction").notNull().default("AU"),
  templateSnapshot: text("template_snapshot").notNull(),
  answers: text("answers").notNull().default("{}"),
  status: text("status").notNull().default("draft"),
  revision: integer("revision").notNull().default(1),
  completedByUid: text("completed_by_uid").notNull().default(""),
  completedAt: text("completed_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_job_forms_work_template_idx").on(table.workOrderId, table.templateKey, table.templateVersion),
  index("trade_job_forms_owner_status_idx").on(table.firebaseUid, table.status, table.updatedAt),
  index("trade_job_forms_work_idx").on(table.workOrderId, table.updatedAt),
]);

export const complianceMasterSaveSchema = sqliteTable("compliance_master_save_schema", {
  id: integer("id").primaryKey(),
  version: integer("version").notNull(),
});

export const tradeDataforceSources = sqliteTable("trade_dataforce_sources", {
  id: text("id").primaryKey().notNull(), firebaseUid: text("firebase_uid").notNull(),
  sourceSystem: text("source_system").notNull().default("dataforce"), sourceJobId: text("source_job_id").notNull(),
  sourceAppId: text("source_app_id").notNull().default(""), rowSha256: text("row_sha256").notNull(),
  rawJson: text("raw_json").notNull(), mappingVersion: text("mapping_version").notNull().default("dataforce-crm-v1"),
  importBatchId: text("import_batch_id").notNull(), importRowId: text("import_row_id").notNull(),
  workOrderId: text("work_order_id").notNull(), customerId: text("customer_id").notNull(),
  serviceSiteId: text("service_site_id").notNull(), customerKey: text("customer_key").notNull(),
  siteKey: text("site_key").notNull(), createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("trade_dataforce_sources_owner_job_idx").on(table.firebaseUid, table.sourceSystem, table.sourceJobId),
  uniqueIndex("trade_dataforce_sources_work_order_idx").on(table.workOrderId),
  index("trade_dataforce_sources_customer_idx").on(table.firebaseUid, table.customerKey),
  index("trade_dataforce_sources_batch_idx").on(table.firebaseUid, table.importBatchId),
  check("trade_dataforce_sources_system_check", sql`${table.sourceSystem} = 'dataforce'`),
  check("trade_dataforce_sources_job_check", sql`trim(${table.sourceJobId}) <> ''`),
  check("trade_dataforce_sources_hash_check", sql`length(${table.rowSha256}) = 64`),
  check("trade_dataforce_sources_json_check", sql`json_valid(${table.rawJson})`),
]);

export const tradeCsvImportFiles = sqliteTable("trade_csv_import_files", {
  id: text("id").primaryKey().notNull(), firebaseUid: text("firebase_uid").notNull(), batchId: text("batch_id").notNull(),
  fileId: text("file_id").notNull(), fileName: text("file_name").notNull(), fileRole: text("file_role").notNull(),
  sourceSha256: text("source_sha256").notNull(), mappingJson: text("mapping_json").notNull(), optionsJson: text("options_json").notNull(),
  rowCount: integer("row_count").notNull(), createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("trade_csv_import_files_batch_idx").on(table.firebaseUid, table.batchId, table.fileId),
  check("trade_csv_import_files_role_check", sql`${table.fileRole} IN ('customers','jobs')`),
  check("trade_csv_import_files_hash_check", sql`length(${table.sourceSha256})=64`),
  check("trade_csv_import_files_mapping_check", sql`json_valid(${table.mappingJson})`),
  check("trade_csv_import_files_options_check", sql`json_valid(${table.optionsJson})`),
]);
export const tradeCsvImportFileChunks = sqliteTable("trade_csv_import_file_chunks", {
  id: text("id").primaryKey().notNull(), firebaseUid: text("firebase_uid").notNull(), fileId: text("file_id").notNull(),
  chunkIndex: integer("chunk_index").notNull(), sourceText: text("source_text").notNull(),
}, (table) => [uniqueIndex("trade_csv_import_file_chunks_order_idx").on(table.firebaseUid, table.fileId, table.chunkIndex)]);
export const tradeCsvImportSources = sqliteTable("trade_csv_import_sources", {
  id: text("id").primaryKey().notNull(), firebaseUid: text("firebase_uid").notNull(), sourceNamespace: text("source_namespace").notNull(),
  entityType: text("entity_type").notNull(), sourceId: text("source_id").notNull(), rowSha256: text("row_sha256").notNull(),
  mappingSha256: text("mapping_sha256").notNull(), rawJson: text("raw_json").notNull(), importBatchId: text("import_batch_id").notNull(),
  importRowId: text("import_row_id").notNull(), sourceFileId: text("source_file_id").notNull(), sourceRowNumber: integer("source_row_number").notNull(),
  workOrderId: text("work_order_id").notNull().default(""), customerId: text("customer_id").notNull(), serviceSiteId: text("service_site_id").notNull().default(""),
  customerKey: text("customer_key").notNull(), createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("trade_csv_import_sources_identity_idx").on(table.firebaseUid, table.sourceNamespace, table.entityType, table.sourceId),
  index("trade_csv_import_sources_batch_idx").on(table.firebaseUid, table.importBatchId),
  index("trade_csv_import_sources_work_idx").on(table.firebaseUid, table.workOrderId),
  index("trade_csv_import_sources_customer_idx").on(table.firebaseUid, table.customerKey, table.customerId),
  check("trade_csv_import_sources_entity_check", sql`${table.entityType} IN ('customer','job')`),
  check("trade_csv_import_sources_id_check", sql`trim(${table.sourceId})<>''`),
  check("trade_csv_import_sources_row_hash_check", sql`length(${table.rowSha256})=64`),
  check("trade_csv_import_sources_mapping_hash_check", sql`length(${table.mappingSha256})=64`),
  check("trade_csv_import_sources_raw_check", sql`json_valid(${table.rawJson})`),
]);

export const tradeFormTemplates = sqliteTable("trade_form_templates", {
  id: text("id").primaryKey(),
  scopeOwnerUid: text("scope_owner_uid").notNull().default(""),
  templateKey: text("template_key").notNull(),
  version: integer("version").notNull(),
  name: text("name").notNull(),
  jurisdiction: text("jurisdiction").notNull().default("AU"),
  categories: text("categories").notNull().default("[]"),
  description: text("description").notNull().default(""),
  guidance: text("guidance").notNull().default(""),
  fields: text("fields").notNull().default("[]"),
  sourceNotes: text("source_notes").notNull().default(""),
  status: text("status").notNull().default("draft"),
  createdByUid: text("created_by_uid").notNull(),
  publishedByUid: text("published_by_uid").notNull().default(""),
  publishedAt: text("published_at").notNull().default(""),
  withdrawnAt: text("withdrawn_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_form_templates_key_version_idx").on(table.templateKey, table.version),
  index("trade_form_templates_scope_idx").on(table.scopeOwnerUid, table.templateKey, table.version),
  index("trade_form_templates_status_idx").on(table.status, table.updatedAt),
]);

export const tradeCrmJobNotes = sqliteTable("trade_crm_job_notes", {
  id: text("id").primaryKey(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  noteType: text("note_type").notNull().default("internal"),
  body: text("body").notNull(),
  issueStatus: text("issue_status").notNull().default("not_applicable"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("trade_crm_job_notes_owner_idx").on(table.firebaseUid, table.noteType, table.updatedAt),
  index("trade_crm_job_notes_work_order_idx").on(table.workOrderId, table.createdAt),
]);

export const tradeCrmTimeEntries = sqliteTable("trade_crm_time_entries", {
  id: text("id").primaryKey(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  staffLabel: text("staff_label").notNull().default(""),
  workDate: text("work_date").notNull(),
  durationMinutes: integer("duration_minutes").notNull(),
  notes: text("notes").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("trade_crm_time_entries_owner_date_idx").on(table.firebaseUid, table.workDate),
  index("trade_crm_time_entries_work_order_idx").on(table.workOrderId, table.workDate),
]);

export const tradeCrmJobMedia = sqliteTable("trade_crm_job_media", {
  id: text("id").primaryKey(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  category: text("category").notNull().default("progress"),
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  objectKey: text("object_key").notNull(),
  caption: text("caption").notNull().default(""),
  source: text("source").notNull().default("installer"),
  photoRequestId: text("photo_request_id").notNull().default(""),
  photoRequirementId: text("photo_requirement_id").notNull().default(""),
  requestRevision: integer("request_revision").notNull().default(0),
  checklistVersion: text("checklist_version").notNull().default(""),
  customerAcknowledgedAt: text("customer_acknowledged_at").notNull().default(""),
  evidenceEnvelope: text("evidence_envelope").notNull().default("{}"),
  originalSha256: text("original_sha256").notNull().default(""),
  acceptedLeadSourcePhotoId: text("accepted_lead_source_photo_id").notNull().default(""),
  acceptedLeadSourceOpportunityId: text("accepted_lead_source_opportunity_id").notNull().default(""),
  acceptedLeadSourcePreparationId: text("accepted_lead_source_preparation_id").notNull().default(""),
  acceptedLeadSourceReleaseId: text("accepted_lead_source_release_id").notNull().default(""),
  acceptedLeadPromptId: text("accepted_lead_prompt_id").notNull().default(""),
  acceptedLeadServiceCategories: text("accepted_lead_service_categories").notNull().default("[]"),
  acceptedDisclosureSha256: text("accepted_disclosure_sha256").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("trade_crm_job_media_owner_idx").on(table.firebaseUid, table.createdAt),
  index("trade_crm_job_media_work_order_idx").on(table.workOrderId, table.createdAt),
  index("trade_crm_job_media_photo_request_idx").on(table.photoRequestId, table.createdAt),
  uniqueIndex("trade_crm_job_media_accepted_source_idx").on(table.firebaseUid, table.workOrderId, table.acceptedLeadSourcePhotoId)
    .where(sql`${table.source} = 'accepted_public_lead'`),
  index("trade_crm_job_media_accepted_job_idx").on(table.firebaseUid, table.workOrderId, table.source, table.createdAt, table.id),
  check("trade_crm_job_media_evidence_envelope_check", sql`json_valid(${table.evidenceEnvelope})`),
  check("trade_crm_job_media_original_hash_check", sql`${table.originalSha256} = '' OR (length(${table.originalSha256}) = 64 AND lower(${table.originalSha256}) NOT GLOB '*[^0-9a-f]*')`),
  check("trade_crm_job_media_accepted_services_check", sql`json_valid(${table.acceptedLeadServiceCategories}) AND json_type(${table.acceptedLeadServiceCategories}) = 'array'`),
  check("trade_crm_job_media_accepted_fingerprint_check", sql`${table.acceptedDisclosureSha256} = '' OR (length(${table.acceptedDisclosureSha256}) = 64 AND ${table.acceptedDisclosureSha256} = lower(${table.acceptedDisclosureSha256}) AND ${table.acceptedDisclosureSha256} NOT GLOB '*[^0-9a-f]*')`),
]);

export const tradeCrmPhotoRequests = sqliteTable("trade_crm_photo_requests", {
  id: text("id").primaryKey(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  crmCustomerId: text("crm_customer_id").notNull(),
  tokenHash: text("token_hash").notNull(),
  encryptedToken: text("encrypted_token").notNull().default(""),
  tokenIssue: integer("token_issue").notNull().default(0),
  status: text("status").notNull().default("active"),
  requirements: text("requirements").notNull().default("[]"),
  revision: integer("revision").notNull().default(1),
  expiresAt: text("expires_at").notNull(),
  lastSharedAt: text("last_shared_at").notNull().default(""),
  sourceTemplateId: text("source_template_id").notNull().default(""),
  sourceTemplateVersionId: text("source_template_version_id").notNull().default(""),
  sourceTemplateVersion: integer("source_template_version").notNull().default(0),
  sourceTemplateEdited: integer("source_template_edited").notNull().default(0),
  templateFeedback: text("template_feedback").notNull().default("{}"),
  templateMissingFeedback: integer("template_missing_feedback").notNull().default(0),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_photo_requests_work_order_idx").on(table.workOrderId),
  index("trade_crm_photo_requests_owner_idx").on(table.firebaseUid, table.status, table.updatedAt),
  index("trade_crm_photo_requests_expiry_idx").on(table.status, table.expiresAt),
  index("trade_crm_photo_requests_template_version_idx").on(table.firebaseUid, table.sourceTemplateVersionId, table.createdAt),
]);

export const tradeCrmPhotoTemplates = sqliteTable("trade_crm_photo_templates", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  name: text("name").notNull(),
  serviceCategory: text("service_category").notNull().default("other"),
  status: text("status").notNull().default("draft"),
  draftRequirements: text("draft_requirements").notNull().default("[]"),
  publishedVersion: integer("published_version").notNull().default(0),
  createdByUid: text("created_by_uid").notNull(),
  updatedByUid: text("updated_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("trade_crm_photo_templates_owner_status_idx").on(table.firebaseUid, table.status, table.updatedAt),
  index("trade_crm_photo_templates_owner_service_idx").on(table.firebaseUid, table.serviceCategory, table.updatedAt),
]);

export const tradeCrmPhotoTemplateVersions = sqliteTable("trade_crm_photo_template_versions", {
  id: text("id").primaryKey(),
  templateId: text("template_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  version: integer("version").notNull(),
  name: text("name").notNull(),
  serviceCategory: text("service_category").notNull(),
  requirements: text("requirements").notNull(),
  requirementCount: integer("requirement_count").notNull(),
  publishedByUid: text("published_by_uid").notNull(),
  publishedAt: text("published_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_photo_template_versions_template_version_idx").on(table.templateId, table.version),
  index("trade_crm_photo_template_versions_owner_idx").on(table.firebaseUid, table.templateId, table.publishedAt),
]);

export const tradeCrmPhotoRequestEvents = sqliteTable("trade_crm_photo_request_events", {
  id: text("id").primaryKey(),
  photoRequestId: text("photo_request_id").notNull(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  actorType: text("actor_type").notNull(),
  actorUid: text("actor_uid").notNull().default(""),
  eventType: text("event_type").notNull(),
  requestRevision: integer("request_revision").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("trade_crm_photo_request_events_request_idx").on(table.photoRequestId, table.createdAt),
  index("trade_crm_photo_request_events_job_idx").on(table.firebaseUid, table.workOrderId, table.createdAt),
]);

export const tradeCrmPhotoRequestCompletions = sqliteTable("trade_crm_photo_request_completions", {
  id: text("id").primaryKey(),
  photoRequestId: text("photo_request_id").notNull(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  requestRevision: integer("request_revision").notNull(),
  completionRevision: integer("completion_revision").notNull(),
  checklistVersion: text("checklist_version").notNull(),
  evidenceKey: text("evidence_key").notNull(),
  requiredCount: integer("required_count").notNull(),
  suppliedCount: integer("supplied_count").notNull(),
  completedAt: text("completed_at").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_photo_request_completions_evidence_idx").on(table.evidenceKey),
  uniqueIndex("trade_crm_photo_request_completions_revision_idx").on(table.photoRequestId, table.completionRevision),
  index("trade_crm_photo_request_completions_request_idx").on(table.photoRequestId, table.completedAt),
  index("trade_crm_photo_request_completions_job_idx").on(table.firebaseUid, table.workOrderId, table.completedAt),
]);

export const tradeCrmPhotoRequirementReviews = sqliteTable("trade_crm_photo_requirement_reviews", {
  id: text("id").primaryKey(),
  photoRequestId: text("photo_request_id").notNull(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  requestRevision: integer("request_revision").notNull(),
  reviewRevision: integer("review_revision").notNull(),
  photoRequirementId: text("photo_requirement_id").notNull(),
  status: text("status").notNull(),
  reasonCode: text("reason_code").notNull().default(""),
  guidance: text("guidance").notNull().default(""),
  reviewedUploadCount: integer("reviewed_upload_count").notNull().default(0),
  actorUid: text("actor_uid").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_photo_requirement_reviews_revision_idx").on(table.photoRequestId, table.reviewRevision),
  index("trade_crm_photo_requirement_reviews_requirement_idx").on(table.photoRequestId, table.photoRequirementId, table.reviewRevision),
  index("trade_crm_photo_requirement_reviews_job_idx").on(table.firebaseUid, table.workOrderId, table.createdAt),
]);

export const tradeCrmPhotoRequestDeliveries = sqliteTable("trade_crm_photo_request_deliveries", {
  id: text("id").primaryKey(),
  photoRequestId: text("photo_request_id").notNull(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  crmCustomerId: text("crm_customer_id").notNull(),
  customerUid: text("customer_uid").notNull().default(""),
  channel: text("channel").notNull(),
  provider: text("provider").notNull(),
  requestRevision: integer("request_revision").notNull(),
  tokenIssue: integer("token_issue").notNull(),
  reviewRevision: integer("review_revision").notNull().default(0),
  photoRequirementId: text("photo_requirement_id").notNull().default(""),
  intent: text("intent").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  consentBasis: text("consent_basis").notNull(),
  consentConfirmedAt: text("consent_confirmed_at").notNull(),
  status: text("status").notNull().default("queued"),
  eligibilityReason: text("eligibility_reason").notNull().default(""),
  attempts: integer("attempts").notNull().default(0),
  providerMessageId: text("provider_message_id").notNull().default(""),
  providerStatus: text("provider_status").notNull().default(""),
  lastError: text("last_error").notNull().default(""),
  queuedAt: text("queued_at").notNull(),
  sentAt: text("sent_at").notNull().default(""),
  deliveredAt: text("delivered_at").notNull().default(""),
  failedAt: text("failed_at").notNull().default(""),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_photo_request_deliveries_idempotency_idx").on(table.idempotencyKey),
  uniqueIndex("trade_crm_photo_request_deliveries_provider_message_idx").on(table.provider, table.providerMessageId),
  index("trade_crm_photo_request_deliveries_request_idx").on(table.photoRequestId, table.createdAt),
  index("trade_crm_photo_request_deliveries_owner_status_idx").on(table.firebaseUid, table.status, table.updatedAt),
  index("trade_crm_photo_request_deliveries_customer_channel_idx").on(table.firebaseUid, table.crmCustomerId, table.channel, table.createdAt),
]);

export const tradeCrmPhotoRequestDeliveryEvents = sqliteTable("trade_crm_photo_request_delivery_events", {
  id: text("id").primaryKey(),
  deliveryId: text("delivery_id").notNull(),
  providerEventKey: text("provider_event_key").notNull(),
  eventType: text("event_type").notNull(),
  providerStatus: text("provider_status").notNull().default(""),
  summary: text("summary").notNull(),
  occurredAt: text("occurred_at").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_photo_request_delivery_events_provider_idx").on(table.providerEventKey),
  index("trade_crm_photo_request_delivery_events_delivery_idx").on(table.deliveryId, table.occurredAt),
]);

export const tradeCrmSignoffs = sqliteTable("trade_crm_signoffs", {
  id: text("id").primaryKey(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  signerRole: text("signer_role").notNull(),
  signerName: text("signer_name").notNull(),
  confirmationText: text("confirmation_text").notNull(),
  method: text("method").notNull().default("typed"),
  signedAt: text("signed_at").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("trade_crm_signoffs_owner_idx").on(table.firebaseUid, table.signedAt),
  index("trade_crm_signoffs_work_order_idx").on(table.workOrderId, table.signedAt),
]);

export const tradeEmailTemplates = sqliteTable("trade_email_templates", {
  ownerUid: text("owner_uid").notNull(), id: text("id").notNull(), name: text("name").notNull(), kind: text("kind").notNull(),
  subject: text("subject").notNull(), body: text("body").notNull(), archived: integer("archived").notNull().default(0), updatedAt: text("updated_at").notNull(),
}, table => [primaryKey({ columns: [table.ownerUid, table.id] }), check("trade_email_templates_kind", sql`${table.kind} IN ('general','quote','invoice','appointment','appointment_after')`),
  check("trade_email_templates_archived", sql`${table.archived} IN (0,1)`)]);

export const tradeFollowUpSettings = sqliteTable("trade_follow_up_settings", {
  ownerUid: text("owner_uid").primaryKey().notNull(), settingsJson: text("settings_json").notNull(), invoiceEnabledAt: text("invoice_enabled_at").notNull().default(""),
  appointmentEnabledAt: text("appointment_enabled_at").notNull().default(""),
  nextScanAt: text("next_scan_at").notNull().default(""), scanCursor: text("scan_cursor").notNull().default(""), revision: integer("revision").notNull().default(1), updatedAt: text("updated_at").notNull(),
}, table => [index("trade_follow_up_settings_scan_idx").on(table.nextScanAt), check("trade_follow_up_settings_json", sql`json_valid(${table.settingsJson})`)]);

export const tradeFollowUpMessages = sqliteTable("trade_follow_up_messages", {
  id: text("id").primaryKey().notNull(), ownerUid: text("owner_uid").notNull(), actorUid: text("actor_uid").notNull(), workOrderId: text("work_order_id").notNull(),
  templateId: text("template_id").notNull(), eventKey: text("event_key").notNull(), automatic: integer("automatic").notNull().default(0),
  contextHash: text("context_hash").notNull(), contextJson: text("context_json").notNull(), recipient: text("recipient").notNull(),
  subject: text("subject").notNull(), body: text("body").notNull(), status: text("status").notNull().default("queued"), error: text("error").notNull().default(""),
  attempts: integer("attempts").notNull().default(0), nextAttemptAt: text("next_attempt_at").notNull(), leaseToken: text("lease_token").notNull().default(""),
  leaseExpiresAt: text("lease_expires_at").notNull().default(""), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, table => [uniqueIndex("trade_follow_up_messages_event_idx").on(table.ownerUid, table.eventKey),
  index("trade_follow_up_messages_due_idx").on(table.status, table.nextAttemptAt), index("trade_follow_up_messages_job_idx").on(table.ownerUid, table.workOrderId, table.createdAt),
  check("trade_follow_up_messages_automatic", sql`${table.automatic} IN (0,1)`), check("trade_follow_up_messages_context", sql`json_valid(${table.contextJson})`),
  check("trade_follow_up_messages_status", sql`${table.status} IN ('queued','sending','accepted','failed','uncertain','cancelled')`)]);

export const tradeCrmQuickInvoices = sqliteTable("trade_crm_quick_invoices", {
  id: text("id").primaryKey(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  crmCustomerId: text("crm_customer_id").notNull(),
  invoiceNumber: text("invoice_number").notNull(),
  currency: text("currency").notNull().default("AUD"),
  lineItemsJson: text("line_items_json").notNull().default("[]"),
  subtotalCents: integer("subtotal_cents").notNull().default(0),
  discountCents: integer("discount_cents").notNull().default(0),
  taxCents: integer("tax_cents").notNull().default(0),
  totalCents: integer("total_cents").notNull().default(0),
  documentSnapshotJson: text("document_snapshot_json").notNull().default(""),
  issuedPdfObjectKey: text("issued_pdf_object_key").notNull().default(""),
  issuedPdfSha256: text("issued_pdf_sha256").notNull().default(""),
  issuedPdfSizeBytes: integer("issued_pdf_size_bytes").notNull().default(0),
  dueAt: text("due_at").notNull(),
  status: text("status").notNull().default("draft"),
  deliveryStatus: text("delivery_status").notNull().default("queued"),
  deliveryProvider: text("delivery_provider").notNull().default("resend"),
  providerMessageId: text("provider_message_id").notNull().default(""),
  consentConfirmedAt: text("consent_confirmed_at").notNull(),
  attempts: integer("attempts").notNull().default(0),
  lastError: text("last_error").notNull().default(""),
  sentAt: text("sent_at").notNull().default(""),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  revision: integer("revision").notNull().default(1),
}, (table) => [
  uniqueIndex("trade_crm_quick_invoices_owner_job_idx").on(table.firebaseUid, table.workOrderId),
  uniqueIndex("trade_crm_quick_invoices_number_idx").on(table.invoiceNumber),
  index("trade_crm_quick_invoices_owner_status_idx").on(table.firebaseUid, table.status, table.updatedAt),
]);

export const tradeCrmQuickInvoiceRevisions = sqliteTable("trade_crm_quick_invoice_revisions", {
  id: text("id").primaryKey(),
  invoiceId: text("invoice_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  revision: integer("revision").notNull(),
  lineItemsJson: text("line_items_json").notNull(),
  subtotalCents: integer("subtotal_cents").notNull(),
  discountCents: integer("discount_cents").notNull().default(0),
  taxCents: integer("tax_cents").notNull(),
  totalCents: integer("total_cents").notNull(),
  documentSnapshotJson: text("document_snapshot_json").notNull().default(""),
  issuedPdfObjectKey: text("issued_pdf_object_key").notNull().default(""),
  issuedPdfSha256: text("issued_pdf_sha256").notNull().default(""),
  issuedPdfSizeBytes: integer("issued_pdf_size_bytes").notNull().default(0),
  dueAt: text("due_at").notNull(),
  changeReason: text("change_reason").notNull().default(""),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_quick_invoice_revisions_invoice_revision_idx").on(table.invoiceId, table.revision),
  index("trade_crm_quick_invoice_revisions_owner_idx").on(table.firebaseUid, table.createdAt),
]);

export const tradeCrmQuickInvoiceCredits = sqliteTable("trade_crm_quick_invoice_credits", {
  id: text("id").primaryKey(),
  invoiceId: text("invoice_id").notNull(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  creditNumber: text("credit_number").notNull(),
  description: text("description").notNull(),
  subtotalCents: integer("subtotal_cents").notNull(),
  taxCents: integer("tax_cents").notNull(),
  totalCents: integer("total_cents").notNull(),
  status: text("status").notNull().default("issued"),
  reason: text("reason").notNull(),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_quick_invoice_credits_number_idx").on(table.creditNumber),
  index("trade_crm_quick_invoice_credits_invoice_idx").on(table.invoiceId, table.createdAt),
  index("trade_crm_quick_invoice_credits_owner_idx").on(table.firebaseUid, table.createdAt),
]);

export const tradeCrmIntegrations = sqliteTable("trade_crm_integrations", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  provider: text("provider").notNull(),
  status: text("status").notNull().default("connected"),
  externalAccountId: text("external_account_id").notNull().default(""),
  externalAccountLabel: text("external_account_label").notNull().default(""),
  defaultAccountReference: text("default_account_reference").notNull().default(""),
  invoiceSyncMfaVerifiedAt: text("invoice_sync_mfa_verified_at").notNull().default(""),
  encryptedCredentials: text("encrypted_credentials").notNull(),
  scopes: text("scopes").notNull().default("[]"),
  tokenExpiresAt: text("token_expires_at").notNull().default(""),
  lastSyncAt: text("last_sync_at").notNull().default(""),
  lastError: text("last_error").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_integrations_owner_provider_idx").on(table.firebaseUid, table.provider),
  index("trade_crm_integrations_owner_status_idx").on(table.firebaseUid, table.status, table.updatedAt),
]);

export const tradeCrmAcceptedInvoiceDeliveries = sqliteTable("trade_crm_accepted_invoice_deliveries", {
  invoiceId: text("invoice_id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  quoteLinkId: text("quote_link_id").notNull(),
  recipientEmail: text("recipient_email").notNull(),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  status: text("status").notNull().default("queued"),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: text("next_attempt_at").notNull().default(""),
  leaseToken: text("lease_token").notNull().default(""),
  leaseExpiresAt: text("lease_expires_at").notNull().default(""),
  pdfObjectKey: text("pdf_object_key").notNull().default(""),
  pdfSha256: text("pdf_sha256").notNull().default(""),
  pdfSizeBytes: integer("pdf_size_bytes").notNull().default(0),
  provider: text("provider").notNull().default(""),
  providerMessageId: text("provider_message_id").notNull().default(""),
  errorCode: text("error_code").notNull().default(""),
  submittedAt: text("submitted_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("trade_crm_accepted_invoice_deliveries_due_idx").on(table.status, table.nextAttemptAt, table.leaseExpiresAt),
  index("trade_crm_accepted_invoice_deliveries_owner_idx").on(table.firebaseUid, table.invoiceId),
  check("trade_crm_accepted_invoice_deliveries_status_check", sql`${table.status} IN ('queued', 'sending', 'provider_accepted', 'failed', 'reconciliation_required')`),
  check("trade_crm_accepted_invoice_deliveries_attempts_check", sql`${table.attempts} BETWEEN 0 AND 5`),
  check("trade_crm_accepted_invoice_deliveries_size_check", sql`${table.pdfSizeBytes} >= 0`),
  check("trade_crm_accepted_invoice_deliveries_lease_check", sql`${table.status} <> 'sending' OR (${table.leaseToken} <> '' AND ${table.leaseExpiresAt} <> '')`),
  check("trade_crm_accepted_invoice_deliveries_submission_check", sql`${table.status} <> 'provider_accepted' OR ${table.providerMessageId} <> ''`),
]);

export const tradeCrmAccountingDispatches = sqliteTable("trade_crm_accounting_dispatches", {
  invoiceId: text("invoice_id").primaryKey().references(() => tradeCrmAcceptedInvoices.id),
  firebaseUid: text("firebase_uid").notNull(),
  workOrderId: text("work_order_id").notNull(),
  connectionId: text("connection_id").notNull(),
  provider: text("provider").notNull(),
  externalAccountId: text("external_account_id").notNull(),
  accountReference: text("account_reference").notNull().default(""),
  status: text("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: text("next_attempt_at").notNull(),
  leaseToken: text("lease_token").notNull().default(""),
  leaseExpiresAt: text("lease_expires_at").notNull().default(""),
  lastError: text("last_error").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_accounting_dispatches_owner_job_idx").on(table.firebaseUid, table.workOrderId),
  index("trade_crm_accounting_dispatches_due_idx").on(table.status, table.nextAttemptAt),
  check("trade_crm_accounting_dispatches_provider_check", sql`${table.provider} IN ('xero', 'myob', 'quickbooks')`),
  check("trade_crm_accounting_dispatches_status_check", sql`${table.status} IN ('pending', 'processing', 'retry', 'needs_attention', 'synced')`),
  check("trade_crm_accounting_dispatches_attempts_check", sql`${table.attempts} >= 0`),
  check("trade_crm_accounting_dispatches_company_check", sql`trim(${table.externalAccountId}) <> ''`),
]);

export const tradeCrmOauthStates = sqliteTable("trade_crm_oauth_states", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  provider: text("provider").notNull(),
  stateHash: text("state_hash").notNull(),
  redirectUri: text("redirect_uri").notNull(),
  expiresAt: text("expires_at").notNull(),
  consumedAt: text("consumed_at").notNull().default(""),
  mfaVerifiedAt: text("mfa_verified_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_oauth_states_hash_idx").on(table.stateHash),
  index("trade_crm_oauth_states_owner_expiry_idx").on(table.firebaseUid, table.expiresAt),
]);

export const tradeCrmAccountingDocuments = sqliteTable("trade_crm_accounting_documents", {
  id: text("id").primaryKey(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  commercialHandoffId: text("commercial_handoff_id").notNull().default(""),
  commercialReference: text("commercial_reference").notNull().default(""),
  scopeSnapshotJson: text("scope_snapshot_json").notNull().default("[]"),
  subtotalCents: integer("subtotal_cents").notNull().default(0),
  taxCents: integer("tax_cents").notNull().default(0),
  provider: text("provider").notNull(),
  documentType: text("document_type").notNull().default("invoice"),
  externalAccountId: text("external_account_id").notNull().default(""),
  externalContactId: text("external_contact_id").notNull().default(""),
  externalDocumentId: text("external_document_id").notNull().default(""),
  externalNumber: text("external_number").notNull().default(""),
  externalUrl: text("external_url").notNull().default(""),
  accountReference: text("account_reference").notNull().default(""),
  amountCents: integer("amount_cents").notNull().default(0),
  paidAmountCents: integer("paid_amount_cents").notNull().default(0),
  currency: text("currency").notNull().default("AUD"),
  status: text("status").notNull().default("exporting"),
  providerStatus: text("provider_status").notNull().default(""),
  dueAt: text("due_at").notNull().default(""),
  lastSyncedAt: text("last_synced_at").notNull().default(""),
  lastError: text("last_error").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_accounting_documents_job_type_idx").on(table.firebaseUid, table.workOrderId, table.documentType),
  index("trade_crm_accounting_documents_provider_external_idx").on(table.provider, table.externalDocumentId),
  index("trade_crm_accounting_documents_owner_idx").on(table.firebaseUid, table.updatedAt),
  index("trade_crm_accounting_documents_status_idx").on(table.status, table.lastSyncedAt),
]);

export const tradeCrmAccountingEvents = sqliteTable("trade_crm_accounting_events", {
  id: text("id").primaryKey(),
  accountingDocumentId: text("accounting_document_id").notNull(),
  workOrderId: text("work_order_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  provider: text("provider").notNull(),
  action: text("action").notNull(),
  status: text("status").notNull(),
  providerStatus: text("provider_status").notNull().default(""),
  amountCents: integer("amount_cents").notNull().default(0),
  paidAmountCents: integer("paid_amount_cents").notNull().default(0),
  detail: text("detail").notNull().default(""),
  occurredAt: text("occurred_at").notNull(),
}, (table) => [
  index("trade_crm_accounting_events_document_idx").on(table.accountingDocumentId, table.occurredAt),
  index("trade_crm_accounting_events_owner_idx").on(table.firebaseUid, table.occurredAt),
]);

export const myobSecurityEvents = sqliteTable("myob_security_events", {
  id: text("id").primaryKey(),
  actorUid: text("actor_uid").notNull(),
  ownerUid: text("owner_uid").notNull(),
  action: text("action").notNull(),
  resourceId: text("resource_id").notNull().default(""),
  outcome: text("outcome").notNull(),
  createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
}, (table) => [
  index("myob_security_events_owner_created_idx").on(table.ownerUid, table.createdAt),
  index("myob_security_events_created_idx").on(table.createdAt),
  check("myob_security_events_action_check", sql`${table.action} IN ('accounting.read','invoice.export','invoice.refresh','oauth.connect','oauth.callback','oauth.disconnect','access.denied','retention.review','admin.access')`),
  check("myob_security_events_outcome_check", sql`${table.outcome} IN ('attempt','success','denied','failure')`),
]);

export const customerAccounts = sqliteTable("customer_accounts", {
  firebaseUid: text("firebase_uid").primaryKey(),
  email: text("email").notNull(),
  displayName: text("display_name").notNull(),
  phone: text("phone").notNull().default(""),
  addressLine1: text("address_line_1").notNull().default(""),
  addressLine2: text("address_line_2").notNull().default(""),
  suburb: text("suburb").notNull().default(""),
  postcode: text("postcode").notNull().default(""),
  addressState: text("address_state").notNull().default(""),
  propertyType: text("property_type").notNull().default("house"),
  householdSituation: text("household_situation").notNull().default("owner"),
  accountUpdates: integer("account_updates", { mode: "boolean" }).notNull().default(false),
  accountStatus: text("account_status").notNull().default("active"),
  isSynthetic: integer("is_synthetic", { mode: "boolean" }).notNull().default(false),
  consentVersion: text("consent_version").notNull(),
  consentAt: text("consent_at").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("customer_accounts_email_idx").on(table.email),
  index("customer_accounts_status_idx").on(table.accountStatus, table.updatedAt),
]);

export const customerProjects = sqliteTable("customer_projects", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  title: text("title").notNull(),
  homeNickname: text("home_nickname").notNull().default("My home"),
  postcode: text("postcode").notNull(),
  addressState: text("address_state").notNull(),
  propertyType: text("property_type").notNull(),
  householdSituation: text("household_situation").notNull(),
  goal: text("goal").notNull(),
  goals: text("goals").notNull().default("[]"),
  pace: text("pace").notNull(),
  existingFeatures: text("existing_features").notNull().default("[]"),
  serviceCategories: text("service_categories").notNull().default("[]"),
  priorities: text("priorities").notNull().default("[]"),
  projectStage: text("project_stage").notNull().default("exploring"),
  timing: text("timing").notNull().default("planning"),
  budgetRange: text("budget_range").notNull().default("not_set"),
  propertyContext: text("property_context").notNull().default("{}"),
  privateNotes: text("private_notes").notNull().default(""),
  advisorProfile: text("advisor_profile").notNull().default("{}"),
  planSnapshot: text("plan_snapshot").notNull().default("{}"),
  planRevision: integer("plan_revision").notNull().default(1),
  completedPlanItems: text("completed_plan_items").notNull().default("[]"),
  status: text("status").notNull().default("draft"),
  opportunityId: text("opportunity_id").notNull().default(""),
  submittedAt: text("submitted_at").notNull().default(""),
  archivedAt: text("archived_at").notNull().default(""),
  isSynthetic: integer("is_synthetic", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("customer_projects_owner_idx").on(table.firebaseUid, table.status, table.updatedAt),
  index("customer_projects_opportunity_idx").on(table.opportunityId),
]);

export const customerConsentReceipts = sqliteTable("customer_consent_receipts", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  projectId: text("project_id").notNull().default(""),
  purpose: text("purpose").notNull(),
  noticeVersion: text("notice_version").notNull(),
  grantedAt: text("granted_at").notNull(),
  withdrawnAt: text("withdrawn_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("customer_consent_receipts_owner_idx").on(table.firebaseUid, table.createdAt),
  index("customer_consent_receipts_project_idx").on(table.projectId, table.createdAt),
]);

export const customerProjectQuotes = sqliteTable("customer_project_quotes", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull(),
  opportunityId: text("opportunity_id").notNull(),
  opportunityMatchId: text("opportunity_match_id").notNull(),
  installerUid: text("installer_uid").notNull(),
  submissionRequestId: text("submission_request_id").notNull().default(""),
  submissionRevision: integer("submission_revision").notNull().default(0),
  productListId: text("product_list_id").notNull().default(""),
  inclusions: text("inclusions").notNull().default("[]"),
  productSnapshot: text("product_snapshot").notNull().default("[]"),
  productSubtotalCentsExGst: integer("product_subtotal_cents_ex_gst").notNull().default(0),
  labourCentsExGst: integer("labour_cents_ex_gst").notNull().default(0),
  otherCentsExGst: integer("other_cents_ex_gst").notNull().default(0),
  totalCentsExGst: integer("total_cents_ex_gst").notNull().default(0),
  quoteType: text("quote_type").notNull().default("indicative"),
  startWindow: text("start_window").notNull().default("to_confirm"),
  durationWeeks: integer("duration_weeks").notNull().default(0),
  workmanshipWarrantyYears: integer("workmanship_warranty_years").notNull().default(0),
  status: text("status").notNull().default("submitted"),
  customerDecision: text("customer_decision").notNull().default("reviewing"),
  submittedAt: text("submitted_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("customer_project_quotes_match_idx").on(table.opportunityMatchId),
  index("customer_project_quotes_project_idx").on(table.projectId, table.status, table.updatedAt),
  index("customer_project_quotes_installer_idx").on(table.installerUid, table.updatedAt),
]);

export const customerProjectQuoteSubmissions = sqliteTable("customer_project_quote_submissions", {
  id: text("id").primaryKey(),
  opportunityMatchId: text("opportunity_match_id").notNull(),
  installerUid: text("installer_uid").notNull(),
  submissionRequestId: text("submission_request_id").notNull(),
  quoteId: text("quote_id").notNull(),
  submissionRevision: integer("submission_revision").notNull(),
  quoteSnapshot: text("quote_snapshot").notNull(),
  submittedAt: text("submitted_at").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("customer_project_quote_submissions_request_idx").on(
    table.installerUid,
    table.opportunityMatchId,
    table.submissionRequestId,
  ),
  uniqueIndex("customer_project_quote_submissions_revision_idx").on(
    table.installerUid,
    table.opportunityMatchId,
    table.submissionRevision,
  ),
  index("customer_project_quote_submissions_quote_idx").on(table.quoteId, table.submittedAt),
]);

export const customerProjectQuoteAcceptanceClaims = sqliteTable("customer_project_quote_acceptance_claims", {
  projectId: text("project_id").primaryKey(),
  customerUid: text("customer_uid").notNull(),
  quoteId: text("quote_id").notNull(),
  opportunityMatchId: text("opportunity_match_id").notNull(),
  contactReleaseId: text("contact_release_id").notNull(),
  acceptedAt: text("accepted_at").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("customer_project_quote_acceptance_claims_quote_idx").on(table.quoteId),
  index("customer_project_quote_acceptance_claims_owner_idx").on(table.customerUid, table.acceptedAt),
]);

export const customerProjectActivityEvents = sqliteTable("customer_project_activity_events", {
  id: text("id").primaryKey(),
  eventKey: text("event_key").notNull(),
  projectId: text("project_id").notNull(),
  quoteId: text("quote_id").notNull(),
  opportunityMatchId: text("opportunity_match_id").notNull(),
  customerUid: text("customer_uid").notNull(),
  installerUid: text("installer_uid").notNull(),
  eventType: text("event_type").notNull(),
  actorType: text("actor_type").notNull(),
  actorUid: text("actor_uid").notNull(),
  summary: text("summary").notNull(),
  occurredAt: text("occurred_at").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("customer_project_activity_events_key_idx").on(table.eventKey),
  index("customer_project_activity_events_customer_idx").on(table.customerUid, table.occurredAt, table.id),
  index("customer_project_activity_events_installer_idx").on(table.installerUid, table.occurredAt, table.id),
]);

export const customerProjectActivityDeliveries = sqliteTable("customer_project_activity_deliveries", {
  id: text("id").primaryKey(),
  eventId: text("event_id").notNull(),
  audience: text("audience").notNull(),
  recipientUid: text("recipient_uid").notNull(),
  channel: text("channel").notNull().default("email"),
  provider: text("provider").notNull().default("resend"),
  status: text("status").notNull().default("pending"),
  eligibilityReason: text("eligibility_reason").notNull().default(""),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: text("next_attempt_at").notNull().default(""),
  recipientEmailHash: text("recipient_email_hash").notNull().default(""),
  idempotencyKey: text("idempotency_key").notNull(),
  subject: text("subject").notNull().default(""),
  body: text("body").notNull().default(""),
  html: text("html").notNull().default(""),
  providerMessageId: text("provider_message_id").notNull().default(""),
  providerStatus: text("provider_status").notNull().default(""),
  queuedAt: text("queued_at").notNull(),
  lastAttemptAt: text("last_attempt_at").notNull().default(""),
  sentAt: text("sent_at").notNull().default(""),
  deliveredAt: text("delivered_at").notNull().default(""),
  failedAt: text("failed_at").notNull().default(""),
  lastError: text("last_error").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("customer_project_activity_deliveries_event_idx").on(table.eventId, table.audience, table.channel),
  uniqueIndex("customer_project_activity_deliveries_idempotency_idx").on(table.idempotencyKey),
  uniqueIndex("customer_project_activity_deliveries_provider_message_idx")
    .on(table.provider, table.providerMessageId).where(sql`${table.providerMessageId} <> ''`),
  index("customer_project_activity_deliveries_status_idx").on(table.status, table.nextAttemptAt, table.queuedAt),
  index("customer_project_activity_deliveries_recipient_idx").on(table.recipientUid, table.audience, table.createdAt),
]);

export const customerProjectActivityDeliveryEvents = sqliteTable("customer_project_activity_delivery_events", {
  id: text("id").primaryKey(),
  deliveryId: text("delivery_id").notNull(),
  providerEventKey: text("provider_event_key").notNull(),
  eventType: text("event_type").notNull(),
  providerStatus: text("provider_status").notNull().default(""),
  summary: text("summary").notNull(),
  occurredAt: text("occurred_at").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("customer_project_activity_delivery_events_provider_idx").on(table.providerEventKey),
  index("customer_project_activity_delivery_events_delivery_idx").on(table.deliveryId, table.occurredAt),
]);

export const tradeCrmCalendarEvents = sqliteTable("trade_crm_calendar_events", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  appointmentId: text("appointment_id").notNull(),
  provider: text("provider").notNull(),
  externalEventId: text("external_event_id").notNull().default(""),
  externalUrl: text("external_url").notNull().default(""),
  appointmentRevision: integer("appointment_revision").notNull().default(0),
  status: text("status").notNull().default("pending"),
  lastError: text("last_error").notNull().default(""),
  lastSyncedAt: text("last_synced_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_crm_calendar_events_owner_appointment_provider_idx").on(table.firebaseUid, table.appointmentId, table.provider),
  index("trade_crm_calendar_events_owner_status_idx").on(table.firebaseUid, table.status, table.updatedAt),
]);

export const customerProjectContactReleases = sqliteTable("customer_project_contact_releases", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull(),
  opportunityId: text("opportunity_id").notNull(),
  opportunityMatchId: text("opportunity_match_id").notNull(),
  quoteId: text("quote_id").notNull(),
  customerUid: text("customer_uid").notNull(),
  installerUid: text("installer_uid").notNull(),
  status: text("status").notNull().default("active"),
  noticeVersion: text("notice_version").notNull(),
  disclosedFields: text("disclosed_fields").notNull().default("[]"),
  customerName: text("customer_name").notNull(),
  customerEmail: text("customer_email").notNull(),
  customerPhone: text("customer_phone").notNull(),
  addressLine1: text("address_line_1").notNull(),
  addressLine2: text("address_line_2").notNull().default(""),
  suburb: text("suburb").notNull(),
  addressState: text("address_state").notNull(),
  postcode: text("postcode").notNull(),
  grantedAt: text("granted_at").notNull(),
  withdrawnAt: text("withdrawn_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("customer_project_contact_releases_match_idx").on(table.opportunityMatchId),
  index("customer_project_contact_releases_customer_idx").on(table.customerUid, table.projectId, table.updatedAt),
  index("customer_project_contact_releases_installer_idx").on(table.installerUid, table.status, table.updatedAt),
]);

export const customerProjectContactReleaseEvents = sqliteTable("customer_project_contact_release_events", {
  id: text("id").primaryKey(),
  releaseId: text("release_id").notNull(),
  projectId: text("project_id").notNull(),
  opportunityMatchId: text("opportunity_match_id").notNull(),
  customerUid: text("customer_uid").notNull(),
  installerUid: text("installer_uid").notNull(),
  actorType: text("actor_type").notNull(),
  actorUid: text("actor_uid").notNull(),
  eventType: text("event_type").notNull(),
  noticeVersion: text("notice_version").notNull(),
  disclosedFields: text("disclosed_fields").notNull().default("[]"),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("customer_project_contact_release_events_release_idx").on(table.releaseId, table.createdAt),
  index("customer_project_contact_release_events_project_idx").on(table.customerUid, table.projectId, table.createdAt),
]);

export const customerProjectEvidence = sqliteTable("customer_project_evidence", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull(),
  customerUid: text("customer_uid").notNull(),
  clientUploadId: text("client_upload_id").notNull(),
  category: text("category").notNull(),
  captureSlot: text("capture_slot").notNull().default(""),
  factKeys: text("fact_keys").notNull().default("[]"),
  sharingScope: text("sharing_scope").notNull().default("private-plan"),
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  objectKey: text("object_key").notNull(),
  privacyStatus: text("privacy_status").notNull().default("not-recorded"),
  revision: integer("revision").notNull().default(1),
  status: text("status").notNull().default("active"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("customer_project_evidence_client_idx").on(table.customerUid, table.projectId, table.clientUploadId),
  index("customer_project_evidence_project_idx").on(table.customerUid, table.projectId, table.status, table.createdAt),
]);

export const customerProjectEvidenceUploadSessions = sqliteTable("customer_project_evidence_upload_sessions", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull(),
  customerUid: text("customer_uid").notNull(),
  clientUploadId: text("client_upload_id").notNull(),
  metadataHash: text("metadata_hash").notNull(),
  captureSlot: text("capture_slot").notNull().default(""),
  replacementEvidenceId: text("replacement_evidence_id").notNull().default(""),
  replacementObjectKey: text("replacement_object_key").notNull().default(""),
  expectedEvidenceRevision: integer("expected_evidence_revision").notNull().default(0),
  stagingObjectKey: text("staging_object_key").notNull(),
  uploadId: text("upload_id").notNull(),
  contentType: text("content_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  category: text("category").notNull(),
  factKeys: text("fact_keys").notNull().default("[]"),
  sharingScope: text("sharing_scope").notNull().default("private-plan"),
  partSizeBytes: integer("part_size_bytes").notNull(),
  status: text("status").notNull().default("initiated"),
  evidenceId: text("evidence_id").notNull(),
  privacyStatus: text("privacy_status").notNull().default("pending"),
  expiresAt: text("expires_at").notNull(),
  completedAt: text("completed_at").notNull().default(""),
  lastError: text("last_error").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("customer_project_evidence_upload_owner_client_idx")
    .on(table.customerUid, table.projectId, table.clientUploadId),
  uniqueIndex("customer_project_evidence_upload_staging_idx").on(table.stagingObjectKey),
  uniqueIndex("customer_project_evidence_upload_replacement_idx")
    .on(table.customerUid, table.projectId, table.replacementEvidenceId)
    .where(sql`${table.replacementEvidenceId} <> '' AND ${table.status} IN ('initiated','uploading','completing')`),
  index("customer_project_evidence_upload_project_idx")
    .on(table.customerUid, table.projectId, table.status, table.updatedAt),
  index("customer_project_evidence_upload_expiry_idx").on(table.status, table.expiresAt),
]);

export const customerProjectEvidenceUploadParts = sqliteTable("customer_project_evidence_upload_parts", {
  id: text("id").primaryKey(),
  sessionId: text("session_id").notNull(),
  partNumber: integer("part_number").notNull(),
  etag: text("etag").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("customer_project_evidence_upload_parts_session_part_idx")
    .on(table.sessionId, table.partNumber),
  index("customer_project_evidence_upload_parts_session_idx")
    .on(table.sessionId, table.partNumber),
]);

export const customerProjectEvidenceEvents = sqliteTable("customer_project_evidence_events", {
  id: text("id").primaryKey(),
  evidenceId: text("evidence_id").notNull(),
  projectId: text("project_id").notNull(),
  customerUid: text("customer_uid").notNull(),
  installerUid: text("installer_uid").notNull().default(""),
  actorType: text("actor_type").notNull(),
  actorUid: text("actor_uid").notNull(),
  eventType: text("event_type").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("customer_project_evidence_events_item_idx").on(table.evidenceId, table.createdAt),
  index("customer_project_evidence_events_project_idx").on(table.customerUid, table.projectId, table.createdAt),
]);

export const customerProjectPlanRevisions = sqliteTable("customer_project_plan_revisions", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull(),
  customerUid: text("customer_uid").notNull(),
  revisionNumber: integer("revision_number").notNull(),
  eventType: text("event_type").notNull().default("saved"),
  planVersion: text("plan_version").notNull().default(""),
  goals: text("goals").notNull().default("[]"),
  homeFeatures: text("home_features").notNull().default("[]"),
  pace: text("pace").notNull().default(""),
  budgetRange: text("budget_range").notNull().default(""),
  planSnapshot: text("plan_snapshot").notNull().default("{}"),
  restoredFromRevision: integer("restored_from_revision").notNull().default(0),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("customer_project_plan_revisions_number_idx").on(table.projectId, table.revisionNumber),
  index("customer_project_plan_revisions_owner_idx").on(table.customerUid, table.projectId, table.createdAt),
]);

export const customerProjectOutcomeCheckins = sqliteTable("customer_project_outcome_checkins", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull(),
  customerUid: text("customer_uid").notNull(),
  comfortOutcome: text("comfort_outcome").notNull(),
  energyOutcome: text("energy_outcome").notNull(),
  completedItemIds: text("completed_item_ids").notNull().default("[]"),
  note: text("note").notNull().default(""),
  recordedAt: text("recorded_at").notNull(),
}, (table) => [
  index("customer_project_outcome_checkins_owner_idx").on(table.customerUid, table.projectId, table.recordedAt),
]);

export const customerProjectArrivalProposals = sqliteTable("customer_project_arrival_proposals", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull(),
  quoteId: text("quote_id").notNull(),
  opportunityMatchId: text("opportunity_match_id").notNull(),
  customerUid: text("customer_uid").notNull(),
  installerUid: text("installer_uid").notNull(),
  status: text("status").notNull().default("proposed"),
  windows: text("windows").notNull().default("[]"),
  installerNote: text("installer_note").notNull().default(""),
  selectedWindow: text("selected_window").notNull().default("{}"),
  revision: integer("revision").notNull().default(1),
  proposedAt: text("proposed_at").notNull(),
  selectedAt: text("selected_at").notNull().default(""),
  directContactSnapshot: text("direct_contact_snapshot").notNull().default("{}"),
  directContactSelectedAt: text("direct_contact_selected_at").notNull().default(""),
  crmWorkOrderId: text("crm_work_order_id").notNull().default(""),
  crmAppointmentId: text("crm_appointment_id").notNull().default(""),
  preparationAcknowledgedAt: text("preparation_acknowledged_at").notNull().default(""),
  withdrawnAt: text("withdrawn_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("customer_project_arrival_proposals_match_idx").on(table.opportunityMatchId),
  index("customer_project_arrival_proposals_customer_idx").on(table.customerUid, table.projectId, table.updatedAt),
  index("customer_project_arrival_proposals_installer_idx").on(table.installerUid, table.status, table.updatedAt),
]);

export const customerProjectArrivalEvents = sqliteTable("customer_project_arrival_events", {
  id: text("id").primaryKey(),
  proposalId: text("proposal_id").notNull(),
  projectId: text("project_id").notNull(),
  opportunityMatchId: text("opportunity_match_id").notNull(),
  customerUid: text("customer_uid").notNull(),
  installerUid: text("installer_uid").notNull(),
  actorType: text("actor_type").notNull(),
  actorUid: text("actor_uid").notNull(),
  eventType: text("event_type").notNull(),
  proposalRevision: integer("proposal_revision").notNull(),
  windows: text("windows").notNull().default("[]"),
  selectedWindow: text("selected_window").notNull().default("{}"),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("customer_project_arrival_events_proposal_idx").on(table.proposalId, table.createdAt),
  index("customer_project_arrival_events_project_idx").on(table.customerUid, table.projectId, table.createdAt),
]);

export const supplierProducts = sqliteTable("supplier_products", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  modelNumber: text("model_number").notNull(),
  brand: text("brand").notNull(),
  name: text("name").notNull(),
  category: text("category").notNull(),
  description: text("description").notNull(),
  unitPriceCentsExGst: integer("unit_price_cents_ex_gst").notNull(),
  minOrderQty: integer("min_order_qty").notNull().default(1),
  orderIncrement: integer("order_increment").notNull().default(1),
  unitLabel: text("unit_label").notNull().default("each"),
  stockStatus: text("stock_status").notNull().default("order_in"),
  leadTimeDays: integer("lead_time_days").notNull().default(0),
  warrantyYears: integer("warranty_years").notNull().default(0),
  datasheetUrl: text("datasheet_url").notNull().default(""),
  listingStatus: text("listing_status").notNull().default("draft"),
  reviewStatus: text("review_status").notNull().default("pending"),
  reviewNote: text("review_note").notNull().default(""),
  isSynthetic: integer("is_synthetic", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("supplier_products_owner_model_idx").on(table.firebaseUid, table.modelNumber),
  index("supplier_products_owner_idx").on(table.firebaseUid, table.updatedAt),
  index("supplier_products_listing_idx").on(table.listingStatus, table.reviewStatus),
  index("supplier_products_category_idx").on(table.category),
  index("supplier_products_marketplace_name_idx").on(table.listingStatus, table.reviewStatus, sql`${table.name} COLLATE NOCASE`, sql`${table.brand} COLLATE NOCASE`, sql`${table.modelNumber} COLLATE NOCASE`, table.id),
  index("supplier_products_marketplace_brand_idx").on(table.listingStatus, table.reviewStatus, sql`${table.brand} COLLATE NOCASE`, sql`${table.name} COLLATE NOCASE`, sql`${table.modelNumber} COLLATE NOCASE`, table.id),
  index("supplier_products_marketplace_model_idx").on(table.listingStatus, table.reviewStatus, sql`${table.modelNumber} COLLATE NOCASE`, sql`${table.name} COLLATE NOCASE`, table.id),
  index("supplier_products_marketplace_price_idx").on(table.listingStatus, table.reviewStatus, table.unitPriceCentsExGst, sql`${table.name} COLLATE NOCASE`, table.id),
  index("supplier_products_marketplace_lead_idx").on(table.listingStatus, table.reviewStatus, table.leadTimeDays, sql`${table.name} COLLATE NOCASE`, table.id),
  index("supplier_products_marketplace_filter_idx").on(table.listingStatus, table.reviewStatus, table.category, table.stockStatus, table.unitPriceCentsExGst, table.id),
]);

export const supplierProductLinks = sqliteTable("supplier_product_links", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  productId: text("product_id").notNull(),
  linkedProductId: text("linked_product_id").notNull(),
  relationship: text("relationship").notNull().default("recommended"),
  defaultQty: integer("default_qty").notNull().default(1),
  note: text("note").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("supplier_product_links_unique_idx").on(table.productId, table.linkedProductId, table.relationship),
  index("supplier_product_links_owner_idx").on(table.firebaseUid),
  index("supplier_product_links_product_idx").on(table.productId),
]);

export const installerCataloguePreferences = sqliteTable("installer_catalogue_preferences", {
  firebaseUid: text("firebase_uid").primaryKey(),
  search: text("search").notNull().default(""),
  modelSearch: text("model_search").notNull().default(""),
  category: text("category").notNull().default(""),
  supplierUid: text("supplier_uid").notNull().default(""),
  brand: text("brand").notNull().default(""),
  serviceState: text("service_state").notNull().default(""),
  stockStatus: text("stock_status").notNull().default(""),
  minimumPriceCents: integer("minimum_price_cents").notNull().default(0),
  maximumPriceCents: integer("maximum_price_cents").notNull().default(0),
  maximumLeadDays: integer("maximum_lead_days").notNull().default(-1),
  minimumWarrantyYears: integer("minimum_warranty_years").notNull().default(0),
  sortKey: text("sort_key").notNull().default("name-asc"),
  pageSize: integer("page_size").notNull().default(25),
  visibleColumns: text("visible_columns").notNull().default('["supplier","brand","model","name","category","price","ordering","stock","lead","warranty","states","kit","actions"]'),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("installer_catalogue_preferences_updated_idx").on(table.updatedAt),
]);

export const workspaceListViews = sqliteTable("workspace_list_views", {
  id: text("id").primaryKey(),
  ownerUid: text("owner_uid").notNull(),
  ownerScope: text("owner_scope").notNull(),
  viewKey: text("view_key").notNull(),
  preferences: text("preferences").notNull().default("{}"),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("workspace_list_views_owner_view_idx").on(table.ownerUid, table.ownerScope, table.viewKey),
  index("workspace_list_views_owner_idx").on(table.ownerUid, table.ownerScope, table.updatedAt),
]);

export const installerProductLists = sqliteTable("installer_product_lists", {
  id: text("id").primaryKey(),
  firebaseUid: text("firebase_uid").notNull(),
  name: text("name").notNull(),
  projectPostcode: text("project_postcode").notNull().default(""),
  notes: text("notes").notNull().default(""),
  status: text("status").notNull().default("draft"),
  submittedAt: text("submitted_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("installer_product_lists_owner_idx").on(table.firebaseUid, table.status, table.updatedAt),
]);

export const installerProductListItems = sqliteTable("installer_product_list_items", {
  id: text("id").primaryKey(),
  listId: text("list_id").notNull(),
  productId: text("product_id").notNull(),
  supplierUid: text("supplier_uid").notNull(),
  quantity: integer("quantity").notNull().default(1),
  unitPriceCentsExGst: integer("unit_price_cents_ex_gst").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("installer_product_list_items_unique_idx").on(table.listId, table.productId),
  index("installer_product_list_items_list_idx").on(table.listId),
  index("installer_product_list_items_supplier_idx").on(table.supplierUid, table.updatedAt),
]);

export const supplierProductEnquiries = sqliteTable("supplier_product_enquiries", {
  id: text("id").primaryKey(),
  listId: text("list_id").notNull(),
  installerUid: text("installer_uid").notNull(),
  supplierUid: text("supplier_uid").notNull(),
  status: text("status").notNull().default("new"),
  message: text("message").notNull().default(""),
  supplierNote: text("supplier_note").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("supplier_product_enquiries_list_supplier_idx").on(table.listId, table.supplierUid),
  index("supplier_product_enquiries_supplier_idx").on(table.supplierUid, table.status, table.updatedAt),
  index("supplier_product_enquiries_installer_idx").on(table.installerUid, table.updatedAt),
]);

export const tradePurchaseOrders = sqliteTable("trade_purchase_orders", {
  id: text("id").primaryKey(),
  orderNumber: text("order_number").notNull(),
  enquiryId: text("enquiry_id").notNull(),
  listId: text("list_id").notNull(),
  installerUid: text("installer_uid").notNull(),
  supplierUid: text("supplier_uid").notNull(),
  status: text("status").notNull().default("submitted"),
  installerReference: text("installer_reference").notNull().default(""),
  supplierReference: text("supplier_reference").notNull().default(""),
  deliveryMethod: text("delivery_method").notNull().default("confirm_with_supplier"),
  deliveryNotes: text("delivery_notes").notNull().default(""),
  supplierNote: text("supplier_note").notNull().default(""),
  expectedAt: text("expected_at").notNull().default(""),
  subtotalCentsExGst: integer("subtotal_cents_ex_gst").notNull().default(0),
  gstCents: integer("gst_cents").notNull().default(0),
  totalCentsIncGst: integer("total_cents_inc_gst").notNull().default(0),
  submittedAt: text("submitted_at").notNull(),
  confirmedAt: text("confirmed_at").notNull().default(""),
  fulfilledAt: text("fulfilled_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_purchase_orders_number_idx").on(table.orderNumber),
  uniqueIndex("trade_purchase_orders_enquiry_idx").on(table.enquiryId),
  index("trade_purchase_orders_installer_idx").on(table.installerUid, table.status, table.updatedAt),
  index("trade_purchase_orders_supplier_idx").on(table.supplierUid, table.status, table.updatedAt),
]);

export const tradePurchaseOrderItems = sqliteTable("trade_purchase_order_items", {
  id: text("id").primaryKey(),
  purchaseOrderId: text("purchase_order_id").notNull(),
  supplierProductId: text("supplier_product_id").notNull(),
  modelNumber: text("model_number").notNull(),
  brand: text("brand").notNull(),
  productName: text("product_name").notNull(),
  unitLabel: text("unit_label").notNull().default("each"),
  quantity: integer("quantity").notNull().default(1),
  fulfilledQuantity: integer("fulfilled_quantity").notNull().default(0),
  unitPriceCentsExGst: integer("unit_price_cents_ex_gst").notNull(),
  warrantyYears: integer("warranty_years").notNull().default(0),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_purchase_order_items_product_idx").on(table.purchaseOrderId, table.supplierProductId),
  index("trade_purchase_order_items_order_idx").on(table.purchaseOrderId),
]);

export const tradePurchaseOrderEvents = sqliteTable("trade_purchase_order_events", {
  id: text("id").primaryKey(),
  purchaseOrderId: text("purchase_order_id").notNull(),
  eventType: text("event_type").notNull(),
  status: text("status").notNull(),
  summary: text("summary").notNull(),
  actorType: text("actor_type").notNull(),
  actorUid: text("actor_uid").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("trade_purchase_order_events_order_idx").on(table.purchaseOrderId, table.createdAt),
]);

export const tradeWarrantyClaims = sqliteTable("trade_warranty_claims", {
  id: text("id").primaryKey(),
  claimNumber: text("claim_number").notNull(),
  purchaseOrderId: text("purchase_order_id").notNull(),
  purchaseOrderItemId: text("purchase_order_item_id").notNull(),
  installerUid: text("installer_uid").notNull(),
  supplierUid: text("supplier_uid").notNull(),
  status: text("status").notNull().default("submitted"),
  issueCategory: text("issue_category").notNull(),
  summary: text("summary").notNull(),
  serialNumber: text("serial_number").notNull().default(""),
  supplierResponse: text("supplier_response").notNull().default(""),
  resolution: text("resolution").notNull().default(""),
  submittedAt: text("submitted_at").notNull(),
  resolvedAt: text("resolved_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_warranty_claims_number_idx").on(table.claimNumber),
  index("trade_warranty_claims_installer_idx").on(table.installerUid, table.status, table.updatedAt),
  index("trade_warranty_claims_supplier_idx").on(table.supplierUid, table.status, table.updatedAt),
  index("trade_warranty_claims_order_idx").on(table.purchaseOrderId, table.updatedAt),
]);

export const complianceOrganisations = sqliteTable("compliance_organisations", {
  id: text("id").primaryKey(),
  organisationCode: text("organisation_code").notNull(),
  legalName: text("legal_name").notNull(),
  tradingName: text("trading_name").notNull().default(""),
  abn: text("abn").notNull().default(""),
  status: text("status").notNull().default("active"),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_organisations_code_idx").on(table.organisationCode),
  index("compliance_organisations_status_name_idx").on(table.status, table.tradingName, table.legalName),
  check("compliance_organisations_status_check", sql`${table.status} IN ('active', 'suspended', 'retired')`),
]);

export const complianceUsers = sqliteTable("compliance_users", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  email: text("email").notNull(),
  displayName: text("display_name").notNull().default(""),
  role: text("role").notNull(),
  permissionsJson: text("permissions_json"),
  status: text("status").notNull().default("active"),
  governanceIdentityVerified: integer("governance_identity_verified").notNull().default(0),
  governanceIdentityVerifiedByUid: text("governance_identity_verified_by_uid").notNull().default(""),
  governanceIdentityVerifiedAt: text("governance_identity_verified_at").notNull().default(""),
  governanceIdentityVerificationBasis: text("governance_identity_verification_basis").notNull().default(""),
  createdByUid: text("created_by_uid").notNull(),
  lastLoginAt: text("last_login_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_users_org_uid_idx").on(table.organisationId, table.firebaseUid),
  uniqueIndex("compliance_users_org_email_idx").on(table.organisationId, sql`${table.email} COLLATE NOCASE`),
  index("compliance_users_uid_status_idx").on(table.firebaseUid, table.status),
  index("compliance_users_org_role_status_idx").on(table.organisationId, table.role, table.status),
  index("compliance_users_org_governance_identity_idx").on(table.organisationId, table.governanceIdentityVerified, table.role, table.status),
  check("compliance_users_role_check", sql`${table.role} IN ('admin', 'case_manager', 'reviewer', 'auditor')`),
  check("compliance_users_permissions_check", sql`${table.permissionsJson} IS NULL OR (json_valid(${table.permissionsJson}) AND json_type(${table.permissionsJson}) = 'array')`),
  check("compliance_users_status_check", sql`${table.status} IN ('active', 'suspended', 'revoked')`),
  check("compliance_users_governance_identity_check", sql`(${table.governanceIdentityVerified} = 0 AND ${table.governanceIdentityVerifiedByUid} = '' AND ${table.governanceIdentityVerifiedAt} = '' AND ${table.governanceIdentityVerificationBasis} = '') OR (${table.governanceIdentityVerified} = 1 AND trim(${table.governanceIdentityVerifiedByUid}) <> '' AND ${table.governanceIdentityVerifiedByUid} <> ${table.firebaseUid} AND trim(${table.governanceIdentityVerifiedAt}) <> '' AND trim(${table.governanceIdentityVerificationBasis}) <> '')`),
]);

export const compliancePrograms = sqliteTable("compliance_programs", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  programCode: text("program_code").notNull(),
  name: text("name").notNull(),
  schemeKind: text("scheme_kind").notNull(),
  jurisdiction: text("jurisdiction").notNull(),
  administeringBody: text("administering_body").notNull(),
  officialSourceUrl: text("official_source_url").notNull(),
  officialSourceTitle: text("official_source_title").notNull(),
  officialSourceVersion: text("official_source_version").notNull().default(""),
  officialSourceSha256: text("official_source_sha256").notNull().default(""),
  officialSourceCheckedAt: text("official_source_checked_at").notNull(),
  publishState: text("publish_state").notNull().default("draft"),
  publicationRequestId: text("publication_request_id").notNull().default(""),
  publicationSnapshotSha256: text("publication_snapshot_sha256").notNull().default(""),
  publishedByUid: text("published_by_uid").notNull().default(""),
  publishedAt: text("published_at").notNull().default(""),
  withdrawnByUid: text("withdrawn_by_uid").notNull().default(""),
  withdrawnAt: text("withdrawn_at").notNull().default(""),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_programs_org_code_idx").on(table.organisationId, table.programCode),
  index("compliance_programs_org_state_idx").on(table.organisationId, table.publishState, table.name),
  index("compliance_programs_scheme_jurisdiction_idx").on(table.schemeKind, table.jurisdiction, table.publishState),
  check("compliance_programs_publish_state_check", sql`${table.publishState} IN ('draft', 'published', 'withdrawn')`),
  check("compliance_programs_jurisdiction_check", sql`${table.jurisdiction} IN ('AU', 'ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA')`),
  check("compliance_programs_source_hash_check", sql`(${table.officialSourceSha256} = '' OR (length(${table.officialSourceSha256}) = 64 AND ${table.officialSourceSha256} NOT GLOB '*[^0-9a-fA-F]*')) AND (${table.publishState} = 'draft' OR length(${table.officialSourceSha256}) = 64)`),
  check("compliance_programs_publication_hash_check", sql`${table.publicationSnapshotSha256} = '' OR (length(${table.publicationSnapshotSha256}) = 64 AND lower(${table.publicationSnapshotSha256}) NOT GLOB '*[^0-9a-f]*')`),
  check("compliance_programs_provenance_check", sql`(${table.publishState} = 'draft' AND ${table.publishedByUid} = '' AND ${table.publishedAt} = '' AND ${table.withdrawnByUid} = '' AND ${table.withdrawnAt} = '') OR (${table.publishState} = 'published' AND trim(${table.publishedByUid}) <> '' AND trim(${table.publishedAt}) <> '' AND ${table.withdrawnByUid} = '' AND ${table.withdrawnAt} = '') OR (${table.publishState} = 'withdrawn' AND trim(${table.publishedByUid}) <> '' AND trim(${table.publishedAt}) <> '' AND trim(${table.withdrawnByUid}) <> '' AND trim(${table.withdrawnAt}) <> '')`),
]);

export const complianceActivityVersions = sqliteTable("compliance_activity_versions", {
  id: text("id").primaryKey(),
  programId: text("program_id").notNull(),
  activityKey: text("activity_key").notNull(),
  version: integer("version").notNull(),
  title: text("title").notNull(),
  serviceCategory: text("service_category").notNull(),
  registryActivityCode: text("registry_activity_code").notNull().default(""),
  specificationPart: text("specification_part").notNull().default(""),
  productCategory: text("product_category").notNull(),
  scenarioCode: text("scenario_code").notNull().default(""),
  scenario: text("scenario").notNull(),
  jurisdiction: text("jurisdiction").notNull(),
  effectiveFrom: text("effective_from").notNull(),
  effectiveTo: text("effective_to").notNull().default(""),
  officialSourceUrl: text("official_source_url").notNull(),
  officialSourceTitle: text("official_source_title").notNull(),
  officialSourceVersion: text("official_source_version").notNull().default(""),
  officialSourceSha256: text("official_source_sha256").notNull().default(""),
  officialSourceCheckedAt: text("official_source_checked_at").notNull(),
  requirementsSnapshot: text("requirements_snapshot").notNull().default("{}"),
  publishState: text("publish_state").notNull().default("draft"),
  publicationRequestId: text("publication_request_id").notNull().default(""),
  publicationSnapshotSha256: text("publication_snapshot_sha256").notNull().default(""),
  calculationApprovalState: text("calculation_approval_state").notNull().default("not_assessed"),
  publishedByUid: text("published_by_uid").notNull().default(""),
  publishedAt: text("published_at").notNull().default(""),
  withdrawnByUid: text("withdrawn_by_uid").notNull().default(""),
  withdrawnAt: text("withdrawn_at").notNull().default(""),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_activity_versions_key_version_idx").on(table.programId, table.activityKey, table.version),
  index("compliance_activity_versions_program_state_idx").on(table.programId, table.publishState, table.effectiveFrom, table.effectiveTo),
  index("compliance_activity_versions_installer_idx").on(table.serviceCategory, table.jurisdiction, table.publishState, table.effectiveFrom),
  index("compliance_activity_versions_registry_idx").on(table.registryActivityCode, table.specificationPart, table.scenarioCode),
  check("compliance_activity_versions_version_check", sql`${table.version} > 0`),
  check("compliance_activity_versions_service_category_check", sql`${table.serviceCategory} IN ('assessment', 'solar', 'battery', 'heating-cooling', 'hot-water', 'draught-proofing', 'insulation', 'glazing', 'window-coverings', 'ev-charging', 'electrical', 'plumbing', 'mounting-hardware', 'controls', 'other')`),
  check("compliance_activity_versions_publish_state_check", sql`${table.publishState} IN ('draft', 'published', 'withdrawn')`),
  check("compliance_activity_versions_jurisdiction_check", sql`${table.jurisdiction} IN ('AU', 'ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA')`),
  check("compliance_activity_versions_calculation_state_check", sql`${table.calculationApprovalState} IN ('not_assessed', 'approved', 'rejected', 'not_applicable')`),
  check("compliance_activity_versions_date_check", sql`date(${table.effectiveFrom}) = ${table.effectiveFrom} AND (${table.effectiveTo} = '' OR (date(${table.effectiveTo}) = ${table.effectiveTo} AND ${table.effectiveTo} >= ${table.effectiveFrom}))`),
  check("compliance_activity_versions_source_hash_check", sql`(${table.officialSourceSha256} = '' OR (length(${table.officialSourceSha256}) = 64 AND ${table.officialSourceSha256} NOT GLOB '*[^0-9a-fA-F]*')) AND (${table.publishState} = 'draft' OR length(${table.officialSourceSha256}) = 64)`),
  check("compliance_activity_versions_publication_hash_check", sql`${table.publicationSnapshotSha256} = '' OR (length(${table.publicationSnapshotSha256}) = 64 AND lower(${table.publicationSnapshotSha256}) NOT GLOB '*[^0-9a-f]*')`),
  check("compliance_activity_versions_requirements_check", sql`json_valid(${table.requirementsSnapshot})`),
  check("compliance_activity_versions_provenance_check", sql`(${table.publishState} = 'draft' AND ${table.publishedByUid} = '' AND ${table.publishedAt} = '' AND ${table.withdrawnByUid} = '' AND ${table.withdrawnAt} = '') OR (${table.publishState} = 'published' AND trim(${table.publishedByUid}) <> '' AND trim(${table.publishedAt}) <> '' AND ${table.withdrawnByUid} = '' AND ${table.withdrawnAt} = '') OR (${table.publishState} = 'withdrawn' AND trim(${table.publishedByUid}) <> '' AND trim(${table.publishedAt}) <> '' AND trim(${table.withdrawnByUid}) <> '' AND trim(${table.withdrawnAt}) <> '')`),
]);

export const complianceCases = sqliteTable("compliance_cases", {
  id: text("id").primaryKey(),
  caseNumber: text("case_number").notNull(),
  organisationId: text("organisation_id").notNull(),
  programId: text("program_id").notNull(),
  workOrderId: text("work_order_id").notNull(),
  complianceIntentId: text("compliance_intent_id").notNull().default(""),
  commercialHandoffId: text("commercial_handoff_id").notNull().default(""),
  acceptedQuoteVersionId: text("accepted_quote_version_id").notNull().default(""),
  acceptedScopeSha256: text("accepted_scope_sha256").notNull().default(""),
  installerUid: text("installer_uid").notNull(),
  activityVersionId: text("activity_version_id").notNull(),
  evidencePolicyVersionId: text("evidence_policy_version_id").notNull(),
  activityDate: text("activity_date").notNull(),
  siteJurisdiction: text("site_jurisdiction").notNull(),
  activitySnapshot: text("activity_snapshot").notNull(),
  status: text("status").notNull().default("draft"),
  evidenceStatus: text("evidence_status").notNull().default("not_started"),
  revision: integer("revision").notNull().default(1),
  createdByType: text("created_by_type").notNull(),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_cases_number_idx").on(table.caseNumber),
  uniqueIndex("compliance_cases_active_intent_idx")
    .on(table.workOrderId, table.complianceIntentId)
    .where(sql`${table.status} <> 'closed'`),
  index("compliance_cases_org_status_idx").on(table.organisationId, table.status, table.evidenceStatus, table.updatedAt),
  index("compliance_cases_work_order_idx").on(table.workOrderId, table.createdAt),
  index("compliance_cases_handoff_idx").on(table.installerUid, table.commercialHandoffId, table.createdAt),
  index("compliance_cases_installer_idx").on(table.installerUid, table.status, table.updatedAt),
  index("compliance_cases_activity_idx").on(table.activityVersionId, table.createdAt),
  index("compliance_cases_evidence_policy_idx").on(table.evidencePolicyVersionId, table.createdAt),
  check("compliance_cases_status_check", sql`${table.status} IN ('draft', 'ready_for_submission', 'submitted', 'in_review', 'changes_requested', 'accepted', 'rejected', 'closed')`),
  check("compliance_cases_evidence_status_check", sql`${table.evidenceStatus} IN ('not_started', 'in_progress', 'complete', 'changes_required', 'verified')`),
  check("compliance_cases_revision_check", sql`${table.revision} > 0`),
  check("compliance_cases_activity_date_check", sql`length(${table.activityDate}) = 10 AND ${table.activityDate} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(${table.activityDate}) = ${table.activityDate}`),
  check("compliance_cases_site_jurisdiction_check", sql`${table.siteJurisdiction} IN ('ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA')`),
  check("compliance_cases_actor_type_check", sql`${table.createdByType} IN ('installer', 'compliance', 'platform')`),
  check("compliance_cases_snapshot_check", sql`json_valid(${table.activitySnapshot})`),
  check("compliance_cases_evidence_policy_check", sql`trim(${table.evidencePolicyVersionId}) <> ''`),
  check("compliance_cases_handoff_hash_check", sql`${table.acceptedScopeSha256} = '' OR (length(${table.acceptedScopeSha256}) = 64 AND lower(${table.acceptedScopeSha256}) NOT GLOB '*[^0-9a-f]*')`),
]);

export const complianceCaseEvents = sqliteTable("compliance_case_events", {
  id: text("id").primaryKey(),
  caseId: text("case_id").notNull(),
  organisationId: text("organisation_id").notNull(),
  eventType: text("event_type").notNull(),
  actorType: text("actor_type").notNull(),
  actorUid: text("actor_uid").notNull(),
  summary: text("summary").notNull(),
  metadata: text("metadata").notNull().default("{}"),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("compliance_case_events_case_time_idx").on(table.caseId, table.createdAt),
  index("compliance_case_events_org_time_idx").on(table.organisationId, table.createdAt),
  check("compliance_case_events_actor_type_check", sql`${table.actorType} IN ('installer', 'compliance', 'platform')`),
  check("compliance_case_events_metadata_check", sql`json_valid(${table.metadata})`),
]);

export const certificatePriceHistory = sqliteTable("certificate_price_history", {
  id: text("id").primaryKey(),
  certificateCode: text("certificate_code").notNull(),
  tradedOn: text("traded_on").notNull(),
  priceCents: integer("price_cents").notNull(),
  sourceUrl: text("source_url").notNull(),
  capturedAt: text("captured_at").notNull(),
}, (table) => [
  uniqueIndex("certificate_price_history_code_date_idx").on(table.certificateCode, table.tradedOn),
  index("certificate_price_history_date_idx").on(table.tradedOn),
]);

export const certificatePriceSyncRuns = sqliteTable("certificate_price_sync_runs", {
  id: text("id").primaryKey(),
  sourceName: text("source_name").notNull(),
  status: text("status").notNull(),
  recordCount: integer("record_count").notNull().default(0),
  message: text("message").notNull().default(""),
  fetchedAt: text("fetched_at").notNull(),
}, (table) => [
  index("certificate_price_sync_runs_status_date_idx").on(table.status, table.fetchedAt),
]);

export const apiPerformanceSamples = sqliteTable("api_performance_samples", {
  id: text("id").primaryKey(),
  routeKey: text("route_key").notNull(),
  method: text("method").notNull(),
  statusCode: integer("status_code").notNull(),
  outcome: text("outcome").notNull(),
  durationMs: integer("duration_ms").notNull(),
  dbDurationMs: integer("db_duration_ms").notNull().default(0),
  resultCount: integer("result_count").notNull().default(0),
  cursorUsed: integer("cursor_used", { mode: "boolean" }).notNull().default(false),
  sampledAt: text("sampled_at").notNull(),
}, (table) => [
  index("api_performance_samples_route_time_idx").on(table.routeKey, table.sampledAt),
  index("api_performance_samples_time_idx").on(table.sampledAt),
  index("api_performance_samples_duration_idx").on(table.durationMs, table.sampledAt),
]);

export const complianceInvitations = sqliteTable("compliance_invitations", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  email: text("email").notNull(),
  displayName: text("display_name").notNull().default(""),
  role: text("role").notNull(),
  permissionsJson: text("permissions_json"),
  status: text("status").notNull().default("pending"),
  invitedByUid: text("invited_by_uid").notNull(),
  expiresAt: text("expires_at").notNull(),
  claimedByUid: text("claimed_by_uid").notNull().default(""),
  claimedAt: text("claimed_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_invitations_org_email_idx")
    .on(table.organisationId, sql`${table.email} COLLATE NOCASE`)
    .where(sql`${table.status} IN ('pending', 'claimed')`),
  index("compliance_invitations_email_status_idx").on(sql`${table.email} COLLATE NOCASE`, table.status, table.expiresAt),
  check("compliance_invitations_role_check", sql`${table.role} IN ('admin', 'case_manager', 'reviewer', 'auditor')`),
  check("compliance_invitations_permissions_check", sql`${table.permissionsJson} IS NULL OR (json_valid(${table.permissionsJson}) AND json_type(${table.permissionsJson}) = 'array')`),
  check("compliance_invitations_status_check", sql`${table.status} IN ('pending', 'claimed', 'revoked', 'expired')`),
  check("compliance_invitations_email_check", sql`length(${table.email}) BETWEEN 3 AND 320 AND ${table.email} = lower(trim(${table.email}))`),
  check("compliance_invitations_claimed_state_check", sql`(${table.status} = 'claimed' AND ${table.claimedByUid} <> '' AND ${table.claimedAt} <> '') OR (${table.status} <> 'claimed' AND ${table.claimedByUid} = '' AND ${table.claimedAt} = '')`),
]);

export const complianceAuditEvents = sqliteTable("compliance_audit_events", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  actorType: text("actor_type").notNull(),
  actorUid: text("actor_uid").notNull(),
  eventType: text("event_type").notNull(),
  targetType: text("target_type").notNull(),
  targetId: text("target_id").notNull(),
  summary: text("summary").notNull(),
  metadata: text("metadata").notNull().default("{}"),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("compliance_audit_events_org_time_idx").on(table.organisationId, table.createdAt, table.id),
  index("compliance_audit_events_target_idx").on(table.organisationId, table.targetType, table.targetId, table.createdAt),
  check("compliance_audit_events_actor_check", sql`${table.actorType} IN ('installer', 'compliance', 'platform')`),
  check("compliance_audit_events_metadata_check", sql`json_valid(${table.metadata})`),
]);

export const complianceWriteGuards = sqliteTable("compliance_write_guards", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  operationId: text("operation_id").notNull(),
  stepNumber: integer("step_number").notNull(),
  verified: integer("verified").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_write_guards_operation_step_idx").on(table.operationId, table.stepNumber),
  index("compliance_write_guards_org_time_idx").on(table.organisationId, table.createdAt, table.id),
  check("compliance_write_guards_step_check", sql`${table.stepNumber} > 0`),
  check("compliance_write_guards_verified_check", sql`${table.verified} = 1`),
]);

export const complianceGovernanceRequests = sqliteTable("compliance_governance_requests", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  targetType: text("target_type").notNull(),
  targetId: text("target_id").notNull(),
  action: text("action").notNull(),
  sealedSnapshot: text("sealed_snapshot").notNull(),
  sealedSnapshotSha256: text("sealed_snapshot_sha256").notNull(),
  status: text("status").notNull().default("pending"),
  requestReason: text("request_reason").notNull(),
  requestedByUid: text("requested_by_uid").notNull(),
  requestedAt: text("requested_at").notNull(),
  reviewedByUid: text("reviewed_by_uid").notNull().default(""),
  reviewedAt: text("reviewed_at").notNull().default(""),
  reviewNote: text("review_note").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_governance_requests_pending_idx")
    .on(table.organisationId, table.targetType, table.targetId, table.action)
    .where(sql`${table.status} = 'pending'`),
  index("compliance_governance_requests_org_status_idx")
    .on(table.organisationId, table.status, table.requestedAt, table.id),
  index("compliance_governance_requests_target_idx")
    .on(table.organisationId, table.targetType, table.targetId, table.requestedAt, table.id),
  check("compliance_governance_requests_target_check", sql`${table.targetType} IN ('program', 'activity', 'evidence_policy')`),
  check("compliance_governance_requests_action_check", sql`${table.action} = 'publish'`),
  check("compliance_governance_requests_snapshot_check", sql`json_valid(${table.sealedSnapshot}) AND length(${table.sealedSnapshotSha256}) = 64 AND lower(${table.sealedSnapshotSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_governance_requests_status_check", sql`${table.status} IN ('pending', 'approved', 'rejected', 'superseded')`),
  check("compliance_governance_requests_reason_check", sql`trim(${table.requestReason}) <> '' AND trim(${table.requestedByUid}) <> ''`),
  check("compliance_governance_requests_review_check", sql`(${table.status} = 'pending' AND ${table.reviewedByUid} = '' AND ${table.reviewedAt} = '' AND ${table.reviewNote} = '') OR (${table.status} IN ('approved', 'rejected') AND trim(${table.reviewedByUid}) <> '' AND ${table.reviewedByUid} <> ${table.requestedByUid} AND trim(${table.reviewedAt}) <> '' AND trim(${table.reviewNote}) <> '') OR (${table.status} = 'superseded' AND ${table.reviewedByUid} = '' AND trim(${table.reviewedAt}) <> '' AND trim(${table.reviewNote}) <> '')`),
]);

export const complianceEvidencePolicyVersions = sqliteTable("compliance_evidence_policy_versions", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  activityVersionId: text("activity_version_id").notNull(),
  version: integer("version").notNull(),
  title: text("title").notNull(),
  officialSourceUrl: text("official_source_url").notNull(),
  officialSourceTitle: text("official_source_title").notNull(),
  officialSourceVersion: text("official_source_version").notNull(),
  officialSourceSha256: text("official_source_sha256").notNull(),
  officialSourceCheckedAt: text("official_source_checked_at").notNull(),
  requirementsComplete: integer("requirements_complete", { mode: "boolean" }).notNull().default(false),
  publishState: text("publish_state").notNull().default("draft"),
  publicationRequestId: text("publication_request_id").notNull().default(""),
  publicationSnapshotSha256: text("publication_snapshot_sha256").notNull().default(""),
  contentRevision: integer("content_revision").notNull().default(1),
  publishedByUid: text("published_by_uid").notNull().default(""),
  publishedAt: text("published_at").notNull().default(""),
  withdrawnByUid: text("withdrawn_by_uid").notNull().default(""),
  withdrawnAt: text("withdrawn_at").notNull().default(""),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_evidence_policies_activity_version_idx").on(table.activityVersionId, table.version),
  index("compliance_evidence_policies_org_state_idx").on(table.organisationId, table.publishState, table.updatedAt),
  check("compliance_evidence_policies_version_check", sql`${table.version} > 0`),
  check("compliance_evidence_policies_content_revision_check", sql`${table.contentRevision} > 0`),
  check("compliance_evidence_policies_state_check", sql`${table.publishState} IN ('draft', 'published', 'withdrawn')`),
  check("compliance_evidence_policies_source_hash_check", sql`length(${table.officialSourceSha256}) = 64 AND lower(${table.officialSourceSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_evidence_policies_publication_hash_check", sql`${table.publicationSnapshotSha256} = '' OR (length(${table.publicationSnapshotSha256}) = 64 AND lower(${table.publicationSnapshotSha256}) NOT GLOB '*[^0-9a-f]*')`),
  check("compliance_evidence_policies_complete_check", sql`${table.requirementsComplete} IN (0, 1)`),
  check("compliance_evidence_policies_provenance_check", sql`(${table.publishState} = 'draft' AND ${table.publishedByUid} = '' AND ${table.publishedAt} = '' AND ${table.withdrawnByUid} = '' AND ${table.withdrawnAt} = '') OR (${table.publishState} = 'published' AND ${table.publishedByUid} <> '' AND ${table.publishedAt} <> '' AND ${table.withdrawnByUid} = '' AND ${table.withdrawnAt} = '') OR (${table.publishState} = 'withdrawn' AND ${table.publishedByUid} <> '' AND ${table.publishedAt} <> '' AND ${table.withdrawnByUid} <> '' AND ${table.withdrawnAt} <> '')`),
]);

export const complianceEvidenceRequirements = sqliteTable("compliance_evidence_requirements", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  policyVersionId: text("policy_version_id").notNull(),
  requirementCode: text("requirement_code").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  evidenceType: text("evidence_type").notNull(),
  captureTiming: text("capture_timing").notNull(),
  minimumCount: integer("minimum_count").notNull().default(1),
  maximumCount: integer("maximum_count").notNull().default(1),
  originalRequired: integer("original_required", { mode: "boolean" }).notNull().default(false),
  metadataRequired: integer("metadata_required", { mode: "boolean" }).notNull().default(false),
  gpsRequired: integer("gps_required", { mode: "boolean" }).notNull().default(false),
  dateStampRequired: integer("date_stamp_required", { mode: "boolean" }).notNull().default(false),
  installerSignatureRequired: integer("installer_signature_required", { mode: "boolean" }).notNull().default(false),
  customerSignatureRequired: integer("customer_signature_required", { mode: "boolean" }).notNull().default(false),
  allowedContentTypes: text("allowed_content_types").notNull().default("[]"),
  conditionSnapshot: text("condition_snapshot").notNull().default("{}"),
  fieldSchema: text("field_schema").notNull().default("{}"),
  sourceCitation: text("source_citation").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_evidence_requirements_policy_code_idx").on(table.policyVersionId, table.requirementCode),
  index("compliance_evidence_requirements_policy_order_idx").on(table.policyVersionId, table.sortOrder, table.requirementCode),
  check("compliance_evidence_requirements_types_check", sql`${table.evidenceType} IN ('photo', 'document', 'declaration', 'signature', 'licence', 'invoice', 'payment', 'product', 'serial', 'decommission', 'location', 'other')`),
  check("compliance_evidence_requirements_timing_check", sql`${table.captureTiming} IN ('pre_install', 'during_install', 'post_install', 'any', 'periodic')`),
  check("compliance_evidence_requirements_json_check", sql`json_valid(${table.allowedContentTypes}) AND json_valid(${table.conditionSnapshot}) AND json_valid(${table.fieldSchema})`),
  check("compliance_evidence_requirements_cardinality_check", sql`${table.minimumCount} >= 0 AND (${table.maximumCount} = 0 OR ${table.maximumCount} >= ${table.minimumCount})`),
  check("compliance_evidence_requirements_flags_check", sql`${table.originalRequired} IN (0, 1) AND ${table.metadataRequired} IN (0, 1) AND ${table.gpsRequired} IN (0, 1) AND ${table.dateStampRequired} IN (0, 1) AND ${table.installerSignatureRequired} IN (0, 1) AND ${table.customerSignatureRequired} IN (0, 1)`),
]);

export const complianceParticipants = sqliteTable("compliance_participants", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  participantType: text("participant_type").notNull(),
  externalReference: text("external_reference").notNull().default(""),
  legalName: text("legal_name").notNull(),
  tradingName: text("trading_name").notNull().default(""),
  abn: text("abn").notNull().default(""),
  contactEmail: text("contact_email").notNull().default(""),
  status: text("status").notNull().default("pending"),
  effectiveFrom: text("effective_from").notNull().default(""),
  effectiveTo: text("effective_to").notNull().default(""),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("compliance_participants_org_status_idx").on(table.organisationId, table.participantType, table.status, table.tradingName),
  uniqueIndex("compliance_participants_external_idx").on(table.organisationId, table.externalReference).where(sql`${table.externalReference} <> ''`),
  check("compliance_participants_type_check", sql`${table.participantType} IN ('installer', 'retailer', 'aggregator', 'auditor', 'supplier', 'agent')`),
  check("compliance_participants_status_check", sql`${table.status} IN ('pending', 'active', 'suspended', 'expired', 'retired')`),
]);

export const complianceParticipantAbilities = sqliteTable("compliance_participant_abilities", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  participantId: text("participant_id").notNull(),
  programId: text("program_id").notNull().default(""),
  activityVersionId: text("activity_version_id").notNull().default(""),
  abilityCode: text("ability_code").notNull(),
  abilityRole: text("ability_role").notNull(),
  status: text("status").notNull().default("pending"),
  effectiveFrom: text("effective_from").notNull(),
  effectiveTo: text("effective_to").notNull().default(""),
  evidenceSnapshot: text("evidence_snapshot").notNull().default("{}"),
  approvedByUid: text("approved_by_uid").notNull().default(""),
  approvedAt: text("approved_at").notNull().default(""),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_participant_abilities_key_idx").on(table.participantId, table.abilityCode, table.effectiveFrom),
  index("compliance_participant_abilities_expiry_idx").on(table.organisationId, table.status, table.effectiveTo, table.participantId),
  check("compliance_participant_abilities_status_check", sql`${table.status} IN ('pending', 'active', 'suspended', 'expired', 'revoked')`),
  check("compliance_participant_abilities_evidence_check", sql`json_valid(${table.evidenceSnapshot})`),
]);

export const complianceCaseAssignments = sqliteTable("compliance_case_assignments", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  caseId: text("case_id").notNull(),
  complianceUserId: text("compliance_user_id").notNull(),
  assignmentRole: text("assignment_role").notNull(),
  status: text("status").notNull().default("assigned"),
  assignedByUid: text("assigned_by_uid").notNull(),
  assignedAt: text("assigned_at").notNull(),
  releasedAt: text("released_at").notNull().default(""),
  completedAt: text("completed_at").notNull().default(""),
}, (table) => [
  uniqueIndex("compliance_case_assignments_active_role_idx").on(table.caseId, table.complianceUserId, table.assignmentRole),
  index("compliance_case_assignments_user_status_idx").on(table.organisationId, table.complianceUserId, table.status, table.assignedAt),
  check("compliance_case_assignments_role_check", sql`${table.assignmentRole} IN ('case_manager', 'primary_reviewer', 'secondary_reviewer', 'auditor')`),
  check("compliance_case_assignments_status_check", sql`${table.status} IN ('assigned', 'released', 'completed')`),
]);

export const complianceCaseTasks = sqliteTable("compliance_case_tasks", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  caseId: text("case_id").notNull(),
  taskType: text("task_type").notNull(),
  title: text("title").notNull(),
  detail: text("detail").notNull().default(""),
  priority: text("priority").notNull().default("normal"),
  status: text("status").notNull().default("open"),
  assigneeUserId: text("assignee_user_id").notNull().default(""),
  dueAt: text("due_at").notNull().default(""),
  createdByUid: text("created_by_uid").notNull(),
  completedByUid: text("completed_by_uid").notNull().default(""),
  completedAt: text("completed_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("compliance_case_tasks_queue_idx").on(table.organisationId, table.status, table.priority, table.dueAt, table.createdAt),
  index("compliance_case_tasks_case_idx").on(table.caseId, table.status, table.createdAt),
  check("compliance_case_tasks_type_check", sql`${table.taskType} IN ('evidence', 'review', 'correction', 'submission', 'reconciliation', 'participant', 'general')`),
  check("compliance_case_tasks_priority_check", sql`${table.priority} IN ('low', 'normal', 'high', 'urgent')`),
  check("compliance_case_tasks_status_check", sql`${table.status} IN ('open', 'in_progress', 'blocked', 'completed', 'cancelled')`),
]);

export const complianceCaseEvidence = sqliteTable("compliance_case_evidence", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  caseId: text("case_id").notNull(),
  requirementId: text("requirement_id").notNull(),
  jobMediaId: text("job_media_id").notNull().default(""),
  supersedesEvidenceId: text("supersedes_evidence_id").notNull().default(""),
  sourceType: text("source_type").notNull(),
  status: text("status").notNull().default("received"),
  objectKey: text("object_key").notNull(),
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  originalSha256: text("original_sha256").notNull(),
  evidenceEnvelope: text("evidence_envelope").notNull(),
  receivedByType: text("received_by_type").notNull(),
  receivedByUid: text("received_by_uid").notNull(),
  receivedAt: text("received_at").notNull(),
  reviewedByUid: text("reviewed_by_uid").notNull().default(""),
  reviewedAt: text("reviewed_at").notNull().default(""),
  retentionUntil: text("retention_until").notNull().default(""),
  legalHold: integer("legal_hold", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_case_evidence_job_media_idx").on(table.jobMediaId).where(sql`${table.jobMediaId} <> ''`),
  uniqueIndex("compliance_case_evidence_active_original_idx")
    .on(table.organisationId, table.caseId, table.requirementId, table.originalSha256)
    .where(sql`${table.originalSha256} <> '' AND ${table.status} IN ('received', 'under_review', 'accepted')`),
  index("compliance_case_evidence_case_requirement_idx").on(table.caseId, table.requirementId, table.status, table.receivedAt),
  index("compliance_case_evidence_review_idx").on(table.organisationId, table.status, table.receivedAt),
  check("compliance_case_evidence_source_check", sql`${table.sourceType} IN ('field_app', 'installer_upload', 'customer_upload', 'import', 'registry')`),
  check("compliance_case_evidence_status_check", sql`${table.status} IN ('received', 'under_review', 'accepted', 'rejected', 'superseded', 'withdrawn')`),
  check("compliance_case_evidence_envelope_check", sql`json_valid(${table.evidenceEnvelope})`),
  check("compliance_case_evidence_original_hash_check", sql`length(${table.originalSha256}) = 64 AND lower(${table.originalSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_case_evidence_size_check", sql`${table.sizeBytes} > 0`),
]);

export const complianceCaseFindings = sqliteTable("compliance_case_findings", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  caseId: text("case_id").notNull(),
  evidenceId: text("evidence_id").notNull().default(""),
  requirementId: text("requirement_id").notNull().default(""),
  findingCode: text("finding_code").notNull(),
  severity: text("severity").notNull(),
  description: text("description").notNull(),
  status: text("status").notNull().default("open"),
  raisedByUid: text("raised_by_uid").notNull(),
  raisedAt: text("raised_at").notNull(),
  resolvedByUid: text("resolved_by_uid").notNull().default(""),
  resolvedAt: text("resolved_at").notNull().default(""),
  resolutionNote: text("resolution_note").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("compliance_case_findings_case_status_idx").on(table.caseId, table.status, table.severity, table.raisedAt),
  index("compliance_case_findings_org_status_idx").on(table.organisationId, table.status, table.severity, table.raisedAt),
  check("compliance_case_findings_severity_check", sql`${table.severity} IN ('information', 'minor', 'major', 'critical')`),
  check("compliance_case_findings_status_check", sql`${table.status} IN ('open', 'resolved', 'waived')`),
]);

export const complianceCaseDecisions = sqliteTable("compliance_case_decisions", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  caseId: text("case_id").notNull(),
  caseRevision: integer("case_revision").notNull(),
  decisionType: text("decision_type").notNull(),
  outcome: text("outcome").notNull(),
  basisSnapshot: text("basis_snapshot").notNull(),
  primaryReviewerUid: text("primary_reviewer_uid").notNull(),
  secondaryReviewerUid: text("secondary_reviewer_uid").notNull().default(""),
  decidedAt: text("decided_at").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("compliance_case_decisions_case_time_idx").on(table.caseId, table.decidedAt, table.id),
  index("compliance_case_decisions_case_revision_idx").on(table.caseId, table.caseRevision, table.decisionType, table.decidedAt, table.id),
  check("compliance_case_decisions_revision_check", sql`${table.caseRevision} > 0`),
  check("compliance_case_decisions_type_check", sql`${table.decisionType} IN ('evidence_complete', 'eligibility', 'ready_to_submit', 'submission_outcome', 'case_closure')`),
  check("compliance_case_decisions_outcome_check", sql`${table.outcome} IN ('approved', 'rejected', 'changes_required', 'withdrawn')`),
  check("compliance_case_decisions_basis_check", sql`json_valid(${table.basisSnapshot})`),
  check("compliance_case_decisions_dual_control_check", sql`${table.outcome} <> 'approved' OR ${table.decisionType} NOT IN ('eligibility', 'ready_to_submit') OR (${table.secondaryReviewerUid} <> '' AND ${table.secondaryReviewerUid} <> ${table.primaryReviewerUid})`),
]);

export const complianceDecisionRequests = sqliteTable("compliance_decision_requests", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  caseId: text("case_id").notNull(),
  caseRevision: integer("case_revision").notNull(),
  decisionType: text("decision_type").notNull(),
  outcome: text("outcome").notNull(),
  basisSnapshot: text("basis_snapshot").notNull(),
  status: text("status").notNull().default("pending"),
  primaryReviewerUid: text("primary_reviewer_uid").notNull(),
  secondaryReviewerUid: text("secondary_reviewer_uid").notNull().default(""),
  reviewedAt: text("reviewed_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("compliance_decision_requests_case_status_idx").on(table.caseId, table.caseRevision, table.status, table.createdAt, table.id),
  index("compliance_decision_requests_org_status_idx").on(table.organisationId, table.status, table.createdAt, table.id),
  check("compliance_decision_requests_revision_check", sql`${table.caseRevision} > 0`),
  check("compliance_decision_requests_type_check", sql`${table.decisionType} IN ('eligibility', 'ready_to_submit')`),
  check("compliance_decision_requests_outcome_check", sql`${table.outcome} = 'approved'`),
  check("compliance_decision_requests_basis_check", sql`json_valid(${table.basisSnapshot})`),
  check("compliance_decision_requests_state_check", sql`${table.status} IN ('pending', 'approved', 'rejected', 'withdrawn')`),
  check("compliance_decision_requests_reviewer_check", sql`(${table.status} = 'pending' AND ${table.secondaryReviewerUid} = '' AND ${table.reviewedAt} = '') OR (${table.status} <> 'pending' AND ${table.secondaryReviewerUid} <> '' AND ${table.secondaryReviewerUid} <> ${table.primaryReviewerUid} AND ${table.reviewedAt} <> '')`),
]);

export const complianceEquipmentRecords = sqliteTable("compliance_equipment_records", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  caseId: text("case_id").notNull(),
  recordType: text("record_type").notNull(),
  manufacturer: text("manufacturer").notNull().default(""),
  model: text("model").notNull().default(""),
  serialNumber: text("serial_number").notNull().default(""),
  productRegistry: text("product_registry").notNull().default(""),
  productReference: text("product_reference").notNull().default(""),
  quantity: integer("quantity").notNull().default(1),
  status: text("status").notNull(),
  evidenceSnapshot: text("evidence_snapshot").notNull().default("{}"),
  recordedByUid: text("recorded_by_uid").notNull(),
  recordedAt: text("recorded_at").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("compliance_equipment_case_type_idx").on(table.caseId, table.recordType, table.status, table.recordedAt),
  index("compliance_equipment_serial_idx").on(table.organisationId, table.serialNumber, table.status),
  check("compliance_equipment_type_check", sql`${table.recordType} IN ('installed', 'decommissioned', 'stock')`),
  check("compliance_equipment_status_check", sql`${table.status} IN ('expected', 'received', 'installed', 'decommissioned', 'removed', 'returned', 'scrapped')`),
  check("compliance_equipment_quantity_check", sql`${table.quantity} > 0`),
  check("compliance_equipment_evidence_check", sql`json_valid(${table.evidenceSnapshot})`),
]);

export const complianceCalculatorVersions = sqliteTable("compliance_calculator_versions", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  activityVersionId: text("activity_version_id").notNull(),
  calculatorKey: text("calculator_key").notNull(),
  version: integer("version").notNull(),
  title: text("title").notNull(),
  outputType: text("output_type").notNull(),
  specification: text("specification").notNull(),
  roundingPolicy: text("rounding_policy").notNull(),
  officialSourceUrl: text("official_source_url").notNull(),
  officialSourceVersion: text("official_source_version").notNull(),
  officialSourceSha256: text("official_source_sha256").notNull(),
  approvalState: text("approval_state").notNull().default("draft"),
  primaryApproverUid: text("primary_approver_uid").notNull().default(""),
  secondaryApproverUid: text("secondary_approver_uid").notNull().default(""),
  approvedAt: text("approved_at").notNull().default(""),
  withdrawnAt: text("withdrawn_at").notNull().default(""),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_calculator_versions_key_idx").on(table.activityVersionId, table.calculatorKey, table.version),
  index("compliance_calculator_versions_state_idx").on(table.organisationId, table.approvalState, table.updatedAt),
  check("compliance_calculator_versions_version_check", sql`${table.version} > 0`),
  check("compliance_calculator_versions_state_check", sql`${table.approvalState} IN ('draft', 'testing', 'approved', 'blocked', 'withdrawn')`),
  check("compliance_calculator_versions_specification_check", sql`json_valid(${table.specification})`),
  check("compliance_calculator_versions_source_hash_check", sql`length(${table.officialSourceSha256}) = 64 AND lower(${table.officialSourceSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_calculator_versions_dual_control_check", sql`${table.approvalState} <> 'approved' OR (${table.primaryApproverUid} <> '' AND ${table.secondaryApproverUid} <> '' AND ${table.primaryApproverUid} <> ${table.secondaryApproverUid} AND ${table.approvedAt} <> '')`),
]);

export const complianceCalculatorTestVectors = sqliteTable("compliance_calculator_test_vectors", {
  id: text("id").primaryKey(),
  calculatorVersionId: text("calculator_version_id").notNull(),
  vectorKey: text("vector_key").notNull(),
  inputSnapshot: text("input_snapshot").notNull(),
  expectedOutput: text("expected_output").notNull(),
  toleranceSnapshot: text("tolerance_snapshot").notNull().default("{}"),
  sourceCitation: text("source_citation").notNull(),
  lastResult: text("last_result").notNull().default("not_run"),
  lastRunAt: text("last_run_at").notNull().default(""),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_calculator_vectors_key_idx").on(table.calculatorVersionId, table.vectorKey),
  check("compliance_calculator_vectors_json_check", sql`json_valid(${table.inputSnapshot}) AND json_valid(${table.expectedOutput}) AND json_valid(${table.toleranceSnapshot})`),
  check("compliance_calculator_vectors_result_check", sql`${table.lastResult} IN ('not_run', 'passed', 'failed')`),
]);

export const complianceCalculatorAuthoringReceipts = sqliteTable("compliance_calculator_authoring_receipts", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  clientRequestId: text("client_request_id").notNull(),
  requestSha256: text("request_sha256").notNull(),
  calculatorVersionId: text("calculator_version_id").notNull(),
  activityVersionId: text("activity_version_id").notNull(),
  sourceArtifactId: text("source_artifact_id").notNull(),
  activitySourceBindingId: text("activity_source_binding_id").notNull(),
  calculatorSourceBindingId: text("calculator_source_binding_id").notNull(),
  sourceArtifactSha256: text("source_artifact_sha256").notNull(),
  specificationSha256: text("specification_sha256").notNull(),
  engineContractHash: text("engine_contract_hash").notNull(),
  authoringContractSha256: text("authoring_contract_sha256").notNull(),
  authoringState: text("authoring_state").notNull().default("pending_review"),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_calculator_authoring_org_request_idx")
    .on(table.organisationId, table.clientRequestId),
  uniqueIndex("compliance_calculator_authoring_version_idx")
    .on(table.calculatorVersionId),
  index("compliance_calculator_authoring_org_state_idx")
    .on(table.organisationId, table.authoringState, table.createdAt),
  check("compliance_calculator_authoring_state_check", sql`${table.authoringState} = 'pending_review'`),
  check("compliance_calculator_authoring_hashes_check", sql`length(${table.requestSha256}) = 64 AND lower(${table.requestSha256}) NOT GLOB '*[^0-9a-f]*' AND length(${table.sourceArtifactSha256}) = 64 AND lower(${table.sourceArtifactSha256}) NOT GLOB '*[^0-9a-f]*' AND length(${table.specificationSha256}) = 64 AND lower(${table.specificationSha256}) NOT GLOB '*[^0-9a-f]*' AND ${table.engineContractHash} LIKE 'sha256:%' AND length(${table.engineContractHash}) = 71 AND lower(substr(${table.engineContractHash}, 8)) NOT GLOB '*[^0-9a-f]*' AND length(${table.authoringContractSha256}) = 64 AND lower(${table.authoringContractSha256}) NOT GLOB '*[^0-9a-f]*'`),
]);

export const complianceCalculatorVectorAuthoringReceipts = sqliteTable("compliance_calculator_vector_authoring_receipts", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  clientRequestId: text("client_request_id").notNull(),
  requestSha256: text("request_sha256").notNull(),
  vectorId: text("vector_id").notNull(),
  calculatorVersionId: text("calculator_version_id").notNull(),
  sourceArtifactId: text("source_artifact_id").notNull(),
  activitySourceBindingId: text("activity_source_binding_id").notNull(),
  sourceArtifactSha256: text("source_artifact_sha256").notNull(),
  inputSha256: text("input_sha256").notNull(),
  expectedOutputSha256: text("expected_output_sha256").notNull(),
  sourceCitationSha256: text("source_citation_sha256").notNull(),
  vectorContractSha256: text("vector_contract_sha256").notNull(),
  authoringState: text("authoring_state").notNull().default("pending_review"),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_calculator_vector_authoring_org_request_idx")
    .on(table.organisationId, table.clientRequestId),
  uniqueIndex("compliance_calculator_vector_authoring_vector_idx")
    .on(table.vectorId),
  index("compliance_calculator_vector_authoring_parent_idx")
    .on(table.organisationId, table.calculatorVersionId, table.createdAt),
  check("compliance_calculator_vector_authoring_state_check", sql`${table.authoringState} = 'pending_review'`),
  check("compliance_calculator_vector_authoring_hashes_check", sql`length(${table.requestSha256}) = 64 AND lower(${table.requestSha256}) NOT GLOB '*[^0-9a-f]*' AND length(${table.sourceArtifactSha256}) = 64 AND lower(${table.sourceArtifactSha256}) NOT GLOB '*[^0-9a-f]*' AND length(${table.inputSha256}) = 64 AND lower(${table.inputSha256}) NOT GLOB '*[^0-9a-f]*' AND length(${table.expectedOutputSha256}) = 64 AND lower(${table.expectedOutputSha256}) NOT GLOB '*[^0-9a-f]*' AND length(${table.sourceCitationSha256}) = 64 AND lower(${table.sourceCitationSha256}) NOT GLOB '*[^0-9a-f]*' AND length(${table.vectorContractSha256}) = 64 AND lower(${table.vectorContractSha256}) NOT GLOB '*[^0-9a-f]*'`),
]);

export const complianceCalculationRuns = sqliteTable("compliance_calculation_runs", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  caseId: text("case_id").notNull(),
  caseRevision: integer("case_revision").notNull(),
  calculatorVersionId: text("calculator_version_id").notNull(),
  inputSnapshot: text("input_snapshot").notNull(),
  outputSnapshot: text("output_snapshot").notNull().default("{}"),
  status: text("status").notNull().default("blocked"),
  blockedReason: text("blocked_reason").notNull().default(""),
  runByUid: text("run_by_uid").notNull(),
  runAt: text("run_at").notNull(),
  verifiedByUid: text("verified_by_uid").notNull().default(""),
  verifiedAt: text("verified_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("compliance_calculation_runs_case_idx").on(table.caseId, table.caseRevision, table.runAt),
  check("compliance_calculation_runs_revision_check", sql`${table.caseRevision} > 0`),
  check("compliance_calculation_runs_status_check", sql`${table.status} IN ('blocked', 'calculated', 'verified', 'rejected')`),
  check("compliance_calculation_runs_json_check", sql`json_valid(${table.inputSnapshot}) AND json_valid(${table.outputSnapshot})`),
]);

export const complianceSubmissionBatches = sqliteTable("compliance_submission_batches", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  programId: text("program_id").notNull(),
  batchNumber: text("batch_number").notNull(),
  externalReference: text("external_reference").notNull().default(""),
  format: text("format").notNull(),
  status: text("status").notNull().default("draft"),
  payloadSha256: text("payload_sha256").notNull().default(""),
  caseCount: integer("case_count").notNull().default(0),
  certificateQuantity: integer("certificate_quantity").notNull().default(0),
  createdByUid: text("created_by_uid").notNull(),
  exportedAt: text("exported_at").notNull().default(""),
  submittedAt: text("submitted_at").notNull().default(""),
  reconciledAt: text("reconciled_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_submission_batches_number_idx").on(table.organisationId, table.batchNumber),
  index("compliance_submission_batches_queue_idx").on(table.organisationId, table.status, table.createdAt),
  check("compliance_submission_batches_format_check", sql`${table.format} IN ('json', 'csv', 'manual', 'api')`),
  check("compliance_submission_batches_status_check", sql`${table.status} IN ('draft', 'ready', 'exported', 'submitted', 'partially_accepted', 'accepted', 'rejected', 'reconciled', 'cancelled')`),
  check("compliance_submission_batches_payload_hash_check", sql`${table.payloadSha256} = '' OR (length(${table.payloadSha256}) = 64 AND lower(${table.payloadSha256}) NOT GLOB '*[^0-9a-f]*')`),
  check("compliance_submission_batches_counts_check", sql`${table.caseCount} >= 0 AND ${table.certificateQuantity} >= 0`),
]);

export const complianceSubmissionBatchItems = sqliteTable("compliance_submission_batch_items", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  batchId: text("batch_id").notNull(),
  caseId: text("case_id").notNull(),
  caseRevision: integer("case_revision").notNull(),
  status: text("status").notNull().default("staged"),
  externalReference: text("external_reference").notNull().default(""),
  resultSnapshot: text("result_snapshot").notNull().default("{}"),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_submission_batch_items_case_idx").on(table.batchId, table.caseId),
  index("compliance_submission_batch_items_status_idx").on(table.batchId, table.status, table.createdAt),
  check("compliance_submission_batch_items_revision_check", sql`${table.caseRevision} > 0`),
  check("compliance_submission_batch_items_status_check", sql`${table.status} IN ('staged', 'submitted', 'accepted', 'rejected', 'correction_required', 'removed')`),
  check("compliance_submission_batch_items_result_check", sql`json_valid(${table.resultSnapshot})`),
]);

export const complianceSubmissionArtifacts = sqliteTable("compliance_submission_artifacts", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  batchId: text("batch_id").notNull(),
  artifactType: text("artifact_type").notNull(),
  objectKey: text("object_key").notNull(),
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  sha256: text("sha256").notNull(),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("compliance_submission_artifacts_batch_idx").on(table.batchId, table.createdAt),
  check("compliance_submission_artifacts_type_check", sql`${table.artifactType} IN ('export_json', 'export_csv', 'submission_receipt', 'response_file', 'reconciliation_report')`),
  check("compliance_submission_artifacts_hash_check", sql`${table.sizeBytes} > 0 AND length(${table.sha256}) = 64 AND lower(${table.sha256}) NOT GLOB '*[^0-9a-f]*'`),
]);

export const complianceSubmissionResponses = sqliteTable("compliance_submission_responses", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  batchId: text("batch_id").notNull(),
  batchItemId: text("batch_item_id").notNull().default(""),
  responseType: text("response_type").notNull(),
  responseCode: text("response_code").notNull().default(""),
  message: text("message").notNull(),
  payloadSnapshot: text("payload_snapshot").notNull().default("{}"),
  occurredAt: text("occurred_at").notNull(),
  recordedByUid: text("recorded_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("compliance_submission_responses_batch_idx").on(table.batchId, table.occurredAt, table.id),
  check("compliance_submission_responses_type_check", sql`${table.responseType} IN ('accepted', 'rejected', 'warning', 'error', 'duplicate')`),
  check("compliance_submission_responses_payload_check", sql`json_valid(${table.payloadSnapshot})`),
]);

export const complianceCertificateLots = sqliteTable("compliance_certificate_lots", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  programId: text("program_id").notNull(),
  batchId: text("batch_id").notNull().default(""),
  certificateType: text("certificate_type").notNull(),
  registryLotReference: text("registry_lot_reference").notNull().default(""),
  quantity: integer("quantity").notNull(),
  status: text("status").notNull().default("pending"),
  vintageFrom: text("vintage_from").notNull().default(""),
  vintageTo: text("vintage_to").notNull().default(""),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("compliance_certificate_lots_inventory_idx").on(table.organisationId, table.certificateType, table.status, table.createdAt),
  check("compliance_certificate_lots_quantity_check", sql`${table.quantity} >= 0`),
  check("compliance_certificate_lots_status_check", sql`${table.status} IN ('pending', 'created', 'available', 'reserved', 'traded', 'retired', 'cancelled')`),
]);

export const complianceTrades = sqliteTable("compliance_trades", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  certificateLotId: text("certificate_lot_id").notNull(),
  counterpartyReference: text("counterparty_reference").notNull(),
  quantity: integer("quantity").notNull(),
  unitPriceCents: integer("unit_price_cents").notNull(),
  tradeDate: text("trade_date").notNull(),
  status: text("status").notNull().default("pending"),
  externalReference: text("external_reference").notNull().default(""),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("compliance_trades_status_idx").on(table.organisationId, table.status, table.tradeDate),
  check("compliance_trades_quantity_price_check", sql`${table.quantity} > 0 AND ${table.unitPriceCents} >= 0`),
  check("compliance_trades_status_check", sql`${table.status} IN ('pending', 'confirmed', 'settled', 'cancelled')`),
]);

export const complianceSettlements = sqliteTable("compliance_settlements", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  tradeId: text("trade_id").notNull(),
  grossCents: integer("gross_cents").notNull(),
  feeCents: integer("fee_cents").notNull().default(0),
  netCents: integer("net_cents").notNull(),
  dueDate: text("due_date").notNull(),
  settledAt: text("settled_at").notNull().default(""),
  status: text("status").notNull().default("pending"),
  externalReference: text("external_reference").notNull().default(""),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("compliance_settlements_status_idx").on(table.organisationId, table.status, table.dueDate),
  uniqueIndex("compliance_settlements_active_trade_idx")
    .on(table.tradeId)
    .where(sql`${table.status} <> 'cancelled'`),
  check("compliance_settlements_status_check", sql`${table.status} IN ('pending', 'processing', 'settled', 'failed', 'cancelled')`),
  check("compliance_settlements_money_check", sql`${table.grossCents} >= 0 AND ${table.feeCents} >= 0 AND ${table.netCents} >= 0`),
  check("compliance_settlements_totals_check", sql`${table.netCents} = ${table.grossCents} - ${table.feeCents}`),
]);

export const compliancePilotRuns = sqliteTable("compliance_pilot_runs", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  programCode: text("program_code").notNull(),
  name: text("name").notNull(),
  seedVersion: text("seed_version").notNull(),
  recordMode: text("record_mode").notNull().default("synthetic_test"),
  status: text("status").notNull().default("provisioning"),
  installerTarget: integer("installer_target").notNull().default(10),
  techniciansPerInstaller: integer("technicians_per_installer").notNull().default(3),
  jobsPerTechnician: integer("jobs_per_technician").notNull().default(10),
  activityCatalogueSha256: text("activity_catalogue_sha256").notNull(),
  sourceManifestSha256: text("source_manifest_sha256").notNull(),
  ruleImportStatus: text("rule_import_status").notNull().default("captured_pending_independent_review"),
  lookupStatus: text("lookup_status").notNull().default("contracts_ready_live_sources_blocked"),
  evidenceStatus: text("evidence_status").notNull().default("transport_contract_ready_physical_acceptance_blocked"),
  calculatorStatus: text("calculator_status").notNull().default("typed_contract_ready_formula_blocked"),
  connectorStatus: text("connector_status").notNull().default("dry_run_only"),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  activatedAt: text("activated_at").notNull().default(""),
  archivedAt: text("archived_at").notNull().default(""),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_pilot_runs_org_seed_idx").on(table.organisationId, table.programCode, table.seedVersion),
  index("compliance_pilot_runs_org_status_idx").on(table.organisationId, table.status, table.updatedAt),
  check("compliance_pilot_runs_record_mode_check", sql`${table.recordMode} = 'synthetic_test'`),
  check("compliance_pilot_runs_status_check", sql`${table.status} IN ('provisioning', 'active', 'archived')`),
  check("compliance_pilot_runs_shape_check", sql`${table.installerTarget} = 10 AND ${table.techniciansPerInstaller} = 3 AND ${table.jobsPerTechnician} = 10`),
  check("compliance_pilot_runs_hash_check", sql`length(${table.activityCatalogueSha256}) = 64 AND lower(${table.activityCatalogueSha256}) NOT GLOB '*[^0-9a-f]*' AND length(${table.sourceManifestSha256}) = 64 AND lower(${table.sourceManifestSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_pilot_runs_lifecycle_check", sql`(${table.status} = 'provisioning' AND ${table.activatedAt} = '' AND ${table.archivedAt} = '') OR (${table.status} = 'active' AND trim(${table.activatedAt}) <> '' AND ${table.archivedAt} = '') OR (${table.status} = 'archived' AND trim(${table.archivedAt}) <> '')`),
]);

export const compliancePilotSourceInstruments = sqliteTable("compliance_pilot_source_instruments", {
  id: text("id").primaryKey(),
  pilotRunId: text("pilot_run_id").notNull(),
  sourceKey: text("source_key").notNull(),
  sourceKind: text("source_kind").notNull(),
  title: text("title").notNull(),
  officialSourceUrl: text("official_source_url").notNull(),
  officialVersion: text("official_version").notNull().default(""),
  effectiveFrom: text("effective_from").notNull().default(""),
  effectiveTo: text("effective_to").notNull().default(""),
  officialSourceSha256: text("official_source_sha256").notNull().default(""),
  hashStatus: text("hash_status").notNull(),
  verificationStatus: text("verification_status").notNull().default("pending_independent_review"),
  sourcePriority: integer("source_priority").notNull(),
  capturedAt: text("captured_at").notNull(),
  verifiedByUid: text("verified_by_uid").notNull().default(""),
  verifiedAt: text("verified_at").notNull().default(""),
  verificationNote: text("verification_note").notNull().default(""),
}, (table) => [
  uniqueIndex("compliance_pilot_source_key_idx").on(table.pilotRunId, table.sourceKey),
  index("compliance_pilot_source_status_idx").on(table.pilotRunId, table.verificationStatus, table.sourcePriority),
]);

export const compliancePilotControlOptions = sqliteTable("compliance_pilot_control_options", {
  id: text("id").primaryKey(),
  pilotRunId: text("pilot_run_id").notNull(),
  controlType: text("control_type").notNull(),
  optionCode: text("option_code").notNull(),
  label: text("label").notNull(),
  optionOrder: integer("option_order").notNull(),
  effectiveFrom: text("effective_from").notNull(),
  effectiveTo: text("effective_to").notNull().default(""),
  sourceKey: text("source_key").notNull(),
  liveLookupEnabled: integer("live_lookup_enabled", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_pilot_control_option_idx").on(table.pilotRunId, table.controlType, table.optionCode),
  index("compliance_pilot_control_type_idx").on(table.pilotRunId, table.controlType, table.optionOrder),
]);

export const compliancePilotEvidenceContracts = sqliteTable("compliance_pilot_evidence_contracts", {
  id: text("id").primaryKey(),
  pilotRunId: text("pilot_run_id").notNull(),
  requirementCode: text("requirement_code").notNull(),
  title: text("title").notNull(),
  evidenceKind: text("evidence_kind").notNull(),
  captureTiming: text("capture_timing").notNull(),
  originalRequired: integer("original_required", { mode: "boolean" }).notNull().default(true),
  metadataRequired: integer("metadata_required", { mode: "boolean" }).notNull().default(true),
  gpsRequired: integer("gps_required", { mode: "boolean" }).notNull().default(false),
  minimumCount: integer("minimum_count").notNull().default(1),
  maximumCount: integer("maximum_count").notNull().default(1),
  allowedContentTypes: text("allowed_content_types").notNull().default("[]"),
  contractScope: text("contract_scope").notNull().default("transport_validation_only"),
  governmentRequirementStatus: text("government_requirement_status").notNull().default("not_transcribed"),
  sourceKey: text("source_key").notNull(),
  optionOrder: integer("option_order").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_pilot_evidence_contract_idx").on(table.pilotRunId, table.requirementCode),
  index("compliance_pilot_evidence_order_idx").on(table.pilotRunId, table.optionOrder),
  check("compliance_pilot_evidence_content_check", sql`json_valid(${table.allowedContentTypes})`),
]);

export const compliancePilotCalculatorContracts = sqliteTable("compliance_pilot_calculator_contracts", {
  id: text("id").primaryKey(),
  pilotRunId: text("pilot_run_id").notNull(),
  activityTemplateId: text("activity_template_id").notNull(),
  registryActivityCode: text("registry_activity_code").notNull(),
  inputSchema: text("input_schema").notNull(),
  outputSchema: text("output_schema").notNull(),
  outputUnit: text("output_unit").notNull().default("VEEC"),
  formulaStatus: text("formula_status").notNull().default("blocked_pending_independent_verification"),
  testVectorStatus: text("test_vector_status").notNull().default("not_available"),
  sourceKey: text("source_key").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_pilot_calculator_activity_idx").on(table.pilotRunId, table.activityTemplateId),
  index("compliance_pilot_calculator_status_idx").on(table.pilotRunId, table.formulaStatus, table.testVectorStatus),
  check("compliance_pilot_calculator_json_check", sql`json_valid(${table.inputSchema}) AND json_valid(${table.outputSchema})`),
]);

export const compliancePilotInstallers = sqliteTable("compliance_pilot_installers", {
  id: text("id").primaryKey(),
  pilotRunId: text("pilot_run_id").notNull(),
  installerSlot: integer("installer_slot").notNull(),
  tradeAccountUid: text("trade_account_uid").notNull(),
  companyCode: text("company_code").notNull(),
  businessName: text("business_name").notNull(),
  status: text("status").notNull().default("test_active"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_pilot_installer_slot_idx").on(table.pilotRunId, table.installerSlot),
  uniqueIndex("compliance_pilot_installer_account_idx").on(table.pilotRunId, table.tradeAccountUid),
]);

export const compliancePilotTechnicians = sqliteTable("compliance_pilot_technicians", {
  id: text("id").primaryKey(),
  pilotRunId: text("pilot_run_id").notNull(),
  installerId: text("installer_id").notNull(),
  technicianSlot: integer("technician_slot").notNull(),
  teamMemberId: text("team_member_id").notNull(),
  technicianCode: text("technician_code").notNull(),
  displayName: text("display_name").notNull(),
  status: text("status").notNull().default("test_active"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_pilot_technician_slot_idx").on(table.pilotRunId, table.installerId, table.technicianSlot),
  uniqueIndex("compliance_pilot_technician_member_idx").on(table.pilotRunId, table.teamMemberId),
]);

export const compliancePilotJobs = sqliteTable("compliance_pilot_jobs", {
  id: text("id").primaryKey(),
  pilotRunId: text("pilot_run_id").notNull(),
  installerId: text("installer_id").notNull(),
  technicianId: text("technician_id").notNull(),
  workOrderId: text("work_order_id").notNull(),
  caseNumber: text("case_number").notNull(),
  jobNumber: text("job_number").notNull(),
  activityTemplateId: text("activity_template_id").notNull(),
  activityKey: text("activity_key").notNull(),
  registryActivityCode: text("registry_activity_code").notNull(),
  specificationPart: text("specification_part").notNull().default(""),
  title: text("title").notNull(),
  serviceCategory: text("service_category").notNull(),
  productCategory: text("product_category").notNull().default(""),
  scenarioCode: text("scenario_code").notNull().default(""),
  scenario: text("scenario").notNull().default(""),
  catalogueState: text("catalogue_state").notNull(),
  activityDate: text("activity_date").notNull(),
  recordMode: text("record_mode").notNull().default("synthetic_test"),
  ruleStatus: text("rule_status").notNull().default("blocked_pending_independent_review"),
  lookupStatus: text("lookup_status").notNull().default("not_checked"),
  evidenceStatus: text("evidence_status").notNull().default("not_started"),
  calculatorStatus: text("calculator_status").notNull().default("blocked_unverified_formula"),
  connectorStatus: text("connector_status").notNull().default("not_staged"),
  reviewStatus: text("review_status").notNull().default("test_ready"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_pilot_jobs_case_idx").on(table.pilotRunId, table.caseNumber),
  uniqueIndex("compliance_pilot_jobs_number_idx").on(table.pilotRunId, table.jobNumber),
  uniqueIndex("compliance_pilot_jobs_work_order_idx").on(table.workOrderId),
  index("compliance_pilot_jobs_run_activity_idx").on(table.pilotRunId, table.activityTemplateId, table.reviewStatus),
  index("compliance_pilot_jobs_run_installer_idx").on(table.pilotRunId, table.installerId, table.technicianId, table.jobNumber),
  index("compliance_pilot_jobs_register_review_idx").on(table.pilotRunId, table.reviewStatus, table.updatedAt, table.id),
  check("compliance_pilot_jobs_mode_check", sql`${table.recordMode} = 'synthetic_test'`),
]);

export const compliancePilotConnectorRuns = sqliteTable("compliance_pilot_connector_runs", {
  id: text("id").primaryKey(),
  pilotRunId: text("pilot_run_id").notNull(),
  connectorCode: text("connector_code").notNull(),
  mappingVersion: text("mapping_version").notNull(),
  mode: text("mode").notNull().default("dry_run"),
  status: text("status").notNull(),
  itemCount: integer("item_count").notNull().default(0),
  acceptedCount: integer("accepted_count").notNull().default(0),
  rejectedCount: integer("rejected_count").notNull().default(0),
  unmatchedCount: integer("unmatched_count").notNull().default(0),
  duplicateCount: integer("duplicate_count").notNull().default(0),
  artifactSha256: text("artifact_sha256").notNull(),
  artifactManifest: text("artifact_manifest").notNull(),
  externalSubmissionEnabled: integer("external_submission_enabled", { mode: "boolean" }).notNull().default(false),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_pilot_connector_run_idx").on(table.pilotRunId, table.connectorCode, table.mappingVersion),
  index("compliance_pilot_connector_status_idx").on(table.pilotRunId, table.status, table.updatedAt),
  check("compliance_pilot_connector_manifest_check", sql`json_valid(${table.artifactManifest})`),
  check("compliance_pilot_connector_execution_check", sql`${table.mode} = 'dry_run' AND ${table.externalSubmissionEnabled} = 0`),
]);

export const compliancePilotEvents = sqliteTable("compliance_pilot_events", {
  id: text("id").primaryKey(),
  pilotRunId: text("pilot_run_id").notNull(),
  organisationId: text("organisation_id").notNull(),
  eventType: text("event_type").notNull(),
  actorUid: text("actor_uid").notNull(),
  summary: text("summary").notNull(),
  metadata: text("metadata").notNull().default("{}"),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("compliance_pilot_events_run_time_idx").on(table.pilotRunId, table.createdAt, table.id),
  index("compliance_pilot_events_org_time_idx").on(table.organisationId, table.createdAt, table.id),
  check("compliance_pilot_events_metadata_check", sql`json_valid(${table.metadata})`),
]);

export const complianceManualEvidenceFormVersions = sqliteTable("compliance_manual_evidence_form_versions", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  programCode: text("program_code").notNull(),
  activityTemplateId: text("activity_template_id").notNull(),
  activitySnapshot: text("activity_snapshot").notNull(),
  version: integer("version").notNull(),
  title: text("title").notNull(),
  status: text("status").notNull().default("draft"),
  formSchema: text("form_schema").notNull(),
  formSchemaSha256: text("form_schema_sha256").notNull(),
  recordMode: text("record_mode").notNull().default("synthetic_test"),
  revision: integer("revision").notNull().default(1),
  createdByUid: text("created_by_uid").notNull(),
  updatedByUid: text("updated_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  lockedAt: text("locked_at").notNull().default(""),
  archivedAt: text("archived_at").notNull().default(""),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_manual_evidence_form_version_idx")
    .on(table.organisationId, table.activityTemplateId, table.version),
  index("compliance_manual_evidence_form_status_idx")
    .on(table.organisationId, table.status, table.updatedAt),
  check("compliance_manual_evidence_form_mode_check", sql`${table.recordMode} = 'synthetic_test'`),
  check("compliance_manual_evidence_form_status_check", sql`${table.status} IN ('draft', 'test_ready', 'archived')`),
  check("compliance_manual_evidence_form_json_check", sql`json_valid(${table.activitySnapshot}) AND json_valid(${table.formSchema})`),
  check("compliance_manual_evidence_form_hash_check", sql`length(${table.formSchemaSha256}) = 64 AND lower(${table.formSchemaSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_manual_evidence_form_version_check", sql`${table.version} >= 1 AND ${table.revision} >= 1`),
  check("compliance_manual_evidence_form_lifecycle_check", sql`(${table.status} = 'draft' AND ${table.lockedAt} = '' AND ${table.archivedAt} = '') OR (${table.status} = 'test_ready' AND trim(${table.lockedAt}) <> '' AND ${table.archivedAt} = '') OR (${table.status} = 'archived' AND trim(${table.archivedAt}) <> '')`),
]);

export const complianceManualEvidenceTestJobs = sqliteTable("compliance_manual_evidence_test_jobs", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  formVersionId: text("form_version_id").notNull(),
  programCode: text("program_code").notNull(),
  activityTemplateId: text("activity_template_id").notNull(),
  activitySnapshot: text("activity_snapshot").notNull(),
  formSchema: text("form_schema").notNull(),
  formSchemaSha256: text("form_schema_sha256").notNull(),
  jobNumber: text("job_number").notNull(),
  installerId: text("installer_id").notNull().default(""),
  installerLabel: text("installer_label").notNull().default("Unassigned test installer"),
  technicianId: text("technician_id").notNull().default(""),
  technicianLabel: text("technician_label").notNull().default("Unassigned test technician"),
  fieldTesterUid: text("field_tester_uid").notNull().default(""),
  customerLabel: text("customer_label").notNull(),
  siteState: text("site_state").notNull(),
  sitePostcode: text("site_postcode").notNull(),
  status: text("status").notNull().default("draft"),
  responseSnapshot: text("response_snapshot").notNull().default("[]"),
  responseSha256: text("response_sha256").notNull(),
  requiredCount: integer("required_count").notNull().default(0),
  completedRequiredCount: integer("completed_required_count").notNull().default(0),
  issueCount: integer("issue_count").notNull().default(0),
  reviewNote: text("review_note").notNull().default(""),
  recordMode: text("record_mode").notNull().default("synthetic_test"),
  revision: integer("revision").notNull().default(1),
  createdByUid: text("created_by_uid").notNull(),
  updatedByUid: text("updated_by_uid").notNull(),
  passedByUid: text("passed_by_uid").notNull().default(""),
  createdAt: text("created_at").notNull(),
  passedAt: text("passed_at").notNull().default(""),
  archivedAt: text("archived_at").notNull().default(""),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_manual_evidence_test_job_number_idx")
    .on(table.organisationId, table.jobNumber),
  index("compliance_manual_evidence_test_job_status_idx")
    .on(table.organisationId, table.status, table.updatedAt),
  index("compliance_manual_evidence_test_job_activity_idx")
    .on(table.organisationId, table.activityTemplateId, table.updatedAt),
  index("compliance_manual_evidence_test_job_field_tester_idx")
    .on(table.organisationId, table.fieldTesterUid, table.status, table.updatedAt),
  index("compliance_manual_evidence_test_job_register_program_idx")
    .on(table.organisationId, table.programCode, table.status, table.updatedAt, table.id),
  index("compliance_manual_evidence_test_job_register_activity_idx")
    .on(table.organisationId, table.activityTemplateId, table.status, table.updatedAt, table.id),
  index("compliance_manual_evidence_test_job_register_personnel_idx")
    .on(table.organisationId, table.installerId, table.technicianId, table.updatedAt, table.id),
  index("compliance_manual_evidence_test_job_register_postcode_idx")
    .on(table.organisationId, table.sitePostcode, table.updatedAt, table.id),
  index("compliance_manual_evidence_test_job_register_created_idx")
    .on(table.organisationId, table.createdAt, table.id),
  check("compliance_manual_evidence_test_job_mode_check", sql`${table.recordMode} = 'synthetic_test'`),
  check("compliance_manual_evidence_test_job_status_check", sql`${table.status} IN ('draft', 'field_testing', 'ready_for_audit', 'changes_required', 'passed', 'archived')`),
  check("compliance_manual_evidence_test_job_json_check", sql`json_valid(${table.activitySnapshot}) AND json_valid(${table.formSchema}) AND json_valid(${table.responseSnapshot})`),
  check("compliance_manual_evidence_test_job_hash_check", sql`length(${table.formSchemaSha256}) = 64 AND lower(${table.formSchemaSha256}) NOT GLOB '*[^0-9a-f]*' AND length(${table.responseSha256}) = 64 AND lower(${table.responseSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_manual_evidence_test_job_count_check", sql`${table.requiredCount} >= 0 AND ${table.completedRequiredCount} >= 0 AND ${table.completedRequiredCount} <= ${table.requiredCount} AND ${table.issueCount} >= 0 AND ${table.revision} >= 1`),
  check("compliance_manual_evidence_test_job_lifecycle_check", sql`(${table.status} NOT IN ('passed', 'archived') AND ${table.passedAt} = '' AND ${table.archivedAt} = '') OR (${table.status} = 'passed' AND trim(${table.passedByUid}) <> '' AND trim(${table.passedAt}) <> '' AND ${table.archivedAt} = '') OR (${table.status} = 'archived' AND trim(${table.archivedAt}) <> '')`),
]);

export const complianceManualEvidenceTestEvents = sqliteTable("compliance_manual_evidence_test_events", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  jobId: text("job_id").notNull(),
  eventType: text("event_type").notNull(),
  actorUid: text("actor_uid").notNull(),
  summary: text("summary").notNull(),
  metadata: text("metadata").notNull().default("{}"),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("compliance_manual_evidence_test_event_job_idx")
    .on(table.organisationId, table.jobId, table.createdAt, table.id),
  check("compliance_manual_evidence_test_event_json_check", sql`json_valid(${table.metadata})`),
]);

export const complianceManualFieldDevices = sqliteTable("compliance_manual_field_devices", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  firebaseUid: text("firebase_uid").notNull(),
  deviceId: text("device_id").notNull(),
  platform: text("platform").notNull(),
  deviceName: text("device_name").notNull(),
  appVersion: text("app_version").notNull(),
  isPhysicalDevice: integer("is_physical_device").notNull().default(0),
  voipPushToken: text("voip_push_token").notNull().default(""),
  nativeCallCapable: integer("native_call_capable").notNull().default(0),
  status: text("status").notNull().default("active"),
  registeredAt: text("registered_at").notNull(),
  lastSeenAt: text("last_seen_at").notNull(),
  revokedAt: text("revoked_at").notNull().default(""),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_manual_field_device_identity_idx")
    .on(table.organisationId, table.firebaseUid, table.deviceId),
  index("compliance_manual_field_device_status_idx")
    .on(table.organisationId, table.firebaseUid, table.status, table.lastSeenAt),
  check("compliance_manual_field_device_platform_check", sql`${table.platform} IN ('ios', 'android')`),
  check("compliance_manual_field_device_status_check", sql`${table.status} IN ('active', 'revoked')`),
  check("compliance_manual_field_device_physical_check", sql`${table.isPhysicalDevice} IN (0, 1)`),
  check("compliance_manual_field_device_native_call_capable_check", sql`${table.nativeCallCapable} IN (0, 1)`),
]);

export const complianceManualFieldUploadSessions = sqliteTable("compliance_manual_field_upload_sessions", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  jobId: text("job_id").notNull(),
  fieldCode: text("field_code").notNull(),
  fieldTesterUid: text("field_tester_uid").notNull(),
  deviceId: text("device_id").notNull(),
  clientUploadId: text("client_upload_id").notNull(),
  objectKey: text("object_key").notNull(),
  uploadId: text("upload_id").notNull(),
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  partSizeBytes: integer("part_size_bytes").notNull(),
  evidenceEnvelope: text("evidence_envelope").notNull(),
  declaredSha256: text("declared_sha256").notNull(),
  status: text("status").notNull().default("initiated"),
  captureId: text("capture_id").notNull().default(""),
  lastError: text("last_error").notNull().default(""),
  recordMode: text("record_mode").notNull().default("synthetic_test"),
  expiresAt: text("expires_at").notNull(),
  createdAt: text("created_at").notNull(),
  completedAt: text("completed_at").notNull().default(""),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_manual_field_upload_client_idx")
    .on(table.organisationId, table.fieldTesterUid, table.clientUploadId),
  uniqueIndex("compliance_manual_field_upload_object_idx").on(table.objectKey),
  index("compliance_manual_field_upload_job_idx")
    .on(table.organisationId, table.jobId, table.status, table.updatedAt),
  index("compliance_manual_field_upload_device_idx")
    .on(table.organisationId, table.fieldTesterUid, table.deviceId, table.status),
  check("compliance_manual_field_upload_mode_check", sql`${table.recordMode} = 'synthetic_test'`),
  check("compliance_manual_field_upload_status_check", sql`${table.status} IN ('initiated', 'uploading', 'completing', 'completed', 'rejected', 'expired', 'aborted')`),
  check("compliance_manual_field_upload_json_check", sql`json_valid(${table.evidenceEnvelope})`),
  check("compliance_manual_field_upload_size_check", sql`${table.sizeBytes} >= 1 AND ${table.sizeBytes} <= 52428800 AND ${table.partSizeBytes} = 5242880`),
  check("compliance_manual_field_upload_hash_check", sql`length(${table.declaredSha256}) = 64 AND lower(${table.declaredSha256}) NOT GLOB '*[^0-9a-f]*'`),
]);

export const complianceManualFieldUploadParts = sqliteTable("compliance_manual_field_upload_parts", {
  id: text("id").primaryKey(),
  sessionId: text("session_id").notNull(),
  partNumber: integer("part_number").notNull(),
  etag: text("etag").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_manual_field_upload_part_idx").on(table.sessionId, table.partNumber),
  check("compliance_manual_field_upload_part_check", sql`${table.partNumber} >= 1 AND ${table.sizeBytes} >= 1 AND ${table.sizeBytes} <= 5242880`),
]);

export const complianceManualEvidenceTestCaptures = sqliteTable("compliance_manual_evidence_test_captures", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  jobId: text("job_id").notNull(),
  fieldCode: text("field_code").notNull(),
  fieldTesterUid: text("field_tester_uid").notNull(),
  deviceId: text("device_id").notNull(),
  uploadSessionId: text("upload_session_id").notNull(),
  objectKey: text("object_key").notNull(),
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  originalSha256: text("original_sha256").notNull(),
  evidenceEnvelope: text("evidence_envelope").notNull(),
  serverVerification: text("server_verification").notNull(),
  metadataState: text("metadata_state").notNull(),
  gpsState: text("gps_state").notNull(),
  captureTimeState: text("capture_time_state").notNull(),
  physicalDeviceState: text("physical_device_state").notNull(),
  status: text("status").notNull().default("captured"),
  recordMode: text("record_mode").notNull().default("synthetic_test"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_manual_evidence_test_capture_session_idx").on(table.uploadSessionId),
  index("compliance_manual_evidence_test_capture_job_idx")
    .on(table.organisationId, table.jobId, table.fieldCode, table.status, table.createdAt),
  check("compliance_manual_evidence_test_capture_mode_check", sql`${table.recordMode} = 'synthetic_test'`),
  check("compliance_manual_evidence_test_capture_status_check", sql`${table.status} IN ('captured', 'superseded', 'rejected')`),
  check("compliance_manual_evidence_test_capture_json_check", sql`json_valid(${table.evidenceEnvelope}) AND json_valid(${table.serverVerification})`),
  check("compliance_manual_evidence_test_capture_hash_check", sql`length(${table.originalSha256}) = 64 AND lower(${table.originalSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_manual_evidence_test_capture_state_check", sql`${table.metadataState} IN ('verified', 'not_required', 'missing', 'invalid') AND ${table.gpsState} IN ('verified', 'not_required', 'missing', 'invalid') AND ${table.captureTimeState} IN ('verified', 'not_required', 'missing', 'invalid') AND ${table.physicalDeviceState} IN ('reported_physical', 'reported_emulator')`),
]);

export const complianceManualFieldIntegrityReceipts = sqliteTable("compliance_manual_field_integrity_receipts", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  captureId: text("capture_id").notNull(),
  requestId: text("request_id").notNull(),
  objectKey: text("object_key").notNull(),
  expectedSha256: text("expected_sha256").notNull(),
  observedSha256: text("observed_sha256").notNull(),
  expectedSizeBytes: integer("expected_size_bytes").notNull(),
  observedSizeBytes: integer("observed_size_bytes").notNull(),
  result: text("result").notNull(),
  verificationScope: text("verification_scope").notNull().default("r2_object_bytes_and_embedded_metadata"),
  verifiedByUid: text("verified_by_uid").notNull(),
  verifiedAt: text("verified_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_manual_field_integrity_request_idx").on(table.organisationId, table.requestId),
  index("compliance_manual_field_integrity_capture_idx")
    .on(table.organisationId, table.captureId, table.verifiedAt),
  check("compliance_manual_field_integrity_result_check", sql`${table.result} IN ('matched', 'mismatch', 'object_missing', 'storage_unavailable')`),
  check("compliance_manual_field_integrity_hash_check", sql`length(${table.expectedSha256}) = 64 AND lower(${table.expectedSha256}) NOT GLOB '*[^0-9a-f]*' AND (${table.observedSha256} = '' OR (length(${table.observedSha256}) = 64 AND lower(${table.observedSha256}) NOT GLOB '*[^0-9a-f]*'))`),
]);

export const complianceManualFieldAcceptanceRuns = sqliteTable("compliance_manual_field_acceptance_runs", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  jobId: text("job_id").notNull(),
  testerUid: text("tester_uid").notNull(),
  reviewerUid: text("reviewer_uid").notNull().default(""),
  deviceId: text("device_id").notNull(),
  platform: text("platform").notNull(),
  appVersion: text("app_version").notNull(),
  scenarioResults: text("scenario_results").notNull().default("[]"),
  status: text("status").notNull().default("not_run"),
  testerNote: text("tester_note").notNull().default(""),
  reviewerNote: text("reviewer_note").notNull().default(""),
  recordMode: text("record_mode").notNull().default("synthetic_test"),
  startedAt: text("started_at").notNull().default(""),
  submittedAt: text("submitted_at").notNull().default(""),
  reviewedAt: text("reviewed_at").notNull().default(""),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  index("compliance_manual_field_acceptance_job_idx")
    .on(table.organisationId, table.jobId, table.status, table.updatedAt),
  check("compliance_manual_field_acceptance_mode_check", sql`${table.recordMode} = 'synthetic_test'`),
  check("compliance_manual_field_acceptance_status_check", sql`${table.status} IN ('not_run', 'in_progress', 'submitted', 'passed', 'failed')`),
  check("compliance_manual_field_acceptance_json_check", sql`json_valid(${table.scenarioResults})`),
  check("compliance_manual_field_acceptance_platform_check", sql`${table.platform} IN ('ios', 'android')`),
  check("compliance_manual_field_acceptance_dual_control_check", sql`${table.reviewerUid} = '' OR ${table.reviewerUid} <> ${table.testerUid}`),
]);

export const complianceManualFieldActionReceipts = sqliteTable("compliance_manual_field_action_receipts", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  fieldTesterUid: text("field_tester_uid").notNull(),
  clientActionId: text("client_action_id").notNull(),
  actionType: text("action_type").notNull(),
  jobId: text("job_id").notNull(),
  formId: text("form_id").notNull(),
  baseRevision: integer("base_revision").notNull(),
  payloadSha256: text("payload_sha256").notNull(),
  responseSha256: text("response_sha256").notNull(),
  resultRevision: integer("result_revision").notNull(),
  status: text("status").notNull().default("applied"),
  recordMode: text("record_mode").notNull().default("synthetic_test"),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_manual_field_action_receipt_client_idx")
    .on(table.organisationId, table.fieldTesterUid, table.clientActionId),
  index("compliance_manual_field_action_receipt_job_idx")
    .on(table.organisationId, table.jobId, table.createdAt, table.id),
  check("compliance_manual_field_action_receipt_identity_check", sql`trim(${table.organisationId}) <> '' AND trim(${table.fieldTesterUid}) <> '' AND trim(${table.clientActionId}) <> '' AND trim(${table.jobId}) <> '' AND ${table.formId} = ${table.jobId} || ':technical'`),
  check("compliance_manual_field_action_receipt_action_check", sql`${table.actionType} = 'save_job_form'`),
  check("compliance_manual_field_action_receipt_revision_check", sql`${table.baseRevision} >= 1 AND ${table.resultRevision} = ${table.baseRevision} + 1`),
  check("compliance_manual_field_action_receipt_hash_check", sql`length(${table.payloadSha256}) = 64 AND lower(${table.payloadSha256}) NOT GLOB '*[^0-9a-f]*' AND length(${table.responseSha256}) = 64 AND lower(${table.responseSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_manual_field_action_receipt_status_check", sql`${table.status} = 'applied'`),
  check("compliance_manual_field_action_receipt_mode_check", sql`${table.recordMode} = 'synthetic_test'`),
]);

export const complianceManualPolicyBindings = sqliteTable("compliance_manual_policy_bindings", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  activityTemplateId: text("activity_template_id").notNull(),
  version: integer("version").notNull(),
  programId: text("program_id").notNull(),
  activityVersionId: text("activity_version_id").notNull(),
  evidencePolicyVersionId: text("evidence_policy_version_id").notNull(),
  programSourceBindingId: text("program_source_binding_id").notNull(),
  activitySourceBindingId: text("activity_source_binding_id").notNull(),
  evidencePolicySourceBindingId: text("evidence_policy_source_binding_id").notNull(),
  bindingSnapshot: text("binding_snapshot").notNull(),
  bindingSnapshotSha256: text("binding_snapshot_sha256").notNull(),
  lifecycleState: text("lifecycle_state").notNull().default("draft"),
  requestedByUid: text("requested_by_uid").notNull(),
  requestedAt: text("requested_at").notNull(),
  approvedByUid: text("approved_by_uid").notNull().default(""),
  approvedAt: text("approved_at").notNull().default(""),
  approvalNote: text("approval_note").notNull().default(""),
  withdrawnByUid: text("withdrawn_by_uid").notNull().default(""),
  withdrawnAt: text("withdrawn_at").notNull().default(""),
  withdrawalNote: text("withdrawal_note").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_manual_policy_template_version_idx")
    .on(table.organisationId, table.activityTemplateId, table.version),
  uniqueIndex("compliance_manual_policy_current_template_idx")
    .on(table.organisationId, table.activityTemplateId)
    .where(sql`${table.lifecycleState} IN ('draft', 'approved')`),
  index("compliance_manual_policy_activity_idx")
    .on(table.organisationId, table.activityVersionId, table.lifecycleState),
  index("compliance_manual_policy_evidence_policy_idx")
    .on(table.organisationId, table.evidencePolicyVersionId, table.lifecycleState),
  check("compliance_manual_policy_version_check", sql`${table.version} > 0`),
  check("compliance_manual_policy_identity_check", sql`trim(${table.id}) <> '' AND trim(${table.organisationId}) <> '' AND trim(${table.activityTemplateId}) <> '' AND trim(${table.programId}) <> '' AND trim(${table.activityVersionId}) <> '' AND trim(${table.evidencePolicyVersionId}) <> '' AND trim(${table.programSourceBindingId}) <> '' AND trim(${table.activitySourceBindingId}) <> '' AND trim(${table.evidencePolicySourceBindingId}) <> '' AND trim(${table.requestedByUid}) <> ''`),
  check("compliance_manual_policy_snapshot_check", sql`json_valid(${table.bindingSnapshot}) AND json_extract(${table.bindingSnapshot}, '$.contract') = 'creditex-manual-policy-binding-v1' AND json_extract(${table.bindingSnapshot}, '$.organisationId') = ${table.organisationId} AND json_extract(${table.bindingSnapshot}, '$.activityTemplate.templateId') = ${table.activityTemplateId} AND json_extract(${table.bindingSnapshot}, '$.program.id') = ${table.programId} AND json_extract(${table.bindingSnapshot}, '$.activity.id') = ${table.activityVersionId} AND json_extract(${table.bindingSnapshot}, '$.evidencePolicy.id') = ${table.evidencePolicyVersionId} AND json_extract(${table.bindingSnapshot}, '$.sourceApprovals.programBindingId') = ${table.programSourceBindingId} AND json_extract(${table.bindingSnapshot}, '$.sourceApprovals.activityBindingId') = ${table.activitySourceBindingId} AND json_extract(${table.bindingSnapshot}, '$.sourceApprovals.evidencePolicyBindingId') = ${table.evidencePolicySourceBindingId} AND json_type(${table.bindingSnapshot}, '$.requirements') = 'array' AND json_array_length(${table.bindingSnapshot}, '$.requirements') > 0 AND length(${table.bindingSnapshotSha256}) = 64 AND lower(${table.bindingSnapshotSha256}) NOT GLOB '*[^0-9a-f]*' AND ${table.bindingSnapshotSha256} = lower(${table.bindingSnapshotSha256})`),
  check("compliance_manual_policy_state_check", sql`${table.lifecycleState} IN ('draft', 'approved', 'withdrawn')`),
  check("compliance_manual_policy_timestamps_check", sql`datetime(${table.requestedAt}) IS NOT NULL AND datetime(${table.createdAt}) IS NOT NULL AND datetime(${table.updatedAt}) IS NOT NULL`),
  check("compliance_manual_policy_lifecycle_check", sql`(${table.lifecycleState} = 'draft' AND ${table.approvedByUid} = '' AND ${table.approvedAt} = '' AND ${table.approvalNote} = '' AND ${table.withdrawnByUid} = '' AND ${table.withdrawnAt} = '' AND ${table.withdrawalNote} = '') OR (${table.lifecycleState} = 'approved' AND trim(${table.approvedByUid}) <> '' AND ${table.approvedByUid} <> ${table.requestedByUid} AND datetime(${table.approvedAt}) IS NOT NULL AND length(trim(${table.approvalNote})) BETWEEN 10 AND 1000 AND ${table.withdrawnByUid} = '' AND ${table.withdrawnAt} = '' AND ${table.withdrawalNote} = '') OR (${table.lifecycleState} = 'withdrawn' AND trim(${table.approvedByUid}) <> '' AND ${table.approvedByUid} <> ${table.requestedByUid} AND datetime(${table.approvedAt}) IS NOT NULL AND length(trim(${table.approvalNote})) BETWEEN 10 AND 1000 AND trim(${table.withdrawnByUid}) <> '' AND datetime(${table.withdrawnAt}) IS NOT NULL AND length(trim(${table.withdrawalNote})) BETWEEN 10 AND 1000)`),
]);

export const complianceManualPolicyCompositionLocks = sqliteTable("compliance_manual_policy_composition_locks", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  bindingId: text("binding_id").notNull(),
  bindingVersion: integer("binding_version").notNull(),
  bindingSnapshotSha256: text("binding_snapshot_sha256").notNull(),
  activityTemplateId: text("activity_template_id").notNull(),
  activityVersionId: text("activity_version_id").notNull(),
  referenceType: text("reference_type").notNull(),
  referenceId: text("reference_id").notNull(),
  referenceActivityDate: text("reference_activity_date").notNull(),
  referenceUpdatedAt: text("reference_updated_at").notNull(),
  referenceSnapshotSha256: text("reference_snapshot_sha256").notNull(),
  revision: integer("revision").notNull(),
  compositionSnapshot: text("composition_snapshot").notNull(),
  compositionSha256: text("composition_sha256").notNull(),
  diffSnapshot: text("diff_snapshot").notNull(),
  diffSha256: text("diff_sha256").notNull(),
  lockedByUid: text("locked_by_uid").notNull(),
  lockedAt: text("locked_at").notNull(),
  supersededById: text("superseded_by_id").notNull().default(""),
  supersededAt: text("superseded_at").notNull().default(""),
}, (table) => [
  uniqueIndex("compliance_manual_policy_composition_revision_idx")
    .on(table.organisationId, table.referenceType, table.referenceId, table.revision),
  uniqueIndex("compliance_manual_policy_composition_current_idx")
    .on(table.organisationId, table.referenceType, table.referenceId)
    .where(sql`${table.supersededById} = ''`),
  index("compliance_manual_policy_composition_binding_idx")
    .on(table.organisationId, table.bindingId, table.revision),
  check("compliance_manual_policy_composition_identity_check", sql`trim(${table.id}) <> '' AND trim(${table.organisationId}) <> '' AND trim(${table.bindingId}) <> '' AND ${table.bindingVersion} > 0 AND trim(${table.activityTemplateId}) <> '' AND trim(${table.activityVersionId}) <> '' AND ${table.referenceType} IN ('compliance_case', 'synthetic_pilot_job') AND trim(${table.referenceId}) <> '' AND ${table.revision} > 0 AND trim(${table.lockedByUid}) <> ''`),
  check("compliance_manual_policy_composition_date_check", sql`length(${table.referenceActivityDate}) = 10 AND ${table.referenceActivityDate} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(${table.referenceActivityDate}) = ${table.referenceActivityDate} AND datetime(${table.referenceUpdatedAt}) IS NOT NULL`),
  check("compliance_manual_policy_composition_snapshot_check", sql`json_valid(${table.compositionSnapshot}) AND json_extract(${table.compositionSnapshot}, '$.contract') = 'creditex-manual-evidence-form-v2' AND json_extract(${table.compositionSnapshot}, '$.bindingId') = ${table.bindingId} AND json_extract(${table.compositionSnapshot}, '$.bindingVersion') = ${table.bindingVersion} AND json_extract(${table.compositionSnapshot}, '$.bindingSnapshotSha256') = ${table.bindingSnapshotSha256} AND json_extract(${table.compositionSnapshot}, '$.bindingSnapshot.activityTemplate.templateId') = ${table.activityTemplateId} AND json_extract(${table.compositionSnapshot}, '$.bindingSnapshot.activity.id') = ${table.activityVersionId} AND json_extract(${table.compositionSnapshot}, '$.activityReference.referenceType') = ${table.referenceType} AND json_extract(${table.compositionSnapshot}, '$.activityReference.referenceId') = ${table.referenceId} AND json_extract(${table.compositionSnapshot}, '$.activityReference.activityDate') = ${table.referenceActivityDate} AND json_extract(${table.compositionSnapshot}, '$.activityReference.referenceUpdatedAt') = ${table.referenceUpdatedAt} AND json_extract(${table.compositionSnapshot}, '$.activityReference.referenceSnapshotSha256') = ${table.referenceSnapshotSha256} AND json_valid(${table.diffSnapshot}) AND json_type(${table.diffSnapshot}) = 'array' AND length(${table.bindingSnapshotSha256}) = 64 AND lower(${table.bindingSnapshotSha256}) NOT GLOB '*[^0-9a-f]*' AND ${table.bindingSnapshotSha256} = lower(${table.bindingSnapshotSha256}) AND length(${table.referenceSnapshotSha256}) = 64 AND lower(${table.referenceSnapshotSha256}) NOT GLOB '*[^0-9a-f]*' AND ${table.referenceSnapshotSha256} = lower(${table.referenceSnapshotSha256}) AND length(${table.compositionSha256}) = 64 AND lower(${table.compositionSha256}) NOT GLOB '*[^0-9a-f]*' AND ${table.compositionSha256} = lower(${table.compositionSha256}) AND length(${table.diffSha256}) = 64 AND lower(${table.diffSha256}) NOT GLOB '*[^0-9a-f]*' AND ${table.diffSha256} = lower(${table.diffSha256})`),
  check("compliance_manual_policy_composition_lifecycle_check", sql`datetime(${table.lockedAt}) IS NOT NULL AND ((${table.supersededById} = '' AND ${table.supersededAt} = '') OR (trim(${table.supersededById}) <> '' AND ${table.supersededById} <> ${table.id} AND datetime(${table.supersededAt}) IS NOT NULL))`),
]);

export const complianceLegacyImportBatches = sqliteTable("compliance_legacy_import_batches", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  sourceSystem: text("source_system").notNull().default("dataforce"),
  contractVersion: text("contract_version").notNull().default("dataforce-jobs-v1"),
  fileName: text("file_name").notNull(),
  contentSha256: text("content_sha256").notNull(),
  fileSizeBytes: integer("file_size_bytes").notNull(),
  rowCount: integer("row_count").notNull(),
  status: text("status").notNull().default("staged_unmapped"),
  regulatedJobCreationEnabled: integer("regulated_job_creation_enabled", { mode: "boolean" }).notNull().default(false),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_legacy_import_batches_org_hash_idx").on(table.organisationId, table.contentSha256),
  index("compliance_legacy_import_batches_org_time_idx").on(table.organisationId, table.createdAt, table.id),
  check("compliance_legacy_import_batches_source_check", sql`${table.sourceSystem} = 'dataforce' AND ${table.contractVersion} = 'dataforce-jobs-v1'`),
  check("compliance_legacy_import_batches_hash_check", sql`length(${table.contentSha256}) = 64 AND lower(${table.contentSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_legacy_import_batches_size_check", sql`${table.fileSizeBytes} > 0 AND ${table.fileSizeBytes} <= 5242880 AND ${table.rowCount} > 0 AND ${table.rowCount} <= 2500`),
  check("compliance_legacy_import_batches_boundary_check", sql`${table.status} = 'staged_unmapped' AND ${table.regulatedJobCreationEnabled} = 0`),
]);

export const complianceLegacyImportRows = sqliteTable("compliance_legacy_import_rows", {
  id: text("id").primaryKey(),
  batchId: text("batch_id").notNull(),
  organisationId: text("organisation_id").notNull(),
  rowNumber: integer("row_number").notNull(),
  appId: text("app_id").notNull().default(""),
  jobId: text("job_id").notNull(),
  rowSha256: text("row_sha256").notNull(),
  dataJson: text("data_json").notNull(),
  mappingStatus: text("mapping_status").notNull().default("staged_unmapped"),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_legacy_import_rows_batch_row_idx").on(table.batchId, table.rowNumber),
  index("compliance_legacy_import_rows_org_job_idx").on(table.organisationId, table.jobId, table.createdAt),
  check("compliance_legacy_import_rows_number_check", sql`${table.rowNumber} > 1`),
  check("compliance_legacy_import_rows_job_check", sql`trim(${table.jobId}) <> ''`),
  check("compliance_legacy_import_rows_hash_check", sql`length(${table.rowSha256}) = 64 AND lower(${table.rowSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_legacy_import_rows_json_check", sql`json_valid(${table.dataJson})`),
  check("compliance_legacy_import_rows_boundary_check", sql`${table.mappingStatus} = 'staged_unmapped'`),
]);

export const complianceOfficialSourceArtifacts = sqliteTable("compliance_official_source_artifacts", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  clientRequestId: text("client_request_id").notNull(),
  sourceUrl: text("source_url").notNull(),
  sourceHost: text("source_host").notNull(),
  sourceTitle: text("source_title").notNull(),
  sourceVersion: text("source_version").notNull().default(""),
  originalFileName: text("original_file_name").notNull(),
  contentType: text("content_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  sha256: text("sha256").notNull(),
  objectKey: text("object_key").notNull(),
  retrievalMethod: text("retrieval_method").notNull().default("manual_upload"),
  assertedRetrievedAt: text("asserted_retrieved_at").notNull(),
  sourceEtag: text("source_etag").notNull().default(""),
  sourceLastModified: text("source_last_modified").notNull().default(""),
  custodyState: text("custody_state").notNull().default("pending_review"),
  ruleActivationEnabled: integer("rule_activation_enabled", { mode: "boolean" }).notNull().default(false),
  capturedByUid: text("captured_by_uid").notNull(),
  capturedAt: text("captured_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_official_source_artifacts_org_request_idx").on(table.organisationId, table.clientRequestId),
  uniqueIndex("compliance_official_source_artifacts_org_object_idx").on(table.organisationId, table.objectKey),
  index("compliance_official_source_artifacts_org_state_idx").on(table.organisationId, table.custodyState, table.capturedAt, table.id),
  index("compliance_official_source_artifacts_org_hash_idx").on(table.organisationId, table.sha256, table.capturedAt),
  check("compliance_official_source_artifacts_url_check", sql`${table.sourceUrl} LIKE 'https://%'`),
  check("compliance_official_source_artifacts_host_check", sql`${table.sourceHost} = lower(${table.sourceHost}) AND (${table.sourceHost} = 'gov.au' OR ${table.sourceHost} LIKE '%.gov.au')`),
  check("compliance_official_source_artifacts_title_check", sql`trim(${table.sourceTitle}) <> '' AND trim(${table.originalFileName}) <> ''`),
  check("compliance_official_source_artifacts_content_type_check", sql`${table.contentType} IN ('application/pdf', 'application/json', 'application/xml', 'text/xml', 'text/html', 'text/plain', 'text/csv', 'application/msword', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')`),
  check("compliance_official_source_artifacts_size_check", sql`${table.sizeBytes} > 0 AND ${table.sizeBytes} <= 15728640`),
  check("compliance_official_source_artifacts_hash_check", sql`length(${table.sha256}) = 64 AND lower(${table.sha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_official_source_artifacts_object_check", sql`trim(${table.objectKey}) <> ''`),
  check("compliance_official_source_artifacts_retrieval_check", sql`${table.retrievalMethod} = 'manual_upload' AND datetime(${table.assertedRetrievedAt}) IS NOT NULL`),
  check("compliance_official_source_artifacts_state_check", sql`${table.custodyState} IN ('draft', 'pending_review') AND ${table.ruleActivationEnabled} = 0`),
]);

export const complianceOfficialSourceBindings = sqliteTable("compliance_official_source_bindings", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  artifactId: text("artifact_id").notNull(),
  targetType: text("target_type").notNull(),
  targetId: text("target_id").notNull(),
  citationLocation: text("citation_location").notNull(),
  bindingState: text("binding_state").notNull().default("pending_review"),
  ruleActivationEnabled: integer("rule_activation_enabled", { mode: "boolean" }).notNull().default(false),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_official_source_bindings_identity_idx").on(
    table.organisationId,
    table.artifactId,
    table.targetType,
    table.targetId,
    table.citationLocation,
  ),
  index("compliance_official_source_bindings_target_idx").on(table.organisationId, table.targetType, table.targetId, table.createdAt),
  index("compliance_official_source_bindings_artifact_idx").on(table.artifactId, table.createdAt),
  check("compliance_official_source_bindings_target_check", sql`${table.targetType} IN ('program', 'activity', 'evidence_policy', 'calculator') AND trim(${table.targetId}) <> ''`),
  check("compliance_official_source_bindings_citation_check", sql`trim(${table.citationLocation}) <> ''`),
  check("compliance_official_source_bindings_state_check", sql`${table.bindingState} IN ('draft', 'pending_review') AND ${table.ruleActivationEnabled} = 0`),
]);

export const complianceOfficialSourceReviewDecisions = sqliteTable("compliance_official_source_review_decisions", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  subjectType: text("subject_type").notNull(),
  subjectId: text("subject_id").notNull(),
  artifactId: text("artifact_id").notNull(),
  artifactSha256: text("artifact_sha256").notNull(),
  artifactObjectKey: text("artifact_object_key").notNull(),
  bindingTargetType: text("binding_target_type").notNull().default(""),
  bindingTargetId: text("binding_target_id").notNull().default(""),
  citationLocation: text("citation_location").notNull().default(""),
  decision: text("decision").notNull(),
  supersedesDecisionId: text("supersedes_decision_id").notNull().default(""),
  reviewNote: text("review_note").notNull(),
  reviewedByUid: text("reviewed_by_uid").notNull(),
  reviewedAt: text("reviewed_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_source_review_initial_idx")
    .on(table.organisationId, table.subjectType, table.subjectId)
    .where(sql`${table.supersedesDecisionId} = ''`),
  uniqueIndex("compliance_source_review_supersedes_idx")
    .on(table.supersedesDecisionId)
    .where(sql`${table.supersedesDecisionId} <> ''`),
  index("compliance_source_review_subject_idx").on(
    table.organisationId,
    table.subjectType,
    table.subjectId,
    table.reviewedAt,
    table.id,
  ),
  index("compliance_source_review_artifact_idx").on(
    table.organisationId,
    table.artifactId,
    table.artifactSha256,
    table.reviewedAt,
    table.id,
  ),
  check("compliance_source_review_subject_type_check", sql`${table.subjectType} IN ('artifact', 'binding')`),
  check("compliance_source_review_subject_check", sql`trim(${table.subjectId}) <> '' AND trim(${table.artifactId}) <> ''`),
  check("compliance_source_review_hash_check", sql`length(${table.artifactSha256}) = 64 AND lower(${table.artifactSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_source_review_object_check", sql`trim(${table.artifactObjectKey}) <> ''`),
  check("compliance_source_review_decision_check", sql`${table.decision} IN ('approved', 'rejected', 'withdrawn')`),
  check("compliance_source_review_note_check", sql`trim(${table.reviewNote}) <> '' AND length(${table.reviewNote}) <= 1000`),
  check("compliance_source_review_reviewer_check", sql`trim(${table.reviewedByUid}) <> '' AND datetime(${table.reviewedAt}) IS NOT NULL`),
  check("compliance_source_review_subject_snapshot_check", sql`(${table.subjectType} = 'artifact' AND ${table.subjectId} = ${table.artifactId} AND ${table.bindingTargetType} = '' AND ${table.bindingTargetId} = '' AND ${table.citationLocation} = '') OR (${table.subjectType} = 'binding' AND ${table.bindingTargetType} IN ('program', 'activity', 'evidence_policy', 'calculator') AND trim(${table.bindingTargetId}) <> '' AND trim(${table.citationLocation}) <> '')`),
  check("compliance_source_review_transition_shape_check", sql`(${table.decision} IN ('approved', 'rejected') AND ${table.supersedesDecisionId} = '') OR (${table.decision} = 'withdrawn' AND trim(${table.supersedesDecisionId}) <> '')`),
]);

export const complianceEvidenceIntegrityReceipts = sqliteTable("compliance_evidence_integrity_receipts", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  evidenceId: text("evidence_id").notNull(),
  requestId: text("request_id").notNull(),
  objectKey: text("object_key").notNull(),
  expectedSha256: text("expected_sha256").notNull(),
  observedSha256: text("observed_sha256").notNull().default(""),
  expectedSizeBytes: integer("expected_size_bytes").notNull(),
  observedSizeBytes: integer("observed_size_bytes").notNull().default(0),
  expectedContentType: text("expected_content_type").notNull(),
  observedContentType: text("observed_content_type").notNull().default(""),
  result: text("result").notNull(),
  verificationScope: text("verification_scope").notNull().default("r2_object_bytes_only"),
  physicalDeviceValidationState: text("physical_device_validation_state").notNull().default("not_assessed"),
  verifiedByUid: text("verified_by_uid").notNull(),
  verifiedAt: text("verified_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_evidence_integrity_receipts_org_request_idx").on(table.organisationId, table.requestId),
  index("compliance_evidence_integrity_receipts_evidence_idx").on(table.organisationId, table.evidenceId, table.verifiedAt, table.id),
  index("compliance_evidence_integrity_receipts_result_idx").on(table.organisationId, table.result, table.verifiedAt, table.id),
  check("compliance_evidence_integrity_receipts_expected_hash_check", sql`length(${table.expectedSha256}) = 64 AND lower(${table.expectedSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_evidence_integrity_receipts_observed_hash_check", sql`${table.observedSha256} = '' OR (length(${table.observedSha256}) = 64 AND lower(${table.observedSha256}) NOT GLOB '*[^0-9a-f]*')`),
  check("compliance_evidence_integrity_receipts_size_check", sql`${table.expectedSizeBytes} > 0 AND ${table.observedSizeBytes} >= 0`),
  check("compliance_evidence_integrity_receipts_result_check", sql`${table.result} IN ('matched', 'mismatch', 'object_missing', 'object_oversize', 'storage_unavailable')`),
  check("compliance_evidence_integrity_receipts_scope_check", sql`${table.verificationScope} = 'r2_object_bytes_only' AND ${table.physicalDeviceValidationState} = 'not_assessed'`),
  check("compliance_evidence_integrity_receipts_verified_at_check", sql`datetime(${table.verifiedAt}) IS NOT NULL`),
  check("compliance_evidence_integrity_receipts_result_consistency_check", sql`(${table.result} = 'matched' AND ${table.observedSha256} = ${table.expectedSha256} AND ${table.observedSizeBytes} = ${table.expectedSizeBytes} AND (${table.observedContentType} = '' OR lower(${table.observedContentType}) = lower(${table.expectedContentType}))) OR (${table.result} = 'mismatch' AND ${table.observedSha256} <> '' AND (${table.observedSha256} <> ${table.expectedSha256} OR ${table.observedSizeBytes} <> ${table.expectedSizeBytes} OR (${table.observedContentType} <> '' AND lower(${table.observedContentType}) <> lower(${table.expectedContentType})))) OR (${table.result} IN ('object_missing', 'storage_unavailable') AND ${table.observedSha256} = '' AND ${table.observedSizeBytes} = 0 AND ${table.observedContentType} = '') OR (${table.result} = 'object_oversize' AND ${table.observedSha256} = '' AND ${table.observedSizeBytes} > 52428800)`),
]);

export const complianceFieldCustodyTestArtifacts = sqliteTable("compliance_field_custody_test_artifacts", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  clientRequestId: text("client_request_id").notNull(),
  requestSha256: text("request_sha256").notNull(),
  artifactSha256: text("artifact_sha256").notNull(),
  platform: text("platform").notNull(),
  nativeBuildIdentifier: text("native_build_identifier").notNull(),
  nativeBuildSha256: text("native_build_sha256").notNull(),
  deviceClass: text("device_class").notNull().default("physical"),
  deviceModel: text("device_model").notNull(),
  deviceOsVersion: text("device_os_version").notNull(),
  deviceIdentifierSha256: text("device_identifier_sha256").notNull(),
  requirementId: text("requirement_id").notNull(),
  evidenceId: text("evidence_id").notNull(),
  integrityReceiptId: text("integrity_receipt_id").notNull(),
  offlineScenario: text("offline_scenario").notNull().default("offline_capture_restore"),
  restoreSha256: text("restore_sha256").notNull(),
  testResult: text("test_result").notNull(),
  testerUid: text("tester_uid").notNull(),
  testedAt: text("tested_at").notNull(),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_field_custody_test_artifact_request_idx").on(table.organisationId, table.clientRequestId),
  index("compliance_field_custody_test_artifact_evidence_idx").on(table.organisationId, table.evidenceId, table.testedAt, table.id),
  index("compliance_field_custody_test_artifact_tester_idx").on(table.organisationId, table.testerUid, table.testedAt, table.id),
  check("compliance_field_custody_test_artifact_request_check", sql`length(${table.clientRequestId}) BETWEEN 8 AND 120`),
  check("compliance_field_custody_test_artifact_request_hash_check", sql`length(${table.requestSha256}) = 64 AND lower(${table.requestSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_field_custody_test_artifact_hash_check", sql`length(${table.artifactSha256}) = 64 AND lower(${table.artifactSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_field_custody_test_artifact_platform_check", sql`${table.platform} IN ('ios', 'android')`),
  check("compliance_field_custody_test_artifact_build_check", sql`trim(${table.nativeBuildIdentifier}) <> '' AND length(${table.nativeBuildIdentifier}) <= 180`),
  check("compliance_field_custody_test_artifact_build_hash_check", sql`length(${table.nativeBuildSha256}) = 64 AND lower(${table.nativeBuildSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_field_custody_test_artifact_device_class_check", sql`${table.deviceClass} = 'physical'`),
  check("compliance_field_custody_test_artifact_device_check", sql`trim(${table.deviceModel}) <> '' AND length(${table.deviceModel}) <= 180 AND trim(${table.deviceOsVersion}) <> '' AND length(${table.deviceOsVersion}) <= 120`),
  check("compliance_field_custody_test_artifact_device_hash_check", sql`length(${table.deviceIdentifierSha256}) = 64 AND lower(${table.deviceIdentifierSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_field_custody_test_artifact_links_check", sql`trim(${table.requirementId}) <> '' AND trim(${table.evidenceId}) <> '' AND trim(${table.integrityReceiptId}) <> ''`),
  check("compliance_field_custody_test_artifact_scenario_check", sql`${table.offlineScenario} = 'offline_capture_restore'`),
  check("compliance_field_custody_test_artifact_restore_hash_check", sql`length(${table.restoreSha256}) = 64 AND lower(${table.restoreSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_field_custody_test_artifact_result_check", sql`${table.testResult} IN ('failed', 'passed')`),
  check("compliance_field_custody_test_artifact_actor_check", sql`trim(${table.testerUid}) <> '' AND ${table.createdByUid} = ${table.testerUid}`),
  check("compliance_field_custody_test_artifact_time_check", sql`datetime(${table.testedAt}) IS NOT NULL AND datetime(${table.createdAt}) IS NOT NULL AND datetime(${table.testedAt}) <= datetime(${table.createdAt})`),
]);

export const complianceFieldCustodyAcceptanceRecords = sqliteTable("compliance_field_custody_acceptance_records", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  clientRequestId: text("client_request_id").notNull(),
  requestSha256: text("request_sha256").notNull(),
  platform: text("platform").notNull(),
  nativeBuildIdentifier: text("native_build_identifier").notNull(),
  nativeBuildSha256: text("native_build_sha256").notNull(),
  deviceClass: text("device_class").notNull().default("physical"),
  deviceModel: text("device_model").notNull(),
  deviceOsVersion: text("device_os_version").notNull(),
  deviceIdentifierSha256: text("device_identifier_sha256").notNull(),
  requirementId: text("requirement_id").notNull(),
  evidenceId: text("evidence_id").notNull(),
  integrityReceiptId: text("integrity_receipt_id").notNull(),
  offlineScenario: text("offline_scenario").notNull().default("offline_capture_restore"),
  restoreSha256: text("restore_sha256").notNull().default(""),
  status: text("status").notNull().default("not_run"),
  testArtifactId: text("test_artifact_id").notNull().default(""),
  testArtifactSha256: text("test_artifact_sha256").notNull().default(""),
  testerUid: text("tester_uid").notNull(),
  independentApproverUid: text("independent_approver_uid").notNull(),
  testedAt: text("tested_at").notNull().default(""),
  approvedAt: text("approved_at").notNull().default(""),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_field_custody_acceptance_request_idx").on(table.organisationId, table.clientRequestId),
  index("compliance_field_custody_acceptance_evidence_idx").on(table.organisationId, table.evidenceId, table.createdAt, table.id),
  index("compliance_field_custody_acceptance_status_idx").on(table.organisationId, table.status, table.platform, table.createdAt, table.id),
  check("compliance_field_custody_acceptance_request_check", sql`length(${table.clientRequestId}) BETWEEN 8 AND 120`),
  check("compliance_field_custody_acceptance_request_hash_check", sql`length(${table.requestSha256}) = 64 AND lower(${table.requestSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_field_custody_acceptance_platform_check", sql`${table.platform} IN ('ios', 'android')`),
  check("compliance_field_custody_acceptance_build_check", sql`trim(${table.nativeBuildIdentifier}) <> '' AND length(${table.nativeBuildIdentifier}) <= 180`),
  check("compliance_field_custody_acceptance_build_hash_check", sql`length(${table.nativeBuildSha256}) = 64 AND lower(${table.nativeBuildSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_field_custody_acceptance_device_class_check", sql`${table.deviceClass} = 'physical'`),
  check("compliance_field_custody_acceptance_device_check", sql`trim(${table.deviceModel}) <> '' AND length(${table.deviceModel}) <= 180 AND trim(${table.deviceOsVersion}) <> '' AND length(${table.deviceOsVersion}) <= 120`),
  check("compliance_field_custody_acceptance_device_hash_check", sql`length(${table.deviceIdentifierSha256}) = 64 AND lower(${table.deviceIdentifierSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_field_custody_acceptance_links_check", sql`trim(${table.requirementId}) <> '' AND trim(${table.evidenceId}) <> '' AND trim(${table.integrityReceiptId}) <> ''`),
  check("compliance_field_custody_acceptance_scenario_check", sql`${table.offlineScenario} = 'offline_capture_restore'`),
  check("compliance_field_custody_acceptance_restore_hash_check", sql`${table.restoreSha256} = '' OR (length(${table.restoreSha256}) = 64 AND lower(${table.restoreSha256}) NOT GLOB '*[^0-9a-f]*')`),
  check("compliance_field_custody_acceptance_status_check", sql`${table.status} IN ('not_run', 'blocked', 'failed', 'passed', 'rejected')`),
  check("compliance_field_custody_acceptance_test_artifact_check", sql`length(${table.testArtifactId}) <= 180 AND (${table.testArtifactSha256} = '' OR (length(${table.testArtifactSha256}) = 64 AND lower(${table.testArtifactSha256}) NOT GLOB '*[^0-9a-f]*'))`),
  check("compliance_field_custody_acceptance_actor_check", sql`trim(${table.testerUid}) <> '' AND trim(${table.independentApproverUid}) <> '' AND ${table.testerUid} <> ${table.independentApproverUid} AND trim(${table.createdByUid}) <> ''`),
  check("compliance_field_custody_acceptance_time_check", sql`(${table.testedAt} = '' OR datetime(${table.testedAt}) IS NOT NULL) AND (${table.approvedAt} = '' OR datetime(${table.approvedAt}) IS NOT NULL) AND datetime(${table.createdAt}) IS NOT NULL`),
  check("compliance_field_custody_acceptance_state_check", sql`(${table.status} = 'not_run' AND ${table.restoreSha256} = '' AND ${table.testedAt} = '' AND ${table.approvedAt} = '' AND ${table.testArtifactId} = '' AND ${table.testArtifactSha256} = '') OR (${table.status} = 'blocked' AND length(${table.restoreSha256}) = 64 AND trim(${table.testArtifactId}) <> '' AND length(${table.testArtifactSha256}) = 64 AND datetime(${table.testedAt}) IS NOT NULL AND datetime(${table.testedAt}) <= datetime(${table.createdAt}) AND ${table.approvedAt} = '') OR (${table.status} = 'failed' AND length(${table.restoreSha256}) = 64 AND trim(${table.testArtifactId}) <> '' AND length(${table.testArtifactSha256}) = 64 AND datetime(${table.testedAt}) IS NOT NULL AND datetime(${table.testedAt}) <= datetime(${table.createdAt}) AND ${table.approvedAt} = '') OR (${table.status} IN ('passed', 'rejected') AND length(${table.restoreSha256}) = 64 AND trim(${table.testArtifactId}) <> '' AND length(${table.testArtifactSha256}) = 64 AND datetime(${table.testedAt}) IS NOT NULL AND datetime(${table.approvedAt}) IS NOT NULL AND datetime(${table.approvedAt}) >= datetime(${table.testedAt}) AND datetime(${table.approvedAt}) <= datetime(${table.createdAt}) AND ${table.createdByUid} = ${table.independentApproverUid})`),
]);

export const complianceOperationalLookupImports = sqliteTable("compliance_operational_lookup_imports", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  clientRequestId: text("client_request_id").notNull(),
  lookupKind: text("lookup_kind").notNull(),
  sourceArtifactId: text("source_artifact_id").notNull(),
  sourceArtifactSha256: text("source_artifact_sha256").notNull(),
  sourceArtifactCustodyState: text("source_artifact_custody_state").notNull(),
  sourceTimestamp: text("source_timestamp").notNull(),
  requestSha256: text("request_sha256").notNull(),
  recordsSha256: text("records_sha256").notNull(),
  recordCount: integer("record_count").notNull(),
  status: text("status").notNull().default("staged_pending"),
  liveVerificationEnabled: integer("live_verification_enabled", { mode: "boolean" }).notNull().default(false),
  eligibilityActivationEnabled: integer("eligibility_activation_enabled", { mode: "boolean" }).notNull().default(false),
  localAssertionEnabled: integer("local_assertion_enabled", { mode: "boolean" }).notNull().default(false),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_operational_lookup_imports_org_request_idx").on(table.organisationId, table.clientRequestId),
  index("compliance_operational_lookup_imports_org_kind_idx").on(table.organisationId, table.lookupKind, table.sourceTimestamp, table.createdAt, table.id),
  index("compliance_operational_lookup_imports_source_idx").on(table.organisationId, table.sourceArtifactId, table.createdAt, table.id),
  check("compliance_operational_lookup_imports_request_check", sql`length(${table.clientRequestId}) BETWEEN 8 AND 120`),
  check("compliance_operational_lookup_imports_kind_check", sql`${table.lookupKind} IN ('participant', 'product', 'licence', 'recall', 'suspension')`),
  check("compliance_operational_lookup_imports_source_hash_check", sql`length(${table.sourceArtifactSha256}) = 64 AND lower(${table.sourceArtifactSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_operational_lookup_imports_source_state_check", sql`${table.sourceArtifactCustodyState} IN ('draft', 'pending_review')`),
  check("compliance_operational_lookup_imports_source_time_check", sql`datetime(${table.sourceTimestamp}) IS NOT NULL`),
  check("compliance_operational_lookup_imports_request_hash_check", sql`length(${table.requestSha256}) = 64 AND lower(${table.requestSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_operational_lookup_imports_records_hash_check", sql`length(${table.recordsSha256}) = 64 AND lower(${table.recordsSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_operational_lookup_imports_count_check", sql`${table.recordCount} > 0 AND ${table.recordCount} <= 1000`),
  check("compliance_operational_lookup_imports_boundary_check", sql`${table.status} = 'staged_pending' AND ${table.liveVerificationEnabled} = 0 AND ${table.eligibilityActivationEnabled} = 0 AND ${table.localAssertionEnabled} = 0`),
  check("compliance_operational_lookup_imports_actor_check", sql`trim(${table.createdByUid}) <> '' AND datetime(${table.createdAt}) IS NOT NULL`),
]);

export const complianceOperationalLookupRecords = sqliteTable("compliance_operational_lookup_records", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  importId: text("import_id").notNull(),
  rowNumber: integer("row_number").notNull(),
  sourceRecordKey: text("source_record_key").notNull(),
  sourceEffectiveFrom: text("source_effective_from").notNull(),
  sourceEffectiveTo: text("source_effective_to").notNull().default(""),
  sourceStatus: text("source_status").notNull(),
  recordJson: text("record_json").notNull(),
  recordSha256: text("record_sha256").notNull(),
  status: text("status").notNull().default("staged_pending"),
  liveVerificationEnabled: integer("live_verification_enabled", { mode: "boolean" }).notNull().default(false),
  eligibilityActivationEnabled: integer("eligibility_activation_enabled", { mode: "boolean" }).notNull().default(false),
  localAssertionEnabled: integer("local_assertion_enabled", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_operational_lookup_records_import_row_idx").on(table.importId, table.rowNumber),
  uniqueIndex("compliance_operational_lookup_records_source_identity_idx").on(table.importId, table.sourceRecordKey, table.sourceEffectiveFrom, table.sourceEffectiveTo),
  index("compliance_operational_lookup_records_org_import_idx").on(table.organisationId, table.importId, table.rowNumber),
  check("compliance_operational_lookup_records_row_check", sql`${table.rowNumber} > 0 AND ${table.rowNumber} <= 1000`),
  check("compliance_operational_lookup_records_key_check", sql`trim(${table.sourceRecordKey}) <> '' AND length(${table.sourceRecordKey}) <= 240`),
  check("compliance_operational_lookup_records_effective_check", sql`date(${table.sourceEffectiveFrom}) = ${table.sourceEffectiveFrom} AND (${table.sourceEffectiveTo} = '' OR (date(${table.sourceEffectiveTo}) = ${table.sourceEffectiveTo} AND ${table.sourceEffectiveTo} >= ${table.sourceEffectiveFrom}))`),
  check("compliance_operational_lookup_records_status_check", sql`trim(${table.sourceStatus}) <> '' AND length(${table.sourceStatus}) <= 240`),
  check("compliance_operational_lookup_records_json_check", sql`json_valid(${table.recordJson}) AND json_type(${table.recordJson}) = 'object' AND length(${table.recordJson}) <= 65536`),
  check("compliance_operational_lookup_records_hash_check", sql`length(${table.recordSha256}) = 64 AND lower(${table.recordSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_operational_lookup_records_boundary_check", sql`${table.status} = 'staged_pending' AND ${table.liveVerificationEnabled} = 0 AND ${table.eligibilityActivationEnabled} = 0 AND ${table.localAssertionEnabled} = 0`),
  check("compliance_operational_lookup_records_created_check", sql`datetime(${table.createdAt}) IS NOT NULL`),
]);

export const complianceOperationalLookupReviewDecisions = sqliteTable("compliance_operational_lookup_review_decisions", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  importId: text("import_id").notNull(),
  sourceArtifactId: text("source_artifact_id").notNull(),
  sourceArtifactSha256: text("source_artifact_sha256").notNull(),
  recordsSha256: text("records_sha256").notNull(),
  recordCount: integer("record_count").notNull(),
  decision: text("decision").notNull(),
  supersedesDecisionId: text("supersedes_decision_id").notNull().default(""),
  reviewNote: text("review_note").notNull(),
  reviewedByUid: text("reviewed_by_uid").notNull(),
  reviewedAt: text("reviewed_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_lookup_review_initial_idx")
    .on(table.organisationId, table.importId)
    .where(sql`${table.supersedesDecisionId} = ''`),
  uniqueIndex("compliance_lookup_review_supersedes_idx")
    .on(table.supersedesDecisionId)
    .where(sql`${table.supersedesDecisionId} <> ''`),
  index("compliance_lookup_review_import_idx").on(
    table.organisationId,
    table.importId,
    table.reviewedAt,
    table.id,
  ),
  check("compliance_lookup_review_import_check", sql`trim(${table.importId}) <> '' AND trim(${table.sourceArtifactId}) <> ''`),
  check("compliance_lookup_review_source_hash_check", sql`length(${table.sourceArtifactSha256}) = 64 AND lower(${table.sourceArtifactSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_lookup_review_records_hash_check", sql`length(${table.recordsSha256}) = 64 AND lower(${table.recordsSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_lookup_review_count_check", sql`${table.recordCount} > 0 AND ${table.recordCount} <= 1000`),
  check("compliance_lookup_review_decision_check", sql`${table.decision} IN ('approved', 'rejected', 'withdrawn')`),
  check("compliance_lookup_review_transition_shape_check", sql`(${table.decision} IN ('approved', 'rejected') AND ${table.supersedesDecisionId} = '') OR (${table.decision} = 'withdrawn' AND trim(${table.supersedesDecisionId}) <> '')`),
  check("compliance_lookup_review_note_check", sql`trim(${table.reviewNote}) <> '' AND length(${table.reviewNote}) <= 1000`),
  check("compliance_lookup_review_reviewer_check", sql`trim(${table.reviewedByUid}) <> '' AND datetime(${table.reviewedAt}) IS NOT NULL`),
]);

export const complianceLegacyMappingArtifacts = sqliteTable("compliance_legacy_mapping_artifacts", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  legacySystemKey: text("legacy_system_key").notNull(),
  mappingVersion: text("mapping_version").notNull(),
  artifactFormat: text("artifact_format").notNull(),
  objectKey: text("object_key").notNull(),
  artifactSha256: text("artifact_sha256").notNull(),
  authorizationState: text("authorization_state").notNull().default("draft"),
  authorizationBasis: text("authorization_basis").notNull().default(""),
  requestedByUid: text("requested_by_uid").notNull(),
  primaryAuthorizerUid: text("primary_authorizer_uid").notNull().default(""),
  secondaryAuthorizerUid: text("secondary_authorizer_uid").notNull().default(""),
  authorizedAt: text("authorized_at").notNull().default(""),
  withdrawnByUid: text("withdrawn_by_uid").notNull().default(""),
  withdrawnAt: text("withdrawn_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_legacy_mapping_artifacts_version_idx").on(table.organisationId, table.legacySystemKey, table.mappingVersion),
  index("compliance_legacy_mapping_artifacts_state_idx").on(table.organisationId, table.authorizationState, table.createdAt, table.id),
  check("compliance_legacy_mapping_artifacts_key_check", sql`trim(${table.legacySystemKey}) <> '' AND length(${table.legacySystemKey}) <= 120 AND trim(${table.mappingVersion}) <> '' AND length(${table.mappingVersion}) <= 120`),
  check("compliance_legacy_mapping_artifacts_format_check", sql`${table.artifactFormat} IN ('json', 'csv') AND trim(${table.objectKey}) <> ''`),
  check("compliance_legacy_mapping_artifacts_hash_check", sql`length(${table.artifactSha256}) = 64 AND lower(${table.artifactSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_legacy_mapping_artifacts_state_check", sql`${table.authorizationState} IN ('draft', 'approved', 'withdrawn')`),
  check("compliance_legacy_mapping_artifacts_approval_check", sql`(${table.authorizationState} = 'draft' AND ${table.authorizationBasis} = '' AND ${table.primaryAuthorizerUid} = '' AND ${table.secondaryAuthorizerUid} = '' AND ${table.authorizedAt} = '' AND ${table.withdrawnByUid} = '' AND ${table.withdrawnAt} = '') OR (${table.authorizationState} = 'approved' AND trim(${table.authorizationBasis}) <> '' AND trim(${table.primaryAuthorizerUid}) <> '' AND trim(${table.secondaryAuthorizerUid}) <> '' AND ${table.requestedByUid} <> ${table.primaryAuthorizerUid} AND ${table.requestedByUid} <> ${table.secondaryAuthorizerUid} AND ${table.primaryAuthorizerUid} <> ${table.secondaryAuthorizerUid} AND datetime(${table.authorizedAt}) IS NOT NULL AND ${table.withdrawnByUid} = '' AND ${table.withdrawnAt} = '') OR (${table.authorizationState} = 'withdrawn' AND trim(${table.authorizationBasis}) <> '' AND trim(${table.primaryAuthorizerUid}) <> '' AND trim(${table.secondaryAuthorizerUid}) <> '' AND ${table.requestedByUid} <> ${table.primaryAuthorizerUid} AND ${table.requestedByUid} <> ${table.secondaryAuthorizerUid} AND ${table.primaryAuthorizerUid} <> ${table.secondaryAuthorizerUid} AND datetime(${table.authorizedAt}) IS NOT NULL AND trim(${table.withdrawnByUid}) <> '' AND datetime(${table.withdrawnAt}) IS NOT NULL)`),
  check("compliance_legacy_mapping_artifacts_created_check", sql`trim(${table.requestedByUid}) <> '' AND datetime(${table.createdAt}) IS NOT NULL`),
]);

export const complianceLegacyMappingArtifactPayloads = sqliteTable("compliance_legacy_mapping_artifact_payloads", {
  artifactId: text("artifact_id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  legacySystemKey: text("legacy_system_key").notNull(),
  mappingVersion: text("mapping_version").notNull(),
  contractFormat: text("contract_format").notNull().default("creditex-legacy-field-mapping-v1"),
  canonicalMappingJson: text("canonical_mapping_json").notNull(),
  artifactSha256: text("artifact_sha256").notNull(),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_legacy_mapping_payloads_version_idx")
    .on(table.organisationId, table.legacySystemKey, table.mappingVersion),
  index("compliance_legacy_mapping_payloads_org_time_idx")
    .on(table.organisationId, table.createdAt, table.artifactId),
  check("compliance_legacy_mapping_payloads_key_check", sql`trim(${table.legacySystemKey}) <> '' AND length(${table.legacySystemKey}) <= 120 AND trim(${table.mappingVersion}) <> '' AND length(${table.mappingVersion}) <= 120`),
  check("compliance_legacy_mapping_payloads_contract_check", sql`${table.contractFormat} = 'creditex-legacy-field-mapping-v1'`),
  check("compliance_legacy_mapping_payloads_json_check", sql`json_valid(${table.canonicalMappingJson}) AND json_type(${table.canonicalMappingJson}) = 'object' AND length(${table.canonicalMappingJson}) BETWEEN 2 AND 131072`),
  check("compliance_legacy_mapping_payloads_hash_check", sql`length(${table.artifactSha256}) = 64 AND lower(${table.artifactSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_legacy_mapping_payloads_created_check", sql`trim(${table.createdByUid}) <> '' AND datetime(${table.createdAt}) IS NOT NULL`),
]);

export const complianceLegacyMappingReviewDecisions = sqliteTable("compliance_legacy_mapping_review_decisions", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  artifactId: text("artifact_id").notNull(),
  legacySystemKey: text("legacy_system_key").notNull(),
  mappingVersion: text("mapping_version").notNull(),
  artifactSha256: text("artifact_sha256").notNull(),
  decision: text("decision").notNull(),
  supersedesDecisionId: text("supersedes_decision_id").notNull().default(""),
  reviewNote: text("review_note").notNull(),
  reviewedByUid: text("reviewed_by_uid").notNull(),
  reviewedAt: text("reviewed_at").notNull(),
}, (table) => [
  index("compliance_legacy_mapping_reviews_subject_idx")
    .on(table.organisationId, table.artifactId, table.reviewedAt, table.id),
  index("compliance_legacy_mapping_reviews_state_idx")
    .on(table.organisationId, table.decision, table.reviewedAt, table.id),
  check("compliance_legacy_mapping_reviews_key_check", sql`trim(${table.legacySystemKey}) <> '' AND length(${table.legacySystemKey}) <= 120 AND trim(${table.mappingVersion}) <> '' AND length(${table.mappingVersion}) <= 120`),
  check("compliance_legacy_mapping_reviews_hash_check", sql`length(${table.artifactSha256}) = 64 AND lower(${table.artifactSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_legacy_mapping_reviews_decision_check", sql`${table.decision} IN ('approved', 'rejected', 'withdrawn')`),
  check("compliance_legacy_mapping_reviews_transition_check", sql`(${table.decision} IN ('approved', 'rejected') AND ${table.supersedesDecisionId} = '') OR (${table.decision} = 'withdrawn' AND trim(${table.supersedesDecisionId}) <> '')`),
  check("compliance_legacy_mapping_reviews_note_check", sql`trim(${table.reviewNote}) <> '' AND length(${table.reviewNote}) <= 1000`),
  check("compliance_legacy_mapping_reviews_reviewer_check", sql`trim(${table.reviewedByUid}) <> '' AND datetime(${table.reviewedAt}) IS NOT NULL`),
]);

export const complianceCalculatorEngineReceipts = sqliteTable("compliance_calculator_engine_receipts", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  calculatorVersionId: text("calculator_version_id").notNull(),
  calculatorVersionNumber: integer("calculator_version_number").notNull(),
  engineContractId: text("engine_contract_id").notNull(),
  engineContractHash: text("engine_contract_hash").notNull(),
  goldenVectorSuiteSha256: text("golden_vector_suite_sha256").notNull(),
  engineSuiteHash: text("engine_suite_hash").notNull(),
  suiteReceiptSchema: text("suite_receipt_schema").notNull(),
  suiteReceiptHash: text("suite_receipt_hash").notNull(),
  vectorCount: integer("vector_count").notNull(),
  result: text("result").notNull(),
  executedByUid: text("executed_by_uid").notNull(),
  executedAt: text("executed_at").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_calculator_engine_receipts_exact_idx").on(
    table.organisationId,
    table.calculatorVersionId,
    table.engineContractHash,
    table.goldenVectorSuiteSha256,
    table.engineSuiteHash,
    table.suiteReceiptHash,
  ),
  index("compliance_calculator_engine_receipts_calculator_idx").on(
    table.organisationId,
    table.calculatorVersionId,
    table.executedAt,
    table.id,
  ),
  check("compliance_calculator_engine_receipts_calculator_check", sql`${table.calculatorVersionNumber} > 0`),
  check("compliance_calculator_engine_receipts_contract_check", sql`${table.engineContractId} = 'creditex-fixed-decimal-engine-contract/base10-strings-v2' AND ${table.suiteReceiptSchema} = 'creditex-calculator-suite-receipt/v2'`),
  check("compliance_calculator_engine_receipts_engine_hash_check", sql`length(${table.engineContractHash}) = 71 AND ${table.engineContractHash} GLOB 'sha256:*' AND lower(substr(${table.engineContractHash}, 8)) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_calculator_engine_receipts_suite_check", sql`length(${table.goldenVectorSuiteSha256}) = 64 AND lower(${table.goldenVectorSuiteSha256}) NOT GLOB '*[^0-9a-f]*' AND length(${table.engineSuiteHash}) = 71 AND ${table.engineSuiteHash} GLOB 'sha256:*' AND lower(substr(${table.engineSuiteHash}, 8)) NOT GLOB '*[^0-9a-f]*' AND length(${table.suiteReceiptHash}) = 71 AND ${table.suiteReceiptHash} GLOB 'sha256:*' AND lower(substr(${table.suiteReceiptHash}, 8)) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_calculator_engine_receipts_result_check", sql`${table.vectorCount} > 0 AND ${table.vectorCount} <= 500 AND ${table.result} = 'passed'`),
  check("compliance_calculator_engine_receipts_actor_check", sql`trim(${table.executedByUid}) <> '' AND datetime(${table.executedAt}) IS NOT NULL AND datetime(${table.createdAt}) IS NOT NULL`),
]);

export const complianceParallelReconciliationRuns = sqliteTable("compliance_parallel_reconciliation_runs", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  clientRequestId: text("client_request_id").notNull(),
  requestSha256: text("request_sha256").notNull(),
  activityVersionId: text("activity_version_id").notNull(),
  activityVersionNumber: integer("activity_version_number").notNull(),
  activityPublicationSnapshotSha256: text("activity_publication_snapshot_sha256").notNull(),
  calculatorVersionId: text("calculator_version_id").notNull(),
  calculatorVersionNumber: integer("calculator_version_number").notNull(),
  calculatorOfficialSourceSha256: text("calculator_official_source_sha256").notNull(),
  goldenVectorStatus: text("golden_vector_status").notNull(),
  goldenVectorCount: integer("golden_vector_count").notNull(),
  goldenVectorSuiteSha256: text("golden_vector_suite_sha256").notNull(),
  calculatorEngineReceiptId: text("calculator_engine_receipt_id").notNull().default(""),
  calculatorEngineContractHash: text("calculator_engine_contract_hash").notNull().default(""),
  calculatorSuiteReceiptHash: text("calculator_suite_receipt_hash").notNull().default(""),
  mappingArtifactId: text("mapping_artifact_id").notNull(),
  mappingVersion: text("mapping_version").notNull(),
  mappingArtifactSha256: text("mapping_artifact_sha256").notNull(),
  comparisonScope: text("comparison_scope").notNull().default("verified_output_hash_vs_manual_reference_non_evidentiary"),
  referenceOrigin: text("reference_origin").notNull().default("caller_supplied"),
  referenceScope: text("reference_scope").notNull().default("manual_reference_non_evidentiary"),
  status: text("status").notNull().default("dry_run_completed"),
  rowCount: integer("row_count").notNull(),
  matchedCount: integer("matched_count").notNull(),
  mismatchedCount: integer("mismatched_count").notNull(),
  externalSubmissionEnabled: integer("external_submission_enabled", { mode: "boolean" }).notNull().default(false),
  certificateCreationEnabled: integer("certificate_creation_enabled", { mode: "boolean" }).notNull().default(false),
  runByUid: text("run_by_uid").notNull(),
  runAt: text("run_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_parallel_reconciliation_runs_org_request_idx").on(table.organisationId, table.clientRequestId),
  index("compliance_parallel_reconciliation_runs_org_time_idx").on(table.organisationId, table.runAt, table.id),
  index("compliance_parallel_reconciliation_runs_governed_inputs_idx").on(table.organisationId, table.activityVersionId, table.calculatorVersionId, table.mappingArtifactId, table.runAt),
  check("compliance_parallel_reconciliation_runs_request_check", sql`length(${table.clientRequestId}) BETWEEN 8 AND 120 AND length(${table.requestSha256}) = 64 AND lower(${table.requestSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_parallel_reconciliation_runs_activity_check", sql`${table.activityVersionNumber} > 0 AND length(${table.activityPublicationSnapshotSha256}) = 64 AND lower(${table.activityPublicationSnapshotSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_parallel_reconciliation_runs_calculator_check", sql`${table.calculatorVersionNumber} > 0 AND length(${table.calculatorOfficialSourceSha256}) = 64 AND lower(${table.calculatorOfficialSourceSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_parallel_reconciliation_runs_vectors_check", sql`${table.goldenVectorStatus} = 'passed' AND ${table.goldenVectorCount} > 0 AND length(${table.goldenVectorSuiteSha256}) = 64 AND lower(${table.goldenVectorSuiteSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_parallel_reconciliation_runs_mapping_check", sql`trim(${table.mappingVersion}) <> '' AND length(${table.mappingArtifactSha256}) = 64 AND lower(${table.mappingArtifactSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_parallel_reconciliation_runs_engine_check", sql`(${table.calculatorEngineContractHash} = '' OR (length(${table.calculatorEngineContractHash}) = 71 AND ${table.calculatorEngineContractHash} GLOB 'sha256:*' AND lower(substr(${table.calculatorEngineContractHash}, 8)) NOT GLOB '*[^0-9a-f]*')) AND (${table.calculatorSuiteReceiptHash} = '' OR (length(${table.calculatorSuiteReceiptHash}) = 71 AND ${table.calculatorSuiteReceiptHash} GLOB 'sha256:*' AND lower(substr(${table.calculatorSuiteReceiptHash}, 8)) NOT GLOB '*[^0-9a-f]*'))`),
  check("compliance_parallel_reconciliation_runs_boundary_check", sql`${table.comparisonScope} IN ('verified_output_hash_vs_manual_reference_non_evidentiary', 'verified_output_hash_vs_dataforce_staged_row_non_evidentiary') AND ${table.status} = 'dry_run_completed' AND ${table.externalSubmissionEnabled} = 0 AND ${table.certificateCreationEnabled} = 0`),
  check("compliance_parallel_reconciliation_runs_reference_check", sql`(${table.comparisonScope} = 'verified_output_hash_vs_manual_reference_non_evidentiary' AND ${table.referenceOrigin} = 'caller_supplied' AND ${table.referenceScope} = 'manual_reference_non_evidentiary') OR (${table.comparisonScope} = 'verified_output_hash_vs_dataforce_staged_row_non_evidentiary' AND ${table.referenceOrigin} = 'dataforce_staged_row' AND ${table.referenceScope} = 'dataforce_certificate_quantity_non_evidentiary' AND trim(${table.calculatorEngineReceiptId}) <> '' AND trim(${table.calculatorEngineContractHash}) <> '' AND trim(${table.calculatorSuiteReceiptHash}) <> '')`),
  check("compliance_parallel_reconciliation_runs_count_check", sql`${table.rowCount} > 0 AND ${table.rowCount} <= 250 AND ${table.matchedCount} >= 0 AND ${table.mismatchedCount} >= 0 AND ${table.rowCount} = ${table.matchedCount} + ${table.mismatchedCount}`),
  check("compliance_parallel_reconciliation_runs_actor_check", sql`trim(${table.runByUid}) <> '' AND datetime(${table.runAt}) IS NOT NULL`),
]);

export const complianceParallelReconciliationRows = sqliteTable("compliance_parallel_reconciliation_rows", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  runId: text("run_id").notNull(),
  rowNumber: integer("row_number").notNull(),
  caseId: text("case_id").notNull(),
  caseRevision: integer("case_revision").notNull(),
  caseSnapshotSha256: text("case_snapshot_sha256").notNull(),
  calculationRunId: text("calculation_run_id").notNull(),
  inputSha256: text("input_sha256").notNull(),
  outputSha256: text("output_sha256").notNull(),
  referenceSha256: text("reference_sha256").notNull(),
  result: text("result").notNull(),
  externalSubmissionEnabled: integer("external_submission_enabled", { mode: "boolean" }).notNull().default(false),
  certificateCreationEnabled: integer("certificate_creation_enabled", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_parallel_reconciliation_rows_run_row_idx").on(table.runId, table.rowNumber),
  uniqueIndex("compliance_parallel_reconciliation_rows_run_case_idx").on(table.runId, table.caseId),
  index("compliance_parallel_reconciliation_rows_org_result_idx").on(table.organisationId, table.runId, table.result, table.rowNumber),
  check("compliance_parallel_reconciliation_rows_row_check", sql`${table.rowNumber} > 0 AND ${table.rowNumber} <= 250 AND ${table.caseRevision} > 0`),
  check("compliance_parallel_reconciliation_rows_case_hash_check", sql`length(${table.caseSnapshotSha256}) = 64 AND lower(${table.caseSnapshotSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_parallel_reconciliation_rows_input_hash_check", sql`length(${table.inputSha256}) = 64 AND lower(${table.inputSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_parallel_reconciliation_rows_output_hash_check", sql`length(${table.outputSha256}) = 64 AND lower(${table.outputSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_parallel_reconciliation_rows_reference_hash_check", sql`length(${table.referenceSha256}) = 64 AND lower(${table.referenceSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_parallel_reconciliation_rows_result_check", sql`(${table.result} = 'matched' AND ${table.outputSha256} = ${table.referenceSha256}) OR (${table.result} = 'mismatched' AND ${table.outputSha256} <> ${table.referenceSha256})`),
  check("compliance_parallel_reconciliation_rows_boundary_check", sql`${table.externalSubmissionEnabled} = 0 AND ${table.certificateCreationEnabled} = 0 AND datetime(${table.createdAt}) IS NOT NULL`),
]);

export const complianceParallelReferenceBindings = sqliteTable("compliance_parallel_reference_bindings", {
  id: text("id").primaryKey(),
  organisationId: text("organisation_id").notNull(),
  runId: text("run_id").notNull(),
  parallelRowId: text("parallel_row_id").notNull(),
  mappingArtifactId: text("mapping_artifact_id").notNull(),
  mappingVersion: text("mapping_version").notNull(),
  mappingArtifactSha256: text("mapping_artifact_sha256").notNull(),
  transformationContract: text("transformation_contract").notNull().default("dataforce-jobs-v1:certificate-quantity-v1"),
  legacyBatchId: text("legacy_batch_id").notNull(),
  legacyBatchContentSha256: text("legacy_batch_content_sha256").notNull(),
  legacyImportRowId: text("legacy_import_row_id").notNull(),
  legacyRowNumber: integer("legacy_row_number").notNull(),
  legacyRowSha256: text("legacy_row_sha256").notNull(),
  dataforceAppId: text("dataforce_app_id").notNull().default(""),
  dataforceJobId: text("dataforce_job_id").notNull(),
  tlinkCaseId: text("tlink_case_id").notNull(),
  tlinkWorkOrderId: text("tlink_work_order_id").notNull(),
  tlinkWorkNumber: text("tlink_work_number").notNull(),
  identityMatchBasis: text("identity_match_basis").notNull(),
  referenceSnapshot: text("reference_snapshot").notNull(),
  referenceSha256: text("reference_sha256").notNull(),
  evidenceUse: text("evidence_use").notNull().default("non_evidentiary"),
  externalSubmissionEnabled: integer("external_submission_enabled", { mode: "boolean" }).notNull().default(false),
  certificateCreationEnabled: integer("certificate_creation_enabled", { mode: "boolean" }).notNull().default(false),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_parallel_reference_bindings_run_row_idx").on(table.runId, table.parallelRowId),
  uniqueIndex("compliance_parallel_reference_bindings_run_legacy_idx").on(table.runId, table.legacyImportRowId),
  index("compliance_parallel_reference_bindings_org_source_idx").on(table.organisationId, table.legacyBatchId, table.legacyImportRowId),
  check("compliance_parallel_reference_bindings_mapping_check", sql`trim(${table.mappingVersion}) <> '' AND length(${table.mappingArtifactSha256}) = 64 AND lower(${table.mappingArtifactSha256}) NOT GLOB '*[^0-9a-f]*' AND ${table.transformationContract} = 'dataforce-jobs-v1:certificate-quantity-v1'`),
  check("compliance_parallel_reference_bindings_source_hash_check", sql`length(${table.legacyBatchContentSha256}) = 64 AND lower(${table.legacyBatchContentSha256}) NOT GLOB '*[^0-9a-f]*' AND ${table.legacyRowNumber} > 1 AND length(${table.legacyRowSha256}) = 64 AND lower(${table.legacyRowSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_parallel_reference_bindings_identity_check", sql`trim(${table.dataforceJobId}) <> '' AND trim(${table.tlinkCaseId}) <> '' AND trim(${table.tlinkWorkOrderId}) <> '' AND trim(${table.tlinkWorkNumber}) <> '' AND ${table.identityMatchBasis} IN ('job_id', 'app_id_and_job_id')`),
  check("compliance_parallel_reference_bindings_reference_check", sql`json_valid(${table.referenceSnapshot}) AND json_type(${table.referenceSnapshot}, '$.certificateQuantity') IN ('integer', 'real') AND length(${table.referenceSha256}) = 64 AND lower(${table.referenceSha256}) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_parallel_reference_bindings_boundary_check", sql`${table.evidenceUse} = 'non_evidentiary' AND ${table.externalSubmissionEnabled} = 0 AND ${table.certificateCreationEnabled} = 0 AND trim(${table.createdByUid}) <> '' AND datetime(${table.createdAt}) IS NOT NULL`),
]);

export const complianceProductRegistrySnapshots = sqliteTable("compliance_product_registry_snapshots", {
  id: text("id").primaryKey(),
  registryCode: text("registry_code").notNull(),
  contract: text("contract").notNull(),
  sourceManifestJson: text("source_manifest_json").notNull(),
  sourceSha256: text("source_sha256").notNull(),
  recordCount: integer("record_count").notNull(),
  status: text("status").notNull().default("staging"),
  createdAt: text("created_at").notNull(),
  activatedAt: text("activated_at"),
  activatedOn: text("activated_on"),
  supersededAt: text("superseded_at"),
  supersededOn: text("superseded_on"),
}, (table) => [
  uniqueIndex("compliance_product_registry_snapshots_current_idx")
    .on(table.registryCode)
    .where(sql`${table.status} = 'current'`),
  index("compliance_product_registry_snapshots_registry_history_idx")
    .on(table.registryCode, table.createdAt, table.id),
  index("compliance_product_registry_snapshots_status_idx")
    .on(table.status, table.createdAt, table.id),
  check("compliance_product_registry_snapshots_id_check", sql`trim(${table.id}) = ${table.id} AND length(${table.id}) BETWEEN 8 AND 160`),
  check("compliance_product_registry_snapshots_registry_check", sql`trim(${table.registryCode}) = ${table.registryCode} AND ${table.registryCode} = lower(${table.registryCode}) AND length(${table.registryCode}) BETWEEN 3 AND 80 AND ${table.registryCode} NOT GLOB '*[^a-z0-9:_-]*'`),
  check("compliance_product_registry_snapshots_contract_check", sql`${table.contract} = 'creditex-sres-official-registry/v1'`),
  check("compliance_product_registry_snapshots_manifest_check", sql`json_valid(${table.sourceManifestJson}) AND json_type(${table.sourceManifestJson}) = 'object' AND length(${table.sourceManifestJson}) BETWEEN 2 AND 32768`),
  check("compliance_product_registry_snapshots_hash_check", sql`length(${table.sourceSha256}) = 64 AND ${table.sourceSha256} = lower(${table.sourceSha256}) AND ${table.sourceSha256} NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_product_registry_snapshots_count_check", sql`${table.recordCount} > 0 AND ${table.recordCount} <= 50000`),
  check("compliance_product_registry_snapshots_status_check", sql`${table.status} IN ('staging', 'current', 'superseded')`),
  check("compliance_product_registry_snapshots_timestamps_check", sql`datetime(${table.createdAt}) IS NOT NULL AND (${table.activatedAt} IS NULL OR datetime(${table.activatedAt}) IS NOT NULL) AND (${table.supersededAt} IS NULL OR datetime(${table.supersededAt}) IS NOT NULL) AND (${table.activatedOn} IS NULL OR (length(${table.activatedOn}) = 10 AND date(${table.activatedOn}) = ${table.activatedOn})) AND (${table.supersededOn} IS NULL OR (length(${table.supersededOn}) = 10 AND date(${table.supersededOn}) = ${table.supersededOn}))`),
  check("compliance_product_registry_snapshots_lifecycle_check", sql`(${table.status} = 'staging' AND ${table.activatedAt} IS NULL AND ${table.activatedOn} IS NULL AND ${table.supersededAt} IS NULL AND ${table.supersededOn} IS NULL) OR (${table.status} = 'current' AND ${table.activatedAt} IS NOT NULL AND ${table.activatedOn} IS NOT NULL AND datetime(${table.activatedAt}) >= datetime(${table.createdAt}) AND ${table.supersededAt} IS NULL AND ${table.supersededOn} IS NULL) OR (${table.status} = 'superseded' AND ${table.activatedAt} IS NOT NULL AND ${table.activatedOn} IS NOT NULL AND ${table.supersededAt} IS NOT NULL AND ${table.supersededOn} IS NOT NULL AND datetime(${table.activatedAt}) >= datetime(${table.createdAt}) AND datetime(${table.supersededAt}) >= datetime(${table.activatedAt}) AND ${table.supersededOn} >= ${table.activatedOn})`),
]);

export const complianceProductRegistryProducts = sqliteTable("compliance_product_registry_products", {
  id: text("id").primaryKey(),
  snapshotId: text("snapshot_id").notNull().references(
    () => complianceProductRegistrySnapshots.id,
    { onDelete: "cascade" },
  ),
  sourceRecordKey: text("source_record_key").notNull(),
  sourceItem: text("source_item").notNull(),
  technology: text("technology").notNull(),
  category: text("category").notNull(),
  brand: text("brand").notNull(),
  model: text("model").notNull(),
  searchText: text("search_text").notNull(),
  eligibleFrom: text("eligible_from").notNull(),
  eligibleTo: text("eligible_to").notNull(),
  zone1Stcs: integer("zone_1_stcs"),
  zone2Stcs: integer("zone_2_stcs"),
  zone3Stcs: integer("zone_3_stcs"),
  zone4Stcs: integer("zone_4_stcs"),
  zone5Stcs: integer("zone_5_stcs"),
}, (table) => [
  uniqueIndex("compliance_product_registry_products_snapshot_source_idx")
    .on(table.snapshotId, table.sourceRecordKey),
  index("compliance_product_registry_products_selection_idx")
    .on(table.snapshotId, table.technology, table.category, table.eligibleFrom, table.eligibleTo),
  index("compliance_product_registry_products_search_idx")
    .on(table.snapshotId, table.technology, table.searchText, table.id),
  index("compliance_product_registry_products_model_idx")
    .on(table.snapshotId, table.technology, table.brand, table.model, table.id),
  check("compliance_product_registry_products_id_check", sql`trim(${table.id}) = ${table.id} AND length(${table.id}) BETWEEN 8 AND 200`),
  check("compliance_product_registry_products_source_key_check", sql`trim(${table.sourceRecordKey}) = ${table.sourceRecordKey} AND length(${table.sourceRecordKey}) BETWEEN 3 AND 240`),
  check("compliance_product_registry_products_source_item_check", sql`length(${table.sourceItem}) BETWEEN 1 AND 32 AND ${table.sourceItem} GLOB '[0-9]*' AND ${table.sourceItem} NOT GLOB '*[^0-9]*'`),
  check("compliance_product_registry_products_technology_check", sql`${table.technology} IN ('air_source_heat_pump', 'solar_water_heater')`),
  check("compliance_product_registry_products_category_check", sql`${table.category} IN ('capacity_at_most_425l', 'capacity_less_than_700l', 'capacity_at_least_700l')`),
  check("compliance_product_registry_products_brand_check", sql`trim(${table.brand}) = ${table.brand} AND length(${table.brand}) BETWEEN 1 AND 200`),
  check("compliance_product_registry_products_model_check", sql`trim(${table.model}) = ${table.model} AND length(${table.model}) BETWEEN 1 AND 200`),
  check("compliance_product_registry_products_search_check", sql`trim(${table.searchText}) = ${table.searchText} AND ${table.searchText} = lower(${table.searchText}) AND length(${table.searchText}) BETWEEN 1 AND 600`),
  check("compliance_product_registry_products_dates_check", sql`date(${table.eligibleFrom}) = ${table.eligibleFrom} AND date(${table.eligibleTo}) = ${table.eligibleTo} AND ${table.eligibleTo} >= ${table.eligibleFrom}`),
  check("compliance_product_registry_products_zone_values_check", sql`(${table.zone1Stcs} IS NULL OR ${table.zone1Stcs} BETWEEN 0 AND 1000000) AND (${table.zone2Stcs} IS NULL OR ${table.zone2Stcs} BETWEEN 0 AND 1000000) AND (${table.zone3Stcs} IS NULL OR ${table.zone3Stcs} BETWEEN 0 AND 1000000) AND (${table.zone4Stcs} IS NULL OR ${table.zone4Stcs} BETWEEN 0 AND 1000000) AND (${table.zone5Stcs} IS NULL OR ${table.zone5Stcs} BETWEEN 0 AND 1000000) AND coalesce(${table.zone1Stcs}, 0) + coalesce(${table.zone2Stcs}, 0) + coalesce(${table.zone3Stcs}, 0) + coalesce(${table.zone4Stcs}, 0) + coalesce(${table.zone5Stcs}, 0) > 0`),
  check("compliance_product_registry_products_source_shape_check", sql`(${table.technology} = 'air_source_heat_pump' AND ${table.category} = 'capacity_at_most_425l' AND ${table.sourceRecordKey} = 'cer-ashp:' || ${table.sourceItem}) OR (${table.technology} = 'solar_water_heater' AND ${table.category} = 'capacity_less_than_700l' AND ${table.sourceRecordKey} = 'cer-swh-lt-700l:' || ${table.sourceItem} AND ${table.zone5Stcs} IS NULL) OR (${table.technology} = 'solar_water_heater' AND ${table.category} = 'capacity_at_least_700l' AND ${table.sourceRecordKey} = 'cer-swh-ge-700l:' || ${table.sourceItem} AND ${table.zone5Stcs} IS NULL)`),
]);

export const complianceProductRegistrySourceArtifacts = sqliteTable("compliance_product_registry_source_artifacts", {
  id: text("id").primaryKey(),
  snapshotId: text("snapshot_id").notNull().references(
    () => complianceProductRegistrySnapshots.id,
    { onDelete: "cascade" },
  ),
  sourceKey: text("source_key").notNull(),
  sourceUrl: text("source_url").notNull(),
  sourceSha256: text("source_sha256").notNull(),
  contentType: text("content_type").notNull(),
  byteLength: integer("byte_length").notNull(),
  recordCount: integer("record_count").notNull(),
  objectKey: text("object_key").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_product_registry_source_artifacts_source_idx")
    .on(table.snapshotId, table.sourceKey),
  index("compliance_product_registry_source_artifacts_hash_idx")
    .on(table.sourceSha256, table.createdAt, table.id),
  check("compliance_product_registry_source_artifacts_id_check", sql`trim(${table.id}) = ${table.id} AND length(${table.id}) BETWEEN 8 AND 200`),
  check("compliance_product_registry_source_artifacts_key_check", sql`${table.sourceKey} IN ('cer-ashp', 'cer-swh-lt-700l', 'cer-swh-ge-700l', 'cer-swh-ashp-postcode-zones', 'cer-pv-postcode-zones')`),
  check("compliance_product_registry_source_artifacts_url_check", sql`trim(${table.sourceUrl}) = ${table.sourceUrl} AND length(${table.sourceUrl}) BETWEEN 20 AND 1000 AND ${table.sourceUrl} GLOB 'https://cer.gov.au/*'`),
  check("compliance_product_registry_source_artifacts_hash_check", sql`length(${table.sourceSha256}) = 64 AND ${table.sourceSha256} = lower(${table.sourceSha256}) AND ${table.sourceSha256} NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_product_registry_source_artifacts_content_type_check", sql`trim(${table.contentType}) = ${table.contentType} AND length(${table.contentType}) BETWEEN 3 AND 120`),
  check("compliance_product_registry_source_artifacts_size_check", sql`${table.byteLength} BETWEEN 1 AND 1900000 AND trim(${table.objectKey}) = ${table.objectKey} AND length(${table.objectKey}) BETWEEN 80 AND 1000 AND ${table.objectKey} GLOB 'creditex/official-sources/cer_sres_swh/*'`),
  check("compliance_product_registry_source_artifacts_count_check", sql`${table.recordCount} BETWEEN 0 AND 12000`),
  check("compliance_product_registry_source_artifacts_created_check", sql`datetime(${table.createdAt}) IS NOT NULL`),
]);

export const complianceProductRegistrySyncRuns = sqliteTable("compliance_product_registry_sync_runs", {
  id: text("id").primaryKey(),
  registryCode: text("registry_code").notNull(),
  status: text("status").notNull(),
  snapshotId: text("snapshot_id").references(
    () => complianceProductRegistrySnapshots.id,
    { onDelete: "set null" },
  ),
  sourceManifestJson: text("source_manifest_json"),
  sourceSha256: text("source_sha256"),
  recordCount: integer("record_count").notNull(),
  checkedAt: text("checked_at").notNull(),
  message: text("message").notNull().default(""),
}, (table) => [
  index("compliance_product_registry_sync_runs_registry_time_idx")
    .on(table.registryCode, table.checkedAt, table.id),
  index("compliance_product_registry_sync_runs_health_idx")
    .on(table.status, table.checkedAt, table.id),
  index("compliance_product_registry_sync_runs_snapshot_idx")
    .on(table.snapshotId, table.checkedAt, table.id),
  check("compliance_product_registry_sync_runs_id_check", sql`trim(${table.id}) = ${table.id} AND length(${table.id}) BETWEEN 8 AND 200`),
  check("compliance_product_registry_sync_runs_registry_check", sql`trim(${table.registryCode}) = ${table.registryCode} AND ${table.registryCode} = lower(${table.registryCode}) AND length(${table.registryCode}) BETWEEN 3 AND 80 AND ${table.registryCode} NOT GLOB '*[^a-z0-9:_-]*'`),
  check("compliance_product_registry_sync_runs_status_check", sql`${table.status} IN ('success', 'unchanged', 'failed')`),
  check("compliance_product_registry_sync_runs_manifest_check", sql`${table.sourceManifestJson} IS NULL OR (json_valid(${table.sourceManifestJson}) AND json_type(${table.sourceManifestJson}) = 'object' AND length(${table.sourceManifestJson}) BETWEEN 2 AND 32768)`),
  check("compliance_product_registry_sync_runs_hash_check", sql`${table.sourceSha256} IS NULL OR (length(${table.sourceSha256}) = 64 AND ${table.sourceSha256} = lower(${table.sourceSha256}) AND ${table.sourceSha256} NOT GLOB '*[^0-9a-f]*')`),
  check("compliance_product_registry_sync_runs_count_check", sql`${table.recordCount} BETWEEN 0 AND 50000`),
  check("compliance_product_registry_sync_runs_checked_check", sql`datetime(${table.checkedAt}) IS NOT NULL`),
  check("compliance_product_registry_sync_runs_message_check", sql`length(${table.message}) <= 2000`),
  check("compliance_product_registry_sync_runs_state_check", sql`(${table.status} IN ('success', 'unchanged') AND ${table.snapshotId} IS NOT NULL AND ${table.sourceManifestJson} IS NOT NULL AND ${table.sourceSha256} IS NOT NULL AND ${table.recordCount} > 0) OR (${table.status} = 'failed' AND trim(${table.message}) <> '')`),
]);

export const complianceProductRegistrySyncLeases = sqliteTable("compliance_product_registry_sync_leases", {
  registryCode: text("registry_code").primaryKey(),
  leaseId: text("lease_id").notNull(),
  startedAt: text("started_at").notNull(),
  expiresAt: text("expires_at").notNull(),
}, (table) => [
  index("compliance_product_registry_sync_leases_expiry_idx")
    .on(table.expiresAt, table.registryCode),
  check("compliance_product_registry_sync_leases_registry_check", sql`trim(${table.registryCode}) = ${table.registryCode} AND ${table.registryCode} = lower(${table.registryCode}) AND length(${table.registryCode}) BETWEEN 3 AND 80 AND ${table.registryCode} NOT GLOB '*[^a-z0-9:_-]*'`),
  check("compliance_product_registry_sync_leases_id_check", sql`trim(${table.leaseId}) = ${table.leaseId} AND length(${table.leaseId}) BETWEEN 8 AND 160`),
  check("compliance_product_registry_sync_leases_time_check", sql`datetime(${table.startedAt}) IS NOT NULL AND datetime(${table.expiresAt}) IS NOT NULL AND datetime(${table.expiresAt}) > datetime(${table.startedAt})`),
]);

export const complianceOfficialProductSnapshots = sqliteTable("compliance_official_product_snapshots", {
  id: text("id").primaryKey(),
  registryCode: text("registry_code").notNull(),
  contract: text("contract").notNull(),
  sourceManifestJson: text("source_manifest_json").notNull(),
  sourceSha256: text("source_sha256").notNull(),
  sourceCount: integer("source_count").notNull(),
  recordCount: integer("record_count").notNull(),
  status: text("status").notNull().default("staging"),
  createdAt: text("created_at").notNull(),
  activatedAt: text("activated_at"),
  activatedOn: text("activated_on"),
  supersededAt: text("superseded_at"),
  supersededOn: text("superseded_on"),
}, (table) => [
  uniqueIndex("compliance_official_product_snapshots_current_idx")
    .on(table.registryCode).where(sql`${table.status} = 'current'`),
  index("compliance_official_product_snapshots_history_idx")
    .on(table.registryCode, table.createdAt, table.id),
  check("compliance_official_product_snapshots_id_check", sql`trim(${table.id}) = ${table.id} AND length(${table.id}) BETWEEN 8 AND 160`),
  check("compliance_official_product_snapshots_registry_check", sql`trim(${table.registryCode}) = ${table.registryCode} AND ${table.registryCode} = lower(${table.registryCode}) AND length(${table.registryCode}) BETWEEN 3 AND 80 AND ${table.registryCode} NOT GLOB '*[^a-z0-9:_-]*'`),
  check("compliance_official_product_snapshots_contract_check", sql`${table.contract} = 'creditex-official-products/v1'`),
  check("compliance_official_product_snapshots_manifest_check", sql`json_valid(${table.sourceManifestJson}) AND json_type(${table.sourceManifestJson}) = 'object' AND length(${table.sourceManifestJson}) BETWEEN 2 AND 131072`),
  check("compliance_official_product_snapshots_hash_check", sql`length(${table.sourceSha256}) = 64 AND ${table.sourceSha256} = lower(${table.sourceSha256}) AND ${table.sourceSha256} NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_official_product_snapshots_source_count_check", sql`${table.sourceCount} BETWEEN 1 AND 100`),
  check("compliance_official_product_snapshots_record_count_check", sql`${table.recordCount} > 0 AND ${table.recordCount} <= 500000`),
  check("compliance_official_product_snapshots_status_check", sql`${table.status} IN ('staging', 'current', 'superseded')`),
  check("compliance_official_product_snapshots_created_check", sql`datetime(${table.createdAt}) IS NOT NULL`),
  check("compliance_official_product_snapshots_dates_check", sql`(${table.activatedOn} IS NULL OR (length(${table.activatedOn}) = 10 AND date(${table.activatedOn}) = ${table.activatedOn})) AND (${table.supersededOn} IS NULL OR (length(${table.supersededOn}) = 10 AND date(${table.supersededOn}) = ${table.supersededOn}))`),
  check("compliance_official_product_snapshots_state_check", sql`(${table.status} = 'staging' AND ${table.activatedAt} IS NULL AND ${table.activatedOn} IS NULL AND ${table.supersededAt} IS NULL AND ${table.supersededOn} IS NULL) OR (${table.status} = 'current' AND ${table.activatedAt} IS NOT NULL AND ${table.activatedOn} IS NOT NULL AND datetime(${table.activatedAt}) >= datetime(${table.createdAt}) AND ${table.supersededAt} IS NULL AND ${table.supersededOn} IS NULL) OR (${table.status} = 'superseded' AND ${table.activatedAt} IS NOT NULL AND ${table.activatedOn} IS NOT NULL AND ${table.supersededAt} IS NOT NULL AND ${table.supersededOn} IS NOT NULL AND datetime(${table.activatedAt}) >= datetime(${table.createdAt}) AND datetime(${table.supersededAt}) >= datetime(${table.activatedAt}) AND ${table.supersededOn} >= ${table.activatedOn})`),
]);

export const complianceOfficialProducts = sqliteTable("compliance_official_products", {
  id: text("id").primaryKey(),
  snapshotId: text("snapshot_id").notNull().references(
    () => complianceOfficialProductSnapshots.id,
    { onDelete: "cascade" },
  ),
  sourceKey: text("source_key").notNull(),
  sourceRecordKey: text("source_record_key").notNull(),
  productKind: text("product_kind").notNull(),
  manufacturer: text("manufacturer").notNull().default(""),
  brand: text("brand").notNull().default(""),
  model: text("model").notNull(),
  series: text("series").notNull().default(""),
  registrationNumber: text("registration_number").notNull().default(""),
  certificateNumber: text("certificate_number").notNull().default(""),
  approvalStatus: text("approval_status").notNull(),
  eligibleFrom: text("eligible_from").notNull().default(""),
  eligibleTo: text("eligible_to").notNull().default(""),
  registryEffectiveFrom: text("registry_effective_from").notNull(),
  availableInAustralia: integer("available_in_australia", { mode: "boolean" }).notNull().default(true),
  searchText: text("search_text").notNull(),
  attributesJson: text("attributes_json").notNull().default("{}"),
}, (table) => [
  uniqueIndex("compliance_official_products_source_record_idx")
    .on(table.snapshotId, table.sourceKey, table.sourceRecordKey),
  index("compliance_official_products_selection_idx")
    .on(table.snapshotId, table.productKind, table.registryEffectiveFrom, table.eligibleFrom, table.eligibleTo, table.id),
  index("compliance_official_products_search_idx")
    .on(table.snapshotId, table.productKind, table.searchText, table.id),
  index("compliance_official_products_model_idx")
    .on(table.snapshotId, table.productKind, table.brand, table.model, table.id),
  index("compliance_official_products_registration_idx")
    .on(table.snapshotId, table.registrationNumber, table.certificateNumber, table.id),
  check("compliance_official_products_id_check", sql`trim(${table.id}) = ${table.id} AND length(${table.id}) BETWEEN 8 AND 640`),
  check("compliance_official_products_source_check", sql`trim(${table.sourceKey}) = ${table.sourceKey} AND ${table.sourceKey} = lower(${table.sourceKey}) AND length(${table.sourceKey}) BETWEEN 3 AND 80 AND ${table.sourceKey} NOT GLOB '*[^a-z0-9:_-]*'`),
  check("compliance_official_products_source_record_check", sql`trim(${table.sourceRecordKey}) = ${table.sourceRecordKey} AND length(${table.sourceRecordKey}) BETWEEN 1 AND 500`),
  check("compliance_official_products_kind_check", sql`trim(${table.productKind}) = ${table.productKind} AND ${table.productKind} = lower(${table.productKind}) AND length(${table.productKind}) BETWEEN 3 AND 80 AND ${table.productKind} NOT GLOB '*[^a-z0-9_:-]*'`),
  check("compliance_official_products_identity_check", sql`trim(${table.manufacturer}) = ${table.manufacturer} AND length(${table.manufacturer}) <= 300 AND trim(${table.brand}) = ${table.brand} AND length(${table.brand}) <= 300 AND trim(${table.model}) = ${table.model} AND length(${table.model}) BETWEEN 1 AND 500 AND trim(${table.series}) = ${table.series} AND length(${table.series}) <= 300`),
  check("compliance_official_products_numbers_check", sql`trim(${table.registrationNumber}) = ${table.registrationNumber} AND length(${table.registrationNumber}) <= 200 AND trim(${table.certificateNumber}) = ${table.certificateNumber} AND length(${table.certificateNumber}) <= 200`),
  check("compliance_official_products_status_check", sql`trim(${table.approvalStatus}) = ${table.approvalStatus} AND ${table.approvalStatus} = lower(${table.approvalStatus}) AND length(${table.approvalStatus}) BETWEEN 1 AND 80 AND ${table.approvalStatus} NOT GLOB '*[^a-z0-9_:-]*'`),
  check("compliance_official_products_dates_check", sql`(${table.eligibleFrom} = '' OR date(${table.eligibleFrom}) = ${table.eligibleFrom}) AND (${table.eligibleTo} = '' OR date(${table.eligibleTo}) = ${table.eligibleTo}) AND length(${table.registryEffectiveFrom}) = 10 AND date(${table.registryEffectiveFrom}) = ${table.registryEffectiveFrom} AND (${table.eligibleFrom} = '' OR ${table.eligibleTo} = '' OR ${table.eligibleTo} >= ${table.eligibleFrom})`),
  check("compliance_official_products_available_check", sql`${table.availableInAustralia} IN (0, 1)`),
  check("compliance_official_products_search_check", sql`trim(${table.searchText}) = ${table.searchText} AND ${table.searchText} = lower(${table.searchText}) AND length(${table.searchText}) BETWEEN 1 AND 2000`),
  check("compliance_official_products_attributes_check", sql`json_valid(${table.attributesJson}) AND json_type(${table.attributesJson}) = 'object' AND length(${table.attributesJson}) BETWEEN 2 AND 65536`),
]);

export const complianceOfficialProductArtifacts = sqliteTable("compliance_official_product_artifacts", {
  id: text("id").primaryKey(),
  snapshotId: text("snapshot_id").notNull().references(
    () => complianceOfficialProductSnapshots.id,
    { onDelete: "cascade" },
  ),
  sourceKey: text("source_key").notNull(),
  sourceUrl: text("source_url").notNull(),
  sourceSha256: text("source_sha256").notNull(),
  contentType: text("content_type").notNull(),
  byteLength: integer("byte_length").notNull(),
  recordCount: integer("record_count").notNull(),
  objectKey: text("object_key").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("compliance_official_product_artifacts_source_idx")
    .on(table.snapshotId, table.sourceKey),
  index("compliance_official_product_artifacts_hash_idx")
    .on(table.sourceSha256, table.createdAt, table.id),
  check("compliance_official_product_artifacts_id_check", sql`trim(${table.id}) = ${table.id} AND length(${table.id}) BETWEEN 8 AND 260`),
  check("compliance_official_product_artifacts_source_check", sql`trim(${table.sourceKey}) = ${table.sourceKey} AND ${table.sourceKey} = lower(${table.sourceKey}) AND length(${table.sourceKey}) BETWEEN 3 AND 80 AND ${table.sourceKey} NOT GLOB '*[^a-z0-9:_-]*'`),
  check("compliance_official_product_artifacts_url_check", sql`trim(${table.sourceUrl}) = ${table.sourceUrl} AND length(${table.sourceUrl}) BETWEEN 12 AND 2000 AND ${table.sourceUrl} GLOB 'https://*'`),
  check("compliance_official_product_artifacts_hash_check", sql`length(${table.sourceSha256}) = 64 AND ${table.sourceSha256} = lower(${table.sourceSha256}) AND ${table.sourceSha256} NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_official_product_artifacts_type_check", sql`trim(${table.contentType}) = ${table.contentType} AND length(${table.contentType}) BETWEEN 3 AND 160`),
  check("compliance_official_product_artifacts_size_check", sql`${table.byteLength} BETWEEN 1 AND 100000000`),
  check("compliance_official_product_artifacts_count_check", sql`${table.recordCount} BETWEEN 0 AND 500000`),
  check("compliance_official_product_artifacts_object_check", sql`trim(${table.objectKey}) = ${table.objectKey} AND length(${table.objectKey}) BETWEEN 60 AND 2000 AND ${table.objectKey} GLOB 'creditex/official-products/*'`),
  check("compliance_official_product_artifacts_created_check", sql`datetime(${table.createdAt}) IS NOT NULL`),
]);

export const complianceOfficialProductSyncRuns = sqliteTable("compliance_official_product_sync_runs", {
  id: text("id").primaryKey(),
  registryCode: text("registry_code").notNull(),
  status: text("status").notNull(),
  snapshotId: text("snapshot_id").references(
    () => complianceOfficialProductSnapshots.id,
    { onDelete: "set null" },
  ),
  sourceManifestJson: text("source_manifest_json"),
  sourceSha256: text("source_sha256"),
  recordCount: integer("record_count").notNull(),
  checkedAt: text("checked_at").notNull(),
  message: text("message").notNull().default(""),
}, (table) => [
  index("compliance_official_product_sync_runs_registry_idx")
    .on(table.registryCode, table.checkedAt, table.id),
  index("compliance_official_product_sync_runs_snapshot_idx")
    .on(table.snapshotId, table.checkedAt, table.id),
  check("compliance_official_product_sync_runs_id_check", sql`trim(${table.id}) = ${table.id} AND length(${table.id}) BETWEEN 8 AND 200`),
  check("compliance_official_product_sync_runs_registry_check", sql`trim(${table.registryCode}) = ${table.registryCode} AND ${table.registryCode} = lower(${table.registryCode}) AND length(${table.registryCode}) BETWEEN 3 AND 80 AND ${table.registryCode} NOT GLOB '*[^a-z0-9:_-]*'`),
  check("compliance_official_product_sync_runs_status_check", sql`${table.status} IN ('success', 'unchanged', 'failed')`),
  check("compliance_official_product_sync_runs_manifest_check", sql`${table.sourceManifestJson} IS NULL OR (json_valid(${table.sourceManifestJson}) AND json_type(${table.sourceManifestJson}) = 'object' AND length(${table.sourceManifestJson}) BETWEEN 2 AND 131072)`),
  check("compliance_official_product_sync_runs_hash_check", sql`${table.sourceSha256} IS NULL OR (length(${table.sourceSha256}) = 64 AND ${table.sourceSha256} = lower(${table.sourceSha256}) AND ${table.sourceSha256} NOT GLOB '*[^0-9a-f]*')`),
  check("compliance_official_product_sync_runs_count_check", sql`${table.recordCount} BETWEEN 0 AND 500000`),
  check("compliance_official_product_sync_runs_checked_check", sql`datetime(${table.checkedAt}) IS NOT NULL`),
  check("compliance_official_product_sync_runs_message_check", sql`length(${table.message}) <= 2000`),
  check("compliance_official_product_sync_runs_state_check", sql`(${table.status} IN ('success', 'unchanged') AND ${table.snapshotId} IS NOT NULL AND ${table.sourceManifestJson} IS NOT NULL AND ${table.sourceSha256} IS NOT NULL AND ${table.recordCount} > 0) OR (${table.status} = 'failed' AND trim(${table.message}) <> '')`),
]);

export const complianceOfficialProductSyncLeases = sqliteTable("compliance_official_product_sync_leases", {
  registryCode: text("registry_code").primaryKey(),
  leaseId: text("lease_id").notNull(),
  startedAt: text("started_at").notNull(),
  expiresAt: text("expires_at").notNull(),
}, (table) => [
  index("compliance_official_product_sync_leases_expiry_idx")
    .on(table.expiresAt, table.registryCode),
  check("compliance_official_product_sync_leases_registry_check", sql`trim(${table.registryCode}) = ${table.registryCode} AND ${table.registryCode} = lower(${table.registryCode}) AND length(${table.registryCode}) BETWEEN 3 AND 80 AND ${table.registryCode} NOT GLOB '*[^a-z0-9:_-]*'`),
  check("compliance_official_product_sync_leases_id_check", sql`trim(${table.leaseId}) = ${table.leaseId} AND length(${table.leaseId}) BETWEEN 8 AND 160`),
  check("compliance_official_product_sync_leases_time_check", sql`datetime(${table.startedAt}) IS NOT NULL AND datetime(${table.expiresAt}) IS NOT NULL AND datetime(${table.expiresAt}) > datetime(${table.startedAt})`),
]);

export const tradeRentalInspections = sqliteTable("trade_rental_inspections", {
  id: text("id").primaryKey(),
  workOrderId: text("work_order_id").notNull().references(() => tradeWorkOrders.id, { onDelete: "restrict" }),
  firebaseUid: text("firebase_uid").notNull(),
  serviceSiteId: text("service_site_id").notNull().default(""),
  inspectionNumber: text("inspection_number").notNull(),
  jurisdiction: text("jurisdiction").notNull().default("VIC"),
  status: text("status").notNull().default("draft"),
  templateKey: text("template_key").notNull(),
  templateVersion: integer("template_version").notNull(),
  rulesEffectiveFrom: text("rules_effective_from").notNull(),
  assessmentScope: text("assessment_scope").notNull().default("current_minimum_standards"),
  moduleSelectionSnapshot: text("module_selection_snapshot").notNull(),
  selectedModulesSnapshot: text("selected_modules_snapshot"),
  propertySnapshot: text("property_snapshot").notNull().default("{}"),
  assessorUid: text("assessor_uid").notNull().default(""),
  assessorMemberId: text("assessor_member_id").notNull().default(""),
  assessorSnapshot: text("assessor_snapshot").notNull().default("{}"),
  revision: integer("revision").notNull().default(1),
  creationRequestId: text("creation_request_id").notNull().default(""),
  issuedReportId: text("issued_report_id").notNull().default(""),
  submittedAt: text("submitted_at").notNull().default(""),
  issuedAt: text("issued_at").notNull().default(""),
  supersededAt: text("superseded_at").notNull().default(""),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_rental_inspections_owner_work_idx").on(table.firebaseUid, table.workOrderId),
  uniqueIndex("trade_rental_inspections_owner_number_idx").on(table.firebaseUid, table.inspectionNumber),
  uniqueIndex("trade_rental_inspections_creation_request_idx").on(table.firebaseUid, table.creationRequestId).where(sql`${table.creationRequestId} <> ''`),
  index("trade_rental_inspections_owner_status_idx").on(table.firebaseUid, table.status, table.updatedAt),
  index("trade_rental_inspections_work_idx").on(table.workOrderId, table.updatedAt),
  check("trade_rental_inspections_identity_check", sql`trim(${table.id}) <> '' AND trim(${table.workOrderId}) <> '' AND trim(${table.firebaseUid}) <> '' AND trim(${table.inspectionNumber}) <> '' AND ${table.jurisdiction} = 'VIC'`),
  check("trade_rental_inspections_status_check", sql`${table.status} IN ('draft', 'scheduled', 'in_progress', 'submitted', 'issuing', 'issued', 'superseded', 'withdrawn')`),
  check("trade_rental_inspections_template_check", sql`${table.templateKey} = 'vic-rental-minimum-standards' AND ${table.templateVersion} > 0 AND date(${table.rulesEffectiveFrom}) = ${table.rulesEffectiveFrom}`),
  check("trade_rental_inspections_scope_check", sql`${table.assessmentScope} IN ('current_minimum_standards', 'energy_readiness_2027')`),
  check("trade_rental_inspections_modules_check", sql`json_valid(${table.moduleSelectionSnapshot}) AND json_type(${table.moduleSelectionSnapshot}) = 'array' AND json_array_length(${table.moduleSelectionSnapshot}) BETWEEN 1 AND 4 AND json_extract(${table.moduleSelectionSnapshot}, '$[0]') = 'minimum_standards' AND coalesce(json_extract(${table.moduleSelectionSnapshot}, '$[1]'), '') IN ('', 'electrical_safety_check', 'gas_safety_check', 'smoke_alarm_check') AND coalesce(json_extract(${table.moduleSelectionSnapshot}, '$[2]'), '') IN ('', 'electrical_safety_check', 'gas_safety_check', 'smoke_alarm_check') AND coalesce(json_extract(${table.moduleSelectionSnapshot}, '$[3]'), '') IN ('', 'electrical_safety_check', 'gas_safety_check', 'smoke_alarm_check')`),
  check("trade_rental_inspections_selected_modules_check", sql`${table.selectedModulesSnapshot} IS NULL OR (json_valid(${table.selectedModulesSnapshot}) AND json_type(${table.selectedModulesSnapshot}) = 'array' AND json_array_length(${table.selectedModulesSnapshot}) BETWEEN 1 AND 4 AND json_extract(${table.selectedModulesSnapshot}, '$[0]') IN ('minimum_standards', 'electrical_safety_check', 'gas_safety_check', 'smoke_alarm_check') AND coalesce(json_extract(${table.selectedModulesSnapshot}, '$[1]'), '') IN ('', 'minimum_standards', 'electrical_safety_check', 'gas_safety_check', 'smoke_alarm_check') AND coalesce(json_extract(${table.selectedModulesSnapshot}, '$[2]'), '') IN ('', 'minimum_standards', 'electrical_safety_check', 'gas_safety_check', 'smoke_alarm_check') AND coalesce(json_extract(${table.selectedModulesSnapshot}, '$[3]'), '') IN ('', 'minimum_standards', 'electrical_safety_check', 'gas_safety_check', 'smoke_alarm_check') AND (json_array_length(${table.selectedModulesSnapshot}) < 2 OR json_extract(${table.selectedModulesSnapshot}, '$[1]') <> json_extract(${table.selectedModulesSnapshot}, '$[0]')) AND (json_array_length(${table.selectedModulesSnapshot}) < 3 OR json_extract(${table.selectedModulesSnapshot}, '$[2]') NOT IN (json_extract(${table.selectedModulesSnapshot}, '$[0]'), json_extract(${table.selectedModulesSnapshot}, '$[1]'))) AND (json_array_length(${table.selectedModulesSnapshot}) < 4 OR json_extract(${table.selectedModulesSnapshot}, '$[3]') NOT IN (json_extract(${table.selectedModulesSnapshot}, '$[0]'), json_extract(${table.selectedModulesSnapshot}, '$[1]'), json_extract(${table.selectedModulesSnapshot}, '$[2]'))))`),
  check("trade_rental_inspections_snapshots_check", sql`json_valid(${table.propertySnapshot}) AND json_type(${table.propertySnapshot}) = 'object' AND json_valid(${table.assessorSnapshot}) AND json_type(${table.assessorSnapshot}) = 'object'`),
  check("trade_rental_inspections_revision_check", sql`${table.revision} > 0`),
  check("trade_rental_inspections_lifecycle_check", sql`(${table.status} = 'issued' AND datetime(${table.issuedAt}) IS NOT NULL AND trim(${table.issuedReportId}) <> '') OR (${table.status} <> 'issued')`),
  check("trade_rental_inspections_time_check", sql`datetime(${table.createdAt}) IS NOT NULL AND datetime(${table.updatedAt}) IS NOT NULL`),
]);

export const tradeRentalInspectionModules = sqliteTable("trade_rental_inspection_modules", {
  id: text("id").primaryKey(),
  inspectionId: text("inspection_id").notNull().references(() => tradeRentalInspections.id, { onDelete: "restrict" }),
  firebaseUid: text("firebase_uid").notNull(),
  moduleKey: text("module_key").notNull(),
  required: integer("required", { mode: "boolean" }).notNull().default(false),
  selectedRequired: integer("selected_required", { mode: "boolean" }),
  status: text("status").notNull().default("not_started"),
  templateVersion: integer("template_version").notNull(),
  templateName: text("template_name").notNull(),
  requiredCapability: text("required_capability").notNull(),
  templateSnapshot: text("template_snapshot").notNull(),
  answers: text("answers").notNull().default("{}"),
  credentialSnapshot: text("credential_snapshot").notNull().default("{}"),
  revision: integer("revision").notNull().default(1),
  completedByUid: text("completed_by_uid").notNull().default(""),
  completedAt: text("completed_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_rental_modules_inspection_key_idx").on(table.inspectionId, table.moduleKey),
  index("trade_rental_modules_owner_status_idx").on(table.firebaseUid, table.status, table.updatedAt),
  index("trade_rental_modules_inspection_idx").on(table.inspectionId, table.updatedAt),
  check("trade_rental_modules_key_check", sql`${table.moduleKey} IN ('minimum_standards', 'electrical_safety_check', 'gas_safety_check', 'smoke_alarm_check')`),
  check("trade_rental_modules_required_check", sql`(${table.moduleKey} = 'minimum_standards' AND ${table.required} = 1) OR (${table.moduleKey} <> 'minimum_standards' AND ${table.required} = 0)`),
  check("trade_rental_modules_selected_required_check", sql`${table.selectedRequired} IS NULL OR ${table.selectedRequired} = 1`),
  check("trade_rental_modules_status_check", sql`${table.status} IN ('not_started', 'draft', 'complete', 'superseded')`),
  check("trade_rental_modules_snapshot_check", sql`json_valid(${table.templateSnapshot}) AND json_type(${table.templateSnapshot}) = 'object' AND json_extract(${table.templateSnapshot}, '$.key') = ${table.moduleKey} AND json_valid(${table.answers}) AND json_type(${table.answers}) = 'object' AND json_valid(${table.credentialSnapshot}) AND json_type(${table.credentialSnapshot}) = 'object'`),
  check("trade_rental_modules_revision_check", sql`${table.templateVersion} > 0 AND ${table.revision} > 0`),
  check("trade_rental_modules_completion_check", sql`(${table.status} = 'complete' AND trim(${table.completedByUid}) <> '' AND datetime(${table.completedAt}) IS NOT NULL) OR (${table.status} <> 'complete' AND ${table.completedByUid} = '' AND ${table.completedAt} = '')`),
  check("trade_rental_modules_time_check", sql`datetime(${table.createdAt}) IS NOT NULL AND datetime(${table.updatedAt}) IS NOT NULL`),
]);

export const tradeRentalInspectionItems = sqliteTable("trade_rental_inspection_items", {
  id: text("id").primaryKey(),
  inspectionId: text("inspection_id").notNull().references(() => tradeRentalInspections.id, { onDelete: "restrict" }),
  moduleId: text("module_id").notNull().references(() => tradeRentalInspectionModules.id, { onDelete: "restrict" }),
  firebaseUid: text("firebase_uid").notNull(),
  itemKey: text("item_key").notNull(),
  sectionKey: text("section_key").notNull(),
  checkKey: text("check_key").notNull(),
  instanceKey: text("instance_key").notNull().default("property"),
  locationLabel: text("location_label").notNull().default(""),
  outcome: text("outcome").notNull().default("not_assessed"),
  responseJson: text("response_json").notNull().default("{}"),
  publicNotes: text("public_notes").notNull().default(""),
  internalNotes: text("internal_notes").notNull().default(""),
  requiredEvidenceCount: integer("required_evidence_count").notNull().default(0),
  sortOrder: integer("sort_order").notNull().default(0),
  revision: integer("revision").notNull().default(1),
  completedByUid: text("completed_by_uid").notNull().default(""),
  completedAt: text("completed_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_rental_items_instance_idx").on(table.inspectionId, table.itemKey),
  index("trade_rental_items_section_idx").on(table.inspectionId, table.sectionKey, table.sortOrder),
  index("trade_rental_items_module_idx").on(table.moduleId, table.outcome, table.sortOrder),
  check("trade_rental_items_key_check", sql`trim(${table.itemKey}) <> '' AND trim(${table.sectionKey}) <> '' AND trim(${table.checkKey}) <> '' AND trim(${table.instanceKey}) <> ''`),
  check("trade_rental_items_outcome_check", sql`${table.outcome} IN ('not_assessed', 'meets', 'does_not_meet', 'specialist_verification_required', 'not_accessible', 'not_applicable', 'exemption_evidence_pending')`),
  check("trade_rental_items_response_check", sql`json_valid(${table.responseJson}) AND json_type(${table.responseJson}) = 'object'`),
  check("trade_rental_items_bounds_check", sql`${table.requiredEvidenceCount} BETWEEN 0 AND 20 AND ${table.sortOrder} BETWEEN 0 AND 10000 AND ${table.revision} > 0 AND length(${table.publicNotes}) <= 4000 AND length(${table.internalNotes}) <= 4000`),
  check("trade_rental_items_time_check", sql`datetime(${table.createdAt}) IS NOT NULL AND datetime(${table.updatedAt}) IS NOT NULL`),
]);

export const tradeRentalFindings = sqliteTable("trade_rental_findings", {
  id: text("id").primaryKey(),
  inspectionId: text("inspection_id").notNull().references(() => tradeRentalInspections.id, { onDelete: "restrict" }),
  moduleId: text("module_id").notNull().references(() => tradeRentalInspectionModules.id, { onDelete: "restrict" }),
  itemId: text("item_id").notNull().default(""),
  firebaseUid: text("firebase_uid").notNull(),
  findingKey: text("finding_key").notNull(),
  category: text("category").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  standardReference: text("standard_reference").notNull().default(""),
  findingStatus: text("finding_status").notNull(),
  severity: text("severity").notNull().default("information"),
  tradeCategory: text("trade_category").notNull().default(""),
  locationLabel: text("location_label").notNull().default(""),
  recommendedAction: text("recommended_action").notNull().default(""),
  scopeSummary: text("scope_summary").notNull().default(""),
  quantityMilli: integer("quantity_milli").notNull().default(1000),
  unitLabel: text("unit_label").notNull().default("each"),
  details: text("details").notNull().default("{}"),
  internalNotes: text("internal_notes").notNull().default(""),
  sortOrder: integer("sort_order").notNull().default(0),
  revision: integer("revision").notNull().default(1),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_rental_findings_key_idx").on(table.inspectionId, table.findingKey),
  index("trade_rental_findings_status_idx").on(table.inspectionId, table.findingStatus, table.severity, table.sortOrder),
  index("trade_rental_findings_trade_idx").on(table.inspectionId, table.tradeCategory, table.sortOrder),
  index("trade_rental_findings_item_idx").on(table.itemId, table.updatedAt),
  check("trade_rental_findings_status_check", sql`${table.findingStatus} IN ('compliant', 'recommendation', 'faulty', 'non_compliant', 'safety_issue', 'disconnected', 'not_tested', 'not_applicable')`),
  check("trade_rental_findings_severity_check", sql`${table.severity} IN ('immediate_safety_risk', 'urgent', 'required', 'recommended', 'information')`),
  check("trade_rental_findings_details_check", sql`json_valid(${table.details}) AND json_type(${table.details}) = 'object'`),
  check("trade_rental_findings_bounds_check", sql`trim(${table.findingKey}) <> '' AND trim(${table.category}) <> '' AND trim(${table.title}) <> '' AND ${table.quantityMilli} BETWEEN 0 AND 1000000000 AND length(${table.description}) <= 8000 AND length(${table.scopeSummary}) <= 8000 AND length(${table.internalNotes}) <= 4000 AND ${table.revision} > 0`),
  check("trade_rental_findings_time_check", sql`datetime(${table.createdAt}) IS NOT NULL AND datetime(${table.updatedAt}) IS NOT NULL`),
]);

export const tradeRentalEvidenceLinks = sqliteTable("trade_rental_evidence_links", {
  id: text("id").primaryKey(),
  inspectionId: text("inspection_id").notNull().references(() => tradeRentalInspections.id, { onDelete: "restrict" }),
  moduleId: text("module_id").notNull().references(() => tradeRentalInspectionModules.id, { onDelete: "restrict" }),
  itemId: text("item_id").notNull().default(""),
  findingId: text("finding_id").notNull().default(""),
  jobMediaId: text("job_media_id").notNull().references(() => tradeCrmJobMedia.id, { onDelete: "restrict" }),
  firebaseUid: text("firebase_uid").notNull(),
  requirementKey: text("requirement_key").notNull(),
  evidenceType: text("evidence_type").notNull().default("photo"),
  purpose: text("purpose").notNull().default(""),
  captionSnapshot: text("caption_snapshot").notNull().default(""),
  sortOrder: integer("sort_order").notNull().default(0),
  status: text("status").notNull().default("active"),
  createdByUid: text("created_by_uid").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_rental_evidence_requirement_media_idx").on(table.inspectionId, table.requirementKey, table.jobMediaId),
  index("trade_rental_evidence_module_idx").on(table.inspectionId, table.moduleId, table.requirementKey, table.status),
  index("trade_rental_evidence_finding_idx").on(table.findingId, table.status, table.sortOrder),
  index("trade_rental_evidence_media_idx").on(table.jobMediaId),
  check("trade_rental_evidence_type_check", sql`${table.evidenceType} IN ('photo', 'document', 'measurement', 'signature') AND ${table.status} IN ('active', 'superseded')`),
  check("trade_rental_evidence_bounds_check", sql`trim(${table.requirementKey}) <> '' AND length(${table.purpose}) <= 1000 AND length(${table.captionSnapshot}) <= 1000 AND ${table.sortOrder} BETWEEN 0 AND 10000`),
  check("trade_rental_evidence_time_check", sql`datetime(${table.createdAt}) IS NOT NULL AND datetime(${table.updatedAt}) IS NOT NULL`),
]);

export const tradeRentalReports = sqliteTable("trade_rental_reports", {
  id: text("id").primaryKey(),
  inspectionId: text("inspection_id").notNull().references(() => tradeRentalInspections.id, { onDelete: "restrict" }),
  firebaseUid: text("firebase_uid").notNull(),
  reportNumber: text("report_number").notNull(),
  revision: integer("revision").notNull(),
  status: text("status").notNull().default("staged"),
  reportSchemaVersion: text("report_schema_version").notNull().default("tlink-rental-report-v1"),
  reportSnapshot: text("report_snapshot").notNull(),
  sourceSnapshotSha256: text("source_snapshot_sha256").notNull(),
  pdfObjectKey: text("pdf_object_key").notNull().default(""),
  pdfSha256: text("pdf_sha256").notNull().default(""),
  pdfSizeBytes: integer("pdf_size_bytes").notNull().default(0),
  issuedByUid: text("issued_by_uid").notNull().default(""),
  issuedByMemberId: text("issued_by_member_id").notNull().default(""),
  issuerSnapshot: text("issuer_snapshot").notNull().default("{}"),
  stagedAt: text("staged_at").notNull(),
  issuedAt: text("issued_at").notNull().default(""),
  supersededAt: text("superseded_at").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_rental_reports_inspection_revision_idx").on(table.inspectionId, table.revision),
  uniqueIndex("trade_rental_reports_owner_number_idx").on(table.firebaseUid, table.reportNumber),
  index("trade_rental_reports_owner_status_idx").on(table.firebaseUid, table.status, table.updatedAt),
  index("trade_rental_reports_inspection_idx").on(table.inspectionId, table.status, table.revision),
  check("trade_rental_reports_status_check", sql`${table.status} IN ('staged', 'issued', 'failed', 'superseded', 'withdrawn')`),
  check("trade_rental_reports_snapshot_check", sql`json_valid(${table.reportSnapshot}) AND json_type(${table.reportSnapshot}) = 'object' AND json_extract(${table.reportSnapshot}, '$.schemaVersion') = ${table.reportSchemaVersion} AND json_valid(${table.issuerSnapshot}) AND json_type(${table.issuerSnapshot}) = 'object'`),
  check("trade_rental_reports_hash_check", sql`length(${table.sourceSnapshotSha256}) = 64 AND ${table.sourceSnapshotSha256} = lower(${table.sourceSnapshotSha256}) AND ${table.sourceSnapshotSha256} NOT GLOB '*[^0-9a-f]*' AND (${table.pdfSha256} = '' OR (length(${table.pdfSha256}) = 64 AND ${table.pdfSha256} = lower(${table.pdfSha256}) AND ${table.pdfSha256} NOT GLOB '*[^0-9a-f]*'))`),
  check("trade_rental_reports_pdf_check", sql`(${table.status} = 'issued' AND trim(${table.pdfObjectKey}) <> '' AND length(${table.pdfSha256}) = 64 AND ${table.pdfSizeBytes} BETWEEN 5 AND 52428800 AND trim(${table.issuedByUid}) <> '' AND datetime(${table.issuedAt}) IS NOT NULL) OR (${table.status} <> 'issued')`),
  check("trade_rental_reports_revision_check", sql`${table.revision} > 0`),
  check("trade_rental_reports_time_check", sql`datetime(${table.stagedAt}) IS NOT NULL AND datetime(${table.createdAt}) IS NOT NULL AND datetime(${table.updatedAt}) IS NOT NULL`),
]);

export const tradeRentalReportLinks = sqliteTable("trade_rental_report_links", {
  id: text("id").primaryKey(),
  reportId: text("report_id").notNull().references(() => tradeRentalReports.id, { onDelete: "restrict" }),
  inspectionId: text("inspection_id").notNull().references(() => tradeRentalInspections.id, { onDelete: "restrict" }),
  firebaseUid: text("firebase_uid").notNull(),
  tokenHash: text("token_hash").notNull(),
  encryptedToken: text("encrypted_token").notNull().default(""),
  tokenIssue: integer("token_issue").notNull().default(1),
  status: text("status").notNull().default("active"),
  expiresAt: text("expires_at").notNull(),
  revokedAt: text("revoked_at").notNull().default(""),
  createdByUid: text("created_by_uid").notNull(),
  lastViewedAt: text("last_viewed_at").notNull().default(""),
  lastDownloadedAt: text("last_downloaded_at").notNull().default(""),
  viewCount: integer("view_count").notNull().default(0),
  downloadCount: integer("download_count").notNull().default(0),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("trade_rental_report_links_token_idx").on(table.tokenHash),
  uniqueIndex("trade_rental_report_links_active_report_idx").on(table.reportId).where(sql`${table.status} = 'active'`),
  index("trade_rental_report_links_owner_idx").on(table.firebaseUid, table.inspectionId, table.updatedAt),
  index("trade_rental_report_links_expiry_idx").on(table.status, table.expiresAt),
  check("trade_rental_report_links_hash_check", sql`length(${table.tokenHash}) = 64 AND ${table.tokenHash} = lower(${table.tokenHash}) AND ${table.tokenHash} NOT GLOB '*[^0-9a-f]*'`),
  check("trade_rental_report_links_status_check", sql`${table.status} IN ('active', 'revoked', 'expired', 'superseded') AND ${table.tokenIssue} > 0`),
  check("trade_rental_report_links_expiry_check", sql`datetime(${table.expiresAt}) IS NOT NULL AND datetime(${table.createdAt}) IS NOT NULL AND datetime(${table.expiresAt}) > datetime(${table.createdAt})`),
  check("trade_rental_report_links_counts_check", sql`${table.viewCount} >= 0 AND ${table.downloadCount} >= 0`),
]);

export const tradeRentalInspectionEvents = sqliteTable("trade_rental_inspection_events", {
  id: text("id").primaryKey(),
  inspectionId: text("inspection_id").notNull().references(() => tradeRentalInspections.id, { onDelete: "restrict" }),
  reportId: text("report_id").notNull().default(""),
  reportLinkId: text("report_link_id").notNull().default(""),
  firebaseUid: text("firebase_uid").notNull(),
  actorType: text("actor_type").notNull().default("system"),
  actorUid: text("actor_uid").notNull().default(""),
  eventType: text("event_type").notNull(),
  requestId: text("request_id").notNull().default(""),
  summary: text("summary").notNull().default(""),
  metadata: text("metadata").notNull().default("{}"),
  sourceIpSha256: text("source_ip_sha256").notNull().default(""),
  userAgentSha256: text("user_agent_sha256").notNull().default(""),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("trade_rental_events_request_idx").on(table.inspectionId, table.requestId).where(sql`${table.requestId} <> ''`),
  index("trade_rental_events_inspection_idx").on(table.inspectionId, table.createdAt),
  index("trade_rental_events_report_idx").on(table.reportId, table.createdAt),
  index("trade_rental_events_link_idx").on(table.reportLinkId, table.createdAt),
  index("trade_rental_events_owner_type_idx").on(table.firebaseUid, table.eventType, table.createdAt),
  check("trade_rental_events_actor_check", sql`${table.actorType} IN ('assessor', 'owner', 'viewer', 'system')`),
  check("trade_rental_events_metadata_check", sql`json_valid(${table.metadata}) AND json_type(${table.metadata}) = 'object' AND length(${table.summary}) <= 2000`),
  check("trade_rental_events_hash_check", sql`(${table.sourceIpSha256} = '' OR (length(${table.sourceIpSha256}) = 64 AND ${table.sourceIpSha256} = lower(${table.sourceIpSha256}) AND ${table.sourceIpSha256} NOT GLOB '*[^0-9a-f]*')) AND (${table.userAgentSha256} = '' OR (length(${table.userAgentSha256}) = 64 AND ${table.userAgentSha256} = lower(${table.userAgentSha256}) AND ${table.userAgentSha256} NOT GLOB '*[^0-9a-f]*'))`),
  check("trade_rental_events_time_check", sql`datetime(${table.createdAt}) IS NOT NULL`),
]);

export const creditexBusinessOnboarding = sqliteTable("creditex_business_onboarding", {
  ownerUid: text("owner_uid").primaryKey(), businessAbn: text("business_abn").notNull().default(""), businessName: text("business_name").notNull().default(""),
  status: text("status").notNull().default("draft"), revision: integer("revision").notNull().default(1),
  applicationJson: text("application_json").notNull(), insuranceExpiresOn: text("insurance_expires_on").notNull().default(""),
  agreementReference: text("agreement_reference").notNull().default(""), reviewNote: text("review_note").notNull().default(""),
  reviewedByUid: text("reviewed_by_uid").notNull().default(""), reviewedAt: text("reviewed_at").notNull().default(""), updatedAt: text("updated_at").notNull(),
}, (t) => [check("creditex_business_status_check", sql`${t.status} IN ('draft','submitted','agreement_pending','approved','rejected','suspended')`), check("creditex_business_revision_check", sql`${t.revision}>0`), check("creditex_business_json_check", sql`json_valid(${t.applicationJson})`), check("creditex_business_approved_check", sql`${t.status}<>'approved' OR (length(${t.agreementReference})>0 AND length(${t.reviewedByUid})>0 AND date(${t.insuranceExpiresOn}) IS NOT NULL)`) ]);

export const creditexOnboardingDocuments = sqliteTable("creditex_onboarding_documents", {
  id: text("id").primaryKey(), ownerUid: text("owner_uid").notNull(), kind: text("kind").notNull(), fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(), sizeBytes: integer("size_bytes").notNull(), sha256: text("sha256").notNull(),
  objectKey: text("object_key").notNull().unique(), uploadedByUid: text("uploaded_by_uid").notNull(), createdAt: text("created_at").notNull(),
}, (t) => [index("creditex_onboarding_documents_owner_idx").on(t.ownerUid,t.createdAt), check("creditex_onboarding_document_kind_check", sql`${t.kind} IN ('insurance','contractor_licence','director_id','director_selfie','guarantor_id','guarantor_selfie','prior_proposal','partnership_agreement')`), check("creditex_onboarding_document_size_check", sql`${t.sizeBytes} BETWEEN 1 AND 12582912`), check("creditex_onboarding_document_hash_check", sql`length(${t.sha256})=64`)]);

export const creditexOnboardingCompletions = sqliteTable("creditex_onboarding_completions", {
  id: text("id").primaryKey(), ownerUid: text("owner_uid").notNull(), revision: integer("revision").notNull(),
  businessAbn: text("business_abn").notNull(), businessName: text("business_name").notNull(),
  agreementDocumentId: text("agreement_document_id").notNull(), agreementSha256: text("agreement_sha256").notNull(),
  actorUid: text("actor_uid").notNull(), reference: text("reference").notNull().unique(), completedAt: text("completed_at").notNull(),
}, (t) => [uniqueIndex("creditex_onboarding_completions_revision_idx").on(t.ownerUid,t.revision),
  check("creditex_onboarding_completion_identity_check", sql`length(${t.ownerUid})>0 AND length(${t.businessAbn})>0 AND length(${t.businessName})>0 AND length(${t.agreementDocumentId})>0 AND length(${t.actorUid})>0 AND length(${t.reference})>0`),
  check("creditex_onboarding_completion_revision_check", sql`${t.revision}>0`),
  check("creditex_onboarding_completion_hash_check", sql`length(${t.agreementSha256})=64 AND ${t.agreementSha256} NOT GLOB '*[^0-9a-f]*'`),
  check("creditex_onboarding_completion_time_check", sql`datetime(${t.completedAt}) IS NOT NULL`)]);

export const creditexOnboardingEvents = sqliteTable("creditex_onboarding_events", {
  id: text("id").primaryKey(), ownerUid: text("owner_uid").notNull(), actorUid: text("actor_uid").notNull(), eventType: text("event_type").notNull(),
  revision: integer("revision").notNull(), metadataJson: text("metadata_json").notNull(), createdAt: text("created_at").notNull(),
}, (t) => [index("creditex_onboarding_events_owner_idx").on(t.ownerUid,t.createdAt), check("creditex_onboarding_events_json_check", sql`json_valid(${t.metadataJson})`)]);

export const tradeTrainingModuleReviews = sqliteTable("trade_training_module_reviews", {
  moduleId: text("module_id").primaryKey(), version: text("version").notNull(), contentHash: text("content_hash").notNull(), status: text("status").notNull(),
  sourceReviewedOn: text("source_reviewed_on").notNull(), reviewExpiresOn: text("review_expires_on").notNull(), schemeAuthorityReference: text("scheme_authority_reference").notNull().default(""),
  reviewedByUid: text("reviewed_by_uid").notNull(), reviewNote: text("review_note").notNull(), updatedAt: text("updated_at").notNull(),
}, (t) => [check("trade_training_review_hash_check", sql`length(${t.contentHash})=64`), check("trade_training_review_status_check", sql`${t.status} IN ('active','withdrawn')`)]);

export const tradeTrainingAttempts = sqliteTable("trade_training_attempts", {
  id: text("id").primaryKey(), ownerUid: text("owner_uid").notNull(), memberId: text("member_id").notNull(), actorUid: text("actor_uid").notNull(),
  moduleId: text("module_id").notNull(), version: text("version").notNull(), contentHash: text("content_hash").notNull(), status: text("status").notNull(),
  startedAt: text("started_at").notNull(), expiresAt: text("expires_at").notNull(), submittedAt: text("submitted_at").notNull().default(""),
  assessmentJson: text("assessment_json").notNull(),
  progressJson: text("progress_json").notNull().default("{}"), courseJson: text("course_json").notNull().default("{}"),
  answersJson: text("answers_json").notNull().default("{}"), scorePercent: integer("score_percent").notNull().default(0), criticalPassed: integer("critical_passed").notNull().default(0),
}, (t) => [uniqueIndex("trade_training_attempts_open_idx").on(t.ownerUid,t.memberId,t.moduleId).where(sql`${t.status}='in_progress'`), index("trade_training_attempts_member_idx").on(t.ownerUid,t.memberId,t.moduleId,t.startedAt), check("trade_training_attempt_hash_check", sql`length(${t.contentHash})=64`), check("trade_training_attempt_status_check", sql`${t.status} IN ('in_progress','passed','failed','expired')`), check("trade_training_attempt_score_check", sql`${t.scorePercent} BETWEEN 0 AND 100 AND ${t.criticalPassed} IN (0,1)`), check("trade_training_attempt_json_check", sql`json_valid(${t.answersJson}) AND json_valid(${t.assessmentJson})`)]);

export const tradeTrainingCompletions = sqliteTable("trade_training_completions", {
  id: text("id").primaryKey(), attemptId: text("attempt_id").notNull().unique().references(() => tradeTrainingAttempts.id), ownerUid: text("owner_uid").notNull(), memberId: text("member_id").notNull(), moduleId: text("module_id").notNull(), version: text("version").notNull(), contentHash: text("content_hash").notNull(), reference: text("reference").notNull().unique(), passedAt: text("passed_at").notNull(), expiresAt: text("expires_at").notNull(), revokedAt: text("revoked_at").notNull().default(""), revocationNote: text("revocation_note").notNull().default(""),
}, (t) => [index("trade_training_completions_member_idx").on(t.ownerUid,t.memberId,t.moduleId,t.passedAt), check("trade_training_completion_hash_check", sql`length(${t.contentHash})=64`)]);

export const tradeTrainingExternalCredentials = sqliteTable("trade_training_external_credentials", {
  id: text("id").primaryKey(), ownerUid: text("owner_uid").notNull(), memberId: text("member_id").notNull(), moduleId: text("module_id").notNull(), documentId: text("document_id").notNull(), credentialReference: text("credential_reference").notNull(), schemeParticipantReference: text("scheme_participant_reference").notNull(), expiresOn: text("expires_on").notNull(), reviewedByUid: text("reviewed_by_uid").notNull(), reviewNote: text("review_note").notNull(), revokedAt: text("revoked_at").notNull().default(""), createdAt: text("created_at").notNull(),
}, (t) => [index("trade_training_external_credentials_member_idx").on(t.ownerUid,t.memberId,t.moduleId,t.expiresOn)]);

export const tradeTrainingEvents = sqliteTable("trade_training_events", {
  id: text("id").primaryKey(), ownerUid: text("owner_uid").notNull().default(""), memberId: text("member_id").notNull().default(""), actorUid: text("actor_uid").notNull(), moduleId: text("module_id").notNull().default(""), eventType: text("event_type").notNull(), metadataJson: text("metadata_json").notNull(), createdAt: text("created_at").notNull(),
}, (t) => [index("trade_training_events_member_idx").on(t.ownerUid,t.memberId,t.createdAt), check("trade_training_events_json_check", sql`json_valid(${t.metadataJson})`)]);

// Definitions live in migrations 0176-0178. These are recomputed views, never stored
// qualifications; deployed curriculum hashes remain an application input.
export const creditexCurrentBusinessApprovals = sqliteView("creditex_current_business_approvals", {
  ownerUid: text("owner_uid").notNull(),
}).existing();

export const tradeTrainingCurrentCompletions = sqliteView("trade_training_current_completions", {
  ownerUid: text("owner_uid").notNull(), memberId: text("member_id").notNull(), moduleId: text("module_id").notNull(),
  version: text("version").notNull(), contentHash: text("content_hash").notNull(), externalRequired: integer("external_required").notNull(),
}).existing();

export const tradeTrainingCurrentCategoryQualifications = sqliteView("trade_training_current_category_qualifications", {
  ownerUid: text("owner_uid").notNull(), category: text("category").notNull(), moduleId: text("module_id").notNull(),
  version: text("version").notNull(), contentHash: text("content_hash").notNull(), externalRequired: integer("external_required").notNull(),
}).existing();

export const tradeTrainingModuleRetirements = sqliteTable("trade_training_module_retirements", {
  moduleId: text("module_id").primaryKey(), revision: integer("revision").notNull(),
  courseJson: text("course_json").notNull(), assignmentJson: text("assignment_json").notNull(),
  retiredByUid: text("retired_by_uid").notNull(), retiredAt: text("retired_at").notNull(),
}, (t) => [check("training_retirement_revision_check", sql`${t.revision}>=0`), check("training_retirement_json_check", sql`json_valid(${t.courseJson}) AND json_valid(${t.assignmentJson})`)]);

export const tradeTrainingQuestionnaires = sqliteTable("trade_training_questionnaires", {
  moduleId: text("module_id").primaryKey(), revision: integer("revision").notNull(),
  draftJson: text("draft_json").notNull(), assignmentJson: text("assignment_json").notNull(),
  publishedVersion: text("published_version").notNull().default(""), publishedRevision: integer("published_revision").notNull().default(0),
  publishedAt: text("published_at").notNull().default(""), updatedAt: text("updated_at").notNull(), updatedByUid: text("updated_by_uid").notNull(),
}, (t) => [check("training_questionnaire_revision_check", sql`${t.revision}>0 AND ${t.publishedRevision} BETWEEN 0 AND ${t.revision}`), check("training_questionnaire_json_check", sql`json_valid(${t.draftJson}) AND json_valid(${t.assignmentJson})`)]);

export const tradeTrainingQuestionnaireVersions = sqliteTable("trade_training_questionnaire_versions", {
  moduleId: text("module_id").notNull().references(() => tradeTrainingQuestionnaires.moduleId), version: text("version").notNull(),
  contentHash: text("content_hash").notNull(), courseJson: text("course_json").notNull(), assignmentJson: text("assignment_json").notNull(),
  publishedByUid: text("published_by_uid").notNull(), publishedAt: text("published_at").notNull(),
}, (t) => [primaryKey({columns: [t.moduleId,t.version]}), check("training_questionnaire_version_hash_check", sql`length(${t.contentHash})=64`), check("training_questionnaire_version_json_check", sql`json_valid(${t.courseJson}) AND json_valid(${t.assignmentJson})`)]);

export const tradeTrainingPublishedQuestionnaires = sqliteView("trade_training_published_questionnaires", {
  moduleId: text("module_id").notNull(), version: text("version").notNull(), contentHash: text("content_hash").notNull(),
  courseJson: text("course_json").notNull(), assignmentJson: text("assignment_json").notNull(),
  sourceComplete: integer("source_complete").notNull(),
}).existing();

export const tradeTrainingAdditionalRequirements = sqliteView("trade_training_additional_requirements", {
  moduleId: text("module_id").notNull(), version: text("version").notNull(), contentHash: text("content_hash").notNull(),
  category: text("category").notNull(), jurisdiction: text("jurisdiction").notNull(),
}).existing();

export const tradeTrainingCurrentScopedCategoryQualifications = sqliteView("trade_training_current_scoped_category_qualifications", {
  ownerUid: text("owner_uid").notNull(), category: text("category").notNull(), moduleId: text("module_id").notNull(),
  version: text("version").notNull(), contentHash: text("content_hash").notNull(), externalRequired: integer("external_required").notNull(), state: text("state").notNull(),
}).existing();

export const tradeTrainingQuestionnaireEvents = sqliteTable("trade_training_questionnaire_events", {
  id: text("id").primaryKey(), moduleId: text("module_id").notNull(), actorUid: text("actor_uid").notNull(), eventType: text("event_type").notNull(),
  revision: integer("revision").notNull(), metadataJson: text("metadata_json").notNull(), createdAt: text("created_at").notNull(),
}, (t) => [index("trade_training_questionnaire_events_module_idx").on(t.moduleId,t.createdAt), check("training_questionnaire_event_check", sql`${t.eventType} IN ('draft_saved','published') AND ${t.revision}>0 AND json_valid(${t.metadataJson})`)]);

export const tradeTrainingSubmissions = sqliteTable("trade_training_submissions", {
  id: text("id").primaryKey(), attemptId: text("attempt_id").notNull().unique().references(() => tradeTrainingAttempts.id),
  ownerUid: text("owner_uid").notNull(), memberId: text("member_id").notNull(), actorUid: text("actor_uid").notNull(),
  moduleId: text("module_id").notNull(), version: text("version").notNull(), contentHash: text("content_hash").notNull(),
  scorePercent: integer("score_percent").notNull(), firstTryScorePercent: integer("first_try_score_percent").notNull(),
  reference: text("reference").notNull(), completedAt: text("completed_at").notNull(), snapshotJson: text("snapshot_json").notNull(), resultJson: text("result_json").notNull().default("{}"),
}, (t) => [index("trade_training_submissions_person_idx").on(t.ownerUid,t.memberId,t.completedAt), index("trade_training_submissions_module_idx").on(t.moduleId,t.completedAt), check("training_submission_score_check", sql`${t.scorePercent} BETWEEN 0 AND 100 AND ${t.firstTryScorePercent} BETWEEN 0 AND 100`), check("training_submission_json_check", sql`json_valid(${t.snapshotJson}) AND json_valid(${t.resultJson})`)]);

export const tradeStockReceipts = sqliteTable("trade_stock_receipts", {
  id: text("id").primaryKey(), firebaseUid: text("firebase_uid").notNull(), sha256: text("sha256").notNull(),
  fileName: text("file_name").notNull(), objectKey: text("object_key").notNull(), status: text("status").notNull().default("review"),
  extractionJson: text("extraction_json").notNull().default("{}"), analysisError: text("analysis_error").notNull().default(""),
  confirmationJson: text("confirmation_json").notNull().default(""), confirmationId: text("confirmation_id").notNull().default(""),
  supplier: text("supplier").notNull().default(""), reference: text("reference").notNull().default(""),
  receivedAt: text("received_at").notNull().default(""), receivedByUid: text("received_by_uid").notNull().default(""),
  createdAt: text("created_at").notNull(), createdByUid: text("created_by_uid").notNull(),
}, t => [uniqueIndex("trade_stock_receipts_file_idx").on(t.firebaseUid, t.sha256),
  uniqueIndex("trade_stock_receipts_reference_idx").on(t.firebaseUid, sql`lower(trim(${t.supplier}))`, sql`lower(trim(${t.reference}))`).where(sql`${t.status}='received' AND ${t.supplier}<>'' AND ${t.reference}<>''`),
  index("trade_stock_receipts_owner_idx").on(t.firebaseUid, t.createdAt),
  check("trade_stock_receipts_status_check", sql`${t.status} IN ('review','received')`),
  check("trade_stock_receipts_extraction_check", sql`json_valid(${t.extractionJson})`),
  check("trade_stock_receipts_confirmation_check", sql`${t.confirmationJson}='' OR json_valid(${t.confirmationJson})`)]);

export const tradeMessageThreads = sqliteTable("trade_message_threads", {
  id: text("id").primaryKey(), ownerUid: text("owner_uid").notNull(), kind: text("kind").notNull(),
  subject: text("subject").notNull().default(""), dmKey: text("dm_key").notNull().default(""),
  createdByMemberId: text("created_by_member_id").notNull(), requestId: text("request_id").notNull(), creationHash: text("creation_hash").notNull(),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, t => [uniqueIndex("trade_message_threads_dm_idx").on(t.ownerUid,t.dmKey).where(sql`${t.kind}='dm'`),
  uniqueIndex("trade_message_threads_request_idx").on(t.ownerUid,t.createdByMemberId,t.requestId), check("trade_message_threads_kind_check",sql`${t.kind} IN ('dm','group')`)]);

export const tradeMessageParticipants = sqliteTable("trade_message_participants", {
  threadId: text("thread_id").notNull().references(() => tradeMessageThreads.id), ownerUid: text("owner_uid").notNull(),
  memberId: text("member_id").notNull(), lastReadSequence: integer("last_read_sequence").notNull().default(0),
}, t => [primaryKey({columns:[t.threadId,t.memberId]}), index("trade_message_participants_member_idx").on(t.ownerUid,t.memberId,t.threadId),
  check("trade_message_participants_read_check",sql`${t.lastReadSequence}>=0`)]);

export const tradeMessageBlocks = sqliteTable("trade_message_blocks", {
  ownerUid: text("owner_uid").notNull(),
  blockerMemberId: text("blocker_member_id").notNull(),
  blockedMemberId: text("blocked_member_id").notNull(),
  createdAt: text("created_at").notNull(),
}, t => [
  primaryKey({columns: [t.ownerUid, t.blockerMemberId, t.blockedMemberId]}),
  index("trade_message_blocks_reverse_idx").on(t.ownerUid, t.blockedMemberId, t.blockerMemberId),
  check("trade_message_blocks_self_check", sql`${t.blockerMemberId} <> ${t.blockedMemberId}`),
]);

export const tradeInternalMessages = sqliteTable("trade_internal_messages", {
  id: text("id").primaryKey(), ownerUid: text("owner_uid").notNull(), threadId: text("thread_id").notNull().references(() => tradeMessageThreads.id),
  sequence: integer("sequence").notNull(), actorMemberId: text("actor_member_id").notNull(), actorName: text("actor_name").notNull(),
  body: text("body").notNull(), requestId: text("request_id").notNull(), createdAt: text("created_at").notNull(),
}, t => [uniqueIndex("trade_internal_messages_sequence_idx").on(t.threadId,t.sequence),
  uniqueIndex("trade_internal_messages_request_idx").on(t.ownerUid,t.actorMemberId,t.requestId),
  check("trade_internal_messages_sequence_check",sql`${t.sequence}>0`), check("trade_internal_messages_body_check",sql`length(${t.body})<=2000`)]);

export const tradeMessageReceipts = sqliteTable("trade_message_receipts", {
  messageId: text("message_id").notNull().references(() => tradeInternalMessages.id), ownerUid: text("owner_uid").notNull(),
  threadId: text("thread_id").notNull().references(() => tradeMessageThreads.id), memberId: text("member_id").notNull(),
  recipientName: text("recipient_name").notNull(), deliveredAt: text("delivered_at").notNull().default(""),
  readAt: text("read_at").notNull().default(""), legacyRead: integer("legacy_read").notNull().default(0),
}, t => [primaryKey({ columns: [t.messageId, t.memberId] }),
  index("trade_message_receipts_recipient_idx").on(t.ownerUid, t.threadId, t.memberId, t.messageId),
  check("trade_message_receipts_legacy_check", sql`${t.legacyRead} IN (0,1)`),
  check("trade_message_receipts_read_check", sql`${t.readAt}='' OR ${t.deliveredAt}<>''`),
  check("trade_message_receipts_legacy_time_check", sql`${t.legacyRead}=0 OR (${t.deliveredAt}='' AND ${t.readAt}='')`)]);

export const tradeMessageMedia = sqliteTable("trade_message_media", {
  id: text("id").primaryKey(), ownerUid: text("owner_uid").notNull(), uploaderMemberId: text("uploader_member_id").notNull(),
  purpose: text("purpose").notNull(), kind: text("kind").notNull(), threadId: text("thread_id").notNull().default(""),
  memberId: text("member_id").notNull().default(""), messageId: text("message_id").notNull().default(""),
  objectKey: text("object_key").notNull().unique(), contentType: text("content_type").notNull(), sizeBytes: integer("size_bytes").notNull(),
  state: text("state").notNull(), createdAt: text("created_at").notNull(), expiresAt: text("expires_at").notNull().default(""),
}, t => [index("trade_message_media_message_idx").on(t.ownerUid,t.threadId,t.messageId),
  index("trade_message_media_pending_idx").on(t.ownerUid,t.uploaderMemberId,t.state,t.expiresAt),
  uniqueIndex("trade_message_media_avatar_idx").on(t.ownerUid,t.memberId).where(sql`${t.purpose}='avatar' AND ${t.state}='active'`),
  check("trade_message_media_purpose_check",sql`${t.purpose} IN ('message','avatar')`),
  check("trade_message_media_kind_check",sql`${t.kind} IN ('image','audio')`),
  check("trade_message_media_state_check",sql`${t.state} IN ('pending','attached','active','retired')`),
  check("trade_message_media_size_check",sql`${t.sizeBytes}>0 AND ${t.sizeBytes}<=5242880`),
  check("trade_message_media_binding_check",sql`(${t.purpose}='message' AND ${t.threadId}<>'' AND ${t.memberId}='' AND
    ((${t.state}='pending' AND ${t.messageId}='' AND ${t.expiresAt}<>'') OR (${t.state}='attached' AND ${t.messageId}<>'')))
    OR (${t.purpose}='avatar' AND ${t.kind}='image' AND ${t.threadId}='' AND ${t.memberId}<>'' AND ${t.messageId}='' AND ${t.state} IN ('active','retired'))`)]);

export const tradeTeamCalls = sqliteTable("trade_team_calls", {
  id:text("id").primaryKey(), ownerUid:text("owner_uid").notNull(), threadId:text("thread_id").notNull().references(()=>tradeMessageThreads.id),
  mode:text("mode").notNull(), status:text("status").notNull().default("active"), createdByMemberId:text("created_by_member_id").notNull(),
  requestId:text("request_id").notNull(), createdAt:text("created_at").notNull(), expiresAt:text("expires_at").notNull(), endedAt:text("ended_at").notNull().default(""),
  nextSignalSequence:integer("next_signal_sequence").notNull().default(0), hadPeer:integer("had_peer").notNull().default(0),
},t=>[uniqueIndex("trade_team_calls_active_thread_idx").on(t.ownerUid,t.threadId).where(sql`${t.status}='active'`),
  uniqueIndex("trade_team_calls_request_idx").on(t.ownerUid,t.createdByMemberId,t.requestId), index("trade_team_calls_owner_expiry_idx").on(t.ownerUid,t.status,t.expiresAt),
  check("trade_team_calls_mode_check",sql`${t.mode} IN ('audio','video')`),check("trade_team_calls_status_check",sql`${t.status} IN ('active','ended')`),
  check("trade_team_calls_sequence_check",sql`${t.nextSignalSequence}>=0`),check("trade_team_calls_peer_check",sql`${t.hadPeer} IN (0,1)`)]);

export const tradeTeamCallParticipants=sqliteTable("trade_team_call_participants",{
  callId:text("call_id").notNull().references(()=>tradeTeamCalls.id),ownerUid:text("owner_uid").notNull(),memberId:text("member_id").notNull(),
  sessionId:text("session_id").notNull(),joinedAt:text("joined_at").notNull(),lastSeenAt:text("last_seen_at").notNull(),leftAt:text("left_at").notNull().default(""),
  iceIssuedAt:text("ice_issued_at").notNull().default(""),iceIssuedCount:integer("ice_issued_count").notNull().default(0),
},t=>[primaryKey({columns:[t.callId,t.memberId]}),index("trade_team_call_participants_member_idx").on(t.ownerUid,t.memberId,t.lastSeenAt),
  check("trade_team_call_participants_ice_check",sql`${t.iceIssuedCount} BETWEEN 0 AND 10`)]);

export const tradeTeamCallSignals=sqliteTable("trade_team_call_signals",{
  id:text("id").primaryKey(),ownerUid:text("owner_uid").notNull(),callId:text("call_id").notNull().references(()=>tradeTeamCalls.id),sequence:integer("sequence").notNull(),
  fromMemberId:text("from_member_id").notNull(),fromSessionId:text("from_session_id").notNull(),toMemberId:text("to_member_id").notNull(),toSessionId:text("to_session_id").notNull(),
  requestId:text("request_id").notNull(),type:text("type").notNull(),payload:text("payload").notNull(),createdAt:text("created_at").notNull(),
},t=>[uniqueIndex("trade_team_call_signals_sequence_idx").on(t.callId,t.sequence),uniqueIndex("trade_team_call_signals_request_idx").on(t.callId,t.fromMemberId,t.fromSessionId,t.requestId),
  index("trade_team_call_signals_recipient_idx").on(t.ownerUid,t.callId,t.toMemberId,t.toSessionId,t.sequence),check("trade_team_call_signals_sequence_check",sql`${t.sequence}>0`),
  check("trade_team_call_signals_type_check",sql`${t.type} IN ('offer','answer','ice')`),check("trade_team_call_signals_payload_check",sql`length(${t.payload})<=65000`)]);

export const tradeSmsConnections = sqliteTable("trade_sms_connections", {
  id: text("id").primaryKey(), firebaseUid: text("firebase_uid").notNull(), accountSid: text("account_sid").notNull(),
  accountLabel: text("account_label").notNull(), accountType: text("account_type").notNull(), numberSid: text("number_sid").notNull(),
  phoneNumber: text("phone_number").notNull(), encryptedCredentials: text("encrypted_credentials").notNull(), callbackUrl: text("callback_url").notNull(),
  status: text("status").notNull().default("connecting"), dailyLimit: integer("daily_limit").notNull().default(100),
  provider: text("provider").notNull().default("twilio"),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (t) => [uniqueIndex("trade_sms_connections_number_idx").on(t.accountSid, t.numberSid),
  uniqueIndex("trade_sms_connections_active_owner_idx").on(t.firebaseUid).where(sql`${t.status} IN ('connecting', 'connected')`),
  check("trade_sms_connections_limit_check", sql`${t.dailyLimit} BETWEEN 1 AND 1000`),
  check("trade_sms_connections_provider_check", sql`${t.provider} IN ('twilio','clicksend')`)]);

export const tradeSmsRecipients = sqliteTable("trade_sms_recipients", {
  id: text("id").primaryKey(), connectionId: text("connection_id").notNull().references(() => tradeSmsConnections.id),
  firebaseUid: text("firebase_uid").notNull(), customerId: text("customer_id").notNull(), phoneNumber: text("phone_number").notNull(),
  consentNote: text("consent_note").notNull().default(""), consentAt: text("consent_at").notNull().default(""),
  optedOutAt: text("opted_out_at").notNull().default(""), optInAt: text("opt_in_at").notNull().default(""),
  marketingConsentAt: text("marketing_consent_at").notNull().default(""), marketingConsentNote: text("marketing_consent_note").notNull().default(""),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (t) => [uniqueIndex("trade_sms_recipients_number_idx").on(t.connectionId, t.phoneNumber), index("trade_sms_recipients_customer_idx").on(t.firebaseUid, t.customerId)]);

export const tradeSmsMessages = sqliteTable("trade_sms_messages", {
  id: text("id").primaryKey(), connectionId: text("connection_id").notNull().references(() => tradeSmsConnections.id),
  recipientId: text("recipient_id").notNull().references(() => tradeSmsRecipients.id), firebaseUid: text("firebase_uid").notNull(),
  customerId: text("customer_id").notNull(), direction: text("direction").notNull(), body: text("body").notNull(), status: text("status").notNull(),
  workOrderId: text("work_order_id").notNull().default(""), actorUid: text("actor_uid").notNull().default(""), actorName: text("actor_name").notNull().default(""),
  segments: integer("segments").notNull(), requestId: text("request_id").notNull().default(""), providerMessageSid: text("provider_message_sid").notNull().default(""),
  purpose: text("purpose").notNull().default("service"), priceMicro: integer("price_micro").notNull().default(0),
  errorCode: text("error_code").notNull().default(""), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (t) => [uniqueIndex("trade_sms_messages_request_idx").on(t.firebaseUid, t.requestId).where(sql`${t.direction} = 'outbound'`),
  uniqueIndex("trade_sms_messages_provider_idx").on(t.connectionId, t.providerMessageSid).where(sql`${t.providerMessageSid} <> ''`),
  index("trade_sms_messages_history_idx").on(t.firebaseUid, t.customerId, t.createdAt), index("trade_sms_messages_usage_idx").on(t.firebaseUid, t.direction, t.createdAt),
  index("trade_sms_messages_job_idx").on(t.firebaseUid, t.workOrderId, t.createdAt),
  check("trade_sms_messages_direction_check", sql`${t.direction} IN ('inbound', 'outbound')`), check("trade_sms_messages_segments_check", sql`${t.segments} >= 1`),
  check("trade_sms_messages_purpose_check", sql`${t.purpose} IN ('service','marketing')`), check("trade_sms_messages_price_check", sql`${t.priceMicro} >= 0`)]);

export const tradeSmsAccounts = sqliteTable("trade_sms_accounts", {
  ownerUid: text("owner_uid").primaryKey().notNull(), status: text("status").notNull().default("new"), subaccountId: text("subaccount_id").notNull().default(""),
  encryptedCredentials: text("encrypted_credentials").notNull().default(""), encryptedRegistration: text("encrypted_registration").notNull().default(""),
  callbackTokenHash: text("callback_token_hash").notNull().default(""), provisioningOrderId: text("provisioning_order_id").notNull().default(""),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (t) => [uniqueIndex("trade_sms_accounts_provider_idx").on(t.subaccountId).where(sql`${t.subaccountId} <> ''`)]);

export const tradeSmsLedger = sqliteTable("trade_sms_ledger", {
  id: text("id").primaryKey().notNull(), ownerUid: text("owner_uid").notNull(), kind: text("kind").notNull(),
  amountMicro: integer("amount_micro").notNull(), description: text("description").notNull(), createdAt: text("created_at").notNull(),
}, (t) => [index("trade_sms_ledger_owner_idx").on(t.ownerUid, t.createdAt)]);

export const tradeSmsTopups = sqliteTable("trade_sms_topups", {
  id: text("id").primaryKey().notNull(), ownerUid: text("owner_uid").notNull(), requestId: text("request_id").notNull(), amountCents: integer("amount_cents").notNull(),
  status: text("status").notNull().default("creating"), sessionId: text("session_id").notNull().default(""), paymentIntentId: text("payment_intent_id").notNull().default(""),
  checkoutUrl: text("checkout_url").notNull().default(""), refundedCents: integer("refunded_cents").notNull().default(0),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (t) => [uniqueIndex("trade_sms_topups_request_idx").on(t.ownerUid, t.requestId),
  uniqueIndex("trade_sms_topups_session_idx").on(t.sessionId).where(sql`${t.sessionId} <> ''`),
  check("trade_sms_topups_amount_check", sql`${t.amountCents} IN (5000,10000,20000)`)]);

export const tradeSmsNumberOrders = sqliteTable("trade_sms_number_orders", {
  id: text("id").primaryKey().notNull(), ownerUid: text("owner_uid").notNull(), requestId: text("request_id").notNull(), number: text("number").notNull(),
  status: text("status").notNull().default("reserved"), setupMicro: integer("setup_micro").notNull(), monthlyMicro: integer("monthly_micro").notNull(),
  initialReservedMicro: integer("initial_reserved_micro").notNull().default(0), initialChargeMicro: integer("initial_charge_micro").notNull().default(-1),
  connectionId: text("connection_id").notNull().default(""), renewalAt: text("renewal_at").notNull().default(""),
  inboundRuleId: text("inbound_rule_id").notNull().default(""), receiptRuleId: text("receipt_rule_id").notNull().default(""), error: text("error").notNull().default(""),
  leaseToken: text("lease_token").notNull().default(""), leaseExpiresAt: text("lease_expires_at").notNull().default(""),
  purchaseAttemptedAt: text("purchase_attempted_at").notNull().default(""), providerOwnedAt: text("provider_owned_at").notNull().default(""),
  inboundRuleAttemptedAt: text("inbound_rule_attempted_at").notNull().default(""), receiptRuleAttemptedAt: text("receipt_rule_attempted_at").notNull().default(""),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (t) => [uniqueIndex("trade_sms_number_orders_request_idx").on(t.ownerUid, t.requestId),
  uniqueIndex("trade_sms_number_orders_owner_idx").on(t.ownerUid).where(sql`${t.status} NOT IN ('cancelled','rejected')`),
  uniqueIndex("trade_sms_number_orders_number_idx").on(t.number).where(sql`${t.status} NOT IN ('cancelled','rejected')`),
  check("trade_sms_number_orders_setup_check", sql`${t.setupMicro} >= 0`), check("trade_sms_number_orders_monthly_check", sql`${t.monthlyMicro} >= 0`),
  check("trade_sms_number_orders_reserved_check", sql`${t.initialReservedMicro} >= 0`), check("trade_sms_number_orders_charge_check", sql`${t.initialChargeMicro} >= -1`)]);

export const tradeSmsAutomationRules = sqliteTable("trade_sms_automation_rules", {
  ownerUid: text("owner_uid").notNull(), kind: text("kind").notNull(), enabled: integer("enabled").notNull().default(0), delayHours: integer("delay_hours").notNull(),
  body: text("body").notNull(), reviewUrl: text("review_url").notNull().default(""), revision: integer("revision").notNull().default(1),
  enabledAt: text("enabled_at").notNull().default(""), nextScanAt: text("next_scan_at").notNull().default(""), scanCursor: text("scan_cursor").notNull().default(""),
  updatedAt: text("updated_at").notNull(),
}, (t) => [primaryKey({ columns: [t.ownerUid, t.kind] }),
  check("trade_sms_automation_rules_kind_check", sql`${t.kind} IN ('appointment_reminder','appointment_follow_up','review_request')`),
  check("trade_sms_automation_rules_enabled_check", sql`${t.enabled} IN (0,1)`),
  check("trade_sms_automation_rules_delay_check", sql`${t.delayHours} BETWEEN 1 AND 1008`)]);

export const tradeSmsAutomationEvents = sqliteTable("trade_sms_automation_events", {
  id: text("id").primaryKey().notNull(), ownerUid: text("owner_uid").notNull(), ruleKind: text("rule_kind").notNull(), ruleRevision: integer("rule_revision").notNull(),
  workOrderId: text("work_order_id").notNull(), customerId: text("customer_id").notNull(), appointmentId: text("appointment_id").notNull(), appointmentStart: text("appointment_start").notNull(),
  eventKey: text("event_key").notNull().unique(), dueAt: text("due_at").notNull(), status: text("status").notNull(), reason: text("reason").notNull().default(""),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (t) => [index("trade_sms_automation_events_owner_idx").on(t.ownerUid, t.createdAt)]);

export const creditexVoiceConnections = sqliteTable("creditex_voice_connections", {
  id: text("id").primaryKey(), organisationId: text("organisation_id").notNull(), accountKeyHash: text("account_key_hash").notNull(),
  accountLabel: text("account_label").notNull(), encryptedCredentials: text("encrypted_credentials").notNull(),
  credentialConnectionId: text("credential_connection_id").notNull().default(""), callControlApplicationId: text("call_control_application_id").notNull().default(""),
  outboundVoiceProfileId: text("outbound_voice_profile_id").notNull().default(""), defaultNumberId: text("default_number_id").notNull().default(""),
  status: text("status").notNull().default("connecting"), provisionStage: text("provision_stage").notNull().default("new"),
  authorisedByMemberId: text("authorised_by_member_id").notNull(), errorCode: text("error_code").notNull().default(""),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (t) => [uniqueIndex("creditex_voice_active_org_idx").on(t.organisationId).where(sql`${t.status} IN ('connecting','connected')`),
  uniqueIndex("creditex_voice_active_account_idx").on(t.accountKeyHash).where(sql`${t.status} IN ('connecting','connected')`),
  check("creditex_voice_status_check",sql`${t.status} IN ('connecting','connected','disconnected')`),
  check("creditex_voice_stage_check",sql`${t.provisionStage} IN ('new','profile_pending','profile_ready','credential_pending','credential_ready','application_pending','ready')`)]);
export const creditexVoiceNumbers = sqliteTable("creditex_voice_numbers", {
  connectionId:text("connection_id").notNull().references(()=>creditexVoiceConnections.id),numberId:text("number_id").notNull(),
  phoneNumber:text("phone_number").notNull(),label:text("label").notNull(),active:integer("active").notNull().default(1),
},t=>[primaryKey({columns:[t.connectionId,t.numberId]}),uniqueIndex("creditex_voice_number_phone_idx").on(t.connectionId,t.phoneNumber)]);
export const creditexVoiceAssignments = sqliteTable("creditex_voice_assignments", {
  connectionId:text("connection_id").notNull().references(()=>creditexVoiceConnections.id),memberId:text("member_id").notNull(),numberId:text("number_id").notNull(),
},t=>[primaryKey({columns:[t.connectionId,t.memberId]})]);
export const creditexAuditCalls = sqliteTable("creditex_audit_calls", {
  id:text("id").primaryKey(),organisationId:text("organisation_id").notNull(),connectionId:text("connection_id").notNull().references(()=>creditexVoiceConnections.id),
  caseId:text("case_id").notNull().default(""),jobIntentId:text("job_intent_id").notNull().default(""),startedByUid:text("started_by_uid").notNull(),
  startedByMemberId:text("started_by_member_id").notNull(),startedByName:text("started_by_name").notNull(),requestId:text("request_id").notNull(),
  customerPhone:text("customer_phone").notNull(),callerId:text("caller_id").notNull(),credentialConnectionId:text("credential_connection_id").notNull(),
  callControlApplicationId:text("call_control_application_id").notNull(),telephonyCredentialId:text("telephony_credential_id").notNull().default(""),intentSecretHash:text("intent_secret_hash").notNull(),
  status:text("status").notNull().default("prepared"),expiresAt:text("expires_at").notNull(),activeUntil:text("active_until").notNull(),
  agentCallControlId:text("agent_call_control_id").notNull().default(""),agentCallLegId:text("agent_call_leg_id").notNull().default(""),
  agentEnded:integer("agent_ended").notNull().default(0),customerEnded:integer("customer_ended").notNull().default(0),
  customerCallControlId:text("customer_call_control_id").notNull().default(""),customerCallLegId:text("customer_call_leg_id").notNull().default(""),customerCallSessionId:text("customer_call_session_id").notNull().default(""),
  consentStage:text("consent_stage").notNull().default(""),consentedAt:text("consented_at").notNull().default(""),consentVersion:text("consent_version").notNull().default(""),consentNotice:text("consent_notice").notNull().default(""),
  recordingStatus:text("recording_status").notNull().default("none"),recordingId:text("recording_id").notNull().default(""),recordingObjectKey:text("recording_object_key").notNull().default(""),
  recordingSha256:text("recording_sha256").notNull().default(""),recordingSizeBytes:integer("recording_size_bytes").notNull().default(0),durationSeconds:integer("duration_seconds").notNull().default(0),
  recordingAttempts:integer("recording_attempts").notNull().default(0),nextRecordingAttemptAt:text("next_recording_attempt_at").notNull().default(""),
  recordingLeaseToken:text("recording_lease_token").notNull().default(""),recordingLeaseUntil:text("recording_lease_until").notNull().default(""),
  endRequested:integer("end_requested").notNull().default(0),savedAt:text("saved_at").notNull().default(""),errorCode:text("error_code").notNull().default(""),createdAt:text("created_at").notNull(),updatedAt:text("updated_at").notNull(),
},t=>[uniqueIndex("creditex_audit_call_request_idx").on(t.organisationId,t.startedByUid,t.requestId),
  uniqueIndex("creditex_audit_call_active_operator_idx").on(t.startedByUid).where(sql`${t.status} IN ('prepared','dialing','ringing','awaiting_consent','in_progress')`),
  uniqueIndex("creditex_audit_call_secret_idx").on(t.intentSecretHash),
  uniqueIndex("creditex_audit_call_agent_idx").on(t.connectionId,t.agentCallControlId).where(sql`${t.agentCallControlId}<>''`),
  uniqueIndex("creditex_audit_call_customer_idx").on(t.connectionId,t.customerCallLegId).where(sql`${t.customerCallLegId}<>''`),
  uniqueIndex("creditex_audit_call_recording_idx").on(t.connectionId,t.recordingId).where(sql`${t.recordingId}<>''`),
  index("creditex_audit_call_case_idx").on(t.organisationId,t.caseId,t.createdAt),index("creditex_audit_call_job_idx").on(t.organisationId,t.jobIntentId,t.createdAt),
  index("creditex_audit_call_usage_idx").on(t.organisationId,t.createdAt),index("creditex_audit_call_custody_idx").on(t.recordingStatus,t.nextRecordingAttemptAt),
  check("creditex_audit_call_target_check",sql`${t.caseId}<>'' OR ${t.jobIntentId}<>''`),
  check("creditex_audit_call_status_check",sql`${t.status} IN ('prepared','dialing','ringing','awaiting_consent','in_progress','completed','declined','cancelled','expired','failed','busy','no_answer')`),
  check("creditex_audit_call_recording_status_check",sql`${t.recordingStatus} IN ('none','starting','recording','pending','saving','saved','failed','unknown')`),
  check("creditex_audit_call_consent_stage_check",sql`${t.consentStage} IN ('','notice','gather','consented')`),
  check("creditex_audit_call_saved_check",sql`${t.recordingStatus}<>'saved' OR (${t.recordingObjectKey}<>'' AND length(${t.recordingSha256})=64 AND ${t.recordingSizeBytes}>0 AND ${t.consentedAt}<>'' AND ${t.recordingId}<>'')`)]);

export const complianceOutputDispatchIntents = sqliteTable("compliance_output_dispatch_intents", {
  id: text("id").primaryKey(), organisationId: text("organisation_id").notNull(), packetId: text("packet_id").notNull(),
  packetSha256: text("packet_sha256").notNull(), adapterId: text("adapter_id").notNull(), requestedByUid: text("requested_by_uid").notNull(),
  status: text("status").notNull(), startedAt: text("started_at").notNull(), finishedAt: text("finished_at").notNull().default(""),
  adapterReceiptId: text("adapter_receipt_id").notNull().default(""), failureCode: text("failure_code").notNull().default(""),
}, t => [
  uniqueIndex("compliance_output_dispatch_packet_idx").on(t.organisationId, t.packetId),
  check("compliance_output_dispatch_status_check", sql`${t.status} IN ('dispatching','uncertain','completed')`),
  check("compliance_output_dispatch_started_check", sql`datetime(${t.startedAt}) IS NOT NULL`),
  check("compliance_output_dispatch_identity_check", sql`length(${t.id})>0 AND length(${t.organisationId})>0 AND length(${t.packetId})>0 AND length(${t.adapterId})>0 AND length(${t.requestedByUid})>0`),
  check("compliance_output_dispatch_hash_check", sql`length(${t.packetSha256})=71 AND substr(${t.packetSha256},1,7)='sha256:' AND substr(${t.packetSha256},8) NOT GLOB '*[^0-9a-f]*'`),
  check("compliance_output_dispatch_completion_check", sql`(${t.status}='dispatching' AND ${t.finishedAt}='' AND ${t.adapterReceiptId}='' AND ${t.failureCode}='') OR (${t.status}='uncertain' AND datetime(${t.finishedAt})>=datetime(${t.startedAt}) AND ${t.adapterReceiptId}='' AND length(${t.failureCode})>0) OR (${t.status}='completed' AND datetime(${t.finishedAt})>=datetime(${t.startedAt}) AND length(${t.adapterReceiptId})>0 AND ${t.failureCode}='')`),
]);

export const creditexRegistryAccounts = sqliteTable("creditex_registry_accounts", {
  id: text("id").primaryKey(), organisationId: text("organisation_id").notNull(), scheme: text("scheme").notNull(),
  accountReference: text("account_reference").notNull(), submitterReference: text("submitter_reference").notNull().default(""), legalName: text("legal_name").notNull(),
  financeEmail: text("finance_email").notNull(), resultsEmail: text("results_email").notNull(), activityScope: text("activity_scope").notNull(),
  authorityReference: text("authority_reference").notNull(), authorityExpiresOn: text("authority_expires_on").notNull().default(""),
  version: integer("version").notNull().default(1), enabled: integer("enabled").notNull().default(1),
  createdByUid: text("created_by_uid").notNull(), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, t => [
  uniqueIndex("creditex_registry_accounts_reference_idx").on(t.organisationId, t.scheme, t.accountReference),
  uniqueIndex("creditex_registry_accounts_org_id_idx").on(t.organisationId, t.id),
  check("creditex_registry_accounts_scheme_check", sql`${t.scheme} IN ('veu','nsw_esc','nsw_prc','stc','reps','eeis','lgc','rego','accu')`),
  check("creditex_registry_accounts_version_check", sql`${t.version}>0`),
  check("creditex_registry_accounts_enabled_check", sql`${t.enabled} IN (0,1)`),
]);

export const creditexRegistryClaimAccounts = sqliteTable("creditex_registry_claim_accounts", {
  organisationId: text("organisation_id").notNull(), packetId: text("packet_id").notNull(), accountId: text("account_id").notNull(),
  packetSha256: text("packet_sha256").notNull(), boundByUid: text("bound_by_uid").notNull(), createdAt: text("created_at").notNull(),
}, t => [primaryKey({ columns: [t.organisationId, t.packetId] }),
  foreignKey({ columns: [t.organisationId, t.accountId], foreignColumns: [creditexRegistryAccounts.organisationId, creditexRegistryAccounts.id] }),
]);

export const creditexRegistryEvidence = sqliteTable("creditex_registry_evidence", {
  id: text("id").primaryKey(), organisationId: text("organisation_id").notNull(), objectKey: text("object_key").notNull().unique(),
  filename: text("filename").notNull(), contentType: text("content_type").notNull(), byteLength: integer("byte_length").notNull(),
  sha256: text("sha256").notNull(), createdByUid: text("created_by_uid").notNull(), createdAt: text("created_at").notNull(),
}, t => [uniqueIndex("creditex_registry_evidence_org_id_idx").on(t.organisationId, t.id),
  check("creditex_registry_evidence_size_check", sql`${t.byteLength}>0`),
  check("creditex_registry_evidence_hash_check", sql`length(${t.sha256})=71`),
]);

export const creditexRegistryInvoices = sqliteTable("creditex_registry_invoices", {
  id: text("id").primaryKey(), organisationId: text("organisation_id").notNull(), accountId: text("account_id").notNull(), reference: text("reference").notNull(),
  amountMinor: integer("amount_minor").notNull(), dueDate: text("due_date").notNull(), evidenceId: text("evidence_id").notNull(), payloadSha256: text("payload_sha256").notNull(),
  status: text("status").notNull().default("active"), createdByUid: text("created_by_uid").notNull(), createdAt: text("created_at").notNull(),
}, t => [
  uniqueIndex("creditex_registry_invoices_reference_idx").on(t.organisationId, t.accountId, t.reference),
  uniqueIndex("creditex_registry_invoices_org_id_idx").on(t.organisationId, t.id),
  check("creditex_registry_invoices_amount_check", sql`${t.amountMinor}>0 AND ${t.amountMinor}<=1000000000000`),
  check("creditex_registry_invoices_status_check", sql`${t.status} IN ('active','void')`),
  foreignKey({ columns: [t.organisationId, t.accountId], foreignColumns: [creditexRegistryAccounts.organisationId, creditexRegistryAccounts.id] }),
  foreignKey({ columns: [t.organisationId, t.evidenceId], foreignColumns: [creditexRegistryEvidence.organisationId, creditexRegistryEvidence.id] }),
]);

export const creditexRegistryInvoiceClaims = sqliteTable("creditex_registry_invoice_claims", {
  organisationId: text("organisation_id").notNull(), invoiceId: text("invoice_id").notNull(), packetId: text("packet_id").notNull(),
}, t => [primaryKey({ columns: [t.organisationId, t.invoiceId, t.packetId] }),
  foreignKey({ columns: [t.organisationId, t.invoiceId], foreignColumns: [creditexRegistryInvoices.organisationId, creditexRegistryInvoices.id] }),
  foreignKey({ columns: [t.organisationId, t.packetId], foreignColumns: [creditexRegistryClaimAccounts.organisationId, creditexRegistryClaimAccounts.packetId] }),
]);

export const creditexRegistryPayments = sqliteTable("creditex_registry_payments", {
  id: text("id").primaryKey(), organisationId: text("organisation_id").notNull(), invoiceId: text("invoice_id").notNull(), reference: text("reference").notNull(),
  amountMinor: integer("amount_minor").notNull(), paidAt: text("paid_at").notNull(), evidenceId: text("evidence_id").notNull(), payloadSha256: text("payload_sha256").notNull(),
  createdByUid: text("created_by_uid").notNull(), createdAt: text("created_at").notNull(),
}, t => [uniqueIndex("creditex_registry_payments_reference_idx").on(t.organisationId, t.invoiceId, t.reference),
  check("creditex_registry_payments_amount_check", sql`${t.amountMinor}>0 AND ${t.amountMinor}<=1000000000000`),
  foreignKey({ columns: [t.organisationId, t.invoiceId], foreignColumns: [creditexRegistryInvoices.organisationId, creditexRegistryInvoices.id] }),
  foreignKey({ columns: [t.organisationId, t.evidenceId], foreignColumns: [creditexRegistryEvidence.organisationId, creditexRegistryEvidence.id] }),
]);

export const creditexRegistryResults = sqliteTable("creditex_registry_results", {
  id: text("id").primaryKey(), organisationId: text("organisation_id").notNull(), packetId: text("packet_id").notNull(), accountId: text("account_id").notNull(),
  externalReference: text("external_reference").notNull(), registryStatus: text("registry_status").notNull(), quantity: text("quantity").notNull().default(""),
  occurredAt: text("occurred_at").notNull(), evidenceId: text("evidence_id").notNull(), note: text("note").notNull(), source: text("source").notNull(),
  fingerprint: text("fingerprint").notNull(), recordedByUid: text("recorded_by_uid").notNull(), createdAt: text("created_at").notNull(),
}, t => [uniqueIndex("creditex_registry_results_fingerprint_idx").on(t.organisationId, t.packetId, t.fingerprint),
  uniqueIndex("creditex_registry_results_org_id_idx").on(t.organisationId, t.id),
  index("creditex_registry_results_claim_idx").on(t.organisationId, t.packetId, t.occurredAt),
  check("creditex_registry_results_status_check", sql`${t.registryStatus} IN ('submitted','assessment','registered','rejected','withdrawn')`),
  check("creditex_registry_results_source_check", sql`${t.source} IN ('reviewed_document','rec_public_register')`),
  foreignKey({ columns: [t.organisationId, t.packetId], foreignColumns: [creditexRegistryClaimAccounts.organisationId, creditexRegistryClaimAccounts.packetId] }),
  foreignKey({ columns: [t.organisationId, t.accountId], foreignColumns: [creditexRegistryAccounts.organisationId, creditexRegistryAccounts.id] }),
  foreignKey({ columns: [t.organisationId, t.evidenceId], foreignColumns: [creditexRegistryEvidence.organisationId, creditexRegistryEvidence.id] }),
]);

export const creditexRegistryResultReviews = sqliteTable("creditex_registry_result_reviews", {
  organisationId: text("organisation_id").notNull(), resultId: text("result_id").notNull(), decision: text("decision").notNull(),
  note: text("note").notNull(), reviewedByUid: text("reviewed_by_uid").notNull(), createdAt: text("created_at").notNull(),
}, t => [primaryKey({ columns: [t.organisationId, t.resultId] }),
  check("creditex_registry_result_reviews_decision_check", sql`${t.decision} IN ('approved','rejected')`),
  foreignKey({ columns: [t.organisationId, t.resultId], foreignColumns: [creditexRegistryResults.organisationId, creditexRegistryResults.id] }),
]);

export const creditexRegistrySyncRuns = sqliteTable("creditex_registry_sync_runs", {
  organisationId: text("organisation_id").notNull(), accountId: text("account_id").notNull(), sourceDate: text("source_date").notNull(),
  attemptedAt: text("attempted_at").notNull(), completedAt: text("completed_at").notNull().default(""),
  sourceSha256: text("source_sha256").notNull().default(""), matchedCount: integer("matched_count").notNull().default(0),
}, t => [primaryKey({ columns: [t.organisationId, t.accountId, t.sourceDate] }),
  foreignKey({ columns: [t.organisationId, t.accountId], foreignColumns: [creditexRegistryAccounts.organisationId, creditexRegistryAccounts.id] }),
]);

export const creditexRegistrySyncMatches = sqliteTable("creditex_registry_sync_matches", {
  organisationId: text("organisation_id").notNull(), accountId: text("account_id").notNull(), sourceDate: text("source_date").notNull(),
  packetId: text("packet_id").notNull(), evidenceId: text("evidence_id").notNull(), confirmed: integer("confirmed").notNull(), checkedAt: text("checked_at").notNull(),
}, t => [primaryKey({ columns: [t.organisationId, t.accountId, t.sourceDate, t.packetId] }),
  check("creditex_registry_sync_matches_confirmed_check", sql`${t.confirmed} IN (0,1)`),
  foreignKey({ columns: [t.organisationId, t.accountId], foreignColumns: [creditexRegistryAccounts.organisationId, creditexRegistryAccounts.id] }),
  foreignKey({ columns: [t.organisationId, t.evidenceId], foreignColumns: [creditexRegistryEvidence.organisationId, creditexRegistryEvidence.id] }),
]);

export const creditexRegistryExports = sqliteTable("creditex_registry_exports", {
  id: text("id").primaryKey(), organisationId: text("organisation_id").notNull(), accountId: text("account_id").notNull(), formatKey: text("format_key").notNull(),
  baseVintage: text("base_vintage").notNull().default(""), packetIds: text("packet_ids").notNull(), packetHashes: text("packet_hashes").notNull(), evidenceId: text("evidence_id").notNull(),
  payloadSha256: text("payload_sha256").notNull(), accountVersion: integer("account_version").notNull(), formatSha256: text("format_sha256").notNull(),
  createdByUid: text("created_by_uid").notNull(), createdAt: text("created_at").notNull(),
}, t => [uniqueIndex("creditex_registry_exports_payload_idx").on(t.organisationId, t.accountId, t.payloadSha256),
  uniqueIndex("creditex_registry_exports_org_id_idx").on(t.organisationId, t.id),
  foreignKey({ columns: [t.organisationId, t.accountId], foreignColumns: [creditexRegistryAccounts.organisationId, creditexRegistryAccounts.id] }),
  foreignKey({ columns: [t.organisationId, t.evidenceId], foreignColumns: [creditexRegistryEvidence.organisationId, creditexRegistryEvidence.id] }),
]);

export const creditexRegistryExportReviews = sqliteTable("creditex_registry_export_reviews", {
  organisationId: text("organisation_id").notNull(), exportId: text("export_id").notNull(), decision: text("decision").notNull(),
  note: text("note").notNull(), reviewedByUid: text("reviewed_by_uid").notNull(), createdAt: text("created_at").notNull(),
}, t => [primaryKey({ columns: [t.organisationId, t.exportId] }),
  check("creditex_registry_export_reviews_decision_check", sql`${t.decision} IN ('approved','rejected')`),
  foreignKey({ columns: [t.organisationId, t.exportId], foreignColumns: [creditexRegistryExports.organisationId, creditexRegistryExports.id] }),
]);

export const creditexRegistryBatches = sqliteTable("creditex_registry_batches", {
  id: text("id").primaryKey(), organisationId: text("organisation_id").notNull(),
  requestId: text("request_id").notNull(), requestSha256: text("request_sha256").notNull(),
  evidenceId: text("evidence_id").notNull(), manifestSnapshot: text("manifest_snapshot").notNull(),
  manifestSha256: text("manifest_sha256").notNull(), createdByUid: text("created_by_uid").notNull(), createdAt: text("created_at").notNull(),
}, t => [uniqueIndex("creditex_registry_batches_org_id_idx").on(t.organisationId, t.id),
  uniqueIndex("creditex_registry_batches_request_idx").on(t.organisationId, t.requestId),
  check("creditex_registry_batches_manifest_check", sql`json_valid(${t.manifestSnapshot})`),
  foreignKey({ columns: [t.organisationId, t.evidenceId], foreignColumns: [creditexRegistryEvidence.organisationId, creditexRegistryEvidence.id] }),
]);

export const creditexRegistryBatchItems = sqliteTable("creditex_registry_batch_items", {
  organisationId: text("organisation_id").notNull(), batchId: text("batch_id").notNull(), packetId: text("packet_id").notNull(),
  packetSha256: text("packet_sha256").notNull(), accountId: text("account_id").notNull(), accountVersion: integer("account_version").notNull(),
  scheme: text("scheme").notNull(), groupKey: text("group_key").notNull(), exportId: text("export_id").notNull().default(""),
}, t => [primaryKey({ columns: [t.organisationId, t.packetId] }),
  index("creditex_registry_batch_items_batch_idx").on(t.organisationId, t.batchId),
  check("creditex_registry_batch_items_account_version_check", sql`${t.accountVersion}>0`),
  foreignKey({ columns: [t.organisationId, t.batchId], foreignColumns: [creditexRegistryBatches.organisationId, creditexRegistryBatches.id] }),
  foreignKey({ columns: [t.organisationId, t.packetId], foreignColumns: [creditexRegistryClaimAccounts.organisationId, creditexRegistryClaimAccounts.packetId] }),
  foreignKey({ columns: [t.organisationId, t.accountId], foreignColumns: [creditexRegistryAccounts.organisationId, creditexRegistryAccounts.id] }),
]);

export const creditexJobLifecycleEvents = sqliteTable("creditex_job_lifecycle_events", {
  id: text("id").primaryKey(), organisationId: text("organisation_id").notNull(),
  workOrderId: text("work_order_id").notNull().references(() => tradeWorkOrders.id, { onDelete: "restrict" }),
  ownerUid: text("owner_uid").notNull(), intentId: text("intent_id").notNull().default(""),
  action: text("action").notNull(), sourceSnapshot: text("source_snapshot").notNull(), sourceSha256: text("source_sha256").notNull(),
  reference: text("reference").notNull().default(""), amountMinor: integer("amount_minor").notNull().default(0),
  recipientUid: text("recipient_uid").notNull().default(""), occurredAt: text("occurred_at").notNull(),
  actorKind: text("actor_kind").notNull(), actorUid: text("actor_uid").notNull(), note: text("note").notNull(),
  requestId: text("request_id").notNull(), requestSha256: text("request_sha256").notNull(), createdAt: text("created_at").notNull(),
}, t => [
  uniqueIndex("creditex_job_lifecycle_request_idx").on(t.actorKind,t.actorUid,t.requestId),
  index("creditex_job_lifecycle_scope_idx").on(t.organisationId,t.workOrderId,t.ownerUid,t.intentId,t.action,t.createdAt),
  uniqueIndex("creditex_job_payout_reference_idx").on(t.organisationId,t.intentId,t.reference).where(sql`${t.action}='payout_recorded'`),
  uniqueIndex("creditex_job_payout_source_idx").on(t.organisationId,t.intentId,t.sourceSha256).where(sql`${t.action}='payout_recorded'`),
  check("creditex_job_lifecycle_action_check",sql`${t.action} IN ('reviewed','correction_required','payout_recorded','cancelled','deleted','restored')`),
  check("creditex_job_lifecycle_actor_check",sql`${t.actorKind} IN ('trade','compliance','admin')`),
  check("creditex_job_lifecycle_source_check",sql`json_valid(${t.sourceSnapshot}) AND length(${t.sourceSha256})=64 AND length(${t.requestSha256})=64`),
  check("creditex_job_lifecycle_scope_check",sql`(${t.action} IN ('reviewed','correction_required','payout_recorded') AND ${t.intentId}<>'') OR (${t.action} IN ('cancelled','deleted','restored') AND ${t.intentId}='')`),
  check("creditex_job_lifecycle_review_actor_check",sql`${t.action}<>'reviewed' OR ${t.actorKind}='trade'`),
  check("creditex_job_lifecycle_privileged_actor_check",sql`${t.action} NOT IN ('payout_recorded','deleted','restored') OR ${t.actorKind} IN ('compliance','admin')`),
  check("creditex_job_lifecycle_payout_check",sql`(${t.action}='payout_recorded' AND ${t.amountMinor}>0 AND ${t.reference}<>'' AND ${t.recipientUid}=${t.ownerUid}) OR (${t.action}<>'payout_recorded' AND ${t.amountMinor}=0 AND ${t.reference}='' AND ${t.recipientUid}='')`),
]);

export const creditexJobCorrectionDeliveries = sqliteTable("creditex_job_correction_deliveries", {
  id: text("id").primaryKey(), eventId: text("event_id").notNull().references(() => creditexJobLifecycleEvents.id, { onDelete: "restrict" }),
  workOrderId: text("work_order_id").notNull().references(() => tradeWorkOrders.id, { onDelete: "restrict" }),
  ownerUid: text("owner_uid").notNull(), memberId: text("member_id").notNull(), recipientEmail: text("recipient_email").notNull(),
  subject: text("subject").notNull(), body: text("body").notNull(), status: text("status").notNull(),
  providerReference: text("provider_reference").notNull().default(""), lastError: text("last_error").notNull().default(""),
  attempts: integer("attempts").notNull().default(0), firstAttemptAt: text("first_attempt_at").notNull().default(""),
  lastAttemptAt: text("last_attempt_at").notNull().default(""), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, t => [uniqueIndex("creditex_job_correction_delivery_event_member_idx").on(t.eventId,t.memberId),
  index("creditex_job_correction_delivery_job_idx").on(t.ownerUid,t.workOrderId,t.status,t.createdAt),
  check("creditex_job_correction_delivery_status_check",sql`${t.status} IN ('pending','sending','accepted','failed','uncertain')`),
]);

export const tradeActivityFieldMasterDrafts = sqliteTable("trade_activity_field_master_drafts", {
  id: text("id").primaryKey(), organisationId: text("organisation_id").notNull(),
  activityTemplateId: text("activity_template_id").notNull(), variantId: text("variant_id").notNull().default(""),
  revision: integer("revision").notNull(), baseMasterVersion: integer("base_master_version").notNull(),
  baseFormSha256: text("base_form_sha256").notNull(), formJson: text("form_json").notNull(), formSha256: text("form_sha256").notNull(),
  status: text("status").notNull(), createdByUid: text("created_by_uid").notNull(), updatedByUid: text("updated_by_uid").notNull(),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(), publishedMasterId: text("published_master_id").notNull().default(""),
}, t => [
  index("trade_activity_master_drafts_org_status_idx").on(t.organisationId, t.status, t.updatedAt),
  check("trade_activity_master_drafts_revision_check", sql`${t.revision} > 0 AND ${t.baseMasterVersion} >= 0`),
  check("trade_activity_master_drafts_hash_check", sql`length(${t.baseFormSha256}) = 64 AND length(${t.formSha256}) = 64`),
  check("trade_activity_master_drafts_form_check", sql`json_valid(${t.formJson}) AND COALESCE(json_extract(${t.formJson}, '$.activityTemplateId') = ${t.activityTemplateId} AND json_extract(${t.formJson}, '$.variantId') = ${t.variantId}, 0)`),
  check("trade_activity_master_drafts_status_check", sql`${t.status} IN ('draft', 'published', 'discarded')`),
  check("trade_activity_master_drafts_publication_check", sql`(${t.status} = 'published' AND ${t.publishedMasterId} <> '') OR (${t.status} <> 'published' AND ${t.publishedMasterId} = '')`),
]);

export const tradeActivityFieldRecords = sqliteTable("trade_activity_field_records", {
  id: text("id").primaryKey(), intentId: text("intent_id").notNull(), workOrderId: text("work_order_id").notNull(),
  ownerUid: text("owner_uid").notNull(), organisationId: text("organisation_id").notNull(), activityTemplateId: text("activity_template_id").notNull(),
  revision: integer("revision").notNull(), status: text("status").notNull(), payload: text("payload").notNull(),
  pdfObjectKey: text("pdf_object_key").notNull().default(""), pdfSha256: text("pdf_sha256").notNull().default(""),
  actorUid: text("actor_uid").notNull(), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(), submittedAt: text("submitted_at").notNull().default(""),
  supersedesRecordId: text("supersedes_record_id"), correctionEventId: text("correction_event_id").references(() => creditexJobLifecycleEvents.id),
}, t => [
  uniqueIndex("trade_activity_field_record_original_idx").on(t.intentId).where(sql`${t.supersedesRecordId} IS NULL`),
  uniqueIndex("trade_activity_field_record_successor_idx").on(t.supersedesRecordId).where(sql`${t.supersedesRecordId} IS NOT NULL`),
  uniqueIndex("trade_activity_field_record_correction_idx").on(t.correctionEventId).where(sql`${t.correctionEventId} IS NOT NULL`),
  index("trade_activity_field_record_job_idx").on(t.ownerUid,t.workOrderId,t.status),
  index("trade_activity_field_record_review_idx").on(t.organisationId,t.status,t.updatedAt),
  foreignKey({ columns: [t.supersedesRecordId], foreignColumns: [t.id] }),
  check("trade_activity_field_record_revision_check",sql`${t.revision}>0`),
  check("trade_activity_field_record_status_check",sql`${t.status} IN ('draft','submitted_for_creditex_review')`),
  check("trade_activity_field_record_correction_check",sql`(${t.supersedesRecordId} IS NULL AND ${t.correctionEventId} IS NULL) OR (${t.supersedesRecordId} IS NOT NULL AND ${t.correctionEventId} IS NOT NULL)`),
  check("trade_activity_field_record_identity_check",sql`json_valid(${t.payload}) AND COALESCE(json_extract(${t.payload},'$.id')=${t.id} AND json_extract(${t.payload},'$.intentId')=${t.intentId} AND json_extract(${t.payload},'$.workOrderId')=${t.workOrderId} AND json_extract(${t.payload},'$.ownerUid')=${t.ownerUid} AND json_extract(${t.payload},'$.organisationId')=${t.organisationId} AND json_extract(${t.payload},'$.revision')=${t.revision} AND json_extract(${t.payload},'$.status')=${t.status} AND json_extract(${t.payload},'$.form.activityTemplateId')=${t.activityTemplateId},0)`),
  check("trade_activity_field_record_pdf_check",sql`${t.status}='draft' OR (${t.pdfObjectKey}<>'' AND length(${t.pdfSha256})=64 AND ${t.submittedAt}<>'')`),
]);

export const tradeSolarDesigns = sqliteTable("trade_solar_designs", {
  id: text("id").primaryKey(), ownerUid: text("owner_uid").notNull(),
  customerId: text("customer_id").notNull().default(""), workOrderId: text("work_order_id").notNull().default(""),
  title: text("title").notNull(), panelCount: integer("panel_count").notNull(), dataJson: text("data_json").notNull(),
  revision: integer("revision").notNull().default(1), createdByUid: text("created_by_uid").notNull(), updatedByUid: text("updated_by_uid").notNull(),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, t => [
  index("trade_solar_design_owner_updated_idx").on(t.ownerUid, t.updatedAt, t.id),
  index("trade_solar_design_customer_idx").on(t.ownerUid, t.customerId, t.updatedAt),
  index("trade_solar_design_work_idx").on(t.ownerUid, t.workOrderId, t.updatedAt),
  check("trade_solar_design_identity_check", sql`length(${t.id}) BETWEEN 1 AND 180 AND length(${t.ownerUid}) > 0 AND length(trim(${t.title})) BETWEEN 1 AND 180`),
  check("trade_solar_design_geometry_check", sql`${t.panelCount} BETWEEN 0 AND 500 AND ${t.revision} > 0 AND length(${t.dataJson}) <= 512000 AND json_valid(${t.dataJson})`),
  check("trade_solar_design_snapshot_check", sql`COALESCE(json_extract(${t.dataJson}, '$.customerId') = ${t.customerId} AND json_extract(${t.dataJson}, '$.workOrderId') = ${t.workOrderId} AND json_extract(${t.dataJson}, '$.title') = ${t.title} AND json_array_length(${t.dataJson}, '$.panels') = ${t.panelCount}, 0)`),
]);

export const tradeNetworkMembers = sqliteTable("trade_network_members", {
  ownerUid: text("owner_uid").primaryKey().notNull(), enabled: integer("enabled").notNull().default(0),
  openToWork: integer("open_to_work").notNull().default(0), workTradesJson: text("work_trades_json").notNull().default("[]"),
  minimumHourCents: integer("minimum_hour_cents"), minimumDayCents: integer("minimum_day_cents"), minimumJobCents: integer("minimum_job_cents"),
  consentVersion: text("consent_version").notNull().default(""), consentAt: text("consent_at").notNull().default(""),
  updatedByUid: text("updated_by_uid").notNull(), updatedAt: text("updated_at").notNull(),
}, t => [check("trade_network_members_enabled", sql`${t.enabled} IN (0,1)`), check("trade_network_members_open", sql`${t.openToWork} IN (0,1)`),
  check("trade_network_members_trades", sql`json_valid(${t.workTradesJson}) AND json_type(${t.workTradesJson})='array'`),
  check("trade_network_members_minimum_hour", sql`${t.minimumHourCents} IS NULL OR (typeof(${t.minimumHourCents})='integer' AND ${t.minimumHourCents} BETWEEN 1 AND 100000000)`),
  check("trade_network_members_minimum_day", sql`${t.minimumDayCents} IS NULL OR (typeof(${t.minimumDayCents})='integer' AND ${t.minimumDayCents} BETWEEN 1 AND 100000000)`),
  check("trade_network_members_minimum_job", sql`${t.minimumJobCents} IS NULL OR (typeof(${t.minimumJobCents})='integer' AND ${t.minimumJobCents} BETWEEN 1 AND 100000000)`),
  index("trade_network_members_available_idx").on(t.enabled,t.openToWork,t.ownerUid)]);

export const tradeNetworkPosts = sqliteTable("trade_network_posts", {
  id: text("id").primaryKey().notNull(), ownerUid: text("owner_uid").notNull(), kind: text("kind").notNull(),
  title: text("title").notNull(), trade: text("trade").notNull(), suburb: text("suburb").notNull(),
  postcode: text("postcode").notNull(), state: text("state").notNull(), details: text("details").notNull(),
  rateCents: integer("rate_cents"), rateUnit: text("rate_unit").notNull(),
  startsOn: text("starts_on").notNull().default(""), endsOn: text("ends_on").notNull().default(""),
  status: text("status").notNull().default("active"), revision: integer("revision").notNull(), expiresAt: text("expires_at").notNull(),
  lastRequestHash: text("last_request_hash").notNull(), createdByUid: text("created_by_uid").notNull(), updatedByUid: text("updated_by_uid").notNull(),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, t => [index("trade_network_posts_feed_idx").on(t.status,t.expiresAt,t.updatedAt,t.id), index("trade_network_posts_owner_idx").on(t.ownerUid,t.updatedAt,t.id),
  index("trade_network_posts_work_match_idx").on(t.kind,t.status,t.trade,t.state,t.id),
  check("trade_network_posts_kind",sql`${t.kind} IN ('work','available')`), check("trade_network_posts_rate",sql`${t.rateCents} IS NULL OR ${t.rateCents} BETWEEN 0 AND 100000000`),
  check("trade_network_posts_rate_unit",sql`${t.rateUnit} IN ('hour','day','job')`), check("trade_network_posts_status",sql`${t.status} IN ('active','closed')`), check("trade_network_posts_revision",sql`${t.revision}>0`)]);

export const tradeNetworkWorkPublications = sqliteTable("trade_network_work_publications", {
  ownerUid: text("owner_uid").notNull(), requestHash: text("request_hash").notNull(),
  postId: text("post_id").notNull().references(() => tradeNetworkPosts.id), publicationDay: text("publication_day").notNull(), createdAt: text("created_at").notNull(),
}, t => [primaryKey({ columns: [t.ownerUid,t.requestHash] }), index("trade_network_work_publications_day_idx").on(t.ownerUid,t.publicationDay)]);

export const tradeNetworkLeads = sqliteTable("trade_network_leads", {
  postId: text("post_id").notNull().references(() => tradeNetworkPosts.id), recipientOwnerUid: text("recipient_owner_uid").notNull(),
  postRevision: integer("post_revision").notNull(), status: text("status").notNull().default("new"),
  matchedAt: text("matched_at").notNull(), updatedAt: text("updated_at").notNull(),
}, t => [primaryKey({ columns: [t.postId,t.recipientOwnerUid] }), index("trade_network_leads_recipient_idx").on(t.recipientOwnerUid,t.status,t.matchedAt,t.postId),
  check("trade_network_leads_revision",sql`${t.postRevision}>0`), check("trade_network_leads_status",sql`${t.status} IN ('new','viewed','dismissed')`)]);

export const tradeNetworkEnquiries = sqliteTable("trade_network_enquiries", {
  id: text("id").primaryKey().notNull(), postId: text("post_id").notNull().references(() => tradeNetworkPosts.id),
  senderOwnerUid: text("sender_owner_uid").notNull(), recipientOwnerUid: text("recipient_owner_uid").notNull(),
  postTitle: text("post_title").notNull(), postKind: text("post_kind").notNull(), senderBusinessName: text("sender_business_name").notNull(), recipientBusinessName: text("recipient_business_name").notNull(),
  message: text("message").notNull(), senderContactJson: text("sender_contact_json").notNull(), recipientContactJson: text("recipient_contact_json").notNull().default(""),
  status: text("status").notNull().default("pending"), revision: integer("revision").notNull(), lastRequestHash: text("last_request_hash").notNull(),
  createdByUid: text("created_by_uid").notNull(), updatedByUid: text("updated_by_uid").notNull(), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, t => [uniqueIndex("trade_network_enquiries_post_sender_idx").on(t.postId,t.senderOwnerUid),
  index("trade_network_enquiries_sender_idx").on(t.senderOwnerUid,t.updatedAt,t.id), index("trade_network_enquiries_recipient_idx").on(t.recipientOwnerUid,t.updatedAt,t.id),
  check("trade_network_enquiries_kind",sql`${t.postKind} IN ('work','available')`), check("trade_network_enquiries_sender_contact",sql`json_valid(${t.senderContactJson})`),
  check("trade_network_enquiries_recipient_contact",sql`${t.recipientContactJson}='' OR json_valid(${t.recipientContactJson})`), check("trade_network_enquiries_revision",sql`${t.revision}>0`),
  check("trade_network_enquiries_status",sql`${t.status} IN ('pending','connected','closed')`), check("trade_network_enquiries_parties",sql`${t.senderOwnerUid}<>${t.recipientOwnerUid}`)]);

export const tradePriceBookDocuments = sqliteTable("trade_price_book_documents", {
  id: text("id").primaryKey(), ownerUid: text("owner_uid").notNull(), priceBookItemId: text("price_book_item_id").notNull(),
  fileName: text("file_name").notNull(), label: text("label").notNull(), sizeBytes: integer("size_bytes").notNull(), pageCount: integer("page_count").notNull(),
  sha256: text("sha256").notNull(), objectKey: text("object_key").notNull().unique(), recordStatus: text("record_status").notNull().default("active"),
  createdByUid: text("created_by_uid").notNull(), createdAt: text("created_at").notNull(), removedAt: text("removed_at").notNull().default(""),
}, t => [
  index("trade_price_book_documents_item_idx").on(t.ownerUid, t.priceBookItemId, t.recordStatus, t.createdAt),
  uniqueIndex("trade_price_book_documents_active_hash_idx").on(t.ownerUid, t.priceBookItemId, t.sha256).where(sql`${t.recordStatus} = 'active'`),
  check("trade_price_book_documents_bytes_check", sql`${t.sizeBytes} BETWEEN 8 AND 8388608`),
  check("trade_price_book_documents_pages_check", sql`${t.pageCount} BETWEEN 1 AND 40`),
  check("trade_price_book_documents_hash_check", sql`length(${t.sha256}) = 64`),
  check("trade_price_book_documents_status_check", sql`${t.recordStatus} IN ('active', 'removed')`),
]);

export const tradeStockLocations = sqliteTable("trade_stock_locations", {
  id: text("id").primaryKey().notNull(), firebaseUid: text("firebase_uid").notNull(), name: text("name").notNull(),
  responsibleMemberId: text("responsible_member_id").notNull().default(""), isDefault: integer("is_default", { mode:"boolean" }).notNull().default(false),
  revision: integer("revision").notNull().default(1), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, (table) => [uniqueIndex("trade_stock_locations_name_idx").on(table.firebaseUid,sql`${table.name} COLLATE NOCASE`).where(sql`${table.responsibleMemberId}=''`),
  uniqueIndex("trade_stock_locations_member_idx").on(table.firebaseUid,table.responsibleMemberId).where(sql`${table.responsibleMemberId}<>''`),
  uniqueIndex("trade_stock_locations_default_idx").on(table.firebaseUid).where(sql`${table.isDefault}=1`),
  check("trade_stock_locations_valid",sql`length(trim(${table.name})) BETWEEN 1 AND 60 AND ${table.isDefault} IN (0,1) AND ${table.revision}>0`)]);
export const tradeStockLocationBalances = sqliteTable("trade_stock_location_balances", {
  itemId:text("item_id").notNull(),locationId:text("location_id").notNull(),firebaseUid:text("firebase_uid").notNull(),
  onHandMilli:integer("on_hand_milli").notNull().default(0),updatedAt:text("updated_at").notNull(),
}, (table) => [primaryKey({columns:[table.itemId,table.locationId]}),index("trade_stock_location_balances_owner_idx").on(table.firebaseUid,table.itemId),check("trade_stock_location_balances_valid",sql`${table.onHandMilli} BETWEEN 0 AND 1000000000`)]);
export const tradeStockUsageLocations = sqliteTable("trade_stock_usage_locations", {
  requirementId:text("requirement_id").notNull(),locationId:text("location_id").notNull(),itemId:text("item_id").notNull(),firebaseUid:text("firebase_uid").notNull(),quantityMilli:integer("quantity_milli").notNull(),
}, (table) => [primaryKey({columns:[table.requirementId,table.locationId]}),check("trade_stock_usage_locations_valid",sql`${table.quantityMilli} BETWEEN 0 AND 1000000000`)]);
export const tradeStockUsageSelections = sqliteTable("trade_stock_usage_selections", {
  requirementId:text("requirement_id").primaryKey().notNull(),itemId:text("item_id").notNull(),firebaseUid:text("firebase_uid").notNull(),quantityMilli:integer("quantity_milli").notNull(),locationsJson:text("locations_json").notNull(),expectedRevision:integer("expected_revision").notNull(),
}, (table) => [check("trade_stock_usage_selections_valid",sql`${table.quantityMilli} BETWEEN 0 AND 1000000000 AND json_valid(${table.locationsJson}) AND json_type(${table.locationsJson})='array' AND ${table.expectedRevision}>0`)]);
export const tradeStockLocationOperations = sqliteTable("trade_stock_location_operations", {
  id:text("id").primaryKey().notNull(),firebaseUid:text("firebase_uid").notNull(),operationId:text("operation_id").notNull(),locationId:text("location_id").notNull(),action:text("action").notNull(),payloadJson:text("payload_json").notNull(),expectedRevision:integer("expected_revision").notNull(),actorUid:text("actor_uid").notNull(),createdAt:text("created_at").notNull(),
}, (table) => [uniqueIndex("trade_stock_location_operations_replay_idx").on(table.firebaseUid,table.operationId),check("trade_stock_location_operations_valid",sql`${table.action} IN ('create_location','rename_location') AND json_valid(${table.payloadJson}) AND ${table.expectedRevision}>=0`)]);
export const tradeStockTransfers = sqliteTable("trade_stock_transfers", {
  id:text("id").primaryKey().notNull(),firebaseUid:text("firebase_uid").notNull(),operationId:text("operation_id").notNull(),itemId:text("item_id").notNull(),fromLocationId:text("from_location_id").notNull(),toLocationId:text("to_location_id").notNull(),quantityMilli:integer("quantity_milli").notNull(),onHandMilli:integer("on_hand_milli").notNull(),expectedRevision:integer("expected_revision").notNull(),payloadJson:text("payload_json").notNull(),note:text("note").notNull().default(""),actorUid:text("actor_uid").notNull(),createdAt:text("created_at").notNull(),
}, (table) => [uniqueIndex("trade_stock_transfers_replay_idx").on(table.firebaseUid,table.operationId),check("trade_stock_transfers_valid",sql`${table.quantityMilli} BETWEEN 1 AND 1000000000 AND ${table.onHandMilli} BETWEEN 0 AND 1000000000 AND ${table.expectedRevision}>0 AND json_valid(${table.payloadJson})`)]);

export const tradeStockLocationRollout = sqliteTable("trade_stock_location_rollout", { id:integer("id").primaryKey().notNull(),installedAt:text("installed_at").notNull() }, (table)=>[check("trade_stock_location_rollout_single",sql`${table.id}=1`)]);

export const tradeCommunicationHandoffs = sqliteTable("trade_communication_handoffs", {
  id:text("id").primaryKey().notNull(),ownerUid:text("owner_uid").notNull(),memberId:text("member_id").notNull(),
  codeHash:text("code_hash").notNull().unique(),sessionHash:text("session_hash").notNull().default(""),encryptedAuth:text("encrypted_auth").notNull(),
  threadId:text("thread_id").notNull().default(""),callId:text("call_id").notNull().default(""),createdAt:text("created_at").notNull(),
  redeemBefore:text("redeem_before").notNull(),expiresAt:text("expires_at").notNull(),consumedAt:text("consumed_at").notNull().default(""),
},t=>[index("trade_communication_handoffs_expiry_idx").on(t.expiresAt),index("trade_communication_handoffs_member_idx").on(t.ownerUid,t.memberId,t.createdAt),
  uniqueIndex("trade_communication_handoffs_session_idx").on(t.sessionHash).where(sql`${t.sessionHash}<>''`)]);

export const tradePushSubscriptions = sqliteTable("trade_push_subscriptions", {
  id: text("id").primaryKey().notNull(), ownerUid: text("owner_uid").notNull(), memberId: text("member_id").notNull().references(() => tradeTeamMembers.id),
  actorUid: text("actor_uid").notNull(), fieldSessionId: text("field_session_id").notNull().default(""),
  endpointHash: text("endpoint_hash").notNull().unique(), endpoint: text("endpoint").notNull(), p256dh: text("p256dh").notNull(), auth: text("auth").notNull(),
  messages: integer("messages").notNull().default(1), calls: integer("calls").notNull().default(1), enabled: integer("enabled").notNull().default(1),
  expiresAt: text("expires_at").notNull(), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
}, t => [index("trade_push_subscriptions_member_idx").on(t.ownerUid,t.memberId,t.enabled,t.expiresAt),
  check("trade_push_subscriptions_hash",sql`length(${t.endpointHash})=64`),check("trade_push_subscriptions_endpoint",sql`length(${t.endpoint}) BETWEEN 20 AND 2048`),
  check("trade_push_subscriptions_p256dh",sql`length(${t.p256dh})=87`),check("trade_push_subscriptions_auth",sql`length(${t.auth})=22`),
  check("trade_push_subscriptions_messages",sql`${t.messages} IN (0,1)`),check("trade_push_subscriptions_calls",sql`${t.calls} IN (0,1)`),check("trade_push_subscriptions_enabled",sql`${t.enabled} IN (0,1)`)]);

export const tradePushDeliveries = sqliteTable("trade_push_deliveries", {
  eventKind:text("event_kind").notNull(),eventId:text("event_id").notNull(),endpointHash:text("endpoint_hash").notNull(),ownerUid:text("owner_uid").notNull(),
  memberId:text("member_id").notNull(),status:text("status").notNull().default("attempted"),createdAt:text("created_at").notNull(),updatedAt:text("updated_at").notNull(),
},t=>[primaryKey({columns:[t.eventKind,t.eventId,t.endpointHash]}),index("trade_push_deliveries_owner_created_idx").on(t.ownerUid,t.createdAt),
  check("trade_push_deliveries_kind",sql`${t.eventKind} IN ('team-message','team-call')`),check("trade_push_deliveries_hash",sql`length(${t.endpointHash})=64`),
  check("trade_push_deliveries_status",sql`${t.status} IN ('attempted','accepted','failed','expired')`)]);

export const portalWorkspaceProfiles = sqliteTable("portal_workspace_profiles", {
  workspace: text("workspace").notNull(), tenantId: text("tenant_id").notNull(), memberId: text("member_id").notNull(),
  displayName: text("display_name").notNull().default(""), themeKey: text("theme_key").notNull().default("emerald_navy"),
  colourMode: text("colour_mode").notNull().default("day"), updatedAt: text("updated_at").notNull(),
  avatarRevision: text("avatar_revision").notNull().default(""), avatarObjectKey: text("avatar_object_key").notNull().default(""),
  avatarContentType: text("avatar_content_type").notNull().default(""),
}, table => [primaryKey({ columns: [table.workspace, table.tenantId, table.memberId] }),
  check("portal_workspace_profiles_workspace_check", sql`${table.workspace} IN ('admin', 'creditex')`),
  check("portal_workspace_profiles_colour_mode_check", sql`${table.colourMode} IN ('day', 'night')`),
  check("portal_workspace_profiles_avatar_content_type_check", sql`${table.avatarContentType} IN ('', 'image/jpeg', 'image/png')`)]);

export const creditexNotificationReceipts = sqliteTable("creditex_notification_receipts", {
  organisationId: text("organisation_id").notNull(), memberId: text("member_id").notNull(), eventKey: text("event_key").notNull(),
  readAt: text("read_at").notNull().default(""), dismissedAt: text("dismissed_at").notNull().default(""),
}, table => [primaryKey({ columns: [table.organisationId, table.memberId, table.eventKey] }),
  index("creditex_notification_receipts_member").on(table.memberId, table.organisationId),
  check("creditex_notification_receipts_event_key_check", sql`length(${table.eventKey}) BETWEEN 1 AND 1200`),
  check("creditex_notification_receipts_state_check", sql`${table.readAt} <> '' OR ${table.dismissedAt} <> ''`)]);

export const customerQuoteHubs=sqliteTable("customer_quote_hubs",{
  id:text("id").primaryKey(),opportunityId:text("opportunity_id").notNull().unique(),releaseId:text("release_id").notNull(),
  emailHash:text("email_hash").notNull(),recipientEmail:text("recipient_email").notNull(),tokenHash:text("token_hash").notNull(),encryptedToken:text("encrypted_token").notNull(),
  expiresAt:text("expires_at").notNull(),revokedAt:text("revoked_at").notNull().default(""),createdAt:text("created_at").notNull(),
  accepting:integer("accepting").notNull().default(1),revision:integer("revision").notNull().default(1),
},t=>[check("customer_quote_hubs_accepting",sql`${t.accepting} IN (0,1)`)]);
export const customerHubInterests=sqliteTable("customer_hub_interests",{
  matchId:text("match_id").primaryKey(),opportunityId:text("opportunity_id").notNull(),interested:integer("interested").notNull(),revision:integer("revision").notNull().default(1),
  interestedSince:text("interested_since").notNull(),updatedAt:text("updated_at").notNull(),updatedByUid:text("updated_by_uid").notNull(),
},t=>[check("customer_hub_interests_value",sql`${t.interested} IN (0,1)`)]);
export const customerHubQuestions=sqliteTable("customer_hub_questions",{
  id:text("id").primaryKey(),opportunityId:text("opportunity_id").notNull(),matchId:text("match_id").notNull(),
  serviceCategoriesJson:text("service_categories_json").notNull(),kind:text("kind").notNull(),prompt:text("prompt").notNull(),authorType:text("author_type").notNull().default("trade"),
  answer:text("answer").notNull().default(""),answerRevision:integer("answer_revision").notNull().default(0),createdAt:text("created_at").notNull(),updatedAt:text("updated_at").notNull(),
},t=>[index("customer_hub_questions_opportunity").on(t.opportunityId,t.createdAt),check("customer_hub_questions_author",sql`${t.authorType} IN ('customer','trade')`),check("customer_hub_questions_kind",sql`${t.kind} IN ('text','photo','document')`),
  check("customer_hub_questions_services",sql`json_valid(${t.serviceCategoriesJson}) AND json_type(${t.serviceCategoriesJson})='array' AND json_array_length(${t.serviceCategoriesJson})>0`)]);
export const customerHubFiles=sqliteTable("customer_hub_files",{
  id:text("id").primaryKey(),questionId:text("question_id").notNull(),opportunityId:text("opportunity_id").notNull(),fileName:text("file_name").notNull(),
  contentType:text("content_type").notNull(),sizeBytes:integer("size_bytes").notNull(),objectKey:text("object_key").notNull().unique(),sha256:text("sha256").notNull(),createdAt:text("created_at").notNull(),
},t=>[index("customer_hub_files_question").on(t.questionId,t.createdAt),uniqueIndex("customer_hub_files_duplicate").on(t.questionId,t.sha256),
  check("customer_hub_files_type",sql`${t.contentType} IN ('image/jpeg','image/png','image/webp','application/pdf')`),check("customer_hub_files_size",sql`${t.sizeBytes}>0 AND ${t.sizeBytes}<=8388608`)]);
export const customerHubReplies=sqliteTable("customer_hub_replies",{
  id:text("id").primaryKey(),opportunityId:text("opportunity_id").notNull(),questionId:text("question_id").notNull(),authorType:text("author_type").notNull(),
  matchId:text("match_id").notNull().default(""),body:text("body").notNull(),createdAt:text("created_at").notNull(),
},t=>[index("customer_hub_replies_question").on(t.opportunityId,t.questionId,t.createdAt),check("customer_hub_replies_author",sql`${t.authorType} IN ('customer','trade')`),check("customer_hub_replies_body",sql`length(${t.body}) BETWEEN 1 AND 2000`)]);
export const customerHubEvents=sqliteTable("customer_hub_events",{
  id:text("id").primaryKey(),opportunityId:text("opportunity_id").notNull(),questionId:text("question_id").notNull(),eventType:text("event_type").notNull(),authorMatchId:text("author_match_id").notNull().default(""),createdAt:text("created_at").notNull(),
},t=>[index("customer_hub_events_opportunity").on(t.opportunityId,t.createdAt),check("customer_hub_events_type",sql`${t.eventType} IN ('asked','replied','answered','file_added','opened','closed')`)]);

export const customerHubEmailDeliveries=sqliteTable("customer_hub_email_deliveries",{
  eventId:text("event_id").primaryKey(),releaseId:text("release_id").notNull(),emailHash:text("email_hash").notNull(),status:text("status").notNull().default("pending"),
  attempts:integer("attempts").notNull().default(0),nextAttemptAt:text("next_attempt_at").notNull().default(""),firstAttemptAt:text("first_attempt_at").notNull().default(""),
  encryptedPayload:text("encrypted_payload").notNull().default(""),updatedAt:text("updated_at").notNull(),providerId:text("provider_id").notNull().default(""),
},t=>[index("customer_hub_email_pending").on(t.status,t.nextAttemptAt),check("customer_hub_email_status",sql`${t.status} IN ('pending','sending','accepted','failed','unknown','stopped')`)]);

export const wattzunUsageEvents = sqliteTable("wattzun_usage_events", {
  actorUid: text("actor_uid").notNull(), portal: text("portal").notNull(), scopeId: text("scope_id").notNull(),
  requestId: text("request_id").notNull(), kind: text("kind").notNull(), completedAt: text("completed_at").notNull(),
}, table => [primaryKey({ columns: [table.actorUid, table.portal, table.scopeId, table.requestId] }),
  index("wattzun_usage_events_actor_month_idx").on(table.actorUid, table.portal, table.scopeId, table.completedAt, table.kind),
  check("wattzun_usage_events_actor", sql`length(${table.actorUid}) BETWEEN 1 AND 180`),
  check("wattzun_usage_events_portal", sql`${table.portal} IN ('trade', 'creditex', 'council')`),
  check("wattzun_usage_events_scope", sql`length(${table.scopeId}) BETWEEN 1 AND 128`),
  check("wattzun_usage_events_request", sql`length(${table.requestId}) BETWEEN 16 AND 72`),
  check("wattzun_usage_events_kind", sql`${table.kind} IN ('text', 'voice')`),
  check("wattzun_usage_events_completed", sql`length(${table.completedAt}) = 24 AND ${table.completedAt} GLOB '????-??-??T??:??:??.???Z' AND julianday(${table.completedAt}) IS NOT NULL`)]);
