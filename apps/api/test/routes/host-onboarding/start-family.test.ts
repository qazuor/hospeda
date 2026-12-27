/**
 * HOS-55 U3.8 (HOS-4470): the three doors that create an accommodation hand the family to the
 * service and answer its refusals with their own code, status and details. Who has the function is
 * decided in the service; `test/integration/accommodation/create-family.test.ts` checks it whole.
 */
import { ServiceErrorCode } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockCreate, mockStart } = vi.hoisted(() => ({ mockCreate: vi.fn(), mockStart: vi.fn() }));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    AccommodationService: vi.fn().mockImplementation(function () {
        return { create: mockCreate, createForOnboarding: mockStart };
    })
}));
vi.mock('../../../src/utils/listing-access/ports', async () =>
    (await import('../accommodation/accommodation-route-fixtures')).listingAccessPortsFactory()
);
vi.mock('../../../src/utils/logger.js', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

import { initApp } from '../../../src/app.js';
import type { AppOpenAPI } from '../../../src/types.js';
import { ACTOR_ID, actorHeaders } from '../accommodation/accommodation-route-fixtures';

const DRAFT = {
    name: 'Cabañas del río',
    summary: 'Seis cabañas frente al río Uruguay',
    type: 'CABIN',
    destinationId: 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e'
};
const FULL = {
    ...DRAFT,
    description: 'Seis cabañas con parrilla, pileta y bajada propia al río.',
    address: 'Costanera 123',
    latitude: -32.48,
    longitude: -58.23,
    ownerId: ACTOR_ID
};
const COMPLEX = { family: 'COMPLEX', unitNoun: 'CABIN', plannedUnitCount: 6 };

const DOORS = [
    ['host-onboarding/start', '/api/v1/protected/host-onboarding/start', DRAFT, mockStart],
    ['accommodations/draft', '/api/v1/protected/accommodations/draft', DRAFT, mockCreate],
    ['accommodations', '/api/v1/protected/accommodations', FULL, mockCreate]
] as const;

describe.each(DOORS)('POST /protected/%s with a family', (_name, path, base, service) => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });
    beforeEach(() => {
        vi.clearAllMocks();
    });

    const post = async (body: Record<string, unknown>) => {
        const res = await app.request(path, {
            method: 'POST',
            headers: actorHeaders({
                role: 'HOST',
                permissions: ['accommodation.create'],
                json: true
            }),
            body: JSON.stringify(body)
        });
        const { error } = (await res.json()) as {
            error?: { code: string; reason?: string; details?: unknown };
        };
        return { status: res.status, error };
    };

    it('hands the three fields to the service, and answers FAMILY_NOT_AVAILABLE as 422', async () => {
        service.mockResolvedValue({
            error: { code: ServiceErrorCode.FAMILY_NOT_AVAILABLE, message: 'off', reason: 'why' }
        });

        const { status, error } = await post({ ...base, ...COMPLEX });

        expect(service.mock.calls[0]?.[1]).toMatchObject(COMPLEX);
        expect(status).toBe(422);
        expect(error).toMatchObject({ code: 'FAMILY_NOT_AVAILABLE', reason: 'why' });
    });

    it('answers TYPE_NOT_ALLOWED_FOR_FAMILY as 422 with the classes that fit', async () => {
        const details = { allowed: ['CABIN', 'APARTMENT', 'HOUSE'] };
        service.mockResolvedValue({
            error: { code: ServiceErrorCode.TYPE_NOT_ALLOWED_FOR_FAMILY, message: 'no', details }
        });

        const { status, error } = await post({ ...base, ...COMPLEX, type: 'CAMPING' });

        expect(status).toBe(422);
        expect(error).toMatchObject({ code: 'TYPE_NOT_ALLOWED_FOR_FAMILY', details });
    });

    it.each([
        ['without its word', { family: 'COMPLEX' }],
        ['with a price', { ...COMPLEX, basePrice: 100 }],
        ['with a capacity', { ...COMPLEX, maxGuests: 4 }]
    ])('answers 400 to a complex %s', async (_case, extra) => {
        const { status, error } = await post({ ...base, ...extra });

        expect(status).toBe(400);
        expect(error?.code).toBe('VALIDATION_ERROR');
        expect(service).not.toHaveBeenCalled();
    });
});
