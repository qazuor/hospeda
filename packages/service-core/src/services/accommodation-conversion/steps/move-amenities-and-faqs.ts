/**
 * The amenities and the questions of the origins of a merge (HOS-55, U13.9). What the listing that
 * stays already had is placed by `convert-target-listing`.
 *
 * @module services/accommodation-conversion/steps/move-amenities-and-faqs
 */
import {
    accommodationFaqs,
    and,
    asc,
    eq,
    inArray,
    isNull,
    rAccommodationAmenity,
    rAccommodationUnitGroupAmenity
} from '@repo/db';
import { type ApplyConversionContext, checkedConversion } from '../apply-conversion-types';

/** The origins, in the order of their units in the plan. */
function originIdsOf(ctx: ApplyConversionContext): readonly string[] {
    const { source, plan } = checkedConversion(ctx);
    return plan.units.flatMap(({ sourceListingId }) =>
        sourceListingId === null || sourceListingId === source.targetId ? [] : [sourceListingId]
    );
}

/**
 * Adds the amenities only the origins had. They are new rows: the ones of an origin stay with it.
 * One of the whole place keeps what the first origin that charges for it declared, or the first one
 * that has it, so an extra charge is never lost on the way.
 */
async function addAmenities(
    ctx: ApplyConversionContext,
    originIds: readonly string[]
): Promise<void> {
    const { tx, counts } = ctx;
    const { source, plan } = checkedConversion(ctx);
    const own = new Set(source.listings.find(({ id }) => id === source.targetId)?.amenityIds);
    const missing = plan.amenities.filter(({ amenityId }) => !own.has(amenityId));
    const ofAll = missing.flatMap(({ scope, amenityId }) => (scope === 'ALL' ? [amenityId] : []));
    const ofUnits = missing.flatMap((amenity) => (amenity.scope === 'UNIT' ? [amenity] : []));
    if (ofAll.length > 0) {
        const declared = await tx
            .select()
            .from(rAccommodationAmenity)
            .where(
                and(
                    inArray(rAccommodationAmenity.accommodationId, [...originIds]),
                    inArray(rAccommodationAmenity.amenityId, ofAll)
                )
            );
        const values = ofAll.flatMap((amenityId) => {
            const rows = originIds.flatMap((id) =>
                declared.filter((row) => row.accommodationId === id && row.amenityId === amenityId)
            );
            const first =
                rows.find((row) => row.additionalCost?.price || row.additionalCostPercent) ??
                rows[0];
            return first ? [{ ...first, accommodationId: source.targetId }] : [];
        });
        if (values.length > 0) await tx.insert(rAccommodationAmenity).values(values);
    }
    if (ofUnits.length > 0) {
        await tx
            .insert(rAccommodationUnitGroupAmenity)
            .values(
                ofUnits.flatMap(({ amenityId, groupIds }) =>
                    [...new Set(groupIds)].map((unitGroupId) => ({ unitGroupId, amenityId }))
                )
            );
    }
    counts.amenities = (counts.amenities ?? 0) + missing.length;
}

/** Two questions are the same whatever their case and their extra spaces. */
const comparable = (question: string): string =>
    question.trim().replaceAll(/\s+/g, ' ').toLowerCase();

/** Passes each question the listing that stays does not have, after its own. */
async function moveFaqs(ctx: ApplyConversionContext, originIds: readonly string[]): Promise<void> {
    const { tx, actor, counts } = ctx;
    const { targetId } = checkedConversion(ctx).source;
    const faqs = await tx
        .select({
            id: accommodationFaqs.id,
            listingId: accommodationFaqs.accommodationId,
            question: accommodationFaqs.question,
            displayOrder: accommodationFaqs.displayOrder
        })
        .from(accommodationFaqs)
        .where(
            and(
                inArray(accommodationFaqs.accommodationId, [targetId, ...originIds]),
                isNull(accommodationFaqs.deletedAt)
            )
        )
        // PostgreSQL leaves the ones without an order for the end.
        .orderBy(
            asc(accommodationFaqs.displayOrder),
            asc(accommodationFaqs.createdAt),
            asc(accommodationFaqs.id)
        );
    const own = faqs.filter(({ listingId }) => listingId === targetId);
    const asked = new Set(own.map(({ question }) => comparable(question)));
    let next = Math.max(-1, ...own.map(({ displayOrder }) => displayOrder ?? -1)) + 1;
    let moved = 0;
    for (const { id, question } of originIds.flatMap((originId) =>
        faqs.filter(({ listingId }) => listingId === originId)
    )) {
        if (asked.has(comparable(question))) continue;
        asked.add(comparable(question));
        await tx
            .update(accommodationFaqs)
            .set({
                accommodationId: targetId,
                displayOrder: next++,
                updatedAt: ctx.clock.now(),
                updatedById: actor.id
            })
            .where(eq(accommodationFaqs.id, id));
        moved++;
    }
    counts.faqs = moved;
}

/**
 * Passes the amenities and the questions of the origins to the listing that stays.
 *
 * @param ctx - The context of the application
 */
export async function moveAmenitiesAndFaqs(ctx: ApplyConversionContext): Promise<void> {
    const originIds = originIdsOf(ctx);
    if (originIds.length === 0) return;
    await addAmenities(ctx, originIds);
    await moveFaqs(ctx, originIds);
}
