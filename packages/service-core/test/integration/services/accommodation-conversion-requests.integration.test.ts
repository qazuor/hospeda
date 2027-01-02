/**
 * HOS-55 U13.5 — requesting a conversion, against PostgreSQL: idempotency, source
 * validation, who may ask and the race on the unique index.
 */
import {
    accommodationConversionSources,
    accommodationConversions,
    accommodations,
    eq,
    inArray
} from '@repo/db';
import { PublicationStatusEnum, ServiceErrorCode } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { AccommodationConversionService } from '../../../src/services/accommodation-conversion';
import {
    cleanCommittedListings,
    expectError,
    flagsOff,
    mergeInput,
    newService,
    ownerActor,
    raceAgainstOpenTransaction,
    type SeedOverrides,
    seedListing,
    seedListings,
    seedStaff,
    staffActor
} from './accommodation-conversion.helpers';
import { closeServiceTestPool, getServiceTestDb, withServiceTestTransaction } from './helpers';

afterEach(cleanCommittedListings);

afterAll(async () => {
    await closeServiceTestPool();
});

describe('accommodation conversion requests', () => {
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
                    input: mergeInput(targetId, [sourceId])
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
                input: mergeInput(targetId, [sourceId])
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
            const adminId = await seedStaff(tx);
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

    it('refuses to request when the feature flag is off (FAMILY_NOT_AVAILABLE)', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const service = new AccommodationConversionService({ flags: flagsOff });
            await expectError(
                service.requestConversion(
                    {
                        actor: ownerActor(ownerId),
                        input: mergeInput(targetId, [sourceId])
                    },
                    tx
                ),
                ServiceErrorCode.FAMILY_NOT_AVAILABLE
            );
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
                        input: mergeInput(targetId, [sourceId])
                    },
                    tx
                ),
                ServiceErrorCode.NOT_FOUND
            );
        });
    });
});

describe('accommodation conversion source validation', () => {
    it('returns the existing request after a source is archived, but rejects a reversed target', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const service = newService();
            const actor = ownerActor(ownerId);
            const input = mergeInput(targetId, [sourceId]);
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
                        input: mergeInput(first.listingIds[0], [second.listingIds[0]])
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
                        input: mergeInput(first.listingIds[0], [second.listingIds[0]])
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
                        input: mergeInput(base.listingIds[0], [bad])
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
                        input: mergeInput(badTarget, [base.listingIds[0]])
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
                    input: mergeInput(targetB, [shared])
                },
                tx
            );

            await expectError(
                service.requestConversion(
                    {
                        actor: ownerActor(ownerId),
                        input: mergeInput(targetA, [shared])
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
                        input: mergeInput(listingIds[0], [])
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
                        input: mergeInput(targetId, [targetId])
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
                    input: mergeInput(targetA, [targetB])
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
                    input: mergeInput(targetA, [listingB])
                },
                tx
            );
            await expectError(
                service.requestConversion(
                    {
                        actor: ownerActor(ownerId),
                        input: mergeInput(targetA, [listingC])
                    },
                    tx
                ),
                ServiceErrorCode.CONVERSION_SOURCES_INVALID,
                'ALREADY_IN_CONVERSION'
            );
        });
    });
});

describe('accommodation conversion requests under real concurrency', () => {
    it('reports a conflict when concurrent merges share a source but have different targets', async () => {
        const db = getServiceTestDb();
        const service = newService();
        const { ownerId, listingIds } = await seedListings(db, 3);
        const [targetA, targetB, shared] = listingIds as [string, string, string];
        const actor = ownerActor(ownerId);
        const { outcome } = await raceAgainstOpenTransaction({
            work: async (tx) => {
                await service.requestConversion(
                    {
                        actor,
                        input: mergeInput(targetA, [shared])
                    },
                    tx
                );
            },
            loser: () =>
                service.requestConversion({
                    actor,
                    input: mergeInput(targetB, [shared])
                })
        });
        await expectError(
            outcome,
            ServiceErrorCode.CONVERSION_SOURCES_INVALID,
            'ALREADY_IN_CONVERSION'
        );
    });

    it('recovers the open conversion when two requests race for the same target', async () => {
        const db = getServiceTestDb();
        const service = newService();

        const { ownerId, listingIds } = await seedListings(db, 2);
        const [targetId, sourceId] = listingIds as [string, string];
        const input = {
            actor: ownerActor(ownerId),
            input: mergeInput(targetId, [sourceId])
        };

        const { outcome } = await raceAgainstOpenTransaction({
            work: async (tx) => {
                await service.requestConversion(input, tx);
            },
            loser: () => service.requestConversion(input)
        });

        const winner = await outcome;
        expect(winner.alreadyExisted).toBe(true);

        const rows = await db
            .select()
            .from(accommodationConversions)
            .where(eq(accommodationConversions.targetAccommodationId, targetId));
        expect(rows).toHaveLength(1);
    });
});
