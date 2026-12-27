/**
 * HOS-55 (U4.2): the publication reads split by family, on a real database.
 */
import { PublicationStatusEnum } from '@repo/schemas';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { listingNoticesModel } from '../../src/models/listing/listing-notices.model.ts';
import { listingPublicationModel } from '../../src/models/listing/listing-publication.model.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, withTestTransaction } from './helpers.ts';
import { type SeededOwner, seedListing, seedOwner } from './support/accommodation-units.ts';

afterAll(async () => closeTestPool());

/** Inserts a listing of the family in the given status. */
async function seedInStatus({
    tx,
    owner,
    family,
    status
}: {
    readonly tx: DrizzleClient;
    readonly owner: SeededOwner;
    readonly family: 'SINGLE' | 'COMPLEX' | 'HOTEL';
    readonly status: PublicationStatusEnum;
}): Promise<string> {
    const id = await seedListing({ db: tx, owner, family });
    await tx.execute(
        sql`UPDATE accommodations SET publication_status = ${status} WHERE id = ${id}`
    );
    return id;
}

const vertical = 'accommodation' as const;

describe('publication reads by family (HOS-55)', () => {
    it('one common, one complex and one hotel are 1 SINGLE and 3 ANY', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const { ownerId } = owner;
            const status = PublicationStatusEnum.PUBLISHED;
            const single = await seedInStatus({ tx, owner, family: 'SINGLE', status });
            const complex = await seedInStatus({ tx, owner, family: 'COMPLEX', status });
            const hotel = await seedInStatus({ tx, owner, family: 'HOTEL', status });
            const count = (families: 'SINGLE' | 'ANY') =>
                listingPublicationModel.countPublished({ tx, vertical, ownerId, families });

            expect([await count('SINGLE'), await count('ANY')]).toEqual([1, 3]);

            const expected = new Map([
                [single, 'SINGLE'],
                [complex, 'COMPLEX'],
                [hotel, 'HOTEL']
            ]);
            const listed = await listingPublicationModel.listByOwner({ tx, vertical, ownerId });
            expect(new Map(listed.map((row) => [row.id, row.family]))).toEqual(expected);
            const notices = await listingNoticesModel.readOwnerListingNotices({
                tx,
                vertical,
                ownerId
            });
            expect(new Map(notices.map((row) => [row.id, row.family]))).toEqual(expected);
            const read = await listingPublicationModel.readListing({
                tx,
                vertical,
                listingId: hotel
            });
            expect(read?.family).toBe('HOTEL');
        });
    });

    it('the summary keeps its counters for common listings and adds the any-family one', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const { ownerId } = owner;
            for (const family of ['SINGLE', 'COMPLEX'] as const) {
                for (const status of [
                    PublicationStatusEnum.PUBLISHED,
                    PublicationStatusEnum.UNPUBLISHED_BY_BILLING,
                    PublicationStatusEnum.ARCHIVED
                ]) {
                    const listingId = await seedInStatus({ tx, owner, family, status });
                    if (status !== PublicationStatusEnum.ARCHIVED) continue;
                    await listingPublicationModel.insertStatusChangedEvent({
                        tx,
                        vertical,
                        listingId,
                        from: PublicationStatusEnum.PUBLISHED,
                        to: status,
                        actorType: 'job',
                        correlationId: crypto.randomUUID()
                    });
                }
            }

            expect(
                await listingPublicationModel.summarizeOwnerListings({ tx, vertical, ownerId })
            ).toEqual({
                published: 1,
                publishedAnyFamily: 2,
                unpublishedByBilling: 1,
                archived: 1,
                archivedReturnable: 1
            });
        });
    });

    it('an owner with common listings only gets the same count either way', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const status = PublicationStatusEnum.PUBLISHED;
            await seedInStatus({ tx, owner, family: 'SINGLE', status });
            await seedInStatus({ tx, owner, family: 'SINGLE', status });

            for (const families of ['SINGLE', 'ANY'] as const) {
                expect(
                    await listingPublicationModel.countPublished({
                        tx,
                        vertical,
                        ownerId: owner.ownerId,
                        families
                    })
                ).toBe(2);
            }
        });
    });

    it.each([
        'venue',
        'experience'
    ] as const)('%s has no family column and still answers every read', async (other) => {
        await withTestTransaction(async (tx) => {
            const { ownerId } = await seedOwner({ db: tx });
            const args = { tx, vertical: other, ownerId };

            expect(
                await listingPublicationModel.countPublished({ ...args, families: 'SINGLE' })
            ).toBe(0);
            expect(await listingPublicationModel.countPublished({ ...args, families: 'ANY' })).toBe(
                0
            );
            expect(await listingPublicationModel.listByOwner(args)).toEqual([]);
            expect(await listingNoticesModel.readOwnerListingNotices(args)).toEqual([]);
            expect(
                (await listingPublicationModel.summarizeOwnerListings(args)).publishedAnyFamily
            ).toBe(0);
        });
    });
});
