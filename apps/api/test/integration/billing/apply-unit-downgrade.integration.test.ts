/**
 * What stays published when a scheduled downgrade is applied, or a plan is contracted after the
 * trial, for an owner with complexes and hotels (HOS-55, U10.6). It runs the production job, the
 * real surplus step, plan catalog and coverage, and the listener of the coverage notice, which
 * recalculates WITHOUT the choice right after. The order itself is tested in
 * `packages/verticals/test/publication/unit-coverage*.test.ts`.
 */
import { randomUUID } from 'node:crypto';
import {
    accommodationMedia,
    accommodationOccupancy,
    accommodations,
    accommodationUnits,
    asc,
    billingOptions,
    eq,
    getDb,
    inArray,
    listingPublicationModel,
    plans,
    planVersionEntitlements,
    planVersionLimits,
    planVersions,
    subscriptionScheduledChanges,
    subscriptions
} from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { LimitKeyEnum, PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { activateSubscription, startSubscription } from '@repo/service-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { subscriptionScheduledChangeJob } from '../../../src/cron/jobs/subscription-scheduled-change.job';
import { injectClock } from '../../../src/utils/clock';
import { validateApiEnv } from '../../../src/utils/env';
import { getCoverageNotices } from '../../../src/utils/listing-access/coverage-notices';
import {
    drainListingCoverageRecalculations,
    subscribeListingCoverageRecalculation
} from '../../../src/utils/listing-publication/coverage-listener';
import { apiLogger } from '../../../src/utils/logger';
import { testDb } from '../../e2e/setup/test-database';
import {
    createListing,
    createOwner,
    createTrial,
    createVerticalDestination,
    ensureAccommodationCatalog
} from '../listing-publication/publication-routes.helpers';
import { seedTrialUnitCaps, seedUnits } from '../listing-publication/unit-publication.helpers';

const vertical: VerticalEnum.ACCOMMODATION = VerticalEnum.ACCOMMODATION;
const START = new Date('2026-10-10T12:00:00.000Z');
const HOUR = 3_600_000;
const { DRAFT, PUBLISHED, UNPUBLISHED_BY_BILLING } = PublicationStatusEnum;
const LISTINGS = LimitKeyEnum.MAX_ACCOMMODATIONS;
const COMPLEX = LimitKeyEnum.MAX_COMPLEX_UNITS;
const HOTEL = LimitKeyEnum.MAX_HOTEL_ROOMS;
type Limits = Partial<Record<LimitKeyEnum, number>>;

let now = START;
let stopListening: (() => void) | undefined;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    injectClock({ clock: { now: () => now } });
});
beforeEach(async () => {
    now = START;
    await testDb.clean();
    await ensureAccommodationCatalog();
    stopListening = subscribeListingCoverageRecalculation();
});
afterEach(async () => {
    await drainListingCoverageRecalculations();
    stopListening?.();
    await testDb.clean();
});
afterAll(async () => testDb.teardown());

/** A plan version with these limits, and its monthly price. */
async function seedPlan(limits: Limits) {
    return getDb().transaction(async (tx) => {
        const [plan] = await tx
            .insert(plans)
            .values({
                vertical,
                family: 'COMPLEX',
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
                sellable: false,
                current: true,
                trialDays: 0,
                allowsPause: false
            })
            .returning({ id: planVersions.id });
        if (!version) throw new Error('Plan version insert failed');
        await tx
            .insert(planVersionEntitlements)
            .values({ planVersionId: version.id, key: 'publish_accommodations' });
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
                cycle: 'monthly',
                amount: 10_000,
                currency: 'ARS'
            })
            .returning({ id: billingOptions.id });
        if (!option) throw new Error('Billing option insert failed');
        return { planVersionId: version.id, billingOptionId: option.id };
    });
}

/** An owner on a plan with room for everything. `apply` runs the date of its downgrade. */
async function ownerWithDowngrade(target: Limits) {
    const { id: ownerId } = await createOwner();
    const source = await seedPlan({ [LISTINGS]: 20, [COMPLEX]: 20, [HOTEL]: 20 });
    const lower = await seedPlan(target);
    const [subscription] = await getDb()
        .insert(subscriptions)
        .values({
            userId: ownerId,
            vertical,
            ...source,
            paymentMethod: 'CARD',
            status: 'ACTIVE',
            class: 'PRINCIPAL'
        })
        .returning({ id: subscriptions.id });
    if (!subscription) throw new Error('Subscription insert failed');

    const apply = async (keepSelection?: Record<string, string[]>) => {
        await getDb()
            .insert(subscriptionScheduledChanges)
            .values({
                subscriptionId: subscription.id,
                targetPlanVersionId: lower.planVersionId,
                targetBillingOptionId: lower.billingOptionId,
                effectiveAt: new Date(now.getTime() - HOUR),
                keepSelection: keepSelection ?? null
            });
        const result = await subscriptionScheduledChangeJob.handler({
            logger: apiLogger,
            startedAt: new Date(),
            dryRun: false
        } as never);
        expect(result.details).toMatchObject({ applied: 1, failed: 0, warnings: [] });
        await drainListingCoverageRecalculations();
    };
    return { ownerId, apply };
}

const unitsOf = (ownerId: string) =>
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

const listingsOf = (ownerId: string) =>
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

async function inState(ownerId: string, status: 'PUBLISHED' | 'STORED'): Promise<string[]> {
    return (await unitsOf(ownerId)).filter((row) => row.status === status).map(({ id }) => id);
}

const sorted = (ids: readonly string[]) => [...ids].sort();

async function listingStatus(listingId: string) {
    const [row] = await getDb()
        .select({ status: accommodations.publicationStatus })
        .from(accommodations)
        .where(eq(accommodations.id, listingId));
    return row?.status;
}

/** One more notice, an hour later: it recalculates without the choice and moves nothing. */
async function expectStable(ownerId: string): Promise<void> {
    const read = async () => ({
        units: await unitsOf(ownerId),
        listings: await listingsOf(ownerId)
    });
    const before = await read();
    now = new Date(now.getTime() + HOUR);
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

/** Gives the units, in order, a first publication on consecutive days. The first is the oldest. */
async function age(unitIds: readonly string[]): Promise<void> {
    for (const [index, id] of unitIds.entries())
        await getDb()
            .update(accommodationUnits)
            .set({ firstPublishedAt: new Date(Date.UTC(2026, 0, index + 1)) })
            .where(eq(accommodationUnits.id, id));
}

/** A complex or hotel whose units are given from the oldest to the newest. */
async function agedUnits(input: Parameters<typeof seedUnits>[0]) {
    const seeded = await seedUnits(input);
    await age(seeded.published);
    return seeded;
}

/** Common listings published on consecutive days, the first one the oldest. */
async function commonListings(ownerId: string, count: number): Promise<string[]> {
    const ids: string[] = [];
    for (let index = 0; index < count; index += 1) {
        const id = await createListing({
            ownerId,
            destinationId: await createVerticalDestination(),
            status: PUBLISHED
        });
        await getDb().transaction((tx) =>
            listingPublicationModel.insertStatusChangedEvent({
                tx: tx as never,
                vertical,
                listingId: id,
                from: DRAFT,
                to: PUBLISHED,
                actorType: 'owner',
                actorId: ownerId,
                correlationId: randomUUID(),
                occurredAt: new Date(Date.UTC(2026, 0, index + 1))
            })
        );
        ids.push(id);
    }
    return ids;
}

describe('a downgrade with a choice', () => {
    it('keeps the 2 chosen, and stores the rest with photos and calendar (AC-16.3)', async () => {
        const { ownerId, apply } = await ownerWithDowngrade({ [COMPLEX]: 2 });
        const kept = await agedUnits({ ownerId, published: 5 });
        const hidden = await agedUnits({ ownerId, published: 3 });
        const listingIds = [kept.listingId, hidden.listingId];
        await getDb()
            .insert(accommodationOccupancy)
            .values(
                [kept, hidden].flatMap(({ listingId, published }) =>
                    published.map((unitId, index) => ({
                        accommodationId: listingId,
                        unitId,
                        // The index of before units still allows one row per listing and day.
                        date: `2026-12-${20 + index}`,
                        source: 'MANUAL' as const,
                        note: `Booked ${unitId}`,
                        createdById: ownerId
                    }))
                )
            );
        const contentOf = async () => ({
            photos: await getDb()
                .select()
                .from(accommodationMedia)
                .where(inArray(accommodationMedia.accommodationId, listingIds))
                .orderBy(asc(accommodationMedia.id)),
            days: await getDb()
                .select()
                .from(accommodationOccupancy)
                .where(inArray(accommodationOccupancy.accommodationId, listingIds))
                .orderBy(asc(accommodationOccupancy.id))
        });
        const before = await contentOf();
        expect([before.photos.length, before.days.length]).toEqual([2, 8]);
        const chosen = kept.published.slice(3);

        await apply({ [COMPLEX]: chosen });

        expect(await inState(ownerId, 'PUBLISHED')).toEqual(sorted(chosen));
        expect(await inState(ownerId, 'STORED')).toHaveLength(6);
        expect(await listingStatus(kept.listingId)).toBe(PUBLISHED);
        expect(await listingStatus(hidden.listingId)).toBe(UNPUBLISHED_BY_BILLING);
        expect(await contentOf()).toEqual(before);
        await expectStable(ownerId);
    });

    it('applies the choice of each limit: listings, complex units and hotel rooms', async () => {
        const { ownerId, apply } = await ownerWithDowngrade({
            [LISTINGS]: 1,
            [COMPLEX]: 1,
            [HOTEL]: 1
        });
        const common = await commonListings(ownerId, 2);
        const complex = await agedUnits({ ownerId, published: 2 });
        const hotel = await agedUnits({ ownerId, published: 2, family: 'HOTEL' });
        const [, listing = ''] = common;
        const [, cabin = ''] = complex.published;
        const [, room = ''] = hotel.published;

        await apply({ [LISTINGS]: [listing], [COMPLEX]: [cabin], [HOTEL]: [room] });

        expect(await inState(ownerId, 'PUBLISHED')).toEqual(sorted([cabin, room]));
        expect(await Promise.all(common.map(listingStatus))).toEqual([
            UNPUBLISHED_BY_BILLING,
            PUBLISHED
        ]);
        await expectStable(ownerId);
    });

    it('ignores what no longer exists, is hidden or is not theirs: the oldest stays (AC-16.5)', async () => {
        const { ownerId, apply } = await ownerWithDowngrade({ [COMPLEX]: 2 });
        const { published } = await agedUnits({ ownerId, published: 6 });
        const [, , , hiddenUnit = '', deletedUnit = '', valid = ''] = published;
        await getDb()
            .update(accommodationUnits)
            .set({ status: 'DRAFT' })
            .where(eq(accommodationUnits.id, hiddenUnit));
        await getDb()
            .update(accommodationUnits)
            .set({ deletedAt: START })
            .where(eq(accommodationUnits.id, deletedUnit));
        const hiddenListing = await agedUnits({ ownerId, published: 1, status: DRAFT });
        const stranger = await ownerWithDowngrade({ [COMPLEX]: 20 });
        const foreign = await agedUnits({ ownerId: stranger.ownerId, published: 1 });
        const foreignBefore = await unitsOf(stranger.ownerId);

        await apply({
            [COMPLEX]: [
                randomUUID(),
                hiddenUnit,
                deletedUnit,
                ...hiddenListing.published,
                ...foreign.published,
                valid
            ]
        });

        const rows = new Map((await unitsOf(ownerId)).map((row) => [row.id, row]));
        // The valid one stays, and the place left goes to the oldest.
        expect(published.map((id) => rows.get(id)?.status)).toEqual([
            'PUBLISHED',
            'STORED',
            'STORED',
            'DRAFT',
            'PUBLISHED',
            'PUBLISHED'
        ]);
        expect(rows.get(deletedUnit)?.deletedAt).toEqual(START);
        expect(await listingStatus(hiddenListing.listingId)).toBe(DRAFT);
        expect(await unitsOf(stranger.ownerId)).toEqual(foreignBefore);
        await expectStable(ownerId);
    });

    it('between common plans keeps the listings chosen, as a row written before units', async () => {
        const { ownerId, apply } = await ownerWithDowngrade({ [LISTINGS]: 2 });
        const listings = await commonListings(ownerId, 4);

        await apply({ [LISTINGS]: listings.slice(2) });

        expect(await Promise.all(listings.map(listingStatus))).toEqual([
            UNPUBLISHED_BY_BILLING,
            UNPUBLISHED_BY_BILLING,
            PUBLISHED,
            PUBLISHED
        ]);
        await expectStable(ownerId);
    });
});

describe('a downgrade without a choice', () => {
    it('keeps the 2 oldest (AC-16.4)', async () => {
        const { ownerId, apply } = await ownerWithDowngrade({ [COMPLEX]: 2 });
        const { published } = await seedUnits({ ownerId, published: 5 });
        await age([...published].reverse());

        await apply();

        expect(await inState(ownerId, 'PUBLISHED')).toEqual(sorted(published.slice(3)));
        expect(await inState(ownerId, 'STORED')).toEqual(sorted(published.slice(0, 3)));
        await expectStable(ownerId);
    });

    it.each([
        { cap: 2, listing: PUBLISHED, title: 'the listing shows the other one' },
        { cap: 1, listing: UNPUBLISHED_BY_BILLING, title: 'with none in service it is hidden' }
    ])('the oldest in repair keeps its place: $title (AC-16.17)', async ({ cap, listing }) => {
        const { ownerId, apply } = await ownerWithDowngrade({ [COMPLEX]: cap });
        const { listingId, published } = await agedUnits({ ownerId, published: 4 });
        await getDb()
            .update(accommodationUnits)
            .set({ outOfService: true })
            .where(eq(accommodationUnits.id, published[0] ?? ''));

        await apply();

        expect(await inState(ownerId, 'PUBLISHED')).toEqual(sorted(published.slice(0, cap)));
        expect(await inState(ownerId, 'STORED')).toEqual(sorted(published.slice(cap)));
        expect(await listingStatus(listingId)).toBe(listing);
        await expectStable(ownerId);
    });
});

describe('contracting after the trial', () => {
    it('Complejo Básico leaves the 2 oldest of 12, and stores 10 (AC-15.5)', async () => {
        await seedTrialUnitCaps();
        const { id: ownerId } = await createOwner();
        await createTrial({ userId: ownerId, status: 'TRIAL_ACTIVE', now });
        const { listingId, published } = await agedUnits({ ownerId, published: 12 });
        // The trial covers the 12 of them.
        await expectStable(ownerId);
        expect(await inState(ownerId, 'PUBLISHED')).toHaveLength(12);
        const { planVersionId, billingOptionId } = await seedPlan({ [COMPLEX]: 2 });
        const clock = { now: () => now };
        const provider = new FakePaymentProvider({
            idNamespace: randomUUID(),
            clock,
            honestAbout: [{ lie: 'M1', why: 'fixture signup' }]
        });
        const ports = {
            provider,
            clock,
            planPolicy: async () => ({
                graceDays: 10,
                allowsPause: false,
                current: true,
                sellable: true
            }),
            beforeCancelNotice: { beforeCancel: async () => 'SENT' as const },
            touristVipInheritance: { inherits: async () => false },
            coverageNotices: getCoverageNotices()
        };

        const started = await startSubscription(
            {
                userId: ownerId,
                billingOptionId,
                returnUrl: 'https://example.test/return',
                payerEmail: 'payer@example.test'
            },
            ports
        );
        await drainListingCoverageRecalculations();
        // Nothing moves until the checkout is authorized.
        expect(await inState(ownerId, 'PUBLISHED')).toHaveLength(12);
        await provider.approve({ authorizationId: started.authorizationId });
        expect(await activateSubscription(started.subscriptionId, ports)).toMatchObject({
            activated: true
        });
        await drainListingCoverageRecalculations();

        const rows = await getDb()
            .select({ status: subscriptions.status, planVersionId: subscriptions.planVersionId })
            .from(subscriptions)
            .where(eq(subscriptions.userId, ownerId));
        expect(rows).toEqual([{ status: 'ACTIVE', planVersionId }]);
        expect(await inState(ownerId, 'PUBLISHED')).toEqual(sorted(published.slice(0, 2)));
        expect(await inState(ownerId, 'STORED')).toEqual(sorted(published.slice(2)));
        expect(await listingStatus(listingId)).toBe(PUBLISHED);
        await expectStable(ownerId);
    });
});
