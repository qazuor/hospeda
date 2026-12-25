import {
    EntitlementKeyEnum,
    LimitKeyEnum,
    PermissionEnum,
    PublicationStatusEnum,
    ServiceErrorCode,
    UNLIMITED_LIMIT_VALUE,
    type VenueEventPublic,
    VerticalEnum
} from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types';

const OWNER = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';
const VENUE_A = '33333333-3333-4333-8333-333333333333';
const VENUE_B = '44444444-4444-4444-8444-444444444444';

const mocks = vi.hoisted(() => ({
    getEvents: vi.fn(),
    putEvents: vi.fn(),
    loadFacts: vi.fn(),
    effectiveSet: vi.fn(),
    findActiveEventBoosts: vi.fn()
}));

let actorId = OWNER;
let venueId = VENUE_A;
let actorPermissions: PermissionEnum[] = [];
let entries: Array<{ key: string; value: number }> = [];
let entriesBySubject: Readonly<Record<string, Array<{ key: string; value: number }>>> = {};

vi.mock('@repo/db', async (original) => ({
    ...(await original<typeof import('@repo/db')>()),
    addonInstanceModel: { findActiveEventBoosts: mocks.findActiveEventBoosts }
}));
vi.mock('@repo/service-core', async (original) => ({
    ...(await original<typeof import('@repo/service-core')>()),
    VenueService: class {
        model = {};
    },
    getVenueEvents: mocks.getEvents,
    replaceVenueEvents: mocks.putEvents
}));
vi.mock('../../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        loadFacts: mocks.loadFacts,
        billing: { coverage: async () => ({ covered: false, sources: [{ type: 'BASE' }] }) },
        effectiveSet: mocks.effectiveSet
    })
}));

const { protectedGetVenueEventsRoute } = await import(
    '../../../../src/routes/venue/protected/getEvents'
);
const { protectedPutVenueEventsRoute } = await import(
    '../../../../src/routes/venue/protected/putEvents'
);
const { createErrorHandler } = await import('../../../../src/middlewares/response');

function app() {
    const result = new Hono<AppBindings>();
    result.onError(createErrorHandler());
    result.use((c, next) => {
        c.set('actor', { id: actorId, roles: [], permissions: actorPermissions } as never);
        return next();
    });
    result.route('/', protectedGetVenueEventsRoute);
    result.route('/', protectedPutVenueEventsRoute);
    return result;
}

function plan(input: { manage?: boolean; recurrence?: boolean; maxActive?: number } = {}) {
    const { manage = true, recurrence = true, maxActive = 10 } = input;
    entries = [{ key: EntitlementKeyEnum.EDIT_VENUE_INFO, value: 1 }];
    if (manage) entries.push({ key: EntitlementKeyEnum.MANAGE_VENUE_EVENTS, value: 1 });
    if (recurrence) entries.push({ key: EntitlementKeyEnum.VENUE_EVENT_RECURRENCE, value: 1 });
    if (maxActive !== undefined) {
        entries.push({ key: LimitKeyEnum.MAX_VENUE_ACTIVE_EVENTS, value: maxActive });
    }
}

function uuid(index: number): string {
    return `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, '0')}`;
}

function stored(index: number, overrides: Partial<VenueEventPublic> = {}): VenueEventPublic {
    return {
        id: uuid(index),
        venueId,
        title: `Event ${index}`,
        description: null,
        recurrence: 'once',
        date: '2027-01-10',
        weekday: null,
        startTime: '20:00',
        endTime: '21:00',
        ticketUrl: null,
        suspendedForDate: null,
        isActive: true,
        displayOrder: index,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        ...overrides
    };
}

function input(index: number, overrides: Record<string, unknown> = {}) {
    return {
        title: `Event ${index}`,
        recurrence: 'once',
        date: '2027-01-10',
        startTime: '20:00',
        endTime: '21:00',
        isActive: true,
        ...overrides
    };
}

function asInput(event: VenueEventPublic): Record<string, unknown> {
    return {
        id: event.id,
        title: event.title,
        description: event.description,
        recurrence: event.recurrence,
        date: event.date,
        weekday: event.weekday,
        startTime: event.startTime,
        endTime: event.endTime,
        ticketUrl: event.ticketUrl,
        isActive: event.isActive
    };
}

function weekly(index: number, overrides: Record<string, unknown> = {}) {
    return input(index, { recurrence: 'weekly', date: null, weekday: 2, ...overrides });
}

function put(events: Array<Record<string, unknown>>, id = venueId) {
    return app().request(`/${id}/events`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ events })
    });
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-19T15:00:00.000Z'));
    vi.clearAllMocks();
    mocks.findActiveEventBoosts.mockResolvedValue([]);
    actorId = OWNER;
    venueId = VENUE_A;
    actorPermissions = [];
    entriesBySubject = {};
    plan();
    mocks.loadFacts.mockImplementation(async () => ({
        facts: {
            ownerId: OWNER,
            publicationStatus: PublicationStatusEnum.PUBLISHED,
            businessLines: ['food']
        },
        ownerId: OWNER
    }));
    mocks.effectiveSet.mockImplementation(async ({ userId, vertical }) =>
        rehydrateEffectiveSet({
            version: 1,
            userId,
            vertical,
            hasLiveNonTrialTitle: false,
            inheritsTouristVip: false,
            entries: (entriesBySubject[userId] ?? entries).map((entry) => ({
                ...entry,
                strategy: 'MAX' as const
            }))
        })
    );
    mocks.getEvents.mockResolvedValue({ data: { events: [] } });
    mocks.putEvents.mockResolvedValue({ data: { events: [] } });
});

afterEach(() => {
    vi.useRealTimers();
});

describe('HOS-2263 active-event plan cap', () => {
    it('basic allows one active event and refuses two with complete details', async () => {
        // Arrange
        plan({ recurrence: false, maxActive: 1 });

        // Act
        const allowed = await put([input(1)]);
        const denied = await put([input(1), input(2)]);

        // Assert
        expect(allowed.status).toBe(200);
        expect(denied.status).toBe(403);
        expect((await denied.json()).error).toMatchObject({
            code: ServiceErrorCode.LIMIT_REACHED,
            details: {
                limitKey: LimitKeyEnum.MAX_VENUE_ACTIVE_EVENTS,
                currentCount: 1,
                maxAllowed: 1
            }
        });
        expect(mocks.putEvents).toHaveBeenCalledTimes(1);
    });

    it('does not count inactive or past entries', async () => {
        // Arrange
        plan({ recurrence: false, maxActive: 1 });
        const past = stored(2, { date: '2026-01-01' });
        mocks.getEvents.mockResolvedValue({ data: { events: [past] } });

        // Act
        const response = await put([input(1), input(2, { isActive: false }), asInput(past)]);

        // Assert
        expect(response.status).toBe(200);
    });

    it('counts independently per venue for the same owner', async () => {
        // Arrange
        plan({ recurrence: false, maxActive: 1 });

        // Act
        const first = await put([input(1)], VENUE_A);
        const second = await put([input(1)], VENUE_B);

        // Assert
        expect(first.status).toBe(200);
        expect(second.status).toBe(200);
        expect(mocks.getEvents).toHaveBeenCalledWith(expect.anything(), { venueId: VENUE_A });
        expect(mocks.getEvents).toHaveBeenCalledWith(expect.anything(), { venueId: VENUE_B });
    });

    it('pro allows ten and refuses eleven', async () => {
        // Arrange
        plan({ maxActive: 10 });

        // Act
        const allowed = await put(Array.from({ length: 10 }, (_, index) => input(index)));
        const denied = await put(Array.from({ length: 11 }, (_, index) => input(index)));

        // Assert
        expect(allowed.status).toBe(200);
        expect(denied.status).toBe(403);
        expect((await denied.json()).error.details.maxAllowed).toBe(10);
    });

    it('premium unlimited is bounded only by the existing technical ceiling', async () => {
        // Arrange
        plan({ maxActive: UNLIMITED_LIMIT_VALUE });

        // Act
        const response = await put(Array.from({ length: 30 }, (_, index) => input(index)));

        // Assert
        expect(response.status).toBe(200);
    });

    it('after a downgrade keeps eight or reduces to five, but refuses nine', async () => {
        // Arrange
        plan({ recurrence: false, maxActive: 1 });
        const previous = Array.from({ length: 8 }, (_, index) => stored(index));
        mocks.getEvents.mockResolvedValue({ data: { events: previous } });

        // Act
        const kept = await put(
            previous.map((_event, index) => asInput(stored(index, { title: `Edited ${index}` })))
        );
        const added = await put([...previous.map(asInput), input(9)]);
        const reduced = await put(previous.slice(0, 5).map(asInput));

        // Assert
        expect(kept.status).toBe(200);
        expect(added.status).toBe(403);
        expect((await added.json()).error.details.maxAllowed).toBe(1);
        expect(reduced.status).toBe(200);
        expect(mocks.putEvents).toHaveBeenCalledTimes(2);
    });

    it('a missing limit key counts as zero only when active events increase', async () => {
        // Arrange
        plan({ recurrence: false });
        entries = entries.filter(({ key }) => key !== LimitKeyEnum.MAX_VENUE_ACTIVE_EVENTS);

        // Act
        const response = await put([input(1)]);

        // Assert
        expect(response.status).toBe(403);
        expect((await response.json()).error).toMatchObject({
            code: ServiceErrorCode.LIMIT_REACHED,
            details: { maxAllowed: 0 }
        });
    });

    it('missing manage_venue_events wins over the limit, while emptying stays allowed', async () => {
        // Arrange
        plan({ manage: false, recurrence: false, maxActive: 0 });

        // Act
        const denied = await put([input(1)]);
        const emptied = await put([]);

        // Assert
        expect(denied.status).toBe(403);
        expect((await denied.json()).error).toMatchObject({
            code: ServiceErrorCode.ENTITLEMENT_REQUIRED,
            details: { entitlementKey: EntitlementKeyEnum.MANAGE_VENUE_EVENTS }
        });
        expect(emptied.status).toBe(200);
    });

    it('a staff write is judged by the owner plan, not the staff plan', async () => {
        // Arrange
        actorId = STAFF;
        actorPermissions = [PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT];
        entriesBySubject = {
            [OWNER]: [
                { key: EntitlementKeyEnum.EDIT_VENUE_INFO, value: 1 },
                { key: EntitlementKeyEnum.MANAGE_VENUE_EVENTS, value: 1 },
                { key: EntitlementKeyEnum.VENUE_EVENT_RECURRENCE, value: 1 },
                { key: LimitKeyEnum.MAX_VENUE_ACTIVE_EVENTS, value: 1 }
            ],
            [STAFF]: [
                { key: EntitlementKeyEnum.EDIT_VENUE_INFO, value: 1 },
                { key: EntitlementKeyEnum.MANAGE_VENUE_EVENTS, value: 1 },
                { key: EntitlementKeyEnum.VENUE_EVENT_RECURRENCE, value: 1 },
                { key: LimitKeyEnum.MAX_VENUE_ACTIVE_EVENTS, value: UNLIMITED_LIMIT_VALUE }
            ]
        };

        // Act
        const response = await put([input(1), input(2)]);

        // Assert
        expect(response.status).toBe(403);
        expect((await response.json()).error.details.maxAllowed).toBe(1);
        expect(mocks.effectiveSet).toHaveBeenCalledWith({
            userId: OWNER,
            vertical: VerticalEnum.VENUE
        });
        expect(mocks.effectiveSet).not.toHaveBeenCalledWith({
            userId: STAFF,
            vertical: VerticalEnum.VENUE
        });
    });
});

describe('HOS-2264 recurrence write gate', () => {
    it('basic refuses a new weekly with the recurrence key before any limit error', async () => {
        // Arrange
        plan({ recurrence: false, maxActive: 0 });

        // Act
        const response = await put([weekly(1)]);

        // Assert
        expect(response.status).toBe(403);
        expect((await response.json()).error).toMatchObject({
            code: ServiceErrorCode.ENTITLEMENT_REQUIRED,
            details: { entitlementKey: EntitlementKeyEnum.VENUE_EVENT_RECURRENCE }
        });
        expect(mocks.putEvents).not.toHaveBeenCalled();
    });

    it('pro accepts a new weekly', async () => {
        // Arrange
        plan({ maxActive: 10 });

        // Act
        const response = await put([weekly(1)]);

        // Assert
        expect(response.status).toBe(200);
    });

    it('basic keeps and edits a stored weekly while editing another event', async () => {
        // Arrange
        plan({ recurrence: false, maxActive: 1 });
        const recurring = stored(1, { recurrence: 'weekly', date: null, weekday: 2 });
        const once = stored(2);
        mocks.getEvents.mockResolvedValue({ data: { events: [recurring, once] } });

        // Act
        const response = await put([
            asInput(
                stored(1, { recurrence: 'weekly', date: null, weekday: 5, title: 'Edited weekly' })
            ),
            asInput(stored(2, { title: 'Edited once' }))
        ]);

        // Assert
        expect(response.status).toBe(200);
    });

    it('basic refuses converting once to weekly and reactivating a weekly', async () => {
        // Arrange
        plan({ recurrence: false, maxActive: 1 });
        const once = stored(1);
        const parkedWeekly = stored(2, {
            recurrence: 'weekly',
            date: null,
            weekday: 2,
            isActive: false
        });

        // Act
        mocks.getEvents.mockResolvedValue({ data: { events: [once] } });
        const converted = await put([weekly(1, { id: once.id })]);
        mocks.getEvents.mockResolvedValue({ data: { events: [parkedWeekly] } });
        const reactivated = await put([weekly(2, { id: parkedWeekly.id, isActive: true })]);

        // Assert
        expect(converted.status).toBe(403);
        expect((await converted.json()).error.details.entitlementKey).toBe(
            EntitlementKeyEnum.VENUE_EVENT_RECURRENCE
        );
        expect(reactivated.status).toBe(403);
        expect((await reactivated.json()).error.details.entitlementKey).toBe(
            EntitlementKeyEnum.VENUE_EVENT_RECURRENCE
        );
    });

    it('basic removes a stored weekly without requiring recurrence', async () => {
        // Arrange
        plan({ recurrence: false, maxActive: 1 });
        const recurring = stored(1, { recurrence: 'weekly', date: null, weekday: 2 });
        const once = stored(2);
        mocks.getEvents.mockResolvedValue({ data: { events: [recurring, once] } });

        // Act
        const response = await put([asInput(once)]);

        // Assert
        expect(response.status).toBe(200);
    });

    it('an invalid weekly payload is a 400 before stored or effective reads', async () => {
        // Arrange
        plan({ recurrence: false, maxActive: 0 });

        // Act
        const response = await put([input(1, { recurrence: 'weekly', date: null })]);

        // Assert
        expect(response.status).toBe(400);
        expect(mocks.getEvents).not.toHaveBeenCalled();
        expect(mocks.effectiveSet).not.toHaveBeenCalled();
    });
});

describe('owner GET plan metadata', () => {
    it('returns limits, live activeCount and isDraftByPlan per event', async () => {
        // Arrange
        plan({ recurrence: false, maxActive: 1 });
        const recurring = stored(1, { recurrence: 'weekly', date: null, weekday: 2 });
        const once = stored(2);
        mocks.getEvents.mockResolvedValue({ data: { events: [recurring, once] } });

        // Act
        const response = await app().request(`/${venueId}/events`);
        const body = await response.json();

        // Assert
        expect(response.status).toBe(200);
        expect(body.data.limits).toEqual({
            maxActiveEvents: 1,
            activeCount: 1,
            recurrenceAllowed: false
        });
        expect(
            body.data.events.map((event: { isDraftByPlan: boolean }) => event.isDraftByPlan)
        ).toEqual([true, false]);
    });

    it('fails closed to zero and draft when the effective set cannot be read', async () => {
        // Arrange
        mocks.effectiveSet.mockRejectedValue(new Error('billing unavailable'));
        const recurring = stored(1, { recurrence: 'weekly', date: null, weekday: 2 });
        mocks.getEvents.mockResolvedValue({ data: { events: [recurring] } });

        // Act
        const response = await app().request(`/${venueId}/events`);
        const body = await response.json();

        // Assert
        expect(response.status).toBe(200);
        expect(body.data.limits).toEqual({
            maxActiveEvents: 0,
            activeCount: 0,
            recurrenceAllowed: false
        });
        expect(body.data.events[0].isDraftByPlan).toBe(true);
    });

    it('flags isBoosted only for live-boosted upcoming events and queries once with all ids', async () => {
        // Arrange
        const boosted = stored(1);
        const unboosted = stored(2);
        const pastBoosted = stored(3, { date: '2026-01-10' });
        mocks.getEvents.mockResolvedValue({ data: { events: [boosted, unboosted, pastBoosted] } });
        mocks.findActiveEventBoosts.mockResolvedValue([boosted.id, pastBoosted.id]);

        // Act
        const response = await app().request(`/${venueId}/events`);
        const body = await response.json();

        // Assert
        expect(response.status).toBe(200);
        expect(body.data.events.map((event: { isBoosted: boolean }) => event.isBoosted)).toEqual([
            true,
            false,
            false
        ]);
        expect(mocks.findActiveEventBoosts).toHaveBeenCalledTimes(1);
        expect(mocks.findActiveEventBoosts).toHaveBeenCalledWith({
            eventIds: [boosted.id, unboosted.id, pastBoosted.id],
            now: expect.any(Date)
        });
    });
});
