/**
 * Turns the listing that stays into a complex or hotel (HOS-55, U13.8): its family, its groups and
 * units, and then its own photos, amenities and calendar. Its id, its address, its export link and
 * the ids of the events already published do not change.
 *
 * @module services/accommodation-conversion/convert-target-listing
 */
import {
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
import { placePhotosOf } from './steps/move-media';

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
    await placePhotosOf({ ctx, listingIds: [target.id] });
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
