import { TrialStatusEnum, VerticalEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { getWhatsAppUsageStatus } from '../../../src/whatsapp/gate/whatsapp-usage-status';

const ENTITLEMENT = 'whatsapp_assistant_access';
const LIMIT = 'max_whatsapp_interactions_per_month';
const NOW = new Date('2027-01-01T02:30:00Z'); // 2026-12-31 23:30 in Argentina

type VerticalFixture = { readonly access: boolean; readonly limit?: number };

/** Fake ports: an effective-set reader plus a spy-able monthly counter. */
function makeDeps(args: {
    readonly byVertical: Partial<Record<VerticalEnum, VerticalFixture>>;
    readonly count?: number;
}) {
    const effectiveSet = vi.fn(async ({ vertical }: { userId: string; vertical: VerticalEnum }) => {
        const fixture = args.byVertical[vertical];
        return {
            entitlements: {
                get: ({ key }: { key: string }) =>
                    key === ENTITLEMENT && fixture?.access ? 1 : undefined
            },
            limits: {
                get: ({ key }: { key: string }) => (key === LIMIT ? fixture?.limit : undefined)
            }
        } as never;
    });
    const countMonthlyAttributed = vi.fn(async () => args.count ?? 0);
    return {
        deps: {
            effectiveSet,
            trials: { findTrial: vi.fn(async () => null) },
            consumption: { countMonthlyAttributed, countTrialAttributed: vi.fn(async () => 0) }
        },
        countMonthlyAttributed
    };
}

/** Breakdown ports: one PLAN source per vertical, named after it. */
const sourceDeps = {
    limitSources: vi.fn(async ({ vertical }: { vertical: VerticalEnum }) => [
        {
            type: 'SUBSCRIPTION' as const,
            reference: { kind: 'PLAN_VERSION' as const, planVersionId: `pv-${vertical}` },
            value: 300
        }
    ]),
    planNamesByPlanIds: vi.fn(async () => new Map<string, string>()),
    planNamesByVersionIds: vi.fn(
        async ({ versionIds }: { versionIds: readonly string[] }) =>
            new Map(versionIds.map((id) => [id, `Plan ${id}`]))
    ),
    addonNamesByVersionIds: vi.fn(async () => new Map<string, string>())
};

describe('getWhatsAppUsageStatus', () => {
    it('reports count and limit of a single vertical with access', async () => {
        // Arrange
        const { deps } = makeDeps({
            byVertical: { [VerticalEnum.ACCOMMODATION]: { access: true, limit: 300 } },
            count: 12
        });

        // Act
        const status = await getWhatsAppUsageStatus({ userId: 'u1', now: NOW, deps, sourceDeps });

        // Assert
        expect(status).toEqual({
            hasAccess: true,
            addonAvailable: false,
            usage: {
                count: 12,
                limit: 300,
                remaining: 288,
                period: { kind: 'calendar_month', endsAt: '2027-01-01T03:00:00.000Z' },
                terms: [
                    {
                        id: 'monthly',
                        kind: 'monthly',
                        limit: 300,
                        used: 12,
                        remaining: 288,
                        windowEndsAt: '2027-01-01T03:00:00.000Z',
                        sources: [
                            {
                                sourceKind: 'PLAN',
                                vertical: VerticalEnum.ACCOMMODATION,
                                name: 'Plan pv-accommodation',
                                limit: 300
                            }
                        ]
                    }
                ]
            }
        });
    });

    it('sums the limit across two verticals', async () => {
        // Arrange
        const { deps } = makeDeps({
            byVertical: {
                [VerticalEnum.ACCOMMODATION]: { access: true, limit: 300 },
                [VerticalEnum.VENUE]: { access: true, limit: 100 }
            },
            count: 7
        });

        // Act
        const status = await getWhatsAppUsageStatus({ userId: 'u1', now: NOW, deps, sourceDeps });

        // Assert
        expect(status.usage).toEqual({
            count: 7,
            limit: 400,
            remaining: 393,
            period: { kind: 'calendar_month', endsAt: '2027-01-01T03:00:00.000Z' },
            terms: [
                {
                    id: 'monthly',
                    kind: 'monthly',
                    limit: 400,
                    used: 7,
                    remaining: 393,
                    windowEndsAt: '2027-01-01T03:00:00.000Z',
                    sources: [
                        {
                            sourceKind: 'PLAN',
                            vertical: VerticalEnum.ACCOMMODATION,
                            name: 'Plan pv-accommodation',
                            limit: 300
                        },
                        {
                            sourceKind: 'PLAN',
                            vertical: VerticalEnum.VENUE,
                            name: 'Plan pv-venue',
                            limit: 300
                        }
                    ]
                }
            ]
        });
    });

    it('reports an unlimited plan as limit "unlimited"', async () => {
        // Arrange
        const { deps } = makeDeps({
            byVertical: { [VerticalEnum.ACCOMMODATION]: { access: true, limit: 2147483647 } },
            count: 41
        });

        // Act
        const status = await getWhatsAppUsageStatus({ userId: 'u1', now: NOW, deps, sourceDeps });

        // Assert
        expect(status).toEqual({
            hasAccess: true,
            addonAvailable: false,
            usage: {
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
                        windowEndsAt: '2027-01-01T03:00:00.000Z',
                        sources: [
                            {
                                sourceKind: 'PLAN',
                                vertical: VerticalEnum.ACCOMMODATION,
                                name: 'Plan pv-accommodation',
                                limit: 300
                            }
                        ]
                    }
                ]
            }
        });
    });

    it('reports no access as 0 of 0 with the add-on available', async () => {
        // Arrange
        const { deps, countMonthlyAttributed } = makeDeps({
            byVertical: { [VerticalEnum.ACCOMMODATION]: { access: false, limit: 300 } },
            count: 99
        });

        // Act
        const status = await getWhatsAppUsageStatus({ userId: 'u1', now: NOW, deps, sourceDeps });

        // Assert
        expect(status).toEqual({
            hasAccess: false,
            addonAvailable: true,
            usage: { count: 0, limit: 0, remaining: 0, period: null, terms: [] }
        });
        expect(countMonthlyAttributed).not.toHaveBeenCalled();
    });

    it('counts interaction rows only (feature whatsapp_assistant, never the step feature) in the month of now', async () => {
        // Arrange
        const { deps, countMonthlyAttributed } = makeDeps({
            byVertical: { [VerticalEnum.ACCOMMODATION]: { access: true, limit: 300 } }
        });

        // Act
        await getWhatsAppUsageStatus({ userId: 'u1', now: NOW, deps, sourceDeps });

        // Assert
        expect(countMonthlyAttributed).toHaveBeenCalledTimes(1);
        // Argentina month of NOW (Dec 31 23:30 local): [Dec 1 03:00Z, Jan 1 03:00Z)
        expect(countMonthlyAttributed).toHaveBeenCalledWith({
            userId: 'u1',
            from: new Date('2026-12-01T03:00:00.000Z'),
            to: new Date('2027-01-01T03:00:00.000Z')
        });
    });

    it('AC-26: a trial alone reports trial_period, its endsAt and one TRIAL source named after the trial plan', async () => {
        // Arrange
        const endsAt = new Date('2026-12-20T03:00:00.000Z');
        const deps = {
            effectiveSet: vi.fn(async ({ vertical }: { vertical: VerticalEnum }) => {
                const on = vertical === VerticalEnum.ACCOMMODATION;
                return {
                    entitlements: {
                        get: ({ key }: { key: string }) =>
                            key === ENTITLEMENT && on ? 1 : undefined
                    },
                    limits: {
                        get: ({ key }: { key: string }) =>
                            key === 'max_whatsapp_interactions_per_trial' && on ? 50 : undefined
                    }
                } as never;
            }),
            trials: {
                findTrial: vi.fn(
                    async () =>
                        ({
                            status: TrialStatusEnum.TRIAL_ACTIVE,
                            trialPlanId: 'plan-trial',
                            startedAt: new Date('2026-11-20T03:00:00.000Z'),
                            endsAt
                        }) as never
                )
            },
            consumption: {
                countTrialAttributed: vi.fn(async () => 12),
                countMonthlyAttributed: vi.fn(async () => 7)
            }
        };
        const names = {
            ...sourceDeps,
            limitSources: vi.fn(async () => []),
            planNamesByPlanIds: vi.fn(async () => new Map([['plan-trial', 'Prueba Alojamiento']]))
        };

        // Act
        const status = await getWhatsAppUsageStatus({
            userId: 'u1',
            now: new Date('2026-12-05T12:00:00Z'),
            deps,
            sourceDeps: names
        });

        // Assert: the 0 monthly term does not appear, is never sourced and,
        // though it sees 7 unattributed rows, never adds to the count.
        expect(status.usage).toEqual({
            count: 12,
            limit: 50,
            remaining: 38,
            period: { kind: 'trial_period', endsAt: endsAt.toISOString() },
            terms: [
                {
                    id: 'trial:accommodation',
                    kind: 'trial',
                    limit: 50,
                    used: 12,
                    remaining: 38,
                    windowEndsAt: endsAt.toISOString(),
                    sources: [
                        {
                            sourceKind: 'TRIAL',
                            vertical: VerticalEnum.ACCOMMODATION,
                            name: 'Prueba Alojamiento',
                            limit: 50
                        }
                    ]
                }
            ]
        });
        expect(names.limitSources).not.toHaveBeenCalled();
    });

    it('names an add-on source and leaves an unknown one as null', async () => {
        // Arrange
        const { deps } = makeDeps({
            byVertical: { [VerticalEnum.VENUE]: { access: true, limit: 100 } }
        });
        const names = {
            ...sourceDeps,
            limitSources: vi.fn(async () => [
                {
                    type: 'ADDON' as const,
                    reference: { kind: 'ADDON_VERSION' as const, addonVersionId: 'av-1' },
                    value: 100
                },
                {
                    type: 'GRANT' as const,
                    reference: { kind: 'PLAN_VERSION' as const, planVersionId: 'gone' },
                    value: 20
                }
            ]),
            planNamesByVersionIds: vi.fn(async () => new Map<string, string>()),
            addonNamesByVersionIds: vi.fn(async () => new Map([['av-1', 'Asistente WhatsApp']]))
        };

        // Act
        const status = await getWhatsAppUsageStatus({
            userId: 'u1',
            now: NOW,
            deps,
            sourceDeps: names
        });

        // Assert
        expect(status.usage.terms?.[0]?.sources).toEqual([
            {
                sourceKind: 'ADDON',
                vertical: VerticalEnum.VENUE,
                name: 'Asistente WhatsApp',
                limit: 100
            },
            { sourceKind: 'PERMANENT_GRANT', vertical: VerticalEnum.VENUE, name: null, limit: 20 }
        ]);
    });

    it('shows count = limit - remaining when a term is overdrawn (the race the gate tolerates)', async () => {
        // Arrange
        const { deps } = makeDeps({
            byVertical: { [VerticalEnum.ACCOMMODATION]: { access: true, limit: 300 } },
            count: 302
        });

        // Act
        const status = await getWhatsAppUsageStatus({ userId: 'u1', now: NOW, deps, sourceDeps });

        // Assert
        expect([status.usage.count, status.usage.limit, status.usage.remaining]).toEqual([
            300, 300, 0
        ]);
    });
});
