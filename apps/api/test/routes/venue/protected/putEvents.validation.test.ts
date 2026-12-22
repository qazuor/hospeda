/**
 * HOS-3195: the 30-entry ceiling of `PUT /protected/venues/:id/events` answers
 * a 400 VALIDATION_ERROR in the same rich shape an ordinary field rule has: a
 * translatable `messageKey` plus the `max` param, never a bare flat key.
 */
import { ServiceErrorCode } from '@repo/schemas';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types';

const mocks = vi.hoisted(() => ({ replace: vi.fn() }));

vi.mock('@repo/service-core', async (original) => ({
    ...(await original<typeof import('@repo/service-core')>()),
    VenueService: class {
        model = {};
    },
    replaceVenueEvents: mocks.replace
}));

const { handlePutVenueEvents } = await import('../../../../src/routes/venue/protected/putEvents');
const { handleRouteError } = await import('../../../../src/utils/response-helpers');

const VENUE_ID = '33333333-3333-4333-8333-333333333333';

function app() {
    const result = new Hono<AppBindings>();
    result.put('/:id/events', async (c) => {
        c.set('actor', { id: 'a', roles: [], permissions: [] } as never);
        try {
            return c.json(await handlePutVenueEvents(c, { id: VENUE_ID }, { events: [] }));
        } catch (error) {
            return handleRouteError(error, c);
        }
    });
    return result;
}

describe('PUT venue events: refusals from the service', () => {
    beforeEach(() => mocks.replace.mockReset());

    it('the 30-entry ceiling is a 400 VALIDATION_ERROR with the i18n key and the max', async () => {
        mocks.replace.mockResolvedValue({
            error: {
                code: ServiceErrorCode.VALIDATION_ERROR,
                message: 'zodError.venue.events.max'
            }
        });

        const response = await app().request(`/${VENUE_ID}/events`, { method: 'PUT' });
        const body = await response.json();

        expect(response.status).toBe(400);
        expect(body.error.code).toBe('VALIDATION_ERROR');
        expect(body.error.details).toHaveLength(1);
        expect(body.error.details[0]).toMatchObject({
            field: 'events',
            messageKey: 'zodError.venue.events.max',
            params: { max: 30 }
        });
    });

    it('a new past entry is a 400 with its own key', async () => {
        mocks.replace.mockResolvedValue({
            error: {
                code: ServiceErrorCode.VALIDATION_ERROR,
                message: 'zodError.venue.events.newPast'
            }
        });

        const response = await app().request(`/${VENUE_ID}/events`, { method: 'PUT' });
        const body = await response.json();

        expect(response.status).toBe(400);
        expect(body.error.details[0]).toMatchObject({
            field: 'events',
            messageKey: 'zodError.venue.events.newPast'
        });
    });

    it('any other refusal keeps its code', async () => {
        mocks.replace.mockResolvedValue({
            error: { code: ServiceErrorCode.NOT_FOUND, message: 'venue not found' }
        });

        const response = await app().request(`/${VENUE_ID}/events`, { method: 'PUT' });

        expect(response.status).toBe(404);
    });
});
