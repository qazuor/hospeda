/**
 * What an admin route does, read from its method and its pattern (HOS-3792).
 *
 * @module middlewares/admin-mutation-audit.identity
 */

const ADMIN_PREFIX = /^\/api\/v1\/admin(?=\/|$)/;

const ACTION_BY_METHOD: Readonly<Record<string, string>> = {
    POST: 'create',
    PUT: 'update',
    PATCH: 'update',
    DELETE: 'delete'
};

/** Width of the `entity` and `action` columns. */
const MAX_LENGTH = 80;

/** What the audit register says an admin change touched and did. */
export interface AdminAuditIdentity {
    readonly entity: string;
    readonly action: string;
}

const isFixed = (segment: string): boolean => !/^[:{*]/.test(segment);

/**
 * Derives the entity and the action of an admin route.
 *
 * - entity: the first fixed segment after `/api/v1/admin/`;
 * - action: the last fixed segment when a parameter comes before it
 *   (`/users/:id/restore` is `restore`), otherwise `create`, `update` or `delete` from the
 *   method.
 *
 * @param input.method - HTTP method.
 * @param input.routePath - Pattern of the mounted route, never the real address.
 * @returns The identity.
 *
 * @example
 * deriveAdminAuditIdentity({ method: 'PATCH', routePath: '/api/v1/admin/events/:id' });
 * // { entity: 'events', action: 'update' }
 */
export const deriveAdminAuditIdentity = ({
    method,
    routePath
}: {
    readonly method: string;
    readonly routePath: string;
}): AdminAuditIdentity => {
    const segments = routePath.replace(ADMIN_PREFIX, '').split('/').filter(Boolean);
    const last = segments.map(isFixed).lastIndexOf(true);
    const followsParam = segments.slice(0, Math.max(last, 0)).some((segment) => !isFixed(segment));
    const verb = method.toUpperCase();
    const action = (followsParam && segments[last]) || ACTION_BY_METHOD[verb] || verb.toLowerCase();
    return {
        entity: (segments.find(isFixed) ?? 'unknown').slice(0, MAX_LENGTH),
        action: action.slice(0, MAX_LENGTH)
    };
};
