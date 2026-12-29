/**
 * Turns the listing that stays into a complex or hotel (HOS-55, U13.8): its family, its groups and
 * units, and then its own photos, amenities and calendar. Its id, its address, its export link and
 * the ids of the events already published do not change.
 *
 * @module services/accommodation-conversion/convert-target-listing
 */
import {
    accommodationMedia,
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    and,
    eq,
    inArray,
    rAccommodationAmenity,
    rAccommodationFeature,
    rAccommodationUnitGroupAmenity
} from '@repo/db';
import {
    assertNoRepeatedCalendar,
    moveCalendarToUnit
} from '../accommodation-unit/family-first-group';
import { type ApplyConversionContext, checkedConversion } from './apply-conversion-types';
import { effectivePlanGroups } from './conversion-impediments';

/** The listing that stays, as it was read. */
function targetOf(ctx: ApplyConversionContext) {
    const { source, plan } = checkedConversion(ctx);
    const target = source.listings.find(({ id }) => id === source.targetId);
    if (!target) throw new Error('The target is not among the listings of the conversion');
    return { target, source, plan };
}

/**
 * Changes the family and creates the groups and units of the plan, with its ids. The family goes
 * first: until then the database refuses any unit.
 *
 * Every unit starts as a draft: publishing them is another step, which keeps the first publication
 * written here.
 *
 * @param ctx - The context of the application
 */
export async function createPlannedUnits(ctx: ApplyConversionContext): Promise<void> {
    const { tx, actor, counts } = ctx;
    const { target, source, plan } = targetOf(ctx);
    const { id: accommodationId } = target;
    const audit = { createdById: actor.id, updatedById: actor.id };
    await tx
        .update(accommodations)
        .set({
            family: plan.family,
            type: plan.type,
            unitNoun: plan.unitNoun,
            updatedAt: ctx.clock.now(),
            updatedById: actor.id
        })
        .where(eq(accommodations.id, accommodationId));
    await tx.insert(accommodationUnitGroups).values(
        effectivePlanGroups(plan).map(({ sourceListingId: _source, ...group }, sortOrder) => ({
            ...group,
            ...audit,
            accommodationId,
            sortOrder
        }))
    );
    await tx.insert(accommodationUnits).values(
        plan.units.map(({ id, groupId, name, sourceListingId }, sortOrder) => ({
            ...audit,
            id,
            accommodationId,
            unitGroupId: groupId,
            name,
            sortOrder,
            firstPublishedAt:
                source.listings.find((listing) => listing.id === sourceListingId)
                    ?.firstPublishedAt ?? null
        }))
    );
    counts.groups = plan.groups.length;
    counts.units = plan.units.length;
}

/**
 * Leaves each photo of the listing where the plan says. The database takes neither two covers, nor
 * an archived one, nor one in a group: the old cover goes first and the chosen one last.
 */
async function placePhotos(ctx: ApplyConversionContext): Promise<void> {
    const { tx, counts } = ctx;
    const { target, plan } = targetOf(ctx);
    const at = ctx.clock.now();
    const ofTarget = eq(accommodationMedia.accommodationId, target.id);
    const change = (id: string, values: Partial<typeof accommodationMedia.$inferInsert>) =>
        tx
            .update(accommodationMedia)
            .set({ ...values, updatedAt: at })
            .where(and(ofTarget, eq(accommodationMedia.id, id)));

    for (const { id, isFeatured } of target.photos) {
        if (isFeatured && id !== plan.coverPhotoId) await change(id, { isFeatured: false });
    }
    // Each gallery keeps the order the photos had, without holes.
    const places = new Map(plan.photos.map((photo) => [photo.photoId as string, photo]));
    const nextIn = new Map<string, number>();
    let moved = 0;
    for (const photo of [...target.photos].sort((a, b) => a.sortOrder - b.sortOrder)) {
        const place = places.get(photo.id);
        if (!place) throw new Error(`The plan has no place for the photo ${photo.id}`);
        if (place.destination === 'ARCHIVED') {
            if (photo.state === 'archived') continue;
            await change(photo.id, { state: 'archived', archivedAt: at });
            moved++;
            continue;
        }
        const unitGroupId = place.destination === 'GROUP' ? place.groupId : null;
        const sortOrder = nextIn.get(unitGroupId ?? '') ?? 0;
        nextIn.set(unitGroupId ?? '', sortOrder + 1);
        if (unitGroupId !== null) moved++;
        if (unitGroupId !== null || sortOrder !== photo.sortOrder) {
            await change(photo.id, { unitGroupId, sortOrder });
        }
    }
    const cover = target.photos.find(({ id }) => id === plan.coverPhotoId);
    if (cover && !cover.isFeatured) await change(cover.id, { isFeatured: true });
    counts.photos = moved;
}

/** Gives each group the amenities the plan leaves in its units. One is never in both places. */
async function placeAmenities(ctx: ApplyConversionContext): Promise<void> {
    const { tx, counts } = ctx;
    const { target, plan } = targetOf(ctx);
    const own = new Set(target.amenityIds);
    const ofUnits = plan.amenities.flatMap((amenity) =>
        amenity.scope === 'UNIT' && own.has(amenity.amenityId) ? [amenity] : []
    );
    counts.amenities = ofUnits.length;
    if (ofUnits.length === 0) return;
    await tx.delete(rAccommodationAmenity).where(
        and(
            eq(rAccommodationAmenity.accommodationId, target.id),
            inArray(
                rAccommodationAmenity.amenityId,
                ofUnits.map(({ amenityId }) => amenityId)
            )
        )
    );
    await tx
        .insert(rAccommodationUnitGroupAmenity)
        .values(
            ofUnits.flatMap(({ amenityId, groupIds }) =>
                [...new Set(groupIds)].map((unitGroupId) => ({ unitGroupId, amenityId }))
            )
        );
}

/** Adds the features the admin chose. The ones the listing has stay. */
async function addFeatures(ctx: ApplyConversionContext): Promise<void> {
    const { target, plan } = targetOf(ctx);
    const own = new Set<string>(target.featureIds);
    const added = plan.addedFeatureIds.filter((id) => !own.has(id));
    ctx.counts.features = added.length;
    if (added.length === 0) return;
    await ctx.tx
        .insert(rAccommodationFeature)
        .values(added.map((featureId) => ({ accommodationId: target.id, featureId })));
}

/**
 * Distributes what the listing that stays already had: photos, amenities, features, and the
 * calendar, which goes to its unit. The units exist already.
 *
 * @param ctx - The context of the application
 * @throws {ServiceError} `CALENDAR_ALREADY_CONNECTED` when a unit could not have its calendar
 */
export async function placeTargetData(ctx: ApplyConversionContext): Promise<void> {
    const { tx, conversion } = ctx;
    const { target, plan } = targetOf(ctx);
    await placePhotos(ctx);
    await placeAmenities(ctx);
    await addFeatures(ctx);
    const unit = plan.units.find(({ sourceListingId }) => sourceListingId === target.id);
    if (!unit) throw new Error('The plan has no unit for the listing that stays');
    await assertNoRepeatedCalendar({
        accommodationId: target.id,
        listingName: target.name,
        tx
    });
    await moveCalendarToUnit({
        accommodationId: target.id,
        ownerId: conversion.ownerId,
        unitId: unit.id,
        tx
    });
}
