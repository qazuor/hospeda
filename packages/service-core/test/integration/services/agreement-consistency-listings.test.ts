// HOS-3602 (A2.63): check (b) reads the LISTING targets together, one read per vertical.
import type { DrizzleClient } from '@repo/db';
import type { VerticalValue } from '@repo/schemas';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { AgreementListingReader } from '../../../src/services/billing/agreement/agreement-consistency-check.ts';
import { seedAgreement } from './agreement-fixtures.ts';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.ts';
import { check, marksOf, seedAddon } from './support/agreement-consistency-fixtures.ts';

afterAll(closeServiceTestPool);

/** A reader over a fixed set of listings, by vertical; it records every call. */
const readerOf = (listings: Partial<Record<VerticalValue, readonly string[]>>) =>
    vi.fn<AgreementListingReader>(async ({ vertical, listingIds }) =>
        listingIds.filter((id) => listings[vertical]?.includes(id))
    );

/** An add-on on a new listing of that customer. */
async function seedListingAddon(tx: DrizzleClient, ownerId: string): Promise<string> {
    const targetId = crypto.randomUUID();
    await seedAddon(tx, { ownerId, targetId, scopeType: 'LISTING' });
    return targetId;
}

describe('check (b): LISTING add-ons', () => {
    it('reads five add-ons of one vertical with a single query and marks the child', async () => {
        await withServiceTestTransaction(async (tx) => {
            // Arrange
            const f = await seedAgreement({ tx });
            const ids: string[] = [];
            for (let index = 0; index < 5; index += 1)
                ids.push(await seedListingAddon(tx, f.userId));
            const listingsInVertical = readerOf({ venue: ids });

            // Act
            const result = await check({ db: tx, of: f.childIds, listingsInVertical });

            // Assert
            expect(result).toEqual({ addon: f.childIds, vip: [] });
            expect(listingsInVertical).toHaveBeenCalledTimes(1);
            const [call] = listingsInVertical.mock.calls;
            expect(call?.[0].vertical).toBe('venue');
            expect([...(call?.[0].listingIds ?? [])].sort()).toEqual([...ids].sort());
            expect((await marksOf(tx, f.childIds)).map((mark) => mark.reason)).toEqual([
                'ADDON_SOBRE_HIJA_DE_ACUERDO'
            ]);
        });
    });

    it('reads once per child vertical and marks only the vertical of the listing', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({
                tx,
                lines: [
                    { vertical: 'venue' },
                    { vertical: 'accommodation' },
                    { vertical: 'partner' }
                ]
            });
            const ids = [
                await seedListingAddon(tx, f.userId),
                await seedListingAddon(tx, f.userId)
            ];
            const listingsInVertical = readerOf({ accommodation: ids });
            expect(await check({ db: tx, of: f.childIds, listingsInVertical })).toEqual({
                addon: [f.childIds[1]],
                vip: []
            });
            // `partner` has no listings to read.
            expect(listingsInVertical.mock.calls.map(([input]) => input.vertical).sort()).toEqual([
                'accommodation',
                'venue'
            ]);
        });
    });

    it('ignores a listing of a vertical the customer has no child in', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx });
            const id = await seedListingAddon(tx, f.userId);
            const listingsInVertical = readerOf({ accommodation: [id] });
            expect(await check({ db: tx, of: f.childIds, listingsInVertical })).toEqual({
                addon: [],
                vip: []
            });
        });
    });

    it('never marks the child of another customer', async () => {
        await withServiceTestTransaction(async (tx) => {
            const other = await seedAgreement({ tx, lines: [{ vertical: 'venue' }] });
            const f = await seedAgreement({ tx, lines: [{ vertical: 'accommodation' }] });
            const id = await seedListingAddon(tx, f.userId);
            const listingsInVertical = readerOf({ venue: [id] });
            const of = [...other.childIds, ...f.childIds];
            expect(await check({ db: tx, of, listingsInVertical })).toEqual({ addon: [], vip: [] });
        });
    });

    it('reads nothing for a customer without a live child', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, state: 'CANCELLED' });
            for (let index = 0; index < 5; index += 1) await seedListingAddon(tx, f.userId);
            const listingsInVertical = readerOf({});
            await check({ db: tx, of: f.childIds, listingsInVertical });
            expect(listingsInVertical).not.toHaveBeenCalled();
        });
    });

    it('reports the children of a vertical it could not read and still marks the others', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({
                tx,
                lines: [{ vertical: 'accommodation' }, { vertical: 'venue' }]
            });
            const id = await seedListingAddon(tx, f.userId);
            const listingsInVertical = vi.fn<AgreementListingReader>(async ({ vertical }) => {
                if (vertical === 'accommodation') throw new Error('table unavailable');
                return [id];
            });
            expect(await check({ db: tx, of: f.childIds, listingsInVertical })).toEqual({
                addon: [f.childIds[1]],
                vip: [],
                failed: [f.childIds[0]]
            });
        });
    });

    it('fails the run when a listing has to be read and the reader is missing', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx });
            await seedListingAddon(tx, f.userId);
            await expect(check({ db: tx, of: f.childIds })).rejects.toMatchObject({
                reason: 'AGREEMENT_CONSISTENCY_LISTING_PORT_MISSING'
            });
        });
    });
});
