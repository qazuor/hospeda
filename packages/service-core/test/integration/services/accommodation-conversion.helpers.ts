/**
 * Shared actors, seeds and concurrency helpers of the conversion integration
 * tests (HOS-55 U13.5).
 */
import {
    accommodationConversions,
    accommodations,
    type DrizzleClient,
    destinations,
    eq,
    inArray,
    users
} from '@repo/db';
import {
    type AccommodationConversionStatus,
    type AccommodationFamily,
    type ConversionPlan,
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum,
    type ServiceErrorCode
} from '@repo/schemas';
import { sql } from 'drizzle-orm';
import { expect } from 'vitest';
import {
    AccommodationConversionService,
    buildConversionProposal,
    type ConversionTransitionAction,
    readConversionSource
} from '../../../src/services/accommodation-conversion';
import type { Actor } from '../../../src/types';
import { getServiceTestDb, getServiceTestPool } from './helpers';

// ---------------------------------------------------------------------------
// Actors and service
// ---------------------------------------------------------------------------

export const ownerActor = (id: string): Actor => ({ id, roles: [], permissions: [] });
export const staffActor = (id: string): Actor => ({
    id,
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.ACCOMMODATION_CONVERT]
});

export const flagsOn = { evaluateFlag: async () => true };
export const flagsOff = { evaluateFlag: async () => false };

export function newService(): AccommodationConversionService {
    return new AccommodationConversionService({ flags: flagsOn });
}

// ---------------------------------------------------------------------------
// Seed helpers
// ---------------------------------------------------------------------------

export interface SeedScenario {
    readonly ownerId: string;
    readonly destinationId: string;
    readonly listingIds: string[];
}

export interface SeedOverrides {
    readonly ownerId?: string;
    readonly destinationId?: string;
    readonly family?: AccommodationFamily;
    readonly publicationStatus?: PublicationStatusEnum;
    readonly deletedAt?: Date | null;
}

/**
 * Inserts one owner user, one destination and `count` SINGLE published listings
 * owned by that user, all in the given transaction (rolled back by the caller).
 */
export async function seedListings(
    tx: DrizzleClient,
    count: number,
    overrides: SeedOverrides = {}
): Promise<SeedScenario> {
    const ownerId = overrides.ownerId ?? crypto.randomUUID();
    const destinationId = overrides.destinationId ?? crypto.randomUUID();

    await seedUser(tx, ownerId, 'Owner');
    await seedDestination(tx, destinationId);

    const listingIds: string[] = [];
    for (let i = 0; i < count; i++) {
        listingIds.push(
            await seedListing(tx, {
                ownerId,
                destinationId,
                family: overrides.family,
                publicationStatus: overrides.publicationStatus,
                deletedAt: overrides.deletedAt
            })
        );
    }

    if (tx === getServiceTestDb()) {
        committed.owners.push(ownerId);
        committed.listings.push(...listingIds);
    }
    return { ownerId, destinationId, listingIds };
}

const committed = { owners: [] as string[], listings: [] as string[] };

/**
 * Deletes what {@link seedListings} committed: a race needs committed rows, and a published
 * listing left behind reaches the searches and audiences of other suites.
 */
export async function cleanCommittedListings(): Promise<void> {
    const db = getServiceTestDb();
    const { owners, listings } = committed;
    if (listings.length === 0) return;
    await db
        .delete(accommodationConversions)
        .where(inArray(accommodationConversions.ownerId, owners));
    await db.delete(accommodations).where(inArray(accommodations.id, listings));
    committed.owners = [];
    committed.listings = [];
}

/**
 * Listings the owner never published. They need no photo, so nothing stops their conversion:
 * for the tests that are about moving it, not about what blocks it.
 */
export const seedDraftListings = (tx: DrizzleClient, count: number): Promise<SeedScenario> =>
    seedListings(tx, count, { publicationStatus: PublicationStatusEnum.DRAFT });

/** Inserts a user row (a real actor for the audit FKs). */
export async function seedUser(
    tx: DrizzleClient,
    id: string,
    role: 'Owner' | 'Staff'
): Promise<void> {
    const uid = id.slice(0, 8);
    await tx.insert(users).values({
        id,
        email: `${role.toLowerCase()}-${uid}@example.com`,
        displayName: role,
        emailVerified: true,
        lifecycleState: 'ACTIVE'
    } as typeof users.$inferInsert);
}

/** Inserts a destination row. */
export async function seedDestination(tx: DrizzleClient, id: string): Promise<void> {
    const uid = id.slice(0, 8);
    await tx.insert(destinations).values({
        id,
        slug: `dest-${uid}`,
        name: 'Seed Destination',
        destinationType: 'CITY',
        level: 4,
        path: `/seed/dest-${uid}`,
        summary: 'Seed destination summary',
        description: 'Seed destination description',
        location: {
            state: 'Entre Rios',
            country: 'Argentina',
            coordinates: { lat: '-32.48', long: '-58.23' }
        },
        media: {
            featuredImage: { moderationState: 'APPROVED', url: 'https://example.com/dest.jpg' }
        },
        lifecycleState: 'ACTIVE'
    } as typeof destinations.$inferInsert);
}

/** Inserts a single accommodation listing, returning its id. */
export async function seedListing(
    tx: DrizzleClient,
    overrides: {
        readonly ownerId: string;
        readonly destinationId: string;
        readonly family?: AccommodationFamily;
        readonly publicationStatus?: PublicationStatusEnum;
        readonly deletedAt?: Date | null;
    }
): Promise<string> {
    const id = crypto.randomUUID();
    const family = overrides.family ?? 'SINGLE';
    await tx.insert(accommodations).values({
        id,
        slug: `acc-${id.slice(0, 8)}`,
        name: 'Seed Listing',
        summary: 'Seed listing summary',
        description: 'Seed listing description',
        type: 'HOTEL',
        ownerId: overrides.ownerId,
        destinationId: overrides.destinationId,
        family,
        unitNoun: family === 'SINGLE' ? null : 'CABIN',
        publicationStatus: overrides.publicationStatus ?? PublicationStatusEnum.PUBLISHED,
        // What the group of its unit needs, and an address every seeded listing shares.
        price: { price: 1000, currency: 'ARS' },
        extraInfo: { capacity: 2, minNights: 1, bedrooms: 1, bathrooms: 1 },
        inactiveSince: new Date(),
        deadlinesVersion: 1,
        deletedAt: overrides.deletedAt ?? null,
        location: {
            street: 'San Martin',
            number: '100',
            state: 'Entre Rios',
            country: 'Argentina',
            coordinates: { lat: '-32.48', long: '-58.23' }
        },
        media: {
            featuredImage: { moderationState: 'APPROVED', url: 'https://example.com/acc.jpg' }
        }
    } as typeof accommodations.$inferInsert);
    return id;
}

/** The input of a `MERGE` request into a complex. */
export function mergeInput(
    targetId: string | undefined,
    sourceIds: ReadonlyArray<string | undefined>
) {
    return { kind: 'MERGE', targetId, sourceIds: [...sourceIds], targetFamily: 'COMPLEX' };
}

/** Inserts a staff user (a real actor for the audit FKs), returning its id. */
export async function seedStaff(tx: DrizzleClient): Promise<string> {
    const id = crypto.randomUUID();
    await seedUser(tx, id, 'Staff');
    return id;
}

/** Asserts an error has a code and (optionally) a `details.reason`. */
export function expectError(promise: Promise<unknown>, code: ServiceErrorCode, reason?: string) {
    return expect(promise).rejects.toMatchObject({
        code,
        ...(reason === undefined ? {} : { details: { reason } })
    });
}

/** Reads a conversion as it is stored. */
export async function readConversion(tx: DrizzleClient, conversionId: string) {
    const [conversion] = await tx
        .select()
        .from(accommodationConversions)
        .where(eq(accommodationConversions.id, conversionId));
    if (!conversion) throw new Error('The conversion does not exist');
    return conversion;
}

/**
 * A plan that fits the conversion, whatever its status. The proposal leaves every photo of the
 * target in the general gallery, so one that is not the cover goes to its group, when there is one.
 */
export async function planFor(tx: DrizzleClient, conversionId: string): Promise<ConversionPlan> {
    const conversion = await readConversion(tx, conversionId);
    const source = await readConversionSource({ conversion, tx });
    const plan = buildConversionProposal({ source, family: conversion.targetFamily });
    const group = plan.groups.find(({ sourceListingId }) => sourceListingId === source.targetId);
    const spare = source.listings
        .find(({ id }) => id === source.targetId)
        ?.photos.find(({ id, state }) => state === 'visible' && id !== plan.coverPhotoId);
    return {
        ...plan,
        photos: plan.photos.map((item) =>
            group && item.photoId === spare?.id
                ? { destination: 'GROUP', photoId: item.photoId, groupId: group.id }
                : item
        )
    };
}

/** The hash the server stored: the one the owner is shown. */
export async function storedHash(tx: DrizzleClient, conversionId: string): Promise<string> {
    return (await readConversion(tx, conversionId)).planHash ?? 'no-hash';
}

/** Moves a conversion to `status`, returning the conversion in that status. */
export async function reachStatus(
    service: AccommodationConversionService,
    tx: DrizzleClient,
    { ownerId, targetId, sourceId }: { ownerId: string; targetId: string; sourceId: string },
    adminId: string,
    status: AccommodationConversionStatus
): Promise<{ id: string }> {
    const { conversion } = await service.requestConversion(
        {
            actor: ownerActor(ownerId),
            input: mergeInput(targetId, [sourceId])
        },
        tx
    );
    if (status === 'REQUESTED') return conversion;
    const prepared = await service.savePlan(
        {
            actor: staffActor(adminId),
            conversionId: conversion.id,
            input: { plan: await planFor(tx, conversion.id) }
        },
        tx
    );
    if (status === 'PREPARED') return prepared;
    const sent = await service.send(
        { actor: staffActor(adminId), conversionId: conversion.id },
        tx
    );
    if (status === 'SENT') return sent;
    const accepted = await service.accept(
        {
            actor: ownerActor(ownerId),
            conversionId: conversion.id,
            planHash: await storedHash(tx, conversion.id)
        },
        tx
    );
    if (status === 'ACCEPTED') return accepted;
    throw new Error(`Cannot reach status ${status}`);
}

/** Applies one state-machine action with the actor each action requires. */
export async function applyAction(
    service: AccommodationConversionService,
    action: ConversionTransitionAction,
    { ownerId, adminId, conversionId }: { ownerId: string; adminId: string; conversionId: string },
    tx: DrizzleClient
): Promise<{ status: string }> {
    switch (action) {
        case 'SAVE_PLAN':
            return service.savePlan(
                {
                    actor: staffActor(adminId),
                    conversionId,
                    input: { plan: await planFor(tx, conversionId) }
                },
                tx
            );
        case 'SEND':
            return service.send({ actor: staffActor(adminId), conversionId }, tx);
        case 'ACCEPT':
            return service.accept(
                {
                    actor: ownerActor(ownerId),
                    conversionId,
                    planHash: await storedHash(tx, conversionId)
                },
                tx
            );
        case 'DECLINE':
            return service.decline({ actor: ownerActor(ownerId), conversionId }, tx);
        case 'CANCEL':
            return service.cancel({ actor: ownerActor(ownerId), conversionId }, tx);
        default:
            throw new Error(`Unexpected action ${action}`);
    }
}

/** Forces a conversion to `status` directly (bypassing the state machine). */
export async function setStatus(
    tx: DrizzleClient,
    conversionId: string,
    status: AccommodationConversionStatus
): Promise<void> {
    await tx
        .update(accommodationConversions)
        .set({ status })
        .where(eq(accommodationConversions.id, conversionId));
}

/**
 * Polls `pg_stat_activity` until some backend is blocked on a lock held by
 * `blockerPid`. Makes the concurrency tests deterministic: the loser is known to
 * be waiting before the winner commits.
 */
export async function waitForRowLock(blockerPid: number): Promise<void> {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
        const result = await getServiceTestPool().query<{ pid: number }>(
            `SELECT pid FROM pg_stat_activity
             WHERE wait_event_type = 'Lock'
               AND $1 = ANY(pg_blocking_pids(pid))
             LIMIT 1`,
            [blockerPid]
        );
        if (result.rows.length > 0) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('The concurrent request did not block on the expected lock within 10s');
}

// ---------------------------------------------------------------------------
// The transition table, hard-coded so a loosened `from` list is caught (B3).
// ---------------------------------------------------------------------------

/** Every move the state machine refuses, independent of the transitions table. */
export const FORBIDDEN_TRANSITIONS: ReadonlyArray<
    readonly [ConversionTransitionAction, AccommodationConversionStatus]
> = [
    ['SAVE_PLAN', 'APPLIED'],
    ['SAVE_PLAN', 'DECLINED'],
    ['SAVE_PLAN', 'CANCELLED'],
    ['SEND', 'REQUESTED'],
    ['SEND', 'SENT'],
    ['SEND', 'ACCEPTED'],
    ['SEND', 'APPLIED'],
    ['SEND', 'DECLINED'],
    ['SEND', 'CANCELLED'],
    ['ACCEPT', 'REQUESTED'],
    ['ACCEPT', 'PREPARED'],
    ['ACCEPT', 'ACCEPTED'],
    ['ACCEPT', 'APPLIED'],
    ['ACCEPT', 'DECLINED'],
    ['ACCEPT', 'CANCELLED'],
    ['DECLINE', 'REQUESTED'],
    ['DECLINE', 'PREPARED'],
    ['DECLINE', 'ACCEPTED'],
    ['DECLINE', 'APPLIED'],
    ['DECLINE', 'DECLINED'],
    ['DECLINE', 'CANCELLED'],
    ['CANCEL', 'APPLIED'],
    ['CANCEL', 'DECLINED'],
    ['CANCEL', 'CANCELLED']
];

/** Every allowed move, with the status it lands on. */
export const ALLOWED_TRANSITIONS: ReadonlyArray<
    readonly [
        ConversionTransitionAction,
        AccommodationConversionStatus,
        AccommodationConversionStatus
    ]
> = [
    ['SAVE_PLAN', 'REQUESTED', 'PREPARED'],
    ['SAVE_PLAN', 'PREPARED', 'PREPARED'],
    ['SAVE_PLAN', 'SENT', 'PREPARED'],
    ['SAVE_PLAN', 'ACCEPTED', 'PREPARED'],
    ['SEND', 'PREPARED', 'SENT'],
    ['ACCEPT', 'SENT', 'ACCEPTED'],
    ['DECLINE', 'SENT', 'DECLINED'],
    ['CANCEL', 'REQUESTED', 'CANCELLED'],
    ['CANCEL', 'PREPARED', 'CANCELLED'],
    ['CANCEL', 'SENT', 'CANCELLED'],
    ['CANCEL', 'ACCEPTED', 'CANCELLED']
];

/** Statuses from which `APPLY` is refused with `CONVERSION_NOT_ACCEPTED` (AC-18.2). */
export const APPLY_REFUSED_STATUSES: readonly AccommodationConversionStatus[] = [
    'REQUESTED',
    'PREPARED',
    'SENT',
    'APPLIED',
    'DECLINED',
    'CANCELLED'
];

/**
 * Makes `loser` collide with an uncommitted transaction, deterministically: runs
 * `work` on one connection, starts `loser` on another, and commits only once the
 * loser is blocked on the first. The loser's promise comes back wrapped, so the
 * caller asserts on its outcome.
 */
export async function raceAgainstOpenTransaction<T>({
    work,
    loser
}: {
    readonly work: (tx: DrizzleClient) => Promise<unknown>;
    readonly loser: () => Promise<T>;
}): Promise<{ readonly outcome: Promise<T> }> {
    let release!: () => void;
    let locked!: () => void;
    let holderPid = 0;
    const hasLock = new Promise<void>((resolve) => {
        locked = resolve;
    });
    const hold = new Promise<void>((resolve) => {
        release = resolve;
    });

    const holder = getServiceTestDb().transaction(async (tx) => {
        const [backend] = (await tx.execute(sql`select pg_backend_pid() as pid`)).rows as {
            pid: number;
        }[];
        holderPid = backend!.pid;
        await work(tx);
        locked();
        await hold;
    });
    await Promise.race([hasLock, holder]);

    const outcome = loser();
    // The caller asserts on it after the commit; this only avoids an early unhandled rejection.
    outcome.catch(() => {});
    try {
        await waitForRowLock(holderPid);
    } finally {
        release();
        await holder;
    }
    return { outcome };
}
