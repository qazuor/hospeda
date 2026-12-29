/**
 * Structured audit logging utility for security-sensitive operations.
 * Uses a dedicated AUDIT logger category for easy filtering and compliance.
 *
 * @module audit-logger
 */

import type { AuthSurface } from '@repo/config';
import type { AuditEventTypeValue } from '@repo/logger';
import { AuditEventType, LoggerColors, logger } from '@repo/logger';
import type { AuditLogType, CreateAuditLogEntry, McpActivityOutcome } from '@repo/schemas';
import * as Sentry from '@sentry/node';

export type { AuditEventTypeValue };
// Re-export so existing callers that import from this module are unaffected.
export { AuditEventType };

/** Dedicated AUDIT logger category */
const auditLogger = logger.registerCategory('AUDIT', 'AUDIT', {
    color: LoggerColors.RED
});

/** Base fields present in every audit entry */
interface BaseAuditEntry {
    readonly auditEvent: AuditEventTypeValue;
    readonly timestamp?: string;
}

interface AuthLoginFailedEntry extends BaseAuditEntry {
    readonly auditEvent: typeof AuditEventType.AUTH_LOGIN_FAILED;
    readonly email: string;
    readonly ip: string;
    /** App the request came through. Lands in the persisted `data` payload (HOS-3795). */
    readonly surface: AuthSurface;
    readonly reason: string;
    readonly attemptNumber: number;
    readonly locked: boolean;
}

interface AuthLoginSuccessEntry extends BaseAuditEntry {
    readonly auditEvent: typeof AuditEventType.AUTH_LOGIN_SUCCESS;
    readonly email: string;
    readonly ip: string;
    /** App the request came through. Lands in the persisted `data` payload (HOS-3795). */
    readonly surface: AuthSurface;
}

interface AuthLockoutEntry extends BaseAuditEntry {
    readonly auditEvent: typeof AuditEventType.AUTH_LOCKOUT;
    readonly email: string;
    readonly ip: string;
    /** App the request came through. Lands in the persisted `data` payload (HOS-3795). */
    readonly surface: AuthSurface;
    readonly attemptNumber: number;
    readonly retryAfter: number;
}

interface AuthPasswordChangedEntry extends BaseAuditEntry {
    readonly auditEvent: typeof AuditEventType.AUTH_PASSWORD_CHANGED;
    readonly actorId: string;
    /** Vetted client address; absent when the request does not carry one to trust. */
    readonly ip?: string;
    /** App the request came through. Lands in the persisted `data` payload (HOS-3795). */
    readonly surface?: AuthSurface;
    /** Other sessions of the account closed by the change, of both apps (HOS-4419). */
    readonly revokedCount: number;
}

interface AccessDeniedEntry extends BaseAuditEntry {
    readonly auditEvent: typeof AuditEventType.ACCESS_DENIED;
    readonly actorId: string;
    readonly actorRole: string;
    readonly resource: string;
    readonly method: string;
    readonly statusCode: number;
    readonly reason: string;
    readonly requiredPermissions?: readonly string[];
}

interface BillingMutationEntry extends BaseAuditEntry {
    readonly auditEvent: typeof AuditEventType.BILLING_MUTATION;
    readonly actorId: string;
    readonly action: 'create' | 'update' | 'delete';
    readonly resourceType: string;
    readonly resourceId: string;
    /** Optional structured context captured verbatim in the `data` payload. */
    readonly metadata?: Record<string, unknown>;
}

interface BillingReadEntry extends BaseAuditEntry {
    readonly auditEvent: typeof AuditEventType.BILLING_READ;
    readonly actorId: string;
    readonly resourceType: string;
    readonly resourceId: string;
    readonly metadata: { readonly subjectId: string | null };
}

interface PermissionChangeEntry extends BaseAuditEntry {
    readonly auditEvent: typeof AuditEventType.PERMISSION_CHANGE;
    readonly actorId: string;
    readonly targetUserId: string;
    readonly changeType: 'role_assignment' | 'permission_grant' | 'permission_revoke';
    readonly oldValue: string;
    readonly newValue: string;
}

interface SessionSignoutEntry extends BaseAuditEntry {
    readonly auditEvent: typeof AuditEventType.SESSION_SIGNOUT;
    readonly actorId: string;
    readonly ip: string;
}

/**
 * Audit entry for PII-critical user admin mutations.
 *
 * Covers the full lifecycle of admin-driven user changes:
 * - create: admin creates a new user account
 * - soft_delete: admin soft-deletes a user (reversible)
 * - hard_delete: admin permanently deletes a user (irreversible)
 * - restore: admin restores a soft-deleted user
 * - mark_internal / unmark_internal: admin sets or clears the internal test
 *   account flag (HOS-3026)
 */
interface UserAdminMutationEntry extends BaseAuditEntry {
    readonly auditEvent: typeof AuditEventType.USER_ADMIN_MUTATION;
    /** ID of the admin performing the operation. */
    readonly actorId: string;
    /** ID of the user being created, deleted, or restored. */
    readonly targetUserId: string;
    /** Operation performed on the target user. */
    readonly operation:
        | 'create'
        | 'soft_delete'
        | 'hard_delete'
        | 'restore'
        | 'ban'
        | 'unban'
        | 'mark_internal'
        | 'unmark_internal';
}

/** Which rows a change of the integrations touched: identifiers only (HOS-3803). */
export interface IntegrationAuditTarget {
    readonly clientId?: string;
    /** The backfill script names its client by slug. */
    readonly clientSlug?: string;
    readonly deliveryIds?: readonly string[];
    /** With `clientId`, the range of a requeue: every delivery of the client in this state. */
    readonly deliveryStatus?: string;
}

/**
 * Audit entry for generic HTTP mutation requests. It never holds the request body: only
 * what was touched and the names of the fields sent (HOS-3803).
 *
 * Emitted by the integrations for a state-changing request that no more specific event
 * type covers. A change made from the panel is an `admin.mutation` instead.
 */
interface RouteMutationEntry extends BaseAuditEntry {
    readonly auditEvent: typeof AuditEventType.ROUTE_MUTATION;
    /** ID of the actor performing the mutation, or 'anonymous' for unauthenticated requests. */
    readonly actorId: string;
    /**
     * Every role the actor held, comma-joined, or 'guest' for unauthenticated
     * requests (HOS-296 — an account wears a SET of hats).
     */
    readonly actorRole: string;
    /** HTTP method of the request (POST, PUT, PATCH, DELETE). */
    readonly method: string;
    /** Route path of the request. */
    readonly path: string;
    /** HTTP status code of the response. */
    readonly statusCode: number;
    /** What the change touched. */
    readonly target?: IntegrationAuditTarget;
    /** Names of the fields of the request, never their values. */
    readonly fieldNames?: readonly string[];
    /**
     * The outcome of the mutation, when the route records one (for example the counts
     * of an integrations backfill, written when its background run ends).
     */
    readonly result?: unknown;
}

/**
 * Audit entry for one MCP tool call (HOS-2184). Built by `recordMcpToolCall`.
 * Top-level fields land in the persisted `data` payload; `resourceType` and
 * `resourceId` feed the `targetId` column.
 */
interface McpToolCallEntry extends BaseAuditEntry {
    readonly auditEvent: typeof AuditEventType.MCP_TOOL_CALL;
    /** Hospeda user the AI client acted for. */
    readonly actorId: string;
    /** OAuth `client_id` of the AI client. */
    readonly clientId: string;
    /** MCP tool name. */
    readonly tool: string;
    /**
     * Whether the tool writes. Rows persisted before reads were audited
     * (D-12 of HOS-2335) lack it; readers treat a missing value as `true`.
     */
    readonly isWrite: boolean;
    /** Entity type the call targeted, when it targets one. */
    readonly resourceType?: string;
    /** Entity id the call targeted, when it targets one. */
    readonly resourceId?: string;
    /** Result of the call. */
    readonly outcome: McpActivityOutcome;
    /** Error code when the outcome is `denied` or `error`. */
    readonly errorCode?: string;
    /** Length of the user content the call carried; never the content itself. */
    readonly contentLength?: number;
    /** Scalar extras the tool contributed (e.g. which step of a two-step tool). */
    readonly details?: Readonly<Record<string, string | number | boolean>>;
}

/**
 * Audit entry for an admin resolving a WhatsApp link review (HOS-2939 6.7).
 * `resourceType` + `resourceId` feed the `targetId` column. Never the number.
 */
interface WhatsappLinkReviewResolvedEntry extends BaseAuditEntry {
    readonly auditEvent: typeof AuditEventType.WHATSAPP_LINK_REVIEW_RESOLVED;
    /** Admin who resolved. */
    readonly actorId: string;
    /** Always `whatsapp_link_review_request`. */
    readonly resourceType: 'whatsapp_link_review_request';
    /** The request id. */
    readonly resourceId: string;
    /** REVOKED or REJECTED. */
    readonly outcome: 'REVOKED' | 'REJECTED';
    /** The link revoked, on REVOKED; null on REJECTED. */
    readonly linkId: string | null;
}

/**
 * Audit entry for a user disconnecting an AI client (HOS-2184 T-026).
 * `resourceType` + `resourceId` feed the `targetId` column as
 * `oauth_client:<clientId>`.
 */
interface McpConnectionRevokedEntry extends BaseAuditEntry {
    readonly auditEvent: typeof AuditEventType.MCP_CONNECTION_REVOKED;
    /** Hospeda user who revoked, always the owner of the connection. */
    readonly actorId: string;
    /** Always `oauth_client`. */
    readonly resourceType: 'oauth_client';
    /** OAuth `client_id` that was disconnected. */
    readonly resourceId: string;
    /**
     * Rows removed. The client name is deliberately not recorded: it is
     * client-supplied, untrusted text.
     */
    readonly removed: {
        readonly consents: number;
        readonly refreshTokens: number;
        readonly accessTokens: number;
    };
    /**
     * Why the connection was removed when it was not a direct disconnect.
     * `PASSWORD_RESET_REVIEW`: the user chose to disconnect the assistants that
     * predate their password reset.
     */
    readonly reason?: 'PASSWORD_RESET_REVIEW';
}

/** Discriminated union of all audit entry types */
export type AuditEntry =
    | AuthLoginFailedEntry
    | AuthLoginSuccessEntry
    | AuthLockoutEntry
    | AuthPasswordChangedEntry
    | AccessDeniedEntry
    | BillingMutationEntry
    | BillingReadEntry
    | PermissionChangeEntry
    | SessionSignoutEntry
    | UserAdminMutationEntry
    | RouteMutationEntry
    | McpToolCallEntry
    | McpConnectionRevokedEntry
    | WhatsappLinkReviewResolvedEntry;

/**
 * Audit event types that represent critical security events.
 * These are sent to Sentry at the 'warning' level to ensure elevated visibility.
 * All other audit events are sent at 'info' level.
 */
const CRITICAL_AUDIT_EVENTS = new Set<AuditEventTypeValue>([
    AuditEventType.AUTH_LOGIN_FAILED,
    AuditEventType.AUTH_LOCKOUT,
    AuditEventType.ACCESS_DENIED,
    AuditEventType.BILLING_MUTATION,
    AuditEventType.PERMISSION_CHANGE,
    AuditEventType.USER_ADMIN_MUTATION
]);

/**
 * Audit event types that belong to the SECURITY log family (auth-related).
 * Everything not in this set is classified as an AUDIT-family event
 * (admin actions). The classification drives the `logType` discriminator on the
 * persisted `audit_log_entries` row (SPEC-162), which in turn determines which
 * permission (AUDIT_LOG_VIEW vs SECURITY_LOG_VIEW) can read the entry back.
 */
const SECURITY_AUDIT_EVENTS = new Set<AuditEventTypeValue>([
    AuditEventType.AUTH_LOGIN_FAILED,
    AuditEventType.AUTH_LOGIN_SUCCESS,
    AuditEventType.AUTH_LOCKOUT,
    AuditEventType.AUTH_PASSWORD_CHANGED,
    AuditEventType.AUTH_OTHER_SESSIONS_REVOKED,
    AuditEventType.ACCESS_DENIED,
    AuditEventType.SESSION_SIGNOUT
]);

/**
 * Classifies an audit event into its log family.
 *
 * @param event - The audit event type.
 * @returns `'security'` for auth-related events, `'audit'` otherwise.
 */
export function classifyAuditLogType(event: AuditEventTypeValue): AuditLogType {
    return SECURITY_AUDIT_EVENTS.has(event) ? 'security' : 'audit';
}

/**
 * Persister callback used to make audit/security events queryable (SPEC-162).
 *
 * Injected once at API startup via {@link registerAuditLogPersister}. Decoupled
 * by design so this leaf utility never imports `@repo/db` / `@repo/service-core`
 * (which would invert the dependency graph and complicate unit testing). The
 * persister itself MUST be non-throwing / fire-and-forget — `auditLog` calls it
 * synchronously inside its try/catch but does not await it.
 */
export type AuditLogPersister = (record: CreateAuditLogEntry) => void;

let auditLogPersister: AuditLogPersister | undefined;

/**
 * Registers the persister that stores audit/security events into the queryable
 * store. Call once at server startup, AFTER the database has been initialized.
 *
 * @param persister - The persister callback (fire-and-forget).
 */
export function registerAuditLogPersister(persister: AuditLogPersister): void {
    auditLogPersister = persister;
}

/**
 * Test-only helper: clears the registered persister so each test starts clean.
 */
export function __resetAuditLogPersisterForTests(): void {
    auditLogPersister = undefined;
}

/** Reads a string-ish field off the raw entry, returning undefined when absent. */
function readStr(entry: Record<string, unknown>, key: string): string | undefined {
    const value = entry[key];
    return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** Reads a number-ish field off the raw entry, returning undefined when absent. */
function readNum(entry: Record<string, unknown>, key: string): number | undefined {
    const value = entry[key];
    return typeof value === 'number' ? value : undefined;
}

/** Matches a canonical UUID (any version). */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Reads a UUID field off the raw entry. Returns undefined for non-UUID values
 * (e.g. the `'anonymous'` actor marker on unauthenticated route mutations) so
 * the value never violates the uuid column / schema; the original marker is
 * still preserved in the `data` payload and the `actorRole` column.
 */
function readUuid(entry: Record<string, unknown>, key: string): string | undefined {
    const value = readStr(entry, key);
    return value && UUID_RE.test(value) ? value : undefined;
}

/**
 * Resolves the `targetId` column from the heterogeneous entry shapes:
 * - login/lockout events → the `email` under attack
 * - permission/user-admin mutations → `targetUserId`
 * - billing mutations → `resourceType:resourceId`
 *
 * @param entry - The raw audit entry as a record.
 * @returns The target identifier, or undefined when none applies.
 */
function resolveTargetId(entry: Record<string, unknown>): string | undefined {
    const targetUserId = readStr(entry, 'targetUserId');
    if (targetUserId) return targetUserId;
    const resourceId = readStr(entry, 'resourceId');
    if (resourceId) {
        const resourceType = readStr(entry, 'resourceType');
        return resourceType ? `${resourceType}:${resourceId}` : resourceId;
    }
    return readStr(entry, 'email');
}

/**
 * Builds a short, human-readable summary for the persisted `message` column.
 * The full structured payload is preserved in `data`, so this stays terse.
 *
 * @param entry - The raw audit entry as a record.
 * @returns A one-line summary string.
 */
function buildSummary(entry: Record<string, unknown>): string {
    const event = String(entry.auditEvent);
    const subject = readStr(entry, 'email') ?? resolveTargetId(entry) ?? readStr(entry, 'actorId');
    const ip = readStr(entry, 'ip');
    const method = readStr(entry, 'method');
    const path = readStr(entry, 'path') ?? readStr(entry, 'resource');
    const parts = [event];
    if (method && path) parts.push(`${method} ${path}`);
    if (subject) parts.push(subject);
    if (ip) parts.push(`from ${ip}`);
    return parts.join(' ');
}

/**
 * Maps a scrubbed audit entry to the persister's create input (SPEC-162).
 * Flat columns are extracted from the (non-sensitive) entry fields for indexing
 * and filtering; the full scrubbed payload is stored under `data`.
 *
 * @param entry - The raw audit entry (already timestamped).
 * @param scrubbed - The redacted payload to store under `data`.
 * @param isCritical - Whether the event is in {@link CRITICAL_AUDIT_EVENTS}.
 * @returns The create input for the audit log persister.
 */
export function buildPersistedAuditRecord(
    entry: AuditEntry & { timestamp?: string },
    scrubbed: Record<string, unknown>,
    isCritical: boolean
): CreateAuditLogEntry {
    // TYPE-WORKAROUND: AuditEntry is a discriminated union; flatten to an index
    // signature so the field extractors can pluck heterogeneous optional keys.
    const raw = entry as unknown as Record<string, unknown>;
    return {
        logType: classifyAuditLogType(entry.auditEvent),
        eventType: entry.auditEvent,
        severity: isCritical ? 'critical' : 'info',
        actorId: readUuid(raw, 'actorId'),
        actorRole: readStr(raw, 'actorRole'),
        targetId: resolveTargetId(raw),
        ip: readStr(raw, 'ip'),
        method: readStr(raw, 'method'),
        path: readStr(raw, 'path') ?? readStr(raw, 'resource'),
        statusCode: readNum(raw, 'statusCode'),
        message: buildSummary(raw),
        data: scrubbed,
        loggedAt: new Date(entry.timestamp ?? new Date().toISOString())
    };
}

/** Regex pattern matching sensitive field names that must be redacted */
const SENSITIVE_PATTERNS =
    /password|token|secret|session_id|cookie|authorization|credential|creditcard|credit_card|ssn|apikey|api_key|privatekey|private_key|accesskey|access_key/i;

/**
 * Fields kept only in the security record (`audit_log_entries`), never in the general log or
 * in Sentry (HOS-3795).
 */
const RECORD_ONLY_PATTERNS = /^ip$|ip_?address|email/i;

/** Maximum recursion depth to prevent stack overflow on deeply nested objects */
const MAX_SCRUB_DEPTH = 10;

/** Sentinel string used to replace sensitive values */
const REDACTED = '[REDACTED]';

/**
 * Recursively scrub sensitive field values from an object or array.
 *
 * Traverses the input structure up to `MAX_SCRUB_DEPTH` levels deep and
 * replaces any value whose key matches `pattern` with the
 * `[REDACTED]` sentinel. Cycle detection via `WeakSet` prevents infinite
 * loops on circular references. Primitives and `null` are returned as-is.
 *
 * @param value - The value to scrub (object, array, or primitive).
 * @param seen  - WeakSet tracking already-visited objects to detect cycles.
 * @param depth - Current recursion depth; stops at `MAX_SCRUB_DEPTH`.
 * @param pattern - The key names to redact; `SENSITIVE_PATTERNS` by default.
 * @returns A new structure with sensitive values replaced by `[REDACTED]`.
 *
 * @example
 * ```ts
 * scrubSensitiveData({ user: { password: 'abc', name: 'Alice' } })
 * // => { user: { password: '[REDACTED]', name: 'Alice' } }
 * ```
 */
function scrubSensitiveData(
    value: unknown,
    seen: WeakSet<object> = new WeakSet(),
    depth = 0,
    pattern: RegExp = SENSITIVE_PATTERNS
): unknown {
    // Hard stop at maximum depth to prevent stack overflow
    if (depth >= MAX_SCRUB_DEPTH) {
        return value;
    }

    // Primitives and null pass through unchanged
    if (value === null || typeof value !== 'object') {
        return value;
    }

    // Cycle detection: return a placeholder if we have already visited this object
    if (seen.has(value)) {
        return '[Circular]';
    }
    seen.add(value);

    if (Array.isArray(value)) {
        const result = value.map((item) => scrubSensitiveData(item, seen, depth + 1, pattern));
        seen.delete(value);
        return result;
    }

    const record = value as Record<string, unknown>;
    const scrubbed: Record<string, unknown> = {};

    for (const key of Object.keys(record)) {
        if (pattern.test(key)) {
            scrubbed[key] = REDACTED;
        } else {
            scrubbed[key] = scrubSensitiveData(record[key], seen, depth + 1, pattern);
        }
    }

    seen.delete(value);
    return scrubbed;
}

/**
 * Write a structured audit log entry.
 * Timestamp is auto-generated if not provided.
 * Sensitive fields are automatically redacted. The email and IP reach only the persisted
 * security record; the general log and the Sentry breadcrumb get them redacted.
 *
 * This function is intentionally non-throwing: any internal error is caught
 * and reported via console.error as a last-resort fallback. This ensures that
 * a logging failure never interrupts a security-sensitive request path.
 */
export function auditLog(entry: AuditEntry): void {
    try {
        const fullEntry = {
            ...entry,
            timestamp: entry.timestamp ?? new Date().toISOString()
        };
        const scrubbed = scrubSensitiveData(fullEntry) as Record<string, unknown>;
        const operational = scrubSensitiveData(
            scrubbed,
            new WeakSet(),
            0,
            RECORD_ONLY_PATTERNS
        ) as Record<string, unknown>;
        auditLogger.info(operational, `AUDIT:${entry.auditEvent}`);

        // Send audit breadcrumb to Sentry for request-level tracing.
        // Critical security events use 'warning' level for elevated visibility
        // in Sentry dashboards; normal events use 'info'.
        const isCritical = CRITICAL_AUDIT_EVENTS.has(entry.auditEvent);
        Sentry.addBreadcrumb({
            category: 'audit',
            message: `AUDIT:${entry.auditEvent}`,
            level: isCritical ? 'warning' : 'info',
            data: operational,
            timestamp: new Date(fullEntry.timestamp as string).getTime() / 1000
        });

        // Persist the event to the queryable store so it is readable from the
        // admin audit/security log viewers (SPEC-162). Fire-and-forget: the
        // persister is responsible for swallowing its own async failures, and
        // building the record here is guarded by the surrounding try/catch so a
        // mapping error never breaks the logging call site.
        if (auditLogPersister) {
            auditLogPersister(buildPersistedAuditRecord(fullEntry, scrubbed, isCritical));
        }
    } catch (error) {
        // Last-resort fallback: use console.error so that a broken audit logger
        // never silently swallows the failure or propagates into the caller.
        console.error('[audit-logger] Failed to write audit log entry', {
            auditEvent: entry.auditEvent,
            error
        });
    }
}
