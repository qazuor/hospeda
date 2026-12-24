import type { Venue } from '@repo/schemas';
import { PublicationStatusEnum } from '@repo/schemas';
import { and, count, desc, eq, isNull, type SQL, sql } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { rVenueAmenity } from '../../schemas/venue/r_venue_amenity.dbschema.ts';
import { rVenueFeature } from '../../schemas/venue/r_venue_feature.dbschema.ts';
import { venues } from '../../schemas/venue/venue.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { buildWhereClause, safeIlike } from '../../utils/drizzle-helpers.ts';
import { DbError } from '../../utils/error.ts';
import { logError, logQuery } from '../../utils/logger.ts';
import { warnUnknownRelationKeys } from '../../utils/relations-validator.ts';
import { withListingBirthColumns } from '../listing/listing-birth.ts';
import {
    buildListingDiscoveryQuery,
    type ListingDiscoveryQuery
} from '../listing/listing-discovery.ts';
import { LISTING_FAQS_RELATION } from '../listing/listing-faqs-relation.ts';
import { buildVenueBusinessLineCondition } from './venue-business-line-filter.ts';

/**
 * Search input for venue listings (basic subset — expand as routes are built).
 */
interface VenueModelSearchInput {
    readonly q?: string;
    readonly destinationId?: string;
    readonly ownerId?: string;
    readonly type?: string;
    readonly priceRange?: string;
    readonly isFeatured?: boolean;
    readonly page?: number;
    readonly pageSize?: number;
}

/**
 * VenueModel — all DB access for venue listings (SPEC-239).
 *
 * Mirrors AccommodationModel structure: extends BaseModelImpl, provides search()
 * and findWithRelations() overrides. Expand with domain-specific query methods
 * as the service layer grows.
 */
export class VenueModel extends BaseModelImpl<Venue> {
    protected table = venues;
    public entityName = 'venues';
    protected override readonly featuredFirstColumn = 'featuredByEntitlement';

    /** Reads public venue cards in discovery order with their destination. */
    public async findForDiscovery(query: ListingDiscoveryQuery, tx?: DrizzleClient) {
        return this.getClient(tx).query.venues.findMany(
            buildListingDiscoveryQuery({ columns: venues, query })
        );
    }

    /** Creates a venue with its initial publication clock. */
    override async create(data: Partial<Venue>, tx?: DrizzleClient): Promise<Venue> {
        return super.create(withListingBirthColumns({ data }).data, tx);
    }

    protected override readonly validRelationKeys = [
        'owner',
        'createdBy',
        'updatedBy',
        'deletedBy',
        'destination',
        'amenities',
        'features',
        'reviews',
        'faqs'
    ] as const;

    /**
     * Grouped JSONB columns shallow-merged (PostgreSQL `||`) on update rather
     * than replaced wholesale, following the `accommodations` / `users` /
     * `partners` precedent (HOS-278 D3).
     *
     * `contactInfo` was NOT declared here until now — every model with a
     * `contact_info` JSONB column defaults to full replacement unless it
     * opts in, so a PATCH that sent only one contact field (e.g. a phone
     * number) silently deleted every other stored contact field. The table
     * held ZERO rows in production when this shipped — soft-deleted ones
     * included — so there was nothing to backfill (owner's measurement,
     * 2026-09-05, HOS-1190). That is a dated observation, not a standing
     * property of the table: re-measure before reusing it to justify skipping
     * a migration.
     *
     * `socialNetworks` is merged for the same reason (HOS-1262): it is one JSONB
     * value of up to six independent network URLs, and a PATCH that sent one
     * network used to replace the column and silently delete the rest. The price
     * is the same as for `contactInfo`: clearing a network is an explicit `null`
     * (`{ socialNetworks: { instagram: null } }`), never an omission. The shared
     * `SocialNetworkSchema` (WRITE) and `SocialNetworkReadSchema` (READ) both
     * accept `null` per key for exactly that reason. `socialNetworks: null` (the
     * whole value) still clears the entire column.
     *
     * `location` (HOS-2189) is merged too, exactly like the accommodation
     * column: the editor sends a diff, so a PATCH that changed only the number
     * must not drop the street. A field is cleared with `''`, as there.
     *
     * `seo` likewise keeps the override not touched by the owner PATCH.
     * `openingHours`, `videos`, `rating` and `adminInfo` (also JSONB on
     * this table) are deliberately NOT added here — that is a separate decision
     * left to the table owner.
     */
    protected override readonly mergeableJsonbColumns = [
        'contactInfo',
        'socialNetworks',
        'location',
        'seo'
    ] as const;

    protected getTableName(): string {
        return 'venues';
    }

    /**
     * Finds a venue by `where`, loading its `faqs` relation when requested.
     *
     * The inherited `BaseModelImpl.findWithRelations` is a stub that ignores
     * `relations` and returns the bare row, so before this override `faqs`
     * never loaded and the public and admin FAQ reads answered `[]` for every
     * venue (HOS-2670). This mirrors `AccommodationModel.findWithRelations`
     * (SPEC-158): `faqs` skips soft-deleted rows and is ordered by
     * `display_order ASC NULLS LAST, created_at ASC`. Without `faqs` it keeps
     * the inherited behaviour (bare row; other relation keys are not loaded).
     *
     * @param where - Filter object (typically `{ id }`).
     * @param relations - Relations to include, e.g. `{ faqs: true }`.
     * @param tx - Optional transaction client.
     * @returns The venue (with `faqs` when requested) or `null` when not found.
     */
    override async findWithRelations(
        where: Record<string, unknown>,
        relations: Record<string, boolean | Record<string, unknown>>,
        tx?: DrizzleClient
    ): Promise<Venue | null> {
        if (!relations?.faqs) {
            return super.findWithRelations(where, relations, tx);
        }
        warnUnknownRelationKeys(relations, this.validRelationKeys, this.entityName);
        try {
            const result = await this.getClient(tx).query.venues.findFirst({
                where: buildWhereClause(where ?? {}, this.table),
                with: { faqs: LISTING_FAQS_RELATION }
            });
            logQuery(this.entityName, 'findWithRelations', { where, relations }, result);
            // DRIZZLE-LIMITATION: findFirst with relations returns the nested relation
            // shape; the Venue entity type from @repo/schemas has no `faqs` field.
            return (result as unknown as Venue | undefined) ?? null;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            logError(this.entityName, 'findWithRelations', { where, relations }, err);
            throw new DbError(
                this.entityName,
                'findWithRelations',
                { where, relations },
                err.message,
                err
            );
        }
    }

    /**
     * Builds the update value that rewrites ONLY the Spanish source of
     * `entryNoteI18n` (HOS-2658, AC-25 / DL-9).
     *
     * The `en` / `pt` pairs belong to the translation pair writer, which edits
     * them under a row lock. A JSON object built from a snapshot read earlier in
     * the request would put back the `en` / `pt` that snapshot held, erasing a
     * manual correction committed in between. This expression reads `en` / `pt`
     * from the row the UPDATE itself locks (re-evaluated on the latest committed
     * version under READ COMMITTED), so a concurrent writer is either fully
     * before it (its values are kept) or fully after it.
     *
     * @param input - Object with `es`, the new Spanish source.
     * @returns Object with `entryNoteI18n`: the SQL expression to use as the column value.
     */
    buildEntryNoteSourceUpdate({ es }: { readonly es: string }): {
        readonly entryNoteI18n: SQL;
    } {
        return {
            entryNoteI18n: sql`jsonb_build_object('es', ${es}::text, 'en', COALESCE(${venues.entryNoteI18n} ->> 'en', ''), 'pt', COALESCE(${venues.entryNoteI18n} ->> 'pt', ''))`
        };
    }

    /**
     * Paginated search with optional filters.
     * @param params - Search parameters
     * @param tx - Optional transaction client
     * @returns Matching venues and total count
     */
    async search(
        params: VenueModelSearchInput,
        tx?: DrizzleClient
    ): Promise<{ items: Venue[]; total: number }> {
        const db = this.getClient(tx);
        const page = params.page ?? 1;
        const pageSize = params.pageSize ?? 10;
        const ctx = { params };

        try {
            const whereClauses = [isNull(venues.deletedAt)];

            if (params.destinationId) {
                whereClauses.push(eq(venues.destinationId, params.destinationId));
            }
            if (params.ownerId) {
                whereClauses.push(eq(venues.ownerId, params.ownerId));
            }
            if (params.type) {
                whereClauses.push(eq(venues.type, params.type as typeof venues.type._.data));
            }
            if (params.priceRange) {
                whereClauses.push(
                    eq(venues.priceRange, params.priceRange as typeof venues.priceRange._.data)
                );
            }
            if (params.isFeatured !== undefined) {
                // `isFeatured` is the public name; its only source is
                // `featuredByEntitlement` since HOS-1419 dropped `is_featured`.
                whereClauses.push(eq(venues.featuredByEntitlement, params.isFeatured));
            }
            if (params.q) {
                whereClauses.push(safeIlike(venues.name, params.q));
            }

            const where = and(...whereClauses);
            const offset = (page - 1) * pageSize;

            const [items, totalResult] = await Promise.all([
                db
                    .select()
                    .from(this.table)
                    .where(where)
                    .orderBy(desc(venues.createdAt))
                    .limit(pageSize)
                    .offset(offset),
                db.select({ count: count() }).from(this.table).where(where)
            ]);

            const result = {
                // DRIZZLE-LIMITATION: select() returns branded Drizzle types; entity type
                // from @repo/schemas uses unbranded domain types. BaseModelImpl casts
                // consistently with the same pattern (see base.model.ts `as T[]`).
                items: items as unknown as Venue[],
                total: Number(totalResult[0]?.count ?? 0)
            };
            logQuery(this.entityName, 'search', ctx, { count: result.total });
            return result;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            logError(this.entityName, 'search', ctx, err);
            throw new DbError(this.entityName, 'search', ctx, err.message);
        }
    }

    /**
     * Returns the IDs of every non-deleted venue listing owned by the
     * given owner. Mirrors `AccommodationModel.findIdsByOwnerId` — used by
     * `EntityViewService.getStatsForOwnListings` /
     * `getDailySeriesForOwnListings` (HOS-734) to resolve which
     * `entity_views` rows belong to the caller without accepting an ownerId
     * param at the route layer (anti-peeking).
     *
     * @param ownerId - The owner's user id.
     * @param tx - Optional transaction client.
     * @returns Array of venue listing IDs (may be empty).
     */
    async findIdsByOwnerId(ownerId: string, tx?: DrizzleClient): Promise<string[]> {
        const db = this.getClient(tx);
        const ctx = { ownerId };
        try {
            const rows = await db
                .select({ id: venues.id })
                .from(venues)
                .where(and(eq(venues.ownerId, ownerId), isNull(venues.deletedAt)));

            const ids = rows.map((r) => r.id);
            logQuery(this.entityName, 'findIdsByOwnerId', ctx, { count: ids.length });
            return ids;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            logError(this.entityName, 'findIdsByOwnerId', ctx, err);
            throw new DbError(this.entityName, 'findIdsByOwnerId', ctx, err.message);
        }
    }

    /**
     * Counts the venue listings visible on the public web: `PUBLISHED` and not
     * deleted. The same predicate as `findPublicFilterOptions` and the public
     * reads (HOS-3217 D-9); coverage is already inside that state because losing
     * it moves the listing out of `PUBLISHED`.
     *
     * @param tx - Optional transaction client.
     * @returns The number of published listings.
     */
    async countPublished(tx?: DrizzleClient): Promise<number> {
        const db = this.getClient(tx);
        const rows = await db
            .select({ total: count() })
            .from(venues)
            .where(
                and(
                    isNull(venues.deletedAt),
                    eq(venues.publicationStatus, PublicationStatusEnum.PUBLISHED)
                )
            );
        return Number(rows[0]?.total ?? 0);
    }

    /**
     * Finds distinct public filter values for a collection. Visibility matches
     * VenueService._executeSearch in `packages/service-core/src/services/venue/venue.service.ts`.
     */
    async findPublicFilterOptions(
        params: { readonly businessLine?: string },
        tx?: DrizzleClient
    ): Promise<{
        types: string[];
        amenityIds: string[];
        featureIds: string[];
    }> {
        const db = this.getClient(tx);
        const ctx = { params };
        const where = and(
            isNull(venues.deletedAt),
            eq(venues.publicationStatus, PublicationStatusEnum.PUBLISHED),
            buildVenueBusinessLineCondition({ businessLine: params.businessLine })
        );
        try {
            const [types, amenities, features] = await Promise.all([
                db.selectDistinct({ type: venues.type }).from(venues).where(where),
                db
                    .selectDistinct({ amenityId: rVenueAmenity.amenityId })
                    .from(rVenueAmenity)
                    .innerJoin(venues, eq(venues.id, rVenueAmenity.venueId))
                    .where(where),
                db
                    .selectDistinct({ featureId: rVenueFeature.featureId })
                    .from(rVenueFeature)
                    .innerJoin(venues, eq(venues.id, rVenueFeature.venueId))
                    .where(where)
            ]);
            const result = {
                types: types.map((row) => row.type),
                amenityIds: amenities.map((row) => row.amenityId),
                featureIds: features.map((row) => row.featureId)
            };
            logQuery(this.entityName, 'findPublicFilterOptions', ctx, {
                types: result.types.length,
                amenityIds: result.amenityIds.length,
                featureIds: result.featureIds.length
            });
            return result;
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            logError(this.entityName, 'findPublicFilterOptions', ctx, err);
            throw new DbError(this.entityName, 'findPublicFilterOptions', ctx, err.message);
        }
    }
}

/** Singleton instance of VenueModel for use across the application. */
export const venueModel = new VenueModel();
