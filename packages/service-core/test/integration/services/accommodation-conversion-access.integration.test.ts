/**
 * HOS-55 U13.5 — who gets an already open conversion back when the same request
 * is repeated, against PostgreSQL.
 */
import {
    accommodationConversionSources,
    accommodationConversions,
    accommodations,
    type DrizzleClient,
    eq
} from '@repo/db';
import { RoleEnum, ServiceErrorCode } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import type { Actor } from '../../../src/types';
import {
    expectError,
    mergeInput,
    newService,
    ownerActor,
    seedListings,
    seedUser
} from './accommodation-conversion.helpers';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers';

afterAll(async () => {
    await closeServiceTestPool();
});

/** Opens a `MERGE` as the owner of two fresh listings. */
async function openRequest(tx: DrizzleClient) {
    const { ownerId, listingIds } = await seedListings(tx, 2);
    const [targetId, sourceId] = listingIds as [string, string];
    const service = newService();
    const input = mergeInput(targetId, [sourceId]);
    const { conversion } = await service.requestConversion(
        { actor: ownerActor(ownerId), input },
        tx
    );
    return { service, input, conversion, targetId };
}

/** The conversion row and its source rows, to prove a refusal changed nothing. */
async function snapshot(tx: DrizzleClient, conversionId: string) {
    const conversions = await tx
        .select()
        .from(accommodationConversions)
        .where(eq(accommodationConversions.id, conversionId));
    const sources = await tx
        .select()
        .from(accommodationConversionSources)
        .where(eq(accommodationConversionSources.conversionId, conversionId));
    return { conversions, sources };
}

describe('accommodation conversion repeated request access', () => {
    it('answers 404 to outsiders repeating the listings of an open request', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { service, input, conversion } = await openRequest(tx);
            const other = await seedListings(tx, 1);
            const outsiders: readonly Actor[] = [
                ownerActor(crypto.randomUUID()),
                ownerActor(other.ownerId),
                { id: crypto.randomUUID(), roles: [RoleEnum.SUPER_ADMIN], permissions: [] }
            ];
            const before = await snapshot(tx, conversion.id);

            for (const actor of outsiders) {
                await expectError(
                    service.requestConversion({ actor, input }, tx),
                    ServiceErrorCode.NOT_FOUND
                );
            }

            expect(await snapshot(tx, conversion.id)).toEqual(before);
        });
    });

    it('does not hand the previous owner conversion to a new owner of the target', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { service, input, conversion, targetId } = await openRequest(tx);
            const newOwnerId = crypto.randomUUID();
            await seedUser(tx, newOwnerId, 'Owner');
            await tx
                .update(accommodations)
                .set({ ownerId: newOwnerId })
                .where(eq(accommodations.id, targetId));
            const before = await snapshot(tx, conversion.id);

            await expectError(
                service.requestConversion({ actor: ownerActor(newOwnerId), input }, tx),
                ServiceErrorCode.NOT_FOUND
            );

            expect(await snapshot(tx, conversion.id)).toEqual(before);
        });
    });
});
