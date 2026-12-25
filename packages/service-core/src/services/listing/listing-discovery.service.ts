import { experienceMediaModel, experienceModel, venueMediaModel, venueModel } from '@repo/db';
import type { Experience, Venue } from '@repo/schemas';
import {
    AccommodationTopRatedParamsSchema,
    NearbyPoiQuerySchema,
    PublicationStatusEnum,
    resolveVenuePinCoordinates,
    ServiceErrorCode
} from '@repo/schemas';
import { z } from 'zod';
import type { Actor, ServiceConfig, ServiceContext } from '../../types';
import { ServiceError } from '../../types';
import { attachComposedExperienceMediaList } from '../experience/experience.media-read';
import { NEARBY_POI_DEFAULT_LIMIT } from '../point-of-interest/point-of-interest.nearby-relevance';
import { PointOfInterestService } from '../point-of-interest/point-of-interest.service';
import { attachComposedVenueMediaList } from '../venue/venue.media-read';

/** Listing verticals served by the shared public discovery reads. */
export type DiscoveryVertical = 'venue' | 'experience';

/** Fixed page capacity of the public destination ranking. */
export const TOP_RATED_DISCOVERY_PAGE_SIZE = 10;

/** Similar-list request contract, matching accommodation. */
export const ListingSimilarInputSchema = z.object({
    id: z.string().uuid(),
    limit: z.coerce.number().int().min(1).max(12).default(6)
});

const nearbyInputSchema = NearbyPoiQuerySchema.extend({ slug: z.string().min(1).max(255) });
const topRatedInputSchema = AccommodationTopRatedParamsSchema.extend({
    destinationId: z.string().uuid()
});

const publicSource = {
    deletedAt: null,
    publicationStatus: PublicationStatusEnum.PUBLISHED
} as const;

function validate<T>(schema: z.ZodType<T>, input: unknown): T {
    const result = schema.safeParse(input);
    if (!result.success) {
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, 'Invalid discovery parameters');
    }
    return result.data;
}

/** Public-only, actor-independent listing recommendations and destination rankings. */
export class ListingDiscoveryService {
    private readonly pois: PointOfInterestService;

    constructor(config: ServiceConfig) {
        this.pois = new PointOfInterestService(config);
    }

    /** Returns public listings in the same destination and of the same type. */
    public async getSimilar({
        vertical,
        params,
        ctx
    }: {
        readonly vertical: DiscoveryVertical;
        readonly params: z.input<typeof ListingSimilarInputSchema>;
        readonly ctx?: ServiceContext;
    }) {
        const { id, limit } = validate(ListingSimilarInputSchema, params);
        const source = await this.readSource({ vertical, id, ctx });
        if (!source) throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Listing not found');
        if (!source.destinationId) return [];

        return this.readCards({
            vertical,
            query: {
                destinationId: source.destinationId,
                source: { id, type: source.type },
                limit
            },
            ctx
        });
    }

    /** Ranks public listings by the same aggregates shown on their public cards. */
    public async getTopRatedByDestination({
        vertical,
        params,
        ctx
    }: {
        readonly vertical: DiscoveryVertical;
        readonly params: z.input<typeof topRatedInputSchema>;
        readonly ctx?: ServiceContext;
    }) {
        const { destinationId, pageSize } = validate(topRatedInputSchema, params);
        return this.readCards({ vertical, query: { destinationId, limit: pageSize }, ctx });
    }

    /** Returns ranked POIs near the published listing's pin, or an empty list without a pin. */
    public async getNearbyPois({
        vertical,
        params,
        actor,
        includeUnpublished = false,
        ctx
    }: {
        readonly vertical: DiscoveryVertical;
        readonly params: z.input<typeof nearbyInputSchema>;
        readonly actor: Actor;
        /** Only the preview link read passes `true` (HOS-354), after validating its link. */
        readonly includeUnpublished?: boolean;
        readonly ctx?: ServiceContext;
    }) {
        const { slug, radius, limit } = validate(nearbyInputSchema, params);
        const where = includeUnpublished ? { slug, deletedAt: null } : { slug, ...publicSource };
        const pin = await this.readPin({ vertical, where, ctx });

        // Unknown, unpublished and unlocated listings have the same empty response.
        if (!pin || Math.abs(pin.lat) > 90 || Math.abs(pin.lng) > 180) return [];

        const result = await this.pois.getNearbyRanked(
            {
                lat: pin.lat,
                long: pin.lng,
                radiusCapKm: radius,
                limit: limit ?? NEARBY_POI_DEFAULT_LIMIT
            },
            actor,
            ctx
        );
        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message, result.error.details);
        }
        return result.data ?? [];
    }

    private async readSource({
        vertical,
        id,
        ctx
    }: {
        readonly vertical: DiscoveryVertical;
        readonly id: string;
        readonly ctx?: ServiceContext;
    }) {
        const where = { id, ...publicSource };
        if (vertical === 'venue') return venueModel.findOne(where, ctx?.tx);
        return experienceModel.findOne(where, ctx?.tx);
    }

    private async readPin({
        vertical,
        where,
        ctx
    }: {
        readonly vertical: DiscoveryVertical;
        readonly where: Readonly<Record<string, unknown>>;
        readonly ctx?: ServiceContext;
    }) {
        if (vertical === 'venue') {
            return resolveVenuePinCoordinates({
                location: (await venueModel.findOne(where, ctx?.tx))?.location
            });
        }
        return this.readExperiencePin({ where, ctx });
    }

    private async readExperiencePin({
        where,
        ctx
    }: {
        readonly where: Readonly<Record<string, unknown>>;
        readonly ctx?: ServiceContext;
    }) {
        const row = await experienceModel.findOne(where, ctx?.tx);
        return resolveVenuePinCoordinates({
            location: row ? { lat: row.meetingPointLat, long: row.meetingPointLong } : null
        });
    }

    private async readCards({
        vertical,
        query,
        ctx
    }: {
        readonly vertical: DiscoveryVertical;
        readonly query: Parameters<typeof venueModel.findForDiscovery>[0];
        readonly ctx?: ServiceContext;
    }) {
        const tx = ctx?.tx;
        // As in the listing search hooks, reconstitute the domain media shape in one batch.
        if (vertical === 'venue') {
            const rows = await venueModel.findForDiscovery(query, tx);
            // TYPE-WORKAROUND: the relational query row is structurally the Venue domain shape; media is attached next.
            return attachComposedVenueMediaList({
                items: rows as unknown as Venue[],
                mediaModel: venueMediaModel,
                tx
            });
        }
        const rows = await experienceModel.findForDiscovery(query, tx);
        // TYPE-WORKAROUND: the relational query row is structurally the Experience domain shape; media is attached next.
        return attachComposedExperienceMediaList({
            items: rows as unknown as Experience[],
            mediaModel: experienceMediaModel,
            tx
        });
    }
}
