/**
 * venue.event-suspension.test.ts
 *
 * HOS-2269 spec 6.2: suspending the next date of an event, lifting it, and the
 * notice bookkeeping each of them leaves (snapshot / change_touched_at).
 * In-memory fake model, no live DB.
 */

const store = new Map<string, Record<string, unknown>>();
const updates: Record<string, unknown>[] = [];

const matches = (row: Record<string, unknown>, where: Record<string, unknown>): boolean =>
    Object.entries(where).every(([key, value]) => row[key] === value);

const mockEventModel = {
    findOne: vi.fn(async (where: Record<string, unknown>) => {
        const row = [...store.values()].find((r) => matches(r, where));
        return row ? { ...row } : null;
    }),
    update: vi.fn(async (where: Record<string, unknown>, data: Record<string, unknown>) => {
        updates.push(data);
        const row = [...store.values()].find((r) => matches(r, where));
        if (!row) return null;
        Object.assign(row, data);
        return { ...row };
    })
};
const recordEdit = vi.fn(async (_input: unknown) => undefined);

vi.mock('@repo/db', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/db')>();
    return {
        ...actual,
        VenueEventModel: vi.fn(function () {
            return mockEventModel;
        }),
        withTransaction: (fn: (tx: unknown) => Promise<unknown>) => fn({})
    };
});
vi.mock('../../../src/services/listing/listing-owner-act', () => ({
    recordListingSubEntityEdit: (input: unknown) => recordEdit(input)
}));
vi.mock('../../../src/services/venue-guest-list/venue-guest-list.event-guard', () => ({
    prepareEventsForDeletion: vi.fn(async () => undefined)
}));
vi.mock('../../../src/services/venue/venue.permissions', () => ({
    checkVenueCanEditFaqs: vi.fn()
}));

import { ServiceErrorCode } from '@repo/schemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    resumeVenueEvent,
    suspendVenueEvent
} from '../../../src/services/venue/venue.event-suspension';
import type { Actor } from '../../../src/types';

const VENUE_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_VENUE_ID = '22222222-2222-4222-8222-222222222222';
const ACTOR_ID = '33333333-3333-4333-8333-333333333333';
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ACTOR = { id: ACTOR_ID, role: 'USER', permissions: [] } as unknown as Actor;
const MODEL = {
    findById: vi.fn(async () => ({ id: VENUE_ID, ownerId: ACTOR_ID, deletedAt: null }))
} as unknown as Parameters<typeof suspendVenueEvent>[0];

/** Sunday 2026-12-20 12:00 in Buenos Aires. */
const NOW = new Date('2026-12-20T15:00:00Z');
const SNAPSHOT = {
    recurrence: 'weekly',
    date: null,
    weekday: 5,
    startTime: '21:00',
    endTime: null,
    suspendedForDate: null
};

const seed = (over: Record<string, unknown> = {}, venueId = VENUE_ID) => {
    store.set(A, {
        id: A,
        venueId,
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
        ...over
    });
};

const input = { venueId: VENUE_ID, eventId: A };

describe('suspendVenueEvent / resumeVenueEvent (HOS-2269)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(NOW);
        store.clear();
        updates.length = 0;
        vi.clearAllMocks();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('suspends the NEXT occurrence of a weekly event and stamps the change (AC-5)', async () => {
        seed();

        const result = await suspendVenueEvent(MODEL, ACTOR, input);

        expect(result.error).toBeUndefined();
        expect(result.data?.event.suspendedForDate).toBe('2026-12-25');
        expect(updates[0]).toMatchObject({ suspendedForDate: '2026-12-25', changeTouchedAt: NOW });
        expect(updates[0]).not.toHaveProperty('notifiedSnapshot');
        expect(recordEdit).toHaveBeenCalledTimes(1);
    });

    it('suspends a one-off event on its own date', async () => {
        seed({
            recurrence: 'once',
            date: '2026-12-27',
            weekday: null,
            notifiedSnapshot: { ...SNAPSHOT, recurrence: 'once', date: '2026-12-27', weekday: null }
        });

        const result = await suspendVenueEvent(MODEL, ACTOR, input);

        expect(result.data?.event.suspendedForDate).toBe('2026-12-27');
    });

    it('answers NOT_FOUND for an event of another venue and writes nothing', async () => {
        seed({}, OTHER_VENUE_ID);

        const suspended = await suspendVenueEvent(MODEL, ACTOR, input);
        const resumed = await resumeVenueEvent(MODEL, ACTOR, input);

        expect(suspended.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(resumed.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(updates).toStrictEqual([]);
    });

    it('answers ALREADY_EXISTS when that date is already suspended', async () => {
        seed({ suspendedForDate: '2026-12-25' });

        const result = await suspendVenueEvent(MODEL, ACTOR, input);

        expect(result.error?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(result.error?.reason).toBe('ALREADY_SUSPENDED');
        expect(updates).toStrictEqual([]);
    });

    it('answers a 422-class VALIDATION_ERROR for a one-off event that already happened', async () => {
        seed({ recurrence: 'once', date: '2026-12-01', weekday: null });

        const result = await suspendVenueEvent(MODEL, ACTOR, input);

        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(result.error?.reason).toBe('NO_NEXT_OCCURRENCE');
        expect(updates).toStrictEqual([]);
    });

    it('a past suspension is inert: the weekly event can be suspended again', async () => {
        seed({ suspendedForDate: '2026-12-18' });

        const result = await suspendVenueEvent(MODEL, ACTOR, input);

        expect(result.error).toBeUndefined();
        expect(result.data?.event.suspendedForDate).toBe('2026-12-25');
    });

    it('resume inside the window returns to the snapshot and cancels the notice (AC-17)', async () => {
        seed({ suspendedForDate: '2026-12-25', changeTouchedAt: new Date('2026-12-20T14:55:00Z') });

        const result = await resumeVenueEvent(MODEL, ACTOR, input);

        expect(result.error).toBeUndefined();
        expect(result.data?.event.suspendedForDate).toBeNull();
        expect(updates[0]).toMatchObject({ suspendedForDate: null, changeTouchedAt: null });
    });

    it('resuming an event that subscribers were told is suspended stamps the change (AC-7)', async () => {
        seed({
            suspendedForDate: '2026-12-25',
            notifiedSnapshot: { ...SNAPSHOT, suspendedForDate: '2026-12-25' }
        });

        const result = await resumeVenueEvent(MODEL, ACTOR, input);

        expect(result.error).toBeUndefined();
        expect(updates[0]).toMatchObject({ suspendedForDate: null, changeTouchedAt: NOW });
    });

    it('answers ALREADY_EXISTS when there is nothing to resume, past suspensions included', async () => {
        seed();
        const never = await resumeVenueEvent(MODEL, ACTOR, input);
        seed({ suspendedForDate: '2026-12-18' });
        const inert = await resumeVenueEvent(MODEL, ACTOR, input);

        expect(never.error?.reason).toBe('NOT_SUSPENDED');
        expect(inert.error?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(updates).toStrictEqual([]);
    });

    it('rejects a malformed id', async () => {
        const result = await suspendVenueEvent(MODEL, ACTOR, { venueId: 'x', eventId: A });

        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
    });
});
