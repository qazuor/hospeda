import {
    buildSearchCondition,
    DestinationModel,
    PoiCategoryModel,
    PointOfInterestModel,
    pointsOfInterest,
    RDestinationPointOfInterestModel,
    RPoiCategoryModel
} from '@repo/db';
import type {
    CountResponse,
    Destination,
    DestinationIdType,
    DestinationPointOfInterestRelation,
    PointOfInterest,
    PointOfInterestCategoryRelation,
    PointOfInterestIdType
} from '@repo/schemas';
import {
    type DestinationIdsByPointOfInterestSlugsInput,
    DestinationIdsByPointOfInterestSlugsInputSchema,
    type DestinationIdsByPointOfInterestSlugsOutput,
    type DestinationsByPointOfInterestInput,
    DestinationsByPointOfInterestInputSchema,
    LifecycleStatusEnum,
    type NearbyPoi,
    NearbyPoiSchema,
    type PointOfInterestAddToDestinationInput,
    PointOfInterestAddToDestinationInputSchema,
    type PointOfInterestAdminSearch,
    PointOfInterestAdminSearchSchema,
    PointOfInterestCreateInputSchema,
    PointOfInterestDestinationRelationEnum,
    type PointOfInterestListWithCountsResponse,
    type PointOfInterestRemoveFromDestinationInput,
    PointOfInterestRemoveFromDestinationInputSchema,
    type PointOfInterestSearchInput,
    PointOfInterestSearchInputSchema,
    type PointOfInterestUpdateDestinationRelationInput,
    PointOfInterestUpdateDestinationRelationInputSchema,
    PointOfInterestUpdateInputSchema,
    type PointsOfInterestByDestinationInput,
    PointsOfInterestByDestinationInputSchema,
    ServiceErrorCode
} from '@repo/schemas';
import { inArray, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { BaseCrudRelatedService } from '../../base/base.crud.related.service';
import type { CrudNormalizersFromSchemas } from '../../base/base.crud.types';
import { getRevalidationService } from '../../revalidation';
import {
    type Actor,
    type AdminSearchExecuteParams,
    type PaginatedListOutput,
    type ServiceConfig,
    type ServiceContext,
    ServiceError,
    type ServiceOutput
} from '../../types';
import {
    NEARBY_POI_ABSOLUTE_MAX_RADIUS_KM,
    NEARBY_POI_CANDIDATE_LIMIT,
    rankNearbyPois
} from './point-of-interest.nearby-relevance';
import {
    normalizeCreateInput,
    normalizeListInput,
    normalizeUpdateInput,
    normalizeViewInput
} from './point-of-interest.normalizers';
import {
    checkCanAdminList,
    checkCanCreatePointOfInterest,
    checkCanDeletePointOfInterest,
    checkCanListPointsOfInterest,
    checkCanRestorePointOfInterest,
    checkCanUpdatePointOfInterest,
    checkCanViewPointOfInterest
} from './point-of-interest.permissions';

/**
 * Page size used when resolving a POI's destination relations for a cache
 * purge. `MAX_PAGE_SIZE` in `@repo/db`'s base model, which is the ceiling
 * `findAll` clamps to — asking for more silently gets this anyway.
 *
 * NOT the model default (20): a POI belongs to an unbounded number of
 * destinations, and truncating the list produces a purge that reports success
 * while leaving destination pages stale.
 */
const REVALIDATION_RELATION_PAGE_SIZE = 200;
/**
 * Upper bound for a single destination's POI-relation lookup in
 * {@link PointOfInterestService.resolveDestinationIdFilter}, and for the
 * per-page destination-count aggregation in
 * {@link PointOfInterestService.searchForList}. The base model caps
 * `pageSize` at `MAX_PAGE_SIZE` (200), so this pulls the full relation set
 * (not the default page of 20) and keeps the `destinationId` id-filter and
 * the `destinationCount` totals complete. A single destination realistically
 * never has this many POIs; and for the `searchForList` count aggregation the
 * worst case is `pageSize` (capped at 100 by the search schema) times the
 * average destinations-per-POI, so 200 covers it unless a POI maps to more
 * than ~2 destinations on average — not a real-world case for this catalog.
 */
const DESTINATION_RELATIONS_PAGE_SIZE = 200;

/**
 * Upper bound for the `categoryId`/`categorySlug` filter's candidate-POI
 * lookup in {@link PointOfInterestService.resolveCategoryIdFilter} (mirrors
 * `PointOfInterestCategoryService`'s `POI_CATEGORY_RELATIONS_PAGE_SIZE`
 * precedent). Without an explicit `pageSize`, `findAll` defaults to
 * `DEFAULT_PAGE_SIZE` (20), silently truncating the candidate id list once
 * more than 20 POIs share a category (HOS-139 judgment-day INFO).
 */
const POI_CATEGORY_RELATIONS_PAGE_SIZE = 200;

/**
 * Input schema for {@link PointOfInterestService.getNearby} (HOS-145 T-003).
 * Not published as a shared `@repo/schemas` schema: it is purely a
 * service-level RO-RO input (no HTTP layer parses it directly — callers like
 * the future HOS-146/147 routes coerce/validate their own query params
 * first), mirroring the inline `z.object()` schemas already used elsewhere
 * in this package for one-off method inputs (e.g. `tag.service.ts`,
 * `eventLocation.service.ts`).
 */
const GetNearbyPoisInputSchema = z.object({
    lat: z.number(),
    long: z.number(),
    radiusKm: z.number().positive().max(20),
    limit: z.number().int().positive().max(50)
});

/**
 * Input schema for {@link PointOfInterestService.getNearbyRanked} (HOS-327).
 * Same service-level RO-RO convention as {@link GetNearbyPoisInputSchema}.
 *
 * `radiusCapKm` is OPTIONAL and is a ceiling, not a radius: the effective
 * radius is per-POI and derived from its editorial weight. Its 20km upper
 * bound mirrors the public `NearbyPoiQuerySchema` so a caller cannot use this
 * method to reach further than the HTTP surface allows.
 */
const GetNearbyRankedPoisInputSchema = z.object({
    lat: z.number(),
    long: z.number(),
    limit: z.number().int().positive().max(50),
    radiusCapKm: z.number().positive().max(20).optional()
});

/**
 * Service for managing points of interest (HOS-113). Implements business
 * logic, permissions, and hooks for PointOfInterest entities, mirroring
 * `AttractionService`'s core CRUD shape. Coordinates read + destination
 * relation management + slug resolution; write access is seed-driven in
 * Phase 1 (no admin CRUD routes — HOS-113 OQ-6/NG-5), but the service
 * itself is built read+write capable so that follow-up is additive.
 *
 * @extends BaseCrudRelatedService
 */
export class PointOfInterestService extends BaseCrudRelatedService<
    PointOfInterest,
    PointOfInterestModel,
    RDestinationPointOfInterestModel,
    typeof PointOfInterestCreateInputSchema,
    typeof PointOfInterestUpdateInputSchema,
    typeof PointOfInterestSearchInputSchema
> {
    static readonly ENTITY_NAME = 'pointOfInterest';
    protected readonly entityName = PointOfInterestService.ENTITY_NAME;
    public readonly model: PointOfInterestModel;

    public readonly createSchema = PointOfInterestCreateInputSchema;
    public readonly updateSchema = PointOfInterestUpdateInputSchema;
    public readonly searchSchema = PointOfInterestSearchInputSchema;
    /**
     * HOS-144 regression fix (HOS-143 gap): `adminList()` throws
     * `CONFIGURATION_ERROR` when `adminSearchSchema` is unset (see
     * `BaseCrudRead.adminList`). Unlike `AmenityService`/`AttractionService`,
     * this schema is NOT safe to pair with the base `_executeAdminSearch`
     * default: `destinationId`/`categoryId` are M2M join-table filters, not
     * plain columns on `points_of_interest` (same reason `buildSearchWhere`
     * excludes them — see its docstring). `_executeAdminSearch` is overridden
     * below to resolve them the same way `_executeSearch` does.
     */
    public readonly adminSearchSchema = PointOfInterestAdminSearchSchema;

    // -----------------------------------------------------------------------
    // Edge cache revalidation (HOS-369 W2-4)
    // -----------------------------------------------------------------------

    /**
     * Every destination that shows this POI, as slugs, for the purge payload.
     *
     * The relation is genuinely many-to-many
     * (`r_destination_point_of_interest`), and the destination detail page
     * renders its POIs, so ONE POI edit has to evict N destination pages.
     *
     * **`pageSize` is passed explicitly and that is load-bearing.** `findAll`
     * defaults to 20 rows (`DEFAULT_PAGE_SIZE` in `base.model.ts`). Colón alone
     * carries 57 POIs, and the reverse direction is just as unbounded — so the
     * default would have purged the first 20 destinations and left the rest
     * stale, silently, because the purge still reports success. When the
     * relation count exceeds even the 200-row cap the shortfall is logged
     * rather than swallowed: a partial purge that nobody can see is the exact
     * failure mode this whole wave exists to avoid.
     *
     * @param pointOfInterestId - The changed POI.
     * @returns Destination slugs, possibly empty.
     */
    private async _resolveDestinationSlugsForRevalidation(
        pointOfInterestId: string
    ): Promise<readonly string[]> {
        const { items: relations, total } = await this.relatedModel.findAll(
            { pointOfInterestId },
            { pageSize: REVALIDATION_RELATION_PAGE_SIZE }
        );

        if (total > relations.length) {
            this.logger.warn(
                { pointOfInterestId, total, fetched: relations.length },
                'POI has more destination relations than the purge page size; some destination pages will stay stale until their TTL expires'
            );
        }

        const destinationIds = relations
            .map((relation) => (relation as { destinationId?: unknown }).destinationId)
            .filter((id): id is string => typeof id === 'string' && id.length > 0);

        if (destinationIds.length === 0) return [];

        const destinations = await Promise.all(
            destinationIds.map((id) => this.destinationModel.findById(id))
        );

        return destinations
            .map((destination) => (destination as { slug?: unknown } | null)?.slug)
            .filter((slug): slug is string => typeof slug === 'string' && slug.length > 0);
    }

    /**
     * Schedule a cache purge for this POI and every destination showing it.
     *
     * Never blocking: revalidation is a side effect of a content write, and a
     * Cloudflare outage must not fail the write that triggered it.
     *
     * @param entity - The POI as it now stands after the write.
     * @param extraDestinationSlugs - Destinations that must be purged even
     *   though the live relation table no longer links them to this POI. Only
     *   `removePointOfInterestFromDestination` needs this: by the time the
     *   purge runs the link row is gone, so the destination whose page still
     *   renders the POI is precisely the one
     *   {@link _resolveDestinationSlugsForRevalidation} can no longer see.
     */
    private async _schedulePointOfInterestRevalidation(
        entity: PointOfInterest,
        extraDestinationSlugs: readonly string[] = []
    ): Promise<void> {
        try {
            const linkedSlugs = await this._resolveDestinationSlugsForRevalidation(entity.id);
            const destinationSlugs = [...new Set([...linkedSlugs, ...extraDestinationSlugs])];

            getRevalidationService()?.scheduleRevalidation({
                entityType: 'pointOfInterest',
                id: entity.id,
                slug: entity.slug,
                destinationSlugs
            });
        } catch (error) {
            this.logger.warn(
                { error, entityType: 'pointOfInterest' },
                'Revalidation scheduling failed (non-blocking)'
            );
        }
    }

    /**
     * Schedule a cache purge after a POI ↔ destination LINK changes.
     *
     * Editing the link mutates the destination detail page just as surely as
     * editing the POI itself does — the page renders its POI list server-side,
     * and that list is `PRIMARY`-only, so even a `PRIMARY`/`NEARBY` flip adds
     * or removes an entry. Linking, unlinking, and re-kinding therefore all
     * have to purge, and until HOS-369 none of them did: only `_afterCreate`
     * and `_afterUpdate` on the POI row were wired up, leaving relation edits
     * to sit stale behind the edge cache until the TTL expired.
     *
     * @param pointOfInterest - The POI on either side of the changed link.
     * @param destinationSlug - The destination on the other side, passed
     *   explicitly so an unlink still purges the page it just changed.
     */
    private async _scheduleRelationRevalidation(
        pointOfInterest: PointOfInterest,
        destinationSlug: string | undefined
    ): Promise<void> {
        await this._schedulePointOfInterestRevalidation(
            pointOfInterest,
            destinationSlug ? [destinationSlug] : []
        );
    }

    protected async _afterCreate(entity: PointOfInterest): Promise<PointOfInterest> {
        await this._schedulePointOfInterestRevalidation(entity);
        return entity;
    }

    protected async _afterUpdate(entity: PointOfInterest): Promise<PointOfInterest> {
        await this._schedulePointOfInterestRevalidation(entity);
        return entity;
    }

    protected getDefaultListRelations() {
        return undefined;
    }

    /**
     * Returns the columns to search against when the `search` query param is
     * provided. Points of interest are searched by `slug` and `description`
     * — there is NO `name` column (HOS-113 OQ-2).
     */
    protected override getSearchableColumns(): string[] {
        return ['slug', 'description'];
    }

    protected readonly destinationModel: DestinationModel;
    /**
     * Category catalog model, used to resolve `categorySlug` search filters
     * to a `categoryId` (HOS-139 spec §6.5/§7.2). Injectable for tests,
     * mirroring `destinationModel`'s optional-constructor-param shape.
     */
    protected readonly categoryModel: PoiCategoryModel;
    /**
     * `r_poi_category` join model, used to resolve the `categoryId`/
     * `categorySlug` search filter to an `id IN (...)` condition (HOS-139
     * spec §6.5) — mirrors `relatedModel`'s (`r_destination_point_of_interest`)
     * role for the `destinationId` filter, but is a SEPARATE model since a
     * POI's category relation is unrelated to its destination relation.
     */
    protected readonly categoryRelatedModel: RPoiCategoryModel;
    protected normalizers: CrudNormalizersFromSchemas<
        typeof PointOfInterestCreateInputSchema,
        typeof PointOfInterestUpdateInputSchema,
        typeof PointOfInterestSearchInputSchema
    > = {
        create: normalizeCreateInput,
        update: normalizeUpdateInput,
        list: normalizeListInput,
        view: normalizeViewInput
    };

    constructor(
        ctx: ServiceConfig,
        model?: PointOfInterestModel,
        relatedModel?: RDestinationPointOfInterestModel,
        destinationModel?: DestinationModel,
        categoryModel?: PoiCategoryModel,
        categoryRelatedModel?: RPoiCategoryModel
    ) {
        super(ctx, PointOfInterestService.ENTITY_NAME, relatedModel);
        this.model = model ?? new PointOfInterestModel();
        this.destinationModel = destinationModel ?? new DestinationModel();
        this.categoryModel = categoryModel ?? new PoiCategoryModel();
        this.categoryRelatedModel = categoryRelatedModel ?? new RPoiCategoryModel();
    }

    protected _canCreate(actor: Actor): void {
        checkCanCreatePointOfInterest(actor);
    }
    protected _canUpdate(actor: Actor): void {
        checkCanUpdatePointOfInterest(actor);
    }
    protected _canDelete(actor: Actor): void {
        checkCanDeletePointOfInterest(actor);
    }
    protected _canView(actor: Actor, entity: PointOfInterest): void {
        checkCanViewPointOfInterest(actor, entity);
    }
    protected _canList(actor: Actor): void {
        checkCanListPointsOfInterest(actor);
    }
    protected _canSearch(actor: Actor): void {
        checkCanListPointsOfInterest(actor);
    }
    protected _canCount(actor: Actor): void {
        checkCanListPointsOfInterest(actor);
    }
    protected _canSoftDelete(actor: Actor): void {
        checkCanDeletePointOfInterest(actor);
    }
    protected _canHardDelete(actor: Actor): void {
        checkCanDeletePointOfInterest(actor);
    }
    protected _canRestore(actor: Actor): void {
        checkCanRestorePointOfInterest(actor);
    }
    protected _canUpdateVisibility(
        actor: Actor,
        _entity: PointOfInterest,
        _newVisibility?: unknown
    ): void {
        checkCanUpdatePointOfInterest(actor);
    }
    protected _canAddPointOfInterestToDestination(actor: Actor): void {
        checkCanCreatePointOfInterest(actor);
    }
    protected _canRemovePointOfInterestFromDestination(actor: Actor): void {
        checkCanDeletePointOfInterest(actor);
    }
    /**
     * Permission hook for {@link updatePointOfInterestDestinationRelation}
     * (HOS-143 T-005, Decision 1). Deliberately delegates to
     * `checkCanUpdatePointOfInterest` — the same `POINT_OF_INTEREST_UPDATE`
     * checker used by `_canUpdate` — rather than introducing a dedicated
     * `DESTINATION_POINT_OF_INTEREST_MANAGE` permission, to keep this file's
     * `POINT_OF_INTEREST_*`-only consistency (see
     * `point-of-interest.permissions.ts`'s file-level deviation note).
     */
    protected _canUpdatePointOfInterestDestinationRelation(actor: Actor): void {
        checkCanUpdatePointOfInterest(actor);
    }
    /**
     * @inheritdoc
     * Verifies admin access via base class, then checks entity-specific permission.
     */
    protected async _canAdminList(actor: Actor): Promise<void> {
        await super._canAdminList(actor);
        checkCanAdminList(actor);
    }
    protected createDefaultRelatedModel(): RDestinationPointOfInterestModel {
        return new RDestinationPointOfInterestModel();
    }

    /**
     * Adds a point of interest to a destination, ensuring validation,
     * permissions, and uniqueness (HOS-113 OQ-1, M2M). Optimized to run
     * existence checks in parallel. Mirrors
     * `AttractionService.addAttractionToDestination`.
     * @param actor - The actor performing the action
     * @param params - The params required to add the POI to the destination
     * @param ctx - Optional service context carrying transaction and hookState.
     */
    public async addPointOfInterestToDestination(
        actor: Actor,
        params: PointOfInterestAddToDestinationInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ relation: DestinationPointOfInterestRelation }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'addPointOfInterestToDestination',
            input: { ...params, actor },
            schema: PointOfInterestAddToDestinationInputSchema,
            ctx,
            execute: async (validatedParams, actor, execCtx) => {
                await this._canAddPointOfInterestToDestination(actor);
                const {
                    destinationId,
                    pointOfInterestId,
                    relation: relationKind
                } = validatedParams;

                // Run all existence checks in parallel for better performance.
                // `execCtx?.tx` is threaded so these reads participate in a
                // caller-provided transaction boundary (HOS-126).
                const [pointOfInterest, destination, existing] = await Promise.all([
                    this.model.findOne(
                        { id: pointOfInterestId as PointOfInterestIdType },
                        execCtx?.tx
                    ),
                    this.destinationModel.findOne(
                        { id: destinationId as DestinationIdType },
                        execCtx?.tx
                    ),
                    this.relatedModel.findOne(
                        {
                            destinationId: destinationId as DestinationIdType,
                            pointOfInterestId: pointOfInterestId as PointOfInterestIdType
                        },
                        execCtx?.tx
                    )
                ]);

                if (!pointOfInterest) {
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        'Point of interest not found'
                    );
                }
                if (!destination) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Destination not found');
                }
                if (existing) {
                    throw new ServiceError(
                        ServiceErrorCode.ALREADY_EXISTS,
                        'Point of interest already added to destination'
                    );
                }

                // Create the relation (HOS-140: relationKind defaults to
                // PRIMARY in the Zod schema when omitted)
                const relation = await this.relatedModel.create(
                    {
                        destinationId: destinationId as DestinationIdType,
                        pointOfInterestId: pointOfInterestId as PointOfInterestIdType,
                        relation: relationKind
                    },
                    execCtx?.tx
                );

                // If the model returns just an id or number, fetch the full relation
                let fullRelation = relation;
                if (typeof relation === 'number' || typeof relation === 'string' || !relation) {
                    const found = await this.relatedModel.findOne(
                        {
                            destinationId: destinationId as DestinationIdType,
                            pointOfInterestId: pointOfInterestId as PointOfInterestIdType
                        },
                        execCtx?.tx
                    );
                    if (!found) {
                        throw new ServiceError(
                            ServiceErrorCode.INTERNAL_ERROR,
                            'Failed to create relation'
                        );
                    }
                    fullRelation = found;
                }

                await this._scheduleRelationRevalidation(
                    pointOfInterest as PointOfInterest,
                    (destination as { slug?: string }).slug
                );

                return { relation: fullRelation as DestinationPointOfInterestRelation };
            }
        });
    }

    /**
     * Removes a point of interest from a destination.
     * @param actor - The actor performing the action
     * @param params - The params required to remove the POI from the destination
     * @param ctx - Optional service context carrying transaction and hookState.
     */
    public async removePointOfInterestFromDestination(
        actor: Actor,
        params: PointOfInterestRemoveFromDestinationInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ relation: DestinationPointOfInterestRelation }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'removePointOfInterestFromDestination',
            input: { ...params, actor },
            schema: PointOfInterestRemoveFromDestinationInputSchema,
            ctx,
            execute: async (validatedParams, actor, execCtx) => {
                await this._canRemovePointOfInterestFromDestination(actor);
                const { destinationId, pointOfInterestId } = validatedParams;
                // Verify point of interest exists. `execCtx?.tx` is threaded so
                // these reads/writes participate in a caller-provided
                // transaction boundary (HOS-126).
                const pointOfInterest = await this.model.findOne(
                    { id: pointOfInterestId as PointOfInterestIdType },
                    execCtx?.tx
                );
                if (!pointOfInterest) {
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        'Point of interest not found'
                    );
                }
                const destination = await this.destinationModel.findOne(
                    { id: destinationId as DestinationIdType },
                    execCtx?.tx
                );
                if (!destination) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Destination not found');
                }
                // Verify that the relation exists
                const existing = await this.relatedModel.findOne(
                    {
                        destinationId: destinationId as DestinationIdType,
                        pointOfInterestId: pointOfInterestId as PointOfInterestIdType
                    },
                    execCtx?.tx
                );
                if (!existing) {
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        'Point of interest relation not found for this destination'
                    );
                }
                // Remove the relation.
                //
                // `hardDelete`, not `softDelete`: this is a pure join table with
                // three columns and no `deleted_at`, and `BaseModel.softDelete`
                // THROWS on a table without one. Every unlink used to fail with
                // a DbError from the model layer, unconditionally — the unit
                // tests missed it because they mock the model and hand back a
                // relation, so the stub succeeded where the real model cannot.
                // A join row also has no history worth preserving: the link
                // either exists or it does not.
                const deletedCount = await this.relatedModel.hardDelete(
                    {
                        destinationId: destinationId as DestinationIdType,
                        pointOfInterestId: pointOfInterestId as PointOfInterestIdType
                    },
                    execCtx?.tx
                );

                if (deletedCount === 0) {
                    throw new ServiceError(
                        ServiceErrorCode.INTERNAL_ERROR,
                        'Failed to remove relation'
                    );
                }

                // Purged only once the delete is confirmed: a no-op delete
                // changed no page, so there is nothing to evict.
                await this._scheduleRelationRevalidation(
                    pointOfInterest as PointOfInterest,
                    (destination as { slug?: string }).slug
                );

                // `existing` — the row as it was BEFORE the delete, already read
                // above for the NOT_FOUND guard. The caller is told what was
                // removed, which is the only shape that still means anything:
                // re-reading the row after a hard delete can only ever return
                // null. The old code did exactly that re-read (correct under a
                // soft delete, where the row survives) and would now throw
                // INTERNAL_ERROR on every successful unlink.
                return { relation: existing as DestinationPointOfInterestRelation };
            }
        });
    }

    /**
     * Updates the `relation` kind (`PRIMARY`/`NEARBY`, HOS-140) of an
     * EXISTING point-of-interest-destination link (HOS-143 T-005). Mirrors
     * {@link addPointOfInterestToDestination}'s parallel existence-check
     * shape, but never creates the relation row — if the POI, the
     * destination, or the relation itself does not already exist, this
     * throws `NOT_FOUND` rather than silently creating it (AC-4). Use
     * {@link addPointOfInterestToDestination} to create a new link.
     * @param actor - The actor performing the action
     * @param params - The destination/POI pair and the new `relation` kind
     * @param ctx - Optional service context carrying transaction and hookState.
     */
    public async updatePointOfInterestDestinationRelation(
        actor: Actor,
        params: PointOfInterestUpdateDestinationRelationInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ relation: DestinationPointOfInterestRelation }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'updatePointOfInterestDestinationRelation',
            input: { ...params, actor },
            schema: PointOfInterestUpdateDestinationRelationInputSchema,
            ctx,
            execute: async (validatedParams, actor) => {
                await this._canUpdatePointOfInterestDestinationRelation(actor);
                const {
                    destinationId,
                    pointOfInterestId,
                    relation: relationKind
                } = validatedParams;

                // Run all existence checks in parallel for better performance
                const [pointOfInterest, destination, existing] = await Promise.all([
                    this.model.findOne({ id: pointOfInterestId as PointOfInterestIdType }),
                    this.destinationModel.findOne({ id: destinationId as DestinationIdType }),
                    this.relatedModel.findOne({
                        destinationId: destinationId as DestinationIdType,
                        pointOfInterestId: pointOfInterestId as PointOfInterestIdType
                    })
                ]);

                if (!pointOfInterest) {
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        'Point of interest not found'
                    );
                }
                if (!destination) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Destination not found');
                }
                if (!existing) {
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        'Point of interest relation not found for this destination'
                    );
                }

                // Update the relation kind. Does NOT create the row — the
                // existence check above guarantees it already exists (AC-4).
                const relation = await this.relatedModel.update(
                    {
                        destinationId: destinationId as DestinationIdType,
                        pointOfInterestId: pointOfInterestId as PointOfInterestIdType
                    },
                    { relation: relationKind }
                );

                // If the model returns just an id or number, fetch the full relation
                let fullRelation = relation;
                if (typeof relation === 'number' || typeof relation === 'string' || !relation) {
                    const found = await this.relatedModel.findOne({
                        destinationId: destinationId as DestinationIdType,
                        pointOfInterestId: pointOfInterestId as PointOfInterestIdType
                    });
                    if (!found) {
                        throw new ServiceError(
                            ServiceErrorCode.INTERNAL_ERROR,
                            'Failed to update relation'
                        );
                    }
                    fullRelation = found;
                }

                await this._scheduleRelationRevalidation(
                    pointOfInterest as PointOfInterest,
                    (destination as { slug?: string }).slug
                );

                return { relation: fullRelation as DestinationPointOfInterestRelation };
            }
        });
    }

    /**
     * Lists all points of interest for a destination.
     * Optimized to use parallel queries instead of sequential ones.
     *
     * HOS-140 AC-4: each returned entry carries its own `relation`
     * (`PRIMARY`/`NEARBY`), mirroring `DestinationModel.getPointsOfInterestMap`'s
     * per-row `relation` — otherwise a caller requesting `relation: 'ALL'`
     * would have no way to distinguish which entries are PRIMARY vs NEARBY.
     * @param actor - The actor performing the action
     * @param params - The params containing the destination ID
     * @param ctx - Optional service context carrying transaction and hookState.
     */
    public async getPointsOfInterestForDestination(
        actor: Actor,
        params: PointsOfInterestByDestinationInput,
        ctx?: ServiceContext
    ): Promise<
        ServiceOutput<{
            pointsOfInterest: Array<
                PointOfInterest & { relation: PointOfInterestDestinationRelationEnum }
            >;
        }>
    > {
        return this.runWithLoggingAndValidation({
            methodName: 'getPointsOfInterestForDestination',
            input: { ...params, actor },
            schema: PointsOfInterestByDestinationInputSchema,
            ctx,
            execute: async (validatedParams, actor) => {
                await this._canList(actor);
                const { destinationId, relation } = validatedParams;

                // Run existence check and data fetch in parallel. HOS-140:
                // default 'PRIMARY' is behavior-preserving for every row
                // that existed before this spec; 'ALL' drops the filter
                // entirely, 'NEARBY' is the explicit opt-in.
                const [destination, relations] = await Promise.all([
                    this.destinationModel.findOne({
                        id: destinationId as DestinationIdType
                    }),
                    this.relatedModel.findAllRows({
                        where: { destinationId, ...(relation !== 'ALL' && { relation }) },
                        maxRows: 2000,
                        tx: ctx?.tx
                    })
                ]);

                if (!destination) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Destination not found');
                }

                // If no relations, return empty array early
                if (relations.length === 0) {
                    return { pointsOfInterest: [] };
                }

                const poiIds = relations.map(
                    (r: DestinationPointOfInterestRelation) => r.pointOfInterestId
                );

                // HOS-140 AC-4: map each POI id to its relation kind. The PK
                // on `r_destination_point_of_interest` (destinationId,
                // pointOfInterestId) guarantees exactly one row — and thus
                // exactly one relation — per POI id for this destination.
                const relationByPoiId = new Map<string, PointOfInterestDestinationRelationEnum>();
                for (const r of relations) {
                    relationByPoiId.set(
                        r.pointOfInterestId as string,
                        r.relation as PointOfInterestDestinationRelationEnum
                    );
                }

                // Fetch all points of interest in one query, sorted by displayWeight DESC
                const pointsOfInterest = await this.model.findByIds(poiIds, ctx?.tx);
                const withRelation = pointsOfInterest.map((poi) => ({
                    ...poi,
                    relation:
                        relationByPoiId.get(poi.id as string) ??
                        PointOfInterestDestinationRelationEnum.PRIMARY
                }));
                const sorted = withRelation.sort(
                    (a, b) => (b.displayWeight ?? 50) - (a.displayWeight ?? 50)
                );
                return { pointsOfInterest: sorted };
            }
        });
    }

    /**
     * Lists all destinations for a given point of interest (HOS-113 OQ-1 —
     * M2M, so a POI may legitimately map to more than one destination).
     * Optimized to use parallel queries instead of sequential ones.
     *
     * HOS-140 relation-awareness decision: deliberately left relation-blind
     * (returns destinations for BOTH `PRIMARY` and `NEARBY` rows). Unlike
     * {@link getPointsOfInterestForDestination} (where surfacing a NEARBY
     * row would silently make a POI look like it belongs to a destination it
     * doesn't), the reverse question — "which destinations reference this
     * POI at all" — is symmetric: a `NEARBY` row IS a real, intentional
     * cross-reference, so excluding it here would hide a legitimate
     * association rather than prevent an incorrect one. No known caller
     * needs relation-blind vs relation-aware behavior distinguished yet; if
     * one does, add an opt-in `relation` param mirroring
     * {@link getPointsOfInterestForDestination}'s 3-value contract rather
     * than changing this method's default.
     * @param actor - The actor performing the action
     * @param params - The params containing the point of interest ID
     * @param ctx - Optional service context carrying transaction and hookState.
     */
    public async getDestinationsByPointOfInterest(
        actor: Actor,
        params: DestinationsByPointOfInterestInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ destinations: Destination[] }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getDestinationsByPointOfInterest',
            input: { ...params, actor },
            schema: DestinationsByPointOfInterestInputSchema,
            ctx,
            execute: async (validatedParams, actor) => {
                await this._canList(actor);
                const { pointOfInterestId } = validatedParams;

                // Run existence check and data fetch in parallel
                const [pointOfInterest, relations] = await Promise.all([
                    this.model.findOne({
                        id: pointOfInterestId as PointOfInterestIdType
                    }),
                    this.relatedModel.findAllRows({
                        where: { pointOfInterestId },
                        maxRows: 2000,
                        tx: ctx?.tx
                    })
                ]);

                if (!pointOfInterest) {
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        'Point of interest not found'
                    );
                }

                // If no relations, return empty array early
                if (relations.length === 0) {
                    return { destinations: [] };
                }

                const destinationIds = relations.map(
                    (r: DestinationPointOfInterestRelation) => r.destinationId
                );

                // Fetch all destinations in one query
                const destinations = await this.destinationModel.findByIds(destinationIds, ctx?.tx);
                return {
                    destinations: destinations.filter(
                        (destination) => destination.deletedAt == null
                    )
                };
            }
        });
    }

    /**
     * Bulk-resolves point-of-interest SLUGS (not a single UUID) to the
     * destinations that have them, via `r_destination_point_of_interest`
     * (HOS-113 §6.2/§6.3 — accommodation proximity search and AI search
     * resolution entry point). Consumed by the AI search-chat handler and
     * the `resolvePoiToCoordinates` helper (Phase 2/3), which only have
     * NL-matched slugs from a curated allowlist, never a pre-resolved POI
     * UUID — this is the slug-bulk sibling of
     * {@link getDestinationsByPointOfInterest} (single UUID, paginated).
     * Mirrors `AttractionService.getDestinationIdsByAttractionSlugs`
     * exactly.
     *
     * @param actor - The actor performing the action.
     * @param params - The params containing the point-of-interest slugs to resolve.
     * @param ctx - Optional service context carrying transaction and hookState.
     * @returns De-duplicated destination UUIDs (never throws NOT_FOUND — an
     *   unmatched slug or a destination-less POI simply yields fewer, or
     *   zero, ids; the caller treats an empty result as "skip constraint").
     */
    public async getDestinationIdsByPointOfInterestSlugs(
        actor: Actor,
        params: DestinationIdsByPointOfInterestSlugsInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<DestinationIdsByPointOfInterestSlugsOutput>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getDestinationIdsByPointOfInterestSlugs',
            input: { ...params, actor },
            schema: DestinationIdsByPointOfInterestSlugsInputSchema,
            ctx,
            execute: async (validatedParams, _actor, resolvedCtx) => {
                await this._canList(actor);
                const destinationIds = await this.model.findDestinationIdsBySlugs(
                    validatedParams.slugs,
                    resolvedCtx.tx
                );
                return { destinationIds };
            }
        });
    }

    /**
     * Finds points of interest within a radius of a geographic point,
     * ordered nearest-first (HOS-145 T-003). Delegates the geo query to
     * {@link PointOfInterestModel.findWithinRadius} (haversine distance,
     * scoped to ACTIVE/non-deleted/coordinate-present rows) and projects
     * each row to the PUBLIC shape via {@link NearbyPoiSchema} — reusing the
     * exact `PointOfInterestPublicSchema` field set the public POI routes
     * already expose (see `apps/api/src/routes/point-of-interest/public/`),
     * plus `distanceKm`. `NearbyPoiSchema.parse()` both strips
     * non-public fields and validates `distanceKm`, so this method never
     * hand-picks fields itself.
     *
     * Kept fully generic (no accommodation coupling) so later specs
     * (HOS-146/147) can reuse it for any lat/long origin, not just
     * accommodations.
     *
     * Permission: public catalog read — mirrors {@link _canList} /
     * {@link checkCanListPointsOfInterest}, a no-op check. POIs are public
     * data; no stricter gate is applied.
     *
     * @param params - Search center (`lat`/`long`), `radiusKm`, and `limit`.
     * @param actor - The actor performing the action.
     * @param ctx - Optional service context carrying transaction and hookState.
     * @returns Public-shaped POIs within the radius, sorted nearest-first.
     *   Empty array when no point of interest matches.
     */
    public async getNearby(
        params: { lat: number; long: number; radiusKm: number; limit: number },
        actor: Actor,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<NearbyPoi[]>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getNearby',
            input: { ...params, actor },
            schema: GetNearbyPoisInputSchema,
            ctx,
            execute: async (validatedParams, actor, resolvedCtx) => {
                await this._canList(actor);
                const rows = await this.model.findWithinRadius(validatedParams, resolvedCtx.tx);
                return rows.map((row) => NearbyPoiSchema.parse(row));
            }
        });
    }

    /**
     * Finds the most RELEVANT points of interest around a geographic point
     * (HOS-327) — the ranked sibling of {@link getNearby}.
     *
     * The two answer different questions and both are legitimate.
     * {@link getNearby} answers "which POIs are inside this circle, nearest
     * first?", which is what a picker or a map viewport wants.
     * `getNearbyRanked` answers "which POIs is this traveller most likely to
     * care about?", which is what the public accommodation detail page wants:
     * each POI is eligible only within a radius derived from its OWN editorial
     * weight, and the survivors are ordered by a gravity-style score rather
     * than by raw proximity. See
     * `point-of-interest.nearby-relevance.ts` for the formula, its production
     * calibration, and why the policy is applied here rather than in SQL.
     *
     * The geo query itself is unchanged: this reuses
     * {@link PointOfInterestModel.findWithinRadius} with the widest radius any
     * POI could earn ({@link NEARBY_POI_ABSOLUTE_MAX_RADIUS_KM}, further
     * narrowed by an explicit `radiusCapKm`), so the candidate set is a strict
     * superset of the eligible set and no relevant POI can be lost before the
     * ranking runs.
     *
     * Permission: public catalog read, identical to {@link getNearby}.
     *
     * @param params - Receive-object.
     * @param params.lat - Search-center latitude in degrees.
     * @param params.long - Search-center longitude in degrees.
     * @param params.limit - Maximum number of POIs to return.
     * @param params.radiusCapKm - Optional CEILING on every POI's elastic
     *   radius. It can only narrow the result: a POI whose own elastic radius
     *   is smaller stays bound by its own. Omitted means "no extra ceiling".
     * @param actor - The actor performing the action.
     * @param ctx - Optional service context carrying transaction and hookState.
     * @returns Public-shaped POIs, most relevant first. Empty array when none
     *   qualifies.
     */
    public async getNearbyRanked(
        params: { lat: number; long: number; limit: number; radiusCapKm?: number },
        actor: Actor,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<NearbyPoi[]>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getNearbyRanked',
            input: { ...params, actor },
            schema: GetNearbyRankedPoisInputSchema,
            ctx,
            execute: async (validatedParams, actor, resolvedCtx) => {
                await this._canList(actor);

                const radiusCapKm = validatedParams.radiusCapKm;
                const candidateRadiusKm = Math.min(
                    radiusCapKm ?? NEARBY_POI_ABSOLUTE_MAX_RADIUS_KM,
                    NEARBY_POI_ABSOLUTE_MAX_RADIUS_KM
                );

                const rows = await this.model.findWithinRadius(
                    {
                        lat: validatedParams.lat,
                        long: validatedParams.long,
                        radiusKm: candidateRadiusKm,
                        limit: NEARBY_POI_CANDIDATE_LIMIT
                    },
                    resolvedCtx.tx
                );

                // Rank the RAW rows (they already carry `displayWeight`,
                // `isFeatured` and `distanceKm`) and only then project the
                // survivors through the public schema — parsing rows the
                // policy is about to discard would be pure waste.
                const ranked = rankNearbyPois({
                    pois: rows,
                    limit: validatedParams.limit,
                    radiusCapKm
                });

                return ranked.map((row) => NearbyPoiSchema.parse(row));
            }
        });
    }

    /**
     * Builds the plain `where` object for search/count/searchForList.
     *
     * Deliberately EXCLUDES `destinationId` — `points_of_interest` has no
     * `destinationId` column (the relation is M2M via
     * `r_destination_point_of_interest`, HOS-113 OQ-1). Passing it through
     * to `buildWhereClause` would either throw `DbError` (unknown column,
     * when it's the only filter) or be silently dropped (when combined with
     * another known filter), returning POIs across ALL destinations. See
     * {@link resolveDestinationIdFilter} for how `destinationId` is applied
     * instead, as an `id IN (...)` additional condition.
     *
     * @param params - Search params containing the plain-column filters.
     * @returns A `where` object safe to pass to `model.findAll`/`model.count`.
     */
    private buildSearchWhere(
        params: Pick<
            PointOfInterestSearchInput,
            'slug' | 'type' | 'isFeatured' | 'isBuiltin' | 'hasOwnPage' | 'verified'
        >
    ): Record<string, unknown> {
        const { slug, type, isFeatured, isBuiltin, hasOwnPage, verified } = params;
        // HOS-132: this is the shared where-builder for `_executeSearch`,
        // `_executeCount`, and `searchForList` — the PUBLIC/anonymous read
        // paths (`checkCanListPointsOfInterest` is an unconditional no-op by
        // design: "results are filtered elsewhere", which was aspirational
        // until this fix). Force ACTIVE + non-deleted unconditionally so no
        // caller-supplied filter can widen the result set, mirroring
        // `ExperienceService._executeSearch`/`_executeCount`. Deliberately
        // NOT applied to `_executeAdminSearch` below, which never calls this
        // method — admins must still see archived/draft/deleted POIs via the
        // admin list (its own `status`/`includeDeleted` params, applied by
        // `BaseCrudRead.adminList()`).
        const where: Record<string, unknown> = {
            deletedAt: null,
            lifecycleState: LifecycleStatusEnum.ACTIVE
        };
        if (slug) where.slug = slug;
        if (type) where.type = type;
        if (typeof isFeatured === 'boolean') where.isFeatured = isFeatured;
        if (typeof isBuiltin === 'boolean') where.isBuiltin = isBuiltin;
        // HOS-143 T-007: `hasOwnPage`/`verified` are real plain columns
        // (HOS-138), same passthrough pattern as `isFeatured`/`isBuiltin`.
        if (typeof hasOwnPage === 'boolean') where.hasOwnPage = hasOwnPage;
        if (typeof verified === 'boolean') where.verified = verified;
        return where;
    }

    /**
     * Resolves a `destinationId` search filter to an `id IN (...)`
     * additional SQL condition, via the `r_destination_point_of_interest`
     * join table (HOS-113 OQ-1 — POIs have no `destinationId` column).
     *
     * Reuses the same relation lookup as
     * {@link getPointsOfInterestForDestination}: query the join table for
     * every `pointOfInterestId` mapped to the destination, then constrain
     * the main query with `inArray(pointsOfInterest.id, ids)`.
     *
     * @param destinationId - The destination id filter from search params,
     *   if any.
     * @param relation - The relation-kind constraint applied to the join
     *   lookup (HOS-140). Defaults to `'PRIMARY'` — searching "POIs in
     *   destination X" must NOT surface a landmark that is merely nearby X
     *   unless explicitly asked for.
     * @returns `{ empty: true }` when `destinationId` was provided but maps
     *   to zero points of interest (callers MUST short-circuit to an empty
     *   result rather than falling through to an unfiltered query).
     *   `{ empty: false, additionalConditions: [] }` when no `destinationId`
     *   filter was requested. `{ empty: false, additionalConditions: [SQL] }`
     *   otherwise, containing the `id IN (...)` condition to combine with
     *   the plain `where` object.
     */
    private async resolveDestinationIdFilter(
        destinationId: string | undefined,
        relation: 'PRIMARY' | 'NEARBY' | 'ALL' = 'PRIMARY'
    ): Promise<{ empty: boolean; additionalConditions: SQL[] }> {
        if (!destinationId) {
            return { empty: false, additionalConditions: [] };
        }
        const { items: relations } = await this.relatedModel.findAll(
            {
                destinationId,
                ...(relation !== 'ALL' && { relation })
            },
            { page: 1, pageSize: DESTINATION_RELATIONS_PAGE_SIZE }
        );
        if (relations.length === 0) {
            return { empty: true, additionalConditions: [] };
        }
        const poiIds = relations.map(
            (r: DestinationPointOfInterestRelation) => r.pointOfInterestId as string
        );
        return { empty: false, additionalConditions: [inArray(pointsOfInterest.id, poiIds)] };
    }

    /**
     * Resolves a `categoryId`/`categorySlug` search filter to an
     * `id IN (...)` additional SQL condition, via the `r_poi_category` join
     * table (HOS-139 spec §6.5 — the new category taxonomy is M2M, resolved
     * through the join, alongside — not replacing — the legacy `type` plain
     * column filter in {@link buildSearchWhere}).
     *
     * Mirrors {@link resolveDestinationIdFilter}'s shape exactly, with one
     * addition: `categorySlug` is resolved to a `categoryId` first (via
     * {@link categoryModel}) when `categoryId` itself was not provided.
     *
     * @param categoryId - The category id filter from search params, if any.
     * @param categorySlug - The category slug filter from search params, if
     *   any. Ignored when `categoryId` is also provided (id wins).
     * @returns `{ empty: true }` when a category filter was provided but
     *   maps to zero points of interest (or an unmatched `categorySlug`) —
     *   callers MUST short-circuit to an empty result. `{ empty: false,
     *   additionalConditions: [] }` when no category filter was requested.
     *   `{ empty: false, additionalConditions: [SQL] }` otherwise.
     */
    private async resolveCategoryIdFilter(
        categoryId: string | undefined,
        categorySlug: string | undefined
    ): Promise<{ empty: boolean; additionalConditions: SQL[] }> {
        if (!categoryId && !categorySlug) {
            return { empty: false, additionalConditions: [] };
        }

        let resolvedCategoryId = categoryId;
        if (!resolvedCategoryId && categorySlug) {
            const category = await this.categoryModel.findOne({ slug: categorySlug });
            if (!category) {
                return { empty: true, additionalConditions: [] };
            }
            resolvedCategoryId = category.id;
        }

        const { items: relations } = await this.categoryRelatedModel.findAll(
            { categoryId: resolvedCategoryId },
            { pageSize: POI_CATEGORY_RELATIONS_PAGE_SIZE }
        );
        if (relations.length === 0) {
            return { empty: true, additionalConditions: [] };
        }
        const poiIds = relations.map(
            (r: PointOfInterestCategoryRelation) => r.pointOfInterestId as string
        );
        return { empty: false, additionalConditions: [inArray(pointsOfInterest.id, poiIds)] };
    }

    /**
     * Resolves BOTH the `destinationId` and `categoryId`/`categorySlug`
     * join-table filters in parallel and merges them into a single
     * `additionalConditions` array (AND-combined by the caller's
     * `model.findAll`/`count`, so a POI must satisfy every provided
     * relation filter simultaneously).
     *
     * @param params - The `destinationId`/`categoryId`/`categorySlug`
     *   filters from search params.
     * @returns `{ empty: true }` when ANY relation filter resolved to zero
     *   matches — callers MUST short-circuit to an empty result.
     */
    private async resolveRelationFilters(params: {
        destinationId: string | undefined;
        categoryId: string | undefined;
        categorySlug: string | undefined;
    }): Promise<{ empty: boolean; additionalConditions: SQL[] }> {
        const [destinationResult, categoryResult] = await Promise.all([
            this.resolveDestinationIdFilter(params.destinationId),
            this.resolveCategoryIdFilter(params.categoryId, params.categorySlug)
        ]);
        if (destinationResult.empty || categoryResult.empty) {
            return { empty: true, additionalConditions: [] };
        }
        return {
            empty: false,
            additionalConditions: [
                ...destinationResult.additionalConditions,
                ...categoryResult.additionalConditions
            ]
        };
    }

    protected async _executeSearch(
        params: PointOfInterestSearchInput,
        _actor: Actor,
        ctx: ServiceContext
    ): Promise<PaginatedListOutput<PointOfInterest>> {
        const where = this.buildSearchWhere(params);
        const { empty, additionalConditions } = await this.resolveRelationFilters({
            destinationId: params.destinationId,
            categoryId: params.categoryId,
            categorySlug: params.categorySlug
        });
        if (empty) {
            return { items: [], total: 0 };
        }

        // HOS-142 G-6 bug fix: `BaseCrudRead.search` strips
        // `page`/`pageSize`/`sortBy`/`sortOrder` from `params` before this hook
        // runs (SPEC-088) and republishes them via `ctx.pagination` — this hook
        // was silently ignoring that context and always calling
        // `model.findAll(where, undefined, ...)`, which fell back to the
        // model's own default page/pageSize and never sorted. Forward them
        // explicitly, mirroring `AttractionService._executeSearch`, so the
        // public list endpoint actually honors caller-provided pagination and
        // `sortBy`/`sortOrder` (needed for the POI-picker autocomplete's
        // "featured/high-priority first" ordering, e.g. `sortBy=displayWeight`).
        //
        // Also builds the free-text `q` condition here: the base `list()` path
        // does this generically via `getSearchableColumns()` +
        // `buildSearchCondition`, but `search()` requires each subclass to opt
        // in, and this one never did — `q` was accepted by the HTTP schema but
        // silently discarded. Matches against `slug`/`description` (the same
        // columns `getSearchableColumns()` already declares for `list()`).
        const searchCondition = params.q
            ? buildSearchCondition(params.q, this.getSearchableColumns(), pointsOfInterest)
            : undefined;
        const combinedConditions = searchCondition
            ? [...additionalConditions, searchCondition]
            : additionalConditions;

        const { items, total } = await this.model.findAll(
            where,
            {
                page: ctx.pagination?.page ?? 1,
                pageSize: ctx.pagination?.pageSize ?? 10,
                sortBy: ctx.pagination?.sortBy,
                sortOrder: ctx.pagination?.sortOrder
            },
            combinedConditions
        );
        return { items, total };
    }

    protected async _executeCount(
        params: PointOfInterestSearchInput,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<CountResponse> {
        const where = this.buildSearchWhere(params);
        const { empty, additionalConditions } = await this.resolveRelationFilters({
            destinationId: params.destinationId,
            categoryId: params.categoryId,
            categorySlug: params.categorySlug
        });
        if (empty) {
            return { count: 0 };
        }
        const count = await this.model.count(where, { additionalConditions });
        return { count };
    }

    /**
     * Admin-list query executor (HOS-144 regression fix). Overrides the base
     * default because `PointOfInterestAdminSearchSchema` includes
     * `destinationId`/`categoryId`, which are M2M join-table filters, not
     * plain columns on `points_of_interest` — passing them straight through
     * to `model.findAll`'s `where` clause (the base default's behavior) would
     * throw an unknown-column `DbError` or be silently dropped, exactly as
     * documented on {@link buildSearchWhere}.
     *
     * Mirrors {@link _executeSearch}: extracts `destinationId`/`categoryId`
     * from `entityFilters`, resolves them via {@link resolveRelationFilters}
     * into `id IN (...)` conditions, and passes the remaining plain-column
     * filters (`type`, `isFeatured`, `isBuiltin`, `hasOwnPage`, `verified`)
     * straight through to `model.findAll`'s `where` clause alongside the
     * base admin `where` (status, soft-delete, date range).
     *
     * @param params - The assembled admin search parameters from `adminList()`.
     * @returns A paginated list of matching points of interest.
     */
    protected async _executeAdminSearch(
        params: AdminSearchExecuteParams<
            Omit<
                PointOfInterestAdminSearch,
                | 'page'
                | 'pageSize'
                | 'search'
                | 'sort'
                | 'status'
                | 'includeDeleted'
                | 'createdAfter'
                | 'createdBefore'
            >
        >
    ): Promise<PaginatedListOutput<PointOfInterest>> {
        const { where, entityFilters, pagination, sort, search, extraConditions, ctx } = params;
        const { destinationId, categoryId, ...plainFilters } = entityFilters;

        const { empty, additionalConditions } = await this.resolveRelationFilters({
            destinationId,
            categoryId,
            categorySlug: undefined
        });
        if (empty) {
            return { items: [], total: 0 };
        }

        const mergedWhere: Record<string, unknown> = { ...where, ...plainFilters };

        const conditions: SQL[] = [...additionalConditions];
        if (search) {
            conditions.push(search);
        }
        if (extraConditions) {
            conditions.push(...extraConditions);
        }

        return this.model.findAll(
            mergedWhere,
            {
                page: pagination.page,
                pageSize: pagination.pageSize,
                sortBy: sort.sortBy,
                sortOrder: sort.sortOrder
            },
            conditions.length > 0 ? conditions : undefined,
            ctx?.tx
        );
    }

    /**
     * Searches for points of interest with destination counts.
     * Fetches all counts in a single query using aggregation.
     * @param actor - The actor performing the action
     * @param params - The search parameters
     * @param _ctx - Optional service context carrying transaction and hookState.
     * @returns Points of interest with destination counts in standardized pagination format
     */
    public async searchForList(
        actor: Actor,
        params: PointOfInterestSearchInput,
        _ctx?: ServiceContext
    ): Promise<PointOfInterestListWithCountsResponse> {
        await this._canSearch(actor);
        const page = params.page ?? 1;
        const pageSize = params.pageSize ?? 10;

        const where = this.buildSearchWhere(params);
        const { empty, additionalConditions } = await this.resolveRelationFilters({
            destinationId: params.destinationId,
            categoryId: params.categoryId,
            categorySlug: params.categorySlug
        });

        const buildEmptyPage = (total: number) => ({
            data: [],
            pagination: {
                page,
                pageSize,
                total,
                totalPages: 0,
                hasNextPage: false,
                hasPreviousPage: false
            }
        });
        if (empty) {
            return buildEmptyPage(0);
        }

        const { items, total } = await this.model.findAll(
            where,
            { page, pageSize },
            additionalConditions
        );

        // If no items, return early
        if (items.length === 0) {
            return buildEmptyPage(total);
        }

        // Get all POI IDs from the current page
        const poiIds = items.map((item) => item.id);

        // Fetch all relations for these POIs in a single query. Request the
        // full relation page (not the model's default of 20) so the
        // destinationCount aggregation is not silently undercounted when the
        // current page's POIs collectively map to more than 20 relation rows.
        const { items: allRelations } = await this.relatedModel.findAll(
            { pointOfInterestId: poiIds },
            { page: 1, pageSize: DESTINATION_RELATIONS_PAGE_SIZE }
        );

        // Build a map of POI ID to count
        const countMap = new Map<string, number>();
        for (const relation of allRelations) {
            const poiId = relation.pointOfInterestId as string;
            countMap.set(poiId, (countMap.get(poiId) ?? 0) + 1);
        }

        // Merge counts with points of interest
        const itemsWithCounts = items.map((poi) => ({
            ...poi,
            destinationCount: countMap.get(poi.id as string) ?? 0
        }));

        return {
            data: itemsWithCounts,
            pagination: {
                page,
                pageSize,
                total,
                totalPages: Math.ceil(total / pageSize),
                hasNextPage: page * pageSize < total,
                hasPreviousPage: page > 1
            }
        };
    }
}
