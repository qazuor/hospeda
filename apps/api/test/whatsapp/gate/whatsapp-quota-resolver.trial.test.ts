/**
 * HOS-2783 spec 6.5: the resolver assembles the trial and monthly terms from
 * fake ports (effective set, trial row, attribution counts).
 */
import { TrialStatusEnum, VerticalEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { resolveWhatsAppQuota } from '../../../src/whatsapp/gate/whatsapp-quota-resolver';

const ENTITLEMENT = 'whatsapp_assistant_access';
const MONTHLY = 'max_whatsapp_interactions_per_month';
const TRIAL = 'max_whatsapp_interactions_per_trial';

type Fixture = {
    readonly access: boolean;
    readonly monthly?: number;
    readonly trialLimit?: number;
    readonly trial?: {
        readonly status: TrialStatusEnum;
        readonly startedAt: Date;
        readonly endsAt: Date;
    };
    readonly trialUsed?: number;
};

function makeDeps(args: {
    readonly byVertical: Partial<Record<VerticalEnum, Fixture>>;
    readonly monthlyUsed?: number;
}) {
    const effectiveSet = vi.fn(async ({ vertical }: { userId: string; vertical: VerticalEnum }) => {
        const fixture = args.byVertical[vertical];
        return {
            entitlements: {
                get: ({ key }: { key: string }) =>
                    key === ENTITLEMENT && fixture?.access ? 1 : undefined
            },
            limits: {
                get: ({ key }: { key: string }) =>
                    key === MONTHLY
                        ? fixture?.monthly
                        : key === TRIAL
                          ? fixture?.trialLimit
                          : undefined
            }
        } as never;
    });
    const findTrial = vi.fn(async ({ vertical }: { userId: string; vertical: VerticalEnum }) => {
        const trial = args.byVertical[vertical]?.trial;
        return trial
            ? ({ userId: 'u1', vertical, trialPlanId: `plan-trial-${vertical}`, ...trial } as never)
            : null;
    });
    const countTrialAttributed = vi.fn(
        async ({ vertical }: { vertical: string }) =>
            args.byVertical[vertical as VerticalEnum]?.trialUsed ?? 0
    );
    const countMonthlyAttributed = vi.fn(async () => args.monthlyUsed ?? 0);
    const warn = vi.fn();
    const debug = vi.fn();
    return {
        deps: {
            effectiveSet,
            trials: { findTrial },
            consumption: { countTrialAttributed, countMonthlyAttributed },
            logger: { warn, debug } as never
        },
        warn,
        debug,
        countTrialAttributed
    };
}

const TRIAL_FROM = new Date('2026-11-10T03:00:00.000Z');
const TRIAL_TO = new Date('2026-12-10T03:00:00.000Z');

describe('resolveWhatsAppQuota — trial terms (HOS-2783)', () => {
    it('AC-11 setup: a trial alone gives one trial term over [startedAt, endsAt) and a 0 monthly term', async () => {
        // Arrange
        const { deps, countTrialAttributed } = makeDeps({
            byVertical: {
                [VerticalEnum.ACCOMMODATION]: {
                    access: true,
                    trialLimit: 50,
                    trial: {
                        status: TrialStatusEnum.TRIAL_ACTIVE,
                        startedAt: TRIAL_FROM,
                        endsAt: TRIAL_TO
                    },
                    trialUsed: 49
                }
            }
        });

        // Act
        const quota = await resolveWhatsAppQuota({
            userId: 'u1',
            now: new Date('2026-12-02T12:00:00Z'),
            deps
        });

        // Assert
        expect(quota.terms.map((term) => [term.id, term.used, term.remaining])).toEqual([
            ['trial:accommodation', 49, 1],
            ['monthly', 0, 0]
        ]);
        expect(quota).toMatchObject({ limit: 50, count: 49, remaining: 1 });
        expect(quota.period).toEqual({
            kind: 'trial_period',
            from: TRIAL_FROM,
            to: TRIAL_TO,
            key: `trial:accommodation@${TRIAL_FROM.toISOString()}`
        });
        expect(quota.trialPlanIdByVertical).toEqual({
            [VerticalEnum.ACCOMMODATION]: 'plan-trial-accommodation'
        });
        expect(countTrialAttributed).toHaveBeenCalledWith({
            userId: 'u1',
            vertical: VerticalEnum.ACCOMMODATION,
            from: TRIAL_FROM,
            to: TRIAL_TO
        });
    });

    it('AC-13: a trial key with a trial past endsAt (status still TRIAL_ACTIVE) gives no trial term and warns', async () => {
        // Arrange
        const { deps, warn } = makeDeps({
            byVertical: {
                [VerticalEnum.ACCOMMODATION]: {
                    access: true,
                    trialLimit: 50,
                    trial: {
                        status: TrialStatusEnum.TRIAL_ACTIVE,
                        startedAt: TRIAL_FROM,
                        endsAt: new Date('2026-12-10T03:00:00.000Z')
                    }
                }
            }
        });

        // Act
        const quota = await resolveWhatsAppQuota({
            userId: 'u1',
            now: new Date('2026-12-10T03:05:00.000Z'),
            deps
        });

        // Assert
        expect(quota.terms.map((term) => term.id)).toEqual(['monthly']);
        expect(quota.remaining).toBe(0);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith(
            { userId: 'u1', vertical: VerticalEnum.ACCOMMODATION },
            expect.any(String)
        );
        expect(quota.expiredTrials).toEqual([
            {
                vertical: VerticalEnum.ACCOMMODATION,
                window: { from: TRIAL_FROM, to: new Date('2026-12-10T03:00:00.000Z') }
            }
        ]);
    });

    it('AC-13: warns once per (user, vertical, trial) per process, then logs at debug', async () => {
        // Arrange
        const expired = {
            access: true,
            trialLimit: 50,
            trial: {
                status: TrialStatusEnum.TRIAL_ACTIVE,
                startedAt: TRIAL_FROM,
                endsAt: new Date('2026-12-10T03:00:00.000Z')
            }
        };
        const { deps, warn, debug } = makeDeps({
            byVertical: { [VerticalEnum.ACCOMMODATION]: expired, [VerticalEnum.VENUE]: expired }
        });
        const now = new Date('2026-12-11T12:00:00.000Z');

        // Act
        for (let message = 0; message < 3; message += 1) {
            await resolveWhatsAppQuota({ userId: 'u-throttle', now, deps });
        }
        await resolveWhatsAppQuota({ userId: 'u-other', now, deps });

        // Assert: two verticals of u-throttle, one each of u-other.
        expect(warn).toHaveBeenCalledTimes(4);
        expect(debug).toHaveBeenCalledTimes(4);
        expect(debug).toHaveBeenCalledWith(
            { userId: 'u-throttle', vertical: VerticalEnum.VENUE },
            expect.any(String)
        );
    });

    it('AC-16: paid venue monthly + accommodation trial gives trial first, then monthly, with the total balance', async () => {
        // Arrange
        const { deps, warn } = makeDeps({
            byVertical: {
                [VerticalEnum.ACCOMMODATION]: {
                    access: true,
                    trialLimit: 50,
                    trial: {
                        status: TrialStatusEnum.TRIAL_ACTIVE,
                        startedAt: new Date('2026-12-10T03:00:00.000Z'),
                        endsAt: new Date('2027-01-09T03:00:00.000Z')
                    }
                },
                [VerticalEnum.VENUE]: { access: true, monthly: 300 }
            },
            monthlyUsed: 100
        });

        // Act
        const quota = await resolveWhatsAppQuota({
            userId: 'u1',
            now: new Date('2026-12-10T12:00:00Z'),
            deps
        });

        // Assert
        expect(quota.terms.map((term) => [term.id, term.remaining])).toEqual([
            ['trial:accommodation', 50],
            ['monthly', 200]
        ]);
        expect(quota.remaining).toBe(250);
        expect(quota.period?.kind).toBe('mixed');
        expect(warn).not.toHaveBeenCalled();
    });

    it('does not read the trial row of a vertical without the trial key', async () => {
        // Arrange
        const { deps } = makeDeps({
            byVertical: { [VerticalEnum.ACCOMMODATION]: { access: true, monthly: 300 } }
        });

        // Act
        await resolveWhatsAppQuota({ userId: 'u1', now: new Date('2026-12-02T12:00:00Z'), deps });

        // Assert
        expect(deps.trials.findTrial).not.toHaveBeenCalled();
    });
});
