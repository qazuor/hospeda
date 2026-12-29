/** Fixtures of complexes and hotels with units, on the real plan catalog (HOS-55). */
import { randomUUID } from 'node:crypto';
import {
    accommodationMedia,
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    and,
    eq,
    getDb,
    listingPublicationModel,
    plans,
    planVersionEntitlements,
    planVersionLimits,
    planVersions
} from '@repo/db';
import {
    LimitKeyEnum,
    PublicationStatusEnum,
    TRIAL_PLAN_ROLE,
    UNLIMITED_LIMIT_VALUE,
    VerticalEnum
} from '@repo/schemas';
import { seedGrant } from '../billing-permanent-grant/grant-fixtures';
import {
    createListing,
    createOwner,
    createVerticalDestination
} from './publication-routes.helpers';

const vertical = VerticalEnum.ACCOMMODATION;

/** When the units seeded as published were published for the first time. */
export const FIRST_PUBLISHED = new Date('2026-01-01T00:00:00.000Z');

/** An owner whose permanent grant gives the limits, and the entitlements, of a plan. */
export async function ownerWithPlan(
    limits: Partial<Record<LimitKeyEnum, number>>,
    family: 'SINGLE' | 'COMPLEX' | 'HOTEL' = 'COMPLEX',
    entitlements: readonly string[] = []
): Promise<string> {
    const { id } = await createOwner();
    const anchor = await getDb().transaction(async (tx) => {
        const [plan] = await tx
            .insert(plans)
            .values({ vertical, family, slug: `hos55-units-${randomUUID()}`, name: 'Units plan' })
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
        await tx.insert(planVersionLimits).values(
            Object.entries(limits).map(([key, value]) => ({
                planVersionId: version.id,
                key,
                value
            }))
        );
        if (entitlements.length > 0) {
            await tx.insert(planVersionEntitlements).values(
                entitlements.map((key) => ({
                    planVersionId: version.id,
                    key,
                    planQuota: null,
                    trialQuota: null
                }))
            );
        }
        return { vertical, planId: plan.id, floorPlanVersionId: version.id };
    });
    await seedGrant({ beneficiaryUserId: id, grantedBy: id, anchor });
    return id;
}

/** Makes current a trial version with unlimited units, as the plan seed does. */
export async function seedTrialUnitCaps(): Promise<void> {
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

/** What {@link seedUnits} created. */
export interface SeededUnits {
    readonly listingId: string;
    readonly groupId: string;
    readonly published: readonly string[];
    readonly drafts: readonly string[];
}

/** A listing with one complete group and its units. */
export async function seedUnits(input: {
    readonly ownerId: string;
    readonly published?: number;
    readonly drafts?: number;
    readonly family?: 'COMPLEX' | 'HOTEL';
    readonly status?: PublicationStatusEnum;
    /** How many of the published ones are out of service. */
    readonly broken?: number;
    readonly photo?: boolean;
    /** Adds what the listing itself needs to be published. */
    readonly complete?: boolean;
}): Promise<SeededUnits> {
    const db = getDb();
    const { published = 0, drafts = 0, family = 'COMPLEX', broken = 0 } = input;
    const listingId = await createListing({
        ownerId: input.ownerId,
        destinationId: await createVerticalDestination(),
        status: input.status ?? PublicationStatusEnum.PUBLISHED,
        complete: input.complete ?? false
    });
    await db
        .update(accommodations)
        .set({ family, unitNoun: family === 'HOTEL' ? 'ROOM' : 'CABIN' })
        .where(eq(accommodations.id, listingId));
    const [group] = await db
        .insert(accommodationUnitGroups)
        .values({
            accommodationId: listingId,
            name: 'Para 4',
            priceMinor: 100_000,
            capacity: 4,
            bedrooms: 1,
            bathrooms: 1
        })
        .returning({ id: accommodationUnitGroups.id });
    if (!group) throw new Error('Group insert failed');
    if (input.photo !== false) {
        await db.insert(accommodationMedia).values({
            accommodationId: listingId,
            unitGroupId: group.id,
            url: 'https://example.test/unit.jpg',
            moderationState: 'APPROVED',
            state: 'visible',
            sortOrder: 0
        });
    }
    const rows = await db
        .insert(accommodationUnits)
        .values(
            Array.from({ length: published + drafts }, (_, index) => ({
                accommodationId: listingId,
                unitGroupId: group.id,
                name: `Unidad ${index}`,
                sortOrder: index,
                outOfService: index < broken,
                ...(index < published
                    ? { status: 'PUBLISHED' as const, firstPublishedAt: FIRST_PUBLISHED }
                    : {})
            }))
        )
        .returning({ id: accommodationUnits.id, status: accommodationUnits.status });
    const idsIn = (status: string) =>
        rows.filter((row) => row.status === status).map(({ id }) => id);
    return {
        listingId,
        groupId: group.id,
        published: idsIn('PUBLISHED'),
        drafts: idsIn('DRAFT')
    };
}

/** Common listings published on consecutive days, the first one the oldest. */
export async function commonListings(
    ownerId: string,
    count: number,
    options: { readonly complete?: boolean } = {}
): Promise<string[]> {
    const ids: string[] = [];
    for (let index = 0; index < count; index += 1) {
        const id = await createListing({
            ownerId,
            destinationId: await createVerticalDestination(),
            status: PublicationStatusEnum.PUBLISHED,
            complete: options.complete ?? false
        });
        await getDb().transaction((tx) =>
            listingPublicationModel.insertStatusChangedEvent({
                tx: tx as never,
                vertical,
                listingId: id,
                from: PublicationStatusEnum.DRAFT,
                to: PublicationStatusEnum.PUBLISHED,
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
