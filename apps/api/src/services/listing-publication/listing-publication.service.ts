import { randomUUID } from 'node:crypto';
import { accommodations, getDb, listingLocationModel, users } from '@repo/db';
import {
    buildPublishRequirementsReason,
    NO_PLANS_AVAILABLE_MESSAGE,
    PublicationStatusEnum,
    ServiceErrorCode,
    VerticalEnum
} from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import {
    AccommodationService,
    asDuplicateLocationError,
    assertNoOwnLocationConflict,
    computeTrialEmailPseudonym,
    ExperienceService,
    FIRST_PUBLISH_PAUSED_REASON,
    platformPaidSignupsFreeze,
    ServiceError,
    VenueService
} from '@repo/service-core';
import { eq } from 'drizzle-orm';
import type { PublicationVertical } from '../../../../../packages/verticals/src/publication/publication-types';
import { PUBLICATION_LIMIT_KEYS } from '../../../../../packages/verticals/src/publication/publication-types';
import { emitTrialAnalyticsFact } from '../../utils/analytics/analytics-facts';
import { getClock } from '../../utils/clock';
import { getListingPublicationPorts } from '../../utils/listing-publication/ports';
import { loadListingMedia } from '../listing-media';
import { markAlreadyPublished } from './already-published';
import { evaluateListingPublishCompleteness } from './listing-publish-completeness';
import { resolveSubscribeDestinationForUser } from './subscribe-destination.service';

const accommodationService = new AccommodationService({});
const venueService = new VenueService({});
const experienceService = new ExperienceService({});

/**
 * One-address rule (HOS-1810): 409 `DUPLICATE_LOCATION` when the listing's place
 * is already occupied by another PUBLISHED listing of the SAME owner and the
 * same vertical. A listing with an admin exception, or without a comparable
 * address, always passes. Another owner's listing never blocks and is never
 * mentioned.
 */
async function assertOwnLocationFree(args: {
    readonly vertical: VerticalEnum.ACCOMMODATION | VerticalEnum.VENUE;
    readonly id: string;
}): Promise<void> {
    const state = await listingLocationModel.getState(args);
    if (!state || state.hasException) return;
    await assertNoOwnLocationConflict({
        vertical: args.vertical,
        listingId: args.id,
        ownerId: state.ownerId,
        locationKey: state.locationKey
    });
}

/** API composition shared by the three listing verticals for PB1 and PB6. */
export class ListingPublicationService {
    /**
     * Publishes a listing through PB1 and returns its updated protected projection.
     *
     * Idempotent for the owner: an already-published listing answers with its
     * current projection, flagged with {@link markAlreadyPublished}, without
     * re-running the publish checks or the transition.
     */
    async publish(args: {
        readonly actor: Actor;
        readonly id: string;
        readonly vertical?: PublicationVertical;
    }) {
        const db = getDb();
        const vertical = args.vertical ?? VerticalEnum.ACCOMMODATION;
        let ownerId: string;

        switch (vertical) {
            case VerticalEnum.ACCOMMODATION: {
                const existing = await accommodationService.getById(args.actor, args.id);
                if (existing.error)
                    throw new ServiceError(existing.error.code, existing.error.message);
                if (!existing.data)
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
                if (isOwnPublishedListing({ actor: args.actor, listing: existing.data }))
                    return markAlreadyPublished({
                        result: await this.readCurrentListing(args.actor, args.id, vertical)
                    });
                const completeness = await evaluateListingPublishCompleteness({
                    vertical,
                    listing: existing.data,
                    media: {}
                });
                if (!completeness.complete)
                    throw new ServiceError(
                        ServiceErrorCode.VALIDATION_ERROR,
                        `Cannot publish accommodation: missing ${completeness.missing.join(', ')}`,
                        undefined,
                        buildPublishRequirementsReason({ missing: completeness.missing })
                    );
                await assertOwnLocationFree({ vertical, id: args.id });
                ownerId = existing.data.ownerId;
                break;
            }
            case VerticalEnum.VENUE: {
                const existing = await venueService.getById(args.actor, args.id);
                if (existing.error)
                    throw new ServiceError(existing.error.code, existing.error.message);
                if (!existing.data)
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Venue not found');
                if (isOwnPublishedListing({ actor: args.actor, listing: existing.data }))
                    return markAlreadyPublished({
                        result: await this.readCurrentListing(args.actor, args.id, vertical)
                    });
                const media = await loadListingMedia({ entityType: vertical, entityId: args.id });
                const completeness = await evaluateListingPublishCompleteness({
                    vertical,
                    listing: existing.data,
                    media
                });
                if (!completeness.complete)
                    throw new ServiceError(
                        ServiceErrorCode.VALIDATION_ERROR,
                        `Listing incomplete: ${completeness.missing.join(', ')}`
                    );
                await assertOwnLocationFree({ vertical, id: args.id });
                ownerId = existing.data.ownerId;
                break;
            }
            case VerticalEnum.EXPERIENCE: {
                const existing = await experienceService.getById(args.actor, args.id);
                if (existing.error)
                    throw new ServiceError(existing.error.code, existing.error.message);
                if (!existing.data)
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Experience not found');
                if (isOwnPublishedListing({ actor: args.actor, listing: existing.data }))
                    return markAlreadyPublished({
                        result: await this.readCurrentListing(args.actor, args.id, vertical)
                    });
                const media = await loadListingMedia({ entityType: vertical, entityId: args.id });
                const completeness = await evaluateListingPublishCompleteness({
                    vertical,
                    listing: existing.data,
                    media
                });
                if (!completeness.complete)
                    throw new ServiceError(
                        ServiceErrorCode.VALIDATION_ERROR,
                        `Listing incomplete: ${completeness.missing.join(', ')}`
                    );
                ownerId = existing.data.ownerId;
                break;
            }
            default: {
                const exhaustiveCheck: never = vertical;
                throw new Error(`Unsupported publication vertical: ${exhaustiveCheck}`);
            }
        }

        const [owner] = await db
            .select({
                id: users.id,
                email: users.email,
                isSandboxAccount: users.isSandboxAccount
            })
            .from(users)
            .where(eq(users.id, ownerId))
            .limit(1);
        if (!owner) throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Listing owner not found');
        // HOS-2184: a sandbox (demo) account's listing is never published,
        // whoever asks (HTTP, MCP, admin). Refused here with a clear code, before
        // a trial could start; `setPublicationStatus` refuses it again in SQL as
        // the backstop for every other path into PUBLISHED.
        if (owner.isSandboxAccount)
            throw new ServiceError(
                ServiceErrorCode.SANDBOX_ACCOUNT_READ_ONLY,
                'Listings of a sandbox account cannot be published'
            );
        const email = computeTrialEmailPseudonym({ email: owner.email });
        if (!email.ok)
            throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, 'Invalid owner email');

        const { publishListing } = await import(
            '../../../../../packages/verticals/src/publication/publish-listing'
        );
        let result: Awaited<ReturnType<typeof publishListing>>;
        try {
            result = await publishListing({
                ...getListingPublicationPorts(),
                newSignupsFrozen: () => platformPaidSignupsFreeze.isFrozen(),
                userId: ownerId,
                actorId: args.actor.id,
                vertical,
                listingId: args.id,
                event: 'listing_published',
                emailPseudonym: email.pseudonym,
                correlationId: randomUUID()
            });
        } catch (error) {
            // HOS-1810: a concurrent publish onto the same address got past the
            // pre-check; the partial unique index refuses the second write.
            const duplicate = asDuplicateLocationError(error);
            if (duplicate) throw duplicate;
            throw error;
        }
        if (!result.published) {
            if (isTrialStartDeniedReason(result.reason)) {
                const destination = await resolveSubscribeDestinationForUser({
                    userId: ownerId,
                    vertical
                });
                if (destination.destination === 'NO_PLANS_AVAILABLE')
                    throw new ServiceError(ServiceErrorCode.FORBIDDEN, NO_PLANS_AVAILABLE_MESSAGE);
            }
            throw mapListingPublishDenial(result.reason, vertical);
        }

        if (result.trialStarted)
            emitTrialAnalyticsFact({
                kind: 'TRIAL_STARTED',
                userId: ownerId,
                vertical,
                actorKind: 'USER',
                trialId: `${ownerId}:${vertical}`,
                activationEvent: 'listing_published',
                occurredAt: getClock().clock.now()
            });

        return this.readCurrentListing(args.actor, args.id, vertical);
    }

    /** Unpublishes a listing through PB6 and returns its updated protected projection. */
    async unpublish(args: {
        readonly actor: Actor;
        readonly id: string;
        readonly vertical?: PublicationVertical;
    }) {
        const vertical = args.vertical ?? VerticalEnum.ACCOMMODATION;
        const listing = await this.readListing(args.actor, args.id, vertical);
        if (!listing) throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Listing not found');
        const { unpublishListing } = await import(
            '../../../../../packages/verticals/src/publication/unpublish-listing'
        );
        const result = await unpublishListing({
            ...getListingPublicationPorts(),
            userId: listing.ownerId,
            vertical,
            listingId: args.id,
            correlationId: randomUUID()
        });
        if (!result.unpublished) {
            if (result.reason === 'LISTING_NOT_FOUND')
                throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Listing not found');
            throw new ServiceError(ServiceErrorCode.ALREADY_EXISTS, 'Listing state changed');
        }
        if (vertical === VerticalEnum.ACCOMMODATION) {
            const [updated] = await getDb()
                .select()
                .from(accommodations)
                .where(eq(accommodations.id, args.id))
                .limit(1);
            if (!updated)
                throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
            return updated;
        }
        return this.readProtectedProjection(args.actor, args.id, vertical);
    }

    /** Reactivates an archived listing through PB8 and returns its protected projection. */
    async reactivate(args: {
        readonly actor: Actor;
        readonly id: string;
        readonly vertical?: PublicationVertical;
    }) {
        const vertical = args.vertical ?? VerticalEnum.ACCOMMODATION;
        const listing = await this.readListing(args.actor, args.id, vertical);
        if (!listing) throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Listing not found');
        const { reactivateListing } = await import(
            '../../../../../packages/verticals/src/publication/reactivate-listing'
        );
        const result = await reactivateListing({
            ...getListingPublicationPorts(),
            userId: listing.ownerId,
            vertical,
            listingId: args.id,
            correlationId: randomUUID()
        });
        if (!result.reactivated) {
            if (result.reason === 'LISTING_NOT_FOUND' || result.reason === 'NOT_OWNER')
                throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Listing not found');
            throw new ServiceError(ServiceErrorCode.ALREADY_EXISTS, 'Listing state changed');
        }
        if (vertical === VerticalEnum.ACCOMMODATION) {
            const [updated] = await getDb()
                .select()
                .from(accommodations)
                .where(eq(accommodations.id, args.id))
                .limit(1);
            if (!updated)
                throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
            return updated;
        }
        return this.readProtectedProjection(args.actor, args.id, vertical);
    }

    /** The projection a publish answers with: the stored row or the protected shape. */
    private async readCurrentListing(actor: Actor, id: string, vertical: PublicationVertical) {
        if (vertical !== VerticalEnum.ACCOMMODATION)
            return this.readProtectedProjection(actor, id, vertical);
        const [updated] = await getDb()
            .select()
            .from(accommodations)
            .where(eq(accommodations.id, id))
            .limit(1);
        if (!updated) throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
        return updated;
    }

    private async readListing(
        actor: Actor,
        id: string,
        vertical: PublicationVertical
    ): Promise<{ readonly ownerId: string } | null> {
        switch (vertical) {
            case VerticalEnum.ACCOMMODATION: {
                const result = await accommodationService.getById(actor, id);
                if (result.error) throw new ServiceError(result.error.code, result.error.message);
                return result.data ? { ownerId: result.data.ownerId } : null;
            }
            case VerticalEnum.VENUE: {
                const result = await venueService.getById(actor, id);
                if (result.error) throw new ServiceError(result.error.code, result.error.message);
                return result.data ? { ownerId: result.data.ownerId } : null;
            }
            case VerticalEnum.EXPERIENCE: {
                const result = await experienceService.getById(actor, id);
                if (result.error) throw new ServiceError(result.error.code, result.error.message);
                return result.data ? { ownerId: result.data.ownerId } : null;
            }
            default: {
                const exhaustiveCheck: never = vertical;
                throw new Error(`Unsupported publication vertical: ${exhaustiveCheck}`);
            }
        }
    }

    private async readProtectedProjection(
        actor: Actor,
        id: string,
        vertical: Exclude<PublicationVertical, typeof VerticalEnum.ACCOMMODATION>
    ) {
        if (vertical === VerticalEnum.VENUE) {
            const result = await venueService.getById(actor, id);
            if (result.error) throw new ServiceError(result.error.code, result.error.message);
            if (!result.data) throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Venue not found');
            const { amenityIds, featureIds } = await venueService.loadJunctionIds(id);
            return { ...result.data, amenityIds, featureIds };
        }
        const result = await experienceService.getById(actor, id);
        if (result.error) throw new ServiceError(result.error.code, result.error.message);
        if (!result.data)
            throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Experience not found');
        const { amenityIds, featureIds } = await experienceService.loadJunctionIds(id);
        return { ...result.data, amenityIds, featureIds, meetingPointDirectionsEnabled: true };
    }
}

/** Whether the actor is republishing their own listing that is already online. */
function isOwnPublishedListing(args: {
    readonly actor: Actor;
    readonly listing: { readonly ownerId?: string | null; readonly publicationStatus?: string };
}): boolean {
    return (
        args.listing.publicationStatus === PublicationStatusEnum.PUBLISHED &&
        args.listing.ownerId === args.actor.id
    );
}

/** Maps PB1's closed decision outcomes to the HTTP contract for every vertical. */
export function mapListingPublishDenial(
    reason: string,
    vertical: PublicationVertical = VerticalEnum.ACCOMMODATION
): ServiceError {
    if (reason === 'LIMIT_REACHED')
        return new ServiceError(ServiceErrorCode.LIMIT_REACHED, 'Listing limit reached', {
            limitKey: PUBLICATION_LIMIT_KEYS[vertical]
        });
    if (reason === 'STATE_CHANGED' || reason === 'INVALID_FROM')
        return new ServiceError(ServiceErrorCode.ALREADY_EXISTS, 'Listing state changed');
    if (reason === 'LISTING_NOT_FOUND' || reason === 'NOT_OWNER')
        return new ServiceError(ServiceErrorCode.NOT_FOUND, 'Listing not found');
    if (reason === 'NEW_PAID_SIGNUPS_FROZEN')
        return new ServiceError(
            ServiceErrorCode.NEW_PAID_SIGNUPS_FROZEN,
            'New paid signups are paused',
            undefined,
            FIRST_PUBLISH_PAUSED_REASON
        );
    return new ServiceError(ServiceErrorCode.FORBIDDEN, 'subscription_required');
}

function isTrialStartDeniedReason(reason: string): boolean {
    return [
        'EVENT_NOT_DECLARED_BY_VERTICAL',
        'TRIAL_DAYS_NOT_POSITIVE',
        'ALREADY_COVERED',
        'NO_SELLABLE_CURRENT_VERSION',
        'USER_ALREADY_HAS_TRIAL_ROW',
        'EMAIL_PSEUDONYM_ALREADY_USED'
    ].includes(reason);
}
