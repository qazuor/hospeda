/**
 * HOS-2274: the venue guest list routes.
 *
 * Mounts the real routes over the real listing-access pipeline (resolver,
 * section catalog, key and limit steps) and replaces only I/O: the ports
 * (venue facts, coverage, effective set) and the service. The gate and the
 * error-contract order are the thing under test.
 */
import {
    PermissionEnum,
    PublicationStatusEnum,
    ServiceErrorCode,
    type VerticalEnum
} from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../src/types.js';

const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const GUEST_ID = '44444444-4444-4444-8444-444444444444';
const VENUE_ID = '22222222-2222-4222-8222-222222222222';
const EVENT_ID = '33333333-3333-4333-8333-333333333333';
const ENTRY_ID = '55555555-5555-4555-8555-555555555555';
const UNLIMITED = 2147483647;

const mocks = vi.hoisted(() => ({
    configure: vi.fn(),
    closeList: vi.fn(),
    listForDate: vi.fn(),
    exportCsv: vi.fn(),
    markByVenue: vi.fn(),
    register: vi.fn(),
    listMine: vi.fn(),
    cancelByGuest: vi.fn(),
    publicStatus: vi.fn()
}));

let keys: string[] = [];
let maxSize = 100;
let venueOwnerId = OWNER_ID;
let businessLines: string[] = ['nightlife'];

vi.mock('@repo/service-core', async (importActual) => {
    const actual = await importActual<typeof import('@repo/service-core')>();
    return {
        ...actual,
        VenueGuestListService: class {
            configure = mocks.configure;
            closeList = mocks.closeList;
            listForDate = mocks.listForDate;
            exportCsv = mocks.exportCsv;
            markByVenue = mocks.markByVenue;
            register = mocks.register;
            listMine = mocks.listMine;
            cancelByGuest = mocks.cancelByGuest;
            publicStatus = mocks.publicStatus;
        }
    };
});

vi.mock('../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        loadFacts: async () => ({
            facts: {
                ownerId: venueOwnerId,
                publicationStatus: PublicationStatusEnum.PUBLISHED,
                businessLines
            },
            ownerId: venueOwnerId
        }),
        billing: { coverage: async () => ({ covered: false, sources: [{ type: 'BASE' }] }) },
        effectiveSet: async ({ userId, vertical }: { userId: string; vertical: VerticalEnum }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries: [
                    ...keys.map((key) => ({ key, value: 1, strategy: 'MAX' as const })),
                    { key: 'max_venue_guest_list_size', value: maxSize, strategy: 'MAX' as const }
                ]
            })
    })
}));

vi.mock('../../../src/utils/logger.js', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

const owner = await import('../../../src/routes/venue-guest-list/owner.js');
const tourist = await import('../../../src/routes/venue-guest-list/tourist.js');
const publicRoutes = await import('../../../src/routes/venue-guest-list/public.js');
const { createErrorHandler } = await import('../../../src/middlewares/response.js');

const BASE_KEYS = ['edit_venue_info'];

type ActorArgs = {
    actorId?: string;
    emailVerified?: boolean;
    guest?: boolean;
};

function buildApp(routes: readonly unknown[], args: ActorArgs = {}) {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((context, next) => {
        context.set('actor', {
            id: args.guest ? '00000000-0000-4000-8000-000000000000' : (args.actorId ?? OWNER_ID),
            roles: args.guest ? ['GUEST'] : [],
            permissions: [PermissionEnum.VENUE_EDIT_OWN],
            emailVerified: args.emailVerified ?? true
        } as never);
        return next();
    });
    for (const route of routes) app.route('/', route as never);
    return app;
}

const ownerApp = (args: ActorArgs = {}) =>
    buildApp(
        [
            owner.protectedPutVenueGuestListRoute,
            owner.protectedCloseVenueGuestListRoute,
            owner.protectedGetVenueGuestListRoute,
            owner.protectedExportVenueGuestListRoute,
            owner.protectedMarkVenueGuestListEntryRoute
        ],
        args
    );

const json = { 'content-type': 'application/json' };
const listPath = `/${VENUE_ID}/events/${EVENT_ID}/guest-list`;
const put = (app: ReturnType<typeof ownerApp>, body: unknown) =>
    app.request(listPath, { method: 'PUT', headers: json, body: JSON.stringify(body) });

const config = {
    id: '66666666-6666-4666-8666-666666666666',
    eventId: EVENT_ID,
    isOpen: true,
    capacity: 100,
    closesBeforeStartMinutes: 0,
    maxCompanions: 3,
    createdAt: '2026-11-18T00:00:00.000Z',
    updatedAt: '2026-11-18T00:00:00.000Z'
};

beforeEach(() => {
    vi.clearAllMocks();
    keys = [...BASE_KEYS, 'venue_guest_list'];
    maxSize = 100;
    venueOwnerId = OWNER_ID;
    businessLines = ['nightlife'];
    mocks.configure.mockResolvedValue({ data: config });
    mocks.closeList.mockResolvedValue({ data: { cancelled: 2 } });
    mocks.markByVenue.mockResolvedValue({ data: { id: ENTRY_ID, status: 'CHECKED_IN' } });
});

describe('PUT guest-list: the plan gate', () => {
    it('AC-1: capacity within the plan limit configures the list', async () => {
        const response = await put(ownerApp(), { capacity: 100 });

        expect(response.status).toBe(200);
        expect(mocks.configure).toHaveBeenCalledTimes(1);
        const call = mocks.configure.mock.calls[0]?.[0];
        expect(call.venueId).toBe(VENUE_ID);
        expect(call.eventId).toBe(EVENT_ID);
        expect(call.actor.id).toBe(OWNER_ID);
    });

    it('AC-1: capacity above the plan limit is 403 LIMIT_REACHED with the counters', async () => {
        const response = await put(ownerApp(), { capacity: 101 });
        const body = await response.json();

        expect(response.status).toBe(403);
        expect(body.error).toMatchObject({
            code: 'LIMIT_REACHED',
            details: { limitKey: 'max_venue_guest_list_size', maxAllowed: 100 }
        });
        expect(mocks.configure).not.toHaveBeenCalled();
    });

    it('AC-3: the unlimited value 2147483647 is accepted by an unlimited plan', async () => {
        maxSize = UNLIMITED;

        const response = await put(ownerApp(), { capacity: UNLIMITED });

        expect(response.status).toBe(200);
        expect(mocks.configure.mock.calls[0]?.[0].config.capacity).toBe(UNLIMITED);
    });

    it('AC-3: 2147483647 on a capped plan is refused, not silently accepted', async () => {
        const response = await put(ownerApp(), { capacity: UNLIMITED });

        expect(response.status).toBe(403);
        expect((await response.json()).error.code).toBe('LIMIT_REACHED');
    });

    it('AC-2: a food-only venue answers 409 SECTION_ABSENT', async () => {
        businessLines = ['food'];

        const response = await put(ownerApp(), { capacity: 10 });
        const body = await response.json();

        expect(response.status).toBe(409);
        expect(body.error).toMatchObject({
            code: 'ALREADY_EXISTS',
            details: { reason: 'SECTION_ABSENT', section: 'guestList' }
        });
        expect(mocks.configure).not.toHaveBeenCalled();
    });

    it('403 ENTITLEMENT_REQUIRED without the venue_guest_list key (no new lists after a downgrade)', async () => {
        keys = [...BASE_KEYS];

        const response = await put(ownerApp(), { capacity: 10 });
        const body = await response.json();

        expect(response.status).toBe(403);
        expect(body.error).toMatchObject({ code: 'ENTITLEMENT_REQUIRED' });
        expect(mocks.configure).not.toHaveBeenCalled();
    });
});

describe('error contract order', () => {
    it('401 for a guest, before anything else', async () => {
        const response = await put(ownerApp({ guest: true }), { capacity: 10 });

        expect(response.status).toBe(401);
        expect(mocks.configure).not.toHaveBeenCalled();
    });

    it('400 for a malformed body, before the plan decision', async () => {
        keys = [...BASE_KEYS];

        const response = await put(ownerApp(), { capacity: 0 });

        expect(response.status).toBe(400);
    });

    it('404 for a venue that is not the caller, before the plan decision', async () => {
        venueOwnerId = '99999999-9999-4999-8999-999999999999';
        keys = [...BASE_KEYS];

        const response = await put(ownerApp(), { capacity: 10 });

        expect(response.status).toBe(404);
        expect(mocks.configure).not.toHaveBeenCalled();
    });

    it("404 (not 403) when the service says the entry is not the caller's", async () => {
        mocks.markByVenue.mockResolvedValue({
            error: { code: ServiceErrorCode.NOT_FOUND, message: 'venueGuestListEntry not found' }
        });

        const response = await ownerApp().request(`/${VENUE_ID}/guest-list-entries/${ENTRY_ID}`, {
            method: 'PATCH',
            headers: json,
            body: JSON.stringify({ action: 'cancel' })
        });

        expect(response.status).toBe(404);
    });
});

describe('what a downgraded owner may still do', () => {
    beforeEach(() => {
        keys = [...BASE_KEYS];
    });

    it('AC-14: reads the table (read-only)', async () => {
        mocks.listForDate.mockResolvedValue({
            data: { config, date: '2099-03-06', rows: [], noShowCount: 0 }
        });

        const response = await ownerApp().request(`${listPath}?date=2099-03-06`);

        expect(response.status).toBe(200);
        expect(mocks.listForDate.mock.calls[0]?.[0]).toMatchObject({
            venueId: VENUE_ID,
            eventId: EVENT_ID,
            date: '2099-03-06'
        });
    });

    it('marks attendance and closes the list without the key', async () => {
        const mark = await ownerApp().request(`/${VENUE_ID}/guest-list-entries/${ENTRY_ID}`, {
            method: 'PATCH',
            headers: json,
            body: JSON.stringify({ action: 'check_in' })
        });
        const close = await ownerApp().request(listPath, { method: 'DELETE' });

        expect(mark.status).toBe(200);
        expect(close.status).toBe(200);
        expect(mocks.markByVenue.mock.calls[0]?.[0].action).toBe('check_in');
    });

    it('400 for an unknown mark action', async () => {
        const response = await ownerApp().request(`/${VENUE_ID}/guest-list-entries/${ENTRY_ID}`, {
            method: 'PATCH',
            headers: json,
            body: JSON.stringify({ action: 'delete' })
        });

        expect(response.status).toBe(400);
    });
});

describe('CSV export', () => {
    it('answers a CSV attachment with the BOM the service produced', async () => {
        mocks.exportCsv.mockResolvedValue({
            data: {
                csv: '﻿name,party_size,status,registered_at\r\n',
                filename: 'guest-list-2099-03-06.csv'
            }
        });

        const response = await ownerApp().request(`${listPath}.csv?date=2099-03-06`);
        const bytes = new Uint8Array(await response.arrayBuffer());

        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toContain('text/csv');
        expect(response.headers.get('content-disposition')).toContain('guest-list-2099-03-06.csv');
        // UTF-8 BOM: EF BB BF (response.text() would strip it, so read the bytes).
        expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    });

    it('400 without a valid date', async () => {
        const response = await ownerApp().request(`${listPath}.csv?date=tomorrow`);

        expect(response.status).toBe(400);
    });
});

describe('tourist routes', () => {
    const entry = {
        id: ENTRY_ID,
        status: 'CONFIRMED',
        occurrenceDate: '2099-03-06',
        partySize: 3,
        shortCode: 'ABCD2345',
        canCancel: true,
        eventId: EVENT_ID,
        eventTitle: 'Noche',
        startTime: '23:00',
        venueId: VENUE_ID,
        venueName: 'Bar',
        venueSlug: 'bar'
    };
    const registerApp = (args: ActorArgs = { actorId: GUEST_ID }) =>
        buildApp([tourist.protectedRegisterGuestListEntryRoute], args);
    const post = (app: ReturnType<typeof registerApp>) =>
        app.request('/', {
            method: 'POST',
            headers: json,
            body: JSON.stringify({ eventId: EVENT_ID, date: '2099-03-06', companions: 2 })
        });

    it('201 on sign-up, with the name taken from the profile (no name in the body)', async () => {
        mocks.register.mockResolvedValue({ data: entry });

        const response = await post(registerApp());

        expect(response.status).toBe(201);
        expect(mocks.register.mock.calls[0]?.[0].actor.id).toBe(GUEST_ID);
        expect(mocks.register.mock.calls[0]?.[0].input).toEqual({
            eventId: EVENT_ID,
            date: '2099-03-06',
            companions: 2
        });
    });

    it('AC-9: 401 without a session', async () => {
        const response = await post(registerApp({ guest: true }));

        expect(response.status).toBe(401);
        expect(mocks.register).not.toHaveBeenCalled();
    });

    it('AC-9: 403 EMAIL_NOT_VERIFIED with an unverified email', async () => {
        const response = await post(registerApp({ actorId: GUEST_ID, emailVerified: false }));
        const body = await response.json();

        expect(response.status).toBe(403);
        expect(body.error.code).toBe('EMAIL_NOT_VERIFIED');
        expect(mocks.register).not.toHaveBeenCalled();
    });

    it.each([
        ['LIST_FULL', 'LIST_FULL'],
        ['LIST_CLOSED', 'LIST_CLOSED'],
        // Really "already exists": it keeps the generic code.
        ['ALREADY_REGISTERED', 'ALREADY_EXISTS']
    ])('409 with the machine reason %s and error.code %s (HOS-3195)', async (reason, code) => {
        mocks.register.mockResolvedValue({
            error: { code: ServiceErrorCode.ALREADY_EXISTS, message: 'x', reason }
        });

        const response = await post(registerApp());
        const body = await response.json();

        expect(response.status).toBe(409);
        expect(body.error.reason).toBe(reason);
        expect(body.error.code).toBe(code);
    });

    it("AC-10: cancelling somebody else's entry is a 404", async () => {
        mocks.cancelByGuest.mockResolvedValue({
            error: { code: ServiceErrorCode.NOT_FOUND, message: 'venueGuestListEntry not found' }
        });
        const app = buildApp([tourist.protectedCancelMyGuestListEntryRoute], {
            actorId: GUEST_ID
        });

        const response = await app.request(`/${ENTRY_ID}/cancel`, { method: 'POST' });

        expect(response.status).toBe(404);
        expect(mocks.cancelByGuest.mock.calls[0]?.[0]).toMatchObject({ entryId: ENTRY_ID });
    });

    it("lists the caller's own entries", async () => {
        mocks.listMine.mockResolvedValue({ data: { items: [entry] } });
        const app = buildApp([tourist.protectedListMyGuestListEntriesRoute], {
            actorId: GUEST_ID
        });

        const response = await app.request('/');
        const body = await response.json();

        expect(response.status).toBe(200);
        expect(body.data.items).toHaveLength(1);
        expect(mocks.listMine.mock.calls[0]?.[0].actor.id).toBe(GUEST_ID);
    });
});

describe('public status', () => {
    const publicApp = () =>
        buildApp([publicRoutes.publicGetVenueGuestListStatusRoute], { guest: true });
    const url = `/${VENUE_ID}/events/${EVENT_ID}/guest-list-status?date=2099-03-06`;

    it('is readable without a session, carries a short Cache-Control and never a count', async () => {
        mocks.publicStatus.mockResolvedValue({
            data: {
                open: true,
                full: false,
                closesAt: '2099-03-07T02:00:00.000Z',
                maxCompanions: 3,
                // Even if a count leaked from the service, the response schema strips it.
                confirmedCount: 7,
                remaining: 3
            }
        });

        const response = await publicApp().request(url);
        const body = await response.json();

        expect(response.status).toBe(200);
        expect(response.headers.get('cache-control')).toMatch(/max-age=\d{1,2}\b/);
        expect(body.data).toEqual({
            open: true,
            full: false,
            closesAt: '2099-03-07T02:00:00.000Z',
            maxCompanions: 3
        });
    });

    it('400 for a malformed date', async () => {
        const response = await publicApp().request(
            `/${VENUE_ID}/events/${EVENT_ID}/guest-list-status?date=soon`
        );

        expect(response.status).toBe(400);
    });
});
