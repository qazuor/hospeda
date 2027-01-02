/**
 * The statistics by unit group, on a real database (HOS-4123, US-13). The service opens its own
 * transaction, so the rows are committed and deleted afterwards.
 */
import { accommodationUnitGroups, accommodationUnits, sql } from '@repo/db';
import {
    type ConversationStatusEnum,
    EntityInteractionKindEnum,
    OccupancySourceEnum,
    OwnerUnitStatsSchema,
    PermissionEnum,
    UNIT_STATS_WINDOW_DAYS,
    VerticalEnum
} from '@repo/schemas';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { suspendLegacyUnitUniques } from '../../../../db/test/integration/helpers/drop-legacy-unit-uniques';
import { UnitDeletionService, UnitStatsService } from '../../../src/services/accommodation-unit';
import { ListingEngagementService } from '../../../src/services/listingEngagement/listingEngagement.service';
import type { Actor } from '../../../src/types';
import { createActor } from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { closeServiceTestPool, getServiceTestDb } from './helpers';
import {
    addGroup,
    addUnit,
    ask,
    cleanStatsComplex,
    INSIDE,
    ids,
    interact,
    LONG_AGO,
    occupy,
    onAnotherComplex,
    seedStatsComplex,
    setListing
} from './unit-stats.fixtures';

/** 23:30 of May 10th in Argentina, already the 11th in UTC. */
const NOW = new Date('2030-05-11T02:30:00.000Z');
/** The window of 30 Argentina days that ends that day. */
const FROM = '2030-04-11';
const TO = '2030-05-10';
const WINDOW_START = new Date('2030-04-11T03:00:00.000Z');
const { UNIT_GROUP_VIEW, WHATSAPP_CLICK, PHONE_CLICK } = EntityInteractionKindEnum;
const { MANUAL, AIRBNB } = OccupancySourceEnum;

let service: UnitStatsService;
let restoreUniques: () => Promise<void>;
let owner: Actor;

const get = (actor = owner) =>
    service.get({ actor, accommodationId: ids.accommodationId, days: UNIT_STATS_WINDOW_DAYS });

/** Reads the statistics, which must be what the route may answer. */
async function read() {
    const { data, error } = await get();
    if (!data) throw new Error(`Not read: ${error?.message}`);
    expect(OwnerUnitStatsSchema.strict().parse(data)).toEqual(data);
    return data;
}

/** The row of a group. */
async function rowOf(groupId: string) {
    return (await read()).groups.find((group) => group.groupId === groupId);
}

beforeAll(async () => {
    restoreUniques = await suspendLegacyUnitUniques({ db: getServiceTestDb() });
    service = new UnitStatsService({ logger: createLoggerMock() }, { now: () => NOW });
});

beforeEach(async () => {
    await seedStatsComplex();
    owner = createActor({ id: ids.userId, permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN] });
});

afterEach(async () => {
    vi.restoreAllMocks();
    await cleanStatsComplex();
});

afterAll(async () => {
    await restoreUniques();
    await closeServiceTestPool();
});

describe('what the owner sees (AC-13.2)', () => {
    it('has every live group in the owner order, with its four figures or zeros', async () => {
        const second = await addGroup('Para 2', 2);
        const first = await addGroup('Para 4', 1);
        const unit = await addUnit(first);
        await occupy(unit, ['2030-05-01', '2030-05-02', '2030-05-03']);
        await interact(UNIT_GROUP_VIEW, first);
        await interact(UNIT_GROUP_VIEW, first, { visitorHash: 'v2' });
        await interact(WHATSAPP_CLICK, first);
        await ask([first]);

        expect(await read()).toEqual({
            from: FROM,
            to: TO,
            unitNoun: 'CABIN',
            totals: { inquiries: 1, whatsappClicks: 1, occupancyPct: 10 },
            generalInquiries: 0,
            groups: [
                {
                    groupId: first,
                    name: 'Para 4',
                    opened: 2,
                    inquiries: 1,
                    whatsappClicks: 1,
                    occupiedNights: 3,
                    possibleNights: 30,
                    occupancyPct: 10
                },
                {
                    groupId: second,
                    name: 'Para 2',
                    opened: 0,
                    inquiries: 0,
                    whatsappClicks: 0,
                    occupiedNights: 0,
                    possibleNights: 0,
                    occupancyPct: null
                }
            ]
        });
    });

    it('has nothing of another listing', async () => {
        const unit = await addUnit(await addGroup('Para 4'));
        await occupy(unit, ['2030-05-01']);
        const before = await read();

        await onAnotherComplex(async () => {
            const group = await addGroup('Ajeno');
            await occupy(await addUnit(group), ['2030-05-01', '2030-05-02']);
            await interact(UNIT_GROUP_VIEW, group);
            await interact(WHATSAPP_CLICK, group);
            await interact(WHATSAPP_CLICK, null, { visitorHash: 'v2' });
            await ask([group]);
            await ask(null);
        });

        expect(await read()).toEqual(before);
    });

    it('has nothing of a guest, and no id of a conversation or a unit', async () => {
        const group = await addGroup('Para 4');
        const unit = await addUnit(group, { name: 'Nombre interno' });
        await occupy(unit, ['2030-05-01']);
        const inquiry = await ask([group]);

        const answer = JSON.stringify(await read());

        for (const secret of ['Juana', 'guest.test', 'Nombre interno', inquiry, unit])
            expect(answer).not.toContain(secret);
    });

    it('answers a complex without groups', async () => {
        expect(await read()).toMatchObject({
            totals: { inquiries: 0, whatsappClicks: 0, occupancyPct: null },
            generalInquiries: 0,
            groups: []
        });
    });

    it('answers NOT_FOUND to a stranger and for a deleted listing, and 422 for a common one', async () => {
        const stranger = createActor({
            id: crypto.randomUUID(),
            permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN]
        });
        expect((await get(stranger)).error?.code).toBe('NOT_FOUND');

        await setListing({ family: 'SINGLE', unitNoun: null });
        expect((await get(stranger)).error?.code).toBe('NOT_FOUND');
        expect((await get()).error?.code).toBe('FAMILY_HAS_NO_UNITS');

        await setListing({ deletedAt: new Date() });
        expect((await get()).error?.code).toBe('NOT_FOUND');
    });
});

describe('inquiries', () => {
    it('keeps the general ones apart, and in the total (AC-13.3)', async () => {
        const group = await addGroup('Para 4');
        await ask(null);
        await ask([]);
        await ask([group]);

        expect(await read()).toMatchObject({
            totals: { inquiries: 3 },
            generalInquiries: 2,
            groups: [{ inquiries: 1 }]
        });
    });

    it('counts a combination once in each group and once in the total (AC-13.4)', async () => {
        const a = await addGroup('A', 0);
        const b = await addGroup('B', 1);
        await ask([a, b]);
        await ask([b]);
        // An old row may repeat a group.
        await ask([a, a]);

        expect(await read()).toMatchObject({
            totals: { inquiries: 3 },
            generalInquiries: 0,
            groups: [{ inquiries: 2 }, { inquiries: 2 }]
        });
    });

    it('leaves out the deleted and the unverified ones, as the other panels', async () => {
        const group = await addGroup('Para 4');
        await ask([group], { deletedAt: INSIDE });
        await ask([group], { status: 'PENDING_VERIFICATION' as ConversationStatusEnum });
        await ask(null, { status: 'PENDING_VERIFICATION' as ConversationStatusEnum });
        await ask([group], { status: 'CLOSED' as ConversationStatusEnum });

        expect(await read()).toMatchObject({
            totals: { inquiries: 1 },
            generalInquiries: 0,
            groups: [{ inquiries: 1 }]
        });
    });
});

describe('openings and clicks', () => {
    it('counts an opening per visitor and local day, and a click per visitor and half hour', async () => {
        const group = await addGroup('Para 4');
        // 21:30 and 23:30 of May 1st in Argentina: one day there, two in UTC.
        for (const at of ['2030-05-02T00:30:00Z', '2030-05-02T02:30:00Z', '2030-05-02T03:30:00Z'])
            await interact(UNIT_GROUP_VIEW, group, { occurredAt: new Date(at) });
        for (const at of ['2030-05-01T15:00:00Z', '2030-05-01T15:10:00Z', '2030-05-01T15:40:00Z'])
            await interact(WHATSAPP_CLICK, group, { occurredAt: new Date(at) });

        expect(await rowOf(group)).toMatchObject({ opened: 2, whatsappClicks: 2 });
    });

    it('has in the total the clicks outside any group, and one visitor once', async () => {
        const a = await addGroup('A', 0);
        const b = await addGroup('B', 1);
        await interact(WHATSAPP_CLICK, a);
        await interact(WHATSAPP_CLICK, b);
        await interact(WHATSAPP_CLICK, null, { visitorHash: 'v2' });
        await interact(PHONE_CLICK, null, { visitorHash: 'v3' });

        const stats = await read();

        expect(stats.groups.map(({ whatsappClicks }) => whatsappClicks)).toEqual([1, 1]);
        expect(stats.totals.whatsappClicks).toBe(2);
        const engagement = await new ListingEngagementService().getForOwner({
            ownerUserId: ids.userId,
            vertical: VerticalEnum.ACCOMMODATION,
            listingId: ids.accommodationId,
            window: '30d',
            now: NOW
        });
        expect(engagement.clicks.byKind.WHATSAPP_CLICK?.total).toBe(stats.totals.whatsappClicks);
    });
});

describe('a deleted group (AC-13.6)', () => {
    it('leaves the rows, and no total goes down', async () => {
        const kept = await addGroup('Queda', 0);
        const gone = await addGroup('Se va', 1);
        await addUnit(kept);
        const unit = await addUnit(gone);
        await occupy(unit, ['2030-05-01', '2030-05-02', '2030-05-03']);
        await interact(WHATSAPP_CLICK, gone);
        await ask([gone]);
        const before = await read();
        expect(before.totals).toEqual({ inquiries: 1, whatsappClicks: 1, occupancyPct: 5 });

        const deletion = new UnitDeletionService(
            { logger: createLoggerMock() },
            // Early on the 11th: the whole window is behind.
            { now: () => new Date('2030-05-11T04:00:00.000Z') }
        );
        const { error } = await deletion.deleteGroup({
            actor: owner,
            accommodationId: ids.accommodationId,
            groupId: gone
        });
        expect(error).toBeUndefined();

        const after = await read();
        expect(after.totals).toEqual(before.totals);
        expect(after.generalInquiries).toBe(0);
        expect(after.groups.map(({ groupId }) => groupId)).toEqual([kept]);
    });
});

describe('occupancy', () => {
    it('divides by the nights since the first publication (AC-13.7)', async () => {
        const group = await addGroup('Para 4');
        // 23:30 of May 1st in Argentina: ten nights with today, not nine.
        const unit = await addUnit(group, {
            firstPublishedAt: new Date('2030-05-02T02:30:00.000Z')
        });
        await occupy(unit, ['2030-05-01', '2030-05-02', '2030-05-09', '2030-05-10']);
        // Blocked before it was published, and after today.
        await occupy(unit, ['2030-04-30', '2030-05-11']);

        expect(await rowOf(group)).toMatchObject({
            possibleNights: 10,
            occupiedNights: 4,
            occupancyPct: 40
        });
    });

    it('counts once a night taken by hand and by a calendar', async () => {
        const group = await addGroup('Para 4');
        const unit = await addUnit(group);
        await occupy(unit, ['2030-05-01', '2030-05-02']);
        await occupy(unit, ['2030-05-01', '2030-05-02', '2030-05-03'], AIRBNB);
        await occupy(unit, ['2030-05-04'], MANUAL, false);

        expect(await rowOf(group)).toMatchObject({ occupiedNights: 3, occupancyPct: 10 });
    });

    it('is 100 and never more when every night is taken twice', async () => {
        const group = await addGroup('Para 4');
        const nights = Array.from({ length: 40 }, (_, day) =>
            new Date(Date.UTC(2030, 3, 6 + day)).toISOString().slice(0, 10)
        );
        for (const unit of [await addUnit(group), await addUnit(group)]) {
            await occupy(unit, nights);
            await occupy(unit, nights, AIRBNB);
        }

        expect(await read()).toMatchObject({
            totals: { occupancyPct: 100 },
            groups: [{ possibleNights: 60, occupiedNights: 60, occupancyPct: 100 }]
        });
    });

    it('is null, not 0, for units never published, and they add no nights', async () => {
        const group = await addGroup('Para 4');
        const draft = await addUnit(group, { status: 'DRAFT', firstPublishedAt: null });
        await occupy(draft, ['2030-05-01']);
        expect(await read()).toMatchObject({
            totals: { occupancyPct: null },
            groups: [{ possibleNights: 0, occupiedNights: 0, occupancyPct: null }]
        });

        await addUnit(group);
        expect(await rowOf(group)).toMatchObject({ possibleNights: 30, occupancyPct: 0 });
    });

    it('keeps counting a unit out of service, hidden or stored by the plan', async () => {
        const group = await addGroup('Para 4');
        await addUnit(group, { outOfService: true });
        await addUnit(group, { status: 'DRAFT' });
        const stored = await addUnit(group, { status: 'STORED', storedAt: INSIDE });
        await occupy(stored, ['2030-05-05']);

        expect(await rowOf(group)).toMatchObject({ possibleNights: 90, occupiedNights: 1 });
    });

    it('counts a deleted unit until the day before its deletion', async () => {
        const group = await addGroup('Para 4');
        await addUnit(group);
        const gone = await addUnit(group, {
            status: 'DRAFT',
            // 22:00 of April 20th in Argentina: nine nights, from the 11th to the 19th.
            deletedAt: new Date('2030-04-21T01:00:00.000Z')
        });
        await occupy(gone, ['2030-04-19', '2030-04-20']);
        await addUnit(group, { status: 'DRAFT', deletedAt: LONG_AGO });

        expect(await rowOf(group)).toMatchObject({ possibleNights: 39, occupiedNights: 1 });
    });
});

describe('the window', () => {
    it('starts at the local midnight of its first day, for every source', async () => {
        const group = await addGroup('Para 4');
        const unit = await addUnit(group);
        const justBefore = new Date(WINDOW_START.getTime() - 1);
        for (const [visitorHash, occurredAt] of [
            ['out', justBefore],
            ['in', WINDOW_START]
        ] as const) {
            await interact(UNIT_GROUP_VIEW, group, { visitorHash, occurredAt });
            await interact(WHATSAPP_CLICK, group, { visitorHash, occurredAt });
            await ask([group], { createdAt: occurredAt });
        }
        await occupy(unit, ['2030-04-10', FROM, TO, '2030-05-11']);

        expect(await rowOf(group)).toMatchObject({
            opened: 1,
            whatsappClicks: 1,
            inquiries: 1,
            possibleNights: 30,
            occupiedNights: 2
        });
    });

    it('moves one day at the midnight of Argentina, not at the one of UTC', async () => {
        const at = async (now: string) => {
            const { data } = await new UnitStatsService(
                { logger: createLoggerMock() },
                { now: () => new Date(now) }
            ).get({ actor: owner, accommodationId: ids.accommodationId, days: 30 });
            return [data?.from, data?.to];
        };

        expect(await at('2030-05-11T00:00:00.000Z')).toEqual([FROM, TO]);
        expect(await at('2030-05-11T02:59:59.999Z')).toEqual([FROM, TO]);
        expect(await at('2030-05-11T03:00:00.000Z')).toEqual(['2030-04-12', '2030-05-11']);
    });
});

describe('the size of the complex', () => {
    /** Counts the statements of one read, without the ones of the transaction. */
    async function countStatements(): Promise<number> {
        const spy = vi.spyOn(Client.prototype, 'query');
        await read();
        const texts = spy.mock.calls.map(([query]) => {
            const given = query as unknown as string | { text: string };
            return typeof given === 'string' ? given : given.text;
        });
        spy.mockRestore();
        return texts.filter((text) => !/^(begin|commit|set )/i.test(text.trim())).length;
    }

    it('takes four queries, with one group and with 50 groups of 300 units', async () => {
        const db = getServiceTestDb();
        const { accommodationId, userId } = ids;
        await addUnit(await addGroup('Uno'));
        expect(await countStatements()).toBe(4);

        const groups = await db
            .insert(accommodationUnitGroups)
            .values(
                Array.from({ length: 49 }, (_, index) => ({
                    accommodationId,
                    name: `Grupo ${index}`,
                    sortOrder: index + 1
                }))
            )
            .returning({ id: accommodationUnitGroups.id });
        await db.insert(accommodationUnits).values(
            Array.from({ length: 299 }, (_, index) => ({
                accommodationId,
                unitGroupId: groups[index % groups.length]?.id ?? '',
                name: `Unidad ${index}`,
                status: 'PUBLISHED' as const,
                firstPublishedAt: LONG_AGO
            }))
        );
        await db.execute(sql`
            INSERT INTO accommodation_occupancy (accommodation_id, unit_id, date, source, created_by_id)
            SELECT ${accommodationId}::uuid, u.id, d::date, 'MANUAL', ${userId}::uuid
            FROM accommodation_unit u,
                 generate_series('2029-12-01'::date, '2030-07-01'::date, interval '1 day') d
            WHERE u.accommodation_id = ${accommodationId}::uuid
        `);

        expect(await countStatements()).toBe(4);
        const stats = await read();
        expect(stats.groups).toHaveLength(50);
        expect(stats.groups.reduce((sum, { occupiedNights }) => sum + occupiedNights, 0)).toBe(
            300 * 30
        );
    });
});

describe('a common listing', () => {
    it('keeps its statistics as they were', async () => {
        await setListing({ family: 'SINGLE', unitNoun: null });
        await interact(WHATSAPP_CLICK, null);
        await interact(PHONE_CLICK, null, { visitorHash: 'v2' });
        await ask(null);

        const { clicks } = await new ListingEngagementService().getForOwner({
            ownerUserId: ids.userId,
            vertical: VerticalEnum.ACCOMMODATION,
            listingId: ids.accommodationId,
            window: '30d',
            now: NOW
        });

        expect(clicks.total).toBe(2);
        expect(clicks.byKind).toMatchObject({
            WHATSAPP_CLICK: { unique: 1, total: 1 },
            PHONE_CLICK: { unique: 1, total: 1 }
        });
        expect(clicks.byKind).not.toHaveProperty(UNIT_GROUP_VIEW);
        expect(clicks.daily.at(-1)?.date).toBe(TO);
    });
});
