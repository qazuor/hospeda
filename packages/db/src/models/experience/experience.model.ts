import type { Experience } from '@repo/schemas';
import { PublicationStatusEnum } from '@repo/schemas';
import { and, count, desc, eq, isNull } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { experiences } from '../../schemas/experience/experiences.dbschema.ts';
import { rExperienceAmenity } from '../../schemas/experience/r_experience_amenity.dbschema.ts';
import { rExperienceFeature } from '../../schemas/experience/r_experience_feature.dbschema.ts';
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
import { buildExperienceDestinationCondition } from './experience-catalog-filters.ts';

/**
 * Search input for experience listings (basic subset — expand as routes are built).
 */
interface ExperienceSearchInput {
    readonly q?: string;
    readonly destinationId?: string;
    readonly ownerId?: string;
    readonly type?: string;
    readonly isFeatured?: boolean;
    readonly page?: number;
    readonly pageSize?: number;
}

/**
 * ExperienceModel — all DB access for experience listings (SPEC-240).
 *
 * Mirrors VenueModel structure: extends BaseModelImpl, provides search()
 * override with experience-specific filters (type).
 * Expand with domain-specific query methods as the service layer grows.
 */
export class ExperienceModel extends BaseModelImpl<Experience> {
    protected table = experiences;
    public entityName = 'experiences';
    protected override readonly featuredFirstColumn = 'featuredByEntitlement';

    /** Reads public experience cards in discovery order with their destination. */
    public async findForDiscovery(query: ListingDiscoveryQuery, tx?: DrizzleClient) {
        return this.getClient(tx).query.experiences.findMany(
            buildListingDiscoveryQuery({
                columns: experiences,
                query,
                destinationMatch: buildExperienceDestinationCondition({
                    destinationId: query.destinationId
                })
            })
        );
    }

    /** Creates an experience with its initial publication clock. */
    override async create(data: Partial<Experience>, tx?: DrizzleClient): Promise<Experience> {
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
     * `openingHours`, `videos`, `seo`, `rating` and `adminInfo` (also JSONB on
     * this table) are deliberately NOT added here — that is a separate decision
     * left to the table owner.
     */
    protected override readonly mergeableJsonbColumns = [
        'contactInfo',
        'socialNetworks',
        // HOS-806: a PATCH that sends only `number` must keep `street`.
        'location',
        'seo'
    ] as const;

    /**
     * `priceFrom` is NULL for an experience "a consultar" (HOS-1943). That
     * listing has no price, so it must never sort as the cheapest (ASC) nor as
     * the most expensive (DESC): it goes last in both directions.
     */
    protected override readonly nullsLastSortColumns = ['priceFrom'] as const;

    protected getTableName(): string {
        return 'experiences';
    }

    /**
     * Finds an experience by `where`, loading its `faqs` relation when requested.
     *
     * The inherited `BaseModelImpl.findWithRelations` is a stub that ignores
     * `relations` and returns the bare row, so before this override `faqs`
     * never loaded and the public and admin FAQ reads answered `[]` for every
     * experience (HOS-2670). This mirrors `AccommodationModel.findWithRelations`
     * (SPEC-158): `faqs` skips soft-deleted rows and is ordered by
     * `display_order ASC NULLS LAST, created_at ASC`. Without `faqs` it keeps
     * the inherited behaviour (bare row; other relation keys are not loaded).
     *
     * @param where - Filter object (typically `{ id }`).
     * @param relations - Relations to include, e.g. `{ faqs: true }`.
     * @param tx - Optional transaction client.
     * @returns The experience (with `faqs` when requested) or `null` when not found.
     */
    override async findWithRelations(
        where: Record<string, unknown>,
        relations: Record<string, boolean | Record<string, unknown>>,
        tx?: DrizzleClient
    ): Promise<Experience | null> {
        if (!relations?.faqs) {
            return super.findWithRelations(where, relations, tx);
        }
        warnUnknownRelationKeys(relations, this.validRelationKeys, this.entityName);
        try {
            const result = await this.getClient(tx).query.experiences.findFirst({
                where: buildWhereClause(where ?? {}, this.table),
                with: { faqs: LISTING_FAQS_RELATION }
            });
            logQuery(this.entityName, 'findWithRelations', { where, relations }, result);
            // DRIZZLE-LIMITATION: findFirst with relations returns the nested relation
            // shape; the Experience entity type from @repo/schemas has no `faqs` field.
            return (result as unknown as Experience | undefined) ?? null;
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
     * Paginated search with optional filters.
     * @param params - Search parameters
     * @param tx - Optional transaction client
     * @returns Matching experiences and total count
     */
    async search(
        params: ExperienceSearchInput,
        tx?: DrizzleClient
    ): Promise<{ items: Experience[]; total: number }> {
        const db = this.getClient(tx);
        const page = params.page ?? 1;
        const pageSize = params.pageSize ?? 10;
        const ctx = { params };

        try {
            const whereClauses = [isNull(experiences.deletedAt)];

            if (params.destinationId) {
                whereClauses.push(
                    buildExperienceDestinationCondition({ destinationId: params.destinationId })
                );
            }
            if (params.ownerId) {
                whereClauses.push(eq(experiences.ownerId, params.ownerId));
            }
            if (params.type) {
                whereClauses.push(
                    eq(experiences.type, params.type as typeof experiences.type._.data)
                );
            }
            if (params.isFeatured !== undefined) {
                // `isFeatured` is the public name; its only source is
                // `featuredByEntitlement` since HOS-1419 dropped `is_featured`.
                whereClauses.push(eq(experiences.featuredByEntitlement, params.isFeatured));
            }
            if (params.q) {
                whereClauses.push(safeIlike(experiences.name, params.q));
            }

            const where = and(...whereClauses);
            const offset = (page - 1) * pageSize;

            const [items, totalResult] = await Promise.all([
                db
                    .select()
                    .from(this.table)
                    .where(where)
                    .orderBy(desc(experiences.createdAt))
                    .limit(pageSize)
                    .offset(offset),
                db.select({ count: count() }).from(this.table).where(where)
            ]);

            const result = {
                // DRIZZLE-LIMITATION: select() returns branded Drizzle types; entity type
                // from @repo/schemas uses unbranded domain types. BaseModelImpl casts
                // consistently with the same pattern (see base.model.ts `as T[]`).
                items: items as unknown as Experience[],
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
     * Returns the IDs of every non-deleted experience listing owned by the
     * given owner. Mirrors `AccommodationModel.findIdsByOwnerId` — used by
     * `EntityViewService.getStatsForOwnListings` /
     * `getDailySeriesForOwnListings` (HOS-734) to resolve which
     * `entity_views` rows belong to the caller without accepting an ownerId
     * param at the route layer (anti-peeking).
     *
     * @param ownerId - The owner's user id.
     * @param tx - Optional transaction client.
     * @returns Array of experience listing IDs (may be empty).
     */
    async findIdsByOwnerId(ownerId: string, tx?: DrizzleClient): Promise<string[]> {
        const db = this.getClient(tx);
        const ctx = { ownerId };
        try {
            const rows = await db
                .select({ id: experiences.id })
                .from(experiences)
                .where(and(eq(experiences.ownerId, ownerId), isNull(experiences.deletedAt)));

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
     * Counts the experience listings visible on the public web: `PUBLISHED` and not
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
            .from(experiences)
            .where(
                and(
                    isNull(experiences.deletedAt),
                    eq(experiences.publicationStatus, PublicationStatusEnum.PUBLISHED)
                )
            );
        return Number(rows[0]?.total ?? 0);
    }

    /**
     * Reads the catalog values held by at least one published experience
     * (HOS-2085). Mirrors `VenueModel.findPublicFilterOptions`: the public
     * listing narrows its amenity and feature sidebar to these ids so it never
     * offers a filter that would return an empty page.
     *
     * Only non-deleted, PUBLISHED listings count.
     *
     * @param tx - Optional transaction client.
     * @returns The distinct amenity and feature ids carried by published listings.
     */
    async findPublicFilterOptions(
        tx?: DrizzleClient
    ): Promise<{ amenityIds: string[]; featureIds: string[] }> {
        const db = this.getClient(tx);
        const ctx = {};
        const where = and(
            isNull(experiences.deletedAt),
            eq(experiences.publicationStatus, PublicationStatusEnum.PUBLISHED)
        );
        try {
            const [amenities, features] = await Promise.all([
                db
                    .selectDistinct({ amenityId: rExperienceAmenity.amenityId })
                    .from(rExperienceAmenity)
                    .innerJoin(experiences, eq(experiences.id, rExperienceAmenity.experienceId))
                    .where(where),
                db
                    .selectDistinct({ featureId: rExperienceFeature.featureId })
                    .from(rExperienceFeature)
                    .innerJoin(experiences, eq(experiences.id, rExperienceFeature.experienceId))
                    .where(where)
            ]);
            const result = {
                amenityIds: amenities.map((row) => row.amenityId),
                featureIds: features.map((row) => row.featureId)
            };
            logQuery(this.entityName, 'findPublicFilterOptions', ctx, {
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

/** Singleton instance of ExperienceModel for use across the application. */
export const experienceModel = new ExperienceModel();
