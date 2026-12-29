/**
 * Shared audit event type definitions for structured audit logging.
 *
 * These types are shared across all apps in the monorepo so that consumers
 * (e.g. the admin dashboard) can reference audit event type constants without
 * creating a dependency on the API app.
 *
 * @module logger/audit-types
 */

/**
 * Audit event type constants.
 * Each event type corresponds to a specific security-sensitive operation.
 *
 * @example
 * ```ts
 * import { AuditEventType } from '@repo/logger';
 *
 * auditLog({
 *   auditEvent: AuditEventType.AUTH_LOGIN_SUCCESS,
 *   email: 'user@example.com',
 *   ip: '127.0.0.1',
 * });
 * ```
 */
export const AuditEventType = {
    AUTH_LOGIN_FAILED: 'auth.login.failed',
    AUTH_LOGIN_SUCCESS: 'auth.login.success',
    AUTH_LOCKOUT: 'auth.lockout',
    AUTH_PASSWORD_CHANGED: 'auth.password.changed',
    AUTH_OTHER_SESSIONS_REVOKED: 'auth.other_sessions.revoked',
    ACCESS_DENIED: 'access.denied',
    BILLING_MUTATION: 'billing.mutation',
    BILLING_READ: 'billing.read',
    PERMISSION_CHANGE: 'permission.change',
    SESSION_SIGNOUT: 'session.signout',
    USER_ADMIN_MUTATION: 'user.admin.mutation',
    /**
     * Generic audit event for HTTP mutation requests (POST, PUT, PATCH, DELETE).
     * Emitted by the audit middleware for any state-changing route that is not
     * already covered by a more specific audit event type.
     */
    ROUTE_MUTATION: 'route.mutation',
    /**
     * One change made from the admin panel, recorded by the admin route factory for every
     * route that modifies (HOS-3792): who, entity, action, id, field names and result.
     * Not `ROUTE_MUTATION`, which the integrations use and which has another retention.
     */
    ADMIN_MUTATION: 'admin.mutation',
    /**
     * One MCP tool call made by an AI client on behalf of a user (HOS-2184).
     * Carries the OAuth client, the tool name, the target and the outcome.
     */
    MCP_TOOL_CALL: 'mcp.tool.call',
    /**
     * A user disconnected an AI client (OAuth consent + refresh tokens deleted)
     * from their account panel (HOS-2184 T-026).
     */
    MCP_CONNECTION_REVOKED: 'mcp.connection.revoked',
    /**
     * An admin resolved a WhatsApp link review request (HOS-2939): revoked the
     * number's active link or rejected the request. Ids only, never the number.
     */
    WHATSAPP_LINK_REVIEW_RESOLVED: 'whatsapp.link_review.resolved'
} as const;

/**
 * Union of all possible audit event type string values.
 */
export type AuditEventTypeValue = (typeof AuditEventType)[keyof typeof AuditEventType];
