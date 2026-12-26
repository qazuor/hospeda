/**
 * Integration test: purging a listing with units, and what a purge must not touch
 * (HOS-4019: AC-22.4 rows, AC-22.5, AC-22.9).
 */
import { type SQL, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import {
    accommodationCommonAreaModel,
    accommodationUnitGroupModel,
    accommodationUnitModel
} from '../../src/models/accommodation/index.ts';
import { listingPurgeModel } from '../../src/models/listing/listing-purge.model.ts';
import { listingRetentionModel } from '../../src/models/listing/listing-retention.model.ts';
import {
    accommodationCalendarExport,
    accommodationCalendarSync,
    accommodationCommonAreas,
    accommodationConversionSources,
    accommodationConversions,
    accommodationMedia,
    accommodationOccupancy,
    amenities,
    rAccommodationUnitGroupAmenity
} from '../../src/schemas/index.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { dropLegacyUnitUniques } from './helpers/drop-legacy-unit-uniques.ts';
import { closeTestPool, withTestTransaction } from './helpers.ts';
import {
    exportValues,
    occupancyValues,
    photoValues,
    syncValues
} from './support/accommodation-unit-rows.ts';
import {
    type SeededOwner,
    seedGroup,
    seedListing,
    seedOwner,
    seedUnit
} from './support/accommodation-units.ts';

const AT = new Date('2027-01-05T12:00:00.000Z');
const LONG_AGO = new Date('2020-01-01T00:00:00.000Z');

/** Every table with rows of a listing with units, and whether the purge deletes or keeps them. */
const UNIT_TABLES = [
    'accommodation_unit',
    'accommodation_unit_group',
    'accommodation_common_area',
    'accommodation_occupancy',
    'accommodation_calendar_export'
] as const;

afterAll(async () => closeTestPool());

/** A complex with two groups, a unit in each status, an area, photos, occupancy and calendars. */
async function seedComplex({
    db,
    owner
}: {
    readonly db: DrizzleClient;
    readonly owner: SeededOwner;
}) {
    const accommodationId = await seedListing({ db, owner });
    const groupA = await seedGroup({ db, accommodationId, name: 'Para 4', sortOrder: 0 });
    const groupB = await seedGroup({ db, accommodationId, name: 'Para 2', sortOrder: 1 });
    const unit = { db, accommodationId };
    const units = [
        await seedUnit({ ...unit, unitGroupId: groupA, status: 'PUBLISHED', sortOrder: 0 }),
        await seedUnit({ ...unit, unitGroupId: groupA, status: 'DRAFT', sortOrder: 1 }),
        await seedUnit({
            ...unit,
            unitGroupId: groupB,
            status: 'STORED',
            storedAt: LONG_AGO,
            sortOrder: 2
        })
    ] as const;
    const [area] = await db
        .insert(accommodationCommonAreas)
        .values({ accommodationId, kind: 'POOL', name: 'Pileta' })
        .returning();
    const [amenity] = await db
        .insert(amenities)
        .values({ slug: `hos55-${crypto.randomUUID()}`, type: 'GENERAL_APPLIANCES' })
        .returning();
    if (!area || !amenity) throw new Error('Failed to insert the complex');
    await db
        .insert(rAccommodationUnitGroupAmenity)
        .values({ unitGroupId: groupA, amenityId: amenity.id });
    const photo = photoValues({ accommodationId });
    await db.insert(accommodationMedia).values([
        { ...photo, isFeatured: true, publicId: 'cover' },
        { ...photo, publicId: 'general', sortOrder: 1 },
        { ...photo, publicId: 'area', commonAreaId: area.id },
        { ...photo, publicId: 'group-a', unitGroupId: groupA },
        { ...photo, publicId: 'group-b', unitGroupId: groupB },
        { ...photo, publicId: 'group-b-gone', unitGroupId: groupB, deletedAt: LONG_AGO }
    ]);
    const row = { accommodationId, ownerId: owner.ownerId };
    for (const unitId of units) {
        await db.insert(accommodationOccupancy).values({ ...occupancyValues(row), unitId });
        await db.insert(accommodationCalendarSync).values({ ...syncValues(row), unitId });
        await db.insert(accommodationCalendarExport).values({ ...exportValues(row), unitId });
    }
    return { accommodationId, groupA, groupB, units, commonAreaId: area.id };
}

/** Rows of a query, as plain objects. */
async function rows(db: DrizzleClient, query: SQL): Promise<readonly Record<string, unknown>[]> {
    return (await db.execute(query)).rows;
}

/** Every row of the listing in the tables a purge of units can reach. */
async function snapshot({
    db,
    accommodationId
}: {
    readonly db: DrizzleClient;
    readonly accommodationId: string;
}) {
    const result: Record<string, readonly Record<string, unknown>[]> = {};
    for (const table of [
        ...UNIT_TABLES,
        'accommodation_media',
        'accommodation_calendar_sync'
    ] as const) {
        result[table] = await rows(
            db,
            sql`SELECT * FROM ${sql.identifier(table)} WHERE accommodation_id = ${accommodationId} ORDER BY id`
        );
    }
    return result;
}

const purge = (tx: DrizzleClient, listingId: string) =>
    listingPurgeModel.purgeListingContent({ tx, vertical: 'accommodation', listingId, at: AT });

describe('purging a listing with units (AC-22.4)', () => {
    it('leaves no unit rows, marks every photo and connection, and spares the other listing', async () => {
        await withTestTransaction(async (tx) => {
            await dropLegacyUnitUniques({ db: tx });
            const owner = await seedOwner({ db: tx });
            const purged = await seedComplex({ db: tx, owner });
            const other = await seedComplex({ db: tx, owner });
            const before = await snapshot({ db: tx, accommodationId: other.accommodationId });

            const result = await purge(tx, purged.accommodationId);

            const after = await snapshot({ db: tx, accommodationId: purged.accommodationId });
            for (const table of UNIT_TABLES) {
                expect(after[table], table).toEqual([]);
            }
            expect(
                await rows(
                    tx,
                    sql`SELECT 1 FROM r_accommodation_unit_group_amenity
                        WHERE unit_group_id IN (${purged.groupA}, ${purged.groupB})`
                )
            ).toEqual([]);

            const photos = after.accommodation_media ?? [];
            expect(photos).toHaveLength(6);
            for (const photo of photos) {
                expect(photo).toMatchObject({ unit_group_id: null, common_area_id: null });
                expect(photo.remote_deletion_pending_at).not.toBeNull();
            }
            const connections = after.accommodation_calendar_sync ?? [];
            expect(connections).toHaveLength(3);
            for (const connection of connections) {
                expect(connection.is_active).toBe(false);
                expect(connection.remote_deletion_pending_at).not.toBeNull();
            }
            expect(result.markedMedia.map(({ publicId }) => publicId).sort()).toEqual([
                'area',
                'cover',
                'general',
                'group-a',
                'group-b',
                'group-b-gone'
            ]);
            expect(result.markedCalendar).toHaveLength(3);

            // The remote side confirms: the marked rows go too.
            for (const { mediaId } of result.markedMedia) {
                await listingPurgeModel.deleteMarkedMedia({
                    tx,
                    vertical: 'accommodation',
                    mediaId
                });
            }
            for (const { connectionId } of result.markedCalendar) {
                await listingPurgeModel.deleteMarkedCalendarConnection({ tx, connectionId });
            }
            const confirmed = await snapshot({ db: tx, accommodationId: purged.accommodationId });
            expect(Object.values(confirmed).flat()).toEqual([]);

            expect(await snapshot({ db: tx, accommodationId: other.accommodationId })).toEqual(
                before
            );
        });
    });

    it('blanks the conversions of the listing, as the target or as a source, and no other', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const purged = await seedListing({ db: tx, owner, family: 'SINGLE' });
            const merged = await seedListing({ db: tx, owner, family: 'SINGLE' });
            const unrelated = await seedListing({ db: tx, owner, family: 'SINGLE' });
            const content = {
                kind: 'MERGE' as const,
                ownerId: owner.ownerId,
                targetFamily: 'COMPLEX' as const,
                note: 'Son la misma propiedad',
                plan: { step: 'plan' },
                snapshot: { step: 'snapshot' }
            };
            const convert = async (target: string, sources: readonly string[], isOpen: boolean) => {
                const [conversion] = await tx
                    .insert(accommodationConversions)
                    .values({
                        ...content,
                        targetAccommodationId: target,
                        status: isOpen ? 'REQUESTED' : 'APPLIED'
                    })
                    .returning({ id: accommodationConversions.id });
                if (!conversion) throw new Error('Failed to insert conversion');
                await tx.insert(accommodationConversionSources).values(
                    sources.map((accommodationId) => ({
                        conversionId: conversion.id,
                        accommodationId,
                        isOpen
                    }))
                );
                return conversion.id;
            };
            // As the target only: the row of the target among the sources is left out on purpose.
            const asTarget = await convert(purged, [merged], false);
            const asSource = await convert(merged, [merged, purged], true);
            const foreign = await convert(unrelated, [unrelated], true);

            await purge(tx, purged);

            const stored = await rows(
                tx,
                sql`SELECT id, status, plan, snapshot, note FROM accommodation_conversion
                    WHERE owner_id = ${owner.ownerId}`
            );
            const byId = new Map(stored.map((row) => [row.id, row]));
            const blank = { plan: null, snapshot: null, note: null };
            expect(byId.get(asTarget)).toEqual({ id: asTarget, status: 'APPLIED', ...blank });
            expect(byId.get(asSource)).toEqual({ id: asSource, status: 'REQUESTED', ...blank });
            expect(byId.get(foreign)).toEqual({
                id: foreign,
                status: 'REQUESTED',
                plan: content.plan,
                snapshot: content.snapshot,
                note: content.note
            });
        });
    });
});

describe('purging a common listing (AC-22.9)', () => {
    it('ends as before the units existed', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const accommodationId = await seedListing({ db: tx, owner, family: 'SINGLE' });
            const row = { accommodationId, ownerId: owner.ownerId };
            const photo = photoValues({ accommodationId });
            await tx.insert(accommodationMedia).values([
                { ...photo, isFeatured: true, publicId: 'cover' },
                { ...photo, publicId: null, sortOrder: 1 }
            ]);
            await tx.insert(accommodationOccupancy).values(occupancyValues(row));
            await tx.insert(accommodationCalendarSync).values(syncValues(row));
            await tx.insert(accommodationCalendarExport).values(exportValues(row));
            const before = await snapshot({ db: tx, accommodationId });

            const result = await purge(tx, accommodationId);

            const after = await snapshot({ db: tx, accommodationId });
            expect(after).toEqual({
                accommodation_unit: [],
                accommodation_unit_group: [],
                accommodation_common_area: [],
                accommodation_occupancy: [],
                // The export of a common listing stays: its feed answers 404 by the status.
                accommodation_calendar_export: before.accommodation_calendar_export,
                // Only the mark changes; the raw driver returns timestamps as text or Date.
                accommodation_media: before.accommodation_media?.map((media) => ({
                    ...media,
                    remote_deletion_pending_at: expect.anything()
                })),
                accommodation_calendar_sync: before.accommodation_calendar_sync?.map((sync) => ({
                    ...sync,
                    is_active: false,
                    remote_deletion_pending_at: expect.anything()
                }))
            });
            expect(after.accommodation_calendar_export).toHaveLength(1);
            expect(after.accommodation_media).toHaveLength(2);
            expect(result).toEqual({
                markedMedia: expect.arrayContaining(
                    (before.accommodation_media ?? []).map(({ id, public_id }) => ({
                        mediaId: id,
                        publicId: public_id
                    }))
                ),
                markedCalendar: [
                    {
                        connectionId: before.accommodation_calendar_sync?.[0]?.id,
                        provider: 'AIRBNB'
                    }
                ],
                closedAlerts: [],
                closedFixRequestId: null
            });
            expect(result.markedMedia).toHaveLength(2);
        });
    });
});

describe('stored units of a live listing (AC-22.5)', () => {
    it('are no reason for the retention to pick the listing, and survive the purge of another', async () => {
        await withTestTransaction(async (tx) => {
            await dropLegacyUnitUniques({ db: tx });
            const owner = await seedOwner({ db: tx });
            const live = await seedComplex({ db: tx, owner });
            const expired = await seedComplex({ db: tx, owner });
            await tx.execute(sql`UPDATE accommodations
                SET publication_status = 'PUBLISHED', inactive_since = ${AT}
                WHERE id = ${live.accommodationId}`);
            await tx.execute(sql`UPDATE accommodations SET inactive_since = ${LONG_AGO}
                WHERE id = ${expired.accommodationId}`);
            const before = await snapshot({ db: tx, accommodationId: live.accommodationId });

            const { items } = await listingRetentionModel.listRetentionCandidates({
                tx,
                now: AT,
                after: null,
                limit: 1000
            });
            const picked = items.map(({ listingId }) => listingId);
            expect(picked).toContain(expired.accommodationId);
            expect(picked).not.toContain(live.accommodationId);
            for (const listingId of picked) await purge(tx, listingId);

            expect(await snapshot({ db: tx, accommodationId: live.accommodationId })).toEqual(
                before
            );
        });
    });
});

describe('the models of units (HOS-4019)', () => {
    it('list the live rows of one listing or group, in order, and load their relations', async () => {
        await withTestTransaction(async (tx) => {
            await dropLegacyUnitUniques({ db: tx });
            const owner = await seedOwner({ db: tx });
            const complex = await seedComplex({ db: tx, owner });
            await seedComplex({ db: tx, owner });
            const { accommodationId, groupA, groupB, units, commonAreaId } = complex;
            await seedUnit({
                db: tx,
                accommodationId,
                unitGroupId: groupA,
                deletedAt: LONG_AGO
            });
            const ids = (found: readonly { readonly id: string }[]) => found.map(({ id }) => id);

            expect(
                ids(await accommodationUnitGroupModel.findByAccommodation({ accommodationId, tx }))
            ).toEqual([groupA, groupB]);
            expect(
                ids(await accommodationUnitModel.findByAccommodation({ accommodationId, tx }))
            ).toEqual([...units]);
            expect(
                ids(await accommodationUnitModel.findByUnitGroup({ unitGroupId: groupA, tx }))
            ).toEqual([units[0], units[1]]);
            expect(
                ids(await accommodationCommonAreaModel.findByAccommodation({ accommodationId, tx }))
            ).toEqual([commonAreaId]);

            // `getTableName()` must name the schema export, or this throws (HOS-701).
            const listing = { accommodation: true };
            for (const [model, id] of [
                [accommodationUnitGroupModel, groupA],
                [accommodationUnitModel, units[0]],
                [accommodationCommonAreaModel, commonAreaId]
            ] as const) {
                const found = await model.findOneWithRelations({ id }, listing, tx);
                expect(found).toMatchObject({ id, accommodation: { id: accommodationId } });
            }
        });
    });
});
