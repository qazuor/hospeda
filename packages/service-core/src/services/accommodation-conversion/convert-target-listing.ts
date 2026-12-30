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
import { existingTargetOf } from './conversion-source-reader';
import { addUnitsToExisting } from './merge-into-existing';
import { placePhotosOf } from './steps/move-media';

/** The listing that stays, as it was read. */
function targetOf(ctx: ApplyConversionContext) {
    const { source, plan } = checkedConversion(ctx);
    const target = source.listings.find(({ id }) => id === source.targetId);
    if (!target) throw new Error('The target is not among the listings of the conversion');
    return { target, source, plan };
}

/** The columns each text of the plan stands for: what was written, and its translations. */
const TEXT_COLUMNS = {
    name: ['name'],
    summary: ['summary'],
    description: ['description', 'richDescription']
} as const;

/**
 * The texts the plan takes from an origin, with their translations and what is known of these. The
 * address of the listing does not follow its name.
 */
async function readChosenTexts(
    ctx: ApplyConversionContext
): Promise<Partial<typeof accommodations.$inferInsert>> {
    const { target, plan } = targetOf(ctx);
    const chosen = (Object.keys(TEXT_COLUMNS) as (keyof typeof TEXT_COLUMNS)[]).filter(
        (key) => plan.texts[key] !== target.id
    );
    if (chosen.length === 0) return {};
    const rows = await ctx.tx
        .select({
            id: accommodations.id,
            name: accommodations.name,
            nameI18n: accommodations.nameI18n,
            summary: accommodations.summary,
            summaryI18n: accommodations.summaryI18n,
            description: accommodations.description,
            descriptionI18n: accommodations.descriptionI18n,
            richDescription: accommodations.richDescription,
            richDescriptionI18n: accommodations.richDescriptionI18n,
            translationMeta: accommodations.translationMeta
        })
        .from(accommodations)
        .where(inArray(accommodations.id, [target.id, ...Object.values(plan.texts)]));
    const translationMeta = { ...rows.find(({ id }) => id === target.id)?.translationMeta };
    const texts: Record<string, unknown> = {};
    for (const key of chosen) {
        const origin = rows.find(({ id }) => id === plan.texts[key]);
        if (!origin) throw new Error('A text of the plan comes from an unknown listing');
        for (const column of TEXT_COLUMNS[key]) {
            texts[column] = origin[column];
            texts[`${column}I18n`] = origin[`${column}I18n`];
            const meta = origin.translationMeta?.[column];
            if (meta) translationMeta[column] = meta;
            else delete translationMeta[column];
        }
    }
    return { ...texts, translationMeta };
}

/**
 * Changes the family and creates the groups and units of the plan, with its ids. The family goes
 * first: until then the database refuses any unit.
 *
 * Every unit starts as a draft: publishing them is another step, which keeps the first publication
 * written here.
 *
 * A listing that already is a complex or hotel is not converted: the origins are added to it.
 *
 * @param ctx - The context of the application
 */
export async function createPlannedUnits(ctx: ApplyConversionContext): Promise<void> {
    const { tx, actor, counts } = ctx;
    const { target, source, plan } = targetOf(ctx);
    if (existingTargetOf(source)) return addUnitsToExisting({ ctx, target });
    const { id: accommodationId } = target;
    const audit = { createdById: actor.id, updatedById: actor.id };
    const texts = await readChosenTexts(ctx);
    await tx
        .update(accommodations)
        .set({
            family: plan.family,
            type: plan.type,
            unitNoun: plan.unitNoun,
            // A column that is not chosen is undefined here, and keeps what it has.
            name: texts.name,
            nameI18n: texts.nameI18n,
            summary: texts.summary,
            summaryI18n: texts.summaryI18n,
            description: texts.description,
            descriptionI18n: texts.descriptionI18n,
            richDescription: texts.richDescription,
            richDescriptionI18n: texts.richDescriptionI18n,
            translationMeta: texts.translationMeta,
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
 * calendar, which goes to its unit. The units exist already. One that already was a complex or hotel
 * keeps everything where it is.
 *
 * @param ctx - The context of the application
 * @throws {ServiceError} `CALENDAR_ALREADY_CONNECTED` when a unit could not have its calendar
 */
export async function placeTargetData(ctx: ApplyConversionContext): Promise<void> {
    const { tx, conversion } = ctx;
    const { target, source, plan } = targetOf(ctx);
    if (existingTargetOf(source)) return;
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
