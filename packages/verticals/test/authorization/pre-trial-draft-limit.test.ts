/**
 * HOS-1721: a pre-trial host (no trial, no subscription, no grant) must be able
 * to put photos on their own DRAFT, capped at what the trial will grant at
 * first publish (DEC-TRIAL-007: the trial starts at the first publish, and a
 * listing cannot be published without a main photo).
 */
import {
    type CoverageResponse,
    type CoverageSource,
    CoverageSourceSchema
} from '@repo/billing-verticals-contract';
import { PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import {
    isPreTrialCoverage,
    PRE_TRIAL_DRAFT_LIMIT_KEYS_BY_VERTICAL,
    resolvePreTrialDraftLimits,
    resolvePreTrialEffectiveSet
} from '../../src/authorization/pre-trial-draft-limit';
import { resolveListingAccess } from '../../src/authorization/resolve-listing-access';
import { rehydrateEffectiveSet } from '../../src/effective-set-cache/snapshot';
import { CatalogVersionNotFoundError } from '../../src/plan-catalog/errors';
import { createInMemoryCatalog, planVersionRow } from '../plan-catalog/in-memory-catalog-reader';

const OWNER = 'owner-1';
const VERTICAL = VerticalEnum.ACCOMMODATION;
const PHOTOS = 'max_photos_per_accommodation';
const AI_QUOTA = 'max_ai_text_improve_per_month';
const UNIT_PHOTOS = 'max_photos_per_unit';

/** One limit row of an in-memory plan version. */
type LimitRow = {
    readonly key: string;
    readonly value: number;
    readonly aggregationStrategy: 'SUM';
};

const preTrialSource: CoverageSource = CoverageSourceSchema.parse({
    type: 'TRIAL',
    reference: { kind: 'PLAN_VERSION', planVersionId: 'pre-trial-version' },
    scope: 'VERTICAL',
    target: null,
    since: 'NOT_STARTED',
    until: 'NOT_STARTED',
    charged: null,
    floor: null
});
const baseSource: CoverageSource = CoverageSourceSchema.parse({
    type: 'BASE',
    reference: { kind: 'PLAN_VERSION', planVersionId: 'floor-version' },
    scope: 'VERTICAL',
    target: null,
    since: new Date('2026-01-01'),
    until: 'NEVER_EXPIRES',
    charged: null,
    floor: null
});
const subscriptionSource: CoverageSource = CoverageSourceSchema.parse({
    type: 'SUBSCRIPTION',
    reference: { kind: 'PLAN_VERSION', planVersionId: 'basic-version' },
    scope: 'VERTICAL',
    target: null,
    since: new Date('2026-01-01'),
    until: new Date('2026-12-31'),
    charged: true,
    floor: null
});

const PRE_TRIAL: CoverageResponse = { covered: false, sources: [preTrialSource, baseSource] };

/** Ports for an actor whose effective set holds `limits` and nothing else. */
function accessPorts(args: {
    readonly vertical?: VerticalEnum;
    readonly limits?: readonly { readonly key: string; readonly value: number }[];
    readonly entitlements?: readonly { readonly key: string; readonly value: number }[];
    readonly draftLimits?: ReadonlyMap<string, number>;
}) {
    const coverage = vi.fn(async () => PRE_TRIAL);
    const effectiveSet = vi.fn(async ({ userId }: { userId: string; vertical: VerticalEnum }) =>
        rehydrateEffectiveSet({
            version: 1,
            userId,
            vertical: args.vertical ?? VERTICAL,
            hasLiveNonTrialTitle: false,
            inheritsTouristVip: false,
            entries: [
                ...(args.limits ?? []).map(({ key, value }) => ({
                    key,
                    value,
                    strategy: 'SUM' as const
                })),
                ...(args.entitlements ?? []).map(({ key, value }) => ({
                    key,
                    value,
                    strategy: 'MAX' as const
                }))
            ]
        })
    );
    const preTrialDraftLimits = vi.fn(
        async () => args.draftLimits ?? new Map<string, number>([[PHOTOS, 15]])
    );
    return { billing: { coverage }, effectiveSet, preTrialDraftLimits };
}

function draftEdit(args: {
    readonly key?: string;
    readonly requested: number;
    readonly status?: PublicationStatusEnum;
    readonly ownerId?: string;
}) {
    return {
        actorId: OWNER,
        vertical: VERTICAL,
        facts: {
            ownerId: args.ownerId ?? OWNER,
            publicationStatus: args.status ?? PublicationStatusEnum.DRAFT
        },
        operation: 'EDIT' as const,
        limit: { key: args.key ?? PHOTOS, requested: args.requested }
    };
}

describe('HOS-1721 pre-trial photo limit on a DRAFT (step 7)', () => {
    it.each([
        [VerticalEnum.VENUE, 'max_photos_per_venue', 'edit_venue_info'],
        [VerticalEnum.EXPERIENCE, 'max_photos_per_experience', 'edit_experience_info']
    ])('uses the %s photo fallback on a DRAFT only', async (vertical, key, entitlement) => {
        const ports = accessPorts({
            vertical,
            draftLimits: new Map([[key, 15]]),
            entitlements: [{ key: entitlement, value: 1 }]
        });

        const atCap = await resolveListingAccess({
            ...draftEdit({ key, requested: 15 }),
            vertical,
            ...ports
        });
        const overCap = await resolveListingAccess({
            ...draftEdit({ key, requested: 16 }),
            vertical,
            ...ports
        });
        const published = await resolveListingAccess({
            ...draftEdit({ key, requested: 1, status: PublicationStatusEnum.PUBLISHED }),
            vertical,
            ...ports
        });

        expect(atCap).toEqual({ allowed: true, subjectId: OWNER, evaluatedSteps: [4, 5, 7] });
        expect(overCap).toEqual({
            allowed: false,
            reason: 'LIMIT_REACHED',
            key,
            max: 15,
            requested: 16
        });
        expect(published).toEqual({
            allowed: false,
            reason: 'LIMIT_REACHED',
            key,
            max: 0,
            requested: 1
        });
        expect(ports.preTrialDraftLimits.mock.calls).toHaveLength(2);
    });
    it('allows the main photo on the own DRAFT of a pre-trial actor with empty limits', async () => {
        // Arrange
        const ports = accessPorts({});
        // Act
        const result = await resolveListingAccess({ ...draftEdit({ requested: 1 }), ...ports });
        // Assert
        expect(result).toEqual({ allowed: true, subjectId: OWNER, evaluatedSteps: [4, 5, 7] });
        expect(ports.preTrialDraftLimits).toHaveBeenCalledWith({
            userId: OWNER,
            vertical: VERTICAL
        });
    });

    it('allows gallery photos up to the cap the trial will grant, and no further', async () => {
        // Arrange
        const ports = accessPorts({});
        // Act
        const atCap = await resolveListingAccess({ ...draftEdit({ requested: 15 }), ...ports });
        const overCap = await resolveListingAccess({ ...draftEdit({ requested: 16 }), ...ports });
        // Assert
        expect(atCap.allowed).toBe(true);
        expect(overCap).toEqual({
            allowed: false,
            reason: 'LIMIT_REACHED',
            key: PHOTOS,
            max: 15,
            requested: 16
        });
    });

    it('keeps a PUBLISHED listing of a pre-trial actor at the effective limit (0)', async () => {
        // Arrange: the edit capability lets the request pass step 6 and reach step 7.
        const ports = accessPorts({
            limits: [],
            entitlements: [{ key: 'edit_accommodation_info', value: 1 }]
        });
        // Act
        const result = await resolveListingAccess({
            ...draftEdit({ requested: 1, status: PublicationStatusEnum.PUBLISHED }),
            ...ports
        });
        // Assert
        expect(result).toEqual({
            allowed: false,
            reason: 'LIMIT_REACHED',
            key: PHOTOS,
            max: 0,
            requested: 1
        });
        expect(ports.preTrialDraftLimits).not.toHaveBeenCalled();
    });

    it('keeps an UNPUBLISHED_BY_BILLING listing at the effective limit (0)', async () => {
        // Arrange
        const ports = {
            ...accessPorts({}),
            effectiveSet: vi.fn(async ({ userId }: { userId: string }) =>
                rehydrateEffectiveSet({
                    version: 1,
                    userId,
                    vertical: VERTICAL,
                    hasLiveNonTrialTitle: false,
                    inheritsTouristVip: false,
                    entries: [{ key: 'edit_accommodation_info', value: 1, strategy: 'MAX' }]
                })
            )
        };
        // Act
        const result = await resolveListingAccess({
            ...draftEdit({ requested: 1, status: PublicationStatusEnum.UNPUBLISHED_BY_BILLING }),
            ...ports
        });
        // Assert
        expect(result).toEqual({
            allowed: false,
            reason: 'LIMIT_REACHED',
            key: PHOTOS,
            max: 0,
            requested: 1
        });
        expect(ports.preTrialDraftLimits).not.toHaveBeenCalled();
    });

    it('never exposes a DRAFT that belongs to somebody else', async () => {
        // Arrange
        const ports = accessPorts({});
        // Act
        const result = await resolveListingAccess({
            ...draftEdit({ requested: 1, ownerId: 'somebody-else' }),
            ...ports
        });
        // Assert
        expect(result).toEqual({ allowed: false, reason: 'NOT_FOUND' });
        expect(ports.preTrialDraftLimits).not.toHaveBeenCalled();
    });

    it('keeps a non-photo limit (AI quota) denied on a DRAFT with empty limits', async () => {
        // Arrange
        const ports = accessPorts({ draftLimits: new Map([[AI_QUOTA, 99]]) });
        // Act
        const result = await resolveListingAccess({
            ...draftEdit({ key: AI_QUOTA, requested: 1 }),
            ...ports
        });
        // Assert
        expect(result).toEqual({
            allowed: false,
            reason: 'LIMIT_REACHED',
            key: AI_QUOTA,
            max: 0,
            requested: 1
        });
        expect(ports.preTrialDraftLimits).not.toHaveBeenCalled();
    });

    it('keeps a covered user capped by their own plan limit on a DRAFT', async () => {
        // Arrange
        const ports = accessPorts({ limits: [{ key: PHOTOS, value: 10 }] });
        // Act
        const result = await resolveListingAccess({ ...draftEdit({ requested: 11 }), ...ports });
        // Assert
        expect(result).toEqual({
            allowed: false,
            reason: 'LIMIT_REACHED',
            key: PHOTOS,
            max: 10,
            requested: 11
        });
        expect(ports.preTrialDraftLimits).not.toHaveBeenCalled();
    });

    it('stays denied when the port finds no draft cap (actor is not pre-trial)', async () => {
        // Arrange
        const ports = accessPorts({ draftLimits: new Map() });
        // Act
        const result = await resolveListingAccess({ ...draftEdit({ requested: 1 }), ...ports });
        // Assert
        expect(result).toMatchObject({ allowed: false, reason: 'LIMIT_REACHED', max: 0 });
    });
});

describe('isPreTrialCoverage', () => {
    it('is true only without a title and with a trial that has not started', () => {
        expect(isPreTrialCoverage({ coverage: PRE_TRIAL })).toBe(true);
        expect(isPreTrialCoverage({ coverage: { covered: false, sources: [baseSource] } })).toBe(
            false
        );
        expect(
            isPreTrialCoverage({
                coverage: {
                    covered: true,
                    sources: [preTrialSource, subscriptionSource, baseSource]
                }
            })
        ).toBe(false);
    });
});

describe('resolvePreTrialDraftLimits', () => {
    function catalogWithTrial(
        args: {
            readonly trialDays?: number;
            readonly vertical?: VerticalEnum;
            readonly key?: string;
            readonly extraSellableLimits?: readonly LimitRow[];
            readonly extraTrialLimits?: readonly LimitRow[];
        } = {}
    ) {
        const catalog = createInMemoryCatalog();
        catalog.addPlanVersion(
            planVersionRow({
                rank: 10,
                vertical: args.vertical ?? VERTICAL,
                limits: [
                    { key: args.key ?? PHOTOS, value: 15, aggregationStrategy: 'SUM' },
                    { key: AI_QUOTA, value: 5, aggregationStrategy: 'SUM' },
                    ...(args.extraSellableLimits ?? [])
                ]
            })
        );
        catalog.addPlanVersion(
            planVersionRow({
                rank: 30,
                vertical: args.vertical ?? VERTICAL,
                limits: [{ key: args.key ?? PHOTOS, value: 40, aggregationStrategy: 'SUM' }]
            })
        );
        const trialVersionId = catalog.addPlanVersion(
            planVersionRow({
                planId: 'trial-plan',
                vertical: args.vertical ?? VERTICAL,
                sellable: false,
                limits: [
                    { key: 'max_accommodations', value: 3, aggregationStrategy: 'SUM' },
                    ...(args.extraTrialLimits ?? [])
                ]
            })
        );
        const trialPlans = {
            findTrialPlan: vi.fn(async () => ({
                planId: 'trial-plan',
                planVersionId: trialVersionId,
                trialDays: args.trialDays ?? 14
            }))
        };
        return { reader: catalog.reader, trialPlans };
    }

    it.each([
        [VERTICAL, PHOTOS, [PHOTOS, UNIT_PHOTOS]],
        [VerticalEnum.VENUE, 'max_photos_per_venue', ['max_photos_per_venue']],
        [VerticalEnum.EXPERIENCE, 'max_photos_per_experience', ['max_photos_per_experience']]
    ])('resolves the %s photo cap from the lowest-rank sellable version', async (vertical, key, draftKeys) => {
        // Arrange
        const { reader, trialPlans } = catalogWithTrial({ vertical, key });
        // Act
        const limits = await resolvePreTrialDraftLimits({
            billing: { coverage: async () => PRE_TRIAL },
            reader,
            trialPlans,
            userId: OWNER,
            vertical
        });
        // Assert: only photo keys, never the AI quota nor the trial overrides.
        expect([...limits.entries()]).toEqual([[key, 15]]);
        expect(PRE_TRIAL_DRAFT_LIMIT_KEYS_BY_VERTICAL[vertical]).toEqual(draftKeys);
    });

    it('AC-15.7: resolves 5 photos per unit from the trial plan, over a sellable plan value', async () => {
        // Arrange
        const { reader, trialPlans } = catalogWithTrial({
            extraSellableLimits: [
                { key: UNIT_PHOTOS, value: 12, aggregationStrategy: 'SUM' },
                { key: 'max_complex_units', value: 4, aggregationStrategy: 'SUM' }
            ],
            extraTrialLimits: [
                { key: UNIT_PHOTOS, value: 5, aggregationStrategy: 'SUM' },
                { key: 'max_complex_units', value: 9, aggregationStrategy: 'SUM' }
            ]
        });
        // Act
        const limits = await resolvePreTrialDraftLimits({
            billing: { coverage: async () => PRE_TRIAL },
            reader,
            trialPlans,
            userId: OWNER,
            vertical: VERTICAL
        });
        // Assert: the unit photo cap joins the gallery cap; the unit count does not.
        expect([...limits.entries()].sort()).toEqual([
            [PHOTOS, 15],
            [UNIT_PHOTOS, 5]
        ]);
    });

    it('resolves nothing for an actor who is not pre-trial', async () => {
        // Arrange
        const { reader, trialPlans } = catalogWithTrial();
        // Act
        const limits = await resolvePreTrialDraftLimits({
            billing: {
                coverage: async () => ({ covered: true, sources: [subscriptionSource, baseSource] })
            },
            reader,
            trialPlans,
            userId: OWNER,
            vertical: VERTICAL
        });
        // Assert
        expect(limits.size).toBe(0);
        expect(trialPlans.findTrialPlan).not.toHaveBeenCalled();
    });

    it('resolves nothing, without reading coverage, for a vertical with no draft key', async () => {
        // Arrange
        const { reader, trialPlans } = catalogWithTrial();
        const coverage = vi.fn(async () => PRE_TRIAL);
        // Act
        const limits = await resolvePreTrialDraftLimits({
            billing: { coverage },
            reader,
            trialPlans,
            userId: OWNER,
            vertical: VerticalEnum.TOURIST
        });
        // Assert
        expect(limits.size).toBe(0);
        expect(coverage).not.toHaveBeenCalled();
    });

    it('resolves nothing when the vertical has no trial plan', async () => {
        // Arrange
        const { reader } = catalogWithTrial();
        // Act
        const limits = await resolvePreTrialDraftLimits({
            billing: { coverage: async () => PRE_TRIAL },
            reader,
            trialPlans: { findTrialPlan: async () => null },
            userId: OWNER,
            vertical: VERTICAL
        });
        // Assert
        expect(limits.size).toBe(0);
    });

    it('resolves nothing when no version is sellable', async () => {
        // Arrange
        const catalog = createInMemoryCatalog();
        const trialVersionId = catalog.addPlanVersion(
            planVersionRow({ planId: 'trial-plan', sellable: false, limits: [] })
        );
        // Act
        const limits = await resolvePreTrialDraftLimits({
            billing: { coverage: async () => PRE_TRIAL },
            reader: catalog.reader,
            trialPlans: {
                findTrialPlan: async () => ({
                    planId: 'trial-plan',
                    planVersionId: trialVersionId,
                    trialDays: 14
                })
            },
            userId: OWNER,
            vertical: VERTICAL
        });
        // Assert
        expect(limits.size).toBe(0);
    });

    it('propagates the trial resolution error (the trial plan has no current version)', async () => {
        // Arrange: the trial plan id names no current version in the catalog.
        const { reader } = catalogWithTrial();
        // Act
        const resolving = resolvePreTrialDraftLimits({
            billing: { coverage: async () => PRE_TRIAL },
            reader,
            trialPlans: {
                findTrialPlan: async () => ({
                    planId: 'retired-trial-plan',
                    planVersionId: 'retired-version',
                    trialDays: 14
                })
            },
            userId: OWNER,
            vertical: VERTICAL
        });
        // Assert
        await expect(resolving).rejects.toBeInstanceOf(CatalogVersionNotFoundError);
    });

    it('resolves nothing when the vertical grants no trial', async () => {
        // Arrange
        const { reader, trialPlans } = catalogWithTrial({ trialDays: 0 });
        // Act
        const limits = await resolvePreTrialDraftLimits({
            billing: { coverage: async () => PRE_TRIAL },
            reader,
            trialPlans,
            userId: OWNER,
            vertical: VERTICAL
        });
        // Assert
        expect(limits.size).toBe(0);
    });
});

describe('resolvePreTrialEffectiveSet (HOS-354)', () => {
    const RICH = 'can_use_rich_description';

    function setup() {
        const catalog = createInMemoryCatalog();
        catalog.addPlanVersion(
            planVersionRow({
                rank: 10,
                vertical: VERTICAL,
                limits: [{ key: PHOTOS, value: 15, aggregationStrategy: 'SUM' }]
            })
        );
        catalog.addPlanVersion(
            planVersionRow({
                rank: 30,
                vertical: VERTICAL,
                entitlements: [
                    { key: RICH, planQuota: null, trialQuota: null, aggregationStrategy: 'MAX' }
                ],
                limits: [{ key: PHOTOS, value: 40, aggregationStrategy: 'SUM' }]
            })
        );
        const planVersionId = catalog.addPlanVersion(
            planVersionRow({ planId: 'trial-plan', vertical: VERTICAL, sellable: false })
        );
        return {
            reader: catalog.reader,
            trialPlans: {
                findTrialPlan: async () => ({ planId: 'trial-plan', planVersionId, trialDays: 14 })
            },
            trials: { findTrial: async () => null },
            userId: OWNER,
            vertical: VERTICAL
        };
    }

    it('holds what the trial will grant: top entitlements, lowest limits', async () => {
        const coverage = { covered: false, sources: [{ ...preTrialSource }] };
        const input = setup();
        const own = input.reader.findPlanVersionSummary;
        const set = await resolvePreTrialEffectiveSet({
            ...input,
            // The current set's own source grants nothing here.
            reader: {
                ...input.reader,
                findPlanVersionSummary: async (args) =>
                    (await own(args)) ?? ({ id: args.id } as never),
                findPlanVersionEffects: async (args) => {
                    try {
                        return await input.reader.findPlanVersionEffects(args);
                    } catch {
                        return { entitlements: [], limits: [] };
                    }
                }
            },
            billing: { coverage: async () => coverage }
        });
        const scope = { userId: OWNER, vertical: VERTICAL };
        expect(set?.entitlements.get({ key: RICH, ...scope })).toBe(Number.POSITIVE_INFINITY);
        expect(set?.limits.get({ key: PHOTOS, ...scope })).toBe(15);
        expect(set?.hasLiveNonTrialTitle).toBe(false);
    });

    it('is null for an account that is not pre-trial', async () => {
        const set = await resolvePreTrialEffectiveSet({
            ...setup(),
            billing: { coverage: async () => ({ covered: true, sources: [subscriptionSource] }) }
        });
        expect(set).toBeNull();
    });
});
