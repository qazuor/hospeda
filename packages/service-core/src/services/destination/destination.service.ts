import type { DrizzleClient } from '@repo/db';
import {
    AccommodationModel,
    buildDestinationSubtreeCondition,
    buildPublicDestinationCondition,
    buildSearchCondition,
    DestinationFaqModel,
    DestinationModel,
    destinations as destinationsTable,
    ne,
    withTransaction
} from '@repo/db';
import { createLogger } from '@repo/logger';
import type { ImageProvider } from '@repo/media/server';
import { resolveEnvironment } from '@repo/media/server';
import type {
    AccommodationListItem,
    BreadcrumbItem,
    Destination,
    DestinationCreateInput,
    DestinationFaq,
    DestinationFaqAddInput,
    DestinationFaqListInput,
    DestinationFaqListOutput,
    DestinationFaqRemoveInput,
    DestinationFaqReorderInput,
    DestinationFaqSingleOutput,
    DestinationFaqUpdateInput,
    DestinationIdType,
    DestinationPointOfInterestSummary,
    DestinationRatingInput,
    DestinationSearchForListOutput,
    DestinationSearchInput,
    DestinationStats,
    DestinationSummaryType,
    DestinationUpdateInput,
    EntityOptionsItem,
    GetDestinationAccommodationsInput,
    GetDestinationAncestorsInput,
    GetDestinationBreadcrumbInput,
    GetDestinationByPathInput,
    GetDestinationChildrenInput,
    GetDestinationDescendantsInput,
    GetDestinationNearbyInput,
    GetDestinationPointsOfInterestInput,
    GetDestinationStatsInput,
    GetDestinationSummaryInput,
    Success
} from '@repo/schemas';
import {
    DestinationAdminSearchSchema,
    DestinationCreateInputSchema,
    DestinationFaqAddInputSchema,
    DestinationFaqListInputSchema,
    DestinationFaqRemoveInputSchema,
    DestinationFaqReorderInputSchema,
    DestinationFaqUpdateInputSchema,
    DestinationSearchSchema,
    DestinationUpdateInputSchema,
    GetDestinationAccommodationsInputSchema,
    GetDestinationAncestorsInputSchema,
    GetDestinationBreadcrumbInputSchema,
    GetDestinationByPathInputSchema,
    GetDestinationChildrenInputSchema,
    GetDestinationDescendantsInputSchema,
    GetDestinationNearbyInputSchema,
    GetDestinationPointsOfInterestInputSchema,
    GetDestinationStatsInputSchema,
    GetDestinationSummaryInputSchema,
    PublicationStatusEnum,
    ServiceErrorCode,
    SlugRedirectEntityTypeEnum
} from '@repo/schemas';
import { z } from 'zod';
import { BaseCrudService } from '../../base/base.crud.service';
import type { CrudNormalizersFromSchemas } from '../../base/base.crud.types';
import { getRevalidationService } from '../../revalidation/revalidation-init.js';
import { diffTranslatableFields } from '../../translation/diff-translatable-fields';
import { getTranslationService } from '../../translation/translation-init';
import type {
    Actor,
    ServiceConfig,
    ServiceContext,
    ServiceLogger,
    ServiceOutput
} from '../../types';
import { ServiceError } from '../../types';
import { checkCanFindOptions, serviceLogger } from '../../utils';
import { deleteUnusedMediaFolder } from '../media/delete-media-asset';
import { applyPublicReadFloor } from '../moderation/public-read-floor';
import { generateDestinationSlug } from './destination.helpers';
import {
    computeHierarchyLevel,
    computeHierarchyPath,
    computeHierarchyPathIds,
    isValidParentChildRelation
} from './destination.hierarchy.helpers';
import { buildDestinationLocationConditions } from './destination.location-filters';
import {
    normalizeCreateInput,
    normalizeListInput,
    normalizeUpdateInput,
    normalizeViewInput
} from './destination.normalizers';
import {
    canViewHiddenDestinations,
    checkCanAdminList,
    checkCanCountDestinations,
    checkCanCreateDestination,
    checkCanHardDeleteDestination,
    checkCanListDestinations,
    checkCanRestoreDestination,
    checkCanSearchDestinations,
    checkCanSoftDeleteDestination,
    checkCanUpdateDestination,
    checkCanUpdateDestinationVisibility,
    checkCanViewDestination
} from './destination.permission';
import type { DestinationHookState } from './destination.types';

/**
 * Upper bound for the public destination accommodations read (HOS-3969).
 * The route does not paginate, so the whole set is returned; beyond this
 * bound `findAllRows` fails loud instead of cutting the list silently.
 */
const DESTINATION_ACCOMMODATIONS_MAX_ROWS = 2000;

/**
 * Service for domain-specific logic related to Destinations.
 * Inherits standard CRUD from BaseService. Only custom methods are defined here.
 */
export class DestinationService extends BaseCrudService<
    Destination,
    DestinationModel,
    typeof DestinationCreateInputSchema,
    typeof DestinationUpdateInputSchema,
    typeof DestinationSearchSchema
> {
    static readonly ENTITY_NAME = 'destination';
    protected readonly entityName = DestinationService.ENTITY_NAME;
    /** HOS-3080: a slug change records the retired slug, so the old URL can 301. */
    protected override readonly slugHistoryEntityType = SlugRedirectEntityTypeEnum.DESTINATION;
    private static readonly revalidationLogger = createLogger('destination-revalidation');
    protected readonly model: DestinationModel;
    protected readonly logger: ServiceLogger;

    protected readonly createSchema = DestinationCreateInputSchema;
    protected readonly updateSchema = DestinationUpdateInputSchema;
    protected readonly searchSchema = DestinationSearchSchema;

    /**
     * Returns undefined intentionally: destinations have a recursive self-referencing
     * hierarchy (parent/children) that is not suitable for automatic eager-loading.
     *
     * Hierarchy data should be loaded via dedicated methods instead:
     * - `getAncestors()` for the root-to-parent chain
     * - `getBreadcrumb()` for navigation UI
     * - `getChildren()` / `getDescendants()` for subtree traversal
     */
    protected getDefaultListRelations() {
        return undefined;
    }

    /**
     * Returns the columns to search against when the `search` query param is provided.
     * Destinations are searched by name and description.
     */
    protected override getSearchableColumns(): string[] {
        return ['name', 'description'];
    }

    protected normalizers: CrudNormalizersFromSchemas<
        typeof DestinationCreateInputSchema,
        typeof DestinationUpdateInputSchema,
        typeof DestinationSearchSchema
    > = {
        create: normalizeCreateInput,
        update: normalizeUpdateInput,
        list: normalizeListInput,
        view: normalizeViewInput
    };
    private readonly accommodationModel: AccommodationModel = new AccommodationModel();

    /**
     * Optional Cloudinary media provider for asset cleanup on hard delete.
     * When null, media cleanup is skipped (Cloudinary not configured).
     */
    private readonly mediaProvider: ImageProvider | null;

    /**
     * Initializes a new instance of the DestinationService.
     * @param ctx - The service context, containing the logger.
     * @param model - Optional DestinationModel instance (for testing/mocking).
     * @param mediaProvider - Optional ImageProvider for Cloudinary cleanup on hard delete.
     */
    constructor(
        ctx: ServiceConfig,
        model?: DestinationModel,
        mediaProvider?: ImageProvider | null
    ) {
        super(ctx, DestinationService.ENTITY_NAME);
        this.logger = ctx.logger ?? serviceLogger;
        this.model = model ?? new DestinationModel();
        /**
         * Uses default _executeAdminSearch() because all entity-specific filter fields
         * (e.g. destinationType) map directly to table column names.
         */
        this.adminSearchSchema = DestinationAdminSearchSchema;
        this.mediaProvider = mediaProvider ?? null;
    }

    /**
     * Lightweight relation-selector lookup (SPEC-169 §5.5 / decision D4).
     *
     * Returns minimal `{ id, label, slug }` items for populating admin relation selectors
     * WITHOUT requiring a broad `DESTINATION_VIEW_ALL`-style grant. Gating is admin-panel
     * access only (see {@link checkCanFindOptions}); the route mirrors this with an
     * `ACCESS_PANEL_ADMIN`-only middleware gate.
     *
     * Results are DRAFT-inclusive (the model's `findAll` only excludes soft-deleted rows,
     * never publication state) so relations can target unpublished destinations.
     *
     * @param actor - The actor performing the lookup (must hold admin-panel access).
     * @param params - `{ q?: string, limit?: number }` — optional search term + result cap.
     * @param ctx - Optional service context (transaction).
     * @returns A `ServiceOutput` with `{ items }` of destination options.
     */
    public async findOptions(
        actor: Actor,
        params: { q?: string; limit?: number },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ items: EntityOptionsItem[] }>> {
        const resolvedCtx: ServiceContext = { hookState: {}, ...ctx };
        return this.runWithLoggingAndValidation({
            methodName: 'findOptions',
            input: { actor, ...params },
            schema: z.object({
                q: z.string().trim().min(1).optional(),
                limit: z.number().int().min(1).max(100).default(20)
            }),
            ctx: resolvedCtx,
            execute: async (validatedInput, validatedActor, execCtx) => {
                checkCanFindOptions(validatedActor);

                const trimmedQ = validatedInput.q?.trim();
                const searchCondition =
                    trimmedQ && trimmedQ.length > 0
                        ? buildSearchCondition(trimmedQ, ['name'], this.model.getTable())
                        : undefined;

                const { items } = await this.model.findAll(
                    {},
                    { page: 1, pageSize: validatedInput.limit },
                    searchCondition ? [searchCondition] : undefined,
                    execCtx?.tx
                );

                const options: EntityOptionsItem[] = items.map((item) => ({
                    id: item.id,
                    label: item.name,
                    slug: item.slug
                }));

                return { items: options };
            }
        });
    }

    // --- Permissions Hooks ---
    protected _canCreate(actor: Actor, data: unknown): void {
        checkCanCreateDestination(actor, data);
    }
    protected _canUpdate(actor: Actor, entity: Destination): void {
        checkCanUpdateDestination(actor, entity);
    }
    protected _canSoftDelete(actor: Actor, entity: Destination): void {
        checkCanSoftDeleteDestination(actor, entity);
    }
    protected _canHardDelete(actor: Actor, entity: Destination): void {
        checkCanHardDeleteDestination(actor, entity);
    }
    protected _canRestore(actor: Actor, entity: Destination): void {
        checkCanRestoreDestination(actor, entity);
    }
    protected async _canView(actor: Actor, entity: Destination): Promise<void> {
        await this._assertCanViewDestination({ actor, destination: entity });
    }

    /**
     * The view gate of every single-destination read (detail by id, slug and
     * path, and the reads built on one destination). The row must pass
     * {@link checkCanViewDestination}; for an actor without a destination view
     * permission, every ancestor must be public too, so a city under a hidden
     * department answers NOT_FOUND like the department itself (HOS-3169).
     *
     * @param input - The actor, the loaded row and an optional transaction.
     * @throws {ServiceError} NOT_FOUND / GONE when the actor may not see it.
     */
    private async _assertCanViewDestination({
        actor,
        destination,
        tx
    }: {
        readonly actor: Actor;
        readonly destination: Destination;
        readonly tx?: ServiceContext['tx'];
    }): Promise<void> {
        checkCanViewDestination(actor, destination);
        if (canViewHiddenDestinations(actor) || !destination.pathIds) return;
        const visible = await this._isPubliclyVisible({ destinationId: destination.id, tx });
        if (!visible) {
            throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Destination not found');
        }
    }

    /**
     * Whether the public can see a destination: live, APPROVED + PUBLIC +
     * ACTIVE, and no hidden ancestor (`buildPublicDestinationCondition`).
     * One COUNT query, whatever the depth.
     *
     * @param input - The destination id and an optional transaction.
     * @returns `true` when the destination is public.
     */
    private async _isPubliclyVisible({
        destinationId,
        tx
    }: {
        readonly destinationId: string;
        readonly tx?: ServiceContext['tx'];
    }): Promise<boolean> {
        const count = await this.model.count(
            { id: destinationId },
            { additionalConditions: [buildPublicDestinationCondition()], tx }
        );
        return count > 0;
    }

    /**
     * Throws NOT_FOUND unless the public can see the destination. The guard of
     * the public hierarchy reads (HOS-3169).
     *
     * @param input - The destination id and an optional transaction.
     * @throws {ServiceError} NOT_FOUND when the destination is not public.
     */
    private async _assertPubliclyVisible(input: {
        readonly destinationId: string;
        readonly tx?: ServiceContext['tx'];
    }): Promise<void> {
        if (!(await this._isPubliclyVisible(input))) {
            throw new ServiceError(
                ServiceErrorCode.NOT_FOUND,
                `Destination not found: ${input.destinationId}`
            );
        }
    }
    protected _canList(actor: Actor): void {
        checkCanListDestinations(actor);
    }
    protected _canSearch(actor: Actor): void {
        checkCanSearchDestinations(actor);
    }
    protected _canCount(actor: Actor): void {
        checkCanCountDestinations(actor);
    }
    protected _canUpdateVisibility(
        actor: Actor,
        entity: Destination,
        _newVisibility: unknown
    ): void {
        checkCanUpdateDestinationVisibility(actor, entity);
    }
    /**
     * @inheritdoc
     * Verifies admin access via base class, then checks entity-specific permission.
     */
    protected async _canAdminList(actor: Actor): Promise<void> {
        await super._canAdminList(actor);
        checkCanAdminList(actor);
    }
    // --- Abstract methods required by BaseService ---
    /**
     * Strips DestinationSearchInput fields that are declared in the schema but not
     * yet implemented in this service, logging a warning for any that were provided.
     * Returns only the subset of params usable by the DB layer.
     */
    private extractImplementedFilters(params: DestinationSearchInput): {
        page: number;
        pageSize: number;
        q?: string;
        searchScope?: 'all' | 'name';
        state?: string;
        city?: string;
        isFeatured?: boolean;
        ancestorId?: string;
        parentDestinationId?: string;
        destinationType?: DestinationSearchInput['destinationType'];
        level?: number;
    } {
        const {
            page = 1,
            pageSize = 10,
            sortBy: _sortBy,
            sortOrder: _sortOrder,
            q,
            searchScope,
            state,
            city,
            isFeatured,
            ancestorId,
            parentDestinationId,
            destinationType,
            level,
            // Unimplemented filters — warn and drop.
            latitude,
            longitude,
            radius,
            minAccommodations,
            maxAccommodations,
            minRating,
            tags,
            hasAttractions
        } = params;

        const unimplemented: Record<string, unknown> = {};
        if (latitude !== undefined) unimplemented.latitude = latitude;
        if (longitude !== undefined) unimplemented.longitude = longitude;
        if (radius !== undefined) unimplemented.radius = radius;
        if (minAccommodations !== undefined) unimplemented.minAccommodations = minAccommodations;
        if (maxAccommodations !== undefined) unimplemented.maxAccommodations = maxAccommodations;
        if (minRating !== undefined) unimplemented.minRating = minRating;
        if (tags !== undefined) unimplemented.tags = tags;
        if (hasAttractions !== undefined) unimplemented.hasAttractions = hasAttractions;

        if (Object.keys(unimplemented).length > 0) {
            this.logger.warn(
                { unimplemented },
                '[destination.search] Received filters that are declared in DestinationSearchSchema but not implemented in the service; they will be ignored.'
            );
        }

        return {
            page,
            pageSize,
            q,
            searchScope,
            state,
            city,
            isFeatured,
            ancestorId,
            parentDestinationId,
            destinationType,
            level
        };
    }

    /**
     * Executes a paginated search for destinations using provided filters and pagination options.
     * @param params - Validated search parameters (filters, pagination, etc.)
     * @param _actor - The actor performing the search (not used here)
     * @returns A paginated list of destinations matching the filters
     */
    protected async _executeSearch(
        params: DestinationSearchInput,
        _actor: Actor,
        _ctx: ServiceContext
    ) {
        const {
            q,
            searchScope,
            state,
            city,
            isFeatured,
            ancestorId,
            parentDestinationId,
            destinationType,
            level
        } = this.extractImplementedFilters(params);

        // SPEC-088: pagination is stripped from params by BaseCrudRead.search and
        // forwarded via ctx.pagination instead. Fall back to extractImplementedFilters
        // defaults if the caller provided no explicit pagination.
        const page = _ctx.pagination?.page ?? 1;
        const pageSize = _ctx.pagination?.pageSize ?? 10;
        // SPEC-098 T-052c: forward sortBy/sortOrder through the same channel so
        // the model can honor them (including the synthetic `mostSaved` sort).
        // Previously these were dropped silently in extractImplementedFilters,
        // mirroring the same bug fixed in events/posts.
        const sortBy = _ctx.pagination?.sortBy;
        const sortOrder = _ctx.pagination?.sortOrder;

        // Build where clause from the subset of filters that map to real columns.
        // state/city live in the `location` jsonb column, so they become
        // additional conditions instead (HOS-1899). There is deliberately no `country`
        // filter (HOS-1921): the old ISO-2 param never matched the stored country name.
        const where: Record<string, unknown> = {};
        if (isFeatured !== undefined) where.isFeatured = isFeatured;
        if (parentDestinationId) where.parentDestinationId = parentDestinationId;
        if (destinationType) where.destinationType = destinationType;
        if (level !== undefined) where.level = level;

        // Build optional ILIKE search condition. The columns it runs against
        // depend on `searchScope`: 'name' restricts the match to the name
        // column (used by the city autocomplete picker so descriptions that
        // reference a nearby city don't pollute suggestions); 'all' (default)
        // keeps the legacy behavior over `getSearchableColumns()` so generic
        // browse pages can match descriptive text.
        const trimmedQ = q?.trim();
        const searchColumns = searchScope === 'name' ? ['name'] : this.getSearchableColumns();
        const searchCondition =
            trimmedQ && trimmedQ.length > 0
                ? buildSearchCondition(trimmedQ, searchColumns, this.model.getTable())
                : undefined;
        const locationConditions = buildDestinationLocationConditions({ state, city });
        const allConditions = [
            ...(searchCondition ? [searchCondition] : []),
            ...locationConditions
        ];
        const additionalConditions = allConditions.length > 0 ? allConditions : undefined;

        // ancestorId (HOS-3154, HOS-3169): the descendants of the ancestor, in
        // SQL. `buildDestinationSubtreeCondition` keeps the subtree hierarchical
        // (a hidden ancestor yields nothing, a row under a hidden destination
        // between the two is left out); the ancestor itself is not one of its
        // descendants, so it is excluded.
        const subtreeConditions = ancestorId
            ? [
                  buildDestinationSubtreeCondition({
                      column: destinationsTable.id,
                      ancestorId
                  }),
                  ne(destinationsTable.id, ancestorId)
              ]
            : [];

        // This hook backs the PUBLIC list (`adminList` is a separate code path),
        // so the public read floor is applied LAST, on top of the caller's
        // filters, together with `deletedAt IS NULL`: `DestinationModel.findAll`
        // does not exclude soft-deleted rows on its own (HOS-3154). Mirrors the
        // event and post public searches.
        // HOS-3169: on top of the row floor, no destination above the row may be
        // hidden either (`buildPublicDestinationCondition`), so a city under a
        // hidden department stays out and its `path` / `pathIds` never leak it.
        const flooredWhere = applyPublicReadFloor({ ...where, deletedAt: null });
        return this.model.findAll(flooredWhere, { page, pageSize, sortBy, sortOrder }, [
            ...subtreeConditions,

            ...(additionalConditions ?? []),
            buildPublicDestinationCondition()
        ]);
    }

    /**
     * Counts destinations matching the provided filters.
     * @param params - Validated filter parameters
     * @param _actor - The actor performing the count (not used here)
     * @returns An object with the total count
     */
    protected async _executeCount(
        params: DestinationSearchInput,
        _actor: Actor,
        _ctx: ServiceContext
    ) {
        const { state, city, isFeatured, parentDestinationId, destinationType, level } =
            this.extractImplementedFilters(params);

        const where: Record<string, unknown> = {};
        if (isFeatured !== undefined) where.isFeatured = isFeatured;
        if (parentDestinationId) where.parentDestinationId = parentDestinationId;
        if (destinationType) where.destinationType = destinationType;
        if (level !== undefined) where.level = level;

        // state/city live in the `location` jsonb column (HOS-1899).
        const locationConditions = buildDestinationLocationConditions({ state, city });
        // Mirror the `_executeSearch` public read floor so `total` stays
        // consistent with the items actually returned (HOS-3154).
        const count = await this.model.count(applyPublicReadFloor({ ...where, deletedAt: null }), {
            additionalConditions: [...locationConditions, buildPublicDestinationCondition()]
        });
        return { count };
    }

    // --- Domain-specific methods ---

    /**
     * Batch-loads attractions for a set of destination IDs.
     * Returns a map of destinationId to array of { id, name } attraction objects.
     * @param destIds - Array of destination UUIDs
     * @param ctx - Optional service context. When provided with a transaction, the query runs within it.
     * @returns Map of destinationId to attraction array
     */
    async getAttractionsMap(
        destIds: readonly string[],
        ctx?: ServiceContext
    ): Promise<
        ReadonlyMap<
            string,
            ReadonlyArray<{
                readonly id: string;
                readonly name: string;
                readonly icon: string | null;
                readonly displayWeight: number;
            }>
        >
    > {
        return this.model.getAttractionsMap(destIds, ctx?.tx);
    }

    /**
     * Searches for destinations with attractions mapped to string arrays for list display.
     * @param actor - The actor performing the search
     * @param params - Search parameters (filters, pagination, etc.)
     * @param ctx - Optional service context. When provided with a transaction, model queries run within it.
     * @returns A paginated list of destinations with attractions as string arrays
     */
    async searchForList(
        actor: Actor,
        params: DestinationSearchInput,
        ctx?: ServiceContext
    ): Promise<DestinationSearchForListOutput> {
        // Check permissions
        await this._canSearch(actor);

        // Extract parameters
        const { page = 1, pageSize = 10, state, city, isFeatured, ...otherFilters } = params;
        // Build where clause from flat filters
        const where: Record<string, unknown> = { ...otherFilters };
        if (isFeatured !== undefined) where.isFeatured = isFeatured;

        // state/city live in the `location` jsonb column (HOS-1899).
        const locationConditions = buildDestinationLocationConditions({ state, city });

        // Use the model method that includes attractions
        const result = await this.model.findAll(
            where,
            { page, pageSize },
            locationConditions.length > 0 ? [...locationConditions] : undefined,
            ctx?.tx
        );

        // Map the result to the expected format
        const mappedItems = result.items.map((destination) => ({
            ...destination,
            attractions: destination.attractions?.map((a) => a.name) ?? []
        }));

        return {
            data: mappedItems,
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
     * Returns all accommodations for a given destination.
     * @param actor - The actor performing the action
     * @param params - ServiceInput containing actor and input object with destinationId
     * @param ctx - Optional service context. When provided with a transaction, model queries run within it.
     * @returns ServiceOutput with accommodations array or error
     */
    public async getAccommodations(
        actor: Actor,
        params: GetDestinationAccommodationsInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ accommodations: AccommodationListItem[] }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getAccommodations',
            input: { ...params, actor },
            schema: GetDestinationAccommodationsInputSchema,
            ctx,
            execute: async (validated, actor, resolvedCtx) => {
                // Support both legacy { destinationId } and new { id }
                // biome-ignore lint/suspicious/noExplicitAny: bridging schema evolution
                const destinationId = (validated as any).destinationId ?? (validated as any).id;
                const destination = await this.model.findById(destinationId, resolvedCtx.tx);
                if (!destination) {
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        `Destination with id '${destinationId}' not found.`
                    );
                }
                await this._assertCanViewDestination({
                    actor,
                    destination,
                    tx: resolvedCtx.tx
                });
                // HOS-288: this is a genuinely PUBLIC read path
                // (GET /public/destinations/:id/accommodations — `checkCanViewDestination`
                // lets a guest through for PUBLIC destinations), so it must be restricted
                // to publicly visible listings on its own merits: `PUBLISHED` is the
                // only publication status an anonymous caller may see (AC:V5:5; V6.9b
                // replaced the old visibility/lifecycle/suspension/restriction
                // predicates, HOS-1641). The predicate is stated HERE rather than
                // defaulted in `AccommodationModel` on purpose — the admin panel must
                // still see every state and an owner their own `DRAFT`.
                // {@link DestinationService.updateAccommodationsCount} counts with the
                // same predicate, so this list and that count agree.
                // The route does not paginate, so the read is bounded but whole
                // (HOS-3969): `findAllRows` would otherwise be the same query cut
                // at the default page size. It has no soft-delete default, so
                // `deletedAt` is passed explicitly here.
                const items = await this.accommodationModel.findAllRows({
                    where: {
                        destinationId,
                        publicationStatus: PublicationStatusEnum.PUBLISHED,
                        deletedAt: null
                    },
                    maxRows: DESTINATION_ACCOMMODATIONS_MAX_ROWS,
                    tx: resolvedCtx.tx
                });
                return { accommodations: items };
            }
        });
    }

    /**
     * Returns aggregated stats for a destination (accommodations count, reviews count, average rating, etc.)
     * @param actor - The actor performing the action
     * @param params - ServiceInput containing actor and input object with destinationId
     * @param ctx - Optional service context. When provided with a transaction, model queries run within it.
     * @returns ServiceOutput with stats or error
     */
    public async getStats(
        actor: Actor,
        params: GetDestinationStatsInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ stats: DestinationStats }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getStats',
            input: { ...params, actor },
            schema: GetDestinationStatsInputSchema,
            ctx,
            execute: async (validated, actor, resolvedCtx) => {
                const { destinationId } = validated;
                const destination = await this.model.findById(destinationId, resolvedCtx.tx);
                if (!destination) {
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        `Destination with id '${destinationId}' not found.`
                    );
                }
                await this._assertCanViewDestination({
                    actor,
                    destination,
                    tx: resolvedCtx.tx
                });
                // findById does not load attractions; fetch the count separately
                // so the stats card reflects the same number as the public list endpoint.
                const attractionsMap = await this.model.getAttractionsMap(
                    [destinationId],
                    resolvedCtx.tx
                );
                const attractionsCount = attractionsMap.get(destinationId)?.length ?? 0;
                return {
                    stats: {
                        accommodationsCount: destination.accommodationsCount ?? 0,
                        reviewsCount: destination.reviewsCount ?? 0,
                        averageRating: destination.averageRating ?? 0,
                        attractionsCount,
                        eventsCount: null // No event-destination relation exists yet
                    }
                };
            }
        });
    }

    /**
     * Returns a summarized, public-facing version of a destination.
     * This method provides a lightweight DTO for use in lists or cards, excluding sensitive or detailed information.
     * @param actor - The actor performing the action
     * @param params - ServiceInput containing actor and input object with destinationId
     * @param ctx - Optional service context. When provided with a transaction, model queries run within it.
     * @returns ServiceOutput with summary or error
     */
    public async getSummary(
        actor: Actor,
        params: GetDestinationSummaryInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ summary: DestinationSummaryType }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getSummary',
            input: { ...params, actor },
            schema: GetDestinationSummaryInputSchema,
            ctx,
            execute: async (validated, actor, resolvedCtx) => {
                const { destinationId } = validated;
                const destination = await this.model.findById(destinationId, resolvedCtx.tx);
                if (!destination) {
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        `Destination with id '${destinationId}' not found.`
                    );
                }
                await this._assertCanViewDestination({
                    actor,
                    destination,
                    tx: resolvedCtx.tx
                });
                if (!destination.location) {
                    this.logger.warn(`Destination ${destination.id} has no location for summary.`);
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        'Destination location not found.'
                    );
                }
                const summary: DestinationSummaryType = {
                    id: destination.id,
                    slug: destination.slug,
                    name: destination.name,
                    summary: destination.summary,
                    media: destination.media,
                    location: destination.location,
                    isFeatured: destination.isFeatured,
                    averageRating: destination.averageRating ?? 0,
                    reviewsCount: destination.reviewsCount ?? 0,
                    accommodationsCount: destination.accommodationsCount ?? 0,
                    destinationType: destination.destinationType,
                    level: destination.level,
                    path: destination.path
                };
                return { summary };
            }
        });
    }

    /**
     * Returns the points of interest (POIs) associated with a destination
     * (HOS-146), optionally filtered by relation kind.
     *
     * Sourced directly from `DestinationModel.getPointsOfInterestMap` — the
     * same non-paginated, `relation`-aware batch loader `_withPointsOfInterest`
     * uses for the destination detail response — NOT from
     * `PointOfInterestService.getPointsOfInterestForDestination`, whose
     * `findAll`-based implementation silently truncates results to the
     * default page size (HOS-135, a separate known bug). This method exists
     * to power the public "map of the destination" endpoint, which needs the
     * full, unpaginated set (worst case ~99 POIs for a single destination).
     *
     * @param actor - The actor performing the action
     * @param params - Input containing destinationId and an optional relation filter (default `'ALL'`)
     * @param ctx - Optional service context. When provided with a transaction, model queries run within it.
     * @returns ServiceOutput with the (possibly empty) pointsOfInterest array, or error
     */
    public async getPointsOfInterest(
        actor: Actor,
        params: GetDestinationPointsOfInterestInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ pointsOfInterest: DestinationPointOfInterestSummary[] }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getPointsOfInterest',
            input: { ...params, actor },
            schema: GetDestinationPointsOfInterestInputSchema,
            ctx,
            execute: async (validated, actor, resolvedCtx) => {
                const { destinationId, relation } = validated;
                const destination = await this.model.findById(destinationId, resolvedCtx.tx);
                if (!destination) {
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        `Destination with id '${destinationId}' not found.`
                    );
                }
                await this._assertCanViewDestination({
                    actor,
                    destination,
                    tx: resolvedCtx.tx
                });
                const map = await this.model.getPointsOfInterestMap(
                    [destinationId],
                    resolvedCtx.tx,
                    relation
                );
                const pointsOfInterest = map.get(destinationId) ?? [];
                return { pointsOfInterest };
            }
        });
    }

    /**
     * Auto-computes hierarchy fields (path, pathIds, level) and generates a unique slug before creation.
     * Validates parent-child relationship if parentDestinationId is provided.
     * @param data The original input data for creation.
     * @param _actor The actor performing the action.
     * @returns The normalized data with computed hierarchy fields and unique slug.
     */
    protected async _beforeCreate(
        data: DestinationCreateInput,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<Partial<Destination>> {
        const result: Partial<Destination> = {};

        // Generate slug if not provided
        const slug = data.slug || (await generateDestinationSlug(data.name));
        result.slug = slug;

        // Ensure location has a default value (DB column is NOT NULL)
        if (!data.location) {
            result.location = {};
        }

        if (data.parentDestinationId) {
            // Fetch parent destination
            const parent = await this.model.findOne({ id: data.parentDestinationId });
            if (!parent) {
                throw new ServiceError(
                    ServiceErrorCode.NOT_FOUND,
                    `Parent destination not found: ${data.parentDestinationId}`
                );
            }

            // Validate parent-child type relationship
            if (
                !isValidParentChildRelation({
                    parentType: parent.destinationType,
                    childType: data.destinationType
                })
            ) {
                throw new ServiceError(
                    ServiceErrorCode.VALIDATION_ERROR,
                    `Invalid parent-child relationship: ${parent.destinationType} cannot be parent of ${data.destinationType}`
                );
            }

            // Compute hierarchy fields
            result.level = computeHierarchyLevel({ parentLevel: parent.level });
            result.path = computeHierarchyPath({ parentPath: parent.path, slug });
            result.pathIds = computeHierarchyPathIds({
                parentPathIds: parent.pathIds,
                parentId: parent.id
            });
        } else {
            // Top-level destination (COUNTRY)
            result.level = 0;
            result.path = computeHierarchyPath({ parentPath: null, slug });
            result.pathIds = '';
        }

        return result;
    }

    /**
     * Overrides update to propagate a transaction through to the parent entity update
     * and any descendant path cascade, ensuring both operations are atomic when an
     * outer transaction is provided. Without an outer tx, the parent update and
     * descendant cascade still run in their own scoped transactions.
     *
     * @param actor - The actor performing the update.
     * @param id - The ID of the destination to update.
     * @param data - The update input data.
     * @param ctx - Optional service context. When provided with a transaction, both the parent
     *   row update and the descendant path cascade use this same transaction.
     */
    public async update(
        actor: Actor,
        id: string,
        data: DestinationUpdateInput,
        ctx?: ServiceContext<DestinationHookState>
    ): Promise<ServiceOutput<Destination>> {
        const resolvedCtx: ServiceContext<DestinationHookState> = { hookState: {}, ...ctx };
        if (resolvedCtx.hookState) {
            resolvedCtx.hookState.updateId = id;
            resolvedCtx.hookState.pendingPathUpdate = undefined;
        }
        try {
            // Thread resolvedCtx into super.update so the parent row update participates
            // in the outer transaction when one is provided.
            const result = await super.update(actor, id, data, resolvedCtx);

            if (resolvedCtx.hookState?.pendingPathUpdate) {
                const { parentId, oldPath, newPath } = resolvedCtx.hookState.pendingPathUpdate;
                // When resolvedCtx.tx is provided, use it for full atomicity.
                // Without a transaction the cascade runs in a separate operation.
                if (resolvedCtx.tx === undefined) {
                    await this.model.updateDescendantPaths(parentId, oldPath, newPath);
                } else {
                    await this.model.updateDescendantPaths(
                        parentId,
                        oldPath,
                        newPath,
                        resolvedCtx.tx
                    );
                }
            }

            return result;
        } finally {
            if (resolvedCtx.hookState) {
                resolvedCtx.hookState.updateId = undefined;
                resolvedCtx.hookState.pendingPathUpdate = undefined;
            }
        }
    }

    /**
     * Handles reparenting and slug changes during destination updates.
     * Recomputes path, pathIds, and level when parentDestinationId or slug changes.
     * Includes cycle detection to prevent circular hierarchies.
     * @param data The update input data.
     * @param _actor The actor performing the update.
     * @returns Partial destination with recomputed hierarchy fields.
     */
    protected async _beforeUpdate(
        data: DestinationUpdateInput,
        _actor: Actor,
        ctx: ServiceContext<DestinationHookState>
    ): Promise<Partial<Destination>> {
        const result: Partial<Destination> = {};

        // SPEC-212 AC-5: capture translatable field values before the update so
        // _afterUpdate can diff and re-translate ONLY changed fields.
        const entityId = ctx.hookState?.updateId;
        if (entityId && ctx.hookState) {
            const snapshot = await this.model.findById(entityId, ctx.tx);
            ctx.hookState.previousTranslatableFields = {
                name: snapshot?.name ?? undefined,
                summary: snapshot?.summary ?? undefined,
                description: snapshot?.description ?? undefined
            };
        }

        // Only process hierarchy-related fields when they change
        const hasParentChange = data.parentDestinationId !== undefined;
        const hasSlugChange = data.slug !== undefined;

        if (!hasParentChange && !hasSlugChange) {
            return result;
        }

        // Fetch current destination (reuse snapshot if already loaded above)
        const id = ctx.hookState?.updateId;
        if (!id) {
            return result;
        }

        const current = await this.model.findOne({ id });
        if (!current) {
            throw new ServiceError(ServiceErrorCode.NOT_FOUND, `Destination not found: ${id}`);
        }

        const newSlug = data.slug || current.slug;
        const newParentId = hasParentChange
            ? data.parentDestinationId
            : current.parentDestinationId;

        if (newParentId) {
            // Cycle detection: the new parent must not be a descendant of this destination
            const wouldCycle = await this.model.isDescendant(newParentId, id);
            if (wouldCycle) {
                throw new ServiceError(
                    ServiceErrorCode.VALIDATION_ERROR,
                    'Cannot set parent: would create a circular hierarchy'
                );
            }

            const parent = await this.model.findOne({ id: newParentId });
            if (!parent) {
                throw new ServiceError(
                    ServiceErrorCode.NOT_FOUND,
                    `Parent destination not found: ${newParentId}`
                );
            }

            // Validate type relationship
            if (
                data.destinationType &&
                !isValidParentChildRelation({
                    parentType: parent.destinationType,
                    childType: data.destinationType
                })
            ) {
                throw new ServiceError(
                    ServiceErrorCode.VALIDATION_ERROR,
                    `Invalid parent-child relationship: ${parent.destinationType} cannot be parent of ${data.destinationType}`
                );
            }

            const newLevel = computeHierarchyLevel({ parentLevel: parent.level });
            const newPath = computeHierarchyPath({ parentPath: parent.path, slug: newSlug });
            const newPathIds = computeHierarchyPathIds({
                parentPathIds: parent.pathIds,
                parentId: parent.id
            });

            result.level = newLevel;
            result.path = newPath;
            result.pathIds = newPathIds;

            // Update descendants if path changed
            if (current.path !== newPath) {
                if (ctx.hookState) {
                    ctx.hookState.pendingPathUpdate = {
                        parentId: id,
                        oldPath: current.path,
                        newPath
                    };
                }
            }
        } else if (hasParentChange && newParentId === null) {
            // Moving to top-level
            result.level = 0;
            result.path = computeHierarchyPath({ parentPath: null, slug: newSlug });
            result.pathIds = '';

            if (current.path !== result.path && ctx.hookState) {
                ctx.hookState.pendingPathUpdate = {
                    parentId: id,
                    oldPath: current.path,
                    newPath: result.path
                };
            }
        } else if (hasSlugChange && !hasParentChange) {
            // Only slug changed, update path
            const parentPath = current.parentDestinationId
                ? current.path.substring(0, current.path.lastIndexOf('/'))
                : null;
            result.path = computeHierarchyPath({ parentPath, slug: newSlug });

            if (current.path !== result.path && ctx.hookState) {
                ctx.hookState.pendingPathUpdate = {
                    parentId: id,
                    oldPath: current.path,
                    newPath: result.path
                };
            }
        }

        return result;
    }

    protected async _afterCreate(
        entity: Destination,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<Destination> {
        try {
            getRevalidationService()?.scheduleRevalidation({
                entityType: 'destination',
                slug: entity.slug,
                id: entity.id
            });
        } catch (error) {
            DestinationService.revalidationLogger.warn(
                { error, entityType: 'destination' },
                'Revalidation scheduling failed (non-blocking)'
            );
        }

        // SPEC-212: fire-and-forget auto-translation
        const translationService = getTranslationService();
        if (translationService) {
            const fields: Record<string, string> = {};
            if (entity.name) fields.name = entity.name;
            if (entity.summary) fields.summary = entity.summary;
            if (entity.description) fields.description = entity.description;
            if (Object.keys(fields).length > 0) {
                void translationService
                    .translate({
                        entityType: 'destination',
                        entityId: entity.id,
                        fields
                    })
                    .catch(() => {});
            }
        }

        return entity;
    }

    protected async _afterUpdate(
        entity: Destination,
        _actor: Actor,
        ctx: ServiceContext<DestinationHookState>
    ): Promise<Destination> {
        try {
            getRevalidationService()?.scheduleRevalidation({
                entityType: 'destination',
                slug: entity.slug,
                id: entity.id
            });
        } catch (error) {
            DestinationService.revalidationLogger.warn(
                { error, entityType: 'destination' },
                'Revalidation scheduling failed (non-blocking)'
            );
        }

        // SPEC-092 T-020: hierarchy revalidation on reparenting/slug change.
        const pendingPathUpdate = ctx.hookState?.pendingPathUpdate;
        if (pendingPathUpdate) {
            try {
                const descendants = await this.model.findDescendants(entity.id, {});
                for (const descendant of descendants) {
                    getRevalidationService()?.scheduleRevalidation({
                        entityType: 'destination',
                        slug: descendant.slug,
                        id: descendant.id
                    });
                }
            } catch (error) {
                DestinationService.revalidationLogger.warn(
                    { error, entityId: entity.id },
                    'Hierarchy revalidation cascade failed (non-blocking)'
                );
            }
        }

        // SPEC-212 AC-5: fire-and-forget auto-translation for changed fields only.
        // previousTranslatableFields was captured by _beforeUpdate; diff to skip
        // fields whose Spanish source text did not change in this update.
        const translationService = getTranslationService();
        if (translationService) {
            const fields = diffTranslatableFields({
                previous: ctx.hookState?.previousTranslatableFields ?? {},
                // TYPE-WORKAROUND: the entity's typed shape carries many non-string
                // fields; diffTranslatableFields only reads the listed string columns.
                current: entity as unknown as Record<string, string | null | undefined>,
                fieldNames: ['name', 'summary', 'description']
            });
            if (Object.keys(fields).length > 0) {
                void translationService
                    .translate({
                        entityType: 'destination',
                        entityId: entity.id,
                        fields
                    })
                    .catch(() => {});
            }
        }

        return entity;
    }

    protected async _afterUpdateVisibility(
        entity: Destination,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<Destination> {
        try {
            getRevalidationService()?.scheduleRevalidation({
                entityType: 'destination',
                slug: entity.slug,
                id: entity.id
            });
        } catch (error) {
            DestinationService.revalidationLogger.warn(
                { error, entityType: 'destination' },
                'Revalidation scheduling failed (non-blocking)'
            );
        }
        return entity;
    }

    protected async _beforeSoftDelete(
        id: string,
        _actor: Actor,
        ctx: ServiceContext<DestinationHookState>
    ): Promise<string> {
        const entity = await this.model.findById(id);
        if (ctx.hookState) {
            ctx.hookState.deletedDestinationSlug = entity?.slug;
            ctx.hookState.deletedDestinationId = entity?.id;
        }
        return id;
    }

    protected async _afterSoftDelete(
        result: { count: number },
        _actor: Actor,
        ctx: ServiceContext<DestinationHookState>
    ): Promise<{ count: number }> {
        const slug = ctx.hookState?.deletedDestinationSlug;
        const deletedId = ctx.hookState?.deletedDestinationId;
        try {
            getRevalidationService()?.scheduleRevalidation({
                entityType: 'destination',
                slug,
                id: deletedId
            });
        } catch (error) {
            DestinationService.revalidationLogger.warn(
                { error, entityType: 'destination' },
                'Revalidation scheduling failed (non-blocking)'
            );
        }
        return result;
    }

    protected async _beforeHardDelete(
        id: string,
        _actor: Actor,
        ctx: ServiceContext<DestinationHookState>
    ): Promise<string> {
        const entity = await this.model.findById(id);
        if (ctx.hookState) {
            ctx.hookState.deletedDestinationSlug = entity?.slug;
            ctx.hookState.deletedDestinationId = entity?.id;
            ctx.hookState.deletedEntityId = id;
        }
        return id;
    }

    protected async _afterHardDelete(
        result: { count: number },
        _actor: Actor,
        ctx: ServiceContext<DestinationHookState>
    ): Promise<{ count: number }> {
        const slug = ctx.hookState?.deletedDestinationSlug;
        const deletedId = ctx.hookState?.deletedDestinationId;
        try {
            getRevalidationService()?.scheduleRevalidation({
                entityType: 'destination',
                slug,
                id: deletedId
            });
        } catch (error) {
            DestinationService.revalidationLogger.warn(
                { error, entityType: 'destination' },
                'Revalidation scheduling failed (non-blocking)'
            );
        }
        // Best-effort Cloudinary cleanup after confirmed hard delete
        if (result.count > 0 && ctx.hookState?.deletedEntityId && this.mediaProvider) {
            const env = resolveEnvironment();
            const prefix = `hospeda/${env}/destinations/${ctx.hookState.deletedEntityId}/`;
            try {
                await deleteUnusedMediaFolder({
                    provider: this.mediaProvider,
                    prefix,
                    logger: DestinationService.revalidationLogger,
                    tx: ctx.tx
                });
            } catch (mediaError) {
                DestinationService.revalidationLogger.warn(
                    { error: mediaError, prefix },
                    '[media] Failed to clean up Cloudinary assets for destination'
                );
            }
        }
        return result;
    }

    protected async _beforeRestore(
        id: string,
        _actor: Actor,
        ctx: ServiceContext<DestinationHookState>
    ): Promise<string> {
        const entity = await this.model.findById(id);
        if (ctx.hookState) {
            ctx.hookState.restoredDestinationSlug = entity?.slug;
            ctx.hookState.restoredDestinationId = entity?.id;
        }
        return id;
    }

    protected async _afterRestore(
        result: { count: number },
        _actor: Actor,
        ctx: ServiceContext<DestinationHookState>
    ): Promise<{ count: number }> {
        const slug = ctx.hookState?.restoredDestinationSlug;
        const restoredId = ctx.hookState?.restoredDestinationId;
        try {
            getRevalidationService()?.scheduleRevalidation({
                entityType: 'destination',
                slug,
                id: restoredId
            });
        } catch (error) {
            DestinationService.revalidationLogger.warn(
                { error, entityType: 'destination' },
                'Revalidation scheduling failed (non-blocking)'
            );
        }
        return result;
    }

    /**
     * Updates the stats (reviewsCount, averageRating, rating) for a destination.
     * Internal system operation called from review services during cascading updates.
     * @param destinationId - The ID of the destination to update
     * @param stats - Object with reviewsCount, averageRating, and rating
     * @param ctx - Optional service context. When provided with a transaction, the update runs within it.
     * @internal
     */
    public async updateStatsFromReview(
        destinationId: string,
        stats: {
            reviewsCount: number;
            averageRating: number;
            rating: DestinationRatingInput | undefined;
        },
        ctx?: ServiceContext
    ): Promise<void> {
        await this.model.updateById(
            destinationId,
            {
                reviewsCount: stats.reviewsCount,
                averageRating: stats.averageRating,
                rating: stats.rating as DestinationRatingInput | undefined
            },
            ctx?.tx
        );
    }

    /**
     * Updates accommodationsCount for a destination by counting publicly-visible
     * accommodations (mirrors the public-list predicate: `publicationStatus`
     * `PUBLISHED`, HOS-1641).
     *
     * Pre-existing behaviour counted `deletedAt: null` only — that inflated
     * the counter with restricted/suspended accommodations (SPEC-167 §1 fix).
     *
     * Internal system operation called from accommodation services during
     * cascading updates (soft-delete, restore, restrict, unsuspend, etc.).
     * Also called by the SPEC-167 remediation/restoration coordinators after
     * bulk plan-restriction or plan-restoration runs.
     *
     * @param destinationId - The ID of the destination to update
     * @param ctx - Optional service context. When provided with a transaction, the update runs within it.
     * @internal
     */
    public async updateAccommodationsCount(
        destinationId: string,
        ctx?: ServiceContext
    ): Promise<void> {
        const accommodationCount = await this.accommodationModel.count({
            destinationId,
            deletedAt: null,
            publicationStatus: PublicationStatusEnum.PUBLISHED
        });
        await this.model.updateById(
            destinationId,
            { accommodationsCount: accommodationCount },
            ctx?.tx
        );
    }

    // ========================================================================
    // HIERARCHY QUERY METHODS
    // These methods are intentionally permissive (no permission checks) because
    // they serve public-tier endpoints (/public/destinations/...). Admin-tier
    // routes reuse these methods with HTTP-level permission enforcement via
    // middleware. Actor is passed for logging/audit purposes only.
    // ========================================================================

    /**
     * Asserts that a destination exists (and is not soft-deleted) before a
     * hierarchy read, so an unknown id answers NOT_FOUND instead of an empty
     * list (HOS-1906). Same existence check `getBreadcrumb` uses.
     * @param params - Destination id and optional transaction
     * @throws {ServiceError} NOT_FOUND when no live destination has that id
     */
    private async _assertDestinationExists(params: {
        readonly destinationId: string;
        readonly tx?: ServiceContext['tx'];
    }): Promise<void> {
        const destination = await this.model.findOne({ id: params.destinationId }, params.tx);
        if (!destination) {
            throw new ServiceError(
                ServiceErrorCode.NOT_FOUND,
                `Destination not found: ${params.destinationId}`
            );
        }
    }

    /**
     * Gets direct children of a destination.
     * @param actor - The actor performing the action
     * @param params - Input containing destinationId
     * @param ctx - Optional service context. When provided with a transaction, the query runs within it.
     */
    public async getChildren(
        actor: Actor,
        params: GetDestinationChildrenInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ children: Destination[] }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getChildren',
            input: { actor, ...params },
            schema: GetDestinationChildrenInputSchema,
            ctx,
            execute: async (validData, _actor, resolvedCtx) => {
                await this._assertDestinationExists({
                    destinationId: validData.destinationId,
                    tx: resolvedCtx.tx
                });
                const children = await this.model.findChildren(
                    validData.destinationId,
                    resolvedCtx.tx
                );
                return { children };
            }
        });
    }

    /**
     * Gets all descendants of a destination with optional depth and type filters.
     * @param actor - The actor performing the action
     * @param params - Input containing destinationId and optional filters
     * @param ctx - Optional service context. When provided with a transaction, the query runs within it.
     */
    public async getDescendants(
        actor: Actor,
        params: GetDestinationDescendantsInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ descendants: Destination[] }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getDescendants',
            input: { actor, ...params },
            schema: GetDestinationDescendantsInputSchema,
            ctx,
            execute: async (validData, _actor, resolvedCtx) => {
                await this._assertDestinationExists({
                    destinationId: validData.destinationId,
                    tx: resolvedCtx.tx
                });
                const descendants = await this.model.findDescendants(
                    validData.destinationId,
                    {
                        maxDepth: validData.maxDepth,
                        destinationType: validData.destinationType
                    },
                    resolvedCtx.tx
                );
                return { descendants };
            }
        });
    }

    /**
     * Gets all ancestors of a destination ordered from root to parent.
     * @param actor - The actor performing the action
     * @param params - Input containing destinationId
     * @param ctx - Optional service context. When provided with a transaction, the query runs within it.
     */
    public async getAncestors(
        actor: Actor,
        params: GetDestinationAncestorsInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ ancestors: Destination[] }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getAncestors',
            input: { actor, ...params },
            schema: GetDestinationAncestorsInputSchema,
            ctx,
            execute: async (validData, _actor, resolvedCtx) => {
                await this._assertDestinationExists({
                    destinationId: validData.destinationId,
                    tx: resolvedCtx.tx
                });
                const ancestors = await this.model.findAncestors(
                    validData.destinationId,
                    resolvedCtx.tx
                );
                return { ancestors };
            }
        });
    }

    /**
     * PUBLIC twin of {@link getChildren} (HOS-3169): the destination must be
     * public (NOT_FOUND otherwise) and only children the public can see are
     * returned. Public routes call this one; admin routes keep `getChildren`.
     * @param actor - The actor performing the action
     * @param params - Input containing destinationId
     * @param ctx - Optional service context (transaction propagation)
     */
    public async getPublicChildren(
        actor: Actor,
        params: GetDestinationChildrenInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ children: Destination[] }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getPublicChildren',
            input: { actor, ...params },
            schema: GetDestinationChildrenInputSchema,
            ctx,
            execute: async (validData, _actor, resolvedCtx) => {
                await this._assertPubliclyVisible({
                    destinationId: validData.destinationId,
                    tx: resolvedCtx.tx
                });
                const children = await this.model.findChildren(
                    validData.destinationId,
                    resolvedCtx.tx,
                    { publicOnly: true }
                );
                return { children };
            }
        });
    }

    /**
     * PUBLIC twin of {@link getDescendants} (HOS-3169): the destination must be
     * public (NOT_FOUND otherwise) and only descendants the public can see are
     * returned, so nothing under a hidden destination leaks.
     * @param actor - The actor performing the action
     * @param params - Input containing destinationId and optional filters
     * @param ctx - Optional service context (transaction propagation)
     */
    public async getPublicDescendants(
        actor: Actor,
        params: GetDestinationDescendantsInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ descendants: Destination[] }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getPublicDescendants',
            input: { actor, ...params },
            schema: GetDestinationDescendantsInputSchema,
            ctx,
            execute: async (validData, _actor, resolvedCtx) => {
                await this._assertPubliclyVisible({
                    destinationId: validData.destinationId,
                    tx: resolvedCtx.tx
                });
                const descendants = await this.model.findDescendants(
                    validData.destinationId,
                    {
                        maxDepth: validData.maxDepth,
                        destinationType: validData.destinationType,
                        publicOnly: true
                    },
                    resolvedCtx.tx
                );
                return { descendants };
            }
        });
    }

    /**
     * PUBLIC twin of {@link getAncestors} (HOS-3169): the destination must be
     * public, which by definition makes every ancestor public; a destination
     * with a hidden ancestor answers NOT_FOUND instead of exposing it.
     * @param actor - The actor performing the action
     * @param params - Input containing destinationId
     * @param ctx - Optional service context (transaction propagation)
     */
    public async getPublicAncestors(
        actor: Actor,
        params: GetDestinationAncestorsInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ ancestors: Destination[] }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getPublicAncestors',
            input: { actor, ...params },
            schema: GetDestinationAncestorsInputSchema,
            ctx,
            execute: async (validData, _actor, resolvedCtx) => {
                await this._assertPubliclyVisible({
                    destinationId: validData.destinationId,
                    tx: resolvedCtx.tx
                });
                const ancestors = await this.model.findAncestors(
                    validData.destinationId,
                    resolvedCtx.tx
                );
                return { ancestors };
            }
        });
    }

    /**
     * Gets destinations geographically near an anchor destination (HOS-111
     * T-011 — backs the AI search chat's "y en destinos cercanos" follow-up).
     *
     * Delegates entirely to {@link DestinationModel.findNearby}, which
     * implements the two-pass ~50 km radius / N-nearest-fallback strategy
     * (spec OQ-2). Read-only, so no entity-specific permission gate beyond
     * the standard view check — mirrors `getChildren`/`getAncestors`.
     *
     * @param actor - The actor performing the action.
     * @param params - Input containing the anchor `destinationId` and
     *   optional `radiusKm` / `fallbackCount` overrides.
     * @param ctx - Optional service context. When provided with a
     *   transaction, the query runs within it.
     */
    public async getNearby(
        actor: Actor,
        params: GetDestinationNearbyInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ nearby: Destination[] }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getNearby',
            input: { actor, ...params },
            schema: GetDestinationNearbyInputSchema,
            ctx,
            execute: async (validData, _actor, resolvedCtx) => {
                const nearby = await this.model.findNearby(
                    {
                        destinationId: validData.destinationId,
                        radiusKm: validData.radiusKm,
                        fallbackCount: validData.fallbackCount
                    },
                    resolvedCtx.tx
                );
                return { nearby };
            }
        });
    }

    /**
     * Gets breadcrumb navigation data for a destination.
     * Returns minimal items ordered from root to current destination.
     * @param actor - The actor performing the action
     * @param params - Input containing destinationId
     * @param ctx - Optional service context. When provided with a transaction, model queries run within it.
     */
    public async getBreadcrumb(
        actor: Actor,
        params: GetDestinationBreadcrumbInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ breadcrumb: BreadcrumbItem[] }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getBreadcrumb',
            input: { actor, ...params },
            schema: GetDestinationBreadcrumbInputSchema,
            ctx,
            execute: async (validData, actorFromRun, resolvedCtx) => {
                const destination = await this.model.findOne(
                    { id: validData.destinationId },
                    resolvedCtx.tx
                );
                if (!destination) {
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        `Destination not found: ${validData.destinationId}`
                    );
                }
                // The breadcrumb names every ancestor, so it is served only when
                // the actor may see the destination AND its ancestors (HOS-3169).
                await this._assertCanViewDestination({
                    actor: actorFromRun,
                    destination,
                    tx: resolvedCtx.tx
                });

                const ancestors = await this.model.findAncestors(
                    validData.destinationId,
                    resolvedCtx.tx
                );
                const breadcrumb: BreadcrumbItem[] = [
                    ...ancestors.map((a) => ({
                        id: a.id,
                        slug: a.slug,
                        name: a.name,
                        level: a.level,
                        destinationType: a.destinationType,
                        path: a.path
                    })),
                    {
                        id: destination.id,
                        slug: destination.slug,
                        name: destination.name,
                        level: destination.level,
                        destinationType: destination.destinationType,
                        path: destination.path
                    }
                ];
                return { breadcrumb };
            }
        });
    }

    /**
     * Finds a destination by its materialized path.
     *
     * The detail flow needs the related `attractions` array (selected into
     * `DestinationPublicSchema`) and the base lookup does not eagerly load
     * relations, so we hydrate attractions explicitly here. Same treatment
     * is applied to `getBySlug` below — both are convenience wrappers that
     * the destination detail page consumes.
     *
     * @param actor - The actor performing the action
     * @param params - Input containing the materialized path
     * @param ctx - Optional service context. When provided with a transaction, the query runs within it.
     */
    public async getByPath(
        actor: Actor,
        params: GetDestinationByPathInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<Destination>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getByPath',
            input: { actor, ...params },
            schema: GetDestinationByPathInputSchema,
            ctx,
            execute: async (validData, actorFromRun, resolvedCtx) => {
                // Read soft-deleted rows too (`includeDeleted = true`) so
                // `checkCanViewDestination` — not the model's SQL filter —
                // decides the outcome, exactly like `getBySlug` (which routes
                // through `findOne`/`_canView`). This is what makes the 410 GONE
                // path reachable for the common multi-segment destination URL
                // (e.g. `/destinos/entre-rios/colon/`): a soft-deleted PUBLIC
                // destination surfaces as GONE, and a live PRIVATE/RESTRICTED
                // destination has its visibility enforced instead of leaking
                // (HOS-117 T-022). Without this the SQL-level `deleted_at IS NULL`
                // filter would collapse every deleted row to NOT_FOUND and never
                // reach the gate.
                const destination = await this.model.findByPath(
                    validData.path,
                    resolvedCtx.tx,
                    true
                );
                if (!destination) {
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        `Destination not found at path: ${validData.path}`
                    );
                }
                await this._assertCanViewDestination({
                    actor: actorFromRun,
                    destination,
                    tx: resolvedCtx.tx
                });
                const withAttractions = await this._withAttractions(destination, resolvedCtx);
                return this._withPointsOfInterest(withAttractions, resolvedCtx);
            }
        });
    }

    /**
     * Override of the base `getBySlug` to hydrate the `attractions` relation,
     * matching what the public detail page expects.
     *
     * The base implementation in BaseCrudRead returns the entity without
     * relations. Without this override the destination detail page sees
     * `attractions: undefined` and the "Qué hacer acá" section, the stats
     * counter, and any future attraction-driven UI all silently render as
     * empty.
     *
     * @param actor - The user performing the action
     * @param slug - Destination slug to resolve
     * @param ctx - Optional service context (transaction propagation)
     */
    public override async getBySlug(
        actor: Actor,
        slug: string,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<Destination | null>> {
        const result = await super.getBySlug(actor, slug, ctx);
        if (result.error || !result.data) return result;
        const withAttractions = await this._withAttractions(result.data, ctx);
        const hydrated = await this._withPointsOfInterest(withAttractions, ctx);
        return { data: hydrated };
    }

    /**
     * Loads attractions for a single destination via the existing batch
     * loader (which uses an inner join + ORDER BY displayWeight DESC) and
     * merges them onto the destination object. If the destination already
     * carries an attractions array (e.g., loaded by a future relations
     * query), we leave it untouched.
     *
     * @param destination - Destination to enrich
     * @param ctx - Optional service context for transaction propagation
     * @returns The destination object with `attractions` populated
     */
    private async _withAttractions(
        destination: Destination,
        ctx?: ServiceContext
    ): Promise<Destination> {
        const existing = (destination as { attractions?: ReadonlyArray<unknown> }).attractions;
        if (Array.isArray(existing) && existing.length > 0) return destination;
        const map = await this.model.getAttractionsMap([destination.id], ctx?.tx);
        const attractions = map.get(destination.id) ?? [];
        return { ...destination, attractions } as Destination;
    }

    /**
     * Loads points of interest (POIs) for a single destination via the
     * existing batch loader (HOS-113 Phase 4, mirrors `_withAttractions`
     * exactly) and merges them onto the destination object. If the
     * destination already carries a `pointsOfInterest` array (e.g. loaded by
     * a future relations query), we leave it untouched.
     *
     * Stays on the loader's `'PRIMARY'`-only default (HOS-146 review): the
     * destination detail payload keeps carrying exactly the POIs that are
     * physically in the destination, unchanged from HOS-113. NEARBY POIs are
     * NOT bundled here — a destination can have dozens of them (Colón: 41
     * PRIMARY + 57 NEARBY) and every consumer of this payload except the map
     * renders PRIMARY only, so bundling them would inflate every destination
     * response for one optional, below-the-fold widget. The map fetches them
     * on demand from `GET /destinations/:id/points-of-interest?relation=NEARBY`
     * instead (see `DestinationPOIMap.client.tsx` in apps/web).
     *
     * @param destination - Destination to enrich
     * @param ctx - Optional service context for transaction propagation
     * @returns The destination object with `pointsOfInterest` populated
     */
    private async _withPointsOfInterest(
        destination: Destination,
        ctx?: ServiceContext
    ): Promise<Destination> {
        const existing = (destination as { pointsOfInterest?: ReadonlyArray<unknown> })
            .pointsOfInterest;
        if (Array.isArray(existing) && existing.length > 0) return destination;
        const map = await this.model.getPointsOfInterestMap([destination.id], ctx?.tx);
        const pointsOfInterest = map.get(destination.id) ?? [];
        return { ...destination, pointsOfInterest } as Destination;
    }

    /**
     * Adds a FAQ to a destination.
     *
     * Assigns `displayOrder = max(current displayOrder) + 1` so new FAQs always
     * appear at the end of the ordered list. When no FAQs exist yet, starts at 0.
     *
     * @param actor - The actor performing the action
     * @param data - The input object containing destinationId and faq
     * @param ctx - Optional service context for transaction propagation
     * @returns The created FAQ
     */
    public async addFaq(
        actor: Actor,
        data: DestinationFaqAddInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<DestinationFaqSingleOutput>> {
        return this.runWithLoggingAndValidation({
            methodName: 'addFaq',
            input: { ...data, actor },
            schema: DestinationFaqAddInputSchema,
            execute: async (validated) => {
                const destination = await this.model.findById(validated.destinationId, ctx?.tx);
                if (!destination) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Destination not found');
                }
                this._canUpdate(actor, destination);
                const faqModel = new DestinationFaqModel();
                // Compute next displayOrder: max(existing) + 1, or 0 if none yet.
                const existing = await faqModel.findAll(
                    { destinationId: validated.destinationId, deletedAt: null },
                    { pageSize: 1, sortBy: 'displayOrder', sortOrder: 'desc' },
                    undefined,
                    ctx?.tx
                );
                const topOrder = existing.items[0]?.displayOrder ?? -1;
                const nextOrder = typeof topOrder === 'number' && topOrder >= 0 ? topOrder + 1 : 0;
                const faqToCreate = {
                    ...validated.faq,
                    destinationId: validated.destinationId as DestinationIdType,
                    displayOrder: nextOrder
                };
                const createdFaq = await faqModel.create(faqToCreate, ctx?.tx);
                return { faq: createdFaq };
            }
        });
    }

    /**
     * Gets all FAQs for a destination.
     * Optimized to use a single query with relations, ordered by displayOrder ASC NULLS LAST,
     * then createdAt ASC (SPEC-177 T-012).
     * @param actor - The actor performing the action
     * @param data - The input object containing destinationId
     * @param ctx - Optional service context for transaction propagation
     * @returns The list of FAQs
     */
    public async getFaqs(
        actor: Actor,
        data: DestinationFaqListInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<DestinationFaqListOutput>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getFaqs',
            input: { ...data, actor },
            schema: DestinationFaqListInputSchema,
            execute: async (validated, actorFromRun) => {
                // Single query to load destination with FAQs
                const destination = await this.model.findWithRelations(
                    { id: validated.destinationId },
                    { faqs: true },
                    ctx?.tx
                );
                if (!destination) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Destination not found');
                }
                await this._canView(actorFromRun, destination);
                // FAQs are already loaded via the relation (ordered by the model — SPEC-177 T-012).
                // TYPE-WORKAROUND: Drizzle relation result widens the entity type to include
                // the joined `faqs` array which is not part of the base Destination type.
                const faqs = (destination as unknown as { faqs?: unknown[] }).faqs ?? [];
                return { faqs: faqs as DestinationFaq[] };
            }
        });
    }

    /**
     * Updates a FAQ for a destination (SPEC-177 T-006).
     *
     * Gated with the destination's existing `_canUpdate` (requires `DESTINATION_UPDATE`).
     *
     * @param actor - The actor performing the action
     * @param data - Input containing destinationId, faqId, and the fields to update
     * @param ctx - Optional service context for transaction propagation
     * @returns The updated FAQ
     */
    public async updateFaq(
        actor: Actor,
        data: DestinationFaqUpdateInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<DestinationFaqSingleOutput>> {
        return this.runWithLoggingAndValidation({
            methodName: 'updateFaq',
            input: { ...data, actor },
            schema: DestinationFaqUpdateInputSchema,
            execute: async (validated) => {
                const destination = await this.model.findById(validated.destinationId, ctx?.tx);
                if (!destination) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Destination not found');
                }
                this._canUpdate(actor, destination);
                const faqModel = new DestinationFaqModel();
                const faq = await faqModel.findById(validated.faqId, ctx?.tx);
                if (!faq || faq.destinationId !== validated.destinationId || faq.deletedAt) {
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        'FAQ not found for this destination'
                    );
                }
                const updatedFaq = await faqModel.update(
                    { id: validated.faqId },
                    {
                        ...validated.faq,
                        destinationId: validated.destinationId as DestinationIdType
                    },
                    ctx?.tx
                );
                if (!updatedFaq) {
                    throw new ServiceError(ServiceErrorCode.INTERNAL_ERROR, 'Failed to update FAQ');
                }
                return { faq: updatedFaq };
            }
        });
    }

    /**
     * Removes a FAQ from a destination (SPEC-177 T-007).
     *
     * Hard-deletes the FAQ row (mirrors the accommodation pattern). Gated with
     * `_canUpdate` (requires `DESTINATION_UPDATE`).
     *
     * @param actor - The actor performing the action
     * @param data - Input containing destinationId and faqId
     * @param ctx - Optional service context for transaction propagation
     * @returns Success boolean
     */
    public async removeFaq(
        actor: Actor,
        data: DestinationFaqRemoveInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<Success>> {
        return this.runWithLoggingAndValidation({
            methodName: 'removeFaq',
            input: { ...data, actor },
            schema: DestinationFaqRemoveInputSchema,
            execute: async (validated) => {
                const destination = await this.model.findById(validated.destinationId, ctx?.tx);
                if (!destination) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Destination not found');
                }
                this._canUpdate(actor, destination);
                const faqModel = new DestinationFaqModel();
                const faq = await faqModel.findById(validated.faqId, ctx?.tx);
                if (!faq || faq.destinationId !== validated.destinationId || faq.deletedAt) {
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        'FAQ not found for this destination'
                    );
                }
                await faqModel.softDelete({ id: validated.faqId }, actor.id, ctx?.tx);
                return { success: true };
            }
        });
    }

    /**
     * Retrieves a destination's FAQs for the ADMIN sub-tab (SPEC-177 T-008).
     *
     * Same data as {@link getFaqs} but gated with the destination `_canUpdate` check
     * (requires `DESTINATION_UPDATE`) rather than the broad `_canView`. Destinations
     * have no `_canAdminView`/`checkCanAdminView` helper (they have no host-owner
     * scoping), so we use `_canUpdate` as the admin-write-level gate, consistent with
     * how the mutation methods are secured.
     *
     * FAQs are returned ordered by `display_order ASC NULLS LAST, created_at ASC`
     * (ordering applied at the model layer — SPEC-177 T-012).
     *
     * @param actor - The actor performing the action (must hold DESTINATION_UPDATE).
     * @param data - The FAQ list input (destinationId).
     * @param ctx - Optional service context.
     * @returns A `ServiceOutput` with the FAQ list, or a `ServiceError`.
     */
    public async adminGetFaqs(
        actor: Actor,
        data: DestinationFaqListInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<DestinationFaqListOutput>> {
        return this.runWithLoggingAndValidation({
            methodName: 'adminGetFaqs',
            input: { ...data, actor },
            schema: DestinationFaqListInputSchema,
            execute: async (validated) => {
                const destination = await this.model.findWithRelations(
                    { id: validated.destinationId },
                    { faqs: true },
                    ctx?.tx
                );
                if (!destination) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Destination not found');
                }
                // Use _canUpdate as the admin gate (destinations have no host-owner scoping).
                this._canUpdate(actor, destination);
                // FAQs are loaded via the relation (ordered at the model layer — SPEC-177 T-012).
                // TYPE-WORKAROUND: Drizzle relation result widens the entity type to include
                // the joined `faqs` array which is not part of the base Destination type.
                const faqs = (destination as unknown as { faqs?: unknown[] }).faqs ?? [];
                return { faqs: faqs as DestinationFaq[] };
            }
        });
    }

    /**
     * Reorders FAQs on a destination (SPEC-177 T-009).
     *
     * Steps:
     * 1. Gate on `_canUpdate` (requires `DESTINATION_UPDATE`).
     * 2. Load all active FAQs for the destination.
     * 3. Validate that every `faqId` in `order` belongs to this destination
     *    (unknown / foreign IDs are rejected with `VALIDATION_ERROR`).
     * 4. Apply each `displayOrder` in a single transaction.
     *
     * @param actor - The actor performing the action
     * @param data - Input containing destinationId and the ordered array of { faqId, displayOrder }
     * @param ctx - Optional service context for transaction propagation
     * @returns Success boolean
     */
    public async reorderFaqs(
        actor: Actor,
        data: DestinationFaqReorderInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<Success>> {
        return this.runWithLoggingAndValidation({
            methodName: 'reorderFaqs',
            input: { ...data, actor },
            schema: DestinationFaqReorderInputSchema,
            execute: async (validated) => {
                const destination = await this.model.findById(validated.destinationId, ctx?.tx);
                if (!destination) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Destination not found');
                }
                this._canUpdate(actor, destination);

                const faqModel = new DestinationFaqModel();
                // Load all active FAQs for this destination to validate ownership.
                const { items: existingFaqs } = await faqModel.findAll(
                    { destinationId: validated.destinationId, deletedAt: null },
                    { pageSize: 200 },
                    undefined,
                    ctx?.tx
                );
                const existingIds = new Set(existingFaqs.map((f) => f.id));

                // Reject any faqId that doesn't belong to this destination.
                const unknownIds = validated.order
                    .map((item) => item.faqId)
                    .filter((id) => !existingIds.has(id));
                if (unknownIds.length > 0) {
                    throw new ServiceError(
                        ServiceErrorCode.VALIDATION_ERROR,
                        `Unknown or foreign faqId(s) for this destination: ${unknownIds.join(', ')}`
                    );
                }

                // Apply all displayOrder updates in a single transaction.
                const doReorder = async (tx: DrizzleClient): Promise<void> => {
                    for (const item of validated.order) {
                        await faqModel.update(
                            { id: item.faqId },
                            { displayOrder: item.displayOrder },
                            tx
                        );
                    }
                };

                if (ctx?.tx) {
                    await doReorder(ctx.tx);
                } else {
                    await withTransaction(doReorder);
                }

                return { success: true };
            }
        });
    }
}
