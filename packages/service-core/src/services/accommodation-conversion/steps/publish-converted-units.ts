/**
 * Publishes the new units of the listings their owner had published, up to the cap (HOS-55,
 * U13.12), inside the publication lock the application holds.
 *
 * @module services/accommodation-conversion/steps/publish-converted-units
 */
import { PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { applyUnitCoverage, writeUnitVisibility } from '@repo/verticals';
import { type ApplyConversionContext, checkedConversion } from '../apply-conversion-types';
import { isPublishedByOwner } from '../conversion-source-reader';
import { settleConversionUnits } from '../settle-units';

const vertical = VerticalEnum.ACCOMMODATION;

/**
 * Gives each new unit the status {@link settleConversionUnits} decides, the one the preview
 * announced. The cap is read here, inside the lock, with the places every other listing of the owner
 * uses: none of them is hidden to make room, and no unit the listing already had changes.
 *
 * The listing ends as its units leave it: hidden until the plan covers one, or shown again when
 * one of the new ones got a place.
 *
 * @param ctx - The context of the application
 */
export async function publishConvertedUnits(ctx: ApplyConversionContext): Promise<void> {
    const { publication, clock, conversion } = ctx;
    const { source, plan } = checkedConversion(ctx);
    const { ownerId } = conversion;
    const target = source.listings.find(({ id }) => id === source.targetId);
    if (!target || !isPublishedByOwner(target)) return;
    const listing = await publication.readListing({ vertical, listingId: target.id });
    if (!listing) throw new Error('The listing that stays was not found');

    const { family } = plan;
    const { statusOf } = settleConversionUnits({
        source,
        plan,
        maxUnits: await publication.readUnitLimit({ userId: ownerId, family }),
        unitsInUse: await publication.countPublishedUnits({
            ownerId,
            family,
            exceptListingId: target.id
        })
    });
    const planned = new Set<string>(plan.units.map(({ id }) => id));
    const units = await publication.lockUnits({ listingId: target.id });
    const newIn = (status: 'PUBLISHED' | 'STORED') =>
        units.filter(({ id }) => planned.has(id) && statusOf(id) === status);
    const published = newIn('PUBLISHED');
    const isVisible = target.publicationStatus === PublicationStatusEnum.PUBLISHED;
    // In a hidden listing they wait as stored: they are published once the listing is shown.
    await writeUnitVisibility({
        tx: publication,
        clock,
        listingId: target.id,
        publish: isVisible ? published : [],
        hide: [],
        store: isVisible ? newIn('STORED') : [...published, ...newIn('STORED')]
    });
    if (!isVisible && published.length === 0) return;

    const keepUnitIds = new Set(
        [...units.filter(({ status }) => status === 'PUBLISHED'), ...published].map(({ id }) => id)
    );
    await applyUnitCoverage({
        tx: publication,
        clock,
        vertical,
        listings: [listing],
        slots: keepUnitIds.size,
        keepUnitIds,
        correlationId: conversion.id
    });
}
