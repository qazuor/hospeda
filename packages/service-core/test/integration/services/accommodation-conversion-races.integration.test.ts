/**
 * Two moves of the same conversion at once, on separate real connections (HOS-55 U13.5).
 */
import { accommodationConversions, eq } from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import {
    cleanCommittedListings,
    newService,
    ownerActor,
    planFor,
    raceAgainstOpenTransaction,
    reachStatus,
    seedDraftListings,
    seedStaff,
    staffActor,
    storedHash
} from './accommodation-conversion.helpers';
import { closeServiceTestPool, getServiceTestDb } from './helpers';

afterEach(cleanCommittedListings);

afterAll(async () => {
    await closeServiceTestPool();
});

describe('accommodation conversion transitions under real concurrency', () => {
    it('refuses the loser of an accept/decline race with CONVERSION_STALE', async () => {
        const db = getServiceTestDb();
        const service = newService();

        const { ownerId, listingIds } = await seedDraftListings(db, 2);
        const [targetId, sourceId] = listingIds as [string, string];
        const adminId = await seedStaff(db);

        const conversion = await reachStatus(
            service,
            db,
            { ownerId, targetId, sourceId },
            adminId,
            'SENT'
        );

        const planHash = await storedHash(db, conversion.id);

        const { outcome } = await raceAgainstOpenTransaction({
            work: async (tx) => {
                await service.accept(
                    { actor: ownerActor(ownerId), conversionId: conversion.id, planHash },
                    tx
                );
            },
            loser: () =>
                service.decline({
                    actor: ownerActor(ownerId),
                    conversionId: conversion.id
                })
        });

        await expect(outcome).rejects.toMatchObject({ code: ServiceErrorCode.CONVERSION_STALE });
    });

    it('refuses an accept whose plan was re-sent between the read and the update (I1)', async () => {
        const db = getServiceTestDb();
        const service = newService();

        const { ownerId, listingIds } = await seedDraftListings(db, 2);
        const [targetId, sourceId] = listingIds as [string, string];
        const adminId = await seedStaff(db);

        const conversion = await reachStatus(
            service,
            db,
            { ownerId, targetId, sourceId },
            adminId,
            'SENT'
        );

        const planHash = await storedHash(db, conversion.id);

        const { outcome } = await raceAgainstOpenTransaction({
            work: async (tx) => {
                await tx
                    .select()
                    .from(accommodationConversions)
                    .where(eq(accommodationConversions.id, conversion.id))
                    .for('update');
                await tx
                    .update(accommodationConversions)
                    .set({ planHash: 'hash-b' })
                    .where(eq(accommodationConversions.id, conversion.id));
            },
            loser: () =>
                service.accept({
                    actor: ownerActor(ownerId),
                    conversionId: conversion.id,
                    planHash
                })
        });

        await expect(outcome).rejects.toMatchObject({ code: ServiceErrorCode.CONVERSION_STALE });
    });

    it('refuses a save that collides with another one, without storing its plan', async () => {
        const db = getServiceTestDb();
        const service = newService();
        const { ownerId, listingIds } = await seedDraftListings(db, 2);
        const [targetId, sourceId] = listingIds as [string, string];
        const adminId = await seedStaff(db);
        const { id } = await reachStatus(
            service,
            db,
            { ownerId, targetId, sourceId },
            adminId,
            'REQUESTED'
        );
        const save = async (tx?: Parameters<typeof service.savePlan>[1]) =>
            service.savePlan(
                {
                    actor: staffActor(adminId),
                    conversionId: id,
                    input: { plan: await planFor(tx ?? db, id) }
                },
                tx
            );

        let winnerHash: string | null = null;
        const { outcome } = await raceAgainstOpenTransaction({
            work: async (tx) => {
                winnerHash = (await save(tx)).planHash;
            },
            loser: () => save()
        });

        await expect(outcome).rejects.toMatchObject({ code: ServiceErrorCode.CONVERSION_STALE });
        expect(await storedHash(db, id)).toBe(winnerHash);
    });
});
