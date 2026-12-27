/**
 * Tests for GET /api/v1/protected/referrals/me (HOS-3058, AC-18, AC-19).
 *
 * One mounted router with the actor injected, like `listing-qr-code.test.ts`:
 * the route needs the REAL `ServiceError` (`test/setup.ts` replaces
 * `@repo/service-core` with fakes whose `ServiceError` is another class, which
 * would turn the 401 into a 500). Only `getMyReferrals` is stubbed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetMyReferrals, realService } = vi.hoisted(() => ({
    mockGetMyReferrals: vi.fn(),
    realService: { getMyReferrals: undefined as unknown }
}));

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    realService.getMyReferrals = actual.getMyReferrals;
    return { ...actual, getMyReferrals: mockGetMyReferrals };
});

vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

import { MyReferralsResponseSchema, RoleEnum } from '@repo/schemas';
import type { getMyReferrals, MyReferralsDeps } from '@repo/service-core';
import { Hono } from 'hono';
import { protectedReferralRoutes } from '../../../src/routes/referral';
import type { AppBindings } from '../../../src/types';
import { createGuestActor } from '../../../src/utils/actor';
import { injectClock } from '../../../src/utils/clock';

const NOW = new Date('2026-12-15T12:00:00.000Z');
injectClock({ clock: { now: () => NOW } });

const USER_ID = '11111111-1111-4111-8111-111111111111';
const userActor = { id: USER_ID, roles: [RoleEnum.USER], permissions: [] };

function buildApp(actor: unknown): Hono<AppBindings> {
    const app = new Hono<AppBindings>();
    app.use((c, next) => {
        c.set('actor', actor as never);
        return next();
    });
    app.route('/api/v1/protected/referrals', protectedReferralRoutes);
    return app;
}

const eligiblePayload = {
    eligible: true,
    enabled: true,
    code: 'AB3K9X2Q',
    link: 'http://localhost:4321/r/AB3K9X2Q/',
    program: { rewardMonths: 1, annualCapMonths: 6 },
    readAt: '2026-12-15T12:00:00.000Z',
    referrals: [
        {
            id: '33333333-3333-4333-8333-333333333333',
            status: 'QUALIFYING',
            createdAt: '2026-12-01T10:00:00.000Z',
            qualifiedAt: null,
            rewardKind: null,
            rewardStatus: null,
            refereeDisplayName: 'Lucía',
            isNew: true
        }
    ],
    summary: { monthsApplied: 0, monthsBanked: 0, capRemainingMonths: 6 }
} as const;

describe('GET /api/v1/protected/referrals/me', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('answers 401 for a guest (a real UUID) and never reads referrals', async () => {
        // Arrange
        const app = buildApp(createGuestActor());

        // Act
        const res = await app.request('/api/v1/protected/referrals/me');

        // Assert
        expect(res.status).toBe(401);
        expect(mockGetMyReferrals).not.toHaveBeenCalled();
    });

    it('answers the eligible payload for the actor, uncached', async () => {
        mockGetMyReferrals.mockResolvedValue(eligiblePayload);
        const app = buildApp(userActor);

        const res = await app.request('/api/v1/protected/referrals/me');

        expect(res.status).toBe(200);
        expect(res.headers.get('cache-control')).toBe('private, no-store');
        const body = (await res.json()) as { data: unknown };
        expect(body.data).toEqual(eligiblePayload);
        expect(mockGetMyReferrals).toHaveBeenCalledWith(
            expect.objectContaining({ userId: USER_ID, siteUrl: expect.any(String) })
        );
        const [call] = mockGetMyReferrals.mock.calls[0] as [{ now: unknown }];
        expect(call.now).toEqual(NOW);
    });

    it('answers eligible:false with no code for an ineligible user', async () => {
        mockGetMyReferrals.mockResolvedValue({ eligible: false, enabled: true });
        const app = buildApp(userActor);

        const res = await app.request('/api/v1/protected/referrals/me');

        expect(res.status).toBe(200);
        const body = (await res.json()) as { data: Record<string, unknown> };
        expect(body.data).toEqual({ eligible: false, enabled: true });
        expect(body.data).not.toHaveProperty('code');
    });

    it('serves the REAL service output in a shape MyReferralsResponseSchema accepts', async () => {
        // Arrange: the real getMyReferrals, over injected persistence only.
        const deps = {
            referralProgramModel: {
                getProgram: async () => ({
                    program: { enabled: true, rewardMonths: 1, annualCapMonths: 6 }
                })
            },
            eligibilityReader: {
                readFacts: async () => ({ hasPayingSubscription: false, hasRunningTrial: true }),
                readCourtesyPauseFact: async () => ({ hasCourtesyPausedSubscription: false })
            },
            getOrCreateCode: async () => ({ code: 'AB3K9X2Q' }),
            seenStore: {
                readSeenAt: async () => ({ seenAt: new Date('2026-12-05T00:00:00.000Z') })
            },
            referralModel: {
                listForReferrer: async () => ({
                    rows: [
                        {
                            id: '33333333-3333-4333-8333-333333333333',
                            status: 'REWARDED',
                            createdAt: new Date('2026-12-01T10:00:00.000Z'),
                            qualifiedAt: new Date('2026-12-10T10:00:00.000Z'),
                            firstChargeAt: new Date('2026-12-03T10:00:00.000Z'),
                            rewardedAt: new Date('2026-12-11T10:00:00.000Z'),
                            refereeFirstName: 'Lucía Gómez',
                            rewardKind: 'COURTESY_MONTH',
                            rewardStatus: 'APPLIED',
                            rewardMonths: 1,
                            rewardCreatedAt: new Date('2026-12-11T10:00:00.000Z'),
                            rewardAppliedAt: new Date('2026-12-11T10:00:00.000Z')
                        }
                    ]
                })
            }
        } as unknown as MyReferralsDeps;
        const real = realService.getMyReferrals as typeof getMyReferrals;
        mockGetMyReferrals.mockImplementation((input: Parameters<typeof getMyReferrals>[0]) =>
            real({ ...input, deps })
        );
        const app = buildApp(userActor);

        // Act
        const res = await app.request('/api/v1/protected/referrals/me');

        // Assert
        expect(res.status).toBe(200);
        const body = (await res.json()) as { data: unknown };
        const parsed = MyReferralsResponseSchema.safeParse(body.data);
        expect(parsed.success).toBe(true);
        expect(parsed.data).toMatchObject({
            eligible: true,
            link: expect.stringMatching(/\/r\/AB3K9X2Q\/$/),
            readAt: NOW.toISOString(),
            referrals: [{ refereeDisplayName: 'Lucía', rewardStatus: 'APPLIED', isNew: true }],
            summary: { monthsApplied: 1, monthsBanked: 0, capRemainingMonths: 5 }
        });
    });

    it('serves the REAL history-only answer, with no code, to an agreement-only customer (HOS-3437)', async () => {
        // Arrange: the real getMyReferrals, over injected persistence only.
        const getOrCreateCode = vi.fn(async () => ({ code: 'AB3K9X2Q' }));
        const deps = {
            referralProgramModel: {
                getProgram: async () => ({
                    program: { enabled: true, rewardMonths: 1, annualCapMonths: 6 }
                })
            },
            eligibilityReader: {
                readFacts: async () => ({
                    hasPayingSubscription: false,
                    hasRunningTrial: false,
                    hasAgreement: true
                }),
                readCourtesyPauseFact: async () => ({ hasCourtesyPausedSubscription: false })
            },
            getOrCreateCode,
            seenStore: { readSeenAt: async () => ({ seenAt: null }) },
            referralModel: { listForReferrer: async () => ({ rows: [] }) }
        } as unknown as MyReferralsDeps;
        const real = realService.getMyReferrals as typeof getMyReferrals;
        mockGetMyReferrals.mockImplementation((input: Parameters<typeof getMyReferrals>[0]) =>
            real({ ...input, deps })
        );
        const app = buildApp(userActor);

        // Act
        const res = await app.request('/api/v1/protected/referrals/me');

        // Assert
        expect(res.status).toBe(200);
        const body = (await res.json()) as { data: unknown };
        expect(body.data).toEqual({
            eligible: false,
            enabled: true,
            reason: 'AGREEMENT_ONLY',
            program: { rewardMonths: 1, annualCapMonths: 6 },
            readAt: NOW.toISOString(),
            referrals: [],
            summary: { monthsApplied: 0, monthsBanked: 0, capRemainingMonths: 6 }
        });
        expect(MyReferralsResponseSchema.safeParse(body.data).success).toBe(true);
        expect(getOrCreateCode).not.toHaveBeenCalled();
    });
});
