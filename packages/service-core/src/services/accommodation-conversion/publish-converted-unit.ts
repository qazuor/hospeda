/**
 * Publishes the unit of a listing its owner had published (HOS-55, U13.8), inside the publication
 * lock the application holds.
 *
 * @module services/accommodation-conversion/publish-converted-unit
 */
import { PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { applyUnitCoverage, readUnitSlots, writeUnitVisibility } from '@repo/verticals';
import { type ApplyConversionContext, checkedConversion } from './apply-conversion-types';
import { isPublishedByOwner } from './conversion-source-reader';

const vertical = VerticalEnum.ACCOMMODATION;

/**
 * Gives the unit of the listing that stays the status the preview announced. It enters as visible
 * or as stored, by what the listing is today, and the cap decides with the places the owner's other
 * listings leave: none of them is hidden to make room. When it does not fit it is stored, and the
 * listing is hidden until the plan covers it. The unit of a draft stays a draft.
 *
 * @param ctx - The context of the application
 */
export async function publishConvertedUnit(ctx: ApplyConversionContext): Promise<void> {
    const { publication, clock, conversion } = ctx;
    const { source, plan } = checkedConversion(ctx);
    const target = source.listings.find(({ id }) => id === source.targetId);
    if (!target || !isPublishedByOwner(target)) return;
    const listing = await publication.readListing({ vertical, listingId: target.id });
    if (!listing) throw new Error('The listing that stays was not found');

    const planned = plan.units.find(({ sourceListingId }) => sourceListingId === target.id);
    const units = (await publication.lockUnits({ listingId: target.id })).filter(
        ({ id }) => id === planned?.id
    );
    const isVisible = target.publicationStatus === PublicationStatusEnum.PUBLISHED;
    await writeUnitVisibility({
        tx: publication,
        clock,
        listingId: target.id,
        publish: isVisible ? units : [],
        hide: [],
        store: isVisible ? [] : units
    });
    await applyUnitCoverage({
        tx: publication,
        clock,
        vertical,
        listings: [listing],
        slots: await readUnitSlots({
            tx: publication,
            userId: conversion.ownerId,
            family: plan.family,
            exceptListingId: target.id
        }),
        correlationId: conversion.id
    });
}
