/** Plans, units and checks of the suites that apply a lower plan to complexes and hotels (HOS-55). */
import { randomUUID } from 'node:crypto';
import {
    accommodations,
    accommodationUnits,
    asc,
    billingOptions,
    eq,
    getDb,
    plans,
    planVersionEntitlements,
    planVersionLimits,
    planVersions,
    subscriptions
} from '@repo/db';
import {
    type AccommodationFamily,
    type BillingCycle,
    type LimitKeyEnum,
    VerticalEnum
} from '@repo/schemas';
import { expect } from 'vitest';
import { getCoverageNotices } from '../../../src/utils/listing-access/coverage-notices';
import { drainListingCoverageRecalculations } from '../../../src/utils/listing-publication/coverage-listener';
import { seedUnits } from '../listing-publication/unit-publication.helpers';

const vertical = VerticalEnum.ACCOMMODATION;

/** The limits of a plan, by key. */
export type Limits = Partial<Record<LimitKeyEnum, number>>;

/** A plan version with these limits, and its price. It is for complexes unless told. */
export async function seedPlan(
    limits: Limits,
    {
        cycle = 'monthly',
        sellable = false,
        entitlements = [],
        family = 'COMPLEX'
    }: {
        cycle?: BillingCycle;
        sellable?: boolean;
        entitlements?: readonly string[];
        family?: AccommodationFamily;
    } = {}
) {
    return getDb().transaction(async (tx) => {
        const [plan] = await tx
            .insert(plans)
            .values({
                vertical,
                family,
                slug: `hos55-down-${randomUUID()}`,
                name: 'Down plan'
            })
            .returning({ id: plans.id });
        if (!plan) throw new Error('Plan insert failed');
        const [version] = await tx
            .insert(planVersions)
            .values({
                planId: plan.id,
                vertical,
                rank: Math.floor(Math.random() * 1_000_000_000) + 1_000,
                sellable,
                current: true,
                trialDays: 0,
                allowsPause: false
            })
            .returning({ id: planVersions.id });
        if (!version) throw new Error('Plan version insert failed');
        await tx.insert(planVersionEntitlements).values(
            ['publish_accommodations', ...entitlements].map((key) => ({
                planVersionId: version.id,
                key
            }))
        );
        await tx.insert(planVersionLimits).values(
            Object.entries(limits).map(([key, value]) => ({
                planVersionId: version.id,
                key,
                value
            }))
        );
        const [option] = await tx
            .insert(billingOptions)
            .values({
                planVersionId: version.id,
                cycle,
                amount: 10_000,
                currency: 'ARS'
            })
            .returning({ id: billingOptions.id });
        if (!option) throw new Error('Billing option insert failed');
        return { planVersionId: version.id, billingOptionId: option.id };
    });
}

/** The units of an owner, in a stable order. */
export const unitsOf = (ownerId: string) =>
    getDb()
        .select({
            id: accommodationUnits.id,
            status: accommodationUnits.status,
            outOfService: accommodationUnits.outOfService,
            firstPublishedAt: accommodationUnits.firstPublishedAt,
            storedAt: accommodationUnits.storedAt,
            deletedAt: accommodationUnits.deletedAt
        })
        .from(accommodationUnits)
        .innerJoin(accommodations, eq(accommodations.id, accommodationUnits.accommodationId))
        .where(eq(accommodations.ownerId, ownerId))
        .orderBy(asc(accommodationUnits.id));

/** The listings of an owner, in a stable order. */
export const listingsOf = (ownerId: string) =>
    getDb()
        .select({
            id: accommodations.id,
            status: accommodations.publicationStatus,
            price: accommodations.price,
            extraInfo: accommodations.extraInfo
        })
        .from(accommodations)
        .where(eq(accommodations.ownerId, ownerId))
        .orderBy(asc(accommodations.id));

/** The units of an owner in one state. */
export async function inState(ownerId: string, status: 'PUBLISHED' | 'STORED'): Promise<string[]> {
    return (await unitsOf(ownerId)).filter((row) => row.status === status).map(({ id }) => id);
}

/** The ids in the order {@link inState} answers. */
export const sorted = (ids: readonly string[]) => [...ids].sort();

/** The publication status of one listing. */
export async function listingStatus(listingId: string) {
    const [row] = await getDb()
        .select({ status: accommodations.publicationStatus })
        .from(accommodations)
        .where(eq(accommodations.id, listingId));
    return row?.status;
}

/**
 * One more notice, an hour later: it recalculates without the choice and moves nothing. `advance`
 * moves the clock of the suite and answers the new instant.
 */
export async function expectStable(ownerId: string, advance: () => Date): Promise<void> {
    const read = async () => ({
        units: await unitsOf(ownerId),
        listings: await listingsOf(ownerId)
    });
    const before = await read();
    const now = advance();
    await getCoverageNotices().emitCoverageChanged({
        userId: ownerId,
        vertical,
        sourceType: 'SUBSCRIPTION',
        change: 'CHANGED'
    });
    await drainListingCoverageRecalculations();
    // It stamps every listing it did not lower, so this tells that it did run.
    const stamps = await getDb()
        .select({ at: accommodations.inactiveSince })
        .from(accommodations)
        .where(eq(accommodations.ownerId, ownerId));
    expect(stamps.length).toBeGreaterThan(0);
    for (const { at } of stamps) expect(at).toEqual(now);
    expect(await read()).toEqual(before);
}

/**
 * Ends the old plan while its successor still waits for its checkout, as the close of a predecessor
 * leaves them: it is over, nothing links the two, and the owner has no coverage.
 */
export async function endPredecessor(input: {
    readonly ownerId: string;
    readonly predecessorId: string;
    readonly successorId: string;
}): Promise<void> {
    const db = getDb();
    await db
        .update(subscriptions)
        .set({ status: 'CANCELLED' })
        .where(eq(subscriptions.id, input.predecessorId));
    await db
        .update(subscriptions)
        .set({ succeedsId: null })
        .where(eq(subscriptions.id, input.successorId));
    await getCoverageNotices().emitCoverageChanged({
        userId: input.ownerId,
        vertical,
        sourceType: 'SUBSCRIPTION',
        change: 'REMOVED'
    });
    await drainListingCoverageRecalculations();
}

/** Gives the units, in order, a first publication on consecutive days. The first is the oldest. */
export async function age(unitIds: readonly string[]): Promise<void> {
    for (const [index, id] of unitIds.entries())
        await getDb()
            .update(accommodationUnits)
            .set({ firstPublishedAt: new Date(Date.UTC(2026, 0, index + 1)) })
            .where(eq(accommodationUnits.id, id));
}

/** A complex or hotel whose units are given from the oldest to the newest. */
export async function agedUnits(input: Parameters<typeof seedUnits>[0]) {
    const seeded = await seedUnits(input);
    await age(seeded.published);
    return seeded;
}
