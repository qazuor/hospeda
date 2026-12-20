/**
 * HOS-2275 (T-5): `GET /public/venues/:id/reservation-availability`.
 *
 * AC-15: the answer is `{ date, available }` and nothing else. Every "no" looks
 * the same (a paused venue, a full night, a window that does not allow it and,
 * above all, an owner whose plan does not grant `venue_reservations`), so the
 * public page never reveals the plan (HOS-1792 rule). A failing effective-set
 * read fails closed.
 */
import { EntitlementKeyEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../src/types';
import {
    effectiveSetOf,
    GUEST,
    NOW_ISO,
    OWNER,
    resetWorld,
    setCapacity,
    VENUE,
    world
} from './harness';

const mocks = vi.hoisted(() => ({ effectiveSet: vi.fn() }));

vi.mock('@repo/service-core', async (original) =>
    (await import('./harness')).serviceCoreMock(await original())
);
vi.mock('../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({ effectiveSet: mocks.effectiveSet })
}));

const { publicGetVenueReservationAvailabilityRoute } = await import(
    '../../../src/routes/venue/public/getReservationAvailability'
);
const { createErrorHandler } = await import('../../../src/middlewares/response');

let ownerKeys: string[] = [];

function app() {
    const result = new Hono<AppBindings>();
    result.onError(createErrorHandler());
    result.use((c, next) => {
        c.set('actor', {
            id: '00000000-0000-4000-8000-000000000000',
            roles: ['GUEST'],
            permissions: []
        } as never);
        return next();
    });
    result.route('/api/v1/public/venues', publicGetVenueReservationAvailabilityRoute);
    return result;
}

const read = (query: string, venueId = VENUE) =>
    app().request(`/api/v1/public/venues/${venueId}/reservation-availability?${query}`);

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW_ISO));
    vi.clearAllMocks();
    resetWorld();
    setCapacity(10);
    ownerKeys = [EntitlementKeyEnum.VENUE_RESERVATIONS];
    mocks.effectiveSet.mockImplementation(async ({ userId, vertical }) =>
        effectiveSetOf({ userId, vertical, keys: userId === OWNER ? ownerKeys : [] })
    );
});

afterEach(() => {
    vi.useRealTimers();
});

describe('reservation availability', () => {
    it('AC-15: answers exactly { date, available }, live and never cached', async () => {
        // Act
        const response = await read('date=2026-12-26&partySize=4');
        const body = await response.json();

        // Assert
        expect(response.status).toBe(200);
        expect(Object.keys(body.data).sort()).toEqual(['available', 'date']);
        expect(body.data).toEqual({ date: '2026-12-26', available: true });
        expect(response.headers.get('Cache-Control')).toBe('no-store');
    });

    it('AC-3 and AC-15: says whether THAT party fits, without a number', async () => {
        // Arrange
        await world.reservations.create({
            venueId: VENUE,
            userId: GUEST,
            reservationDate: '2026-12-26',
            reservationTime: '21:00:00',
            partySize: 8,
            status: 'CONFIRMED'
        } as never);

        // Act
        const doesNotFit = await (await read('date=2026-12-26&partySize=4')).text();
        const fits = await (await read('date=2026-12-26&partySize=2')).json();

        // Assert
        expect(JSON.parse(doesNotFit).data.available).toBe(false);
        expect(doesNotFit).not.toMatch(/capacity|held|remaining/i);
        expect(fits.data.available).toBe(true);
    });

    it('AC-14: an owner whose plan lacks venue_reservations answers the same available false', async () => {
        // Arrange
        ownerKeys = [];

        // Act
        const response = await read('date=2026-12-26&partySize=2');
        const text = await response.text();

        // Assert
        expect(response.status).toBe(200);
        expect(JSON.parse(text).data).toEqual({ date: '2026-12-26', available: false });
        expect(text).not.toMatch(/plan|entitle|venue_reservations/i);
    });

    it('fails closed when the effective set cannot be read', async () => {
        // Arrange
        mocks.effectiveSet.mockRejectedValue(new Error('billing unavailable'));

        // Act
        const response = await read('date=2026-12-26&partySize=2');

        // Assert
        expect(response.status).toBe(200);
        expect((await response.json()).data.available).toBe(false);
    });

    it.each([
        ['a paused venue', () => setCapacity(10, false), 'date=2026-12-26&partySize=2'],
        ['a party above the capacity', () => setCapacity(3), 'date=2026-12-26&partySize=4'],
        ['a date in the past', () => undefined, 'date=2026-12-18&partySize=2'],
        ['a date beyond sixty days', () => undefined, 'date=2027-03-01&partySize=2']
    ])('answers available false for %s', async (_name, arrange, query) => {
        // Arrange
        arrange();

        // Act
        const response = await read(query);

        // Assert
        expect(response.status).toBe(200);
        expect((await response.json()).data.available).toBe(false);
    });

    it('answers available false for a venue that never configured reservations', async () => {
        // Arrange
        world.settings.clear();

        // Act
        const response = await read('date=2026-12-26&partySize=2');

        // Assert
        expect((await response.json()).data.available).toBe(false);
    });

    it('is 404 for an unknown or unpublished venue, 400 for a malformed query', async () => {
        // Arrange
        world.publicationStatus = 'DRAFT';
        const draft = await read('date=2026-12-26&partySize=2');
        world.publicationStatus = 'PUBLISHED';

        // Act
        const unknown = await read(
            'date=2026-12-26&partySize=2',
            '77777777-7777-4777-8777-777777777777'
        );
        const noDate = await read('partySize=2');
        const zero = await read('date=2026-12-26&partySize=0');
        const fifty = await read('date=2026-12-26&partySize=51');
        const badDate = await read('date=tomorrow&partySize=2');

        // Assert
        expect(draft.status).toBe(404);
        expect(unknown.status).toBe(404);
        expect([noDate.status, zero.status, fifty.status, badDate.status]).toEqual([
            400, 400, 400, 400
        ]);
    });
});
