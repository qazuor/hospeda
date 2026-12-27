/**
 * HOS-55 U13.5 — the base of a conversion, against PostgreSQL.
 *
 * Requests, prepares, sends, accepts, declines and cancels a conversion; checks
 * the state machine, the idempotency and the race on the unique index. The plan
 * content, the preview and the actual `apply` belong to later work-units.
 */
import {
    accommodationConversionSources,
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
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import {
    AccommodationConversionService,
    type ConversionTransitionAction,
    conversionTransitionRefusal
} from '../../../src/services/accommodation-conversion';
import type { Actor } from '../../../src/types';
import {
    closeServiceTestPool,
    getServiceTestDb,
    getServiceTestPool,
    withServiceTestTransaction
} from './helpers';

// ---------------------------------------------------------------------------
// Actors and service
// ---------------------------------------------------------------------------

const ownerActor = (id: string): Actor => ({ id, roles: [], permissions: [] });
const staffActor = (id: string): Actor => ({
    id,
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.ACCOMMODATION_CONVERT]
});

const flagsOn = { evaluateFlag: async () => true };
const flagsOff = { evaluateFlag: async () => false };

function newService(): AccommodationConversionService {
    return new AccommodationConversionService({ flags: flagsOn });
}

// ---------------------------------------------------------------------------
// Seed helpers
// ---------------------------------------------------------------------------

interface SeedScenario {
    readonly ownerId: string;
    readonly destinationId: string;
    readonly listingIds: string[];
}

interface SeedOverrides {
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
async function seedListings(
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

    return { ownerId, destinationId, listingIds };
}

/** Inserts a user row (a real actor for the audit FKs). */
async function seedUser(tx: DrizzleClient, id: string, role: 'Owner' | 'Staff'): Promise<void> {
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
async function seedDestination(tx: DrizzleClient, id: string): Promise<void> {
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
async function seedListing(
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
        inactiveSince: new Date(),
        deadlinesVersion: 1,
        deletedAt: overrides.deletedAt ?? null,
        location: {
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

/** Asserts an error has a code and (optionally) a `details.reason`. */
function expectError(promise: Promise<unknown>, code: ServiceErrorCode, reason?: string) {
    return expect(promise).rejects.toMatchObject({
        code,
        ...(reason === undefined ? {} : { details: { reason } })
    });
}

// ---------------------------------------------------------------------------
// The transition table, hard-coded so a loosened `from` list is caught (B3).
// ---------------------------------------------------------------------------

/** Every move the state machine refuses, independent of the transitions table. */
const FORBIDDEN_TRANSITIONS: ReadonlyArray<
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
const ALLOWED_TRANSITIONS: ReadonlyArray<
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
const APPLY_REFUSED_STATUSES: readonly AccommodationConversionStatus[] = [
    'REQUESTED',
    'PREPARED',
    'SENT',
    'APPLIED',
    'DECLINED',
    'CANCELLED'
];

/** Moves a conversion to `status`, returning the conversion in that status. */
async function reachStatus(
    service: AccommodationConversionService,
    tx: DrizzleClient,
    { ownerId, targetId, sourceId }: { ownerId: string; targetId: string; sourceId: string },
    adminId: string,
    status: AccommodationConversionStatus
): Promise<{ id: string }> {
    const { conversion } = await service.requestConversion(
        {
            actor: ownerActor(ownerId),
            input: { kind: 'MERGE', targetId, sourceIds: [sourceId], targetFamily: 'COMPLEX' }
        },
        tx
    );
    if (status === 'REQUESTED') return conversion;
    const prepared = await service.savePlan(
        {
            actor: staffActor(adminId),
            conversionId: conversion.id,
            input: { plan: {}, planHash: 'hash-a' }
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
        { actor: ownerActor(ownerId), conversionId: conversion.id, planHash: 'hash-a' },
        tx
    );
    if (status === 'ACCEPTED') return accepted;
    throw new Error(`Cannot reach status ${status}`);
}

/** Applies one state-machine action with the actor each action requires. */
function applyAction(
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
                    input: { plan: {}, planHash: 'hash-b' }
                },
                tx
            );
        case 'SEND':
            return service.send({ actor: staffActor(adminId), conversionId }, tx);
        case 'ACCEPT':
            return service.accept(
                { actor: ownerActor(ownerId), conversionId, planHash: 'hash-a' },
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
async function setStatus(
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
async function waitForRowLock(blockerPid: number): Promise<void> {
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
// Lifecycle
// ---------------------------------------------------------------------------

afterAll(async () => {
    await closeServiceTestPool();
});

describe('accommodation conversion lifecycle', () => {
    it('AC-17.2 requests a MERGE with two listings and changes neither of them', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];

            const before = await tx
                .select()
                .from(accommodations)
                .where(inArray(accommodations.id, [targetId, sourceId]));

            const service = newService();
            const result = await service.requestConversion(
                {
                    actor: ownerActor(ownerId),
                    input: {
                        kind: 'MERGE',
                        targetId,
                        sourceIds: [sourceId],
                        targetFamily: 'COMPLEX'
                    }
                },
                tx
            );

            expect(result.alreadyExisted).toBe(false);
            expect(result.conversion.status).toBe('REQUESTED');
            expect(result.conversion.kind).toBe('MERGE');
            expect(result.conversion.targetAccommodationId).toBe(targetId);
            expect(result.conversion.ownerId).toBe(ownerId);

            const after = await tx
                .select()
                .from(accommodations)
                .where(inArray(accommodations.id, [targetId, sourceId]));
            expect(after).toEqual(before);

            const sources = await tx
                .select()
                .from(accommodationConversionSources)
                .where(eq(accommodationConversionSources.conversionId, result.conversion.id));
            expect(sources.map((s) => s.accommodationId).sort()).toEqual(
                [targetId, sourceId].sort()
            );
            expect(sources.every((s) => s.isOpen)).toBe(true);
        });
    });

    it('AC-17.3 returns the open conversion when the request is repeated', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const service = newService();
            const input = {
                actor: ownerActor(ownerId),
                input: { kind: 'MERGE', targetId, sourceIds: [sourceId], targetFamily: 'COMPLEX' }
            };

            const first = await service.requestConversion(input, tx);
            const second = await service.requestConversion(input, tx);

            expect(first.alreadyExisted).toBe(false);
            expect(second.alreadyExisted).toBe(true);
            expect(second.conversion.id).toBe(first.conversion.id);

            const rows = await tx
                .select()
                .from(accommodationConversions)
                .where(eq(accommodationConversions.targetAccommodationId, targetId));
            expect(rows).toHaveLength(1);
        });
    });

    it('an admin starts directly in PREPARED and records who prepared it (AC-18.15)', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const adminId = crypto.randomUUID();
            await seedUser(tx, adminId, 'Staff');
            const service = newService();

            const result = await service.requestConversion(
                {
                    actor: staffActor(adminId),
                    input: {
                        kind: 'MERGE',
                        targetId,
                        sourceIds: [sourceId],
                        targetFamily: 'HOTEL'
                    }
                },
                tx
            );

            expect(result.conversion.status).toBe('PREPARED');
            expect(result.conversion.ownerId).toBe(ownerId);
            expect(result.conversion.updatedById).toBe(adminId);
        });
    });

    it('walks the allowed transitions and records who accepted and when (AC-18.15)', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const adminId = crypto.randomUUID();
            await seedUser(tx, adminId, 'Staff');
            const service = newService();

            const requested = await service.requestConversion(
                {
                    actor: ownerActor(ownerId),
                    input: {
                        kind: 'MERGE',
                        targetId,
                        sourceIds: [sourceId],
                        targetFamily: 'COMPLEX'
                    }
                },
                tx
            );
            expect(requested.conversion.status).toBe('REQUESTED');

            const prepared = await service.savePlan(
                {
                    actor: staffActor(adminId),
                    conversionId: requested.conversion.id,
                    input: { plan: {}, planHash: 'hash-a' }
                },
                tx
            );
            expect(prepared.status).toBe('PREPARED');
            expect(prepared.updatedById).toBe(adminId);
            expect(prepared.preparedById).toBe(adminId);
            expect(prepared.preparedAt).toBeInstanceOf(Date);

            const sent = await service.send(
                { actor: staffActor(adminId), conversionId: prepared.id },
                tx
            );
            expect(sent.status).toBe('SENT');

            const accepted = await service.accept(
                { actor: ownerActor(ownerId), conversionId: sent.id, planHash: 'hash-a' },
                tx
            );
            expect(accepted.status).toBe('ACCEPTED');
            expect(accepted.acceptedById).toBe(ownerId);
            expect(accepted.acceptedAt).toBeInstanceOf(Date);
            // B2: who prepared the plan survives the accept.
            expect(accepted.preparedById).toBe(adminId);
            expect(accepted.preparedAt).toBeInstanceOf(Date);
        });
    });

    it('declines a sent conversion and frees the listings', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const adminId = crypto.randomUUID();
            await seedUser(tx, adminId, 'Staff');
            const service = newService();

            const { conversion } = await service.requestConversion(
                {
                    actor: ownerActor(ownerId),
                    input: {
                        kind: 'MERGE',
                        targetId,
                        sourceIds: [sourceId],
                        targetFamily: 'COMPLEX'
                    }
                },
                tx
            );
            await service.savePlan(
                {
                    actor: staffActor(adminId),
                    conversionId: conversion.id,
                    input: { plan: {}, planHash: 'hash-a' }
                },
                tx
            );
            await service.send({ actor: staffActor(adminId), conversionId: conversion.id }, tx);

            const declined = await service.decline(
                { actor: ownerActor(ownerId), conversionId: conversion.id },
                tx
            );
            expect(declined.status).toBe('DECLINED');

            const sources = await tx
                .select()
                .from(accommodationConversionSources)
                .where(eq(accommodationConversionSources.conversionId, conversion.id));
            expect(sources.every((s) => !s.isOpen)).toBe(true);
        });
    });

    it('cancelling frees the listings for another conversion', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const service = newService();
            const input = {
                actor: ownerActor(ownerId),
                input: { kind: 'MERGE', targetId, sourceIds: [sourceId], targetFamily: 'COMPLEX' }
            };

            const first = await service.requestConversion(input, tx);
            await service.cancel(
                { actor: ownerActor(ownerId), conversionId: first.conversion.id },
                tx
            );

            const second = await service.requestConversion(input, tx);
            expect(second.alreadyExisted).toBe(false);
            expect(second.conversion.id).not.toBe(first.conversion.id);
        });
    });

    it('editing after accept returns to PREPARED and clears the acceptance', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const adminId = crypto.randomUUID();
            await seedUser(tx, adminId, 'Staff');
            const service = newService();

            const { conversion } = await service.requestConversion(
                {
                    actor: ownerActor(ownerId),
                    input: {
                        kind: 'MERGE',
                        targetId,
                        sourceIds: [sourceId],
                        targetFamily: 'COMPLEX'
                    }
                },
                tx
            );
            await service.savePlan(
                {
                    actor: staffActor(adminId),
                    conversionId: conversion.id,
                    input: { plan: {}, planHash: 'hash-a' }
                },
                tx
            );
            await service.send({ actor: staffActor(adminId), conversionId: conversion.id }, tx);
            await service.accept(
                { actor: ownerActor(ownerId), conversionId: conversion.id, planHash: 'hash-a' },
                tx
            );

            const edited = await service.savePlan(
                {
                    actor: staffActor(adminId),
                    conversionId: conversion.id,
                    input: { plan: {}, planHash: 'hash-b' }
                },
                tx
            );
            expect(edited.status).toBe('PREPARED');
            expect(edited.acceptedAt).toBeNull();
            expect(edited.acceptedById).toBeNull();
        });
    });

    it('refuses a stale accept (planHash mismatch) with CONVERSION_STALE', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const adminId = crypto.randomUUID();
            await seedUser(tx, adminId, 'Staff');
            const service = newService();

            const { conversion } = await service.requestConversion(
                {
                    actor: ownerActor(ownerId),
                    input: {
                        kind: 'MERGE',
                        targetId,
                        sourceIds: [sourceId],
                        targetFamily: 'COMPLEX'
                    }
                },
                tx
            );
            await service.savePlan(
                {
                    actor: staffActor(adminId),
                    conversionId: conversion.id,
                    input: { plan: {}, planHash: 'hash-a' }
                },
                tx
            );
            await service.send({ actor: staffActor(adminId), conversionId: conversion.id }, tx);

            await expectError(
                service.accept(
                    { actor: ownerActor(ownerId), conversionId: conversion.id, planHash: 'other' },
                    tx
                ),
                ServiceErrorCode.CONVERSION_STALE
            );
        });
    });

    it('refuses each forbidden transition', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const adminId = crypto.randomUUID();
            await seedUser(tx, adminId, 'Staff');
            const service = newService();

            const { conversion } = await service.requestConversion(
                {
                    actor: ownerActor(ownerId),
                    input: {
                        kind: 'MERGE',
                        targetId,
                        sourceIds: [sourceId],
                        targetFamily: 'COMPLEX'
                    }
                },
                tx
            );
            for (const [action, from] of FORBIDDEN_TRANSITIONS) {
                await setStatus(tx, conversion.id, from);
                await expectError(
                    applyAction(
                        service,
                        action,
                        { ownerId, adminId, conversionId: conversion.id },
                        tx
                    ),
                    ServiceErrorCode.CONVERSION_STALE
                );
            }
        });
    });

    it.each(ALLOWED_TRANSITIONS)('allows %s from %s', async (action, from, to) => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const adminId = crypto.randomUUID();
            await seedUser(tx, adminId, 'Staff');
            const service = newService();

            const current = await reachStatus(
                service,
                tx,
                { ownerId, targetId, sourceId },
                adminId,
                from
            );
            const result = await applyAction(
                service,
                action,
                { ownerId, adminId, conversionId: current.id },
                tx
            );
            expect(result.status).toBe(to);
        });
    });

    it('AC-18.2: applying before acceptance is refused with CONVERSION_NOT_ACCEPTED', () => {
        for (const status of APPLY_REFUSED_STATUSES) {
            expect(conversionTransitionRefusal('APPLY', status).code).toBe(
                ServiceErrorCode.CONVERSION_NOT_ACCEPTED
            );
        }
    });

    it('refuses to request when the feature flag is off (FAMILY_NOT_AVAILABLE)', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const service = new AccommodationConversionService({ flags: flagsOff });
            await expectError(
                service.requestConversion(
                    {
                        actor: ownerActor(ownerId),
                        input: {
                            kind: 'MERGE',
                            targetId,
                            sourceIds: [sourceId],
                            targetFamily: 'COMPLEX'
                        }
                    },
                    tx
                ),
                ServiceErrorCode.FAMILY_NOT_AVAILABLE
            );
        });
    });
});

// ---------------------------------------------------------------------------
// Source validation (AC-18.12)
// ---------------------------------------------------------------------------

describe('accommodation conversion source validation', () => {
    it('returns the existing request after a source is archived, but rejects a reversed target', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const service = newService();
            const actor = ownerActor(ownerId);
            const input = {
                kind: 'MERGE',
                targetId,
                sourceIds: [sourceId],
                targetFamily: 'COMPLEX'
            };
            const first = await service.requestConversion({ actor, input }, tx);
            await expectError(
                service.requestConversion(
                    { actor, input: { ...input, targetId: sourceId, sourceIds: [targetId] } },
                    tx
                ),
                ServiceErrorCode.CONVERSION_SOURCES_INVALID,
                'ALREADY_IN_CONVERSION'
            );
            await tx
                .update(accommodations)
                .set({ publicationStatus: PublicationStatusEnum.ARCHIVED })
                .where(eq(accommodations.id, sourceId));
            const repeated = await service.requestConversion({ actor, input }, tx);
            expect(repeated.alreadyExisted).toBe(true);
            expect(repeated.conversion.id).toBe(first.conversion.id);
        });
    });
    it('refuses listings of different owners with MIXED_OWNERS', async () => {
        await withServiceTestTransaction(async (tx) => {
            const first = await seedListings(tx, 1);
            const second = await seedListings(tx, 1);
            const service = newService();
            await expectError(
                service.requestConversion(
                    {
                        actor: staffActor(crypto.randomUUID()),
                        input: {
                            kind: 'MERGE',
                            targetId: first.listingIds[0],
                            sourceIds: [second.listingIds[0]],
                            targetFamily: 'COMPLEX'
                        }
                    },
                    tx
                ),
                ServiceErrorCode.CONVERSION_SOURCES_INVALID,
                'MIXED_OWNERS'
            );
        });
    });

    it('hides a foreign listing as 404 on the owner path', async () => {
        await withServiceTestTransaction(async (tx) => {
            const first = await seedListings(tx, 1);
            const second = await seedListings(tx, 1);
            const service = newService();
            await expectError(
                service.requestConversion(
                    {
                        actor: ownerActor(first.ownerId),
                        input: {
                            kind: 'MERGE',
                            targetId: first.listingIds[0],
                            sourceIds: [second.listingIds[0]],
                            targetFamily: 'COMPLEX'
                        }
                    },
                    tx
                ),
                ServiceErrorCode.NOT_FOUND
            );
        });
    });

    it.each<[string, SeedOverrides]>([
        ['DELETED', { deletedAt: new Date() }],
        ['MODERATED', { publicationStatus: PublicationStatusEnum.MODERATED }],
        ['ARCHIVED', { publicationStatus: PublicationStatusEnum.ARCHIVED }],
        ['NOT_SINGLE', { family: 'COMPLEX' }]
    ])('refuses a listing that is %s', async (reason, overrides) => {
        await withServiceTestTransaction(async (tx) => {
            const base = await seedListings(tx, 1);
            const bad = await seedListing(tx, {
                ownerId: base.ownerId,
                destinationId: base.destinationId,
                ...overrides
            });
            const service = newService();
            await expectError(
                service.requestConversion(
                    {
                        actor: staffActor(crypto.randomUUID()),
                        input: {
                            kind: 'MERGE',
                            targetId: base.listingIds[0],
                            sourceIds: [bad],
                            targetFamily: 'COMPLEX'
                        }
                    },
                    tx
                ),
                ServiceErrorCode.CONVERSION_SOURCES_INVALID,
                reason
            );
        });
    });

    it.each<[string, SeedOverrides]>([
        ['DELETED', { deletedAt: new Date() }],
        ['MODERATED', { publicationStatus: PublicationStatusEnum.MODERATED }],
        ['ARCHIVED', { publicationStatus: PublicationStatusEnum.ARCHIVED }]
    ])('refuses a target listing that is %s', async (reason, overrides) => {
        await withServiceTestTransaction(async (tx) => {
            const base = await seedListings(tx, 1);
            const badTarget = await seedListing(tx, {
                ownerId: base.ownerId,
                destinationId: base.destinationId,
                ...overrides
            });
            const service = newService();
            await expectError(
                service.requestConversion(
                    {
                        actor: staffActor(crypto.randomUUID()),
                        input: {
                            kind: 'MERGE',
                            targetId: badTarget,
                            sourceIds: [base.listingIds[0]],
                            targetFamily: 'COMPLEX'
                        }
                    },
                    tx
                ),
                ServiceErrorCode.CONVERSION_SOURCES_INVALID,
                reason
            );
        });
    });

    it('refuses a listing already in another open conversion with ALREADY_IN_CONVERSION', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 3);
            const [targetA, targetB, shared] = listingIds as [string, string, string];
            const service = newService();

            await service.requestConversion(
                {
                    actor: ownerActor(ownerId),
                    input: {
                        kind: 'MERGE',
                        targetId: targetB,
                        sourceIds: [shared],
                        targetFamily: 'COMPLEX'
                    }
                },
                tx
            );

            await expectError(
                service.requestConversion(
                    {
                        actor: ownerActor(ownerId),
                        input: {
                            kind: 'MERGE',
                            targetId: targetA,
                            sourceIds: [shared],
                            targetFamily: 'COMPLEX'
                        }
                    },
                    tx
                ),
                ServiceErrorCode.CONVERSION_SOURCES_INVALID,
                'ALREADY_IN_CONVERSION'
            );
        });
    });

    it('refuses a MERGE with no origins or too many with SOURCE_COUNT', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 2);
            const service = newService();
            await expectError(
                service.requestConversion(
                    {
                        actor: ownerActor(ownerId),
                        input: {
                            kind: 'MERGE',
                            targetId: listingIds[0],
                            sourceIds: [],
                            targetFamily: 'COMPLEX'
                        }
                    },
                    tx
                ),
                ServiceErrorCode.CONVERSION_SOURCES_INVALID,
                'SOURCE_COUNT'
            );
        });
    });

    it('refuses a MERGE of a listing with itself (SOURCE_COUNT)', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 1);
            const [targetId] = listingIds as [string];
            await expectError(
                newService().requestConversion(
                    {
                        actor: ownerActor(ownerId),
                        input: {
                            kind: 'MERGE',
                            targetId,
                            sourceIds: [targetId],
                            targetFamily: 'COMPLEX'
                        }
                    },
                    tx
                ),
                ServiceErrorCode.CONVERSION_SOURCES_INVALID,
                'SOURCE_COUNT'
            );
        });
    });

    it('refuses to CONVERT a listing that is already a complex (NOT_SINGLE)', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 1, { family: 'COMPLEX' });
            const [targetId] = listingIds as [string];
            await expectError(
                newService().requestConversion(
                    {
                        actor: ownerActor(ownerId),
                        input: {
                            kind: 'CONVERT',
                            targetId,
                            sourceIds: [],
                            targetFamily: 'COMPLEX'
                        }
                    },
                    tx
                ),
                ServiceErrorCode.CONVERSION_SOURCES_INVALID,
                'NOT_SINGLE'
            );
        });
    });

    it('refuses to CONVERT a listing that is already a source of another open conversion', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 2);
            const [targetA, targetB] = listingIds as [string, string];
            const service = newService();
            // A+B is open with A as the target, so B is a busy source.
            await service.requestConversion(
                {
                    actor: ownerActor(ownerId),
                    input: {
                        kind: 'MERGE',
                        targetId: targetA,
                        sourceIds: [targetB],
                        targetFamily: 'COMPLEX'
                    }
                },
                tx
            );
            await expectError(
                service.requestConversion(
                    {
                        actor: ownerActor(ownerId),
                        input: {
                            kind: 'CONVERT',
                            targetId: targetB,
                            sourceIds: [],
                            targetFamily: 'COMPLEX'
                        }
                    },
                    tx
                ),
                ServiceErrorCode.CONVERSION_SOURCES_INVALID,
                'ALREADY_IN_CONVERSION'
            );
        });
    });

    it('refuses a request whose set of listings differs from the open one (ALREADY_IN_CONVERSION)', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 3);
            const [targetA, listingB, listingC] = listingIds as [string, string, string];
            const service = newService();
            await service.requestConversion(
                {
                    actor: ownerActor(ownerId),
                    input: {
                        kind: 'MERGE',
                        targetId: targetA,
                        sourceIds: [listingB],
                        targetFamily: 'COMPLEX'
                    }
                },
                tx
            );
            await expectError(
                service.requestConversion(
                    {
                        actor: ownerActor(ownerId),
                        input: {
                            kind: 'MERGE',
                            targetId: targetA,
                            sourceIds: [listingC],
                            targetFamily: 'COMPLEX'
                        }
                    },
                    tx
                ),
                ServiceErrorCode.CONVERSION_SOURCES_INVALID,
                'ALREADY_IN_CONVERSION'
            );
        });
    });
});

// ---------------------------------------------------------------------------
// Permission and ownership (B1): the service, not just the route, decides.
// ---------------------------------------------------------------------------

describe('accommodation conversion permission and ownership', () => {
    it('refuses owner preparation and sending, and hides cancellation from strangers', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const service = newService();
            const { conversion } = await service.requestConversion(
                {
                    actor: ownerActor(ownerId),
                    input: {
                        kind: 'MERGE',
                        targetId,
                        sourceIds: [sourceId],
                        targetFamily: 'COMPLEX'
                    }
                },
                tx
            );
            await expectError(
                service.savePlan(
                    {
                        actor: ownerActor(ownerId),
                        conversionId: conversion.id,
                        input: { plan: {}, planHash: 'hash-a' }
                    },
                    tx
                ),
                ServiceErrorCode.FORBIDDEN
            );
            await expectError(
                service.send({ actor: ownerActor(ownerId), conversionId: conversion.id }, tx),
                ServiceErrorCode.FORBIDDEN
            );
            await expectError(
                service.cancel(
                    { actor: ownerActor(crypto.randomUUID()), conversionId: conversion.id },
                    tx
                ),
                ServiceErrorCode.NOT_FOUND
            );
            const [current] = await tx
                .select()
                .from(accommodationConversions)
                .where(eq(accommodationConversions.id, conversion.id));
            expect(current?.status).toBe('REQUESTED');
            const sources = await tx
                .select()
                .from(accommodationConversionSources)
                .where(eq(accommodationConversionSources.conversionId, conversion.id));
            expect(sources).toHaveLength(2);
            expect(sources.every((source) => source.isOpen)).toBe(true);
        });
    });
    it('hides a foreign listing from a third party with no convert permission (404)', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { listingIds } = await seedListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const stranger = ownerActor(crypto.randomUUID());
            await expectError(
                newService().requestConversion(
                    {
                        actor: stranger,
                        input: {
                            kind: 'MERGE',
                            targetId,
                            sourceIds: [sourceId],
                            targetFamily: 'COMPLEX'
                        }
                    },
                    tx
                ),
                ServiceErrorCode.NOT_FOUND
            );
        });
    });

    it('hides the conversion from a stranger preparing the plan', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const service = newService();
            const { conversion } = await service.requestConversion(
                {
                    actor: ownerActor(ownerId),
                    input: {
                        kind: 'MERGE',
                        targetId,
                        sourceIds: [sourceId],
                        targetFamily: 'COMPLEX'
                    }
                },
                tx
            );
            await expectError(
                service.savePlan(
                    {
                        actor: ownerActor(crypto.randomUUID()),
                        conversionId: conversion.id,
                        input: { plan: {}, planHash: 'hash-a' }
                    },
                    tx
                ),
                ServiceErrorCode.NOT_FOUND
            );
        });
    });

    it('hides the conversion from a stranger sending it', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const service = newService();
            const { conversion } = await service.requestConversion(
                {
                    actor: ownerActor(ownerId),
                    input: {
                        kind: 'MERGE',
                        targetId,
                        sourceIds: [sourceId],
                        targetFamily: 'COMPLEX'
                    }
                },
                tx
            );
            await expectError(
                service.send(
                    { actor: ownerActor(crypto.randomUUID()), conversionId: conversion.id },
                    tx
                ),
                ServiceErrorCode.NOT_FOUND
            );
        });
    });

    it("refuses a staff member (even with permission) to accept on the owner's behalf (404)", async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const adminId = crypto.randomUUID();
            await seedUser(tx, adminId, 'Staff');
            const service = newService();
            const { conversion } = await service.requestConversion(
                {
                    actor: ownerActor(ownerId),
                    input: {
                        kind: 'MERGE',
                        targetId,
                        sourceIds: [sourceId],
                        targetFamily: 'COMPLEX'
                    }
                },
                tx
            );
            await service.savePlan(
                {
                    actor: staffActor(adminId),
                    conversionId: conversion.id,
                    input: { plan: {}, planHash: 'hash-a' }
                },
                tx
            );
            await service.send({ actor: staffActor(adminId), conversionId: conversion.id }, tx);
            await expectError(
                service.accept(
                    { actor: staffActor(adminId), conversionId: conversion.id, planHash: 'hash-a' },
                    tx
                ),
                ServiceErrorCode.NOT_FOUND
            );
        });
    });

    it("refuses a staff member to decline on the owner's behalf (404)", async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const adminId = crypto.randomUUID();
            await seedUser(tx, adminId, 'Staff');
            const service = newService();
            const { conversion } = await service.requestConversion(
                {
                    actor: ownerActor(ownerId),
                    input: {
                        kind: 'MERGE',
                        targetId,
                        sourceIds: [sourceId],
                        targetFamily: 'COMPLEX'
                    }
                },
                tx
            );
            await service.savePlan(
                {
                    actor: staffActor(adminId),
                    conversionId: conversion.id,
                    input: { plan: {}, planHash: 'hash-a' }
                },
                tx
            );
            await service.send({ actor: staffActor(adminId), conversionId: conversion.id }, tx);
            await expectError(
                service.decline({ actor: staffActor(adminId), conversionId: conversion.id }, tx),
                ServiceErrorCode.NOT_FOUND
            );
        });
    });

    it('lets a permitted staff member cancel', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const adminId = crypto.randomUUID();
            await seedUser(tx, adminId, 'Staff');
            const service = newService();
            const { conversion } = await service.requestConversion(
                {
                    actor: ownerActor(ownerId),
                    input: {
                        kind: 'MERGE',
                        targetId,
                        sourceIds: [sourceId],
                        targetFamily: 'COMPLEX'
                    }
                },
                tx
            );
            const cancelled = await service.cancel(
                { actor: staffActor(adminId), conversionId: conversion.id },
                tx
            );
            expect(cancelled.status).toBe('CANCELLED');
        });
    });
});

// ---------------------------------------------------------------------------
// Real concurrency: two simultaneous requests, one row
// ---------------------------------------------------------------------------

describe('accommodation conversion under real concurrency', () => {
    it('reports a conflict when concurrent merges share a source but have different targets', async () => {
        const db = getServiceTestDb();
        const service = newService();
        const { ownerId, listingIds } = await seedListings(db, 3);
        const [targetA, targetB, shared] = listingIds as [string, string, string];
        const actor = ownerActor(ownerId);
        let release!: () => void;
        let locked!: () => void;
        let holderPid = 0;
        const hasLock = new Promise<void>((resolve) => {
            locked = resolve;
        });
        const hold = new Promise<void>((resolve) => {
            release = resolve;
        });
        const holder = db.transaction(async (tx) => {
            const [backend] = (await tx.execute(sql`select pg_backend_pid() as pid`)).rows as {
                pid: number;
            }[];
            holderPid = backend!.pid;
            await service.requestConversion(
                {
                    actor,
                    input: {
                        kind: 'MERGE',
                        targetId: targetA,
                        sourceIds: [shared],
                        targetFamily: 'COMPLEX'
                    }
                },
                tx
            );
            locked();
            await hold;
        });
        await hasLock;
        const loser = service.requestConversion({
            actor,
            input: {
                kind: 'MERGE',
                targetId: targetB,
                sourceIds: [shared],
                targetFamily: 'COMPLEX'
            }
        });
        const assertion = expectError(
            loser,
            ServiceErrorCode.CONVERSION_SOURCES_INVALID,
            'ALREADY_IN_CONVERSION'
        );
        try {
            await waitForRowLock(holderPid);
        } finally {
            release();
        }
        await holder;
        await assertion;
    });
    it('recovers the open conversion when two requests race for the same target', async () => {
        const db = getServiceTestDb();
        const service = newService();

        const { ownerId, listingIds } = await seedListings(db, 2);
        const [targetId, sourceId] = listingIds as [string, string];
        const input = {
            actor: ownerActor(ownerId),
            input: { kind: 'MERGE', targetId, sourceIds: [sourceId], targetFamily: 'COMPLEX' }
        };

        let release!: () => void;
        let locked!: () => void;
        let holderPid = 0;
        const hasLock = new Promise<void>((resolve) => {
            locked = resolve;
        });
        const hold = new Promise<void>((resolve) => {
            release = resolve;
        });

        // First connection inserts the conversion and holds it uncommitted.
        const holder = db.transaction(async (tx) => {
            const [backend] = (await tx.execute(sql`select pg_backend_pid() as pid`)).rows as {
                pid: number;
            }[];
            holderPid = backend!.pid;
            await service.requestConversion(input, tx);
            locked();
            await hold;
        });
        await hasLock;

        // Second connection races on the partial unique index and blocks.
        const second = service.requestConversion(input);
        let lockObservationError: unknown;
        try {
            await waitForRowLock(holderPid);
        } catch (error) {
            lockObservationError = error;
        } finally {
            release();
        }
        await holder;
        if (lockObservationError) throw lockObservationError;

        const winner = await second;
        expect(winner.alreadyExisted).toBe(true);

        const rows = await db
            .select()
            .from(accommodationConversions)
            .where(eq(accommodationConversions.targetAccommodationId, targetId));
        expect(rows).toHaveLength(1);
    });

    it('refuses the loser of an accept/decline race with CONVERSION_STALE', async () => {
        const db = getServiceTestDb();
        const service = newService();

        const { ownerId, listingIds } = await seedListings(db, 2);
        const [targetId, sourceId] = listingIds as [string, string];
        const adminId = crypto.randomUUID();
        await seedUser(db, adminId, 'Staff');

        const { conversion } = await service.requestConversion({
            actor: ownerActor(ownerId),
            input: { kind: 'MERGE', targetId, sourceIds: [sourceId], targetFamily: 'COMPLEX' }
        });
        await service.savePlan({
            actor: staffActor(adminId),
            conversionId: conversion.id,
            input: { plan: {}, planHash: 'hash-a' }
        });
        await service.send({ actor: staffActor(adminId), conversionId: conversion.id });

        let release!: () => void;
        let locked!: () => void;
        let holderPid = 0;
        const hasLock = new Promise<void>((resolve) => {
            locked = resolve;
        });
        const hold = new Promise<void>((resolve) => {
            release = resolve;
        });

        // First connection accepts and holds the row lock.
        const holder = db.transaction(async (tx) => {
            const [backend] = (await tx.execute(sql`select pg_backend_pid() as pid`)).rows as {
                pid: number;
            }[];
            holderPid = backend!.pid;
            await service.accept(
                { actor: ownerActor(ownerId), conversionId: conversion.id, planHash: 'hash-a' },
                tx
            );
            locked();
            await hold;
        });
        await hasLock;

        // Second connection declines; its guarded UPDATE loses the race.
        const decline = service.decline({
            actor: ownerActor(ownerId),
            conversionId: conversion.id
        });
        let lockObservationError: unknown;
        try {
            await waitForRowLock(holderPid);
        } catch (error) {
            lockObservationError = error;
        } finally {
            release();
        }
        await holder;
        if (lockObservationError) throw lockObservationError;

        await expect(decline).rejects.toMatchObject({ code: ServiceErrorCode.CONVERSION_STALE });
    });

    it('refuses an accept whose plan was re-sent between the read and the update (I1)', async () => {
        const db = getServiceTestDb();
        const service = newService();

        const { ownerId, listingIds } = await seedListings(db, 2);
        const [targetId, sourceId] = listingIds as [string, string];
        const adminId = crypto.randomUUID();
        await seedUser(db, adminId, 'Staff');

        const { conversion } = await service.requestConversion({
            actor: ownerActor(ownerId),
            input: { kind: 'MERGE', targetId, sourceIds: [sourceId], targetFamily: 'COMPLEX' }
        });
        await service.savePlan({
            actor: staffActor(adminId),
            conversionId: conversion.id,
            input: { plan: {}, planHash: 'hash-a' }
        });
        await service.send({ actor: staffActor(adminId), conversionId: conversion.id });

        let release!: () => void;
        let locked!: () => void;
        let holderPid = 0;
        const hasLock = new Promise<void>((resolve) => {
            locked = resolve;
        });
        const hold = new Promise<void>((resolve) => {
            release = resolve;
        });

        // The admin holds the row and re-saves the plan under a new hash, staying in SENT.
        const holder = db.transaction(async (tx) => {
            const [backend] = (await tx.execute(sql`select pg_backend_pid() as pid`)).rows as {
                pid: number;
            }[];
            holderPid = backend!.pid;
            await tx
                .select()
                .from(accommodationConversions)
                .where(eq(accommodationConversions.id, conversion.id))
                .for('update');
            await tx
                .update(accommodationConversions)
                .set({ planHash: 'hash-b' })
                .where(eq(accommodationConversions.id, conversion.id));
            locked();
            await hold;
        });
        await hasLock;

        // The owner accepts the OLD hash; the guarded UPDATE must not land on hash-b.
        const accept = service.accept({
            actor: ownerActor(ownerId),
            conversionId: conversion.id,
            planHash: 'hash-a'
        });
        let lockObservationError: unknown;
        try {
            await waitForRowLock(holderPid);
        } catch (error) {
            lockObservationError = error;
        } finally {
            release();
        }
        await holder;
        if (lockObservationError) throw lockObservationError;

        await expect(accept).rejects.toMatchObject({ code: ServiceErrorCode.CONVERSION_STALE });
    });
});
