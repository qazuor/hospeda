/**
 * The export link of a unit through the REAL app and a real database (HOS-4089): each route
 * touches one link only, the secret is shown once and reaches no log, no Sentry event and no
 * stored row, and every dead link answers the same. Only the owner's plan is faked.
 */
import {
    accommodationCalendarExport,
    accommodationOccupancy,
    accommodations,
    accommodationUnits,
    eq,
    getDb,
    sql
} from '@repo/db';
import { registerHook, unregisterHook } from '@repo/logger';
import { OccupancySourceEnum, PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { APP_LOG_SINK_HOOK_NAME, registerAppLogDbSink } from '../../../src/lib/app-log-sink';
import { EXPORT_WINDOW_DAYS } from '../../../src/services/calendar-export/calendar-export.service';
import { addDaysToDate } from '../../../src/services/calendar-export/ical-feed';
import { getTodayInMarketTimezone } from '../../../src/services/calendar-sync/date-range';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    allowSeveralUnits,
    type SeededComplex,
    seedComplex
} from '../calendar-sync/unit-calendars.helpers';
import { actorHeaders, createOwner } from '../listing-publication/publication-routes.helpers';

const sentry = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock('@sentry/node', async (importActual) => {
    const actual = await importActual<typeof import('@sentry/node')>();
    const record =
        (name: string) =>
        (...args: unknown[]) => {
            const readable = args.map((arg) =>
                arg instanceof Error ? `${arg.stack} ${arg.message} ${String(arg.cause)}` : arg
            );
            sentry.calls.push([name, ...readable]);
        };
    return {
        ...actual,
        isEnabled: () => true,
        captureException: record('captureException'),
        captureMessage: record('captureMessage'),
        setContext: record('setContext'),
        setTag: record('setTag'),
        setUser: record('setUser'),
        addBreadcrumb: record('addBreadcrumb')
    };
});

const plan = vi.hoisted(() => ({ broken: false }));
vi.mock('../../../src/utils/listing-access/ports', async (importActual) => {
    const actual = await importActual<typeof import('../../../src/utils/listing-access/ports')>();
    const { rehydrateEffectiveSet } = await import('@repo/verticals');
    const setOf = async ({ userId, vertical }: { userId: string; vertical: never }) => {
        if (plan.broken) throw new Error('The plan could not be read');
        return rehydrateEffectiveSet({
            version: 1,
            userId,
            vertical,
            hasLiveNonTrialTitle: false,
            inheritsTouristVip: false,
            entries: ['edit_accommodation_info', 'can_sync_external_calendar'].map((key) => ({
                key,
                value: 1,
                strategy: 'MAX' as const
            }))
        });
    };
    return {
        ...actual,
        getListingAccessPorts: () => {
            const real = actual.getListingAccessPorts();
            return {
                ...real,
                effectiveSet: setOf,
                freshEffectiveSet: setOf,
                billing: {
                    ...real.billing,
                    coverage: async () => ({
                        covered: true,
                        sources: [
                            {
                                type: 'BASE',
                                reference: { kind: 'PLAN_VERSION', planVersionId: 'base' },
                                scope: 'VERTICAL',
                                target: null,
                                since: new Date('2025-01-01'),
                                until: 'NEVER_EXPIRES',
                                charged: null,
                                floor: null
                            }
                        ]
                    })
                }
            };
        }
    };
});

const { MANUAL, AIRBNB } = OccupancySourceEnum;
const today = getTodayInMarketTimezone();
const inDays = (days: number) => addDaysToDate({ date: today, days });
const basic = (date: string) => date.replaceAll('-', '');

let app: ReturnType<typeof initApp>;
let restoreIndexes: () => Promise<void>;
let ownerId: string;
let complex: SeededComplex;

beforeAll(async () => {
    validateApiEnv();
    await testDb.setup();
    app = initApp();
    restoreIndexes = await allowSeveralUnits();
});

afterAll(async () => {
    await restoreIndexes();
    await testDb.teardown();
});

beforeEach(async () => {
    ownerId = (await createOwner()).id;
    complex = await seedComplex({ ownerId });
});

afterEach(() => {
    plan.broken = false;
    vi.restoreAllMocks();
});

const manage = (method: 'GET' | 'POST' | 'DELETE', unitId: string) =>
    app.request(
        `/api/v1/protected/accommodations/${complex.accommodationId}/units/${unitId}/calendar-export`,
        {
            method,
            headers: actorHeaders({
                id: ownerId,
                permissions: [
                    PermissionEnum.ACCOMMODATION_UPDATE_OWN,
                    PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE
                ]
            })
        }
    );
const feedPath = (token: string) => `/api/v1/public/calendar-exports/${token}.ics`;
const readFeed = (token: string, headers: Record<string, string> = {}) =>
    app.request(feedPath(token), { headers: { 'user-agent': 'vitest', ...headers } });

/** Issues a link over HTTP and returns its token with the whole answer. */
async function issue(unitId: string): Promise<{ readonly token: string; readonly text: string }> {
    const response = await manage('POST', unitId);
    const text = await response.text();
    expect(response.status, text).toBe(201);
    const token = /calendar-exports\/([\w-]{43})\.ics/.exec(text)?.[1];
    if (!token) throw new Error('The answer brings no link');
    return { token, text };
}

const exportRow = async (unitId: string) =>
    (
        await getDb()
            .select()
            .from(accommodationCalendarExport)
            .where(eq(accommodationCalendarExport.unitId, unitId))
    )[0];

describe('one link per unit, over HTTP', () => {
    it('seeing, issuing, regenerating and revoking Coral never change Ceibo', async () => {
        const ceibo = await issue(complex.ceibo);
        const before = await exportRow(complex.ceibo);

        const first = await issue(complex.coral);
        const second = await issue(complex.coral);
        expect((await manage('GET', complex.coral)).status).toBe(200);
        expect((await readFeed(first.token)).status).toBe(404);
        expect((await readFeed(second.token)).status).toBe(200);
        const revoked = await manage('DELETE', complex.coral);
        expect((await revoked.json()).data).toEqual({ revoked: true });

        expect((await readFeed(second.token)).status).toBe(404);
        expect((await (await manage('GET', complex.coral)).json()).data.active).toBe(false);
        expect((await (await manage('GET', complex.ceibo)).json()).data.active).toBe(true);
        expect((await readFeed(ceibo.token)).status).toBe(200);
        expect(await exportRow(complex.ceibo)).toEqual(before);
    });

    it('the file has only the blocks by hand of that unit, without notes or guests', async () => {
        const row = (unitId: string, days: number, extra = {}) => ({
            accommodationId: complex.accommodationId,
            unitId,
            date: inDays(days),
            source: MANUAL,
            note: 'Reserva de Juana Perez 3442-555555',
            eventTitle: 'Juana Perez',
            externalEventId: 'guest-booking-77',
            createdById: ownerId,
            ...extra
        });
        await getDb()
            .insert(accommodationOccupancy)
            .values([
                row(complex.coral, 3),
                row(complex.coral, 4, { source: AIRBNB }),
                row(complex.coral, 5, { isBlocked: false }),
                row(complex.coral, -1),
                row(complex.coral, EXPORT_WINDOW_DAYS + 1),
                row(complex.ceibo, 6)
            ]);

        const body = await (await readFeed((await issue(complex.coral)).token)).text();

        expect(body.match(/DTSTART;VALUE=DATE:\d+/g)).toEqual([
            `DTSTART;VALUE=DATE:${basic(inDays(3))}`
        ]);
        expect(body).not.toMatch(/Juana|3442|guest-booking|Coral|Ceibo/);
        for (const id of [complex.accommodationId, complex.coral, ownerId]) {
            expect(body).not.toContain(id);
        }
        const names = body.split('\r\n').map((line) => line.split(/[:;]/)[0]);
        expect([...new Set(names)].sort()).toEqual(
            [
                '',
                'BEGIN',
                'CALSCALE',
                'DTEND',
                'DTSTAMP',
                'DTSTART',
                'END',
                'METHOD',
                'PRODID',
                'STATUS',
                'SUMMARY',
                'TRANSP',
                'UID',
                'VERSION'
            ].sort()
        );
    });
});

describe('the secret', () => {
    it('is in the answer that issues it and nowhere else, also when something breaks', async () => {
        const seen: unknown[] = [];
        sentry.calls.length = 0;
        registerHook('hos-4089-probe', (entry) => {
            seen.push(entry);
        });
        registerAppLogDbSink();
        const sinks = [
            ...(['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
                vi.spyOn(console, level).mockImplementation(() => undefined)
            ),
            vi.spyOn(process.stdout, 'write'),
            vi.spyOn(process.stderr, 'write')
        ];
        const answers: string[] = [];
        const { token, text } = await issue(complex.coral);
        try {
            answers.push(await (await manage('GET', complex.coral)).text());
            answers.push(await (await readFeed(token)).text());

            plan.broken = true;
            const planDown = await readFeed(token);
            expect(planDown.status).toBe(500);
            answers.push(await planDown.text());
            plan.broken = false;

            await getDb().execute(
                sql`ALTER TABLE accommodation_calendar_export RENAME TO export_away`
            );
            try {
                for (const response of [
                    await readFeed(token),
                    await manage('POST', complex.coral)
                ]) {
                    expect(response.status).toBe(500);
                    answers.push(await response.text());
                }
            } finally {
                await getDb().execute(
                    sql`ALTER TABLE export_away RENAME TO accommodation_calendar_export`
                );
            }
            answers.push(await (await manage('DELETE', complex.coral)).text());
            answers.push(await (await readFeed(token)).text());
            // The log rows and the write audit are stored without being awaited.
            await new Promise((resolve) => setTimeout(resolve, 1000));
        } finally {
            unregisterHook('hos-4089-probe');
            unregisterHook(APP_LOG_SINK_HOOK_NAME);
        }

        expect(text.split(token)).toHaveLength(2);
        expect(answers.join('\n')).not.toContain(token);
        expect(seen.length).toBeGreaterThan(0);
        expect(JSON.stringify(seen)).not.toContain(token);
        expect(JSON.stringify(sinks.map((sink) => sink.mock.calls.map(String)))).not.toContain(
            token
        );
        expect(sentry.calls.filter(([name]) => name === 'captureException')).toHaveLength(3);
        expect(JSON.stringify(sentry.calls)).not.toContain(token);

        const { rows: tables } = await getDb().execute<{ name: string }>(
            sql`SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'`
        );
        const holding: string[] = [];
        let logged = 0;
        for (const { name } of tables) {
            const { rows } = await getDb().execute<{ hits: number; feeds: number }>(
                sql`SELECT count(*) FILTER (WHERE strpos(t::text, ${token}) > 0)::int AS hits,
                           count(*) FILTER (WHERE strpos(t::text, 'calendar-export') > 0)::int AS feeds
                    FROM ${sql.identifier(name)} t`
            );
            if (rows[0]?.hits) holding.push(name);
            if (['app_log_entries', 'account_write_audit'].includes(name)) {
                logged += rows[0]?.feeds ?? 0;
            }
        }
        expect(holding).toEqual([]);
        // The registers did run: without this the scan could be of empty tables.
        expect(logged).toBeGreaterThan(0);
    }, 60_000);

    it('AC-5.7: a deleted unit, a revoked link and an unknown one answer literally the same', async () => {
        const deleted = await issue(complex.coral);
        const revoked = await issue(complex.ceibo);
        const etag = (await readFeed(deleted.token)).headers.get('etag') as string;
        await getDb()
            .update(accommodationUnits)
            .set({ deletedAt: new Date() })
            .where(eq(accommodationUnits.id, complex.coral));
        await manage('DELETE', complex.ceibo);

        /** The whole answer as text. Only ids (the new visitor's too) and the time are masked. */
        const literal = async (token: string, headers?: Record<string, string>) => {
            const response = await readFeed(token, headers);
            const perRequest = ['x-request-id', 'x-correlation-id'];
            const lines = [...response.headers].map(([name, value]) =>
                perRequest.includes(name)
                    ? `${name}: *`
                    : `${name}: ${value.replace(/^hospeda_vid=[0-9a-f-]{36};/, 'hospeda_vid=*;')}`
            );
            const body = (await response.text())
                .replace(/"timestamp":"[^"]+"/, '"timestamp":"*"')
                .replace(/"requestId":"[^"]+"/, '"requestId":"*"');
            return [`${response.status} ${response.statusText}`, ...lines, body].join('\n');
        };

        const unknown = await literal('B'.repeat(43));
        expect(unknown).toMatch(/^404 /);
        expect(unknown).toContain('"code":"NOT_FOUND"');
        expect(await literal(deleted.token)).toBe(unknown);
        expect(await literal(revoked.token)).toBe(unknown);
        expect(await literal(deleted.token, { 'if-none-match': etag })).toBe(unknown);
    });

    it.each([
        ['hidden', { status: 'DRAFT' }],
        ['stored', { status: 'STORED', storedAt: new Date() }],
        ['out of service', { status: 'PUBLISHED', outOfService: true }]
    ] as const)('a unit that is %s still answers its file', async (_name, values) => {
        const { token } = await issue(complex.coral);
        await getDb()
            .update(accommodationUnits)
            .set(values)
            .where(eq(accommodationUnits.id, complex.coral));

        expect((await readFeed(token)).status).toBe(200);
    });
});

it('a converted listing keeps its UIDs through HTTP, also after regenerating', async () => {
    const date = inDays(3);
    await getDb().insert(accommodationOccupancy).values({
        accommodationId: complex.accommodationId,
        unitId: complex.coral,
        date,
        source: MANUAL,
        createdById: ownerId
    });
    const uidOf = async (token: string) =>
        /UID:(\S+)/.exec(await (await readFeed(token)).text())?.[1];
    const own = await uidOf((await issue(complex.coral)).token);
    await getDb()
        .update(accommodationCalendarExport)
        .set({ uidScope: complex.accommodationId })
        .where(eq(accommodationCalendarExport.unitId, complex.coral));

    const converted = await uidOf((await issue(complex.coral)).token);

    // The formula of the code before the units, written out on purpose.
    const { createHash } = await import('node:crypto');
    const formula = (id: string) =>
        `${createHash('sha256').update(`hospeda-ical-export:${id}:${date}`).digest('hex').slice(0, 32)}@hospeda.com.ar`;
    expect(converted).toBe(formula(complex.accommodationId));
    expect(own).toBe(formula(complex.coral));
    const [listing] = await getDb()
        .select({ family: accommodations.family })
        .from(accommodations)
        .where(eq(accommodations.id, complex.accommodationId));
    expect(listing?.family).toBe('COMPLEX');
});
