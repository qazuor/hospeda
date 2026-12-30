import { randomUUID } from 'node:crypto';
import { accommodations, getDb, listingLocationModel, users } from '@repo/db';
import {
    type AccommodationFamily,
    buildPublishRequirementsReason,
    NO_PLANS_AVAILABLE_MESSAGE,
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
    readAccommodationFamily,
    ServiceError,
    VenueService
} from '@repo/service-core';
import { eq } from 'drizzle-orm';
import type { PublicationVertical } from '../../../../../packages/verticals/src/publication/publication-types';
import { PUBLICATION_LIMIT_KEYS } from '../../../../../packages/verticals/src/publication/publication-types';
import type { UnitVisibilityDenial } from '../../../../../packages/verticals/src/publication/unit-publication';
import { emitTrialAnalyticsFact } from '../../utils/analytics/analytics-facts';
import { getClock } from '../../utils/clock';
import { getListingPublicationPorts } from '../../utils/listing-publication/ports';
import { loadListingMedia } from '../listing-media';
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
    /** Publishes a listing through PB1 and returns its updated protected projection. */
    async publish(args: {
        readonly actor: Actor;
        readonly id: string;
        readonly vertical?: PublicationVertical;
        /** The units of a complex or hotel that go out (HOS-55). A common listing refuses them. */
        readonly unitIds?: readonly string[];
    }) {
        const db = getDb();
        const vertical = args.vertical ?? VerticalEnum.ACCOMMODATION;
        let ownerId: string;
        // HOS-55: only an accommodation has a family, and it can change until it is published.
        let expectedFamily: AccommodationFamily = 'SINGLE';

        switch (vertical) {
            case VerticalEnum.ACCOMMODATION: {
                const existing = await accommodationService.getById(args.actor, args.id);
                if (existing.error)
                    throw new ServiceError(existing.error.code, existing.error.message);
                if (!existing.data)
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
                expectedFamily = readAccommodationFamily(existing.data);
                if (args.unitIds && expectedFamily === 'SINGLE')
                    throw new ServiceError(
                        ServiceErrorCode.VALIDATION_ERROR,
                        'unitIds: a common listing has no units to choose'
                    );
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
                expectedFamily,
                ...(args.unitIds ? { unitIds: args.unitIds } : {}),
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
            if (isUnitPublishDenial(result)) throw mapUnitPublishDenial(result);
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

        if (vertical === VerticalEnum.ACCOMMODATION) {
            const [updated] = await db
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

/**
 * Whether a refusal is about the units of a complex or hotel (HOS-55). `LIMIT_REACHED` is also
 * the refusal of the listing cap, which carries no numbers.
 */
function isUnitPublishDenial(denial: { readonly reason: string }): denial is UnitVisibilityDenial {
    return (
        'limitKey' in denial ||
        ['NOT_FOUND', 'UNIT_INCOMPLETE', 'LAST_OPERATIVE_UNIT'].includes(denial.reason)
    );
}

/**
 * Maps a refusal about the units of a complex or hotel to the HTTP contract (HOS-55).
 *
 * @param denial - The refusal of the publication rules
 */
export function mapUnitPublishDenial(denial: UnitVisibilityDenial): ServiceError {
    switch (denial.reason) {
        case 'NOT_FOUND':
            return new ServiceError(ServiceErrorCode.NOT_FOUND, 'Unit not found');
        case 'UNIT_INCOMPLETE':
            return new ServiceError(
                ServiceErrorCode.UNIT_INCOMPLETE,
                'Units are incomplete',
                { units: denial.units },
                ServiceErrorCode.UNIT_INCOMPLETE
            );
        case 'LIMIT_REACHED':
            return new ServiceError(ServiceErrorCode.LIMIT_REACHED, 'Unit limit reached', {
                limitKey: denial.limitKey,
                currentCount: denial.currentCount,
                maxAllowed: denial.maxAllowed
            });
        case 'LAST_OPERATIVE_UNIT':
            return new ServiceError(
                ServiceErrorCode.LAST_OPERATIVE_UNIT,
                'The listing needs a unit in service',
                undefined,
                ServiceErrorCode.LAST_OPERATIVE_UNIT
            );
        default: {
            const exhaustiveCheck: never = denial;
            throw new Error(`Unsupported unit refusal: ${String(exhaustiveCheck)}`);
        }
    }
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
