/**
 * venue.events.change-tracking.test.ts
 *
 * HOS-2269: `replaceVenueEvents` must leave the bookkeeping the
 * `venue-event-change-notices` job reads (`notified_snapshot`,
 * `change_touched_at`) and keep the reminders pointed at the right date, and it
 * must NEVER write `suspended_for_date`.
 *
 * The event model is an in-memory fake (same as `venue.events.replace.test.ts`)
 * and the subscription model records its calls. No live DB is touched.
 */

const store = new Map<string, Record<string, unknown>>();
let nextId = 1;
const updates: Record<string, unknown>[] = [];
const rearmCalls: { venueEventId: string; remindForDate: string }[] = [];

const matches = (row: Record<string, unknown>, where: Record<string, unknown>): boolean =>
    Object.entries(where).every(([key, value]) => row[key] === value);

const mockEventModel = {
    findAll: vi.fn(async (where: Record<string, unknown>) => ({
        items: [...store.values()].filter((row) => matches(row, where)).map((row) => ({ ...row })),
        total: 0
    })),
    create: vi.fn(async (data: Record<string, unknown>) => {
        const id = `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`;
        const row = { createdAt: new Date('2030-01-01T00:00:00Z'), ...data, id };
        store.set(id, row);
        return row;
    }),
    update: vi.fn(async (where: Record<string, unknown>, data: Record<string, unknown>) => {
        updates.push(data);
        const row = [...store.values()].find((r) => matches(r, where));
        if (!row) return null;
        Object.assign(row, data);
        return row;
    }),
    hardDelete: vi.fn(async () => 0)
};

const mockSubscriptionModel = {
    rearmForNewDate: vi.fn(async (input: { venueEventId: string; remindForDate: string }) => {
        rearmCalls.push({ venueEventId: input.venueEventId, remindForDate: input.remindForDate });
    })
};

vi.mock('@repo/db', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/db')>();
    return {
        ...actual,
        VenueEventModel: vi.fn(function () {
            return mockEventModel;
        }),
        VenueEventSubscriptionModel: vi.fn(function () {
            return mockSubscriptionModel;
        }),
        withTransaction: (fn: (tx: unknown) => Promise<unknown>) => fn({})
    };
});

vi.mock('../../../src/services/listing/listing-owner-act', () => ({
    recordListingSubEntityEdit: vi.fn(async () => undefined)
}));
vi.mock('../../../src/services/venue-guest-list/venue-guest-list.event-guard', () => ({
    prepareEventsForDeletion: vi.fn(async () => undefined)
}));
vi.mock('../../../src/services/venue/venue.permissions', () => ({
    checkVenueCanEditFaqs: vi.fn()
}));

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { replaceVenueEvents } from '../../../src/services/venue/venue.events';
import type { Actor } from '../../../src/types';

const VENUE_ID = '11111111-1111-4111-8111-111111111111';
const ACTOR_ID = '33333333-3333-4333-8333-333333333333';
const ACTOR = { id: ACTOR_ID, role: 'USER', permissions: [] } as unknown as Actor;
const MODEL = {
    findById: vi.fn(async () => ({ id: VENUE_ID, ownerId: ACTOR_ID, deletedAt: null }))
} as unknown as Parameters<typeof replaceVenueEvents>[0];
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

/** Sunday 2026-12-20 12:00 in Buenos Aires. */
const NOW = new Date('2026-12-20T15:00:00Z');

/** The state the subscribers were told: Fridays at 21:00. */
const SNAPSHOT = {
    recurrence: 'weekly',
    date: null,
    weekday: 5,
    startTime: '21:00',
    endTime: null,
    suspendedForDate: null
};

const seed = (over: Record<string, unknown> = {}) => {
    store.set(A, {
        id: A,
        venueId: VENUE_ID,
        title: 'Viernes de jazz',
        description: null,
        recurrence: 'weekly',
        date: null,
        weekday: 5,
        startTime: '21:00:00',
        endTime: null,
        ticketUrl: null,
        suspendedForDate: null,
        isActive: true,
        displayOrder: 0,
        notifiedSnapshot: { ...SNAPSHOT },
        changeTouchedAt: null,
        lastChangeNoticeAt: null,
        createdAt: new Date('2026-01-01T00:00:00Z'),
        updatedAt: new Date('2026-01-01T00:00:00Z'),
        createdById: ACTOR_ID,
        updatedById: ACTOR_ID,
        ...over
    });
};

const entry = (over: Record<string, unknown> = {}) => ({
    id: A,
    title: 'Viernes de jazz',
    recurrence: 'weekly' as const,
    weekday: 5,
    startTime: '21:00',
    isActive: true,
    ...over
});

const save = (events: ReturnType<typeof entry>[]) =>
    replaceVenueEvents(MODEL, ACTOR, { venueId: VENUE_ID, agenda: { events } });

describe('replaceVenueEvents: change tracking (HOS-2269)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(NOW);
        store.clear();
        updates.length = 0;
        rearmCalls.length = 0;
        nextId = 1;
        vi.clearAllMocks();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('a new event is born with its own state as the snapshot and nothing pending', async () => {
        const result = await replaceVenueEvents(MODEL, ACTOR, {
            venueId: VENUE_ID,
            agenda: { events: [{ ...entry(), id: undefined }] }
        });

        expect(result.error).toBeUndefined();
        const created = [...store.values()][0];
        expect(created?.notifiedSnapshot).toStrictEqual(SNAPSHOT);
        expect(created?.changeTouchedAt).toBeNull();
    });

    it('a material edit stamps change_touched_at and leaves the snapshot alone (AC-1)', async () => {
        seed();

        await save([entry({ startTime: '22:00' })]);

        expect(updates[0]).toMatchObject({ changeTouchedAt: NOW });
        expect(updates[0]).not.toHaveProperty('notifiedSnapshot');
    });

    it.each([
        ['title', { title: 'Viernes de blues' }],
        ['description', { description: 'Con invitados' }],
        ['ticket link', { ticketUrl: 'https://www.passline.com/e/jazz' }]
    ])('a %s edit does not touch change_touched_at (AC-2)', async (_label, over) => {
        seed();

        await save([entry(over)]);

        expect(updates[0]).not.toHaveProperty('changeTouchedAt');
    });

    it('a material edit on a PARKED event advances the snapshot and stamps nothing (HOS-2269)', async () => {
        seed({ isActive: false });

        await save([entry({ startTime: '22:00', isActive: false })]);

        expect(updates[0]).toMatchObject({
            changeTouchedAt: null,
            notifiedSnapshot: { ...SNAPSHOT, startTime: '22:00' }
        });
    });

    it('parking an event with a pending change clears it and absorbs it in the snapshot', async () => {
        seed({ startTime: '22:00:00', changeTouchedAt: new Date('2026-12-20T14:55:00Z') });

        await save([entry({ startTime: '22:00', isActive: false })]);

        expect(updates[0]).toMatchObject({
            changeTouchedAt: null,
            notifiedSnapshot: { ...SNAPSHOT, startTime: '22:00' }
        });
    });

    it('a title edit does not clear a change that is already pending', async () => {
        const pending = new Date('2026-12-20T14:50:00Z');
        seed({ startTime: '22:00:00', changeTouchedAt: pending });

        await save([entry({ startTime: '22:00', title: 'Viernes de blues' })]);

        expect(updates[0]).not.toHaveProperty('changeTouchedAt');
        expect(store.get(A)?.changeTouchedAt).toStrictEqual(pending);
    });

    it('every further material edit restarts the window (AC-3)', async () => {
        seed();

        await save([entry({ startTime: '22:00' })]);
        vi.setSystemTime(new Date(NOW.getTime() + 4 * 60_000));
        await save([entry({ startTime: '23:00' })]);

        expect(store.get(A)?.changeTouchedAt).toStrictEqual(new Date(NOW.getTime() + 4 * 60_000));
        expect(store.get(A)?.notifiedSnapshot).toStrictEqual(SNAPSHOT);
    });

    it('going back to the snapshot clears the pending change (AC-4)', async () => {
        seed({ startTime: '22:00:00', changeTouchedAt: new Date('2026-12-20T14:55:00Z') });

        await save([entry({ startTime: '21:00' })]);

        expect(updates[0]).toMatchObject({ changeTouchedAt: null });
    });

    it('an event from before the feature gets the PRE-edit state as its snapshot', async () => {
        seed({ notifiedSnapshot: null });

        await save([entry({ startTime: '22:00' })]);

        expect(updates[0]).toMatchObject({ notifiedSnapshot: SNAPSHOT, changeTouchedAt: NOW });
    });

    it('an old event edited in a non-material way only gets its snapshot', async () => {
        seed({ notifiedSnapshot: null });

        await save([entry({ title: 'Otro nombre' })]);

        expect(updates[0]).toMatchObject({ notifiedSnapshot: SNAPSHOT });
        expect(updates[0]).not.toHaveProperty('changeTouchedAt');
    });

    it('never writes suspended_for_date: the PUT cannot overwrite a suspension', async () => {
        seed({ suspendedForDate: '2026-12-25' });

        await save([entry({ title: 'Viernes de blues' })]);

        expect(updates[0]).not.toHaveProperty('suspendedForDate');
        expect(store.get(A)?.suspendedForDate).toBe('2026-12-25');
    });
});

describe('replaceVenueEvents: reminders follow the next date (HOS-2269 AC-13)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(NOW);
        store.clear();
        updates.length = 0;
        rearmCalls.length = 0;
        vi.clearAllMocks();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('re-arms the subscriptions when a weekly event moves to another weekday', async () => {
        seed();

        await save([entry({ weekday: 6 })]);

        expect(rearmCalls).toStrictEqual([{ venueEventId: A, remindForDate: '2026-12-26' }]);
    });

    it('re-arms when a one-off event moves to another date', async () => {
        seed({
            recurrence: 'once',
            date: '2026-12-25',
            weekday: null,
            notifiedSnapshot: { ...SNAPSHOT, recurrence: 'once', date: '2026-12-25', weekday: null }
        });

        await save([
            {
                id: A,
                title: 'Cena show',
                recurrence: 'once' as never,
                date: '2026-12-30',
                startTime: '21:00',
                isActive: true
            } as never
        ]);

        expect(rearmCalls).toStrictEqual([{ venueEventId: A, remindForDate: '2026-12-30' }]);
    });

    it('does not touch the subscriptions when only the hour changes', async () => {
        seed();

        await save([entry({ startTime: '22:00' })]);

        expect(rearmCalls).toStrictEqual([]);
    });
});
