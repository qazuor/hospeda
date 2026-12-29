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
    AccommodationUnitGroupModel,
    EntityInteractionModel,
    ExperienceModel,
    VenueEventModel,
    VenueModel
} from '@repo/db';
import {
    type EntityInteractionKind,
    EntityInteractionKindEnum,
    EntityTypeEnum,
    isVenueEventLive,
    PublicationStatusEnum,
    resolveSafeExternalUrl,
    type TrackableInteractionEntityType
} from '@repo/schemas';
import type { ServiceConfig } from '../../types';
import { resolveVenuePublicWhatsapp } from '../venue/venue.whatsapp';
import { listingOffersChannel } from './entityInteraction.channels';

/** Upper bound on the agenda rows one read pulls back (above `VENUE_EVENTS_MAX_TOTAL_ENTRIES`). */
const EVENTS_READ_PAGE_SIZE = 200;

/** Why an interaction was not recorded. Never exposed over HTTP. */
export type InteractionDropReason =
    | 'LISTING_NOT_FOUND'
    | 'LISTING_NOT_PUBLISHED'
    | 'EVENT_NOT_OF_LISTING'
    | 'UNIT_GROUP_NOT_OF_LISTING'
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
    /**
     * Alternative to `eventId` for an `EVENT_IMPRESSION`: the ids of the events
     * shown, one beacon per page (HOS-2265). The service keeps only the ids that
     * belong to the venue and are live, and drops the rest silently.
     */
    readonly eventIds?: readonly string[] | undefined;
    /**
     * Unit group of a complex or hotel (HOS-55), for `UNIT_GROUP_VIEW` and
     * `WHATSAPP_CLICK`. One that is not a live group of the listing is dropped: the
     * WhatsApp tap is kept without it, the view is not recorded.
     */
    readonly unitGroupId?: string | undefined;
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
    private unitGroupModelLazy: AccommodationUnitGroupModel | undefined;
    private readonly overrides: {
        model?: EntityInteractionModel;
        venueModel?: VenueModel;
        accommodationModel?: AccommodationModel;
        experienceModel?: ExperienceModel;
        eventModel?: VenueEventModel;
        unitGroupModel?: AccommodationUnitGroupModel;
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
            unitGroupModel?: AccommodationUnitGroupModel;
        } = {}
    ) {
        this.overrides = {
            ...(ctx.model ? { model: ctx.model } : {}),
            ...(ctx.venueModel ? { venueModel: ctx.venueModel } : {}),
            ...(ctx.accommodationModel ? { accommodationModel: ctx.accommodationModel } : {}),
            ...(ctx.experienceModel ? { experienceModel: ctx.experienceModel } : {}),
            ...(ctx.eventModel ? { eventModel: ctx.eventModel } : {}),
            ...(ctx.unitGroupModel ? { unitGroupModel: ctx.unitGroupModel } : {})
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

    private get unitGroupModel(): AccommodationUnitGroupModel {
        this.unitGroupModelLazy ??=
            this.overrides.unitGroupModel ?? new AccommodationUnitGroupModel();
        return this.unitGroupModelLazy;
    }

    /**
     * The received unit group when it is a live group of THIS accommodation, else
     * `undefined`. No group received means no query, so a common listing pays nothing.
     */
    private async resolveUnitGroupId(input: {
        readonly entityType: TrackableInteractionEntityType;
        readonly entityId: string;
        readonly unitGroupId: string | undefined;
    }): Promise<string | undefined> {
        if (!input.unitGroupId || input.entityType !== EntityTypeEnum.ACCOMMODATION) {
            return undefined;
        }
        const group = await this.unitGroupModel.findOne({
            id: input.unitGroupId,
            accommodationId: input.entityId
        });
        return group && !group.deletedAt ? group.id : undefined;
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
     * Resolves which of the received event ids are live events of THIS venue.
     *
     * Reads the venue's whole agenda in one query (bounded by the agenda ceiling)
     * and keeps only the ids that both exist under that venue and are live
     * (`isVenueEventLive`, the same predicate the public detail page uses). A
     * foreign or already-ended id is silently dropped, never an error.
     *
     * @param input - `{ venueId, eventIds }`.
     * @returns The subset of `eventIds` that qualify, in received order.
     */
    private async resolveLiveVenueEventIds(input: {
        readonly venueId: string;
        readonly eventIds: readonly string[];
    }): Promise<readonly string[]> {
        const { items } = await this.eventModel.findAll(
            { venueId: input.venueId },
            { pageSize: EVENTS_READ_PAGE_SIZE }
        );
        const byId = new Map(items.map((event) => [event.id, event]));
        const now = new Date();
        return input.eventIds.filter((id) => {
            const event = byId.get(id);
            return event !== undefined && isVenueEventLive({ event, now });
        });
    }

    /**
     * Records one interaction, or drops it silently.
     *
     * Steps: (1) the listing must exist, be published and not be deleted;
     * (2) accommodations and experiences must actually publish the tapped
     * channel; (3) a WhatsApp tap needs a signed-in viewer when the link is
     * signed-in-only; (4) an `eventId` must belong to that listing; (5) the
     * owner's own taps do not count; (6) a `unitGroupId` must be a live group of
     * that accommodation, or it is dropped; (7) insert.
     *
     * Venue WhatsApp follows the public payload's visibility rule; every other
     * channel, venue included, must be one the listing publishes.
     *
     * @param input - See {@link CaptureInteractionInput}.
     * @returns `{ recorded: true }`, or `{ recorded: false, reason }`. Never throws.
     */
    public async capture(input: CaptureInteractionInput): Promise<CaptureInteractionResult> {
        const { entityType, entityId, kind, actorUserId } = input;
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

            // WhatsApp is shown only to signed-in viewers on every vertical
            // (HOS-2709), so an anonymous request for it is fabricated. A venue
            // must also still publish a usable number.
            if (kind === EntityInteractionKindEnum.WHATSAPP_CLICK) {
                if (
                    entityType === EntityTypeEnum.VENUE &&
                    !resolveVenuePublicWhatsapp({ contactInfo: listing.contactInfo })
                ) {
                    return { recorded: false, reason: 'CHANNEL_NOT_OFFERED' };
                }
                if (actorUserId === null) {
                    return { recorded: false, reason: 'SIGN_IN_REQUIRED' };
                }
            }

            if (actorUserId !== null && listing.ownerId === actorUserId) {
                return { recorded: false, reason: 'OWNER_INTERACTION' };
            }

            // Batch impression (HOS-2265): one beacon carries the events shown. Only
            // this venue's own live events are recorded; the rest are silently dropped
            // and never fail the batch.
            // A lone `eventId` is the same thing as a batch of one: every impression
            // goes through the deduplicating insert (per event, visitor and Argentina
            // day), so a client cannot inflate counts by re-posting the single form.
            const impressionEventIds: readonly string[] | undefined =
                kind === EntityInteractionKindEnum.EVENT_IMPRESSION
                    ? (input.eventIds ?? (input.eventId ? [input.eventId] : undefined))
                    : undefined;
            if (impressionEventIds !== undefined) {
                const liveIds = await this.resolveLiveVenueEventIds({
                    venueId: entityId,
                    eventIds: impressionEventIds
                });
                if (liveIds.length === 0) {
                    return { recorded: false, reason: 'EVENT_NOT_OF_LISTING' };
                }
                await this.model.insertEventImpressions({
                    entityType: input.entityType,
                    entityId,
                    eventIds: liveIds,
                    visitorHash: input.visitorHash
                });
                return { recorded: true };
            }

            if (input.eventId) {
                const event = await this.eventModel.findOne({
                    id: input.eventId,
                    venueId: entityId
                });
                if (!event) {
                    return { recorded: false, reason: 'EVENT_NOT_OF_LISTING' };
                }
                // Public detail only includes live events; the page also requires a safe URL.
                if (kind === EntityInteractionKindEnum.TICKET_CLICK) {
                    if (
                        !isVenueEventLive({ event, now: new Date() }) ||
                        resolveSafeExternalUrl(event.ticketUrl) === undefined
                    ) {
                        return { recorded: false, reason: 'CHANNEL_NOT_OFFERED' };
                    }
                }
            }

            const unitGroupId = await this.resolveUnitGroupId({
                entityType,
                entityId,
                unitGroupId: input.unitGroupId
            });
            if (kind === EntityInteractionKindEnum.UNIT_GROUP_VIEW) {
                // Without its group the view says nothing, so it is not recorded.
                if (!unitGroupId) {
                    return { recorded: false, reason: 'UNIT_GROUP_NOT_OF_LISTING' };
                }
                await this.model.insertUnitGroupView({
                    accommodationId: entityId,
                    unitGroupId,
                    visitorHash: input.visitorHash
                });
                return { recorded: true };
            }

            await this.model.insertInteraction({
                entityType: input.entityType,
                entityId,
                kind,
                eventId: input.eventId,
                unitGroupId:
                    kind === EntityInteractionKindEnum.WHATSAPP_CLICK ? unitGroupId : undefined,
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
}
