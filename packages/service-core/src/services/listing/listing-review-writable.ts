/**
 * Existence / visibility step (error-contract step 5) of writing a review about a venue or an
 * experience. Shared by `VenueReviewService` / `ExperienceReviewService` (`_beforeCreate`) and by
 * the review routes, which must answer 404 BEFORE the `write_reviews` entitlement gate.
 *
 * @module listing-review-writable
 */

import { experienceModel, venueModel } from '@repo/db';
import { readListingAccessFacts, resolveResourceStep } from '@repo/verticals';
import type { Actor, ServiceContext } from '../../types';
import { entityNotFoundError } from '../../utils/not-found';

/** A model able to load one listing row by id. */
interface ListingReader<TListing> {
    findById(id: string, tx?: ServiceContext['tx']): Promise<TListing | null | undefined>;
}

/** The verticals whose reviews are written through this check. */
export type WritableListingVertical = 'venue' | 'experience';

/** Resolved lazily so merely importing this module never touches the DB models. */
const READERS: Record<WritableListingVertical, () => ListingReader<unknown>> = {
    venue: () => venueModel,
    experience: () => experienceModel
};

/**
 * Loads the listing a review is about and refuses it as NOT_FOUND when the actor may not write
 * about it (missing, or not visible to them).
 *
 * @param params.model - Model that reads the listing row.
 * @param params.id - Id of the reviewed listing.
 * @param params.actor - The actor writing the review.
 * @param params.entityName - Entity name used in the NOT_FOUND error.
 * @param params.tx - Optional transaction.
 * @returns The loaded listing row.
 * @throws {ServiceError} NOT_FOUND when the listing is missing or hidden from the actor.
 */
export async function loadWritableListing<TListing>(params: {
    readonly model: ListingReader<TListing>;
    readonly id: string;
    readonly actor: Actor;
    readonly entityName: string;
    readonly tx?: ServiceContext['tx'];
}): Promise<TListing | null | undefined> {
    const listing = await params.model.findById(params.id, params.tx);
    if (
        !resolveResourceStep({
            actorId: params.actor.id,
            facts: readListingAccessFacts({ entity: listing }),
            operation: 'WRITE_ABOUT_LISTING'
        }).allowed
    ) {
        throw entityNotFoundError({ entityName: params.entityName });
    }
    return listing;
}

/**
 * Route-facing form of {@link loadWritableListing}: resolves the model from the vertical.
 *
 * @param params.vertical - `venue` or `experience`.
 * @param params.actor - The actor writing the review.
 * @param params.listingId - Id of the reviewed listing.
 * @throws {ServiceError} NOT_FOUND when the listing is missing or hidden from the actor.
 */
export async function assertListingWritable(params: {
    readonly vertical: WritableListingVertical;
    readonly actor: Actor;
    readonly listingId: string;
}): Promise<void> {
    await loadWritableListing({
        model: READERS[params.vertical](),
        id: params.listingId,
        actor: params.actor,
        entityName: params.vertical
    });
}
