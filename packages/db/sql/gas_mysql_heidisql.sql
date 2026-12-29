-- ============================================================================
-- GANG ATTENDANCE SYSTEM (GAS) - MySQL / MariaDB Schema for HeidiSQL
-- Generated automatically from packages/db/prisma/schema.prisma
-- Cara import di HeidiSQL:
--   1. Buka koneksi MySQL/MariaDB (Laragon/XAMPP 127.0.0.1:3306)
--   2. Menu File -> Load SQL file -> pilih file ini -> tekan F9 (Execute)
--   3. Jalankan "pnpm db:seed" untuk mengisi role, permission, & akun superadmin
-- ============================================================================

CREATE DATABASE IF NOT EXISTS `gas_attendance`
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE `gas_attendance`;

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- CreateTable
CREATE TABLE `users` (
    `id` CHAR(36) NOT NULL,
    `username` VARCHAR(64) NOT NULL,
    `email` VARCHAR(255) NOT NULL,
    `password_hash` TEXT NOT NULL,
    `display_name` VARCHAR(120) NOT NULL,
    `status` ENUM('ACTIVE', 'LOCKED', 'DISABLED') NOT NULL DEFAULT 'ACTIVE',
    `totp_secret_enc` TEXT NULL,
    `totp_enabled` BOOLEAN NOT NULL DEFAULT false,
    `failed_login_attempts` INTEGER NOT NULL DEFAULT 0,
    `locked_until` DATETIME(3) NULL,
    `password_reset_token` VARCHAR(128) NULL,
    `password_reset_expiry` DATETIME(3) NULL,
    `linked_player_id` CHAR(36) NULL,
    `last_login_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `users_username_key`(`username`),
    UNIQUE INDEX `users_email_key`(`email`),
    UNIQUE INDEX `users_password_reset_token_key`(`password_reset_token`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `roles` (
    `id` CHAR(36) NOT NULL,
    `code` VARCHAR(48) NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `hierarchy_level` INTEGER NOT NULL,
    `is_system` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `roles_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `permissions` (
    `id` CHAR(36) NOT NULL,
    `code` VARCHAR(80) NOT NULL,
    `module` VARCHAR(48) NOT NULL,
    `description` TEXT NOT NULL,

    UNIQUE INDEX `permissions_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `role_permissions` (
    `role_id` CHAR(36) NOT NULL,
    `permission_id` CHAR(36) NOT NULL,

    PRIMARY KEY (`role_id`, `permission_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `user_roles` (
    `id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `role_id` CHAR(36) NOT NULL,
    `gang_id` CHAR(36) NULL,
    `assigned_by` CHAR(36) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `user_roles_user_id_idx`(`user_id`),
    INDEX `user_roles_gang_id_idx`(`gang_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `user_sessions` (
    `id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `refresh_token_hash` VARCHAR(128) NOT NULL,
    `user_agent` TEXT NULL,
    `ip_address` VARCHAR(45) NULL,
    `expires_at` DATETIME(3) NOT NULL,
    `revoked_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `user_sessions_refresh_token_hash_key`(`refresh_token_hash`),
    INDEX `user_sessions_user_id_idx`(`user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `servers` (
    `id` CHAR(36) NOT NULL,
    `server_slug` VARCHAR(64) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `framework` VARCHAR(32) NOT NULL DEFAULT 'qbox',
    `status` ENUM('ACTIVE', 'INACTIVE', 'MAINTENANCE') NOT NULL DEFAULT 'ACTIVE',
    `config_version` INTEGER NOT NULL DEFAULT 1,
    `heartbeat_interval_sec` INTEGER NOT NULL DEFAULT 60,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `servers_server_slug_key`(`server_slug`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `server_api_keys` (
    `id` CHAR(36) NOT NULL,
    `server_id` CHAR(36) NOT NULL,
    `key_id` VARCHAR(24) NOT NULL,
    `secret_hash` VARCHAR(128) NOT NULL,
    `secret_enc` TEXT NOT NULL,
    `label` VARCHAR(80) NOT NULL DEFAULT 'Primary Key',
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `expires_at` DATETIME(3) NULL,
    `revoked_at` DATETIME(3) NULL,
    `revoked_by` CHAR(36) NULL,
    `last_used_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `server_api_keys_key_id_key`(`key_id`),
    INDEX `server_api_keys_server_id_is_active_idx`(`server_id`, `is_active`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bridge_instances` (
    `id` CHAR(36) NOT NULL,
    `server_id` CHAR(36) NOT NULL,
    `bridge_version` VARCHAR(32) NOT NULL,
    `qbox_version` VARCHAR(32) NULL,
    `status` ENUM('ONLINE', 'DEGRADED', 'OFFLINE') NOT NULL DEFAULT 'OFFLINE',
    `applied_config_version` INTEGER NOT NULL DEFAULT 0,
    `online_player_count` INTEGER NOT NULL DEFAULT 0,
    `queue_depth` INTEGER NOT NULL DEFAULT 0,
    `last_heartbeat_at` DATETIME(3) NULL,
    `last_sync_at` DATETIME(3) NULL,
    `last_ip` VARCHAR(45) NULL,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `bridge_instances_server_id_key`(`server_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `players` (
    `id` CHAR(36) NOT NULL,
    `server_id` CHAR(36) NOT NULL,
    `citizen_id` VARCHAR(64) NOT NULL,
    `primary_license` VARCHAR(128) NULL,
    `character_name` VARCHAR(150) NOT NULL,
    `first_name` VARCHAR(75) NULL,
    `last_name` VARCHAR(75) NULL,
    `current_gang_id` CHAR(36) NULL,
    `current_grade_level` INTEGER NULL,
    `current_grade_name` VARCHAR(80) NULL,
    `is_online` BOOLEAN NOT NULL DEFAULT false,
    `first_seen_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `last_seen_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `players_server_id_current_gang_id_idx`(`server_id`, `current_gang_id`),
    INDEX `players_server_id_is_online_idx`(`server_id`, `is_online`),
    INDEX `players_primary_license_idx`(`primary_license`),
    UNIQUE INDEX `players_server_id_citizen_id_key`(`server_id`, `citizen_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `player_identifiers` (
    `id` CHAR(36) NOT NULL,
    `player_id` CHAR(36) NOT NULL,
    `server_id` CHAR(36) NOT NULL,
    `identifier_type` ENUM('STEAM_HEX', 'LICENSE', 'LICENSE2', 'DISCORD_ID', 'FIVEM_ID', 'CITIZEN_ID') NOT NULL,
    `identifier_value` VARCHAR(128) NULL,
    `last_seen_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `player_identifiers_server_id_identifier_type_identifier_valu_idx`(`server_id`, `identifier_type`, `identifier_value`),
    UNIQUE INDEX `player_identifiers_player_id_identifier_type_key`(`player_id`, `identifier_type`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `gangs` (
    `id` CHAR(36) NOT NULL,
    `server_id` CHAR(36) NOT NULL,
    `gang_key` VARCHAR(64) NOT NULL,
    `label` VARCHAR(120) NOT NULL,
    `color_hex` VARCHAR(7) NULL,
    `monitoring_enabled` BOOLEAN NOT NULL DEFAULT true,
    `discord_role_id` VARCHAR(32) NULL,
    `discord_channel_id` VARCHAR(32) NULL,
    `discord_roster_message_id` VARCHAR(32) NULL,
    `is_archived` BOOLEAN NOT NULL DEFAULT false,
    `archived_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `gangs_server_id_monitoring_enabled_is_archived_idx`(`server_id`, `monitoring_enabled`, `is_archived`),
    UNIQUE INDEX `gangs_server_id_gang_key_key`(`server_id`, `gang_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `gang_grades` (
    `id` CHAR(36) NOT NULL,
    `gang_id` CHAR(36) NOT NULL,
    `grade_level` INTEGER NOT NULL,
    `grade_name` VARCHAR(80) NOT NULL,
    `is_leadership` BOOLEAN NOT NULL DEFAULT false,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `gang_grades_gang_id_grade_level_key`(`gang_id`, `grade_level`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `gang_memberships` (
    `id` CHAR(36) NOT NULL,
    `server_id` CHAR(36) NOT NULL,
    `player_id` CHAR(36) NOT NULL,
    `gang_id` CHAR(36) NOT NULL,
    `grade_level` INTEGER NOT NULL DEFAULT 0,
    `grade_name` VARCHAR(80) NOT NULL DEFAULT 'Member',
    `joined_at` DATETIME(3) NOT NULL,
    `left_at` DATETIME(3) NULL,
    `is_current` BOOLEAN NOT NULL DEFAULT true,
    `current_key` CHAR(36) NULL,
    `leave_reason` VARCHAR(48) NULL,

    UNIQUE INDEX `gang_memberships_current_key_key`(`current_key`),
    INDEX `gang_memberships_gang_id_is_current_idx`(`gang_id`, `is_current`),
    INDEX `gang_memberships_player_id_joined_at_idx`(`player_id`, `joined_at` DESC),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sessions` (
    `id` CHAR(36) NOT NULL,
    `server_id` CHAR(36) NOT NULL,
    `player_id` CHAR(36) NOT NULL,
    `gang_id` CHAR(36) NOT NULL,
    `membership_id` CHAR(36) NULL,
    `grade_level` INTEGER NOT NULL DEFAULT 0,
    `grade_name` VARCHAR(80) NOT NULL DEFAULT 'Member',
    `primary_identifier` VARCHAR(128) NULL,
    `login_at` DATETIME(3) NOT NULL,
    `last_heartbeat_at` DATETIME(3) NOT NULL,
    `logout_at` DATETIME(3) NULL,
    `duration_sec` INTEGER NOT NULL DEFAULT 0,
    `status` ENUM('ACTIVE', 'CLOSED', 'INTERRUPTED', 'RECOVERED', 'INVALID') NOT NULL DEFAULT 'ACTIVE',
    `active_key` VARCHAR(80) NULL,
    `close_reason` VARCHAR(64) NULL,
    `bridge_version` VARCHAR(32) NOT NULL DEFAULT '1.0.0',
    `last_seq` BIGINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `sessions_active_key_key`(`active_key`),
    INDEX `sessions_gang_id_login_at_idx`(`gang_id`, `login_at` DESC),
    INDEX `sessions_player_id_login_at_idx`(`player_id`, `login_at` DESC),
    INDEX `sessions_server_id_status_last_heartbeat_at_idx`(`server_id`, `status`, `last_heartbeat_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `session_events` (
    `id` CHAR(36) NOT NULL,
    `server_id` CHAR(36) NOT NULL,
    `session_id` CHAR(36) NULL,
    `player_id` CHAR(36) NULL,
    `event_type` ENUM('SESSION_START', 'HEARTBEAT', 'CHECKPOINT', 'GANG_SWITCH', 'GRADE_CHANGE', 'SESSION_CLOSE', 'RECOVERY_CLOSE', 'ADMIN_INVALIDATE') NOT NULL,
    `idempotency_key` VARCHAR(128) NOT NULL,
    `event_at` DATETIME(3) NOT NULL,
    `received_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `sequence_no` BIGINT NULL,
    `payload` JSON NOT NULL,

    INDEX `session_events_session_id_event_at_idx`(`session_id`, `event_at`),
    UNIQUE INDEX `session_events_server_id_idempotency_key_key`(`server_id`, `idempotency_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `session_daily_segments` (
    `id` CHAR(36) NOT NULL,
    `session_id` CHAR(36) NOT NULL,
    `server_id` CHAR(36) NOT NULL,
    `player_id` CHAR(36) NOT NULL,
    `gang_id` CHAR(36) NOT NULL,
    `attendance_date` DATE NOT NULL,
    `segment_start_at` DATETIME(3) NOT NULL,
    `segment_end_at` DATETIME(3) NOT NULL,
    `duration_sec` INTEGER NOT NULL DEFAULT 0,

    INDEX `session_daily_segments_gang_id_attendance_date_idx`(`gang_id`, `attendance_date`),
    INDEX `session_daily_segments_player_id_attendance_date_idx`(`player_id`, `attendance_date`),
    UNIQUE INDEX `session_daily_segments_session_id_attendance_date_key`(`session_id`, `attendance_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `attendance_rules` (
    `id` CHAR(36) NOT NULL,
    `server_id` CHAR(36) NOT NULL,
    `gang_id` CHAR(36) NULL,
    `scope_key` VARCHAR(64) NOT NULL,
    `min_daily_minutes` INTEGER NOT NULL DEFAULT 30,
    `weekly_target_minutes` INTEGER NOT NULL DEFAULT 600,
    `monthly_target_minutes` INTEGER NOT NULL DEFAULT 72000,
    `required_days_per_week` INTEGER NOT NULL DEFAULT 5,
    `active_weekdays` JSON NOT NULL,
    `inactivity_warning_days` INTEGER NOT NULL DEFAULT 3,
    `inactivity_inactive_days` INTEGER NOT NULL DEFAULT 7,
    `inactivity_critical_days` INTEGER NOT NULL DEFAULT 14,
    `updated_by` CHAR(36) NULL,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `attendance_rules_gang_id_key`(`gang_id`),
    UNIQUE INDEX `attendance_rules_server_id_scope_key_key`(`server_id`, `scope_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `attendance_exemptions` (
    `id` CHAR(36) NOT NULL,
    `server_id` CHAR(36) NOT NULL,
    `player_id` CHAR(36) NOT NULL,
    `gang_id` CHAR(36) NOT NULL,
    `start_date` DATE NOT NULL,
    `end_date` DATE NOT NULL,
    `reason` TEXT NOT NULL,
    `status` ENUM('PENDING', 'APPROVED', 'REJECTED', 'REVOKED') NOT NULL DEFAULT 'APPROVED',
    `requested_by` CHAR(36) NOT NULL,
    `approved_by` CHAR(36) NULL,
    `review_note` TEXT NULL,
    `reviewed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `attendance_exemptions_player_id_status_start_date_end_date_idx`(`player_id`, `status`, `start_date`, `end_date`),
    INDEX `attendance_exemptions_gang_id_status_idx`(`gang_id`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `attendance_daily` (
    `id` CHAR(36) NOT NULL,
    `server_id` CHAR(36) NOT NULL,
    `player_id` CHAR(36) NOT NULL,
    `gang_id` CHAR(36) NOT NULL,
    `attendance_date` DATE NOT NULL,
    `total_playtime_sec` INTEGER NOT NULL DEFAULT 0,
    `session_count` INTEGER NOT NULL DEFAULT 0,
    `min_required_sec` INTEGER NOT NULL DEFAULT 1800,
    `status` ENUM('PRESENT', 'PARTIAL', 'ABSENT', 'EXEMPT') NOT NULL DEFAULT 'ABSENT',
    `exemption_id` CHAR(36) NULL,
    `first_login_at` DATETIME(3) NULL,
    `last_seen_at` DATETIME(3) NULL,
    `computed_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `attendance_daily_gang_id_attendance_date_status_idx`(`gang_id`, `attendance_date`, `status`),
    INDEX `attendance_daily_server_id_attendance_date_idx`(`server_id`, `attendance_date`),
    UNIQUE INDEX `attendance_daily_player_id_gang_id_attendance_date_key`(`player_id`, `gang_id`, `attendance_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `attendance_summaries` (
    `id` CHAR(36) NOT NULL,
    `server_id` CHAR(36) NOT NULL,
    `gang_id` CHAR(36) NULL,
    `scope_key` VARCHAR(64) NOT NULL,
    `period_type` ENUM('DAILY', 'WEEKLY', 'MONTHLY') NOT NULL,
    `period_start` DATE NOT NULL,
    `period_end` DATE NOT NULL,
    `registered_members` INTEGER NOT NULL DEFAULT 0,
    `present_members` INTEGER NOT NULL DEFAULT 0,
    `absent_members` INTEGER NOT NULL DEFAULT 0,
    `exempt_members` INTEGER NOT NULL DEFAULT 0,
    `total_playtime_sec` BIGINT NOT NULL DEFAULT 0,
    `avg_playtime_sec` INTEGER NOT NULL DEFAULT 0,
    `attendance_rate` DECIMAL(5, 2) NOT NULL DEFAULT 0.00,
    `total_sessions` INTEGER NOT NULL DEFAULT 0,
    `metrics_json` JSON NOT NULL,
    `computed_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `attendance_summaries_server_id_period_type_period_start_idx`(`server_id`, `period_type`, `period_start`),
    UNIQUE INDEX `attendance_summaries_server_id_scope_key_period_type_period__key`(`server_id`, `scope_key`, `period_type`, `period_start`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `discord_accounts` (
    `id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `discord_user_id` VARCHAR(32) NOT NULL,
    `discord_username` VARCHAR(100) NOT NULL,
    `discord_avatar_hash` VARCHAR(128) NULL,
    `verified_via` VARCHAR(32) NOT NULL DEFAULT 'OAUTH2',
    `linked_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `discord_accounts_user_id_key`(`user_id`),
    UNIQUE INDEX `discord_accounts_discord_user_id_key`(`discord_user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `discord_link_tokens` (
    `id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `state_token_hash` VARCHAR(128) NOT NULL,
    `expires_at` DATETIME(3) NOT NULL,
    `used_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `discord_link_tokens_state_token_hash_key`(`state_token_hash`),
    INDEX `discord_link_tokens_user_id_idx`(`user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `notification_settings` (
    `id` CHAR(36) NOT NULL,
    `server_id` CHAR(36) NOT NULL,
    `gang_id` CHAR(36) NULL,
    `scope_key` VARCHAR(64) NOT NULL,
    `category` ENUM('PLAYER_LOGIN', 'PLAYER_LOGOUT', 'GANG_CHANGE', 'GANG_MEMBER_ADDED', 'GANG_MEMBER_REMOVED', 'DAILY_REPORT', 'WEEKLY_REPORT', 'MONTHLY_REPORT', 'INACTIVE_ALERT', 'BRIDGE_OFFLINE', 'BRIDGE_RECONNECTED', 'API_ERROR') NOT NULL,
    `discord_channel_id` VARCHAR(32) NOT NULL,
    `is_enabled` BOOLEAN NOT NULL DEFAULT true,
    `batch_interval_sec` INTEGER NOT NULL DEFAULT 0,
    `mention_role_id` VARCHAR(32) NULL,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `notification_settings_server_id_scope_key_category_key`(`server_id`, `scope_key`, `category`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `notification_outbox` (
    `id` CHAR(36) NOT NULL,
    `server_id` CHAR(36) NOT NULL,
    `gang_id` CHAR(36) NULL,
    `category` ENUM('PLAYER_LOGIN', 'PLAYER_LOGOUT', 'GANG_CHANGE', 'GANG_MEMBER_ADDED', 'GANG_MEMBER_REMOVED', 'DAILY_REPORT', 'WEEKLY_REPORT', 'MONTHLY_REPORT', 'INACTIVE_ALERT', 'BRIDGE_OFFLINE', 'BRIDGE_RECONNECTED', 'API_ERROR') NOT NULL,
    `discord_channel_id` VARCHAR(32) NOT NULL,
    `mention_role_id` VARCHAR(32) NULL,
    `title` VARCHAR(200) NOT NULL,
    `payload_json` JSON NOT NULL,
    `status` ENUM('PENDING', 'SENT', 'FAILED') NOT NULL DEFAULT 'PENDING',
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `last_error` TEXT NULL,
    `sent_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `notification_outbox_status_created_at_idx`(`status`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `report_jobs` (
    `id` CHAR(36) NOT NULL,
    `server_id` CHAR(36) NOT NULL,
    `requested_by` CHAR(36) NOT NULL,
    `report_type` VARCHAR(64) NOT NULL,
    `format` ENUM('PDF', 'XLSX', 'CSV') NOT NULL,
    `filters_json` JSON NOT NULL,
    `status` ENUM('QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED') NOT NULL DEFAULT 'QUEUED',
    `file_path` TEXT NULL,
    `file_size_bytes` BIGINT NULL,
    `error_message` TEXT NULL,
    `expires_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `completed_at` DATETIME(3) NULL,

    INDEX `report_jobs_requested_by_created_at_idx`(`requested_by`, `created_at` DESC),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `audit_logs` (
    `id` CHAR(36) NOT NULL,
    `actor_user_id` CHAR(36) NULL,
    `actor_type` VARCHAR(32) NOT NULL DEFAULT 'USER',
    `action` VARCHAR(96) NOT NULL,
    `target_type` VARCHAR(64) NOT NULL,
    `target_id` VARCHAR(128) NOT NULL,
    `previous_value` JSON NULL,
    `new_value` JSON NULL,
    `reason` TEXT NULL,
    `ip_address` VARCHAR(45) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `audit_logs_created_at_idx`(`created_at` DESC),
    INDEX `audit_logs_target_type_target_id_created_at_idx`(`target_type`, `target_id`, `created_at` DESC),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `system_settings` (
    `key` VARCHAR(96) NOT NULL,
    `value_json` JSON NOT NULL,
    `description` TEXT NOT NULL,
    `updated_by` CHAR(36) NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `users` ADD CONSTRAINT `users_linked_player_id_fkey` FOREIGN KEY (`linked_player_id`) REFERENCES `players`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `role_permissions` ADD CONSTRAINT `role_permissions_role_id_fkey` FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `role_permissions` ADD CONSTRAINT `role_permissions_permission_id_fkey` FOREIGN KEY (`permission_id`) REFERENCES `permissions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_roles` ADD CONSTRAINT `user_roles_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_roles` ADD CONSTRAINT `user_roles_role_id_fkey` FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_roles` ADD CONSTRAINT `user_roles_gang_id_fkey` FOREIGN KEY (`gang_id`) REFERENCES `gangs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_roles` ADD CONSTRAINT `user_roles_assigned_by_fkey` FOREIGN KEY (`assigned_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_sessions` ADD CONSTRAINT `user_sessions_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `server_api_keys` ADD CONSTRAINT `server_api_keys_server_id_fkey` FOREIGN KEY (`server_id`) REFERENCES `servers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `server_api_keys` ADD CONSTRAINT `server_api_keys_revoked_by_fkey` FOREIGN KEY (`revoked_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `bridge_instances` ADD CONSTRAINT `bridge_instances_server_id_fkey` FOREIGN KEY (`server_id`) REFERENCES `servers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `players` ADD CONSTRAINT `players_server_id_fkey` FOREIGN KEY (`server_id`) REFERENCES `servers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `players` ADD CONSTRAINT `players_current_gang_id_fkey` FOREIGN KEY (`current_gang_id`) REFERENCES `gangs`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `player_identifiers` ADD CONSTRAINT `player_identifiers_player_id_fkey` FOREIGN KEY (`player_id`) REFERENCES `players`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `player_identifiers` ADD CONSTRAINT `player_identifiers_server_id_fkey` FOREIGN KEY (`server_id`) REFERENCES `servers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `gangs` ADD CONSTRAINT `gangs_server_id_fkey` FOREIGN KEY (`server_id`) REFERENCES `servers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `gang_grades` ADD CONSTRAINT `gang_grades_gang_id_fkey` FOREIGN KEY (`gang_id`) REFERENCES `gangs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `gang_memberships` ADD CONSTRAINT `gang_memberships_server_id_fkey` FOREIGN KEY (`server_id`) REFERENCES `servers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `gang_memberships` ADD CONSTRAINT `gang_memberships_player_id_fkey` FOREIGN KEY (`player_id`) REFERENCES `players`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `gang_memberships` ADD CONSTRAINT `gang_memberships_gang_id_fkey` FOREIGN KEY (`gang_id`) REFERENCES `gangs`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sessions` ADD CONSTRAINT `sessions_server_id_fkey` FOREIGN KEY (`server_id`) REFERENCES `servers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sessions` ADD CONSTRAINT `sessions_player_id_fkey` FOREIGN KEY (`player_id`) REFERENCES `players`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sessions` ADD CONSTRAINT `sessions_gang_id_fkey` FOREIGN KEY (`gang_id`) REFERENCES `gangs`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sessions` ADD CONSTRAINT `sessions_membership_id_fkey` FOREIGN KEY (`membership_id`) REFERENCES `gang_memberships`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `session_events` ADD CONSTRAINT `session_events_server_id_fkey` FOREIGN KEY (`server_id`) REFERENCES `servers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `session_events` ADD CONSTRAINT `session_events_session_id_fkey` FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `session_events` ADD CONSTRAINT `session_events_player_id_fkey` FOREIGN KEY (`player_id`) REFERENCES `players`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `session_daily_segments` ADD CONSTRAINT `session_daily_segments_session_id_fkey` FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `session_daily_segments` ADD CONSTRAINT `session_daily_segments_server_id_fkey` FOREIGN KEY (`server_id`) REFERENCES `servers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `session_daily_segments` ADD CONSTRAINT `session_daily_segments_player_id_fkey` FOREIGN KEY (`player_id`) REFERENCES `players`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `session_daily_segments` ADD CONSTRAINT `session_daily_segments_gang_id_fkey` FOREIGN KEY (`gang_id`) REFERENCES `gangs`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `attendance_rules` ADD CONSTRAINT `attendance_rules_server_id_fkey` FOREIGN KEY (`server_id`) REFERENCES `servers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `attendance_rules` ADD CONSTRAINT `attendance_rules_gang_id_fkey` FOREIGN KEY (`gang_id`) REFERENCES `gangs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `attendance_rules` ADD CONSTRAINT `attendance_rules_updated_by_fkey` FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `attendance_exemptions` ADD CONSTRAINT `attendance_exemptions_server_id_fkey` FOREIGN KEY (`server_id`) REFERENCES `servers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `attendance_exemptions` ADD CONSTRAINT `attendance_exemptions_player_id_fkey` FOREIGN KEY (`player_id`) REFERENCES `players`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `attendance_exemptions` ADD CONSTRAINT `attendance_exemptions_gang_id_fkey` FOREIGN KEY (`gang_id`) REFERENCES `gangs`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `attendance_exemptions` ADD CONSTRAINT `attendance_exemptions_requested_by_fkey` FOREIGN KEY (`requested_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `attendance_exemptions` ADD CONSTRAINT `attendance_exemptions_approved_by_fkey` FOREIGN KEY (`approved_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `attendance_daily` ADD CONSTRAINT `attendance_daily_server_id_fkey` FOREIGN KEY (`server_id`) REFERENCES `servers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `attendance_daily` ADD CONSTRAINT `attendance_daily_player_id_fkey` FOREIGN KEY (`player_id`) REFERENCES `players`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `attendance_daily` ADD CONSTRAINT `attendance_daily_gang_id_fkey` FOREIGN KEY (`gang_id`) REFERENCES `gangs`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `attendance_daily` ADD CONSTRAINT `attendance_daily_exemption_id_fkey` FOREIGN KEY (`exemption_id`) REFERENCES `attendance_exemptions`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `attendance_summaries` ADD CONSTRAINT `attendance_summaries_server_id_fkey` FOREIGN KEY (`server_id`) REFERENCES `servers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `attendance_summaries` ADD CONSTRAINT `attendance_summaries_gang_id_fkey` FOREIGN KEY (`gang_id`) REFERENCES `gangs`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `discord_accounts` ADD CONSTRAINT `discord_accounts_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `discord_link_tokens` ADD CONSTRAINT `discord_link_tokens_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `notification_settings` ADD CONSTRAINT `notification_settings_server_id_fkey` FOREIGN KEY (`server_id`) REFERENCES `servers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `notification_settings` ADD CONSTRAINT `notification_settings_gang_id_fkey` FOREIGN KEY (`gang_id`) REFERENCES `gangs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `notification_outbox` ADD CONSTRAINT `notification_outbox_server_id_fkey` FOREIGN KEY (`server_id`) REFERENCES `servers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `report_jobs` ADD CONSTRAINT `report_jobs_server_id_fkey` FOREIGN KEY (`server_id`) REFERENCES `servers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `report_jobs` ADD CONSTRAINT `report_jobs_requested_by_fkey` FOREIGN KEY (`requested_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `audit_logs` ADD CONSTRAINT `audit_logs_actor_user_id_fkey` FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `system_settings` ADD CONSTRAINT `system_settings_updated_by_fkey` FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;


SET FOREIGN_KEY_CHECKS = 1;
