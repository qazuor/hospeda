/**
 * Integration test: common areas, the owner of each photo, and the unit of occupancy and
 * calendars (HOS-4010).
 *
 * The keys per unit live next to the ones the code in production uses, so the tests that
 * need several units, or that prove the new key by itself, drop the old indexes inside
 * their own transaction, which always rolls back.
 */
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import {
    accommodationCalendarExport,
    accommodationCalendarSync,
    accommodationCommonAreas,
    accommodationMedia,
    accommodationOccupancy,
    accommodations,
    accommodationUnitGroups,
    accommodationUnits
} from '../../src/schemas/index.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { dropLegacyUnitUniques, LEGACY_UNIT_UNIQUES } from './helpers/drop-legacy-unit-uniques.ts';
import { closeTestPool, getTestDb, withTestTransaction } from './helpers.ts';
import {
    exportValues,
    occupancyValues,
    photoValues,
    syncValues
} from './support/accommodation-unit-rows.ts';
import {
    expectViolation,
    seedGroup,
    seedListing,
    seedOwner,
    seedUnit
} from './support/accommodation-units.ts';

const CHECK = '23514';
const UNIQUE = '23505';
const FOREIGN_KEY = '23503';

afterAll(async () => {
    await closeTestPool();
});

/** A complex with a group, two units and a common area. */
async function seedComplex(db: DrizzleClient) {
    const owner = await seedOwner({ db });
    const accommodationId = await seedListing({ db, owner });
    const unitGroupId = await seedGroup({ db, accommodationId });
    const unitA = await seedUnit({ db, accommodationId, unitGroupId });
    const unitB = await seedUnit({ db, accommodationId, unitGroupId });
    const [area] = await db
        .insert(accommodationCommonAreas)
        .values({ accommodationId, kind: 'POOL', name: 'Pileta' })
        .returning();
    if (!area) throw new Error('Failed to insert common area');
    return {
        owner,
        accommodationId,
        unitGroupId,
        unitA,
        unitB,
        commonAreaId: area.id,
        ids: { accommodationId, ownerId: owner.ownerId }
    };
}

describe('accommodation_common_area (HOS-4010)', () => {
    it('accepts a kind of the list and rejects any other', async () => {
        await withTestTransaction(async (tx) => {
            const { accommodationId, commonAreaId } = await seedComplex(tx);
            const [area] = await tx
                .select()
                .from(accommodationCommonAreas)
                .where(eq(accommodationCommonAreas.id, commonAreaId));
            expect(area).toMatchObject({ kind: 'POOL', isPaidExtra: false, sortOrder: 0 });
            await expectViolation({
                tx,
                code: CHECK,
                constraint: 'accommodation_common_area_kind_valid',
                run: (sp) =>
                    sp
                        .insert(accommodationCommonAreas)
                        .values({ accommodationId, kind: 'HELIPAD' as 'POOL', name: 'Helipuerto' })
            });
        });
    });
});

describe('the owner of a photo (HOS-4010)', () => {
    it('rejects a photo of a group and an area at once', async () => {
        await withTestTransaction(async (tx) => {
            const { accommodationId, unitGroupId, commonAreaId } = await seedComplex(tx);
            await expectViolation({
                tx,
                code: CHECK,
                constraint: 'accommodation_media_single_owner',
                run: (sp) =>
                    sp
                        .insert(accommodationMedia)
                        .values({ ...photoValues({ accommodationId }), unitGroupId, commonAreaId })
            });
        });
    });

    it('AC-3.6: a group photo cannot be the cover, neither on INSERT nor on UPDATE', async () => {
        await withTestTransaction(async (tx) => {
            const { accommodationId, unitGroupId, commonAreaId } = await seedComplex(tx);
            const photo = photoValues({ accommodationId });
            const violation = {
                tx,
                code: CHECK,
                constraint: 'accommodation_media_group_not_cover'
            };
            await expectViolation({
                ...violation,
                run: (sp) =>
                    sp
                        .insert(accommodationMedia)
                        .values({ ...photo, unitGroupId, isFeatured: true })
            });
            const [ofGroup] = await tx
                .insert(accommodationMedia)
                .values({ ...photo, unitGroupId })
                .returning();
            await expectViolation({
                ...violation,
                run: (sp) =>
                    sp
                        .update(accommodationMedia)
                        .set({ isFeatured: true })
                        .where(eq(accommodationMedia.id, ofGroup?.id as string))
            });

            const cover = await tx
                .insert(accommodationMedia)
                .values({ ...photo, commonAreaId, isFeatured: true })
                .returning();
            expect(cover).toHaveLength(1);
        });
    });

    it('rejects the group or the area of another listing', async () => {
        await withTestTransaction(async (tx) => {
            const { owner, unitGroupId, commonAreaId } = await seedComplex(tx);
            const other = photoValues({ accommodationId: await seedListing({ db: tx, owner }) });
            await expectViolation({
                tx,
                code: FOREIGN_KEY,
                constraint: 'accommodationMedia_unitGroupId_accommodationId_fk',
                run: (sp) => sp.insert(accommodationMedia).values({ ...other, unitGroupId })
            });
            await expectViolation({
                tx,
                code: FOREIGN_KEY,
                constraint: 'accommodationMedia_commonAreaId_accommodationId_fk',
                run: (sp) => sp.insert(accommodationMedia).values({ ...other, commonAreaId })
            });
        });
    });

    it('keeps a group or area that still has photos, but not when the listing goes', async () => {
        await withTestTransaction(async (tx) => {
            const { accommodationId, unitGroupId, commonAreaId } = await seedComplex(tx);
            const photo = photoValues({ accommodationId });
            await tx.insert(accommodationMedia).values([
                { ...photo, unitGroupId },
                { ...photo, commonAreaId }
            ]);
            await expectViolation({
                tx,
                code: FOREIGN_KEY,
                constraint: 'accommodationMedia_unitGroupId_accommodationId_fk',
                run: (sp) =>
                    sp
                        .delete(accommodationUnitGroups)
                        .where(eq(accommodationUnitGroups.id, unitGroupId))
            });
            await expectViolation({
                tx,
                code: FOREIGN_KEY,
                constraint: 'accommodationMedia_commonAreaId_accommodationId_fk',
                run: (sp) =>
                    sp
                        .delete(accommodationCommonAreas)
                        .where(eq(accommodationCommonAreas.id, commonAreaId))
            });

            await tx.delete(accommodations).where(eq(accommodations.id, accommodationId));
            expect(
                await tx.$count(
                    accommodationMedia,
                    eq(accommodationMedia.accommodationId, accommodationId)
                )
            ).toBe(0);
        });
    });
});

describe('the unit of occupancy and calendars (HOS-4010)', () => {
    it('rejects an occupancy or export with the unit of another listing', async () => {
        await withTestTransaction(async (tx) => {
            const { owner, unitA } = await seedComplex(tx);
            const other = {
                accommodationId: await seedListing({ db: tx, owner }),
                ownerId: owner.ownerId
            };
            await expectViolation({
                tx,
                code: FOREIGN_KEY,
                constraint: 'accommodationOccupancy_unitId_accommodationId_fk',
                run: (sp) =>
                    sp
                        .insert(accommodationOccupancy)
                        .values({ ...occupancyValues(other), unitId: unitA })
            });
            await expectViolation({
                tx,
                code: FOREIGN_KEY,
                constraint: 'accommodationCalendarExport_unitId_accommodationId_fk',
                run: (sp) =>
                    sp
                        .insert(accommodationCalendarExport)
                        .values({ ...exportValues(other), unitId: unitA })
            });
        });
    });

    it('drops the occupancy and export of a deleted unit, and keeps its connection', async () => {
        await withTestTransaction(async (tx) => {
            const { ids, unitA: unitId } = await seedComplex(tx);
            await tx.insert(accommodationOccupancy).values({ ...occupancyValues(ids), unitId });
            await tx.insert(accommodationCalendarExport).values({ ...exportValues(ids), unitId });
            await tx.insert(accommodationCalendarSync).values({ ...syncValues(ids), unitId });

            await tx.delete(accommodationUnits).where(eq(accommodationUnits.id, unitId));

            expect({
                occupancy: await tx.$count(
                    accommodationOccupancy,
                    eq(accommodationOccupancy.unitId, unitId)
                ),
                exports: await tx.$count(
                    accommodationCalendarExport,
                    eq(accommodationCalendarExport.unitId, unitId)
                ),
                connections: await tx.$count(
                    accommodationCalendarSync,
                    eq(accommodationCalendarSync.unitId, unitId)
                )
            }).toEqual({ occupancy: 0, exports: 0, connections: 1 });
        });
    });

    it('makes two equal rows of a common listing collide on each new key', async () => {
        await withTestTransaction(async (tx) => {
            await dropLegacyUnitUniques({ db: tx });
            const owner = await seedOwner({ db: tx });
            const ids = {
                accommodationId: await seedListing({ db: tx, owner, family: 'SINGLE' }),
                ownerId: owner.ownerId
            };
            const cases = [
                {
                    constraint: 'accommodationOccupancy_accommodationId_unitId_date_source_uq',
                    run: (db: DrizzleClient) =>
                        db.insert(accommodationOccupancy).values(occupancyValues(ids))
                },
                {
                    constraint: 'accommodationCalendarSync_accommodationId_unitId_provider_uq',
                    run: (db: DrizzleClient) =>
                        db.insert(accommodationCalendarSync).values(syncValues(ids))
                },
                {
                    constraint: 'accommodationCalendarExport_accommodationId_unitId_uq',
                    run: (db: DrizzleClient) =>
                        db.insert(accommodationCalendarExport).values(exportValues(ids))
                }
            ];
            for (const { constraint, run } of cases) {
                await run(tx);
                await expectViolation({ tx, code: UNIQUE, constraint, run });
            }
        });
    });

    it('lets two units share date, provider and export once the old keys are gone', async () => {
        await withTestTransaction(async (tx) => {
            await dropLegacyUnitUniques({ db: tx });
            const { ids, unitA, unitB } = await seedComplex(tx);
            for (const unitId of [unitA, unitB]) {
                await tx.insert(accommodationOccupancy).values({ ...occupancyValues(ids), unitId });
                await tx.insert(accommodationCalendarSync).values({ ...syncValues(ids), unitId });
                await tx
                    .insert(accommodationCalendarExport)
                    .values({ ...exportValues(ids), unitId });
            }
            await expectViolation({
                tx,
                code: UNIQUE,
                constraint: 'accommodationOccupancy_accommodationId_unitId_date_source_uq',
                run: (sp) =>
                    sp
                        .insert(accommodationOccupancy)
                        .values({ ...occupancyValues(ids), unitId: unitB })
            });
        });
    });

    it('rejects one active feed on two units, and ignores an inactive connection', async () => {
        await withTestTransaction(async (tx) => {
            await dropLegacyUnitUniques({ db: tx });
            const { ids, unitA, unitB } = await seedComplex(tx);
            const feed = { ...syncValues(ids), feedDigest: 'a'.repeat(64) };
            const [first] = await tx
                .insert(accommodationCalendarSync)
                .values({ ...feed, unitId: unitA })
                .returning();
            const connectB = (db: DrizzleClient) =>
                db.insert(accommodationCalendarSync).values({ ...feed, unitId: unitB });
            await expectViolation({
                tx,
                code: UNIQUE,
                constraint: 'accommodationCalendarSync_accommodationId_feedDigest_uq',
                run: connectB
            });

            await tx
                .update(accommodationCalendarSync)
                .set({ isActive: false })
                .where(eq(accommodationCalendarSync.id, first?.id as string));
            await connectB(tx);
            expect(
                await tx.$count(
                    accommodationCalendarSync,
                    inArray(accommodationCalendarSync.unitId, [unitA, unitB])
                )
            ).toBe(2);
        });
    });

    it('leaves the old keys in place outside those transactions', async () => {
        const { rows } = await getTestDb().execute<{ indexname: string }>(
            sql`SELECT indexname FROM pg_indexes WHERE indexname IN (${sql.join(
                LEGACY_UNIT_UNIQUES.map((name) => sql`${name}`),
                sql`, `
            )})`
        );
        expect(rows.map((row) => row.indexname).sort()).toEqual([...LEGACY_UNIT_UNIQUES].sort());
    });
});
