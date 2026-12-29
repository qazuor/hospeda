import { AccommodationModel, AmenityModel, amenities, RAccommodationAmenityModel } from '@repo/db';
import { createLogger } from '@repo/logger';
import {
    type AccommodationAmenityRelation,
    type AccommodationIdType as AccommodationId,
    type AmenitiesTypeEnum,
    type Amenity,
    type AmenityAccommodationListWrapper,
    type AmenityAddToAccommodationInput,
    AmenityAddToAccommodationInputSchema,
    AmenityAdminSearchSchema,
    type AmenityCreateInput,
    AmenityCreateInputSchema,
    type AmenityGetAccommodationsInput,
    AmenityGetAccommodationsInputSchema,
    type AmenityGetForAccommodationInput,
    AmenityGetForAccommodationInputSchema,
    type AmenityIdType as AmenityId,
    type AmenityListWrapper,
    type AmenityRemoveFromAccommodationInput,
    AmenityRemoveFromAccommodationInputSchema,
    type AmenitySearchForListOutput,
    type AmenitySearchInput,
    AmenitySearchInputSchema,
    AmenityUpdateInputSchema,
    LifecycleStatusEnum,
    ServiceErrorCode,
    VisibilityEnum
} from '@repo/schemas';
import { sql } from 'drizzle-orm';
import type { z } from 'zod';
import { BaseCrudRelatedService } from '../../base/base.crud.related.service';
import { getRevalidationService } from '../../revalidation/revalidation-init.js';
import type { ServiceOutput } from '../../types';
import { type Actor, type ServiceConfig, type ServiceContext, ServiceError } from '../../types';
import { resolveCatalogSort } from '../../utils/catalog-sort';
// generateAmenitySlug removed: JSONB name column dropped in SPEC-266 T-001.
import {
    checkCanAddAmenityToAccommodation,
    checkCanAdminList,
    checkCanCountAmenities,
    checkCanCreateAmenity,
    checkCanDeleteAmenity,
    checkCanGetAccommodationsByAmenity,
    checkCanGetAmenitiesForAccommodation,
    checkCanListAmenities,
    checkCanRemoveAmenityFromAccommodation,
    checkCanUpdateAmenity,
    checkCanViewAmenity
} from './amenity.permissions';

/** Junction-page cap for {@link AmenityService.getAccommodationsByAmenity} (unchanged by HOS-288). */
const ACCOMMODATIONS_BY_AMENITY_PAGE_SIZE = 100;

/**
 * Service for managing amenities and their relation to accommodations.
 * Implements CRUD and amenity-accommodation relation logic.
 * @extends BaseCrudRelatedService
 */
export class AmenityService extends BaseCrudRelatedService<
    Amenity,
    AmenityModel,
    RAccommodationAmenityModel,
    typeof AmenityCreateInputSchema,
    typeof AmenityUpdateInputSchema,
    typeof AmenitySearchInputSchema
> {
    static readonly ENTITY_NAME = 'amenity';
    protected readonly entityName = AmenityService.ENTITY_NAME;
    private static readonly revalidationLogger = createLogger('amenity-revalidation');
    protected readonly model: AmenityModel;

    protected readonly createSchema = AmenityCreateInputSchema;
    protected readonly updateSchema = AmenityUpdateInputSchema;
    protected readonly searchSchema = AmenitySearchInputSchema;
    /**
     * Admin search schema for amenity list filtering.
     * Uses default _executeAdminSearch() because all entity-specific filter fields
     * map directly to table column names (no JSONB extraction, field renames, or range filters needed).
     */
    protected readonly adminSearchSchema = AmenityAdminSearchSchema;

    protected getDefaultListRelations() {
        return undefined;
    }

    /**
     * Amenities are searched by `slug`.
     *
     * SPEC-266 dropped the `name` column — display labels now come from
     * `@repo/i18n`, keyed by slug — so the inherited `['name']` default
     * resolved to no column at all and `?search=` answered with the whole
     * catalogue (HOS-1117). `slug` is the one plain text column left, and it
     * is the i18n key, so it is also what an operator actually types.
     * Mirrors `PointOfInterestCategoryService`, in the same post-`name`
     * position.
     */
    protected override getSearchableColumns(): string[] {
        return ['slug'];
    }

    protected readonly accommodationModel: AccommodationModel;

    constructor(
        ctx: ServiceConfig,
        model?: AmenityModel,
        relatedModel?: RAccommodationAmenityModel,
        accommodationModel?: AccommodationModel
    ) {
        super(ctx, AmenityService.ENTITY_NAME, relatedModel);
        this.model = model ?? new AmenityModel();
        this.accommodationModel = accommodationModel ?? new AccommodationModel();
    }

    protected createDefaultRelatedModel(): RAccommodationAmenityModel {
        return new RAccommodationAmenityModel();
    }

    // --- Permission Hooks ---
    protected _canCreate(actor: Actor, _data: AmenityCreateInput): void {
        checkCanCreateAmenity(actor);
    }
    protected _canUpdate(actor: Actor, _entity: Amenity): void {
        checkCanUpdateAmenity(actor, _entity);
    }
    protected _canSoftDelete(actor: Actor, entity: Amenity): void {
        checkCanDeleteAmenity(actor, entity);
    }
    protected _canHardDelete(actor: Actor, entity: Amenity): void {
        checkCanDeleteAmenity(actor, entity);
    }
    protected _canRestore(actor: Actor, entity: Amenity): void {
        // HOS-3812: the admin restore route gates on AMENITY_DELETE (there is no
        // AMENITY_RESTORE), so the service asks for the very same permission.
        checkCanDeleteAmenity(actor, entity);
    }
    protected _canView(actor: Actor, entity: Amenity): void {
        checkCanViewAmenity(actor, entity);
    }
    protected _canList(actor: Actor): void {
        checkCanListAmenities(actor);
    }
    protected _canSearch(actor: Actor): void {
        checkCanListAmenities(actor);
    }
    protected _canCount(actor: Actor): void {
        checkCanCountAmenities(actor);
    }
    protected _canUpdateVisibility(
        actor: Actor,
        entity: Amenity,
        _newVisibility: VisibilityEnum
    ): void {
        checkCanUpdateAmenity(actor, entity);
    }
    protected _canAddAmenityToAccommodation(actor: Actor): void {
        checkCanAddAmenityToAccommodation(actor);
    }
    protected _canRemoveAmenityFromAccommodation(actor: Actor): void {
        checkCanRemoveAmenityFromAccommodation(actor);
    }
    /**
     * @inheritdoc
     * Verifies admin access via base class, then checks entity-specific permission.
     */
    protected async _canAdminList(actor: Actor): Promise<void> {
        await super._canAdminList(actor);
        checkCanAdminList(actor);
    }

    protected async _afterCreate(
        entity: Amenity,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<Amenity> {
        try {
            getRevalidationService()?.scheduleRevalidation({
                entityType: 'amenity'
            });
        } catch (error) {
            AmenityService.revalidationLogger.warn(
                { error, entityType: 'amenity' },
                'Revalidation scheduling failed (non-blocking)'
            );
        }
        return entity;
    }

    protected async _afterUpdate(
        entity: Amenity,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<Amenity> {
        try {
            getRevalidationService()?.scheduleRevalidation({
                entityType: 'amenity'
            });
        } catch (error) {
            AmenityService.revalidationLogger.warn(
                { error, entityType: 'amenity' },
                'Revalidation scheduling failed (non-blocking)'
            );
        }
        return entity;
    }

    protected async _afterUpdateVisibility(
        entity: Amenity,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<Amenity> {
        try {
            getRevalidationService()?.scheduleRevalidation({
                entityType: 'amenity'
            });
        } catch (error) {
            AmenityService.revalidationLogger.warn(
                { error, entityType: 'amenity' },
                'Revalidation scheduling failed (non-blocking)'
            );
        }
        return entity;
    }

    protected async _afterSoftDelete(
        result: { count: number },
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<{ count: number }> {
        try {
            getRevalidationService()?.scheduleRevalidation({
                entityType: 'amenity'
            });
        } catch (error) {
            AmenityService.revalidationLogger.warn(
                { error, entityType: 'amenity' },
                'Revalidation scheduling failed (non-blocking)'
            );
        }
        return result;
    }

    protected async _afterHardDelete(
        result: { count: number },
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<{ count: number }> {
        try {
            getRevalidationService()?.scheduleRevalidation({
                entityType: 'amenity'
            });
        } catch (error) {
            AmenityService.revalidationLogger.warn(
                { error, entityType: 'amenity' },
                'Revalidation scheduling failed (non-blocking)'
            );
        }
        return result;
    }

    protected async _afterRestore(
        result: { count: number },
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<{ count: number }> {
        try {
            getRevalidationService()?.scheduleRevalidation({
                entityType: 'amenity'
            });
        } catch (error) {
            AmenityService.revalidationLogger.warn(
                { error, entityType: 'amenity' },
                'Revalidation scheduling failed (non-blocking)'
            );
        }
        return result;
    }

    // Custom methods:
    /**
     * Retrieves all accommodations that have a specific amenity.
     *
     * HOS-288 — the PREDICATE-level twin of {@link FeatureService.getAccommodationsByFeature}
     * (the return contracts differ: this one projects a summary shape, the feature method
     * returns full `Accommodation` rows).
     * This method backs NO route today (`apps/api/src/routes/amenity/public/`
     * exposes only `getById` and `list`); it is hardened to match its twin so the
     * obvious future consumer (`GET /api/v1/public/amenities/:id/accommodations`)
     * cannot silently ship a leak. The `PUBLIC`/`ACTIVE` predicates are
     * load-bearing there: that prefix is in `PUBLIC_CACHE_ENDPOINTS`, the public
     * cache key carries NO Authorization component, and `cacheMiddleware` runs
     * BEFORE `authMiddleware` storing only 200/404 — so the first privileged 200
     * is replayed to every anonymous caller for the TTL, the permission gate is
     * DECORATIVE, and it is the RESPONSE that has to be anonymous-safe. That also
     * rules out owner-scoping, and "the audience is staff" does not hold:
     * `ACCOMMODATION_AMENITIES_EDIT` is held by the multi-tenant `RoleEnum.HOST`.
     * Long form + the open follow-up in
     * `getAccommodationsByAmenity.soft-delete.test.ts`.
     *
     * @param actor - The actor performing the action
     * @param params - The params containing the amenity ID
     * @param ctx - Optional service context carrying transaction and hookState.
     * @returns A ServiceOutput object containing an array of accommodations with the specified amenity, or an error if the amenity does not exist or the actor lacks permission.
     * @throws {ServiceError} If the actor lacks permission or the amenity does not exist.
     */
    public async getAccommodationsByAmenity(
        actor: Actor,
        params: AmenityGetAccommodationsInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<AmenityAccommodationListWrapper>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getAccommodationsByAmenity',
            input: { ...params, actor },
            schema: AmenityGetAccommodationsInputSchema,
            ctx,
            execute: async (validatedParams, actor) => {
                checkCanGetAccommodationsByAmenity(actor);
                const { amenityId } = validatedParams;
                const amenity = await this.model.findOne({ id: amenityId as AmenityId });
                if (!amenity) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Amenity not found');
                }
                // Step 1 — the amenity's accommodation ids, straight off the junction.
                const { items: relations } = await this.relatedModel.findAll(
                    { amenityId },
                    { page: 1, pageSize: ACCOMMODATIONS_BY_AMENITY_PAGE_SIZE }
                );

                const accommodationIds = [
                    ...new Set(
                        relations
                            .map(
                                (r) => (r as AccommodationAmenityRelation).accommodationId as string
                            )
                            .filter((id): id is string => typeof id === 'string' && id.length > 0)
                    )
                ];
                // Guard: `inArray(col, [])` is invalid SQL, and there is nothing to load.
                if (accommodationIds.length === 0) {
                    return { accommodations: [] };
                }

                // Step 2 — through AccommodationModel so its soft-delete default applies.
                // `deletedAt` deliberately absent: it would trip that default's escape hatch.
                const { items: accommodations } = await this.accommodationModel.findAll(
                    {
                        id: accommodationIds,
                        visibility: VisibilityEnum.PUBLIC,
                        lifecycleState: LifecycleStatusEnum.ACTIVE
                    },
                    { page: 1, pageSize: accommodationIds.length }
                );

                // Map to AccommodationSummary format with required fields
                const mappedAccommodations = accommodations.map((acc) => ({
                    id: acc.id,
                    slug: acc.slug ?? '',
                    name: acc.name,
                    summary: acc.summary ?? '',
                    isFeatured: acc.featuredByEntitlement,
                    averageRating: acc.averageRating ?? 0
                }));

                return { accommodations: mappedAccommodations };
            }
        });
    }
    /**
     * Retrieves all amenities for a given accommodation.
     * @param actor - The actor performing the action
     * @param params - The params containing the accommodation ID
     * @param ctx - Optional service context carrying transaction and hookState.
     * @returns A ServiceOutput object containing an array of amenities for the specified accommodation, or an error if the actor lacks permission.
     * @throws {ServiceError} If the actor lacks permission.
     */
    public async getAmenitiesForAccommodation(
        actor: Actor,
        params: AmenityGetForAccommodationInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<AmenityListWrapper>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getAmenitiesForAccommodation',
            input: { ...params, actor },
            schema: AmenityGetForAccommodationInputSchema,
            ctx,
            execute: async (validatedParams, actor) => {
                checkCanGetAmenitiesForAccommodation(actor);
                const { accommodationId } = validatedParams;
                // Single query with JOIN instead of 2 sequential queries
                const { items: relationsWithAmenity } =
                    await this.relatedModel.findAllWithRelations(
                        { amenity: true },
                        { accommodationId },
                        { page: 1, pageSize: 100 }
                    );

                const amenities = relationsWithAmenity
                    .filter((r) => 'amenity' in r && r.amenity != null)
                    .map((r) => (r as AccommodationAmenityRelation & { amenity: Amenity }).amenity)
                    .sort((a, b) => (b.displayWeight ?? 50) - (a.displayWeight ?? 50));

                return { amenities };
            }
        });
    }
    /**
     * Adds an amenity to an accommodation, ensuring validation, permissions, and uniqueness.
     * @param actor - The actor performing the action
     * @param params - The params required to add the amenity to the accommodation
     * @param ctx - Optional service context carrying transaction and hookState.
     * @returns A ServiceOutput object containing the created relation if successful, or an error if the operation fails.
     * @throws {ServiceError} If the actor lacks permission, the amenity or accommodation does not exist, or the relation already exists.
     */
    public async addAmenityToAccommodation(
        actor: Actor,
        params: AmenityAddToAccommodationInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ relation: AccommodationAmenityRelation }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'addAmenityToAccommodation',
            input: { ...params, actor },
            schema: AmenityAddToAccommodationInputSchema,
            ctx,
            execute: async (validatedParams, actor) => {
                await this._canAddAmenityToAccommodation(actor);
                const {
                    accommodationId,
                    amenityId,
                    isOptional = false,
                    additionalCost,
                    additionalCostPercent,
                    scope,
                    availability
                } = validatedParams;
                // Verify amenity exists AND is live: `findOne` does not filter
                // `deletedAt`, and this adds a NEW link, so a retired catalog row
                // is refused like a missing one (HOS-2067).
                const amenity = await this.model.findOne({ id: amenityId as AmenityId });
                if (!amenity || amenity.deletedAt) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Amenity not found');
                }
                const accommodation = await this.accommodationModel.findOne({
                    id: accommodationId as AccommodationId
                });
                if (!accommodation) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
                }
                // Verify that the relation does not already exist
                const existing = await this.relatedModel.findOne({
                    accommodationId: accommodationId as AccommodationId,
                    amenityId: amenityId as AmenityId
                });
                if (existing) {
                    throw new ServiceError(
                        ServiceErrorCode.ALREADY_EXISTS,
                        'Amenity already added to accommodation'
                    );
                }
                // Create the relation
                const relation = await this.relatedModel.create({
                    accommodationId: accommodationId as AccommodationId,
                    amenityId: amenityId as AmenityId,
                    isOptional,
                    additionalCost,
                    additionalCostPercent,
                    // HOS-2058: declared relation attributes; absent = NULL (not declared).
                    scope: scope ?? null,
                    availability: availability ?? null
                });
                return { relation };
            }
        });
    }
    /**
     * Removes an amenity from an accommodation.
     * @param actor - The actor performing the action
     * @param params - The params required to remove the amenity from the accommodation
     * @param ctx - Optional service context carrying transaction and hookState.
     * @returns A ServiceOutput object containing the deleted relation if successful, or an error if the operation fails.
     * @throws {ServiceError} If the actor lacks permission, the amenity or relation does not exist, or the deletion fails.
     */
    public async removeAmenityFromAccommodation(
        actor: Actor,
        params: AmenityRemoveFromAccommodationInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ relation: AccommodationAmenityRelation }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'removeAmenityFromAccommodation',
            input: { ...params, actor },
            schema: AmenityRemoveFromAccommodationInputSchema,
            ctx,
            execute: async (validatedParams, actor) => {
                await this._canRemoveAmenityFromAccommodation(actor);
                const { accommodationId, amenityId } = validatedParams;
                // Verify relation exists (implies amenity exists, no separate check needed)
                const existing = await this.relatedModel.findOne({
                    accommodationId: accommodationId as AccommodationId,
                    amenityId: amenityId as AmenityId
                });
                if (!existing) {
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        'Amenity relation not found for this accommodation'
                    );
                }
                // Remove relation using softDelete and ensure it returns non-null
                const softDeleted = await this.relatedModel.softDelete(
                    {
                        accommodationId: accommodationId as AccommodationId,
                        amenityId: amenityId as AmenityId
                    },
                    actor.id
                );
                if (!softDeleted) {
                    throw new ServiceError(
                        ServiceErrorCode.INTERNAL_ERROR,
                        'Failed to delete amenity relation'
                    );
                }
                return {
                    relation: {
                        ...existing,
                        deletedAt: new Date()
                    }
                };
            }
        });
    }

    /**
     * Executes a search for amenities based on the provided parameters and actor.
     *
     * The `name` filter is a plain text search term applied against the amenity
     * `slug` column via a case-insensitive partial match (`slug ILIKE %term%`).
     * The JSONB `name` column was dropped in SPEC-266 T-001; slug is now the
     * single searchable text identifier.
     *
     * @param params - The search parameters (filters, pagination, sorting).
     * @param _actor - The actor performing the search.
     * @returns An object containing the search results, page, pageSize, and total count.
     */
    protected async _executeSearch(params: AmenitySearchInput, _actor: Actor, ctx: ServiceContext) {
        const {
            sortBy: _sortBy,
            sortOrder: _sortOrder,
            q: _q,
            searchInDescription: _searchInDescription,
            fuzzySearch: _fuzzySearch,
            groupByCategory: _groupByCategory,
            applicableVertical,
            ...filterParams
        } = params;
        // BaseCrudRead.search strips page/pageSize/sortBy/sortOrder from params
        // before reaching this hook (SPEC-088) and re-publishes them via
        // ctx.pagination. Read from ctx so the caller-provided pageSize is used
        // instead of falling back to the destructuring default of 10.
        const page = ctx.pagination?.page ?? 1;
        const pageSize = ctx.pagination?.pageSize ?? 10;
        // The JSONB name column was dropped in SPEC-266 T-001. Text search is now
        // done via the slug field (exact match via filterParams) or the q parameter
        // (handled upstream). safeIlike on slug is available for future extension.

        // SPEC-266 T-005: array containment filter for applicable_verticals.
        // buildWhereClause cannot handle text[] containment, so we build the
        // SQL condition manually and pass it as additionalConditions.
        const additionalConditions = applicableVertical
            ? [sql`${applicableVertical} = ANY(${amenities.applicableVerticals})`]
            : undefined;

        // AmenityModel applies no soft-delete default, so a retired catalog row
        // (data migration 0147) would otherwise reach the public filters.
        return this.model.findAll(
            { ...filterParams, deletedAt: null },
            {
                page,
                pageSize,
                // HOS-2068: allow-listed sort only, with a deterministic tie-break.
                ...resolveCatalogSort({ pagination: ctx.pagination })
            },
            additionalConditions
        );
    }

    /**
     * Searches for amenities with accommodation counts.
     * Uses a single batch COUNT query instead of N+1 individual queries.
     *
     * The `name` filter is a plain text search term applied against the amenity
     * `slug` column via a case-insensitive partial match (`slug ILIKE %term%`).
     * The JSONB `name` column was dropped in SPEC-266 T-001; slug is now the
     * single searchable text identifier.
     *
     * @param actor - The actor performing the action
     * @param params - The search parameters
     * @param ctx - Optional service context carrying transaction and hookState.
     * @returns Amenities with accommodation counts
     */
    public async searchForList(
        actor: Actor,
        params: AmenitySearchInput,
        _ctx?: ServiceContext
    ): Promise<AmenitySearchForListOutput> {
        await this._canSearch(actor);
        const {
            page = 1,
            pageSize = 10,
            sortBy: _sortBy,
            sortOrder: _sortOrder,
            q: _q,
            searchInDescription: _searchInDescription,
            fuzzySearch: _fuzzySearch,
            groupByCategory: _groupByCategory,
            applicableVertical,
            ...filterParams
        } = params;

        // The JSONB name column was dropped in SPEC-266 T-001. Text search is now
        // done via the slug field (exact match via filterParams). safeIlike on
        // amenities.slug is available for callers that need partial slug matching.

        // SPEC-266 T-005: array containment filter for applicable_verticals.
        const additionalConditions = applicableVertical
            ? [sql`${applicableVertical} = ANY(${amenities.applicableVerticals})`]
            : undefined;

        const result = await this.model.findAll(
            filterParams,
            { page, pageSize },
            additionalConditions
        );

        // Batch fetch accommodation counts in a single query instead of N+1
        const amenityIds = result.items.map((amenity) => amenity.id as string);
        const countsMap = await this.relatedModel.countAccommodationsByAmenityIds(amenityIds);

        const itemsWithCounts = result.items.map((amenity) => ({
            ...amenity,
            accommodationCount: countsMap.get(amenity.id as string) ?? 0
        }));

        return {
            data: itemsWithCounts,
            pagination: {
                page,
                pageSize,
                total: result.total,
                totalPages: Math.ceil(result.total / pageSize),
                hasNextPage: page * pageSize < result.total,
                hasPreviousPage: page > 1
            }
        };
    }

    /**
     * Executes a count of amenities based on the provided parameters and actor.
     *
     * The `name` filter is a plain text search term applied against the amenity
     * `slug` column via a case-insensitive partial match (`slug ILIKE %term%`).
     * The JSONB `name` column was dropped in SPEC-266 T-001; slug is now the
     * single searchable text identifier.
     *
     * @param params - The search parameters (filters).
     * @param _actor - The actor performing the count.
     * @returns An object containing the count of amenities.
     */
    protected async _executeCount(params: AmenitySearchInput, _actor: Actor, _ctx: ServiceContext) {
        const {
            page: _page,
            pageSize: _pageSize,
            sortBy: _sortBy,
            sortOrder: _sortOrder,
            q: _q,
            searchInDescription: _searchInDescription,
            fuzzySearch: _fuzzySearch,
            groupByCategory: _groupByCategory,
            applicableVertical,
            ...filterParams
        } = params;
        // The JSONB name column was dropped in SPEC-266 T-001. Text search is now
        // done via the slug field (exact match via filterParams). safeIlike on
        // amenities.slug is available for callers that need partial slug matching.

        // SPEC-266 T-005: array containment filter for applicable_verticals.
        const additionalConditions = applicableVertical
            ? [sql`${applicableVertical} = ANY(${amenities.applicableVerticals})`]
            : undefined;

        // Mirrors _executeSearch: retired catalog rows are not counted either.
        const count = await this.model.count(
            { ...filterParams, deletedAt: null },
            { additionalConditions }
        );
        return { count };
    }

    /**
     * Lifecycle hook: normalizes input before creating an amenity.
     * Slug must be provided explicitly; auto-generation from name is no longer
     * possible because the JSONB `name` column was dropped in SPEC-266 T-001.
     */
    protected async _beforeCreate(
        data: z.infer<typeof AmenityCreateInputSchema>,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<Partial<Amenity>> {
        const slug = data.slug;
        // Cast type to AmenitiesTypeEnum
        const type = data.type as AmenitiesTypeEnum;
        return { ...data, slug, type };
    }

    /**
     * Lifecycle hook: normalizes input before updating an amenity.
     * Slug must be provided explicitly; auto-generation from name is no longer
     * possible because the JSONB `name` column was dropped in SPEC-266 T-001.
     */
    protected async _beforeUpdate(
        data: z.infer<typeof AmenityUpdateInputSchema>,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<Partial<Amenity>> {
        const slug = data.slug;
        const type = data.type ? (data.type as AmenitiesTypeEnum) : undefined;
        return { ...data, slug, type };
    }
}
