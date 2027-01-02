/**
 * @file route-manifest.ts
 * @description Test-only route manifest built from the REAL mounted app (HOS-2807 T-6.1).
 *
 * The source of truth is the gate descriptor the authorization middleware attaches to
 * itself (`src/middlewares/route-gate-descriptor.ts`, HOS-1908). Every route factory
 * registers that middleware with `app.on(method, path, gate)`, so the descriptor is
 * readable from `app.routes` without parsing source files. This helper walks the app
 * the same way `test/static-guards/route-own-gate-declaration.guard.test.ts` does:
 * for every terminal `(method, path)` it asks the router which handlers run before the
 * terminal one and keeps the gates among them.
 *
 * What this cannot see:
 * - a gate written inline in a handler (`if (isGuestActor(actor)) throw 401`): such a
 *   route has `gates: []` here, and the table test decides by status alone;
 * - a permission checked inside a service: the manifest only records the gate.
 *
 * TEST-ONLY. Never import from `src/`.
 *
 * @module test/helpers/route-manifest
 */

import type { PermissionEnum } from '@repo/schemas';
import type { Hono } from 'hono';
import { readAdminMutationAuditDescriptor } from '../../src/middlewares/admin-mutation-audit';
import { findAdminAuditExemption } from '../../src/middlewares/admin-mutation-audit.exemptions';
import {
    type AdminAuditIdentity,
    deriveAdminAuditIdentity
} from '../../src/middlewares/admin-mutation-audit.identity';
import { isPermissionPrecheck } from '../../src/middlewares/require-conversation-permission.middleware';
import {
    type RouteGateDescriptor,
    readRouteGateDescriptor
} from '../../src/middlewares/route-gate-descriptor';
import type { AuthorizationLevel } from '../../src/types/authorization';

/** Tier a route belongs to, from its URL prefix. `none` = outside the three tiers. */
export type RouteTier = AuthorizationLevel | 'none';

/**
 * How an admin route that modifies reaches the audit register (HOS-3786): `recorded` when
 * the middleware runs before its handler and writes the intent, `exempt` with its reason,
 * `before-permission` when it does but no permission check runs first, so anybody with a
 * session could fill the register, and `null` when nothing records it (or when the route is
 * not an admin change).
 */
export type RouteAudit = 'recorded' | 'before-permission' | { readonly exempt: string } | null;

/** One row of the manifest. */
export interface RouteManifestRow {
    /** `METHOD /path`, the row's identity. */
    readonly key: string;
    /** Upper-case HTTP method. */
    readonly method: string;
    /** Hono path, with `:param` placeholders. */
    readonly path: string;
    /** Tier from the URL prefix (`/api/v1/{public,protected,admin}/`). */
    readonly tier: RouteTier;
    /** Union of the AND-permissions every gate on the route declares. */
    readonly requiredPermissions: readonly PermissionEnum[];
    /** OR-groups every gate on the route declares. */
    readonly anyOfPermissions: readonly (readonly PermissionEnum[])[];
    /** Listing-access operation, when the route resolves one in its handler. */
    readonly listingAccessOperation?: string;
    /** Every gate that runs before the handler (own and router-level). */
    readonly gates: readonly RouteGateDescriptor[];
    /** Whether the audit register sees the route. */
    readonly audit: RouteAudit;
    /** Entity and action the register stores for a recorded route. */
    readonly auditIdentity?: AdminAuditIdentity;
}

/** Hono's `RouterRoute` shape as exposed on `app.routes`. */
interface MountedRoute {
    readonly method: string;
    readonly path: string;
    readonly handler: unknown;
}

/** Hono router match result: `[[[handler, route], params][], stash?]`. */
type MatchResult = readonly [readonly (readonly [readonly [unknown, MountedRoute], unknown])[]];

/** Value substituted for every path parameter when asking the router to match. */
export const SAMPLE_PATH_PARAM = '00000000-0000-4000-8000-000000000001';

/**
 * Replaces every `:param` (with or without a `{regex}`) and `*` in a Hono path.
 *
 * @param input.path - Hono path with placeholders.
 * @param input.param - Value to substitute for each parameter.
 * @returns A concrete URL path.
 */
export const fillPathParams = ({
    path,
    param = SAMPLE_PATH_PARAM
}: {
    readonly path: string;
    readonly param?: string;
}): string => path.replace(/:[A-Za-z0-9_]+(\{[^}]*\})?/g, param).replace(/\*/g, 'x');

/**
 * Tier of a path, from its URL prefix.
 *
 * @param input.path - Hono path.
 * @returns The tier, or `none` outside `/api/v1/{public,protected,admin}/`.
 */
export const tierOfPath = ({ path }: { readonly path: string }): RouteTier => {
    if (path.startsWith('/api/v1/public/')) return 'public';
    if (path.startsWith('/api/v1/protected/')) return 'protected';
    if (path.startsWith('/api/v1/admin/')) return 'admin';
    return 'none';
};

/**
 * Follows Hono's composed-handler wrapper (added when a sub-app with its own error
 * handler is mounted) back to the registered function.
 */
const unwrapHandler = (handler: unknown): unknown => {
    let current = handler;
    for (let depth = 0; depth < 5; depth++) {
        if (typeof current !== 'function') return current;
        const inner: unknown = Reflect.get(current, '__COMPOSED_HANDLER');
        if (inner === undefined) return current;
        current = inner;
    }
    return current;
};

/**
 * Builds the route manifest of a mounted app.
 *
 * One row per terminal `(method, path)` (Hono registers middleware as `ALL`; those are
 * not rows). Rows are sorted by path, then method, so the output is stable.
 *
 * @param input.app - The app returned by `initApp()`.
 * @returns `{ rows }`, the manifest.
 */
export const getRouteManifest = ({
    app
}: {
    readonly app: { readonly routes: Hono['routes'] };
}): { readonly rows: readonly RouteManifestRow[] } => {
    const routes = app.routes as unknown as readonly MountedRoute[];
    // TYPE-WORKAROUND: Hono exposes the router on the app instance but not in its public type.
    const router = (app as unknown as { router: { match: (m: string, p: string) => MatchResult } })
        .router;

    const lastIndexByKey = new Map<string, number>();
    routes.forEach((route, index) => {
        if (route.method !== 'ALL') lastIndexByKey.set(`${route.method} ${route.path}`, index);
    });
    const terminals = new Set<MountedRoute>(
        [...lastIndexByKey.values()].map((index) => routes[index] as MountedRoute)
    );

    const rows = [...lastIndexByKey.keys()].map((key): RouteManifestRow => {
        const separator = key.indexOf(' ');
        const method = key.slice(0, separator);
        const path = key.slice(separator + 1);
        const [matched] = router.match(method, fillPathParams({ path }));
        const gates: RouteGateDescriptor[] = [];
        const exemption = findAdminAuditExemption({ method, routePath: path });
        let audit: RouteAudit = null;
        let checked = false;
        let auditIdentity: AdminAuditIdentity | undefined;
        for (const [[handler, route]] of matched) {
            if (terminals.has(route)) break;
            const registered = unwrapHandler(handler);
            const gate = readRouteGateDescriptor({ handler: registered });
            if (gate) gates.push(gate);
            if (gate || isPermissionPrecheck({ handler: registered })) checked = true;
            const descriptor = readAdminMutationAuditDescriptor({ handler: registered });
            if (method !== 'GET' && descriptor?.recordsIntent) {
                audit ??= checked ? 'recorded' : 'before-permission';
                const derived = deriveAdminAuditIdentity({ method, routePath: path });
                auditIdentity ??= {
                    entity: descriptor.audit.entity ?? derived.entity,
                    action: descriptor.audit.action ?? derived.action
                };
            }
        }
        const requiredPermissions = [...new Set(gates.flatMap((g) => g.requiredPermissions))];
        const anyOfPermissions = gates.flatMap((g) => g.anyOfPermissions);
        const listingAccessOperation = gates.find(
            (g) => g.listingAccessOperation !== undefined
        )?.listingAccessOperation;
        return {
            key,
            method,
            path,
            tier: tierOfPath({ path }),
            requiredPermissions,
            anyOfPermissions,
            ...(listingAccessOperation === undefined ? {} : { listingAccessOperation }),
            gates,
            audit: exemption ? { exempt: exemption.reason } : audit,
            ...(exemption || auditIdentity === undefined ? {} : { auditIdentity })
        };
    });

    return {
        rows: rows.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method))
    };
};
