PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`request_id` text NOT NULL,
	`event_category` text NOT NULL,
	`event_type` text NOT NULL,
	`actor_identity_id` text,
	`actor_email_masked` text,
	`actor_role` text,
	`target_category` text NOT NULL,
	`target_id` text NOT NULL,
	`outcome` text NOT NULL,
	`reason_code` text,
	`ip_hash_prefix` text,
	`metadata_json` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`actor_identity_id`) REFERENCES `admin_identities`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "chk_audit_logs_request_id_len" CHECK(length("__new_audit_logs"."request_id") BETWEEN 8 AND 64),
	CONSTRAINT "chk_audit_logs_event_category" CHECK("__new_audit_logs"."event_category" IN ('security', 'auth', 'rbac', 'data_access', 'commercial', 'system')),
	CONSTRAINT "chk_audit_logs_event_type" CHECK("__new_audit_logs"."event_type" IN (
        'AUTH_SUCCESS',
        'AUTH_FAILURE',
        'RBAC_DENIED',
        'TURNSTILE_VERIFIED',
        'TURNSTILE_REJECTED',
        'RATE_LIMIT_EXCEEDED',
        'IDEMPOTENCY_REPLAYED',
        'IDEMPOTENCY_CONFLICT',
        'CORS_REJECTED',
        'JSON_REJECTED',
        'SECURITY_STATUS_INSPECTED',
        'REQUEST_INTEGRITY_VERIFIED',
        'DB_READINESS_FAILED',
        'RETENTION_CLEANUP_EXECUTED',
        'ENQUIRY_CREATED',
        'ENQUIRY_DUPLICATE_REPLAYED',
        'ENQUIRY_ACCESSED',
        'ENQUIRY_STATUS_UPDATED',
        'ENQUIRY_NOTIFICATION_FAILED',
        'ENQUIRY_RETENTION_CLEANUP'
      )),
	CONSTRAINT "chk_audit_logs_actor_role" CHECK("__new_audit_logs"."actor_role" IS NULL OR "__new_audit_logs"."actor_role" IN ('owner', 'editor')),
	CONSTRAINT "chk_audit_logs_actor_email_masked" CHECK("__new_audit_logs"."actor_email_masked" IS NULL OR length("__new_audit_logs"."actor_email_masked") <= 160),
	CONSTRAINT "chk_audit_logs_target_category" CHECK("__new_audit_logs"."target_category" IN ('route', 'enquiry', 'enquiry_notification', 'pricing', 'admin_identity', 'assistant_config', 'idempotency', 'database', 'system')),
	CONSTRAINT "chk_audit_logs_target_id_len" CHECK(length("__new_audit_logs"."target_id") BETWEEN 1 AND 128),
	CONSTRAINT "chk_audit_logs_outcome" CHECK("__new_audit_logs"."outcome" IN ('allow', 'deny', 'error')),
	CONSTRAINT "chk_audit_logs_reason_len" CHECK("__new_audit_logs"."reason_code" IS NULL OR length("__new_audit_logs"."reason_code") <= 80),
	CONSTRAINT "chk_audit_logs_ip_prefix_len" CHECK("__new_audit_logs"."ip_hash_prefix" IS NULL OR length("__new_audit_logs"."ip_hash_prefix") = 12),
	CONSTRAINT "chk_audit_logs_metadata_json" CHECK("__new_audit_logs"."metadata_json" IS NULL OR (json_valid("__new_audit_logs"."metadata_json") = 1 AND length("__new_audit_logs"."metadata_json") <= 2048)),
	CONSTRAINT "chk_audit_logs_created_utc" CHECK("__new_audit_logs"."created_at" GLOB '????-??-??T??:??:??*Z')
);
--> statement-breakpoint
INSERT INTO `__new_audit_logs`("id", "request_id", "event_category", "event_type", "actor_identity_id", "actor_email_masked", "actor_role", "target_category", "target_id", "outcome", "reason_code", "ip_hash_prefix", "metadata_json", "created_at") SELECT "id", "request_id", "event_category", "event_type", "actor_identity_id", "actor_email_masked", "actor_role", "target_category", "target_id", "outcome", "reason_code", "ip_hash_prefix", "metadata_json", "created_at" FROM `audit_logs`;--> statement-breakpoint
DROP TABLE `audit_logs`;--> statement-breakpoint
ALTER TABLE `__new_audit_logs` RENAME TO `audit_logs`;--> statement-breakpoint
CREATE INDEX `idx_audit_logs_created` ON `audit_logs` (`created_at`);--> statement-breakpoint
CREATE INDEX `idx_audit_logs_event_created` ON `audit_logs` (`event_type`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_audit_logs_actor_created` ON `audit_logs` (`actor_identity_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `__new_enquiries` (
	`id` text PRIMARY KEY NOT NULL,
	`reference_code` text NOT NULL,
	`source_channel` text DEFAULT 'start_project' NOT NULL,
	`full_name` text NOT NULL,
	`email` text NOT NULL,
	`phone` text,
	`company_name` text,
	`services_json` text NOT NULL,
	`project_description` text,
	`budget_range` text NOT NULL,
	`timeline` text NOT NULL,
	`lawful_basis` text NOT NULL,
	`enquiry_notice_acknowledged` integer NOT NULL,
	`processing_consent` integer DEFAULT 0 NOT NULL,
	`marketing_consent` integer DEFAULT 0 NOT NULL,
	`privacy_notice_version` text NOT NULL,
	`consent_recorded_at` text,
	`status` text DEFAULT 'new' NOT NULL,
	`internal_notes` text,
	`ip_hash` text,
	`notification_status` text DEFAULT 'pending' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`retention_until` text,
	`deletion_requested_at` text,
	`legal_hold` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "chk_enquiries_id_len" CHECK(length("__new_enquiries"."id") BETWEEN 8 AND 64),
	CONSTRAINT "chk_enquiries_ref_len" CHECK(length("__new_enquiries"."reference_code") BETWEEN 8 AND 32),
	CONSTRAINT "chk_enquiries_source_channel" CHECK("__new_enquiries"."source_channel" IN ('start_project', 'contact_page', 'contact_quick')),
	CONSTRAINT "chk_enquiries_full_name_len" CHECK(length("__new_enquiries"."full_name") BETWEEN 2 AND 120),
	CONSTRAINT "chk_enquiries_email_len" CHECK(length("__new_enquiries"."email") BETWEEN 5 AND 160),
	CONSTRAINT "chk_enquiries_phone_len" CHECK("__new_enquiries"."phone" IS NULL OR length("__new_enquiries"."phone") BETWEEN 7 AND 32),
	CONSTRAINT "chk_enquiries_company_len" CHECK("__new_enquiries"."company_name" IS NULL OR length("__new_enquiries"."company_name") <= 160),
	CONSTRAINT "chk_enquiries_services_json" CHECK(json_valid("__new_enquiries"."services_json") = 1 AND json_type("__new_enquiries"."services_json") = 'array' AND (("__new_enquiries"."source_channel" IN ('contact_page', 'contact_quick') AND json_array_length("__new_enquiries"."services_json") >= 0) OR json_array_length("__new_enquiries"."services_json") >= 1)),
	CONSTRAINT "chk_enquiries_desc_len" CHECK("__new_enquiries"."project_description" IS NULL OR (length("__new_enquiries"."project_description") >= 15 AND length("__new_enquiries"."project_description") <= 4000)),
	CONSTRAINT "chk_enquiries_budget_len" CHECK(length("__new_enquiries"."budget_range") BETWEEN 2 AND 120),
	CONSTRAINT "chk_enquiries_timeline_len" CHECK(length("__new_enquiries"."timeline") BETWEEN 2 AND 80),
	CONSTRAINT "chk_enquiries_lawful_basis" CHECK("__new_enquiries"."lawful_basis" IN ('consent', 'pre_contractual_request', 'legitimate_interest')),
	CONSTRAINT "chk_enquiries_notice_ack" CHECK("__new_enquiries"."enquiry_notice_acknowledged" IN (0, 1)),
	CONSTRAINT "chk_enquiries_processing_consent" CHECK("__new_enquiries"."processing_consent" IN (0, 1)),
	CONSTRAINT "chk_enquiries_marketing_consent" CHECK("__new_enquiries"."marketing_consent" IN (0, 1)),
	CONSTRAINT "chk_enquiries_privacy_ver_len" CHECK(length("__new_enquiries"."privacy_notice_version") BETWEEN 1 AND 40),
	CONSTRAINT "chk_enquiries_consent_recorded_utc" CHECK("__new_enquiries"."consent_recorded_at" IS NULL OR "__new_enquiries"."consent_recorded_at" GLOB '????-??-??T??:??:??*Z'),
	CONSTRAINT "chk_enquiries_status" CHECK("__new_enquiries"."status" IN ('new', 'reviewing', 'contacted', 'archived', 'spam')),
	CONSTRAINT "chk_enquiries_internal_notes_len" CHECK("__new_enquiries"."internal_notes" IS NULL OR length("__new_enquiries"."internal_notes") <= 4000),
	CONSTRAINT "chk_enquiries_ip_hash_len" CHECK("__new_enquiries"."ip_hash" IS NULL OR length("__new_enquiries"."ip_hash") = 64),
	CONSTRAINT "chk_enquiries_notification_status" CHECK("__new_enquiries"."notification_status" IN ('pending', 'sent', 'failed', 'skipped')),
	CONSTRAINT "chk_enquiries_version_pos" CHECK("__new_enquiries"."version" >= 1),
	CONSTRAINT "chk_enquiries_retention_utc" CHECK("__new_enquiries"."retention_until" IS NULL OR "__new_enquiries"."retention_until" GLOB '????-??-??T??:??:??*Z'),
	CONSTRAINT "chk_enquiries_deletion_utc" CHECK("__new_enquiries"."deletion_requested_at" IS NULL OR "__new_enquiries"."deletion_requested_at" GLOB '????-??-??T??:??:??*Z'),
	CONSTRAINT "chk_enquiries_legal_hold" CHECK("__new_enquiries"."legal_hold" IN (0, 1)),
	CONSTRAINT "chk_enquiries_created_utc" CHECK("__new_enquiries"."created_at" GLOB '????-??-??T??:??:??*Z'),
	CONSTRAINT "chk_enquiries_updated_utc" CHECK("__new_enquiries"."updated_at" GLOB '????-??-??T??:??:??*Z')
);
--> statement-breakpoint
INSERT INTO `__new_enquiries`("id", "reference_code", "source_channel", "full_name", "email", "phone", "company_name", "services_json", "project_description", "budget_range", "timeline", "lawful_basis", "enquiry_notice_acknowledged", "processing_consent", "marketing_consent", "privacy_notice_version", "consent_recorded_at", "status", "internal_notes", "ip_hash", "notification_status", "version", "retention_until", "deletion_requested_at", "legal_hold", "created_at", "updated_at") SELECT "id", "reference_code", "source_channel", "full_name", "email", "phone", "company_name", "services_json", "project_description", "budget_range", "timeline", "lawful_basis", "enquiry_notice_acknowledged", CASE WHEN "lawful_basis" = 'consent' AND "enquiry_notice_acknowledged" = 1 THEN 1 ELSE 0 END, "marketing_consent", "privacy_notice_version", "consent_recorded_at", "status", "internal_notes", "ip_hash", "notification_status", 1, "retention_until", "deletion_requested_at", "legal_hold", "created_at", "updated_at" FROM `enquiries`;--> statement-breakpoint
DROP TABLE `enquiries`;--> statement-breakpoint
ALTER TABLE `__new_enquiries` RENAME TO `enquiries`;--> statement-breakpoint
CREATE UNIQUE INDEX `uidx_enquiries_reference_code` ON `enquiries` (`reference_code`);--> statement-breakpoint
CREATE INDEX `idx_enquiries_status_created` ON `enquiries` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_enquiries_email` ON `enquiries` (`email`);--> statement-breakpoint
CREATE INDEX `idx_enquiries_retention_hold` ON `enquiries` (`legal_hold`,`retention_until`);--> statement-breakpoint
CREATE TABLE `__new_idempotency_keys` (
	`id` text PRIMARY KEY NOT NULL,
	`scoped_key` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`operation` text NOT NULL,
	`scope_hash` text NOT NULL,
	`request_fingerprint` text NOT NULL,
	`status` text NOT NULL,
	`reservation_token` text,
	`response_status` integer,
	`response_content_type` text,
	`response_ref` text,
	`response_body_json` text,
	`reserved_at` text NOT NULL,
	`completed_at` text,
	`expires_at` text NOT NULL,
	CONSTRAINT "chk_idempotency_key_len" CHECK(length("__new_idempotency_keys"."idempotency_key") BETWEEN 8 AND 64),
	CONSTRAINT "chk_idempotency_operation_len" CHECK(length("__new_idempotency_keys"."operation") BETWEEN 3 AND 120),
	CONSTRAINT "chk_idempotency_scope_len" CHECK(length("__new_idempotency_keys"."scope_hash") BETWEEN 6 AND 128),
	CONSTRAINT "chk_idempotency_fp_sha256" CHECK(length("__new_idempotency_keys"."request_fingerprint") = 64),
	CONSTRAINT "chk_idempotency_status" CHECK("__new_idempotency_keys"."status" IN ('in_progress', 'completed', 'failed')),
	CONSTRAINT "chk_idempotency_reservation_token_len" CHECK("__new_idempotency_keys"."reservation_token" IS NULL OR length("__new_idempotency_keys"."reservation_token") BETWEEN 16 AND 64),
	CONSTRAINT "chk_idempotency_response_status" CHECK("__new_idempotency_keys"."response_status" IS NULL OR ("__new_idempotency_keys"."response_status" BETWEEN 200 AND 599)),
	CONSTRAINT "chk_idempotency_response_body_len" CHECK("__new_idempotency_keys"."response_body_json" IS NULL OR length("__new_idempotency_keys"."response_body_json") <= 16384),
	CONSTRAINT "chk_idempotency_completed_consistency" CHECK("__new_idempotency_keys"."status" != 'completed' OR ("__new_idempotency_keys"."response_status" IS NOT NULL AND "__new_idempotency_keys"."completed_at" IS NOT NULL)),
	CONSTRAINT "chk_idempotency_reserved_utc" CHECK("__new_idempotency_keys"."reserved_at" GLOB '????-??-??T??:??:??*Z'),
	CONSTRAINT "chk_idempotency_completed_utc" CHECK("__new_idempotency_keys"."completed_at" IS NULL OR "__new_idempotency_keys"."completed_at" GLOB '????-??-??T??:??:??*Z'),
	CONSTRAINT "chk_idempotency_expires_utc" CHECK("__new_idempotency_keys"."expires_at" GLOB '????-??-??T??:??:??*Z')
);
--> statement-breakpoint
INSERT INTO `__new_idempotency_keys`("id", "scoped_key", "idempotency_key", "operation", "scope_hash", "request_fingerprint", "status", "reservation_token", "response_status", "response_content_type", "response_ref", "response_body_json", "reserved_at", "completed_at", "expires_at") SELECT "id", "scoped_key", "idempotency_key", "operation", "scope_hash", "request_fingerprint", "status", NULL, "response_status", "response_content_type", "response_ref", "response_body_json", "reserved_at", "completed_at", "expires_at" FROM `idempotency_keys`;--> statement-breakpoint
DROP TABLE `idempotency_keys`;--> statement-breakpoint
ALTER TABLE `__new_idempotency_keys` RENAME TO `idempotency_keys`;--> statement-breakpoint
CREATE UNIQUE INDEX `uidx_idempotency_scoped_key` ON `idempotency_keys` (`scoped_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `uidx_idempotency_scope_tuple` ON `idempotency_keys` (`operation`,`scope_hash`,`idempotency_key`);--> statement-breakpoint
CREATE INDEX `idx_idempotency_expires_at` ON `idempotency_keys` (`expires_at`);--> statement-breakpoint
CREATE TABLE `enquiry_notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`enquiry_id` text NOT NULL,
	`channel` text DEFAULT 'email_founder' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempt_count` integer DEFAULT 0 NOT NULL,
	`max_attempts` integer DEFAULT 3 NOT NULL,
	`next_retry_at` text,
	`provider_ref` text,
	`last_error_code` text,
	`dedupe_key` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`enquiry_id`) REFERENCES `enquiries`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "chk_enquiry_notifications_id_len" CHECK(length("enquiry_notifications"."id") BETWEEN 8 AND 64),
	CONSTRAINT "chk_enquiry_notifications_channel" CHECK("enquiry_notifications"."channel" IN ('email_founder', 'whatsapp_alert', 'webhook_internal')),
	CONSTRAINT "chk_enquiry_notifications_status" CHECK("enquiry_notifications"."status" IN ('pending', 'sent', 'failed', 'skipped')),
	CONSTRAINT "chk_enquiry_notifications_attempts" CHECK("enquiry_notifications"."attempt_count" BETWEEN 0 AND 10),
	CONSTRAINT "chk_enquiry_notifications_max_attempts" CHECK("enquiry_notifications"."max_attempts" BETWEEN 1 AND 10),
	CONSTRAINT "chk_enquiry_notifications_retry_utc" CHECK("enquiry_notifications"."next_retry_at" IS NULL OR "enquiry_notifications"."next_retry_at" GLOB '????-??-??T??:??:??*Z'),
	CONSTRAINT "chk_enquiry_notifications_provider_ref_len" CHECK("enquiry_notifications"."provider_ref" IS NULL OR length("enquiry_notifications"."provider_ref") <= 128),
	CONSTRAINT "chk_enquiry_notifications_error_code_len" CHECK("enquiry_notifications"."last_error_code" IS NULL OR length("enquiry_notifications"."last_error_code") <= 80),
	CONSTRAINT "chk_enquiry_notifications_dedupe_len" CHECK(length("enquiry_notifications"."dedupe_key") BETWEEN 8 AND 128),
	CONSTRAINT "chk_enquiry_notifications_created_utc" CHECK("enquiry_notifications"."created_at" GLOB '????-??-??T??:??:??*Z'),
	CONSTRAINT "chk_enquiry_notifications_updated_utc" CHECK("enquiry_notifications"."updated_at" GLOB '????-??-??T??:??:??*Z')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uidx_enquiry_notifications_dedupe_key` ON `enquiry_notifications` (`dedupe_key`);--> statement-breakpoint
CREATE INDEX `idx_enquiry_notifications_status_retry` ON `enquiry_notifications` (`status`,`next_retry_at`);--> statement-breakpoint
CREATE INDEX `idx_enquiry_notifications_enquiry_id` ON `enquiry_notifications` (`enquiry_id`);--> statement-breakpoint
PRAGMA foreign_keys=ON;