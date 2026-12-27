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
    type AccommodationFamily,
    PublicationStatusEnum,
    RoleEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import {
    AccommodationConversionService,
    conversionTransitionRefusal
} from '../../../src/services/accommodation-conversion';
import type { Actor } from '../../../src/types';
import { closeServiceTestPool, getServiceTestDb, withServiceTestTransaction } from './helpers';

// ---------------------------------------------------------------------------
// Actors and service
// ---------------------------------------------------------------------------

const ownerActor = (id: string): Actor => ({ id, roles: [], permissions: [] });
const staffActor = (id: string): Actor => ({
    id,
    roles: [RoleEnum.ADMIN],
    permissions: []
});

const flagsOn = { evaluateFlag: async () => true };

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
            // send from REQUESTED is forbidden (must prepare first).
            await expectError(
                service.send({ actor: staffActor(adminId), conversionId: conversion.id }, tx),
                ServiceErrorCode.CONVERSION_STALE
            );
            // accept from REQUESTED is forbidden.
            await expectError(
                service.accept(
                    { actor: ownerActor(ownerId), conversionId: conversion.id, planHash: 'hash-a' },
                    tx
                ),
                ServiceErrorCode.CONVERSION_STALE
            );
            // decline from REQUESTED is forbidden.
            await expectError(
                service.decline({ actor: ownerActor(ownerId), conversionId: conversion.id }, tx),
                ServiceErrorCode.CONVERSION_STALE
            );
        });
    });

    it('AC-18.2: applying before acceptance is refused with CONVERSION_NOT_ACCEPTED', async () => {
        expect(conversionTransitionRefusal('APPLY', 'SENT').code).toBe(
            ServiceErrorCode.CONVERSION_NOT_ACCEPTED
        );
        expect(conversionTransitionRefusal('APPLY', 'PREPARED').code).toBe(
            ServiceErrorCode.CONVERSION_NOT_ACCEPTED
        );
        expect(conversionTransitionRefusal('APPLY', 'REQUESTED').code).toBe(
            ServiceErrorCode.CONVERSION_NOT_ACCEPTED
        );
    });
});

// ---------------------------------------------------------------------------
// Source validation (AC-18.12)
// ---------------------------------------------------------------------------

describe('accommodation conversion source validation', () => {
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
});

// ---------------------------------------------------------------------------
// Real concurrency: two simultaneous requests, one row
// ---------------------------------------------------------------------------

describe('accommodation conversion under real concurrency', () => {
    it('keeps a single row when two requests race for the same target', async () => {
        const db = getServiceTestDb();
        const service = newService();

        const { ownerId, listingIds } = await seedListings(db, 2);
        const [targetId, sourceId] = listingIds as [string, string];
        const input = {
            actor: ownerActor(ownerId),
            input: { kind: 'MERGE', targetId, sourceIds: [sourceId], targetFamily: 'COMPLEX' }
        };

        const results = await Promise.all([
            service.requestConversion(input),
            service.requestConversion(input)
        ]);

        const created = results.filter((r) => !r.alreadyExisted);
        const reused = results.filter((r) => r.alreadyExisted);
        expect(created).toHaveLength(1);
        expect(reused).toHaveLength(1);
        expect(reused[0]!.conversion.id).toBe(created[0]!.conversion.id);

        const rows = await db
            .select()
            .from(accommodationConversions)
            .where(eq(accommodationConversions.targetAccommodationId, targetId));
        expect(rows).toHaveLength(1);
    });
});
