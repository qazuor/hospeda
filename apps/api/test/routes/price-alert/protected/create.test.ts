/** Price-alert route regression for effective key and active-count gates. */
import { RoleEnum, ServiceErrorCode, type VerticalEnum } from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Service mocks
// ---------------------------------------------------------------------------

const countActiveMock = vi.fn();
const createAlertMock = vi.fn();
const getByIdMock = vi.fn();
const getPublishedExperienceMock = vi.fn();

vi.mock('@repo/service-core', async (importOriginal) => {
    const orig = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...orig,
        AlertSubscriptionService: vi.fn().mockImplementation(function () {
            return {
                countActive: countActiveMock,
                getPublishedExperience: getPublishedExperienceMock,
                create: createAlertMock
            };
        }),
        AccommodationService: vi.fn().mockImplementation(function () {
            return {
                getById: getByIdMock
            };
        })
    };
});

vi.mock('../../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        effectiveSet: async ({ userId, vertical }: { userId: string; vertical: VerticalEnum }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical,
                hasLiveNonTrialTitle: true,
                inheritsTouristVip: false,
                entries: [
                    { key: 'price_alerts', value: 1, strategy: 'MAX' as const },
                    { key: 'max_active_alerts', value: 2, strategy: 'MAX' as const }
                ]
            })
    })
}));

vi.mock('../../../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}));

const { initApp } = await import('../../../../src/app.js');
type AppOpenAPI = Awaited<ReturnType<typeof initApp>>;

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const BASE = '/api/v1/protected/price-alerts';
const ACTOR_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ACCOMMODATION_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ALERT_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const EXPERIENCE_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const EXPERIENCE_BODY = { listingType: 'experience', experienceId: EXPERIENCE_ID };

function makeHeaders(): Record<string, string> {
    return {
        'content-type': 'application/json',
        'user-agent': 'vitest',
        accept: 'application/json',
        'x-mock-actor-id': ACTOR_ID,
        'x-mock-actor-role': RoleEnum.USER,
        'x-mock-actor-permissions': JSON.stringify([])
    };
}

function makeBody(): string {
    return JSON.stringify({ accommodationId: ACCOMMODATION_ID });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('POST /api/v1/protected/price-alerts — effective set gate', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp() as unknown as AppOpenAPI;
    });

    beforeEach(() => {
        vi.clearAllMocks();
        countActiveMock.mockResolvedValue({ data: { count: 0 }, error: undefined });
        createAlertMock.mockResolvedValue({
            data: {
                id: ALERT_ID,
                accommodationId: ACCOMMODATION_ID,
                userId: ACTOR_ID,
                basePriceSnapshot: 10000,
                targetPercentDrop: null,
                isActive: true,
                createdAt: new Date('2026-01-01').toISOString(),
                updatedAt: new Date('2026-01-01').toISOString(),
                deletedAt: null
            }
        });
        getByIdMock.mockResolvedValue({ data: { name: 'Test Accommodation' } });
        getPublishedExperienceMock.mockResolvedValue({ name: 'Kayak' });
    });

    it('creates the alert after counting active subscriptions against the effective cap', async () => {
        const res = await app.request(BASE, {
            method: 'POST',
            headers: makeHeaders(),
            body: makeBody()
        });

        expect(res.status).toBe(201);
        expect(countActiveMock).toHaveBeenCalledTimes(1);
        expect(createAlertMock).toHaveBeenCalledTimes(1);
        const body = await res.json();
        expect(body.data.accommodationName).toBe('Test Accommodation');
    });

    it('answers 422 PRICE_ALERT_NO_PRICE, not a generic 400, for an accommodation with no price (HOS-2671)', async () => {
        createAlertMock.mockResolvedValue({
            error: {
                code: ServiceErrorCode.PRICE_ALERT_NO_PRICE,
                message: 'Cannot subscribe to price alerts for an accommodation with no price set'
            }
        });

        const res = await app.request(BASE, {
            method: 'POST',
            headers: makeHeaders(),
            body: JSON.stringify({ accommodationId: ACCOMMODATION_ID, targetPercentDrop: 10 })
        });

        expect(res.status).toBe(422);
        const body = await res.json();
        expect(body.success).toBe(false);
        expect(body.error.code).toBe('PRICE_ALERT_NO_PRICE');
    });

    it('still requires a valid accommodation id', async () => {
        const res = await app.request(BASE, {
            method: 'POST',
            headers: makeHeaders(),
            body: JSON.stringify({ accommodationId: 'invalid' })
        });
        expect(res.status).toBe(400);
        expect(createAlertMock).not.toHaveBeenCalled();
    });

    it('creates an experience alert through the existing protected endpoint', async () => {
        createAlertMock.mockResolvedValue({
            data: {
                id: ALERT_ID,
                userId: ACTOR_ID,
                accommodationId: null,
                experienceId: EXPERIENCE_ID,
                basePriceSnapshot: 10000,
                targetPercentDrop: null,
                isActive: true,
                createdAt: new Date('2026-01-01'),
                updatedAt: new Date('2026-01-01'),
                deletedAt: null
            }
        });
        const res = await app.request(BASE, {
            method: 'POST',
            headers: makeHeaders(),
            body: JSON.stringify(EXPERIENCE_BODY)
        });
        expect(res.status).toBe(201);
        expect(createAlertMock).toHaveBeenCalledWith(
            expect.objectContaining({ id: ACTOR_ID }),
            EXPERIENCE_BODY
        );
        expect((await res.json()).data).toMatchObject({
            experienceId: EXPERIENCE_ID,
            experienceName: 'Kayak'
        });
    });

    it('applies the same active alert cap when creating an experience alert', async () => {
        countActiveMock.mockResolvedValue({ data: { count: 2 } });
        const res = await app.request(BASE, {
            method: 'POST',
            headers: makeHeaders(),
            body: JSON.stringify(EXPERIENCE_BODY)
        });
        expect(res.status).toBe(403);
        expect((await res.json()).error.code).toBe('LIMIT_REACHED');
        expect(createAlertMock).not.toHaveBeenCalled();
    });

    it('answers 404 before checking the plan when the experience is not public', async () => {
        const { ServiceError } = await import('@repo/service-core');
        getPublishedExperienceMock.mockRejectedValue(
            new ServiceError(ServiceErrorCode.NOT_FOUND, 'Experience not found')
        );
        const res = await app.request(BASE, {
            method: 'POST',
            headers: makeHeaders(),
            body: JSON.stringify(EXPERIENCE_BODY)
        });
        expect(res.status).toBe(404);
        expect((await res.json()).error.code).toBe('NOT_FOUND');
        expect(countActiveMock).not.toHaveBeenCalled();
    });
});
