/**
 * Publishing a complex or hotel with its units on the production ports (HOS-4481): the real
 * transaction, coverage, effective set and trial. The rules themselves are in
 * `packages/verticals/test/publication/publish-listing-units.test.ts`.
 */
import { randomUUID } from 'node:crypto';
import {
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    and,
    asc,
    eq,
    getDb,
    plans,
    planVersionLimits,
    planVersions,
    trials
} from '@repo/db';
import {
    LimitKeyEnum,
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum,
    ServiceErrorCode,
    TRIAL_PLAN_ROLE,
    UNLIMITED_LIMIT_VALUE,
    VerticalEnum
} from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PublicationTransaction } from '../../../../../packages/verticals/src/publication/publication-types';
import { publishListing } from '../../../../../packages/verticals/src/publication/publish-listing';
import { unpublishListing } from '../../../../../packages/verticals/src/publication/unpublish-listing';
import { ListingPublicationService } from '../../../src/services/listing-publication/listing-publication.service';
import { injectClock } from '../../../src/utils/clock';
import { validateApiEnv } from '../../../src/utils/env';
import { getListingPublicationPorts } from '../../../src/utils/listing-publication/ports';
import { testDb } from '../../e2e/setup/test-database';
import {
    createListing,
    createOwner,
    createTrial,
    createVerticalDestination,
    ensureAccommodationCatalog
} from './publication-routes.helpers';
import { FIRST_PUBLISHED, ownerWithPlan, seedUnits } from './unit-publication.helpers';

const vertical = VerticalEnum.ACCOMMODATION;
const NOW = new Date('2026-10-10T12:00:00.000Z');
const { DRAFT, PUBLISHED } = PublicationStatusEnum;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    injectClock({ clock: { now: () => NOW } });
});
beforeEach(async () => {
    await testDb.clean();
    await ensureAccommodationCatalog();
});
afterAll(async () => testDb.teardown());

/** Publishes through PB1 on the production ports, with some port replaced when asked. */
function publish(input: {
    readonly ownerId: string;
    readonly listingId: string;
    readonly unitIds?: readonly string[];
    readonly replace?: Partial<PublicationTransaction>;
}) {
    const ports = getListingPublicationPorts();
    return publishListing({
        ...ports,
        unitOfWork: {
            runLocked: (args, work) =>
                ports.unitOfWork.runLocked(args, (tx) => work({ ...tx, ...input.replace }))
        },
        userId: input.ownerId,
        vertical,
        listingId: input.listingId,
        event: 'listing_published',
        emailPseudonym: randomUUID().replaceAll('-', '').repeat(2),
        correlationId: randomUUID(),
        ...(input.unitIds ? { unitIds: input.unitIds } : {})
    });
}

/** Everything a publication may write: the listing, its units and the owner's trial. */
async function stateOf(input: { readonly ownerId: string; readonly listingId: string }) {
    const db = getDb();
    const [listing] = await db
        .select({
            status: accommodations.publicationStatus,
            price: accommodations.price,
            extraInfo: accommodations.extraInfo
        })
        .from(accommodations)
        .where(eq(accommodations.id, input.listingId));
    const units = await db
        .select()
        .from(accommodationUnits)
        .where(eq(accommodationUnits.accommodationId, input.listingId))
        .orderBy(asc(accommodationUnits.sortOrder));
    const trial = await db.select().from(trials).where(eq(trials.userId, input.ownerId));
    return { listing, units, trial };
}

const statuses = ({ units }: Awaited<ReturnType<typeof stateOf>>) =>
    units.map(({ status }) => status);

/** Makes current a trial version with unlimited units, as the plan seed does. */
async function seedTrialUnitCaps(): Promise<void> {
    await getDb().transaction(async (tx) => {
        const [current] = await tx
            .select({ version: planVersions })
            .from(planVersions)
            .innerJoin(plans, eq(planVersions.planId, plans.id))
            .where(
                and(
                    eq(plans.vertical, vertical),
                    eq(plans.role, TRIAL_PLAN_ROLE),
                    eq(planVersions.current, true)
                )
            );
        if (!current) throw new Error('Trial plan version not found');
        await tx
            .update(planVersions)
            .set({ current: false })
            .where(eq(planVersions.id, current.version.id));
        // A version takes its limits only in the transaction that creates it.
        const [next] = await tx
            .insert(planVersions)
            .values({
                planId: current.version.planId,
                vertical,
                rank: current.version.rank,
                sellable: false,
                current: true,
                trialDays: current.version.trialDays,
                allowsPause: false
            })
            .returning({ id: planVersions.id });
        if (!next) throw new Error('Trial plan version insert failed');
        await tx.insert(planVersionLimits).values(
            [
                { key: LimitKeyEnum.MAX_ACCOMMODATIONS, value: 1 },
                { key: LimitKeyEnum.MAX_COMPLEX_UNITS, value: UNLIMITED_LIMIT_VALUE },
                { key: LimitKeyEnum.MAX_HOTEL_ROOMS, value: UNLIMITED_LIMIT_VALUE }
            ].map((limit) => ({ planVersionId: next.id, ...limit }))
        );
    });
}

describe('with a plan', () => {
    it('publishes the three complete ones and leaves the fourth (AC-4.2, AC-4.8)', async () => {
        const ownerId = await ownerWithPlan({
            [LimitKeyEnum.MAX_COMPLEX_UNITS]: 3,
            [LimitKeyEnum.MAX_ACCOMMODATIONS]: 1
        });
        // The common listing takes the only place of the listing cap.
        await createListing({
            ownerId,
            destinationId: await createVerticalDestination(),
            status: PUBLISHED
        });
        const { listingId } = await seedUnits({ ownerId, status: DRAFT, drafts: 3 });
        const [cheap] = await getDb()
            .insert(accommodationUnitGroups)
            .values({
                accommodationId: listingId,
                name: 'Sin foto',
                priceMinor: 50_000,
                capacity: 9,
                bedrooms: 1,
                bathrooms: 1
            })
            .returning({ id: accommodationUnitGroups.id });
        await getDb()
            .insert(accommodationUnits)
            .values({
                accommodationId: listingId,
                unitGroupId: cheap?.id ?? '',
                name: 'Cuarta',
                sortOrder: 9
            });

        expect(await publish({ ownerId, listingId })).toMatchObject({
            published: true,
            trialStarted: false
        });

        const state = await stateOf({ ownerId, listingId });
        expect(statuses(state)).toEqual(['PUBLISHED', 'PUBLISHED', 'PUBLISHED', 'DRAFT']);
        expect(state.units.map(({ firstPublishedAt }) => firstPublishedAt)).toEqual([
            NOW,
            NOW,
            NOW,
            null
        ]);
        // Worked out from the published units: the cheaper group has none.
        expect(state.listing).toMatchObject({
            status: PUBLISHED,
            price: { price: 1_000 },
            extraInfo: { capacity: 4 }
        });
    });

    it('refuses five with a cap of two and writes nothing (AC-4.3)', async () => {
        const ownerId = await ownerWithPlan({ [LimitKeyEnum.MAX_COMPLEX_UNITS]: 2 });
        const { listingId, drafts } = await seedUnits({ ownerId, status: DRAFT, drafts: 5 });
        const before = await stateOf({ ownerId, listingId });

        expect(await publish({ ownerId, listingId, unitIds: drafts })).toEqual({
            published: false,
            reason: 'LIMIT_REACHED',
            limitKey: 'max_complex_units',
            currentCount: 0,
            maxAllowed: 2
        });
        expect(await stateOf({ ownerId, listingId })).toEqual(before);

        const chosen = drafts.slice(0, 2);
        expect(await publish({ ownerId, listingId, unitIds: chosen })).toMatchObject({
            published: true
        });
        expect(statuses(await stateOf({ ownerId, listingId }))).toEqual([
            'PUBLISHED',
            'PUBLISHED',
            'DRAFT',
            'DRAFT',
            'DRAFT'
        ]);
    });

    it('has a cap of 0 with a plan of common listings (AC-4.4)', async () => {
        const ownerId = await ownerWithPlan({ [LimitKeyEnum.MAX_ACCOMMODATIONS]: 5 }, 'SINGLE');
        const { listingId } = await seedUnits({ ownerId, status: DRAFT, drafts: 1 });
        expect(await publish({ ownerId, listingId })).toMatchObject({
            reason: 'LIMIT_REACHED',
            currentCount: 0,
            maxAllowed: 0
        });
    });

    it('a second complex counts the units of the first one', async () => {
        const ownerId = await ownerWithPlan({ [LimitKeyEnum.MAX_COMPLEX_UNITS]: 3 });
        const a = await seedUnits({ ownerId, status: DRAFT, drafts: 2 });
        const b = await seedUnits({ ownerId, status: DRAFT, drafts: 2 });
        expect(await publish({ ownerId, listingId: a.listingId })).toMatchObject({
            published: true
        });
        expect(await publish({ ownerId, listingId: b.listingId })).toMatchObject({
            reason: 'LIMIT_REACHED',
            currentCount: 2,
            maxAllowed: 3
        });
    });

    it('publishes the same units again and keeps their first publication (AC-4.12)', async () => {
        const ownerId = await ownerWithPlan({ [LimitKeyEnum.MAX_COMPLEX_UNITS]: 3 });
        const { listingId, published, drafts } = await seedUnits({
            ownerId,
            published: 2,
            drafts: 1
        });
        const [kept = ''] = published;
        const unpublish = () =>
            unpublishListing({
                ...getListingPublicationPorts(),
                userId: ownerId,
                vertical,
                listingId,
                correlationId: randomUUID()
            });
        await unpublish();
        const hidden = await stateOf({ ownerId, listingId });
        expect(hidden.listing?.status).toBe(DRAFT);
        expect(statuses(hidden)).toEqual(['PUBLISHED', 'PUBLISHED', 'DRAFT']);

        expect(await publish({ ownerId, listingId })).toMatchObject({ published: true });
        expect(statuses(await stateOf({ ownerId, listingId }))).toEqual(statuses(hidden));

        // The second one goes back to draft, and comes back with its first date.
        await unpublish();
        await publish({ ownerId, listingId, unitIds: [kept, ...drafts] });
        expect(statuses(await stateOf({ ownerId, listingId }))).toEqual([
            'PUBLISHED',
            'DRAFT',
            'PUBLISHED'
        ]);
        await unpublish();
        await publish({ ownerId, listingId, unitIds: [...published, ...drafts] });
        const { units } = await stateOf({ ownerId, listingId });
        expect(units.map(({ status, firstPublishedAt }) => [status, firstPublishedAt])).toEqual([
            ['PUBLISHED', FIRST_PUBLISHED],
            ['PUBLISHED', FIRST_PUBLISHED],
            ['PUBLISHED', NOW]
        ]);
    });
});

describe('the trial', () => {
    it('starts with the 20 units, once (AC-15.1)', async () => {
        const { id: ownerId } = await createOwner();
        const { listingId } = await seedUnits({ ownerId, status: DRAFT, drafts: 20 });

        expect(await publish({ ownerId, listingId })).toMatchObject({
            published: true,
            trialStarted: true
        });
        const state = await stateOf({ ownerId, listingId });
        expect(statuses(state)).toEqual(Array(20).fill('PUBLISHED'));
        expect(state.listing?.status).toBe(PUBLISHED);
        expect(state.trial).toHaveLength(1);
    });

    it('already running, a complex goes out and its end does not move (AC-15.2)', async () => {
        await seedTrialUnitCaps();
        const { id: ownerId } = await createOwner();
        await createListing({
            ownerId,
            destinationId: await createVerticalDestination(),
            status: PUBLISHED
        });
        await createTrial({ userId: ownerId, status: 'TRIAL_ACTIVE', now: NOW });
        const { listingId } = await seedUnits({ ownerId, status: DRAFT, drafts: 3 });
        const before = await stateOf({ ownerId, listingId });

        expect(await publish({ ownerId, listingId })).toMatchObject({
            published: true,
            trialStarted: false,
            trialConsumed: false
        });
        const state = await stateOf({ ownerId, listingId });
        expect(statuses(state)).toEqual(Array(3).fill('PUBLISHED'));
        expect(state.trial).toEqual(before.trial);
    });

    it.each([
        'setPublicationStatus',
        'insertStatusChangedEvent'
    ] as const)('a failure in %s undoes the units and the trial', async (step) => {
        const { id: ownerId } = await createOwner();
        const { listingId } = await seedUnits({ ownerId, status: DRAFT, drafts: 2 });
        const before = await stateOf({ ownerId, listingId });
        const replace: Partial<PublicationTransaction> =
            step === 'setPublicationStatus'
                ? { setPublicationStatus: async () => false }
                : {
                      insertStatusChangedEvent: async () => {
                          throw new Error('event insert failed');
                      }
                  };

        await expect(publish({ ownerId, listingId, replace })).rejects.toThrow();
        expect(await stateOf({ ownerId, listingId })).toEqual(before);
    });
});

describe('through the publication service', () => {
    /** The refusal the owner gets for a listing that has everything of its own. */
    async function refusalFor(ownerId: string): Promise<unknown> {
        const { listingId } = await seedUnits({
            ownerId,
            status: DRAFT,
            drafts: 1,
            complete: true
        });
        return new ListingPublicationService()
            .publish({
                actor: {
                    id: ownerId,
                    roles: [RoleEnum.HOST],
                    permissions: [
                        PermissionEnum.ACCOMMODATION_UPDATE_OWN,
                        PermissionEnum.ACCOMMODATION_VIEW_OWN
                    ]
                },
                id: listingId
            })
            .then(
                () => {
                    throw new Error('It was published');
                },
                (error: unknown) => error
            );
    }

    it('names the unit cap, not the one of common listings (AC-4.4)', async () => {
        const ownerId = await ownerWithPlan({ [LimitKeyEnum.MAX_ACCOMMODATIONS]: 5 }, 'SINGLE');
        expect(await refusalFor(ownerId)).toMatchObject({
            code: ServiceErrorCode.LIMIT_REACHED,
            details: { limitKey: 'max_complex_units', currentCount: 0, maxAllowed: 0 }
        });
    });

    it('asks for a plan when the trial was used (AC-15.3)', async () => {
        const { id: ownerId } = await createOwner();
        await createTrial({ userId: ownerId, status: 'TRIAL_EXPIRED', now: NOW });
        expect(await refusalFor(ownerId)).toMatchObject({
            code: ServiceErrorCode.FORBIDDEN,
            message: 'subscription_required'
        });
    });
});
