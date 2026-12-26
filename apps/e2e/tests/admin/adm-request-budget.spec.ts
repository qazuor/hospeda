/**
 * HOS-4315 (F5.2) — AC-F5-4.4: request budget for the important admin surfaces.
 *
 * Four journeys are replayed against the admin panel and every `fetch`/XHR
 * request is counted per NORMALIZED route (uuid and numeric segments collapse
 * to `:id`, query strings drop). Requests that do not belong to the surface —
 * session refreshes, view counters, user statistics — are classified in their
 * own buckets and stay out of the budget, and infrastructure polling /
 * telemetry paths are excluded outright. Counting per route (not per wall
 * clock) is what keeps this test deterministic: a slow response still counts
 * once, a background poll does not creep in because it fired inside the
 * observation window.
 *
 * Tops live in `request-budget.json` beside this spec. The initial top of a
 * route is whatever the first measurement recorded. A route that exceeds its
 * top fails; a route that comes under it may lower its top in the SAME PR that
 * lowers the requests; a top is never raised silently. A brand-new route with
 * no top fails with the command that records one.
 *
 * Measure first (the e2e stack must be up):
 *
 *     MEASURE_REQUEST_BUDGET=1 pnpm --filter e2e exec playwright test \
 *       tests/admin/adm-request-budget.spec.ts
 *
 * Measure mode rewrites `request-budget.json` with what was observed; the diff
 * is what the PR describes. Without the variable the file is the law.
 * Tags: @p1 @admin.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page, type Request, test } from '@playwright/test';
import { useAdminSession } from '../../fixtures/admin-session.ts';
import { createUser, markAdminToursSeen } from '../../fixtures/api-helpers.ts';
import { getDbPool } from '../../fixtures/db-helpers.ts';
import { cleanupTestUsers } from '../../support/test-cleanup.ts';

const ADMIN_URL = process.env.HOSPEDA_E2E_ADMIN_URL ?? 'http://localhost:18000';
const API_URL = process.env.HOSPEDA_E2E_API_URL ?? 'http://localhost:3001';
const BUDGET_FILE = join(dirname(fileURLToPath(import.meta.url)), 'request-budget.json');

/** Set to `1` to record what the journeys measured as the new tops. */
const MEASURE_MODE = /^(?:1|true)$/i.test(process.env.MEASURE_REQUEST_BUDGET ?? '');

/** One journey: the admin URLs the browser visits, in order. */
interface Journey {
    /** Key in `request-budget.json`. */
    readonly key: string;
    /** What this journey stands for, for the report. */
    readonly label: string;
    /** Absolute admin URLs, in visiting order. */
    readonly urls: readonly string[];
}

/** The four measured journeys (HOS-4315). */
const JOURNEYS: readonly Journey[] = [
    {
        key: 'dashboard',
        label: 'tablero',
        urls: [`${ADMIN_URL}/dashboard`]
    },
    {
        key: 'accommodations-list',
        label: 'lista de alojamientos',
        urls: [`${ADMIN_URL}/accommodations`]
    },
    {
        key: 'conversations-list',
        label: 'lista de conversaciones',
        urls: [`${ADMIN_URL}/conversations`]
    },
    {
        key: 'lists-two-navigations',
        label: 'dos navegaciones seguidas entre listas',
        urls: [
            `${ADMIN_URL}/accommodations`,
            `${ADMIN_URL}/conversations`,
            `${ADMIN_URL}/accommodations`
        ]
    }
];

/** Where the tops live, with a comment for the reader. */
interface BudgetFile {
    /** Free text for the human reader. */
    readonly $comment: string;
    /** Journey key → normalized route → budgeted request top. */
    readonly journeys: Readonly<Record<string, Readonly<Record<string, number>>>>;
}

/**
 * Infrastructure polling and telemetry, excluded by route before any
 * classification: health probes, beacon endpoints. Route-based exclusion is
 * what the sheet asks for — time-based exclusion is what makes a budget test
 * flaky.
 */
const EXCLUDED_REQUEST = /\/(?:healthz|health|ping|telemetry|beacon|collect)(?:$|\/)/i;

/** Where a request lands: `budgeted` counts, the rest is reported apart. */
type RequestClass = 'excluded' | 'session' | 'views' | 'user-stats' | 'budgeted';

/**
 * Classifies one normalized route. Session refreshes, view counters and
 * user statistics vary with the account, the clock and seed data, so they are
 * reported per bucket instead of budgeted per route.
 */
function classifyRoute(pathname: string): RequestClass {
    if (EXCLUDED_REQUEST.test(pathname)) return 'excluded';
    if (/(?:admin-auth|get-session|session$|\/sessions\b|csrf|signin|signout)/i.test(pathname)) {
        return 'session';
    }
    if (/\/views\b|views30d|\/view-counts\b/i.test(pathname)) return 'views';
    if (/\/(?:stats|user-stats|usage-summary)\b/i.test(pathname)) return 'user-stats';
    return 'budgeted';
}

/**
 * Collapses one request URL to the route key the budget is written in: query
 * strings drop, uuid and numeric segments become `:id`, so list rows and
 * detail fetches of different entities share one route key.
 */
function normalizeRoute(url: string): string {
    const { pathname } = new URL(url);
    return pathname
        .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '/:id')
        .replace(/\/\d+(?=\/|$)/g, '/:id');
}

/** What one journey measured, by bucket. */
interface JourneyCounts {
    /** Normalized route → request count; the only bucket the budget compares. */
    readonly budgeted: Readonly<Record<string, number>>;
    /** Session refresh / auth requests, reported apart. */
    readonly session: number;
    /** View-counter requests, reported apart. */
    readonly views: number;
    /** User statistics requests, reported apart. */
    readonly userStats: number;
    /** Routes skipped by {@link EXCLUDED_REQUEST}, with their counts. */
    readonly excluded: Readonly<Record<string, number>>;
}

/**
 * Drives the browser through the URLs and counts every `fetch`/XHR request.
 * `networkidle` is capped and soft: a page with periodic polling never goes
 * fully idle, so after the best-effort wait a fixed settle bounds the window
 * — the budget is route-based, not time-based.
 */
async function runJourney(page: Page, urls: readonly string[]): Promise<JourneyCounts> {
    const budgeted = new Map<string, number>();
    const excluded = new Map<string, number>();
    let session = 0;
    let views = 0;
    let userStats = 0;

    const on = (request: Request): void => {
        if (request.resourceType() !== 'xhr' && request.resourceType() !== 'fetch') return;
        const route = normalizeRoute(request.url());
        const kind = classifyRoute(route);
        if (kind === 'excluded') {
            excluded.set(route, (excluded.get(route) ?? 0) + 1);
            return;
        }
        if (kind === 'session') {
            session += 1;
            return;
        }
        if (kind === 'views') {
            views += 1;
            return;
        }
        if (kind === 'user-stats') {
            userStats += 1;
            return;
        }
        budgeted.set(route, (budgeted.get(route) ?? 0) + 1);
    };
    page.on('request', on);
    try {
        for (const url of urls) {
            await page.goto(url, { waitUntil: 'load' });
            try {
                await page.waitForLoadState('networkidle', { timeout: 5_000 });
            } catch {
                // Periodic polling (conversation unread count, revalidation)
                // keeps the network busy; the settle wait below bounds the
                // observation instead.
            }
            await page.waitForTimeout(1_000);
        }
    } finally {
        page.off('request', on);
    }
    return {
        budgeted: Object.fromEntries(budgeted),
        session,
        views,
        userStats,
        excluded: Object.fromEntries(excluded)
    };
}

/** Reads the budget file, failing the run when it is not readable JSON. */
function readBudget(): BudgetFile {
    return JSON.parse(readFileSync(BUDGET_FILE, 'utf8')) as BudgetFile;
}

/** Writes the budget file back, preserving key order and formatting. */
function writeBudget(budget: BudgetFile): void {
    writeFileSync(BUDGET_FILE, `${JSON.stringify(budget, null, 4)}\n`, 'utf8');
}

/** Renders one bucket line for the report, `0` included. */
function reportLine(label: string, value: number): string {
    return `${label}=${value}`;
}

test.describe('HOS-4315 admin request budget @p1 @admin', () => {
    const ownedUserIds: string[] = [];

    test.afterEach(async () => {
        if (ownedUserIds.length) {
            await cleanupTestUsers(getDbPool(), [...ownedUserIds]);
            ownedUserIds.length = 0;
        }
    });

    /**
     * Signs a fresh SUPER_ADMIN in on the admin surface; tours are marked seen
     * so the welcome overlay does not change what a journey loads.
     */
    async function signInAdmin(page: Page): Promise<void> {
        const admin = await createUser({ role: 'SUPER_ADMIN' }, { apiBaseUrl: API_URL });
        ownedUserIds.push(admin.id);
        await markAdminToursSeen({ userId: admin.id });
        await useAdminSession({ page, user: admin, adminUrl: ADMIN_URL, apiBaseUrl: API_URL });
    }

    for (const journey of JOURNEYS) {
        test(`journey "${journey.label}" stays within its recorded request tops`, async ({
            page
        }) => {
            await signInAdmin(page);
            const counts = await runJourney(page, journey.urls);
            const budget = readBudget();
            const tops = budget.journeys[journey.key] ?? {};

            const over: readonly string[] = Object.entries(counts.budgeted)
                .filter(([route, count]) => (tops[route] ?? 0) < count)
                .map(([route, count]) => `${route}: ${count} > top ${tops[route] ?? 'unrecorded'}`);
            const missing: readonly string[] = Object.keys(counts.budgeted).filter(
                (route) => tops[route] === undefined
            );

            if (MEASURE_MODE) {
                const next: Record<string, number> = {
                    ...tops,
                    ...counts.budgeted
                };
                writeBudget({
                    ...budget,
                    journeys: { ...budget.journeys, [journey.key]: next }
                });
                // biome-ignore lint/suspicious/noConsole: the CI log is the runtime evidence of the measurement.
                console.log(
                    `[request-budget] ${journey.key} recorded: ${JSON.stringify(counts.budgeted)} ` +
                        `(session=${counts.session}, views=${counts.views}, ` +
                        `userStats=${counts.userStats}, excluded=${JSON.stringify(counts.excluded)})`
                );
                return;
            }

            const failures: readonly string[] = [
                ...missing.map(
                    (route) =>
                        `${route} has no recorded top — run \`MEASURE_REQUEST_BUDGET=1\` to record the baseline for journey "${journey.key}"`
                ),
                ...over.map(
                    (line) =>
                        `${line} — lower the requests or justify a top raise in the PR (HOS-4315)`
                )
            ];
            const summary =
                `[request-budget] ${journey.key}: ` +
                `${Object.keys(counts.budgeted).length} budgeted route(s), ` +
                reportLine('session', counts.session) +
                ', ' +
                reportLine('views', counts.views) +
                ', ' +
                reportLine('userStats', counts.userStats);
            expect(failures, summary).toEqual([]);
        });
    }
});
