/**
 * Dashboard Data-Source Resolver Registry
 *
 * This module is the central registry that maps widget `source` IDs
 * (stored in `widget.config.source`) to TanStack Query options factories.
 *
 * ## Architecture
 *
 * Each entry in the registry is a `DataSourceResolver` — a function that
 * receives a {@link ResolverContext} and returns a `UseQueryOptions`-compatible
 * object. The renderer (T-034) calls `resolveDataSource(sourceId, ctx)` to
 * obtain the options and passes them directly to `useQuery` / `useSuspenseQuery`.
 *
 * ## Extension points for T-018..T-021
 *
 * Per-role registration files call `registerDataSource(sourceId, resolver)` once
 * at module load time. This is intentionally a one-liner:
 *
 * ```ts
 * registerDataSource('admin.users.stats', ({ roles, scope }) =>
 *   adminUsersStatsQueryOptions({ roles, scope })
 * );
 * ```
 *
 * ## Query conventions baked in (SPEC-155)
 *
 * - `staleTime`: 60 000 ms (1 minute) for all dashboard widgets.
 * - `refetchOnWindowFocus`: `true` (TanStack Query default — not overridden).
 * - `queryKey` scheme: `['dashboard', sourceId, rolesKey, scope, ...extras]`
 *   where `rolesKey` is the user's full role set, sorted + joined (HOS-296,
 *   see `joinRolesForKey`) — guarantees cache isolation per role SET and per
 *   scope while deduplicating widgets that hit the same source with an
 *   identical context.
 * - `'own'`-scoped sources include `userId` in the key so the cache is
 *   user-specific and never leaks cross-user data.
 *
 * @module dashboard-sources
 * @see apps/admin/src/contexts/dashboard-resolver-context.tsx — ResolverContext provider
 * @see apps/admin/src/config/ia/schema.ts — Widget / WidgetScope types
 * @see SPEC-155 T-017 (skeleton), T-018..T-021 (per-role registration)
 */

import type { QueryFunctionContext } from '@tanstack/react-query';
import type { WidgetScope } from '@/config/ia/schema';
import { fetchApi } from '@/lib/api/client';

// ============================================================================
// QUERY CONVENTIONS
// ============================================================================

/**
 * Default stale time for all dashboard widget queries: 60 seconds.
 *
 * Individual resolvers MAY override this for sources that need longer
 * or shorter freshness windows, but the default should remain 60 s.
 */
export const DASHBOARD_STALE_TIME_MS = 60_000;

/**
 * Root namespace for all dashboard query keys.
 * Guarantees these keys never collide with entity CRUD keys.
 */
export const DASHBOARD_QUERY_KEY_ROOT = 'dashboard' as const;

// ============================================================================
// RESOLVER CONTEXT
// ============================================================================

/**
 * Context object passed to every {@link DataSourceResolver} call.
 *
 * The resolver uses this to:
 * - Scope query keys to the current role (cache isolation between roles).
 * - Include `userId` in the key for `'own'`-scoped sources (user-specific cache).
 * - Apply scope-aware URL parameters (e.g., `?userId=<id>` for HOST own data).
 *
 * Provided by {@link DashboardResolverProvider} in the React tree —
 * sourced from the existing `useAuthContext()` so there is no duplication.
 *
 * @example
 * ```ts
 * const ctx: ResolverContext = {
 *   roles: ['HOST'],
 *   userId: 'usr_abc123',
 *   permissions: ['ACCOMMODATION_VIEW_OWN'],
 *   scope: 'own',
 * };
 * ```
 */
export interface ResolverContext {
    /**
     * Every role the current user holds (HOS-296; e.g. `['HOST']` or
     * `['HOST', 'USER']`) — replaces the former single `role` scalar. Cache
     * keys derive a single discriminator from this set via
     * {@link joinRolesForKey} (sorted + joined) rather than picking one role,
     * so cache isolation stays correct for a multi-hat user.
     */
    readonly roles: readonly string[];
    /** Current user's ID. Required for `'own'`-scoped sources. */
    readonly userId: string;
    /** Flat list of permission strings held by the current user. */
    readonly permissions: readonly string[];
    /**
     * The widget's configured scope (`'own' | 'all' | 'toggle'`).
     * When `'toggle'`, the resolver should default to `'all'`; the renderer
     * is responsible for passing the user-selected value at runtime (T-034).
     */
    readonly scope: WidgetScope;
}

// ============================================================================
// QUERY OPTIONS SHAPE
// ============================================================================

/**
 * The minimal subset of TanStack Query `UseQueryOptions` that every resolver
 * must return. The renderer passes this directly to `useQuery`.
 *
 * Additional options (`retry`, `enabled`, `select`, etc.) may be included —
 * TypeScript will accept them because this type uses `& Record<string, unknown>`
 * to stay open without losing strict typing on the required fields.
 */
export interface DashboardQueryOptions {
    /**
     * Hierarchical cache key: `['dashboard', sourceId, rolesKey, scope?, userId?]`.
     * Must include enough discriminators to avoid cross-user/cross-role leaks.
     */
    readonly queryKey: readonly unknown[];
    /**
     * Async function that fetches and returns the widget data.
     * Must be stable (no inline closures that change identity on every render).
     */
    readonly queryFn: (context?: QueryFunctionContext) => Promise<unknown>;
    /** Stale time in milliseconds. Defaults to {@link DASHBOARD_STALE_TIME_MS}. */
    readonly staleTime: number;
    /** Allow resolvers to include additional TanStack Query options. */
    readonly [key: string]: unknown;
}

// ============================================================================
// RESOLVER INTERFACE
// ============================================================================

/**
 * A data-source resolver function.
 *
 * Given a {@link ResolverContext}, returns the TanStack Query options that the
 * renderer uses to fetch widget data. Must NOT call React hooks — it is a
 * pure factory function called inside a hook.
 *
 * @param ctx - The resolver context supplied by the React provider.
 * @returns TanStack Query options for this source.
 *
 * @example
 * ```ts
 * const myResolver: DataSourceResolver = (ctx) => ({
 *   queryKey: buildDashboardQueryKey('my.source', ctx),
 *   queryFn: () => fetchMyData(ctx),
 *   staleTime: DASHBOARD_STALE_TIME_MS,
 * });
 * ```
 */
export type DataSourceResolver = (ctx: ResolverContext) => DashboardQueryOptions;

// ============================================================================
// QUERY KEY HELPERS
// ============================================================================

/**
 * Joins a user's role set into a single, order-independent cache-key
 * discriminator (HOS-296).
 *
 * `buildDashboardQueryKey` needs ONE string per key position — a cache-key
 * discriminator is exactly the case where a single value is structurally
 * required (see the migration rules in the HOS-296 admin sweep). Rather than
 * picking one role out of the set (which would break cache isolation for a
 * multi-hat user — two different role combinations could collide, or the
 * same combination could split into two keys depending on array order), the
 * FULL set is sorted and joined, so `['HOST', 'USER']` and `['USER', 'HOST']`
 * always produce the same key, and a genuinely different role set always
 * produces a different key.
 *
 * @param roles - Every role the current user holds.
 * @returns A stable, sorted, comma-joined string (e.g. `'HOST,USER'`).
 */
export function joinRolesForKey(roles: readonly string[]): string {
    return [...roles].sort().join(',');
}

/**
 * Builds a canonical dashboard query key for a given source + context.
 *
 * Scheme: `['dashboard', sourceId, rolesKey, scope, ...scopedExtras]`, where
 * `rolesKey` is {@link joinRolesForKey} applied to `ctx.roles` (HOS-296).
 *
 * For `'own'`-scoped sources, `userId` is appended so the cache is
 * user-specific and never leaks cross-user data on a shared browser session.
 *
 * @param sourceId - The registered source ID (e.g. `'admin.users.stats'`).
 * @param ctx      - The resolver context from the React provider.
 * @param extras   - Optional extra discriminators (e.g. time-range strings).
 * @returns An immutable tuple suitable as a TanStack Query key.
 *
 * @example
 * ```ts
 * buildDashboardQueryKey('admin.users.stats', ctx);
 * // → ['dashboard', 'admin.users.stats', 'ADMIN', 'all']
 *
 * buildDashboardQueryKey('host.accommodations.count', { ...ctx, scope: 'own' });
 * // → ['dashboard', 'host.accommodations.count', 'HOST', 'own', 'usr_abc123']
 * ```
 */
export function buildDashboardQueryKey(
    sourceId: string,
    ctx: ResolverContext,
    ...extras: readonly unknown[]
): readonly unknown[] {
    const base = [
        DASHBOARD_QUERY_KEY_ROOT,
        sourceId,
        joinRolesForKey(ctx.roles),
        ctx.scope
    ] as const;

    if (ctx.scope === 'own') {
        return [...base, ctx.userId, ...extras] as const;
    }

    return extras.length > 0 ? [...base, ...extras] : base;
}

// ============================================================================
// REGISTRY
// ============================================================================

/**
 * Internal registry map: sourceId → resolver.
 *
 * Not exported directly — use {@link registerDataSource} and
 * {@link resolveDataSource} instead, which provide validation and error handling.
 */
const registry = new Map<string, DataSourceResolver>();

/**
 * Registers a data-source resolver under the given `sourceId`.
 *
 * This is the **one-liner extension point** for T-018..T-021:
 *
 * ```ts
 * // In apps/admin/src/lib/dashboard-sources/admin.ts (T-020):
 * registerDataSource('admin.users.stats', (ctx) => ({
 *   queryKey: buildDashboardQueryKey('admin.users.stats', ctx),
 *   queryFn:  () => fetchAdminUsersStats(),
 *   staleTime: DASHBOARD_STALE_TIME_MS,
 * }));
 * ```
 *
 * Rules:
 * - Call this at module load time (top-level, outside components/hooks).
 * - Each `sourceId` MUST be unique. Duplicate registrations throw in
 *   development to catch config mistakes early; in production they are
 *   silently ignored (last writer wins should never happen in a well-typed
 *   codebase, but crashing prod over a config bug is worse).
 * - `sourceId` should follow the dot-namespace convention:
 *   `<role>.<entity>.<metric>` (e.g. `'admin.users.stats'`).
 *
 * @param sourceId - Unique source identifier matching `widget.config.source`.
 * @param resolver - Factory function returning TanStack Query options.
 */
export function registerDataSource(sourceId: string, resolver: DataSourceResolver): void {
    if (registry.has(sourceId)) {
        if (import.meta.env.DEV) {
            throw new Error(
                `[dashboard-sources] Duplicate source registration: "${sourceId}". Each source ID must be unique across all role registration files.`
            );
        }
        // In production silently skip — avoid crashing over a config mistake.
        return;
    }
    registry.set(sourceId, resolver);
}

/**
 * Result of a {@link resolveDataSource} call.
 *
 * On success, `found` is `true` and `options` contains the query options.
 * On failure, `found` is `false` and `options` is a no-op placeholder that
 * the renderer can use to show an "unavailable" state without crashing.
 */
export type ResolveResult =
    | { readonly found: true; readonly options: DashboardQueryOptions }
    | { readonly found: false; readonly options: DashboardQueryOptions };

/**
 * Resolves a widget's `source` ID to TanStack Query options using the current
 * resolver context. This is the **only function the widget renderer (T-034) calls**.
 *
 * Graceful degradation: if the source is not registered, returns a no-op
 * query (immediate resolve with `null`) so the renderer can show a "data
 * unavailable" state instead of throwing.
 *
 * @param sourceId - The `source` value from `widget.config.source`.
 * @param ctx      - The resolver context from {@link useDashboardResolver}.
 * @returns A {@link ResolveResult} — always defined, never throws.
 *
 * @example
 * ```ts
 * // Inside the widget renderer hook (T-034):
 * const ctx = useDashboardResolver();
 * const { found, options } = resolveDataSource(widget.config.source, ctx);
 * const { data, isLoading } = useQuery(options);
 * if (!found) return <UnavailableWidget />;
 * ```
 */
export function resolveDataSource(sourceId: string, ctx: ResolverContext): ResolveResult {
    const resolver = registry.get(sourceId);

    if (!resolver) {
        // Return a stable no-op query so the renderer doesn't need to branch
        // before calling useQuery (hooks cannot be called conditionally).
        const noopOptions: DashboardQueryOptions = {
            queryKey: [DASHBOARD_QUERY_KEY_ROOT, '__noop__', sourceId, joinRolesForKey(ctx.roles)],
            queryFn: () => Promise.resolve(null),
            staleTime: Number.POSITIVE_INFINITY,
            enabled: false
        };
        return { found: false, options: noopOptions };
    }

    return { found: true, options: resolver(ctx) };
}

/**
 * Returns whether a source ID has been registered.
 * Useful for conditional rendering in tests and dev tooling.
 *
 * @param sourceId - The source ID to check.
 */
export function isSourceRegistered(sourceId: string): boolean {
    return registry.has(sourceId);
}

/**
 * Returns all currently registered source IDs.
 * Intended for dev tooling and test assertions — not for production use.
 */
export function getRegisteredSourceIds(): readonly string[] {
    return Array.from(registry.keys());
}

/**
 * Removes all registered sources from the registry.
 *
 * ONLY for use in tests — calling this in production will break all widgets.
 * Tests that register sources should call this in `afterEach` to isolate state.
 */
export function _clearRegistryForTesting(): void {
    registry.clear();
}

// ============================================================================
// EXAMPLE SOURCES (prove the pattern end-to-end)
// ============================================================================
// These two registrations demonstrate the full pattern and serve as the
// reference implementation for T-018..T-021.
// They are intentionally minimal — no business logic beyond fetching.

/**
 * API response shape for admin entity count endpoint.
 * Used by the `admin.entities.counts` example source.
 */
interface EntityCountApiResponse {
    readonly success: boolean;
    readonly data?: {
        readonly pagination?: { readonly total?: number };
    };
    readonly metadata?: { readonly total?: number };
}

/**
 * Returns the total count for a single entity from the admin list endpoint.
 * Reuses the same approach as the existing `useDashboardStats` hook.
 *
 * `countQuery` carries extra query params (`&key=value`), such as the HOS-3026
 * `excludeInternalOwners=true` that keeps internal test accounts' listings out
 * of the KPI while the management list still shows them.
 */
async function fetchEntityCount(endpoint: string, countQuery = ''): Promise<number> {
    const result = await fetchApi<EntityCountApiResponse>({
        path: `/api/v1${endpoint}?page=1&pageSize=1${countQuery}`
    });
    return result.data.data?.pagination?.total ?? result.data.metadata?.total ?? 0;
}

/**
 * Source 1: admin entity KPI counts (multi-KPI grid).
 *
 * Source ID: `'admin.entities.counts'`
 * Used by: admin-card-a in `adminBaseDashboard`.
 * Scope: `'all'` (global platform count).
 *
 * Returns a {@link KpiData}-compatible object with `kpis` (one entry per
 * metric) so KpiWidget renders GRID MODE — 6 mini-KPIs, each a link to its
 * admin list. Each tile carries its own accent + icon + href.
 *
 * Tiles (per SPEC-155 follow-up #2): accommodations, destinations, events,
 * posts, tourists (USER + GUEST roles), owners (HOST role). Attractions was
 * dropped per owner feedback; users was split into tourists/owners so the
 * platform's two main audiences read separately.
 *
 * Data sources: 4 entity counts via `fetchEntityCount` (pagination total) +
 * one `/admin/users/stats` fetch to read role breakdown.
 */
registerDataSource('admin.entities.counts', (ctx) => ({
    queryKey: buildDashboardQueryKey('admin.entities.counts', ctx),
    queryFn: async (context) => {
        // Content entities — `path` = API count endpoint; `href` = admin list
        // route (frontend); `accent` = per-tile palette; `icon` = dashboard
        // icon name (resolved by `resolveDashboardIcon`).
        const contentEntities = [
            {
                name: 'accommodations',
                path: '/admin/accommodations',
                // HOS-3026: internal test accounts' listings are not counted.
                countQuery: '&excludeInternalOwners=true',
                href: '/accommodations',
                accent: 'river',
                icon: 'buildings',
                label: { es: 'Alojamientos', en: 'Accommodations', pt: 'Hospedagens' }
            },
            {
                name: 'destinations',
                path: '/admin/destinations',
                countQuery: '',
                href: '/catalogo/destinos',
                accent: 'forest',
                icon: 'compass',
                label: { es: 'Destinos', en: 'Destinations', pt: 'Destinos' }
            },
            {
                name: 'events',
                path: '/admin/events',
                countQuery: '',
                href: '/contenido/eventos',
                accent: 'accent',
                icon: 'calendar',
                label: { es: 'Eventos', en: 'Events', pt: 'Eventos' }
            },
            {
                name: 'posts',
                path: '/admin/posts',
                countQuery: '',
                href: '/contenido/blog',
                accent: 'terracotta',
                icon: 'article',
                label: { es: 'Posts', en: 'Posts', pt: 'Posts' }
            }
        ] as const;

        // Fetch the 4 content counts + the users role breakdown in parallel.
        const [contentCounts, usersStatsResult] = await Promise.all([
            Promise.all(
                contentEntities.map(async (e) => ({
                    entity: e,
                    count: await fetchEntityCount(e.path, e.countQuery)
                }))
            ),
            readDashboardUsersStats({ ctx, context })
        ]);

        const byRole = (usersStatsResult.data.data?.byRole ?? {}) as Record<string, number>;
        const tourists = (byRole.USER ?? 0) + (byRole.GUEST ?? 0);
        const owners = byRole.HOST ?? 0;

        const kpis = [
            ...contentCounts.map(({ entity, count }) => ({
                key: entity.name,
                label: entity.label,
                value: count,
                href: entity.href,
                accent: entity.accent,
                icon: entity.icon
            })),
            {
                key: 'tourists',
                label: { es: 'Turistas', en: 'Tourists', pt: 'Turistas' },
                value: tourists,
                href: '/access/users',
                accent: 'sky',
                icon: 'user'
            },
            {
                key: 'owners',
                label: { es: 'Owners', en: 'Owners', pt: 'Owners' },
                value: owners,
                href: '/access/users',
                accent: 'purple',
                icon: 'users'
            }
        ];

        const total = kpis.reduce((sum, k) => sum + k.value, 0);

        // Grid mode: `kpis` triggers the per-entity tiles in KpiWidget.
        // `value` (the sum) is retained for back-compat but not shown in grid mode.
        return { value: total, kpis };
    },
    staleTime: DASHBOARD_STALE_TIME_MS
}));

/**
 * API response shape for the admin users stats endpoint.
 * Matches GET /api/v1/admin/users/stats built in the prior API task.
 */
interface UsersStatsApiResponse {
    readonly success: boolean;
    readonly data?: {
        readonly total?: number;
        readonly byRole?: Record<string, number>;
        readonly recentSignups?: number;
    };
}

function readDashboardUsersStats({
    ctx,
    context
}: {
    readonly ctx: ResolverContext;
    readonly context?: QueryFunctionContext;
}) {
    const queryFn = () => fetchApi<UsersStatsApiResponse>({ path: '/api/v1/admin/users/stats' });
    return context
        ? context.client.fetchQuery({
              queryFn,
              queryKey: [
                  DASHBOARD_QUERY_KEY_ROOT,
                  'admin.users.stats.raw',
                  joinRolesForKey(ctx.roles),
                  ctx.userId
              ],
              staleTime: DASHBOARD_STALE_TIME_MS
          })
        : queryFn();
}

/**
 * Example source 2: admin users stats.
 *
 * Source ID: `'admin.users.stats'`
 * Used by: admin-card-g in `adminBaseDashboard`.
 * Scope: `'all'` (platform-wide, no user scoping needed).
 *
 * Calls GET /api/v1/admin/users/stats — one of the new routes built in the
 * prior API task. Normalizes to ChartData shape expected by ChartWidget:
 * `{ series: [{ label, value }] }` where each point is a role with its count.
 */
/** Excluded roles for the dashboard users-stats chart (per owner feedback). */
const USERS_STATS_EXCLUDED_ROLES = new Set<string>(['SYSTEM', 'SPONSOR', 'CLIENT_MANAGER']);

/** Human-friendly labels for the role enum, in Spanish (admin default locale). */
const ROLE_LABELS_ES: Readonly<Record<string, string>> = {
    HOST: 'Anfitriones',
    USER: 'Turistas',
    GUEST: 'Invitados',
    ADMIN: 'Admins',
    EDITOR: 'Editores',
    SUPER_ADMIN: 'Super admins'
};

registerDataSource('admin.users.stats', (ctx) => ({
    queryKey: buildDashboardQueryKey('admin.users.stats', ctx),
    queryFn: async (context) => {
        const result = await readDashboardUsersStats({ ctx, context });
        const data = result.data.data;
        if (!data) return null;

        // Normalize to ChartData shape for ChartWidget. Drop platform / partner
        // roles that don't represent end users on the dashboard, relabel to
        // human-friendly Spanish, and sort descending so the chart reads as a
        // ranking.
        const byRole = data.byRole;
        if (byRole && Object.keys(byRole).length > 0) {
            const series = Object.entries(byRole)
                .filter(([role]) => !USERS_STATS_EXCLUDED_ROLES.has(role))
                .map(([role, count]) => ({
                    label: ROLE_LABELS_ES[role] ?? role,
                    value: count
                }))
                .sort((a, b) => b.value - a.value);
            return { series };
        }

        // Fallback: single total point
        return { series: [{ label: 'Total', value: data.total ?? 0 }] };
    },
    staleTime: DASHBOARD_STALE_TIME_MS
}));
