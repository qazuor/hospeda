/**
 * HOS-2185 T-030: `GET /api/v1/protected/whatsapp-assistant/link` (spec 6.4,
 * AC-5). The status service is replaced by the in-memory store of `harness.ts`;
 * its own suite is `test/whatsapp/linking/link-status.test.ts`.
 *
 * @module test/routes/whatsapp-assistant/link-status
 */
import { VerticalEnum } from '@repo/schemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    anonymousHeaders,
    guestHeaders,
    LINKED_AT,
    linkStore,
    mockEnv,
    resetHarness,
    userHeaders
} from './harness';

const { statusMock, quotaPorts } = vi.hoisted(() => ({
    statusMock: vi.fn(),
    quotaPorts: {
        effectiveSet: vi.fn(),
        trials: { findTrial: vi.fn(async () => null) },
        consumption: {
            countMonthlyAttributed: vi.fn(),
            countTrialAttributed: vi.fn(async () => 0)
        }
    }
}));

const ENTITLEMENT = 'whatsapp_assistant_access';
const LIMIT = 'max_whatsapp_interactions_per_month';

type VerticalFixture = { readonly access: boolean; readonly limit?: number };

/** Programs the fake effective-set reader and the monthly counter of the quota ports. */
function givenQuota(args: {
    readonly byVertical: Partial<Record<VerticalEnum, VerticalFixture>>;
    readonly count?: number;
}): void {
    quotaPorts.effectiveSet.mockImplementation(async ({ vertical }: { vertical: VerticalEnum }) => {
        const fixture = args.byVertical[vertical];
        return {
            entitlements: {
                get: ({ key }: { key: string }) =>
                    key === ENTITLEMENT && fixture?.access ? 1 : undefined
            },
            limits: {
                get: ({ key }: { key: string }) => (key === LIMIT ? fixture?.limit : undefined)
            }
        };
    });
    quotaPorts.consumption.countMonthlyAttributed.mockResolvedValue(args.count ?? 0);
}

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>())
}));
vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}));
vi.mock('../../../src/whatsapp/gate/whatsapp-assistant-gate', async (importOriginal) => ({
    ...(await importOriginal<
        typeof import('../../../src/whatsapp/gate/whatsapp-assistant-gate')
    >()),
    createDefaultWhatsAppQuotaDeps: () => quotaPorts
}));
vi.mock('../../../src/whatsapp/gate/whatsapp-usage-sources', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/whatsapp/gate/whatsapp-usage-sources')>()),
    createDefaultWhatsAppUsageSourceDeps: () => ({
        limitSources: async () => [],
        planNamesByPlanIds: async () => new Map(),
        planNamesByVersionIds: async () => new Map(),
        addonNamesByVersionIds: async () => new Map()
    })
}));
vi.mock('../../../src/whatsapp/linking/link-status', async (importOriginal) => {
    const original =
        await importOriginal<typeof import('../../../src/whatsapp/linking/link-status')>();
    return {
        ...original,
        getLinkStatus: async (input: { userId: string }) => {
            statusMock(input);
            const link = linkStore.link;
            if (!link) return { linked: false, phoneMasked: null, linkedAt: null };
            return {
                linked: true,
                phoneMasked: original.maskPhone({ phoneE164: link.phoneE164 }).phoneMasked,
                linkedAt: link.linkedAt
            };
        }
    };
});

const { initApp } = await import('../../../src/app.js');

const URL = '/api/v1/protected/whatsapp-assistant/link';

/** End of the Argentina month of the real clock, as the API serializes it. */
function monthEnd(): string {
    const now = new Date();
    const local = new Date(now.getTime() - 3 * 60 * 60_000);
    return new Date(
        Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 1, 3, 0, 0)
    ).toISOString();
}

/** The exact usage payload of a single monthly term with no named sources. */
function monthlyUsage(input: { count: number; limit: number; remaining: number }) {
    return {
        ...input,
        period: { kind: 'calendar_month', endsAt: monthEnd() },
        terms: [
            {
                id: 'monthly',
                kind: 'monthly',
                limit: input.limit,
                used: input.count,
                remaining: input.remaining,
                windowEndsAt: monthEnd(),
                sources: []
            }
        ]
    };
}

describe('GET /api/v1/protected/whatsapp-assistant/link', () => {
    const app = initApp();

    beforeEach(() => {
        statusMock.mockReset();
        quotaPorts.effectiveSet.mockReset();
        quotaPorts.consumption.countMonthlyAttributed.mockReset();
        resetHarness();
        givenQuota({
            byVertical: { [VerticalEnum.ACCOMMODATION]: { access: true, limit: 300 } },
            count: 12
        });
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('answers 401 without a session and reads nothing', async () => {
        // Act
        const res = await app.request(URL, { headers: anonymousHeaders() });

        // Assert
        expect(res.status).toBe(401);
        expect(statusMock).not.toHaveBeenCalled();
    });

    it('answers 401 to the guest actor and reads nothing', async () => {
        // Act
        const res = await app.request(URL, { headers: guestHeaders() });

        // Assert
        expect(res.status).toBe(401);
        expect(statusMock).not.toHaveBeenCalled();
    });

    it('answers 404 when the assistant flag is off and reads nothing', async () => {
        // Arrange
        mockEnv.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED = false;

        // Act
        const res = await app.request(URL, { headers: userHeaders() });

        // Assert
        expect(res.status).toBe(404);
        expect(statusMock).not.toHaveBeenCalled();
    });

    it('answers linked true with the masked phone and the link date', async () => {
        // Arrange
        linkStore.link = { phoneE164: '+5493442123456', linkedAt: LINKED_AT };

        // Act
        const res = await app.request(URL, { headers: userHeaders() });

        // Assert
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data).toEqual({
            linked: true,
            phoneMasked: '+54 ••• 3456',
            linkedAt: LINKED_AT.toISOString(),
            hasAccess: true,
            addonAvailable: false,
            usage: monthlyUsage({ count: 12, limit: 300, remaining: 288 }),
            assistantPhone: '+5493442000000'
        });
        expect(JSON.stringify(body)).not.toContain('3442123456');
    });

    it('answers linked false with null fields when there is no link', async () => {
        // Act
        const res = await app.request(URL, { headers: userHeaders() });

        // Assert
        expect(res.status).toBe(200);
        expect((await res.json()).data).toEqual({
            linked: false,
            phoneMasked: null,
            linkedAt: null,
            hasAccess: true,
            addonAvailable: false,
            usage: monthlyUsage({ count: 12, limit: 300, remaining: 288 }),
            assistantPhone: '+5493442000000'
        });
    });

    describe("Hospeda's assistant number (HOS-3236)", () => {
        it('answers the number formatted for people once linked', async () => {
            // Arrange
            mockEnv.HOSPEDA_WHATSAPP_DISPLAY_PHONE = '+5493435431234';
            linkStore.link = { phoneE164: '+5493442123456', linkedAt: LINKED_AT };

            // Act
            const res = await app.request(URL, { headers: userHeaders() });

            // Assert
            expect(res.status).toBe(200);
            expect((await res.json()).data.assistantPhone).toBe('+54 9 343 543-1234');
        });

        it('answers null when the display phone is not configured', async () => {
            // Arrange
            mockEnv.HOSPEDA_WHATSAPP_DISPLAY_PHONE = undefined;

            // Act
            const res = await app.request(URL, { headers: userHeaders() });

            // Assert
            expect(res.status).toBe(200);
            expect((await res.json()).data.assistantPhone).toBeNull();
        });
    });

    describe('usage this month (T-049)', () => {
        it('sums the limit of two verticals and reports the single counter', async () => {
            // Arrange
            givenQuota({
                byVertical: {
                    [VerticalEnum.ACCOMMODATION]: { access: true, limit: 300 },
                    [VerticalEnum.VENUE]: { access: true, limit: 100 }
                },
                count: 7
            });

            // Act
            const res = await app.request(URL, { headers: userHeaders() });

            // Assert
            expect(res.status).toBe(200);
            expect((await res.json()).data.usage).toEqual(
                monthlyUsage({ count: 7, limit: 400, remaining: 393 })
            );
        });

        it('counts interaction rows only, never the per-step feature', async () => {
            // Act
            await app.request(URL, { headers: userHeaders() });

            // Assert
            expect(quotaPorts.consumption.countMonthlyAttributed).toHaveBeenCalledTimes(1);
        });

        it('counts in the month of the request instant', async () => {
            // Arrange: 2026-12-31 23:30 in Argentina, already January in UTC.
            const instant = new Date('2027-01-01T02:30:00.000Z');
            vi.useFakeTimers({ toFake: ['Date'] });
            vi.setSystemTime(instant);

            // Act
            await app.request(URL, { headers: userHeaders() });

            // Assert
            expect(quotaPorts.consumption.countMonthlyAttributed.mock.calls[0]?.[0]).toMatchObject({
                from: new Date('2026-12-01T03:00:00.000Z'),
                to: new Date('2027-01-01T03:00:00.000Z')
            });
        });

        it('reports no access as 0 of 0 with the add-on available', async () => {
            // Arrange
            givenQuota({
                byVertical: { [VerticalEnum.ACCOMMODATION]: { access: false, limit: 300 } },
                count: 50
            });

            // Act
            const res = await app.request(URL, { headers: userHeaders() });

            // Assert
            expect(res.status).toBe(200);
            const { data } = await res.json();
            expect(data.hasAccess).toBe(false);
            expect(data.addonAvailable).toBe(true);
            expect(data.usage).toEqual({
                count: 0,
                limit: 0,
                remaining: 0,
                period: null,
                terms: []
            });
        });

        it('reports an unlimited plan as limit "unlimited"', async () => {
            // Arrange
            givenQuota({
                byVertical: { [VerticalEnum.ACCOMMODATION]: { access: true, limit: 2147483647 } },
                count: 41
            });

            // Act
            const res = await app.request(URL, { headers: userHeaders() });

            // Assert
            expect((await res.json()).data.usage).toEqual({
                count: 41,
                limit: 'unlimited',
                remaining: 'unlimited',
                period: null,
                terms: [
                    {
                        id: 'monthly',
                        kind: 'monthly',
                        limit: 'unlimited',
                        used: 41,
                        remaining: 'unlimited',
                        windowEndsAt: monthEnd(),
                        sources: []
                    }
                ]
            });
        });

        it('reads no quota while the flag is off', async () => {
            // Arrange
            mockEnv.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED = false;

            // Act
            await app.request(URL, { headers: userHeaders() });

            // Assert
            expect(quotaPorts.effectiveSet).not.toHaveBeenCalled();
        });
    });
});
