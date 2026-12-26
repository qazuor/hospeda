/**
 * Integration test: the conversion tables and the requested units of an inquiry (HOS-4015).
 *
 * A listing can be in one open conversion at a time. The rule is two partial unique
 * indexes: one on the target, one on every listing that takes part.
 */
import { ACCOMMODATION_CONVERSION_OPEN_STATUSES } from '@repo/schemas';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import {
    accommodationConversionSources,
    accommodationConversions,
    accommodations,
    conversations
} from '../../src/schemas/index.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, withTestTransaction } from './helpers.ts';
import { expectViolation, seedListing, seedOwner } from './support/accommodation-units.ts';

const CHECK = '23514';
const UNIQUE = '23505';

type ConversionInsert = typeof accommodationConversions.$inferInsert;

afterAll(async () => {
    await closeTestPool();
});

/** An owner with two common listings. */
async function seedListings(db: DrizzleClient) {
    const owner = await seedOwner({ db });
    return {
        ownerId: owner.ownerId,
        target: await seedListing({ db, owner, family: 'SINGLE' }),
        other: await seedListing({ db, owner, family: 'SINGLE' })
    };
}

/** Inserts a conversion and returns its id. */
async function seedConversion({
    db,
    ownerId,
    target,
    ...overrides
}: {
    readonly db: DrizzleClient;
    readonly ownerId: string;
    readonly target: string;
} & Partial<ConversionInsert>): Promise<string> {
    const [row] = await db
        .insert(accommodationConversions)
        .values({
            kind: 'CONVERT',
            targetFamily: 'COMPLEX',
            ownerId,
            targetAccommodationId: target,
            ...overrides
        })
        .returning({ id: accommodationConversions.id });
    if (!row) throw new Error('Failed to insert conversion');
    return row.id;
}

describe('accommodation_conversion (HOS-4015)', () => {
    it.each(
        ACCOMMODATION_CONVERSION_OPEN_STATUSES
    )('rejects a second open conversion of a target in %s', async (status) => {
        await withTestTransaction(async (tx) => {
            const { ownerId, target, other } = await seedListings(tx);
            await seedConversion({ db: tx, ownerId, target, status });
            await expectViolation({
                tx,
                code: UNIQUE,
                constraint: 'accommodationConversion_targetAccommodationId_open_uq',
                run: (db) => seedConversion({ db, ownerId, target })
            });
            expect(await seedConversion({ db: tx, ownerId, target: other })).toBeTruthy();
        });
    });

    it.each([
        'APPLIED',
        'DECLINED',
        'CANCELLED'
    ] as const)('allows a new conversion once the previous one is %s', async (status) => {
        await withTestTransaction(async (tx) => {
            const { ownerId, target } = await seedListings(tx);
            const first = await seedConversion({ db: tx, ownerId, target });
            await tx
                .update(accommodationConversions)
                .set({ status })
                .where(eq(accommodationConversions.id, first));
            expect(await seedConversion({ db: tx, ownerId, target })).toBeTruthy();
        });
    });

    it.each<[string, Record<string, string>]>([
        ['kind', { kind: 'SPLIT' }],
        ['status', { status: 'PENDING' }],
        ['target_family', { targetFamily: 'SINGLE' }]
    ])('rejects a %s outside its list', async (column, values) => {
        await withTestTransaction(async (tx) => {
            const { ownerId, target } = await seedListings(tx);
            await expectViolation({
                tx,
                code: CHECK,
                constraint: `accommodation_conversion_${column}_valid`,
                run: (db) =>
                    seedConversion({
                        db,
                        ownerId,
                        target,
                        ...(values as Partial<ConversionInsert>)
                    })
            });
        });
    });

    it('rejects a listing in two open conversions, and frees it when one closes', async () => {
        await withTestTransaction(async (tx) => {
            const { ownerId, target, other } = await seedListings(tx);
            const first = await seedConversion({ db: tx, ownerId, target, kind: 'MERGE' });
            const second = await seedConversion({ db: tx, ownerId, target: other });
            // `other` is a source of the first and the target of the second.
            await tx.insert(accommodationConversionSources).values([
                { conversionId: first, accommodationId: target, isOpen: true },
                { conversionId: first, accommodationId: other, isOpen: true }
            ]);
            const joinSecond = (db: DrizzleClient) =>
                db
                    .insert(accommodationConversionSources)
                    .values({ conversionId: second, accommodationId: other, isOpen: true });
            await expectViolation({
                tx,
                code: UNIQUE,
                constraint: 'accommodationConversionSource_accommodationId_open_uq',
                run: joinSecond
            });

            await tx
                .update(accommodationConversionSources)
                .set({ isOpen: false })
                .where(eq(accommodationConversionSources.conversionId, first));
            await joinSecond(tx);
            expect(
                await tx.$count(
                    accommodationConversionSources,
                    eq(accommodationConversionSources.accommodationId, other)
                )
            ).toBe(2);
        });
    });

    it('is not deleted along with its listing', async () => {
        await withTestTransaction(async (tx) => {
            const { ownerId, target } = await seedListings(tx);
            await seedConversion({ db: tx, ownerId, target });
            await expectViolation({
                tx,
                code: '23503',
                constraint: 'accommodationConversion_targetAccommodationId_fk',
                run: (db) => db.delete(accommodations).where(eq(accommodations.id, target))
            });
        });
    });
});

describe('conversations.requested_units (HOS-4015)', () => {
    it('is NULL unless the inquiry names units, and gives back what was stored', async () => {
        await withTestTransaction(async (tx) => {
            const { target, other } = await seedListings(tx);
            const requestedUnits = [
                { unitGroupId: crypto.randomUUID(), name: 'Cabaña para 4', count: 2 }
            ];
            const rows = await tx
                .insert(conversations)
                .values([{ accommodationId: target }, { accommodationId: other, requestedUnits }])
                .returning({ requestedUnits: conversations.requestedUnits });
            expect(rows).toEqual([{ requestedUnits: null }, { requestedUnits }]);
        });
    });
});
