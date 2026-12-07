import { TrialStatusEnum, VerticalEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { resolveLimitSources } from '../../src/effective-set/limit-sources';
import { createInMemoryCatalog, planVersionRow } from '../plan-catalog/in-memory-catalog-reader';
import { addon, subscription, trial } from './sources';

const key = 'max_whatsapp_interactions_per_month';
const vertical = VerticalEnum.VENUE;
const userId = 'owner-1';

function fixture() {
    const catalog = createInMemoryCatalog();
    const paidId = catalog.addPlanVersion(
        planVersionRow({
            vertical,
            rank: 30,
            limits: [{ key, value: 300, aggregationStrategy: 'SUM' }]
        })
    );
    const floorId = catalog.addPlanVersion(
        planVersionRow({
            vertical,
            rank: 10,
            limits: [{ key, value: 100, aggregationStrategy: 'SUM' }]
        })
    );
    const trialVersionId = catalog.addPlanVersion(
        planVersionRow({ vertical, planId: 'trial', sellable: false })
    );
    const plan = {
        ...subscription([]).source,
        reference: { kind: 'PLAN_VERSION', planVersionId: paidId }
    } as const;
    return {
        paidId,
        sources: {
            plan,
            pack: addon({ grants: [], scope: 'USER' }).source,
            running: trial([]).source
        },
        args: {
            userId,
            vertical,
            reader: {
                ...catalog.reader,
                findAddonVersion: async () =>
                    ({
                        addonId: 'whatsapp',
                        validity: 'WHILE_SUBSCRIPTION_ALIVE',
                        validityDays: null,
                        scopeType: 'VERTICAL_SUBSCRIPTION'
                    }) as const,
                findAddonVersionEffects: async () =>
                    ({
                        entitlements: [],
                        limits: [{ key, value: 100, aggregationStrategy: 'SUM' }]
                    }) as const
            },
            trials: {
                findTrial: async () => ({
                    userId,
                    vertical,
                    status: TrialStatusEnum.TRIAL_ACTIVE,
                    trialPlanId: 'trial',
                    startedAt: new Date('2026-01-01'),
                    endsAt: new Date('2026-12-31'),
                    floor: {
                        entitlementsVersionId: paidId,
                        limitsVersionId: floorId,
                        trialPlanVersionId: trialVersionId
                    }
                })
            }
        }
    };
}

const coverage = (sources: readonly unknown[]) => ({
    coverage: async () => ({ covered: true, sources }) as never
});

describe('resolveLimitSources (HOS-2783 spec 6.8)', () => {
    it('lists the plan and the add-on apart, each with its reference and value', async () => {
        // Arrange
        const f = fixture();

        // Act
        const result = await resolveLimitSources({
            ...f.args,
            billing: coverage([f.sources.plan, f.sources.pack]),
            key
        });

        // Assert
        expect(result).toEqual([
            {
                type: 'SUBSCRIPTION',
                reference: { kind: 'PLAN_VERSION', planVersionId: f.paidId },
                value: 300
            },
            {
                type: 'ADDON',
                reference: f.sources.pack.reference,
                value: 100
            }
        ]);
    });

    it('drops a trial superseded by a subscription in the same vertical', async () => {
        // Arrange
        const f = fixture();

        // Act
        const result = await resolveLimitSources({
            ...f.args,
            billing: coverage([f.sources.running, f.sources.plan]),
            key
        });

        // Assert
        expect(result.map((source) => source.type)).toEqual(['SUBSCRIPTION']);
    });

    it('leaves out an orphan add-on (no live title) and keys with no positive value', async () => {
        // Arrange
        const f = fixture();

        // Act
        const orphan = await resolveLimitSources({
            ...f.args,
            billing: coverage([f.sources.pack]),
            key
        });
        const otherKey = await resolveLimitSources({
            ...f.args,
            billing: coverage([f.sources.plan]),
            key: 'max_photos_per_venue'
        });

        // Assert
        expect(orphan).toEqual([]);
        expect(otherKey).toEqual([]);
    });
});
