/**
 * The calendars of listings that are merged, on the production ports (HOS-4055, AC-18.7): what
 * Airbnb reads at the link it already has, and a real sync before, during and after the merge.
 * Only the remote feed is faked. How each row moves is in
 * `packages/service-core/test/integration/services/conversion-move-*.integration.test.ts`.
 *
 * Merging is still refused, so these cases run its steps without that refusal.
 */
import https from 'node:https';
import {
    accommodationCalendarExport,
    accommodationCalendarSync,
    accommodationOccupancy,
    accommodationOccupancyModel,
    accommodations,
    and,
    eq,
    getDb,
    sql
} from '@repo/db';
import {
    LimitKeyEnum,
    OccupancySourceEnum,
    PublicationStatusEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import {
    issueCalendarExport,
    revokeCalendarExport
} from '../../../src/services/calendar-export/calendar-export.service';
import {
    generateCalendarExportToken,
    hashCalendarExportToken
} from '../../../src/services/calendar-export/calendar-export-token';
import { addDaysToDate } from '../../../src/services/calendar-export/ical-feed';
import { getTodayInMarketTimezone } from '../../../src/services/calendar-sync/date-range';
import { syncAccommodationIcalCalendar } from '../../../src/services/ical-calendar/ical-calendar-sync.service';
import { saveIcalConnection } from '../../../src/services/ical-calendar/ical-credential.repository';
import { injectClock } from '../../../src/utils/clock';
import { validateApiEnv } from '../../../src/utils/env';
import { getConversionPorts } from '../../../src/utils/listing-publication/conversion-ports';
import { testDb } from '../../e2e/setup/test-database';
import { allowSeveralUnits, ensureVaultKey } from '../calendar-sync/unit-calendars.helpers';
import {
    acceptedConversion,
    calendarOf,
    commonListing,
    MERGE_STEPS,
    NOW,
    ownerWithUnits
} from './apply-conversion.helpers';
import { ensureAccommodationCatalog } from './publication-routes.helpers';
import { ownerWithPlan } from './unit-publication.helpers';

const remote = vi.hoisted(() => ({
    asked: [] as string[],
    answer: async (_url: string): Promise<unknown> => {
        throw new Error('No calendar may be read');
    }
}));
vi.mock('@repo/utils/safe-fetch', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    safeExternalFetch: async ({ url }: { url: string }) => {
        remote.asked.push(url);
        return remote.answer(url);
    }
}));

const { AIRBNB, BOOKING, GOOGLE_CALENDAR, MANUAL } = OccupancySourceEnum;
const inDays = (days: number) => addDaysToDate({ date: getTodayInMarketTimezone(), days });
const noProvider = () => {
    throw new Error('No provider may be called');
};

let app: ReturnType<typeof initApp>;
let restoreIndexes: () => Promise<void>;
let outgoing: { fetch: ReturnType<typeof vi.fn>; https: ReturnType<typeof vi.spyOn> };

beforeAll(async () => {
    await testDb.setup();
    ensureVaultKey();
    validateApiEnv();
    injectClock({ clock: { now: () => NOW } });
    restoreIndexes = await allowSeveralUnits();
    app = initApp();
});
beforeEach(async () => {
    await testDb.clean();
    await ensureAccommodationCatalog();
    remote.asked = [];
    remote.answer = noProvider as never;
    outgoing = {
        fetch: vi.fn(noProvider),
        https: vi.spyOn(https, 'request').mockImplementation(noProvider)
    };
    vi.stubGlobal('fetch', outgoing.fetch);
});
afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await testDb.clean();
});
afterAll(async () => {
    await restoreIndexes();
    await testDb.teardown();
});

/** What the remote calendar answers: one-night stays, counted from today. */
const stays = (...days: number[]) => ({
    ok: true,
    status: 200,
    body: [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//test//EN',
        ...days.flatMap((offset) => [
            'BEGIN:VEVENT',
            `UID:stay-${offset}`,
            `DTSTART;VALUE=DATE:${inDays(offset).replaceAll('-', '')}`,
            `DTEND;VALUE=DATE:${inDays(offset + 1).replaceAll('-', '')}`,
            'SUMMARY:Reserved',
            'END:VEVENT'
        ]),
        'END:VCALENDAR'
    ].join('\r\n')
});

/** What Airbnb reads at a link. When each event was last written is not part of what is kept. */
async function feedOf(token: string): Promise<string> {
    const response = await app.request(`/api/v1/public/calendar-exports/${token}.ics`, {
        headers: { 'user-agent': 'vitest' }
    });
    const body = await response.text();
    expect(response.status, body).toBe(200);
    return body.replaceAll(/^DTSTAMP:.*$/gm, '');
}

/** Three listings of one place with Airbnb, Google, a link and days, whose merge is accepted. */
async function threeListings() {
    const db = getDb();
    const ownerId = await ownerWithUnits(5);
    const ids: string[] = [];
    for (let index = 0; index < 3; index++) {
        ids.push(await commonListing(ownerId, PublicationStatusEnum.PUBLISHED));
    }
    const [targetId, first, second] = ids as [string, string, string];
    const [{ destinationId } = { destinationId: '' }] = await db
        .select({ destinationId: accommodations.destinationId })
        .from(accommodations)
        .where(eq(accommodations.id, targetId));
    await db
        .update(accommodations)
        .set({ destinationId, location: { street: 'San Martin', number: '100' } as never })
        .where(eq(accommodations.ownerId, ownerId));

    const tokens: Record<string, string> = {};
    for (const [index, accommodationId] of ids.entries()) {
        await saveIcalConnection({
            accommodationId,
            unitId: null,
            provider: AIRBNB,
            feedUrl: `https://calendars.example.test/ical/${index}.ics?s=synthetic`,
            createdById: ownerId
        });
        await db.insert(accommodationCalendarSync).values({
            accommodationId,
            provider: GOOGLE_CALENDAR,
            externalCalendarId: `calendar-${index}`,
            feedDigest: crypto.randomUUID(),
            accessTokenCiphertext: `google-${index}`,
            accessTokenIv: 'iv',
            accessTokenAuthTag: 'tag',
            createdById: ownerId
        });
        const { token } = generateCalendarExportToken();
        tokens[accommodationId] = token;
        await db.insert(accommodationCalendarExport).values({
            accommodationId,
            ownerId,
            tokenDigest: hashCalendarExportToken({ token }).digest
        });
        await db.insert(accommodationOccupancy).values(
            // The same days in every listing, and one of its own.
            (
                [
                    [MANUAL, 25],
                    [MANUAL, 20 + index],
                    [AIRBNB, 11],
                    [GOOGLE_CALENDAR, 13]
                ] as const
            ).map(([source, day]) => ({
                accommodationId,
                date: inDays(day),
                source,
                createdById: ownerId
            }))
        );
    }
    const world = await acceptedConversion(ownerId, targetId, {}, [first, second]);
    return { ...world, ownerId, ids, targetId, first, second, tokens };
}

/** The Airbnb days of a unit, or of a common listing. */
const airbnbDays = async (accommodationId: string, unitId: string | null) =>
    (await calendarOf(accommodationId)).days
        .filter((row) => row.unitId === unitId && row.source === AIRBNB)
        .map(({ date }) => date);

const syncAirbnb = (accommodationId: string, unitId: string | null) =>
    syncAccommodationIcalCalendar({ accommodationId, unitId, provider: AIRBNB });

const waiting = (count: number) =>
    expect
        .poll(
            async () => {
                const { rows } = await getDb().execute(
                    sql`SELECT count(DISTINCT pid)::int AS n FROM pg_stat_activity
                        WHERE datname = current_database() AND wait_event_type = 'Lock'`
                );
                return (rows[0] as { n: number }).n;
            },
            { timeout: 10_000 }
        )
        .toBe(count);

function gate() {
    let open: () => void = () => undefined;
    const opened = new Promise<void>((resolve) => {
        open = resolve;
    });
    return { opened, open };
}

describe('the links the owner pasted', () => {
    it('answer the same events of each listing, and nobody is asked (AC-18.7)', async () => {
        const world = await threeListings();
        const read = () => Promise.all(world.ids.map((id) => feedOf(world.tokens[id] ?? '')));
        const before = await read();
        expect(before.every((feed) => feed.match(/^UID:/gm)?.length === 2)).toBe(true);
        expect(new Set(before).size).toBe(3);

        await world.apply(MERGE_STEPS);

        expect(await read()).toEqual(before);
        expect((await calendarOf(world.targetId)).exports).toHaveLength(3);
        expect(remote.asked).toEqual([]);
        expect(outgoing.fetch).not.toHaveBeenCalled();
        expect(outgoing.https).not.toHaveBeenCalled();
    });

    it('is still refused through the steps the product runs', async () => {
        const world = await threeListings();
        await expect(world.apply()).rejects.toMatchObject({
            code: ServiceErrorCode.NOT_IMPLEMENTED
        });
        expect((await calendarOf(world.first)).connections).toHaveLength(2);
    });
});

describe('the calendars the owner connected', () => {
    it('are read again with the same credential, each one into its unit (AC-18.7)', async () => {
        const world = await threeListings();
        await world.apply(MERGE_STEPS);
        const unitId = world.unitOf(world.second);
        const others = async () =>
            (await calendarOf(world.targetId)).days
                .filter((row) => row.unitId !== unitId)
                .sort((a, b) => a.id.localeCompare(b.id));
        const before = await others();
        expect(before).toHaveLength(8);
        remote.answer = async () => stays(30, 31);

        expect(await syncAirbnb(world.targetId, unitId)).toMatchObject({ status: 'ok' });

        // The address of the third listing, from the credential that moved.
        expect(remote.asked).toEqual(['https://calendars.example.test/ical/2.ics?s=synthetic']);
        expect(await airbnbDays(world.targetId, unitId)).toEqual([inDays(30), inDays(31)]);
        expect(await others()).toEqual(before);
    });
});

describe('the owner on another connection', () => {
    it('that revokes the link of a listing being retired is refused, and the link still answers', async () => {
        const world = await threeListings();
        let asked: Promise<unknown> | undefined;
        await world.apply(
            MERGE_STEPS.map((step) =>
                step.name === 'finish'
                    ? {
                          name: step.name,
                          run: async (ctx) => {
                              asked = revokeCalendarExport({
                                  accommodationId: world.first,
                                  unitId: null
                              });
                              asked.catch(() => undefined);
                              await waiting(1);
                              await step.run(ctx);
                          }
                      }
                    : step
            )
        );

        await expect(asked).rejects.toMatchObject({ code: ServiceErrorCode.NOT_FOUND });
        const { exports } = await calendarOf(world.targetId);
        expect(exports.map(({ revokedAt }) => revokedAt)).toEqual([null, null, null]);
        expect(await feedOf(world.tokens[world.first] ?? '')).toContain('BEGIN:VCALENDAR');
    });

    it.each([
        [
            'a new link',
            (accommodationId: string, ownerId: string) =>
                issueCalendarExport({ accommodationId, unitId: null, ownerId })
        ],
        [
            'a new connection',
            (accommodationId: string, ownerId: string) =>
                saveIcalConnection({
                    accommodationId,
                    unitId: null,
                    provider: BOOKING,
                    feedUrl: 'https://calendars.example.test/ical/new.ics',
                    createdById: ownerId
                })
        ]
    ])('that asks for %s of a listing being retired is refused, and nothing is left there', async (_what, ask) => {
        const world = await threeListings();
        let asked: Promise<unknown> | undefined;
        await world.apply(
            MERGE_STEPS.map((step) =>
                step.name === 'finish'
                    ? {
                          name: step.name,
                          run: async (ctx) => {
                              asked = ask(world.first, world.ownerId);
                              asked.catch(() => undefined);
                              await waiting(1);
                              await step.run(ctx);
                          }
                      }
                    : step
            )
        );

        await expect(asked).rejects.toMatchObject({ code: ServiceErrorCode.NOT_FOUND });
        expect(await calendarOf(world.first)).toMatchObject({ connections: [], exports: [] });
        expect((await calendarOf(world.targetId)).exports).toHaveLength(3);
    });
});

describe('the photo caps', () => {
    it('are the ones of the plan of the owner, one for the gallery and one for each group', async () => {
        const ownerId = await ownerWithPlan({
            [LimitKeyEnum.MAX_ACCOMMODATIONS]: 1,
            [LimitKeyEnum.MAX_PHOTOS_PER_ACCOMMODATION]: 7,
            [LimitKeyEnum.MAX_PHOTOS_PER_UNIT]: 3
        });
        const listingId = await commonListing(ownerId, PublicationStatusEnum.PUBLISHED);
        expect(await getConversionPorts().readPhotoCaps({ listingId })).toEqual({
            gallery: 7,
            unitGroup: 3
        });
    });
});

describe('a sync on another connection', () => {
    it('that was reading the calendar during the merge writes nothing', async () => {
        const world = await threeListings();
        const reached = gate();
        const release = gate();
        remote.answer = async () => {
            reached.open();
            await release.opened;
            return stays(40);
        };
        const sync = syncAirbnb(world.first, null);
        await reached.opened;
        await world.apply(MERGE_STEPS);
        const before = await calendarOf(world.targetId);
        release.open();

        expect(await sync).toEqual({ status: 'skipped', reason: 'credential-changed' });
        expect((await calendarOf(world.first)).days).toEqual([]);
        expect(await calendarOf(world.targetId)).toEqual(before);
    });

    it('that arrives to write while the merge holds the listings waits, and writes nothing', async () => {
        const world = await threeListings();
        remote.answer = async () => stays(40);
        let sync: ReturnType<typeof syncAirbnb> | undefined;
        await world.apply(
            MERGE_STEPS.map((step) =>
                step.name === 'calendars'
                    ? {
                          name: step.name,
                          run: async (ctx) => {
                              // Before the move: the old connection is still where it was.
                              sync = syncAirbnb(world.first, null);
                              await waiting(1);
                              await step.run(ctx);
                          }
                      }
                    : step
            )
        );

        expect(await sync).toEqual({ status: 'skipped', reason: 'credential-changed' });
        expect((await calendarOf(world.first)).days).toEqual([]);
        expect(await airbnbDays(world.targetId, world.unitOf(world.first))).toEqual([inDays(11)]);
    });

    it('that was writing first ends, and what it wrote moves too', async () => {
        const world = await threeListings();
        let merge: Promise<unknown> | undefined;
        await getDb().transaction(async (tx) => {
            await accommodationOccupancyModel.replaceFutureSyncOccupancy(
                {
                    accommodationId: world.first,
                    unitId: null,
                    source: AIRBNB,
                    fromDate: inDays(0),
                    rows: [{ date: inDays(40), externalEventId: 'late' }],
                    createdById: world.ownerId
                },
                tx as never
            );
            merge = world.apply(MERGE_STEPS);
            await waiting(1);
        });
        await merge;

        expect((await calendarOf(world.first)).days).toEqual([]);
        expect(await airbnbDays(world.targetId, world.unitOf(world.first))).toEqual([inDays(40)]);
        const [row] = await getDb()
            .select({ unitId: accommodationCalendarSync.unitId })
            .from(accommodationCalendarSync)
            .where(
                and(
                    eq(accommodationCalendarSync.accommodationId, world.targetId),
                    eq(accommodationCalendarSync.unitId, world.unitOf(world.first)),
                    eq(accommodationCalendarSync.provider, AIRBNB)
                )
            );
        expect(row).toBeDefined();
    });
});
