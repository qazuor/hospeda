/**
 * HOS-55 U13.8 — applying a conversion, against PostgreSQL: who may, what stops it, what a refusal
 * leaves. The publication ports of the API are not here, so the
 * conversion of a published listing is covered in
 * `apps/api/test/integration/listing-publication/apply-conversion.integration.test.ts`.
 */
import {
    amenities,
    eq,
    features,
    inArray,
    rAccommodationAmenity,
    rAccommodationFeature,
    rAccommodationUnitGroupAmenity
} from '@repo/db';
import {
    type AccommodationConversionStatus,
    PublicationStatusEnum,
    ServiceErrorCode
} from '@repo/schemas';
import type { PublicationTransaction } from '@repo/verticals';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import {
    type ApplyConversionContext,
    applyConversion,
    readConversionSource
} from '../../../src/services/accommodation-conversion';
import { buildConversionSnapshot } from '../../../src/services/accommodation-conversion/conversion-snapshot';
import {
    createPlannedUnits,
    placeTargetData
} from '../../../src/services/accommodation-conversion/convert-target-listing';
import {
    mergeInput,
    ownerActor,
    planFor,
    readConversion,
    seedListings,
    seedStaff,
    setStatus,
    staffActor
} from './accommodation-conversion.helpers';
import {
    addPhotos,
    arrange,
    cleanConversions,
    expectRefused,
    NOW,
    portsWith,
    service,
    setListing
} from './apply-conversion.helpers';
import { closeServiceTestPool, getServiceTestDb, withServiceTestTransaction } from './helpers';

const { DRAFT, PUBLISHED, UNPUBLISHED_BY_BILLING, MODERATED } = PublicationStatusEnum;

afterEach(cleanConversions);
afterAll(closeServiceTestPool);

describe('who applies a conversion', () => {
    it('only somebody with the permission; a stranger never learns it exists', async () => {
        const world = await arrange();
        await expectRefused(
            world,
            { code: ServiceErrorCode.FORBIDDEN },
            { actor: ownerActor(world.ownerId) }
        );
        await expectRefused(
            world,
            { code: ServiceErrorCode.NOT_FOUND },
            { actor: ownerActor(crypto.randomUUID()) }
        );
        await expect(
            applyConversion({ actor: world.admin, conversionId: crypto.randomUUID() }, portsWith(5))
        ).rejects.toMatchObject({ code: ServiceErrorCode.NOT_FOUND });
    });
});

describe('what stops the application', () => {
    it('CONVERSION_NOT_ACCEPTED from every other status (AC-18.2)', async () => {
        const world = await arrange();
        const statuses: AccommodationConversionStatus[] = [
            'REQUESTED',
            'PREPARED',
            'SENT',
            'DECLINED',
            'CANCELLED'
        ];
        for (const status of statuses) {
            await setStatus(getServiceTestDb(), world.conversionId, status);
            await expectRefused(world, {
                code: ServiceErrorCode.CONVERSION_NOT_ACCEPTED,
                reason: 'CONVERSION_NOT_ACCEPTED'
            });
        }
    });

    it.each([
        ['a value the plan uses changes', (id: string) => setListing(id, { summary: 'Otro' })],
        [
            'the change is an impediment too',
            (id: string) => setListing(id, { price: { price: 1000, currency: 'USD' } as never })
        ],
        ['a photo the plan does not place arrives', (id: string) => addPhotos(id, 1, false)]
    ])('CONVERSION_STALE when %s, and it waits to be prepared (AC-18.3)', async (_name, change) => {
        const world = await arrange();
        await change(world.targetId);
        const before = await world.read();

        await expect(world.apply()).rejects.toMatchObject({
            code: ServiceErrorCode.CONVERSION_STALE,
            reason: 'CONVERSION_STALE'
        });

        const after = await world.read();
        expect(after.conversion).toMatchObject({
            status: 'PREPARED',
            acceptedAt: null,
            acceptedById: null,
            appliedAt: null,
            snapshot: null
        });
        expect({ listings: after.listings, units: after.units }).toEqual({
            listings: before.listings,
            units: []
        });
        await expect(world.apply()).rejects.toMatchObject({
            code: ServiceErrorCode.CONVERSION_NOT_ACCEPTED
        });
    });

    it.each([
        PUBLISHED,
        UNPUBLISHED_BY_BILLING
    ])('CONVERSION_PLAN_REQUIRED for a %s listing without a cap (AC-18.4)', async (status) => {
        const world = await arrange({ status });
        await expectRefused(
            world,
            {
                code: ServiceErrorCode.CONVERSION_PLAN_REQUIRED,
                reason: 'CONVERSION_PLAN_REQUIRED'
            },
            { cap: 0 }
        );
    });

    it('refuses a moderated listing and keeps the acceptance for when that is undone', async () => {
        const world = await arrange();
        await setListing(world.targetId, { publicationStatus: MODERATED });
        await expectRefused(world, {
            code: ServiceErrorCode.CONVERSION_SOURCES_INVALID,
            details: { reason: 'MODERATED' }
        });

        await setListing(world.targetId, { publicationStatus: DRAFT });
        expect(await world.apply()).toMatchObject({ status: 'APPLIED' });
    });

    it('does not apply a merge halfway while its steps do not exist', async () => {
        await expectRefused(await arrange({ kind: 'MERGE' }), {
            code: ServiceErrorCode.NOT_IMPLEMENTED
        });
    });
});

describe('a draft', () => {
    it('is converted without a plan, once, and its unit stays a draft', async () => {
        const world = await arrange();
        const before = (await world.read()).listings[0];

        expect(await world.apply({ cap: 0 })).toMatchObject({
            status: 'APPLIED',
            appliedAt: NOW,
            appliedById: world.admin.id
        });

        const { listings, units } = await world.read();
        expect(listings[0]).toMatchObject({
            id: before?.id,
            slug: before?.slug,
            family: 'COMPLEX',
            publicationStatus: DRAFT
        });
        expect(units).toMatchObject([{ status: 'DRAFT', firstPublishedAt: null }]);
        await expectRefused(world, {
            code: ServiceErrorCode.CONVERSION_ALREADY_APPLIED,
            reason: 'CONVERSION_ALREADY_APPLIED'
        });
    });
});

describe('what the plan distributes of the listing that stays', () => {
    it('adds the chosen features, and moves its own unit amenities to every group', () =>
        withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedListings(tx, 2, { publicationStatus: DRAFT });
            const [targetId, sourceId] = listingIds as [string, string];
            const adminId = await seedStaff(tx);
            const declared = {
                isOptional: true,
                additionalCost: { price: 500, currency: 'ARS' } as never,
                additionalCostPercent: 10,
                scope: 'shared' as never,
                availability: 'seasonal' as never
            };
            const slug = () => `x-${crypto.randomUUID().slice(0, 8)}`;
            const [kept, added, left] = await tx
                .insert(features)
                .values([1, 2, 3].map(() => ({ slug: slug(), category: 'LOCATION' })) as never)
                .returning();
            const [ofUnits, ofAll] = await tx
                .insert(amenities)
                .values([
                    { slug: slug(), type: 'CLIMATE_CONTROL' },
                    { slug: slug(), type: 'CLIMATE_CONTROL' }
                ] as never)
                .returning();
            await tx.insert(rAccommodationFeature).values([
                { accommodationId: targetId, featureId: kept!.id },
                { accommodationId: sourceId, featureId: added!.id },
                { accommodationId: sourceId, featureId: left!.id }
            ]);
            await tx.insert(rAccommodationAmenity).values(
                [ofUnits, ofAll].map((amenity) => ({
                    accommodationId: targetId,
                    amenityId: amenity!.id,
                    ...declared
                }))
            );
            const { conversion } = await service.requestConversion(
                { actor: staffActor(adminId), input: mergeInput(targetId, [sourceId]) },
                tx
            );
            const plan = await planFor(tx, conversion.id);
            const groupIds = plan.groups.map(({ id }) => id);
            const ctx: ApplyConversionContext = {
                tx,
                publication: {} as PublicationTransaction,
                actor: staffActor(adminId),
                conversion: await readConversion(tx, conversion.id),
                clock: { now: () => NOW },
                counts: {},
                checked: {
                    source: await readConversionSource({
                        conversion: { id: conversion.id, ownerId, targetAccommodationId: targetId },
                        tx
                    }),
                    plan: {
                        ...plan,
                        addedFeatureIds: [added!.id, kept!.id] as never,
                        amenities: [
                            { scope: 'UNIT', amenityId: ofUnits!.id as never, groupIds },
                            { scope: 'ALL', amenityId: ofAll!.id as never }
                        ]
                    }
                }
            };

            // The amenity of the units loses what was declared of it: only the copy keeps it.
            const { listings: copied } = await buildConversionSnapshot({
                checked: ctx.checked!,
                tx
            });
            expect(copied.find(({ id }) => id === targetId)).toMatchObject({
                amenities: [ofUnits!.id, ofAll!.id]
                    .sort()
                    .map((amenityId) => ({ amenityId, ...declared }))
            });

            await createPlannedUnits(ctx);
            await placeTargetData(ctx);

            const ofTarget = await tx
                .select({ id: rAccommodationFeature.featureId })
                .from(rAccommodationFeature)
                .where(eq(rAccommodationFeature.accommodationId, targetId));
            expect(ofTarget.map(({ id }) => id).sort()).toEqual([kept!.id, added!.id].sort());
            const whole = await tx
                .select({ id: rAccommodationAmenity.amenityId })
                .from(rAccommodationAmenity)
                .where(eq(rAccommodationAmenity.accommodationId, targetId));
            expect(whole).toEqual([{ id: ofAll!.id }]);
            const inGroups = await tx
                .select()
                .from(rAccommodationUnitGroupAmenity)
                .where(inArray(rAccommodationUnitGroupAmenity.unitGroupId, groupIds));
            expect(inGroups.map(({ unitGroupId }) => unitGroupId).sort()).toEqual(
                [...groupIds].sort()
            );
            expect(new Set(inGroups.map(({ amenityId }) => amenityId))).toEqual(
                new Set([ofUnits!.id])
            );
        }));
});
