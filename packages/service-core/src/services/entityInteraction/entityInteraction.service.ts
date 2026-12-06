/**
 * Public write behind the listing interaction beacon (HOS-2256).
 *
 * Deliberately NOT a `BaseCrudService`: `entity_interactions` is append-only
 * telemetry with no update, no soft delete and no list-by-id. Capture takes no
 * permission (anonymous public write), like `EntityViewService.capture`.
 *
 * ## Everything is silent towards the caller
 *
 * A listing that does not exist, is not published, an event that belongs to
 * another listing, the owner's own tap and a DB error all come back as
 * `recorded: false` with a `reason`. The ROUTE answers 202 in every case, so
 * no response can be used as an oracle for "this id exists". The `reason` is for
 * tests and server logs only.
 *
 * The existence check is what makes the number worth anything: without it a
 * script can inflate the CTR of any venue by posting ids.
 *
 * @module services/entityInteraction/entityInteraction.service
 */

import {
    AccommodationModel,
    EntityInteractionModel,
    ExperienceModel,
    VenueEventModel,
    VenueModel
} from '@repo/db';
import {
    type EntityInteractionKind,
    EntityInteractionKindEnum,
    EntityTypeEnum,
    PublicationStatusEnum,
    resolveSafeExternalUrl,
    type TrackableInteractionEntityType,
    VenueWhatsappVisibilityEnum
} from '@repo/schemas';
import type { ServiceConfig } from '../../types';
import { resolveVenuePublicWhatsapp } from '../venue/venue.whatsapp';
import { listingOffersChannel } from './entityInteraction.channels';

/** Why an interaction was not recorded. Never exposed over HTTP. */
export type InteractionDropReason =
    | 'LISTING_NOT_FOUND'
    | 'LISTING_NOT_PUBLISHED'
    | 'EVENT_NOT_OF_LISTING'
    | 'OWNER_INTERACTION'
    | 'CHANNEL_NOT_OFFERED'
    | 'SIGN_IN_REQUIRED'
    | 'DB_ERROR';

/** Typed result of {@link EntityInteractionService.capture}. */
export interface CaptureInteractionResult {
    /** Whether a row was inserted. */
    readonly recorded: boolean;
    /** Present when `recorded` is false. */
    readonly reason?: InteractionDropReason;
}

/** Input to {@link EntityInteractionService.capture}. */
export interface CaptureInteractionInput {
    /** Entity type of the listing. */
    readonly entityType: TrackableInteractionEntityType;
    /** UUID of the listing. */
    readonly entityId: string;
    /** What the visitor did. */
    readonly kind: EntityInteractionKind;
    /** Venue event, for event kinds. */
    readonly eventId?: string | undefined;
    /** Server-computed visitor hash. Never accepted from the client. */
    readonly visitorHash: string;
    /**
     * Authenticated user id, or `null` for guests. Used ONLY to drop the owner's
     * own taps and to refuse a WhatsApp tap on a signed-in-only link.
     */
    readonly actorUserId: string | null;
}

/**
 * Service that records listing interactions.
 */
export class EntityInteractionService {
    private modelLazy: EntityInteractionModel | undefined;
    private venueModelLazy: VenueModel | undefined;
    private accommodationModelLazy: AccommodationModel | undefined;
    private experienceModelLazy: ExperienceModel | undefined;
    private eventModelLazy: VenueEventModel | undefined;
    private readonly overrides: {
        model?: EntityInteractionModel;
        venueModel?: VenueModel;
        accommodationModel?: AccommodationModel;
        experienceModel?: ExperienceModel;
        eventModel?: VenueEventModel;
    };
    private readonly logger: ServiceConfig['logger'];

    /**
     * Models are resolved lazily, not at construction: the capture route builds
     * this service at module scope, so an eager `new VenueModel()` would make
     * every suite that mounts the router and mocks `@repo/db` fail at import.
     */
    constructor(
        ctx: ServiceConfig & {
            model?: EntityInteractionModel;
            venueModel?: VenueModel;
            accommodationModel?: AccommodationModel;
            experienceModel?: ExperienceModel;
            eventModel?: VenueEventModel;
        } = {}
    ) {
        this.overrides = {
            ...(ctx.model ? { model: ctx.model } : {}),
            ...(ctx.venueModel ? { venueModel: ctx.venueModel } : {}),
            ...(ctx.accommodationModel ? { accommodationModel: ctx.accommodationModel } : {}),
            ...(ctx.experienceModel ? { experienceModel: ctx.experienceModel } : {}),
            ...(ctx.eventModel ? { eventModel: ctx.eventModel } : {})
        };
        this.logger = ctx.logger;
    }

    private get model(): EntityInteractionModel {
        this.modelLazy ??= this.overrides.model ?? new EntityInteractionModel();
        return this.modelLazy;
    }

    private get venueModel(): VenueModel {
        this.venueModelLazy ??= this.overrides.venueModel ?? new VenueModel();
        return this.venueModelLazy;
    }

    private get accommodationModel(): AccommodationModel {
        this.accommodationModelLazy ??=
            this.overrides.accommodationModel ?? new AccommodationModel();
        return this.accommodationModelLazy;
    }

    private get experienceModel(): ExperienceModel {
        this.experienceModelLazy ??= this.overrides.experienceModel ?? new ExperienceModel();
        return this.experienceModelLazy;
    }

    private get eventModel(): VenueEventModel {
        this.eventModelLazy ??= this.overrides.eventModel ?? new VenueEventModel();
        return this.eventModelLazy;
    }

    /**
     * Reads the listing of the interaction from the model of its vertical.
     * Venues, accommodations and experiences share the columns this service
     * needs: publication state, soft delete, owner and contact info.
     */
    private async findListing(input: {
        readonly entityType: TrackableInteractionEntityType;
        readonly entityId: string;
    }): Promise<ListingRow | null> {
        const where = { id: input.entityId };
        switch (input.entityType) {
            case EntityTypeEnum.ACCOMMODATION:
                return (await this.accommodationModel.findOne(where)) as ListingRow | null;
            case EntityTypeEnum.EXPERIENCE:
                return (await this.experienceModel.findOne(where)) as ListingRow | null;
            default:
                return (await this.venueModel.findOne(where)) as ListingRow | null;
        }
    }

    /**
     * Records one interaction, or drops it silently.
     *
     * Steps: (1) the listing must exist, be published and not be deleted;
     * (2) accommodations and experiences must actually publish the tapped
     * channel; (3) a WhatsApp tap needs a signed-in viewer when the link is
     * signed-in-only; (4) an `eventId` must belong to that listing; (5) the
     * owner's own taps do not count; (6) insert.
     *
     * Venue WhatsApp follows the public payload's visibility rule; every other
     * channel, venue included, must be one the listing publishes.
     *
     * @param input - See {@link CaptureInteractionInput}.
     * @returns `{ recorded: true }`, or `{ recorded: false, reason }`. Never throws.
     */
    public async capture(input: CaptureInteractionInput): Promise<CaptureInteractionResult> {
        const { entityType, entityId, eventId, kind, actorUserId } = input;
        try {
            const listing = await this.findListing({ entityType, entityId });
            if (!listing || listing.deletedAt) {
                return { recorded: false, reason: 'LISTING_NOT_FOUND' };
            }
            if (listing.publicationStatus !== PublicationStatusEnum.PUBLISHED) {
                return { recorded: false, reason: 'LISTING_NOT_PUBLISHED' };
            }

            // Venue WhatsApp has its own rule below (public payload visibility); every
            // other channel of every vertical must be one the listing publishes.
            if (
                !(
                    entityType === EntityTypeEnum.VENUE &&
                    kind === EntityInteractionKindEnum.WHATSAPP_CLICK
                ) &&
                !listingOffersChannel({
                    kind,
                    contactInfo: listing.contactInfo,
                    socialNetworks: listing.socialNetworks,
                    location: listing.location
                })
            ) {
                return { recorded: false, reason: 'CHANNEL_NOT_OFFERED' };
            }

            // A signed-in-only WhatsApp link is only ever rendered to a signed-in
            // viewer, so an anonymous request for it is fabricated. Accommodation
            // WhatsApp is shown only to entitled signed-in viewers (HOS-19).
            if (kind === EntityInteractionKindEnum.WHATSAPP_CLICK) {
                const venueWhatsapp =
                    entityType === EntityTypeEnum.VENUE
                        ? resolveVenuePublicWhatsapp({
                              contactInfo: listing.contactInfo,
                              mode: listing.whatsappVisibility
                          })
                        : undefined;
                if (entityType === EntityTypeEnum.VENUE && !venueWhatsapp) {
                    return { recorded: false, reason: 'CHANNEL_NOT_OFFERED' };
                }
                if (
                    actorUserId === null &&
                    (entityType === EntityTypeEnum.ACCOMMODATION ||
                        venueWhatsapp?.mode === VenueWhatsappVisibilityEnum.LOGGED_IN_ONLY)
                ) {
                    return { recorded: false, reason: 'SIGN_IN_REQUIRED' };
                }
            }

            if (eventId) {
                const event = await this.eventModel.findOne({ id: eventId, venueId: entityId });
                if (!event) {
                    return { recorded: false, reason: 'EVENT_NOT_OF_LISTING' };
                }
                // The page renders the ticket button only for an event with a safe
                // ticket URL (VenueEvents.astro), so a tap on any other is fabricated.
                if (
                    kind === EntityInteractionKindEnum.TICKET_CLICK &&
                    resolveSafeExternalUrl((event as { ticketUrl?: string | null }).ticketUrl) ===
                        undefined
                ) {
                    return { recorded: false, reason: 'CHANNEL_NOT_OFFERED' };
                }
            }

            if (actorUserId !== null && listing.ownerId === actorUserId) {
                return { recorded: false, reason: 'OWNER_INTERACTION' };
            }

            await this.model.insertInteraction({
                entityType: input.entityType,
                entityId,
                kind,
                eventId,
                visitorHash: input.visitorHash
            });
            return { recorded: true };
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            // `visitorHash` is deliberately absent from this line (privacy contract,
            // docs/guides/view-tracking-privacy.md).
            this.logger?.error(
                { entityType: input.entityType, entityId, kind },
                `Entity interaction capture failed: ${message}`
            );
            return { recorded: false, reason: 'DB_ERROR' };
        }
    }
}

/** The columns of a listing row this service reads, shared by the three verticals. */
interface ListingRow {
    readonly ownerId?: string | null;
    readonly publicationStatus?: string | null;
    readonly deletedAt?: Date | null;
    readonly contactInfo?: Record<string, unknown> | null;
    readonly socialNetworks?: Record<string, unknown> | null;
    readonly location?: unknown;
    readonly whatsappVisibility?: VenueWhatsappVisibilityEnum | null;
}
