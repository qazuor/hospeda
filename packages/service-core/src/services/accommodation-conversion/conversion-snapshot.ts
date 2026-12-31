/**
 * The copy of what a conversion is about to change (HOS-55, U13.8, docs/06 section 9). With it the
 * team can undo one by hand.
 *
 * It names every column it copies. Messages, credentials, tokens, calendar addresses and what a
 * guest wrote are moved and never copied: of those there are only ids.
 *
 * @module services/accommodation-conversion/conversion-snapshot
 */
import {
    accommodationFaqs,
    accommodations,
    and,
    asc,
    type DrizzleClient,
    inArray,
    isNull,
    rAccommodationAmenity,
    rAccommodationFeature
} from '@repo/db';
import { type CalendarRowIds, readCalendarRowIds } from '../accommodation-unit/family-first-group';
import type { CheckedConversion } from './apply-conversion-types';
import { existingTargetOf } from './conversion-source-reader';
import { type MovedAlerts, readMovedAlerts } from './steps/move-alerts';
import { type MovedConversation, readMovedConversations } from './steps/move-conversations';
import { type MovedRelatedRecords, readMovedRelatedRecords } from './steps/move-related-records';
import { type MovedReview, readMovedReviews } from './steps/move-reviews';
import { type EndedSourceRecords, readEndedSourceRecords } from './steps/retire-sources';

/** The columns of the listing that are copied. A function: `@repo/db` is only read on use. */
const listingColumns = () => ({
    id: accommodations.id,
    ownerId: accommodations.ownerId,
    slug: accommodations.slug,
    name: accommodations.name,
    summary: accommodations.summary,
    description: accommodations.description,
    richDescription: accommodations.richDescription,
    nameI18n: accommodations.nameI18n,
    summaryI18n: accommodations.summaryI18n,
    descriptionI18n: accommodations.descriptionI18n,
    richDescriptionI18n: accommodations.richDescriptionI18n,
    type: accommodations.type,
    family: accommodations.family,
    unitNoun: accommodations.unitNoun,
    plannedUnitCount: accommodations.plannedUnitCount,
    publicationStatus: accommodations.publicationStatus,
    price: accommodations.price,
    extraInfo: accommodations.extraInfo,
    policies: accommodations.policies,
    location: accommodations.location,
    destinationId: accommodations.destinationId,
    contactInfo: accommodations.contactInfo,
    socialNetworks: accommodations.socialNetworks,
    videos: accommodations.videos,
    seo: accommodations.seo,
    translationMeta: accommodations.translationMeta
});

/** Where the calendar of a listing goes. */
interface MovedCalendar extends CalendarRowIds {
    readonly listingId: string;
    readonly unitId: string | null;
}

/** What is stored in `snapshot`. */
export interface ConversionSnapshot extends Record<string, unknown> {
    readonly version: 1;
    readonly listings: readonly Record<string, unknown>[];
    readonly moved: {
        readonly photos: CheckedConversion['plan']['photos'];
        readonly calendars: readonly MovedCalendar[];
        /** The order each question had. Only a merge moves questions, so only it has them. */
        readonly faqs?: readonly { readonly id: string; readonly displayOrder: number | null }[];
        /** Only of a merge. The links to a joined inquiry are followed with `conversations`. */
        readonly reviews?: readonly MovedReview[];
        readonly conversations?: readonly MovedConversation[];
        readonly related?: MovedRelatedRecords & MovedAlerts;
    };
    /** Only of a merge: what ends with the origins. */
    readonly ended?: EndedSourceRecords;
    /**
     * Only of a merge: the features of the origins that the listing that stays does not have and the
     * plan does not add. The preview announced them.
     */
    readonly lostFeatures?: readonly { readonly listingId: string; readonly featureId: string }[];
}

/**
 * Builds the copy of the listings of a conversion, before anything changes.
 *
 * @param input.checked - The listings and the plan, read under the locks
 * @param input.tx - The transaction of the application
 */
export async function buildConversionSnapshot({
    checked,
    tx
}: {
    readonly checked: CheckedConversion;
    readonly tx: DrizzleClient;
}): Promise<ConversionSnapshot> {
    const { source, plan } = checked;
    const ids = source.listings.map(({ id }) => id);
    const rows = await tx
        .select(listingColumns())
        .from(accommodations)
        .where(inArray(accommodations.id, ids))
        .orderBy(asc(accommodations.id));
    const amenities = await tx
        .select({
            accommodationId: rAccommodationAmenity.accommodationId,
            amenityId: rAccommodationAmenity.amenityId,
            isOptional: rAccommodationAmenity.isOptional,
            additionalCost: rAccommodationAmenity.additionalCost,
            additionalCostPercent: rAccommodationAmenity.additionalCostPercent,
            scope: rAccommodationAmenity.scope,
            availability: rAccommodationAmenity.availability
        })
        .from(rAccommodationAmenity)
        .where(inArray(rAccommodationAmenity.accommodationId, ids))
        .orderBy(asc(rAccommodationAmenity.amenityId));
    const features = await tx
        .select({
            accommodationId: rAccommodationFeature.accommodationId,
            featureId: rAccommodationFeature.featureId
        })
        .from(rAccommodationFeature)
        .where(inArray(rAccommodationFeature.accommodationId, ids))
        .orderBy(asc(rAccommodationFeature.featureId));

    const calendars: MovedCalendar[] = [];
    const existingTargetId = existingTargetOf(source)?.id;
    for (const { id: listingId } of rows) {
        // The calendars of a complex or hotel are of its units already, and do not move.
        if (listingId === existingTargetId) continue;
        calendars.push({
            listingId,
            unitId:
                plan.units.find(({ sourceListingId }) => sourceListingId === listingId)?.id ?? null,
            ...(await readCalendarRowIds({ accommodationId: listingId, tx }))
        });
    }
    const faqs =
        ids.length > 1
            ? await tx
                  .select({
                      id: accommodationFaqs.id,
                      displayOrder: accommodationFaqs.displayOrder
                  })
                  .from(accommodationFaqs)
                  .where(
                      and(
                          inArray(accommodationFaqs.accommodationId, ids),
                          isNull(accommodationFaqs.deletedAt)
                      )
                  )
                  .orderBy(asc(accommodationFaqs.id))
            : undefined;
    const ofGuests =
        ids.length > 1
            ? {
                  reviews: await readMovedReviews({ tx, source }),
                  conversations: await readMovedConversations({ tx, checked }),
                  related: {
                      ...(await readMovedRelatedRecords({ tx, source })),
                      ...(await readMovedAlerts({ tx, source }))
                  }
              }
            : {};
    const kept = new Set([
        ...plan.addedFeatureIds,
        ...features
            .filter((row) => row.accommodationId === source.targetId)
            .map((row) => row.featureId)
    ]);
    const ofOrigins =
        ids.length > 1
            ? {
                  ended: await readEndedSourceRecords({ tx, source }),
                  lostFeatures: features
                      .filter(({ featureId }) => !kept.has(featureId))
                      .map(({ accommodationId, featureId }) => ({
                          listingId: accommodationId,
                          featureId
                      }))
              }
            : {};
    return {
        version: 1,
        listings: rows.map((row) => {
            const read = source.listings.find(({ id }) => id === row.id);
            return {
                ...row,
                firstPublishedAt: read?.firstPublishedAt?.toISOString() ?? null,
                photos: (read?.photos ?? []).map(
                    ({ id, state, isFeatured, isCoverProposal, sortOrder }) => ({
                        id,
                        state,
                        isFeatured,
                        isCoverProposal,
                        sortOrder
                    })
                ),
                faqIds: (read?.faqs ?? []).map(({ id }) => id),
                amenities: amenities
                    .filter(({ accommodationId }) => accommodationId === row.id)
                    .map(({ accommodationId: _listing, ...amenity }) => amenity),
                featureIds: features
                    .filter(({ accommodationId }) => accommodationId === row.id)
                    .map(({ featureId }) => featureId)
            };
        }),
        moved: { photos: plan.photos, calendars, ...(faqs ? { faqs } : {}), ...ofGuests },
        ...ofOrigins
    };
}
