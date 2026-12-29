import type { BillingForVerticals } from '@repo/billing-verticals-contract';
import {
    accommodations,
    and,
    eq,
    experiences,
    getDb,
    isNull,
    planCatalogModel,
    venues
} from '@repo/db';
import { type AccommodationFamily, VerticalEnum } from '@repo/schemas';
import type { CoverageNoticeRegistry } from '@repo/service-core';
import {
    type BootstrapCoverageReader,
    type EffectiveLimitBreakdown,
    type EffectiveSetPort,
    effectiveSetSnapshotCodec,
    type LimitAfterPlanChange,
    type LimitSource,
    type ListingAccessFacts,
    type ListingLimitDeltaPort,
    type ListingVertical,
    type PreTrialDraftLimitsPort,
    readEffectiveSet,
    readListingAccessFacts,
    rehydrateEffectiveSet,
    resolveEffectiveLimitBreakdown,
    resolveEffectiveSet,
    resolveLimitAfterPlanChange,
    resolveLimitSources,
    resolveListingLimitDelta,
    resolveOwnerListingLimitDeltas,
    resolvePreTrialDraftLimits,
    resolvePreTrialEffectiveSet,
    type SourceGrant
} from '@repo/verticals';
import { createApiEffectiveSetCache } from '../effective-set-cache';
import { buildTrialStartReader } from '../listing-publication/trial-start-reader';
import {
    createApiBillingCanCharge,
    createApiBillingCoverage,
    createApiBillingRetentionStopped
} from './billing-coverage';
import { createBootstrapCoverageReader } from './bootstrap-coverage-reader';
import { getCoverageNotices } from './coverage-notices';

/** Production ports for the listing access resolver. */
export interface ListingAccessPorts {
    /**
     * Billing's forward contract, every member real (contract §6.3, G13), plus the
     * post-commit entry point of the shared coverage-changed registry.
     */
    readonly billing: BillingForVerticals & Pick<CoverageNoticeRegistry, 'emitCoverageChanged'>;
    readonly effectiveSet: EffectiveSetPort;
    /** Reads current coverage and capabilities without a cached authorization snapshot. */
    readonly freshEffectiveSet: EffectiveSetPort;
    /**
     * Read-only trial and BASE reader the effective set resolves with. Exposed so
     * the WhatsApp quota reads the trial window (`startedAt`/`endsAt`) from the
     * same rows (HOS-2783 spec 6.5).
     */
    readonly trials: BootstrapCoverageReader;
    /**
     * The photo caps a pre-trial owner may use on a DRAFT: what the trial will
     * grant at first publish (HOS-1721). Empty for anyone who is not pre-trial.
     */
    readonly preTrialDraftLimits: PreTrialDraftLimitsPort;
    /**
     * The set a pre-trial owner will hold once the trial starts, or `null` for anyone
     * else. Read only by the listing preview (HOS-354); it authorizes nothing.
     */
    readonly preTrialEffectiveSet: (args: {
        readonly userId: string;
        readonly vertical: VerticalEnum;
    }) => Promise<Awaited<ReturnType<EffectiveSetPort>> | null>;
    /**
     * A FRESH (uncached) breakdown of the listing photo keys, over the same
     * coverage and fold as the effective set (HOS-2495). Read only by the photo
     * allowance; step 7 never reads it.
     */
    readonly limitBreakdown: (
        args: Pick<
            Parameters<typeof resolveEffectiveLimitBreakdown>[0],
            'userId' | 'vertical' | 'keys'
        >
    ) => Promise<ReadonlyMap<string, EffectiveLimitBreakdown>>;
    /** The limit one key will have once a queued plan change takes effect. */
    readonly limitAfterPlanChange: LimitAfterPlanChange;
    /**
     * The folded sources behind one limit key, each with its plan or add-on
     * reference (HOS-2783 spec 6.8; the WhatsApp usage panel names them).
     */
    readonly limitSources: (args: {
        readonly userId: string;
        readonly vertical: VerticalEnum;
        readonly key: string;
    }) => Promise<readonly LimitSource[]>;
    /**
     * What the `LISTING`-scope add-ons of ONE listing grant of one limit key (HOS-2669), folded
     * by step 7 onto the cached effective value for that listing only.
     */
    readonly listingLimitDelta: ListingLimitDeltaPort;
    /**
     * The same grants for every listing of an owner, from one coverage read: what a page of
     * public listings trims each gallery with (HOS-2669).
     */
    readonly ownerListingLimitDeltas: (args: {
        readonly userId: string;
        readonly vertical: VerticalEnum;
        readonly key: string;
    }) => Promise<ReadonlyMap<string, readonly SourceGrant[]>>;
    readonly loadFacts: (args: {
        readonly vertical: ListingVertical;
        readonly listingId: string;
    }) => Promise<{
        readonly facts:
            | (ListingAccessFacts & {
                  readonly type?: string | null;
                  /** Only an accommodation has one (HOS-55). */
                  readonly family?: AccommodationFamily;
              })
            | null;
        readonly ownerId: string | null;
    }>;
}

let ports: ListingAccessPorts | undefined;

/** Build production listing access ports once; tests replace this module with vi.mock. */
export function getListingAccessPorts(): ListingAccessPorts {
    if (ports) return ports;
    const reader = createBootstrapCoverageReader();
    // Every billing answer is real: `coverage` (HOS-1532), `retentionStopped` and
    // `canCharge` (HOS-1534), and the coverage-changed registry (HOS-1533):
    // `onCoverageChanged`/`emitCoverageChanged` come from the one process-wide
    // registry the billing writers, the trial machine and the publication share.
    // The `reader` stays: the trial and BASE resolution are verticals' in both
    // implementations, not a bootstrap answer (contract §6.3).
    const notices = getCoverageNotices();
    const billing: ListingAccessPorts['billing'] = {
        coverage: createApiBillingCoverage({ reader }).coverage,
        retentionStopped: createApiBillingRetentionStopped().retentionStopped,
        canCharge: createApiBillingCanCharge().canCharge,
        onCoverageChanged: notices.onCoverageChanged,
        emitCoverageChanged: notices.emitCoverageChanged
    };
    const cache = createApiEffectiveSetCache(effectiveSetSnapshotCodec);
    const effectiveSet: EffectiveSetPort = ({ userId, vertical }) =>
        readEffectiveSet({
            reader: planCatalogModel,
            billing,
            trials: reader,
            userId,
            vertical,
            cache
        });
    const freshEffectiveSet: EffectiveSetPort = async ({ userId, vertical }) =>
        rehydrateEffectiveSet({
            version: 1,
            ...(await resolveEffectiveSet({
                reader: planCatalogModel,
                billing,
                trials: reader,
                userId,
                vertical
            }))
        });
    const trialPlans = buildTrialStartReader({ client: getDb() });
    const preTrialDraftLimits: PreTrialDraftLimitsPort = ({ userId, vertical }) =>
        resolvePreTrialDraftLimits({
            billing,
            reader: planCatalogModel,
            trialPlans,
            userId,
            vertical
        });
    const preTrialEffectiveSet: ListingAccessPorts['preTrialEffectiveSet'] = ({
        userId,
        vertical
    }) =>
        resolvePreTrialEffectiveSet({
            billing,
            reader: planCatalogModel,
            trials: reader,
            trialPlans,
            userId,
            vertical
        });
    const limitBreakdown: ListingAccessPorts['limitBreakdown'] = ({ userId, vertical, keys }) =>
        resolveEffectiveLimitBreakdown({
            reader: planCatalogModel,
            billing,
            trials: reader,
            userId,
            vertical,
            keys
        });
    const limitSources: ListingAccessPorts['limitSources'] = ({ userId, vertical, key }) =>
        resolveLimitSources({
            reader: planCatalogModel,
            billing,
            trials: reader,
            userId,
            vertical,
            key
        });
    const limitAfterPlanChange: LimitAfterPlanChange = (input) =>
        resolveLimitAfterPlanChange({
            reader: planCatalogModel,
            billing,
            trials: reader,
            ...input
        });
    const listingLimitDelta: ListingAccessPorts['listingLimitDelta'] = ({
        userId,
        vertical,
        listingId,
        key
    }) =>
        resolveListingLimitDelta({
            reader: planCatalogModel,
            billing,
            trials: reader,
            userId,
            vertical,
            listingId,
            key
        });
    const ownerListingLimitDeltas: ListingAccessPorts['ownerListingLimitDeltas'] = ({
        userId,
        vertical,
        key
    }) =>
        resolveOwnerListingLimitDeltas({
            reader: planCatalogModel,
            billing,
            trials: reader,
            userId,
            vertical,
            key
        });
    const loadFacts: ListingAccessPorts['loadFacts'] = async ({ vertical, listingId }) => {
        const db = getDb();
        let entity: unknown;
        let accommodation: typeof accommodations.$inferSelect | undefined;
        switch (vertical) {
            case VerticalEnum.ACCOMMODATION:
                [accommodation] = await db
                    .select()
                    .from(accommodations)
                    .where(and(eq(accommodations.id, listingId), isNull(accommodations.deletedAt)))
                    .limit(1);
                entity = accommodation;
                break;
            case VerticalEnum.VENUE:
                [entity] = await db
                    .select()
                    .from(venues)
                    .where(and(eq(venues.id, listingId), isNull(venues.deletedAt)))
                    .limit(1);
                break;
            case VerticalEnum.EXPERIENCE:
                [entity] = await db
                    .select()
                    .from(experiences)
                    .where(and(eq(experiences.id, listingId), isNull(experiences.deletedAt)))
                    .limit(1);
                break;
        }
        const facts = readListingAccessFacts({ entity });
        const family = accommodation?.family;
        // The row was already selected with `select()`, so the vertical's `type`
        // comes for free: no second query. `readListingAccessFacts` keeps its
        // narrow contract; the persisted type rides alongside it only for the
        // write-integrity log in `listing-access.ts`.
        const type =
            entity !== null &&
            typeof entity === 'object' &&
            'type' in entity &&
            typeof entity.type === 'string'
                ? entity.type
                : null;
        return {
            facts: facts ? { ...facts, type, ...(family && { family }) } : null,
            ownerId: facts?.ownerId ?? null
        };
    };
    ports = {
        billing,
        effectiveSet,
        limitAfterPlanChange,
        freshEffectiveSet,
        trials: reader,
        preTrialDraftLimits,
        preTrialEffectiveSet,
        limitBreakdown,
        limitSources,
        listingLimitDelta,
        ownerListingLimitDeltas,
        loadFacts
    };
    return ports;
}
