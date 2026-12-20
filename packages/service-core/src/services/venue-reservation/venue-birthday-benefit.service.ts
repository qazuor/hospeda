/**
 * venue-birthday-benefit.service.ts
 *
 * The birthday benefit a venue advertises on its listing (HOS-2278). ONE benefit
 * per venue (owner decision #43). It works like a sign: nothing here ties it to an
 * accepted reservation (decision #44).
 *
 * ## Authorization
 *
 * Every method authorizes by listing ownership through `PermissionEnum`
 * (`checkVenueCanEditOwn`); an actor who does not own the venue gets 404, never
 * 403. The owner's PLAN is a separate gate:
 *
 * - writes (`upsert`, `deactivate`) take an `isOwnerEntitled` callback that is
 *   REQUIRED, so a caller cannot forget it; `false` answers 403
 *   `ENTITLEMENT_REQUIRED` (the owner may know their plan);
 * - the public projection hides the benefit when the plan lacks the key.
 *
 * @module venue-reservation/birthday-benefit-service
 */

import { VenueBirthdayBenefitModel, VenueModel } from '@repo/db';
import {
    PublicationStatusEnum,
    ServiceErrorCode,
    type VenueBirthdayBenefit,
    VenueBirthdayBenefitBodySchema,
    type VenueBirthdayBenefitOwner,
    type VenueBirthdayBenefitPublic
} from '@repo/schemas';
import type { Actor, ServiceOutput } from '../../types';
import { ServiceError } from '../../types';
import {
    requireLiveVenue,
    requireManagedVenue,
    toErrorOutput,
    zodMessage
} from './venue-reservation-shared';

/** Whether an owner's plan grants `venue_group_reservations`; supplied by the API. */
export type IsOwnerEntitled = (args: { readonly ownerId: string }) => Promise<boolean>;

/** Collaborators of {@link VenueBirthdayBenefitService}. */
export interface VenueBirthdayBenefitServiceDeps {
    readonly benefitModel?: VenueBirthdayBenefitModel;
    readonly venueModel?: VenueModel;
}

/** The owner's view of a stored benefit: explicit fields, never `...row`. */
function toOwnerView(row: VenueBirthdayBenefit): VenueBirthdayBenefitOwner {
    return {
        venueId: row.venueId,
        isActive: row.isActive,
        titleI18n: row.titleI18n,
        descriptionI18n: row.descriptionI18n,
        minPartySize: row.minPartySize,
        requiresId: row.requiresId,
        validWeekdays: row.validWeekdays
    };
}

/** Refuses with 403 `ENTITLEMENT_REQUIRED` unless the owner's plan grants the key. */
async function assertOwnerEntitled({
    isOwnerEntitled,
    ownerId
}: {
    readonly isOwnerEntitled: IsOwnerEntitled;
    readonly ownerId: string;
}): Promise<void> {
    if (!(await isOwnerEntitled({ ownerId }))) {
        throw new ServiceError(ServiceErrorCode.ENTITLEMENT_REQUIRED, 'Entitlement required', {
            entitlementKey: 'venue_group_reservations'
        });
    }
}

/**
 * Venue birthday benefit service. Every method returns a `ServiceOutput`.
 */
export class VenueBirthdayBenefitService {
    private readonly benefits: VenueBirthdayBenefitModel;
    private readonly venues: VenueModel;

    constructor(deps: VenueBirthdayBenefitServiceDeps = {}) {
        this.benefits = deps.benefitModel ?? new VenueBirthdayBenefitModel();
        this.venues = deps.venueModel ?? new VenueModel();
    }

    /**
     * Reads the venue's benefit as its owner sees it (active or not). Reading is
     * not plan-gated: an owner whose plan lapsed can still see what they wrote.
     *
     * @param params.actor - The caller; must own the listing.
     * @param params.venueId - The venue.
     * @returns `{ benefit }`, with `benefit: null` when none was ever set.
     */
    async getForOwner({
        actor,
        venueId
    }: {
        readonly actor: Actor;
        readonly venueId: string;
    }): Promise<ServiceOutput<{ readonly benefit: VenueBirthdayBenefitOwner | null }>> {
        try {
            await requireManagedVenue({ venues: this.venues, actor, venueId });
            const row = await this.benefits.findByVenueId({ venueId });
            return { data: { benefit: row ? toOwnerView(row) : null } };
        } catch (err) {
            return toErrorOutput(err, 'Failed to read the birthday benefit');
        }
    }

    /**
     * Creates or replaces the venue's benefit (owner). Editing never changes a
     * reservation already made: those carry their own snapshot.
     *
     * @param params.actor - The caller; must own the listing.
     * @param params.venueId - The venue.
     * @param params.input - `VenueBirthdayBenefitBodySchema`.
     * @param params.isOwnerEntitled - The plan check; `false` is 403 `ENTITLEMENT_REQUIRED`.
     */
    async upsert({
        actor,
        venueId,
        input,
        isOwnerEntitled
    }: {
        readonly actor: Actor;
        readonly venueId: string;
        readonly input: unknown;
        readonly isOwnerEntitled: IsOwnerEntitled;
    }): Promise<ServiceOutput<{ readonly benefit: VenueBirthdayBenefitOwner }>> {
        try {
            const venue = await requireManagedVenue({ venues: this.venues, actor, venueId });
            await assertOwnerEntitled({ isOwnerEntitled, ownerId: venue.ownerId });
            const parsed = VenueBirthdayBenefitBodySchema.safeParse(input);
            if (!parsed.success) {
                throw new ServiceError(
                    ServiceErrorCode.VALIDATION_ERROR,
                    `Validation failed: ${zodMessage(parsed.error)}`
                );
            }
            const row = await this.benefits.upsert({
                venueId,
                values: parsed.data,
                actorId: actor.id
            });
            return { data: { benefit: toOwnerView(row) } };
        } catch (err) {
            return toErrorOutput(err, 'Failed to save the birthday benefit');
        }
    }

    /**
     * Turns the benefit off (owner). The row is kept so the owner can turn it on
     * again; reservations already made keep their snapshot.
     *
     * @param params.actor - The caller; must own the listing.
     * @param params.venueId - The venue.
     * @param params.isOwnerEntitled - The plan check; `false` is 403 `ENTITLEMENT_REQUIRED`.
     */
    async deactivate({
        actor,
        venueId,
        isOwnerEntitled
    }: {
        readonly actor: Actor;
        readonly venueId: string;
        readonly isOwnerEntitled: IsOwnerEntitled;
    }): Promise<ServiceOutput<{ readonly benefit: VenueBirthdayBenefitOwner }>> {
        try {
            const venue = await requireManagedVenue({ venues: this.venues, actor, venueId });
            await assertOwnerEntitled({ isOwnerEntitled, ownerId: venue.ownerId });
            const row = await this.benefits.deactivate({ venueId, actorId: actor.id });
            if (!row) {
                throw new ServiceError(
                    ServiceErrorCode.NOT_FOUND,
                    'This venue has no birthday benefit'
                );
            }
            return { data: { benefit: toOwnerView(row) } };
        } catch (err) {
            return toErrorOutput(err, 'Failed to deactivate the birthday benefit');
        }
    }

    /**
     * The public-safe projection of a stored benefit: the sign a visitor reads.
     * Explicit fields only, so nothing of the owner or the audit trail leaks; an
     * absent, inactive or deleted benefit is `null`.
     *
     * @param params.benefit - The stored row, when any.
     */
    publicProjection({
        benefit
    }: {
        readonly benefit: VenueBirthdayBenefit | null;
    }): VenueBirthdayBenefitPublic | null {
        if (!benefit || !benefit.isActive || benefit.deletedAt) return null;
        return {
            title: benefit.titleI18n,
            description: benefit.descriptionI18n,
            minPartySize: benefit.minPartySize,
            requiresId: benefit.requiresId,
            validWeekdays: benefit.validWeekdays
        };
    }

    /**
     * What a PUBLISHED venue advertises: its active benefit, and only while the
     * owner's plan grants the key (fail closed: no callback result, no benefit).
     *
     * @param params.venueId - The venue.
     * @param params.isOwnerEntitled - The plan check.
     * @returns `{ benefit }`, `null` when nothing is to be shown.
     */
    async getPublicForVenue({
        venueId,
        isOwnerEntitled
    }: {
        readonly venueId: string;
        readonly isOwnerEntitled: IsOwnerEntitled;
    }): Promise<ServiceOutput<{ readonly benefit: VenueBirthdayBenefitPublic | null }>> {
        try {
            const venue = await requireLiveVenue({ venues: this.venues, venueId });
            if (venue.publicationStatus !== PublicationStatusEnum.PUBLISHED)
                return { data: { benefit: null } };
            if (!(await isOwnerEntitled({ ownerId: venue.ownerId }))) {
                return { data: { benefit: null } };
            }
            const row = await this.benefits.findByVenueId({ venueId });
            return { data: { benefit: this.publicProjection({ benefit: row }) } };
        } catch (err) {
            return toErrorOutput(err, 'Failed to read the birthday benefit');
        }
    }
}
