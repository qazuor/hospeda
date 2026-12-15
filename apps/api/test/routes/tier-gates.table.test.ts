/**
 * @file tier-gates.table.test.ts
 * @description One table-driven gate test for every route of the built app (HOS-2807 T-6.1).
 *
 * Rows come from {@link getRouteManifest}, which reads the gate descriptor each route
 * factory attaches to its authorization middleware (HOS-1908). The tier comes from the
 * URL prefix, never from the gate, so a route mounted under the wrong factory is caught
 * by its status. Per row (error contract order: 401 → 403 → 400 → 404):
 *
 * - **public**: a guest is never answered 401;
 * - **protected**: a guest gets exactly 401, and a signed-in user without a permission
 *   the gate declares gets 403;
 * - **admin**: a guest gets exactly 401, a signed-in user without admin access gets 403,
 *   and an admin-panel user lacking the permission the gate declares gets 403.
 *
 * The permission-less admin rows are FROZEN below in both directions: dropping
 * `requiredPermissions` from an admin route makes it fail twice (its row leaves the
 * frozen set, and the admin-panel user stops getting 403).
 *
 * What this cannot see: a permission checked inside a service (the request reaches it
 * only with the mocked `@repo/db` of `test/setup.ts`), ownership 404 vs 403, and any
 * behaviour past the gate. Those stay in the per-route tests.
 *
 * One `initApp()` serves every row. Run alone:
 * `CI=true pnpm --filter hospeda-api exec vitest run test/routes/tier-gates.table.test.ts`
 *
 * @module test/routes/tier-gates.table
 */

import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../src/app';
import { validateApiEnv } from '../../src/utils/env';
import { APP_IMPORT_TIMEOUT_MS } from '../helpers/app-import-timeout';
import { fillPathParams, getRouteManifest, type RouteManifestRow } from '../helpers/route-manifest';

/** The app under test. */
type TestApp = ReturnType<typeof initApp>;

/** A check the table runs on a row. */
type GateCheck = 'guest' | 'noPermission' | 'lacksDeclared';

/** Admin-access permissions: holding either one passes the admin baseline. */
const ADMIN_BASELINE: readonly PermissionEnum[] = [
    PermissionEnum.ACCESS_PANEL_ADMIN,
    PermissionEnum.ACCESS_API_ADMIN
];

/**
 * Rows frozen at 2026-12-13 (`origin/staging` ab43995d83). The manifest may grow; it may
 * not shrink more than {@link SHRINK_TOLERANCE}. A collector that stops reading
 * `app.routes` correctly fails here before anything else.
 */
const FROZEN_ROW_COUNT = { public: 140, protected: 387, admin: 712, none: 39 } as const;
const SHRINK_TOLERANCE = 0.02;
/** AC-F6-1. */
const MIN_COVERAGE = 0.95;

/**
 * Tierless prefixes: outside `/api/v1/{public,protected,admin}/`, so the table has no
 * tier to assert. Every tierless row must match one, and every prefix must match a row.
 */
const TIERLESS_ALLOWLIST: Readonly<Record<string, string>> = {
    '/api/auth/': 'Better Auth handler; its own session rules, not a tier gate',
    '/api/admin-auth/': 'Better Auth instance for the admin panel (HOS-2766)',
    '/.well-known/': 'OAuth/OpenID discovery documents, public by protocol',
    '/mcp': 'MCP endpoint, authenticated by OAuth bearer tokens, not by a session tier',
    '/api/v1/ai/': 'API-key tier (createApiKeyRoute) for machine callers',
    '/api/v1/integrations/': 'API-key tier for integration callers',
    '/api/v1/webhooks/': 'Provider webhooks, authenticated by signature',
    '/docs': 'OpenAPI documentation',
    '/health': 'Liveness and readiness probes',
    '/robots.txt': 'Static crawler policy',
    '/': 'Root banner (exact match only)'
};

/**
 * Tiered rows the table cannot assert for some check, with the reason. Each entry is
 * re-verified: it must name a mounted row that STILL deviates, so a fix forces removal.
 * Entries marked CONTRACT FINDING break `apps/api/docs/error-contract.md` and are
 * reported, not endorsed.
 */
const ROW_EXCEPTIONS: Readonly<
    Record<string, { readonly checks: readonly GateCheck[]; readonly reason: string }>
> = {
    'GET /api/v1/public/conversations/guest/:token': {
        checks: ['guest'],
        reason: 'token-authenticated guest thread: an unknown token answers 401 by design'
    },
    'POST /api/v1/public/webhooks/brevo/:token': {
        checks: ['guest'],
        reason: 'webhook authenticated by a path token: a wrong token answers 401 by design'
    },
    'GET /api/v1/protected/accommodations/calendar-sync/google/callback': {
        checks: ['guest'],
        reason: 'OAuth redirect reached by Google, not by a session; CSRF cookie, public gate (302)'
    },
    'GET /api/v1/protected/venues/:id/media': {
        checks: ['guest'],
        reason: 'CONTRACT FINDING: plain createCRUDRoute with no auth gate; a guest reaches the handler instead of 401'
    },
    'PATCH /api/v1/admin/conversations/:id/status': {
        checks: ['noPermission'],
        reason: 'CONTRACT FINDING: the permission depends on body.status, so the body is validated (400) before the permission (403)'
    }
};

/** Why an admin row's gate may enforce only the admin baseline. */
const SERVICE_CHECKS = 'baseline-only gate; the service checks the permission';
const OPTIONS_READ = 'baseline-only gate; low-risk options read for admin selects';
const INLINE_CHECKS =
    'raw router behind requireAuthenticatedAdminConversation; permissions checked inline';

/**
 * Admin rows whose gate declares no permission and no listing-access decision, frozen in
 * both directions (same set as HOS-1908's BASELINE_ONLY + NO_OWN_GATE lists). Do not add
 * a route here to make it pass: declare the permission on the route.
 */
const ADMIN_WITHOUT_PERMISSION: Readonly<Record<string, string>> = {
    'GET /api/v1/admin/accommodations': SERVICE_CHECKS,
    'GET /api/v1/admin/accommodations/:id': SERVICE_CHECKS,
    'GET /api/v1/admin/accommodations/:id/faqs': SERVICE_CHECKS,
    'GET /api/v1/admin/accommodations/:id/media': SERVICE_CHECKS,
    'GET /api/v1/admin/accommodations/options': OPTIONS_READ,
    'GET /api/v1/admin/comments': SERVICE_CHECKS,
    'DELETE /api/v1/admin/comments/:commentId': SERVICE_CHECKS,
    'GET /api/v1/admin/comments/:commentId': SERVICE_CHECKS,
    'DELETE /api/v1/admin/comments/:commentId/hard': SERVICE_CHECKS,
    'PATCH /api/v1/admin/comments/:commentId/moderation': SERVICE_CHECKS,
    'POST /api/v1/admin/comments/:commentId/restore': SERVICE_CHECKS,
    'GET /api/v1/admin/conversations': INLINE_CHECKS,
    'DELETE /api/v1/admin/conversations/:id': INLINE_CHECKS,
    'GET /api/v1/admin/conversations/:id': INLINE_CHECKS,
    'PATCH /api/v1/admin/conversations/:id/archive': INLINE_CHECKS,
    'POST /api/v1/admin/conversations/:id/messages': INLINE_CHECKS,
    'PATCH /api/v1/admin/conversations/:id/status': INLINE_CHECKS,
    'GET /api/v1/admin/conversations/unread-count': INLINE_CHECKS,
    'GET /api/v1/admin/destinations/:id/faqs': SERVICE_CHECKS,
    'POST /api/v1/admin/destinations/:id/faqs': SERVICE_CHECKS,
    'DELETE /api/v1/admin/destinations/:id/faqs/:faqId': SERVICE_CHECKS,
    'PUT /api/v1/admin/destinations/:id/faqs/:faqId': SERVICE_CHECKS,
    'PATCH /api/v1/admin/destinations/:id/faqs/reorder': SERVICE_CHECKS,
    'GET /api/v1/admin/destinations/options': OPTIONS_READ,
    'GET /api/v1/admin/event-locations/options': OPTIONS_READ,
    'GET /api/v1/admin/event-organizers/options': OPTIONS_READ,
    'GET /api/v1/admin/events/options': OPTIONS_READ,
    'GET /api/v1/admin/experiences': SERVICE_CHECKS,
    'GET /api/v1/admin/experiences/options': OPTIONS_READ,
    'GET /api/v1/admin/metrics': 'baseline-only gate; operational metrics read',
    'GET /api/v1/admin/metrics/api': 'baseline-only gate; operational metrics read',
    'GET /api/v1/admin/metrics/prometheus': 'baseline-only gate; operational metrics read',
    'GET /api/v1/admin/metrics/system': 'baseline-only gate; operational metrics read',
    'GET /api/v1/admin/moderation/reviews/pending-count': 'baseline-only gate; a count only',
    'GET /api/v1/admin/revalidation/health': 'baseline-only gate; health read',
    'GET /api/v1/admin/users/options': OPTIONS_READ,
    'GET /api/v1/admin/venues': SERVICE_CHECKS,
    'GET /api/v1/admin/venues/options': OPTIONS_READ
};

/** Methods sent with a JSON body (`{}`): the gate must answer before any body validation. */
const BODY_METHODS: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH']);
/** Requests in flight at once; one app serves them all. */
const CONCURRENCY = 32;

/** Permissions a row's gate declares (AND list plus every OR-group member). */
const declaredPermissions = (row: RouteManifestRow): readonly PermissionEnum[] => [
    ...new Set([...row.requiredPermissions, ...row.anyOfPermissions.flat()])
];

/** Headers of a signed-in mock actor (`HOSPEDA_ALLOW_MOCK_ACTOR`, test/setup.ts). */
const actorHeaders = ({
    id,
    permissions
}: {
    readonly id: string;
    readonly permissions: readonly PermissionEnum[];
}): Record<string, string> => ({
    'x-mock-actor-id': id,
    // A role never decides (G6): every actor here is a plain USER.
    'x-mock-actor-role': RoleEnum.USER,
    'x-mock-actor-permissions': JSON.stringify(permissions)
});

/** Sends one request for a row and returns its status. */
const statusOf = async ({
    app,
    row,
    headers
}: {
    readonly app: TestApp;
    readonly row: RouteManifestRow;
    readonly headers: Readonly<Record<string, string>>;
}): Promise<number> => {
    const res = await app.request(fillPathParams({ path: row.path }), {
        method: row.method,
        // `user-agent` is required by validation-config; without it every row is 400.
        headers: { 'user-agent': 'vitest', 'content-type': 'application/json', ...headers },
        ...(BODY_METHODS.has(row.method) ? { body: '{}' } : {})
    });
    return res.status;
};

/** Runs `task` over `items` with at most {@link CONCURRENCY} in flight. */
const mapConcurrent = async <T, R>({
    items,
    task
}: {
    readonly items: readonly T[];
    readonly task: (item: T) => Promise<R>;
}): Promise<readonly R[]> => {
    const results: R[] = [];
    for (let start = 0; start < items.length; start += CONCURRENCY) {
        results.push(...(await Promise.all(items.slice(start, start + CONCURRENCY).map(task))));
    }
    return results;
};

/** Whether a row's check is excepted. */
const isExcepted = ({
    row,
    check
}: {
    readonly row: RouteManifestRow;
    readonly check: GateCheck;
}) => ROW_EXCEPTIONS[row.key]?.checks.includes(check) ?? false;

/** Whether the admin-panel-lacking-permission check applies to an admin row. */
const assertsDeclared = (row: RouteManifestRow): boolean =>
    row.tier === 'admin' &&
    !(row.key in ADMIN_WITHOUT_PERMISSION) &&
    row.listingAccessOperation === undefined;

/** Whether a protected row declares a permission on its gate. */
const protectedWithPermission = (row: RouteManifestRow): boolean =>
    row.tier === 'protected' && declaredPermissions(row).length > 0;

/** Formats a row whose status broke its expectation. */
const offender = ({ row, status }: { readonly row: RouteManifestRow; readonly status: number }) =>
    `${row.key} -> ${status}`;

describe('HOS-2807 T-6.1 — tier gates for every route of the manifest', () => {
    let rows: readonly RouteManifestRow[] = [];
    const guest = new Map<string, number>();
    const noPermission = new Map<string, number>();
    const lacksDeclared = new Map<string, number>();

    beforeAll(async () => {
        validateApiEnv();
        const app = initApp();
        rows = getRouteManifest({ app }).rows;
        const tiered = rows.filter((row) => row.tier !== 'none');
        const signedIn = actorHeaders({
            id: '00000000-0000-4000-8000-0000000000aa',
            permissions: []
        });

        await mapConcurrent({
            items: tiered,
            task: async (row) => {
                guest.set(row.key, await statusOf({ app, row, headers: {} }));
                if (row.tier === 'admin' || protectedWithPermission(row)) {
                    noPermission.set(row.key, await statusOf({ app, row, headers: signedIn }));
                }
                if (assertsDeclared(row)) {
                    const declared = new Set(declaredPermissions(row));
                    const permissions = ADMIN_BASELINE.filter((p) => !declared.has(p));
                    const headers = actorHeaders({
                        id: '00000000-0000-4000-8000-0000000000bb',
                        permissions
                    });
                    lacksDeclared.set(row.key, await statusOf({ app, row, headers }));
                }
            }
        });
    }, APP_IMPORT_TIMEOUT_MS);

    it('collects a manifest that did not shrink past the frozen floor', () => {
        expect(rows.length).toBeGreaterThan(0);
        for (const tier of Object.keys(FROZEN_ROW_COUNT) as (keyof typeof FROZEN_ROW_COUNT)[]) {
            const count = rows.filter((row) => row.tier === tier).length;
            const floor = Math.floor(FROZEN_ROW_COUNT[tier] * (1 - SHRINK_TOLERANCE));
            expect({ tier, count: count >= floor ? 'ok' : count }).toEqual({ tier, count: 'ok' });
        }
        // Not vacuous: the collector reads real gates, permissions included.
        expect(rows.find((row) => row.key === 'PATCH /api/v1/admin/attractions/:id')).toMatchObject(
            {
                tier: 'admin',
                requiredPermissions: [PermissionEnum.ATTRACTION_UPDATE]
            }
        );
    });

    it('covers at least 95% of the manifest (AC-F6-1)', () => {
        const uncovered = rows.filter(
            (row) => row.tier === 'none' || ROW_EXCEPTIONS[row.key] !== undefined
        );
        const coverage = (rows.length - uncovered.length) / rows.length;
        expect(coverage).toBeGreaterThanOrEqual(MIN_COVERAGE);
    });

    it('every tierless row is allowlisted, and every allowlist prefix still matches', () => {
        const prefixes = Object.keys(TIERLESS_ALLOWLIST);
        const matches = (path: string, prefix: string): boolean =>
            prefix === '/' ? path === '/' : path.startsWith(prefix);
        const tierless = rows.filter((row) => row.tier === 'none');
        expect(tierless.filter((row) => !prefixes.some((p) => matches(row.path, p)))).toEqual([]);
        expect(prefixes.filter((p) => !tierless.some((row) => matches(row.path, p)))).toEqual([]);
    });

    it('every row exception names a mounted row that still deviates', () => {
        const stale = Object.entries(ROW_EXCEPTIONS).flatMap(([key, { checks }]) => {
            const row = rows.find((candidate) => candidate.key === key);
            if (!row) return [`${key}: not mounted`];
            return checks
                .filter((check) => {
                    if (check === 'guest') {
                        const status = guest.get(key);
                        return row.tier === 'public' ? status !== 401 : status === 401;
                    }
                    const status = (check === 'noPermission' ? noPermission : lacksDeclared).get(
                        key
                    );
                    return status === 403;
                })
                .map((check) => `${key}: ${check} now passes, remove the exception`);
        });
        expect(stale).toEqual([]);
    });

    it('public: a guest is never answered 401', () => {
        const failures = rows
            .filter((row) => row.tier === 'public' && !isExcepted({ row, check: 'guest' }))
            .filter((row) => guest.get(row.key) === 401)
            .map((row) => offender({ row, status: 401 }));
        expect(failures).toEqual([]);
    });

    it.each(['protected', 'admin'] as const)('%s: a guest gets exactly 401', (tier) => {
        const failures = rows
            .filter((row) => row.tier === tier && !isExcepted({ row, check: 'guest' }))
            .filter((row) => guest.get(row.key) !== 401)
            .map((row) => offender({ row, status: guest.get(row.key) ?? 0 }));
        expect(failures).toEqual([]);
    });

    it('protected: a signed-in user without the declared permission gets 403', () => {
        const checked = rows.filter(protectedWithPermission);
        expect(checked.length).toBeGreaterThan(0);
        const failures = checked
            .filter((row) => !isExcepted({ row, check: 'noPermission' }))
            .filter((row) => noPermission.get(row.key) !== 403)
            .map((row) => offender({ row, status: noPermission.get(row.key) ?? 0 }));
        expect(failures).toEqual([]);
    });

    it('keeps menu translation proposals in the protected permission matrix', () => {
        const key = 'POST /api/v1/protected/venues/:id/menu/translations/ai';
        expect(guest.get(key)).toBe(401);
        expect(noPermission.get(key)).toBe(403);
    });

    it('admin: a signed-in user without admin access gets 403', () => {
        const failures = rows
            .filter((row) => row.tier === 'admin' && !isExcepted({ row, check: 'noPermission' }))
            .filter((row) => noPermission.get(row.key) !== 403)
            .map((row) => offender({ row, status: noPermission.get(row.key) ?? 0 }));
        expect(failures).toEqual([]);
    });

    it('admin: an admin-panel user lacking the declared permission gets 403', () => {
        const checked = rows.filter(assertsDeclared);
        expect(checked.length).toBeGreaterThan(600);
        const failures = checked
            .filter((row) => !isExcepted({ row, check: 'lacksDeclared' }))
            .filter((row) => lacksDeclared.get(row.key) !== 403)
            .map((row) => offender({ row, status: lacksDeclared.get(row.key) ?? 0 }));
        expect(failures).toEqual([]);
    });

    it('admin: the routes whose gate declares no permission are frozen', () => {
        const actual = rows
            .filter(
                (row) =>
                    row.tier === 'admin' &&
                    declaredPermissions(row).length === 0 &&
                    row.listingAccessOperation === undefined
            )
            .map((row) => row.key)
            .sort();
        expect(actual).toEqual(Object.keys(ADMIN_WITHOUT_PERMISSION).sort());
    });
});
