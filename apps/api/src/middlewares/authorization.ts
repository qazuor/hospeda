/**
 * Authorization Middleware
 * Provides three-tier authorization for API routes:
 * - public: No authentication required (guests allowed)
 * - protected: Authentication required (no guests)
 * - admin: Admin-level permissions required
 */

import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import { type Actor, PartnerService } from '@repo/service-core';
import type { EmailUnverifiedAllowedOperation } from '@repo/verticals';
import { resolvePersonStateStep } from '@repo/verticals';
import type { MiddlewareHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AuthorizationConfig } from '../types/authorization';
import { getActorFromContext, isGuestActor } from '../utils/actor';
import { AuditEventType, auditLog } from '../utils/audit-logger';
import { apiLogger } from '../utils/logger';
import { createErrorResponse } from '../utils/response-helpers';
import { describeRouteGate } from './route-gate-descriptor';
import { stripStaffBypassPermissions } from './step2-staff-bypass';

/**
 * Permissions that grant admin-level access
 * Having any of these permissions allows access to admin routes
 */
const ADMIN_ACCESS_PERMISSIONS: PermissionEnum[] = [
    PermissionEnum.ACCESS_PANEL_ADMIN,
    PermissionEnum.ACCESS_API_ADMIN
];

/**
 * Resolve the real Partner ownership link only when it changes CHANGE_EMAIL's
 * step-2 decision. V5 permits that operation only without a Partner link; the
 * link is partners.owner_user_id, read through PartnerService.getOwn (no SQL
 * here). PARTNER_OWNER is not a link and G6 forbids deciding by role. Lookup
 * failures fail closed (Coord-242).
 */
async function resolvePartnerLinkForStep2(args: {
    actor: Actor;
    operation: EmailUnverifiedAllowedOperation | undefined;
}): Promise<boolean | undefined> {
    if (args.actor.emailVerified !== false || args.operation !== 'CHANGE_EMAIL') {
        return undefined;
    }

    try {
        const result = await new PartnerService({ logger: apiLogger }).getOwn(args.actor);
        if (result.error) {
            throw new HTTPException(503, { message: 'Service temporarily unavailable' });
        }
        return result.data.partner !== null;
    } catch {
        throw new HTTPException(503, { message: 'Service temporarily unavailable' });
    }
}

/**
 * Check if actor has any of the specified permissions
 */
const hasAnyPermission = (actor: Actor, permissions: PermissionEnum[]): boolean => {
    if (!actor.permissions || !Array.isArray(actor.permissions)) {
        return false;
    }
    return permissions.some((permission) => actor.permissions.includes(permission));
};

/**
 * Check if actor has all of the specified permissions
 */
const hasAllPermissions = (actor: Actor, permissions: PermissionEnum[]): boolean => {
    if (!actor.permissions || !Array.isArray(actor.permissions)) {
        return false;
    }
    return permissions.every((permission) => actor.permissions.includes(permission));
};

/**
 * Evaluates a route's whole permission gate: the AND list plus the OR-groups.
 *
 * `requiredPermissions` is every-of; each `anyOfPermissions` group is some-of,
 * and the groups are ANDed with each other and with the AND list. Empty groups
 * are skipped — an empty some-of can never be satisfied, and failing a route
 * closed over a config typo is worse than ignoring it (HOS-1077).
 *
 * @param actor - The actor being authorized.
 * @param requiredPermissions - Permissions the actor must hold ALL of.
 * @param anyOfPermissions - Groups the actor must hold at least one member of, each.
 * @returns `true` when every clause is satisfied.
 */
const passesPermissionGate = (
    actor: Actor,
    requiredPermissions: PermissionEnum[] | undefined,
    anyOfPermissions: readonly (readonly PermissionEnum[])[] | undefined
): boolean => {
    if (
        requiredPermissions &&
        requiredPermissions.length > 0 &&
        !hasAllPermissions(actor, requiredPermissions)
    ) {
        return false;
    }
    for (const group of anyOfPermissions ?? []) {
        if (group.length > 0 && !hasAnyPermission(actor, [...group])) {
            return false;
        }
    }
    return true;
};

/**
 * Flattens a route's permission gate into the list the audit log records.
 *
 * The audit trail must name what was demanded, not just that something was.
 * An OR-group is written as `a|b` so a reader can tell "needed both" from
 * "needed either" without consulting the route (HOS-1077).
 *
 * @param requiredPermissions - The AND list.
 * @param anyOfPermissions - The OR-groups.
 * @returns One string per clause.
 */
const describePermissionGate = (
    requiredPermissions: PermissionEnum[] | undefined,
    anyOfPermissions: readonly (readonly PermissionEnum[])[] | undefined
): string[] => [
    ...(requiredPermissions ?? []).map(String),
    ...(anyOfPermissions ?? []).filter((group) => group.length > 0).map((group) => group.join('|'))
];

/**
 * Whether a route declares any permission gate at all beyond its tier.
 *
 * @param requiredPermissions - The AND list.
 * @param anyOfPermissions - The OR-groups.
 * @returns `true` when at least one clause is declared.
 */
const hasPermissionGate = (
    requiredPermissions: PermissionEnum[] | undefined,
    anyOfPermissions: readonly (readonly PermissionEnum[])[] | undefined
): boolean =>
    (requiredPermissions !== undefined && requiredPermissions.length > 0) ||
    (anyOfPermissions ?? []).some((group) => group.length > 0);

/**
 * Check if actor has admin-level access.
 * Access is granted solely based on permissions, never by role bypass.
 */
const hasAdminAccess = (actor: Actor): boolean => {
    return hasAnyPermission(actor, ADMIN_ACCESS_PERMISSIONS);
};

/**
 * Creates an authorization middleware based on the specified configuration
 *
 * @param config - Authorization configuration
 * @returns Middleware handler that enforces authorization rules
 *
 * @example
 * // Public route - allows anyone
 * app.use('/api/v1/public/*', authorizationMiddleware({ level: 'public' }));
 *
 * @example
 * // Protected route - requires authentication
 * app.use('/api/v1/protected/*', authorizationMiddleware({ level: 'protected' }));
 *
 * @example
 * // Admin route - requires admin permissions
 * app.use('/api/v1/admin/*', authorizationMiddleware({ level: 'admin' }));
 *
 * @example
 * // Admin route with specific permissions
 * app.use('/api/v1/admin/users/*', authorizationMiddleware({
 *   level: 'admin',
 *   requiredPermissions: [PermissionEnum.USER_UPDATE]
 * }));
 */
export const authorizationMiddleware = (config: AuthorizationConfig): MiddlewareHandler => {
    const middleware: MiddlewareHandler = async (c, next) => {
        const actor = getActorFromContext(c);
        const {
            level,
            requiredPermissions,
            anyOfPermissions,
            emailUnverifiedOperation,
            unauthorizedMessage,
            forbiddenMessage
        } = config;

        // Store authorization level in context for downstream use
        c.set('authorizationLevel', level);

        // Reject system actors early: they must never reach HTTP endpoints
        if (actor._isSystemActor) {
            apiLogger.warn(`System actor rejected from HTTP context: actorId=${actor.id}`);
            auditLog({
                auditEvent: AuditEventType.ACCESS_DENIED,
                actorId: actor.id,
                actorRole: actor.roles.join(','),
                resource: c.req.path,
                method: c.req.method,
                statusCode: 403,
                reason: 'system_actor_rejected'
            });
            throw new HTTPException(403, { message: 'System actors cannot access HTTP endpoints' });
        }

        apiLogger.debug(
            `Authorization check: level=${level}, actorId=${actor.id}, roles=${actor.roles.join(',')}, isGuest=${isGuestActor(actor)}`
        );

        // PUBLIC level: Allow everyone (guests and authenticated users)
        if (level === 'public') {
            await next();
            return;
        }

        // PROTECTED level: Require authentication (no guests)
        if (level === 'protected') {
            if (isGuestActor(actor)) {
                apiLogger.warn('Unauthorized access attempt to protected route by guest actor');
                auditLog({
                    auditEvent: AuditEventType.ACCESS_DENIED,
                    actorId: 'anonymous',
                    actorRole: 'guest',
                    resource: c.req.path,
                    method: c.req.method,
                    statusCode: 401,
                    reason: 'authentication_required'
                });
                throw new HTTPException(401, {
                    message: unauthorizedMessage || 'Authentication required'
                });
            }

            // HOS-354 §6.7: an operator prepares an account its customer has not claimed, so its
            // email is not verified yet. `actAsGuard` already refused what may not happen there.
            const preparing = c.get('actAs')?.unclaimed === true;
            const personState = resolvePersonStateStep({
                emailVerified: preparing ? true : actor.emailVerified,
                operation: emailUnverifiedOperation,
                hasPartnerLink: await resolvePartnerLinkForStep2({
                    actor,
                    operation: emailUnverifiedOperation
                })
            });
            if (!personState.allowed) {
                apiLogger.warn('Email verification required for protected route');
                auditLog({
                    auditEvent: AuditEventType.ACCESS_DENIED,
                    actorId: actor.id,
                    actorRole: actor.roles.join(','),
                    resource: c.req.path,
                    method: c.req.method,
                    statusCode: 403,
                    reason: 'email_not_verified'
                });
                return createErrorResponse(
                    {
                        code: ServiceErrorCode.EMAIL_NOT_VERIFIED,
                        message: 'Email verification required'
                    },
                    c,
                    403
                );
            }

            // AC:1692:5 removes staff bypasses only after step 2 admits the request.
            // Do this before the permission gate so a staff gate gives the same answer
            // as an actor without that permission.
            const gatedActor =
                actor.emailVerified === false && emailUnverifiedOperation !== undefined
                    ? stripStaffBypassPermissions({ actor }).actor
                    : actor;
            if (gatedActor !== actor) c.set('actor', gatedActor);

            // If specific permissions are required, check them
            if (hasPermissionGate(requiredPermissions, anyOfPermissions)) {
                if (!passesPermissionGate(gatedActor, requiredPermissions, anyOfPermissions)) {
                    apiLogger.warn(
                        `Forbidden: Actor ${actor.id} lacks required permissions for protected route`
                    );
                    auditLog({
                        auditEvent: AuditEventType.ACCESS_DENIED,
                        actorId: actor.id,
                        actorRole: actor.roles.join(','),
                        resource: c.req.path,
                        method: c.req.method,
                        statusCode: 403,
                        reason: 'insufficient_permissions',
                        requiredPermissions: describePermissionGate(
                            requiredPermissions,
                            anyOfPermissions
                        )
                    });
                    throw new HTTPException(403, {
                        message: forbiddenMessage || 'Insufficient permissions'
                    });
                }
            }

            await next();
            return;
        }

        // ADMIN level: Require authentication AND admin access
        if (level === 'admin') {
            // First check authentication
            if (isGuestActor(actor)) {
                apiLogger.warn('Unauthorized access attempt to admin route by guest actor');
                auditLog({
                    auditEvent: AuditEventType.ACCESS_DENIED,
                    actorId: 'anonymous',
                    actorRole: 'guest',
                    resource: c.req.path,
                    method: c.req.method,
                    statusCode: 401,
                    reason: 'authentication_required'
                });
                throw new HTTPException(401, {
                    message: unauthorizedMessage || 'Authentication required'
                });
            }

            const personState = resolvePersonStateStep({ emailVerified: actor.emailVerified });
            if (!personState.allowed) {
                apiLogger.warn('Email verification required for admin route');
                auditLog({
                    auditEvent: AuditEventType.ACCESS_DENIED,
                    actorId: actor.id,
                    actorRole: actor.roles.join(','),
                    resource: c.req.path,
                    method: c.req.method,
                    statusCode: 403,
                    reason: 'email_not_verified'
                });
                return createErrorResponse(
                    {
                        code: ServiceErrorCode.EMAIL_NOT_VERIFIED,
                        message: 'Email verification required'
                    },
                    c,
                    403
                );
            }

            // Then check admin access
            if (!hasAdminAccess(actor)) {
                apiLogger.warn(`Forbidden: Actor ${actor.id} lacks admin access`);
                auditLog({
                    auditEvent: AuditEventType.ACCESS_DENIED,
                    actorId: actor.id,
                    actorRole: actor.roles.join(','),
                    resource: c.req.path,
                    method: c.req.method,
                    statusCode: 403,
                    reason: 'admin_access_required',
                    requiredPermissions: ADMIN_ACCESS_PERMISSIONS.map(String)
                });
                throw new HTTPException(403, {
                    message: forbiddenMessage || 'Admin access required'
                });
            }

            // If additional specific permissions are required, check them
            if (hasPermissionGate(requiredPermissions, anyOfPermissions)) {
                if (!passesPermissionGate(actor, requiredPermissions, anyOfPermissions)) {
                    apiLogger.warn(`Forbidden: Actor ${actor.id} lacks required admin permissions`);
                    auditLog({
                        auditEvent: AuditEventType.ACCESS_DENIED,
                        actorId: actor.id,
                        actorRole: actor.roles.join(','),
                        resource: c.req.path,
                        method: c.req.method,
                        statusCode: 403,
                        reason: 'insufficient_permissions',
                        requiredPermissions: describePermissionGate(
                            requiredPermissions,
                            anyOfPermissions
                        )
                    });
                    throw new HTTPException(403, {
                        message: forbiddenMessage || 'Insufficient admin permissions'
                    });
                }
            }

            await next();
            return;
        }

        // Unknown authorization level - fail safe
        apiLogger.error(`Unknown authorization level: ${level}`);
        throw new HTTPException(500, {
            message: 'Internal server error: Invalid authorization configuration'
        });
    };

    // HOS-1908: make the declaration readable from the mounted app, so a static
    // guard can verify every route declares its own gate.
    return describeRouteGate({
        handler: middleware,
        descriptor: {
            level: config.level,
            requiredPermissions: config.requiredPermissions ?? [],
            anyOfPermissions: config.anyOfPermissions ?? []
        }
    });
};

/**
 * Pre-configured authorization middleware for public routes
 */
export const publicAuthMiddleware = (): MiddlewareHandler => {
    return authorizationMiddleware({ level: 'public' });
};

/**
 * Pre-configured authorization middleware for protected routes
 */
export const protectedAuthMiddleware = (
    requiredPermissions?: PermissionEnum[],
    anyOfPermissions?: readonly (readonly PermissionEnum[])[],
    emailUnverifiedOperation?: EmailUnverifiedAllowedOperation
): MiddlewareHandler => {
    return authorizationMiddleware({
        level: 'protected',
        requiredPermissions,
        anyOfPermissions,
        emailUnverifiedOperation
    });
};

/**
 * Pre-configured authorization middleware for admin routes
 */
export const adminAuthMiddleware = (
    requiredPermissions?: PermissionEnum[],
    anyOfPermissions?: readonly (readonly PermissionEnum[])[]
): MiddlewareHandler => {
    return authorizationMiddleware({
        level: 'admin',
        requiredPermissions,
        anyOfPermissions
    });
};
