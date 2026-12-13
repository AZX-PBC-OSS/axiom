/**
 * The SQLite shape the offline store owns, and the connection settings it states on every
 * connection it transacts on.
 *
 * Migrations are strictly append-only: a later release adds a migration and raises
 * `SCHEMA_VERSION`, never rewrites the DDL an earlier version already ran. A database whose
 * `user_version` is newer than `SCHEMA_VERSION` is refused rather than opened, because a newer
 * build may have written a column this one would silently ignore.
 */

/** The schema version this build writes. */
export const SCHEMA_VERSION = 2;

/** How long a connection waits for another writer's lock before SQLite reports the database busy. */
export const BUSY_TIMEOUT_MS = 5000;

/** The durability and referential integrity settings applied on every connection and transaction. */
export const DURABILITY_PRAGMAS: string = 'PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;';

/**
 * The settings an exclusive transaction's own connection needs.
 *
 * `expo-sqlite` runs an exclusive transaction on a connection it opens for that transaction alone,
 * so nothing applied to the store's connection reaches it. The same lock-wait and durability
 * settings are stated again where the transaction's work actually runs.
 */
export const TRANSACTION_PRAGMAS: string = `PRAGMA busy_timeout = ${String(BUSY_TIMEOUT_MS)}; ${DURABILITY_PRAGMAS}`;

/**
 * The DDL for version 1, in one batch so a first open is atomic.
 *
 * `artifact` and `dataset` are `WITHOUT ROWID`: both are only ever read by their composite
 * primary key, so a hidden rowid would add a column nothing uses. Documents are stored as
 * canonical restricted JSON, which is the text the pinned digest covers.
 */
export const MIGRATION_1: string = `
  CREATE TABLE IF NOT EXISTS artifact (
    artifact_id TEXT NOT NULL,
    artifact_version INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    document TEXT NOT NULL,
    PRIMARY KEY (artifact_id, artifact_version)
  ) WITHOUT ROWID;

  CREATE TABLE IF NOT EXISTS dataset (
    table_id TEXT NOT NULL,
    table_version INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    document TEXT NOT NULL,
    PRIMARY KEY (table_id, table_version)
  ) WITHOUT ROWID;

  CREATE TABLE IF NOT EXISTS draft (
    draft_id TEXT PRIMARY KEY,
    schema_id TEXT NOT NULL,
    schema_version INTEGER NOT NULL,
    values_json TEXT NOT NULL,
    row_keys_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS report (
    report_id TEXT PRIMARY KEY,
    schema_id TEXT NOT NULL,
    schema_version INTEGER NOT NULL,
    report_hash TEXT NOT NULL,
    report_json TEXT NOT NULL,
    sealed_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS submission_queue (
    submission_id TEXT PRIMARY KEY,
    schema_id TEXT NOT NULL,
    schema_version INTEGER NOT NULL,
    artifact_sha256 TEXT NOT NULL,
    report_id TEXT NOT NULL,
    report_hash TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('queued', 'claimed', 'sent')),
    queued_at TEXT NOT NULL,
    claimed_at TEXT,
    claimed_by TEXT,
    claim_token TEXT UNIQUE,
    sent_at TEXT
  );

  CREATE INDEX IF NOT EXISTS submission_queue_pending
    ON submission_queue (status, queued_at, submission_id);
`;

/**
 * Version 2 records the queuing principal authority on `submission_queue`.
 *
 * Rows written under version 1 had no recorded principal, and there is no honest value to
 * backfill: the column stays `NULL` for pre-v2 rows. A host flushing a claimed row whose
 * `principal` is absent must refuse to adopt the ambient session rather than assume it.
 */
export const MIGRATION_2: string = `
  ALTER TABLE submission_queue ADD COLUMN principal TEXT;
`;
