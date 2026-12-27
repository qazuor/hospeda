/**
 * experience.service.ts
 *
 * Concrete service for experience listings (SPEC-240 T-017).
 *
 * ## Architecture
 *
 * `ExperienceService` extends {@link BaseListingService} and satisfies its
 * abstract contract by wiring the experience-specific DB models.  All shared
 * behaviors (slug auto-generation, junction sync, owner-scoping, rating recompute,
 * destination validation) are inherited from the base — zero shared logic is
 * re-derived here.  This is the SPEC-239/240 reuse acceptance gate.
 *
 * ## Experience-specific additions (T-017)
 *
 * 1. **Abstract getters** — wire `experienceModel`, junction models
 *    (`rExperienceAmenityModel`, `rExperienceFeatureModel`) and catalog models
 *    (`amenityModel`, `featureModel`) for the base junction-sync machinery.
 * 2. **Search filters** — `_executeSearch` / `_executeCount` apply experience
 *    filters (`type`, `destinationId`, `isFeatured`, …).
 * 3. **Owner update gate** — `updateOwn()` validates with
 *    `ExperienceOwnerUpdateInputSchema` (operational sections only), enforces
 *    ownership (`NOT_FOUND` for non-owners), and gates on a single
 *    `EXPERIENCE_EDIT_OWN` permission (SPEC-253 D2=b; per-section perms removed).
 * 4. **Public projections** — `_projectPublicEntity` strips `adminInfo` and
 *    `ownerId` from public-tier responses.
 *
 * @module experience.service
 */

import {
    AmenityModel,
    type ExperienceMediaModel,
    type ExperienceModel,
    experienceMediaModel,
    experienceModel,
    FeatureModel,
    rExperienceAmenityModel,
    rExperienceFeatureModel
} from '@repo/db';
import {
    type CountResponse,
    type Experience,
    type ExperienceAdminCreateInput,
    ExperienceAdminCreateInputSchema,
    ExperienceAdminSearchSchema,
    ExperienceDraftCreateInputSchema,
    type ExperienceOwnerUpdateInput,
    ExperienceOwnerUpdateInputSchema,
    type ExperienceSearch,
    ExperienceSearchSchema,
    type ExperienceUpdateInput,
    ExperienceUpdateInputSchema,
    PermissionEnum,
    PublicationStatusEnum,
    ServiceErrorCode,
    SlugRedirectEntityTypeEnum
} from '@repo/schemas';
import type { CrudNormalizersFromSchemas } from '../../base/base.crud.types';
import type {
    Actor,
    AdminSearchExecuteParams,
    PaginatedListOutput,
    ServiceConfig,
    ServiceContext,
    ServiceOutput
} from '../../types';
import { ServiceError } from '../../types';
import { normalizeContactInfo } from '../../utils';
import { hasPermission } from '../../utils/permission';
import { filterSoftDeletedRelations } from '../../utils/relations';
import type { ListingCatalogModel, ListingJunctionModel } from '../listing/base-listing.service';
import { BaseListingService } from '../listing/base-listing.service';
import {
    assertAdditionalDestinations,
    loadAdditionalDestinations,
    syncAdditionalDestinations
} from './experience.additional-destinations';
import {
    attachComposedExperienceMedia,
    attachComposedExperienceMediaList
} from './experience.media-read';
import {
    checkExperienceCanAdminList,
    checkExperienceCanCreate,
    checkExperienceCanDelete,
    checkExperienceCanEditAll,
    checkExperienceCanEditOwn,
    checkExperienceCanEditOwnOrAll,
    checkExperienceCanHardDelete,
    checkExperienceCanRestore,
    checkExperienceCanView,
    checkExperienceCanViewEntity
} from './experience.permissions';
import { resolveOnRequestPricePatch } from './experience.price-on-request';
import { projectExperienceOwnerAvatar, projectExperiencePublic } from './experience.projections';
import { resolveExperiencePublicSearch } from './experience.public-search';
import type { ExperienceHookState } from './experience.types';

/**
 * Business-logic service for experience listings.
 *
 * Extends {@link BaseListingService} with experience-specific model
 * wiring and operational-update gate.  All shared lifecycle behaviors (slug,
 * junction sync, owner-scoping, rating recompute) are provided by the base class.
 *
 * @example
 * ```ts
 * const service = new ExperienceService({});
 *
 * // Admin create (full identity control)
 * const result = await service.create(
 *   { name: 'City Kayak Tour', type: 'EXCURSION', destinationId: 'uuid', priceFrom: 150000, priceUnit: 'per_person' },
 *   actor,
 *   ctx
 * );
 *
 * // Owner operational update (schedule, contact, media…)
 * const update = await service.updateOwn(
 *   'listing-uuid',
 *   { openingHours: { ... }, contactInfo: { ... } },
 *   actor,
 *   ctx
 * );
 * ```
 */
export class ExperienceService extends BaseListingService<
    Experience,
    ExperienceModel,
    typeof ExperienceAdminCreateInputSchema,
    typeof ExperienceUpdateInputSchema,
    typeof ExperienceSearchSchema
> {
    static readonly ENTITY_NAME = 'experience';

    protected readonly entityName = ExperienceService.ENTITY_NAME;
    /** HOS-3080: a slug change records the retired slug, so the old URL can 301. */
    protected override readonly slugHistoryEntityType = SlugRedirectEntityTypeEnum.EXPERIENCE;

    protected readonly model: ExperienceModel;
    protected readonly createSchema = ExperienceAdminCreateInputSchema;

    protected override get ownerCreateSchema() {
        return ExperienceDraftCreateInputSchema;
    }
    protected readonly updateSchema = ExperienceUpdateInputSchema;
    protected readonly searchSchema = ExperienceSearchSchema;
    protected readonly normalizers: CrudNormalizersFromSchemas<
        typeof ExperienceAdminCreateInputSchema,
        typeof ExperienceUpdateInputSchema,
        typeof ExperienceSearchSchema
    > = {
        create: (data) => ({
            ...data,
            ...(data.contactInfo
                ? { contactInfo: normalizeContactInfo(data.contactInfo) as typeof data.contactInfo }
                : {})
        }),
        update: (data) => ({
            ...data,
            ...(data.contactInfo
                ? { contactInfo: normalizeContactInfo(data.contactInfo) as typeof data.contactInfo }
                : {})
        })
    };

    // -----------------------------------------------------------------------
    // Catalog / junction model instances (injectable for unit tests)
    // -----------------------------------------------------------------------

    /** @internal Overrideable in unit tests. */
    private _amenityModelInstance: ListingCatalogModel;
    /** @internal Overrideable in unit tests. */
    private _featureModelInstance: ListingCatalogModel;
    /** @internal Overrideable in unit tests. */
    private _amenityJunctionModelInstance: ListingJunctionModel<Record<string, unknown>>;
    /** @internal Overrideable in unit tests. */
    private _featureJunctionModelInstance: ListingJunctionModel<Record<string, unknown>>;

    /**
     * Relational media model used by the read-composition hooks (HOS-372).
     * @internal Overrideable in unit tests.
     */
    private _experienceMediaModelInstance: ExperienceMediaModel;

    constructor(config: ServiceConfig, mediaModel?: ExperienceMediaModel) {
        super(config, ExperienceService.ENTITY_NAME);
        this.model = experienceModel;
        this._experienceMediaModelInstance = mediaModel ?? experienceMediaModel;
        this.adminSearchSchema = ExperienceAdminSearchSchema;
        this._amenityModelInstance = new AmenityModel();
        this._featureModelInstance = new FeatureModel();
        // TYPE-WORKAROUND: concrete experience junction model bridged to the generic ListingJunctionModel contract
        this._amenityJunctionModelInstance =
            rExperienceAmenityModel as unknown as ListingJunctionModel<Record<string, unknown>>;
        // TYPE-WORKAROUND: concrete experience junction model bridged to the generic ListingJunctionModel contract
        this._featureJunctionModelInstance =
            rExperienceFeatureModel as unknown as ListingJunctionModel<Record<string, unknown>>;
    }

    // -----------------------------------------------------------------------
    // Abstract getter implementations (T-017)
    // -----------------------------------------------------------------------

    /**
     * FK column name on junction tables that references this entity.
     * Used by `syncListingAmenityJunction` / `syncListingFeatureJunction`.
     */
    protected override get _entityFkColumn(): string {
        return 'experienceId';
    }

    /**
     * Entity kind reported to the cache-revalidation pipeline (HOS-369 W2-4).
     *
     * Must match the `EntityChangeData` discriminant and the
     * `@repo/cache-tags` vocabulary exactly — a mismatch purges nothing while
     * still reporting success.
     */
    protected override get _revalidationEntityType(): 'experience' {
        return 'experience';
    }

    /** Experience-amenity junction model (satisfies {@link ListingJunctionModel}). */
    protected override get _amenityJunctionModel(): ListingJunctionModel<Record<string, unknown>> {
        return this._amenityJunctionModelInstance;
    }

    /** Experience-feature junction model. */
    protected override get _featureJunctionModel(): ListingJunctionModel<Record<string, unknown>> {
        return this._featureJunctionModelInstance;
    }

    /** Amenity catalog model — validates supplied amenity IDs before sync. */
    protected override get _amenityModel(): ListingCatalogModel {
        return this._amenityModelInstance;
    }

    /** Feature catalog model — validates supplied feature IDs before sync. */
    protected override get _featureModel(): ListingCatalogModel {
        return this._featureModelInstance;
    }

    /** Relational media model backing the read-composition hooks (HOS-372). */
    protected get _experienceMediaModel(): ExperienceMediaModel {
        return this._experienceMediaModelInstance;
    }

    // -----------------------------------------------------------------------
    // Media composition (HOS-372)
    // -----------------------------------------------------------------------
    //
    // Photos live in the relational `experience_media` table, not in a JSONB
    // blob, so every read path has to rebuild the `media` shape consumers
    // expect. These three hooks are the standard chokepoints
    // (getById/getBySlug/adminGetById go through `_afterGetByField`; `list()`
    // and `search()` through their own).
    //
    // WITHOUT this wiring the relational rows are written but never read: the
    // owner persists photos successfully and they appear nowhere. Any new
    // listing vertical must wire the same three hooks.
    //
    // Composition is batched (`findByExperiences`, one IN query) so a list page
    // does not go N+1.

    protected override async _afterGetByField(
        entity: Experience | null,
        _actor: Actor,
        ctx: ServiceContext
    ): Promise<Experience | null> {
        // HOS-2663: `findOneWithRelations` loads `faqs` regardless of `deletedAt`
        // (ADR-023), so a deleted FAQ kept coming back on every reload.
        const composed = await attachComposedExperienceMedia({
            entity,
            mediaModel: this._experienceMediaModel,
            tx: ctx?.tx
        });
        return filterSoftDeletedRelations(composed, ['faqs']);
    }

    protected override async _afterList(
        result: PaginatedListOutput<Experience>,
        _actor: Actor,
        ctx: ServiceContext
    ): Promise<PaginatedListOutput<Experience>> {
        if (!result?.items) return result;
        const items = await attachComposedExperienceMediaList({
            items: result.items,
            mediaModel: this._experienceMediaModel,
            tx: ctx?.tx
        });
        return { ...result, items };
    }

    protected override async _afterSearch(
        result: PaginatedListOutput<Experience>,
        _actor: Actor,
        ctx: ServiceContext
    ): Promise<PaginatedListOutput<Experience>> {
        if (!result?.items) return result;
        const items = await attachComposedExperienceMediaList({
            items: result.items,
            mediaModel: this._experienceMediaModel,
            tx: ctx?.tx
        });
        return { ...result, items };
    }

    // -----------------------------------------------------------------------
    // Relation loading defaults
    // -----------------------------------------------------------------------

    protected override getDefaultListRelations(): Record<string, boolean> {
        return { owner: true, destination: true };
    }

    protected override getDefaultGetByIdRelations(): Record<string, boolean> {
        return {
            owner: true,
            destination: true,
            amenities: true,
            features: true,
            faqs: true
        };
    }

    // -----------------------------------------------------------------------
    // Price on request (HOS-1943)
    // -----------------------------------------------------------------------
    //
    // An experience "a consultar" stores `priceFrom = NULL`, never 0. Both
    // hooks defer to the base listing hooks first (destination check, slug,
    // junction capture) and then apply `resolveOnRequestPricePatch` over the
    // result. The update hook reads the row the base hook already loaded into
    // `hookState.ownerActBefore`, so this costs no extra query.

    protected override async _beforeCreate(
        data: ExperienceAdminCreateInput,
        actor: Actor,
        ctx: ServiceContext
    ): Promise<Partial<Experience>> {
        const base = await super._beforeCreate(data, actor, ctx);
        const { patch } = resolveOnRequestPricePatch({
            data: data as Readonly<Record<string, unknown>>
        });
        // HOS-2640: validate now, write in `_afterCreate` once the row (and the
        // trigger-mirrored primary) exists.
        const additionalIds = (data as { additionalDestinationIds?: readonly string[] })
            .additionalDestinationIds;
        if (additionalIds !== undefined) {
            await assertAdditionalDestinations({
                primaryDestinationId: data.destinationId,
                ids: additionalIds,
                tx: ctx.tx
            });
            const hookState = (ctx as ServiceContext<ExperienceHookState>).hookState;
            if (hookState) hookState.pendingAdditionalDestinationIds = additionalIds;
        }
        return { ...base, ...patch };
    }

    protected override async _beforeUpdate(
        data: ExperienceUpdateInput,
        actor: Actor,
        ctx: ServiceContext
    ): Promise<Partial<Experience>> {
        const base = await super._beforeUpdate(data, actor, ctx);
        const hookState = (ctx as ServiceContext<ExperienceHookState>).hookState;
        // HOS-2640: the base hook strips the other write-only junction keys; this one is ours.
        const { additionalDestinationIds: additionalIds, ...baseRest } =
            base as Partial<Experience> & {
                additionalDestinationIds?: readonly string[];
            };
        if (additionalIds !== undefined) {
            await assertAdditionalDestinations({
                primaryDestinationId:
                    data.destinationId ??
                    (hookState?.ownerActBefore?.destinationId as string | undefined) ??
                    null,
                ids: additionalIds,
                tx: ctx.tx
            });
            if (hookState) hookState.pendingAdditionalDestinationIds = additionalIds;
        }
        const { patch, missingPrice } = resolveOnRequestPricePatch({
            data: data as Readonly<Record<string, unknown>>,
            current: hookState?.ownerActBefore ?? null
        });
        if (missingPrice) {
            // A NULL price is "a consultar" ONLY when the owner chose it. A PATCH
            // that clears the price, or turns the flag off without sending one,
            // would make every display show "Consultar precio" anyway.
            throw new ServiceError(
                ServiceErrorCode.VALIDATION_ERROR,
                'priceFrom: zodError.experience.priceFrom.required'
            );
        }
        return { ...baseRest, ...patch };
    }

    /**
     * Writes the additional destinations captured by `_beforeCreate` (HOS-2640),
     * then runs the base listing hook (junctions, owner act, revalidation).
     */
    protected override async _afterCreate(
        entity: Experience,
        actor: Actor,
        ctx: ServiceContext
    ): Promise<Experience> {
        const pending = (ctx as ServiceContext<ExperienceHookState>).hookState
            ?.pendingAdditionalDestinationIds;
        if (pending !== undefined) {
            await syncAdditionalDestinations({ experienceId: entity.id, ids: pending, tx: ctx.tx });
        }
        return super._afterCreate(entity, actor, ctx);
    }

    /**
     * Writes the additional destinations captured by `_beforeUpdate` (HOS-2640).
     * Runs AFTER the row update, so the trigger has already mirrored a changed primary.
     */
    protected override async _afterUpdate(
        entity: Experience,
        actor: Actor,
        ctx: ServiceContext
    ): Promise<Experience> {
        const pending = (ctx as ServiceContext<ExperienceHookState>).hookState
            ?.pendingAdditionalDestinationIds;
        if (pending !== undefined) {
            await syncAdditionalDestinations({ experienceId: entity.id, ids: pending, tx: ctx.tx });
        }
        return super._afterUpdate(entity, actor, ctx);
    }

    /**
     * Additional (non-primary) destinations of one experience, for the protected
     * and admin single reads (HOS-2640).
     *
     * @param experienceId - Experience to read.
     * @returns Additional destinations ordered by name.
     */
    public async loadAdditionalDestinations(experienceId: string) {
        return loadAdditionalDestinations(experienceId);
    }

    // -----------------------------------------------------------------------
    // Permission hooks — required by BaseCrudService
    // -----------------------------------------------------------------------

    protected _canCreate(actor: Actor, data: unknown): void {
        checkExperienceCanCreate(actor, data);
    }

    protected _canUpdate(actor: Actor, entity: Experience): void {
        checkExperienceCanEditOwnOrAll(actor, entity);
    }

    protected _canSoftDelete(actor: Actor, entity: Experience): void {
        checkExperienceCanDelete(actor, entity);
    }

    protected _canHardDelete(actor: Actor, entity: Experience): void {
        checkExperienceCanHardDelete(actor, entity);
    }

    protected _canRestore(actor: Actor, entity: Experience): void {
        checkExperienceCanRestore(actor, entity);
    }

    protected _canView(actor: Actor, entity: Experience): void {
        // HOS-2670: the predicate lives in `checkExperienceCanViewEntity` so the public FAQ
        // read gates its parent listing with exactly this rule.
        checkExperienceCanViewEntity(actor, entity);
    }

    protected _canList(actor: Actor): void {
        checkExperienceCanView(actor);
    }

    protected _canSearch(actor: Actor): void {
        checkExperienceCanView(actor);
    }

    protected _canCount(actor: Actor): void {
        checkExperienceCanView(actor);
    }

    protected _canUpdateVisibility(
        actor: Actor,
        entity: Experience,
        _newVisibility: unknown
    ): void {
        checkExperienceCanEditAll(actor, entity);
    }

    /**
     * Admin-list gate: verifies admin-panel access (base class) then checks
     * entity-specific listing permission.
     *
     * @param actor - The actor performing the action.
     * @throws {ServiceError} FORBIDDEN when the actor lacks the required permission.
     */
    protected override async _canAdminList(actor: Actor): Promise<void> {
        await super._canAdminList(actor);
        checkExperienceCanAdminList(actor);
    }

    // -----------------------------------------------------------------------
    // Public-tier projections (T-016)
    // -----------------------------------------------------------------------

    /**
     * Strips `adminInfo` and `ownerId` from a single entity for public-tier responses.
     *
     * Called by the base class `_executeAdminSearch` post-processing.
     *
     * @param entity - Raw experience entity from the database.
     * @returns Projected entity with private fields removed.
     */
    protected override _projectPublicEntity(entity: Experience): Experience {
        return projectExperiencePublic(entity) as Experience;
    }

    /**
     * List variant: resolves owner avatar then strips private fields.
     *
     * @param entities - Array of raw experience entities.
     * @returns Array of projected entities.
     */
    protected override _projectPublicEntityList(entities: Experience[]): Experience[] {
        return entities.map((e) => {
            const withAvatar = projectExperienceOwnerAvatar(e) ?? e;
            return this._projectPublicEntity(withAvatar);
        });
    }

    // -----------------------------------------------------------------------
    // Search execution (experience-specific filters)
    // -----------------------------------------------------------------------

    /**
     * Executes the public search query with experience-specific filter support.
     *
     * Scalar filters forwarded to the model: `type`, `destinationId`,
     * `ownerId`, `isFeatured`.
     *
     * `amenities` / `features` are junction-table filters applied as
     * `additionalConditions` built by `@repo/db`'s `buildExperienceCatalogConditions`
     * (HOS-2085), with intersection semantics (the listing must carry ALL of them).
     *
     * `minPrice` / `maxPrice` / `includeNoPrice` (HOS-3052) are applied by
     * `buildExperiencePriceConditions` against `price_from` (centavos).
     *
     * NOTE: `minRating` / `maxRating` are stripped here and NOT applied — they
     * read a derived aggregate the current model query does not expose.
     *
     * @param params - Validated search parameters from `ExperienceSearchSchema`.
     * @param _actor - The actor performing the action (public path; unused).
     * @param ctx - Service context for transaction propagation.
     * @returns Paginated experience listing results.
     */
    protected async _executeSearch(
        params: ExperienceSearch,
        _actor: Actor,
        ctx: ServiceContext
    ): Promise<PaginatedListOutput<Experience>> {
        const { scalarFilters, featuredFirst, additionalConditions } =
            resolveExperiencePublicSearch({
                params,
                searchableColumns: this.getSearchableColumns(),
                getTable: () => this.model.getTable()
            });

        // Public search MUST only surface listings with an active subscription
        // (AC-6.2 / AC-4.3): force publicationStatus=PUBLISHED AFTER
        // the caller's scalar filters so no query param can widen the result set.
        // Relations (destination, owner) are loaded so the web card transform can
        // read destinationName without an N+1 query (Bug B3 fix).
        //
        // BaseCrudRead.search strips page/pageSize/sortBy/sortOrder from params and
        // republishes them via ctx.pagination — so `_sortBy`/`_sortOrder` destructured
        // above are always undefined here. Forward the real sort from ctx.pagination
        // (mirroring EventService/AccommodationService), otherwise findAllWithRelations
        // builds no ORDER BY and the public listing's sort dropdown is a silent no-op
        // (BETA-119).
        const result = await this.model.findAllWithRelations(
            { destination: true, owner: true },
            {
                ...scalarFilters,
                deletedAt: null,
                publicationStatus: PublicationStatusEnum.PUBLISHED
            },
            {
                page: ctx?.pagination?.page,
                pageSize: ctx?.pagination?.pageSize,
                sortBy: ctx?.pagination?.sortBy,
                sortOrder: ctx?.pagination?.sortOrder,
                featuredFirst
            },
            additionalConditions.length > 0 ? additionalConditions : undefined,
            ctx?.tx
        );
        return result as unknown as PaginatedListOutput<Experience>; // TYPE-WORKAROUND: base list result narrowed to the experience entity type (Drizzle row vs Zod entity, same bridge as accommodation services)
    }

    /**
     * Count query mirroring `_executeSearch` filter logic.
     *
     * @param params - Validated search parameters.
     * @param _actor - The actor performing the action.
     * @param ctx - Service context.
     * @returns Total count of matching experience listings.
     */
    protected async _executeCount(
        params: ExperienceSearch,
        _actor: Actor,
        ctx: ServiceContext
    ): Promise<CountResponse> {
        const { scalarFilters, additionalConditions } = resolveExperiencePublicSearch({
            params,
            searchableColumns: this.getSearchableColumns(),
            getTable: () => this.model.getTable()
        });

        // Same resolution as `_executeSearch`: the total must describe the same
        // intersection as its items.

        // Mirror _executeSearch: count only publicly-visible (active-subscription)
        // listings so pagination totals match the filtered result set (AC-6.2).
        const count = await this.model.count(
            {
                ...scalarFilters,
                deletedAt: null,
                publicationStatus: PublicationStatusEnum.PUBLISHED
            },
            additionalConditions.length > 0
                ? { additionalConditions, tx: ctx?.tx }
                : { tx: ctx?.tx }
        );
        return { count };
    }

    /**
     * Admin search — inherits owner-scoping from the base class.
     *
     * Experience-specific entity filters (`type`, `destinationId`,
     * `ownerId`) are plain scalars that
     * the generic admin search builder handles natively via the where-clause builder.
     *
     * @param params - Admin search parameters assembled by `adminList()`.
     * @returns Paginated list with owner-scoping and public projections applied.
     */
    protected override async _executeAdminSearch(
        params: AdminSearchExecuteParams<Record<string, unknown>>
    ): Promise<PaginatedListOutput<Experience>> {
        return super._executeAdminSearch(params);
    }

    // -----------------------------------------------------------------------
    // Owner operational update (T-017)
    // -----------------------------------------------------------------------

    /**
     * Owner-scoped operational update for experience listings.
     *
     * ## Enforcement contract
     *
     * 1. **Schema validation**: payload is validated with
     *    `ExperienceOwnerUpdateInputSchema`, which ONLY permits operational
     *    sections (`openingHours`, `contactInfo`, `socialNetworks`, `media`,
     *    `isPriceOnRequest`, `richDescription`, `amenityIds`, `featureIds`,
     *    the `meetingPoint*` trio, and the practical ficha fields
     *    `durationMinutes` / `whatToBring` / `requirements`, and `policies`,
     *    which holds the cancellation rules and private groups since HOS-2060).
     *    Identity fields (`name`, `slug`, `type`, `priceFrom`, `priceUnit`,
     *    `destinationId`) are absent from the schema — any forged keys in the
     *    HTTP body are silently stripped.
     *
     *    That is also why adding a ficha field needs NO change here: the
     *    permitted set IS the schema, not a list maintained in this method. The
     *    corollary is the trap — a field left out of
     *    `ExperienceOwnerUpdateInputSchema` is stripped in silence and this
     *    method still answers 200, so the schema is the only place to look when
     *    an owner reports that an edit "does not save".
     * 2. **Ownership check**: a non-owner receives `NOT_FOUND` to prevent
     *    existence leakage (same pattern as SPEC-169 for accommodations).
     *    Staff holding `EXPERIENCE_EDIT_ALL` bypass the ownership check.
     * 3. **Single permission check** (SPEC-253 D2=b): gated on `EXPERIENCE_EDIT_OWN`
     *    (owner) OR `EXPERIENCE_EDIT_ALL` (staff). The former per-section permissions
     *    are removed — one check replaces all 8 conditional gates.
     * 4. **Delegation**: passes through to `this.update()` so that junction sync
     *    (`_beforeUpdate` / `_afterUpdate`) fires for amenity/feature changes.
     *
     * @param experienceId - UUID of the experience listing to update.
     * @param data - Validated operational-only update payload.
     * @param actor - The actor performing the update.
     * @param ctx - Optional service context for transaction propagation.
     * @returns `ServiceOutput<Experience>` wrapping the updated entity.
     */
    public async updateOwn(
        experienceId: string,
        data: ExperienceOwnerUpdateInput,
        actor: Actor,
        ctx?: ServiceContext<ExperienceHookState>
    ): Promise<ServiceOutput<Experience>> {
        try {
            // 1. Validate the payload against the owner-update schema (operational only).
            const parseResult = ExperienceOwnerUpdateInputSchema.safeParse(data);
            if (!parseResult.success) {
                const messages = parseResult.error.issues
                    .map((i) => `${i.path.join('.')}: ${i.message}`)
                    .join('; ');
                return {
                    error: {
                        code: ServiceErrorCode.VALIDATION_ERROR,
                        message: `Validation failed: ${messages}`
                    }
                };
            }
            const validated = parseResult.data;

            // HOS-1040: the season is a pair; half of one would break the DB CHECK.
            const { seasonStart, seasonEnd } = validated;
            if (
                (seasonStart !== undefined || seasonEnd !== undefined) &&
                (seasonStart === undefined ||
                    seasonEnd === undefined ||
                    (seasonStart === null) !== (seasonEnd === null))
            ) {
                return {
                    error: {
                        code: ServiceErrorCode.VALIDATION_ERROR,
                        message: 'Validation failed: seasonStart: zodError.experience.season.pair'
                    }
                };
            }

            // 2. Load the listing.
            const entity = await this.model.findById(experienceId, ctx?.tx);
            if (!entity) {
                return {
                    error: {
                        code: ServiceErrorCode.NOT_FOUND,
                        message: 'Experience listing not found'
                    }
                };
            }

            // 3. Ownership gate — non-owners receive NOT_FOUND (existence leak prevention).
            const isOwner = entity.ownerId === actor.id;
            const hasEditAll = hasPermission(actor, PermissionEnum.EXPERIENCE_EDIT_ALL);
            if (!isOwner && !hasEditAll) {
                return {
                    error: {
                        code: ServiceErrorCode.NOT_FOUND,
                        message: 'Experience listing not found'
                    }
                };
            }

            // 4. Single permission check (SPEC-253 D2=b): EXPERIENCE_EDIT_OWN covers all
            //    owner-accessible sections. Staff with EDIT_ALL bypass this gate.
            if (!hasEditAll) {
                checkExperienceCanEditOwn(actor, entity);
            }

            // 5. Delegate to base update() for junction sync + hook pipeline.
            //    Owner update schema is a strict subset of the full update schema,
            //    so casting is safe here.  Base update signature: update(actor, id, data, ctx?).
            //
            //    Base update() runs _canUpdate, which is owner-aware
            //    (checkExperienceCanEditOwnOrAll: EXPERIENCE_EDIT_ALL OR owner +
            //    EXPERIENCE_EDIT_OWN). updateOwn() already enforced ownership and the
            //    single EXPERIENCE_EDIT_OWN gate above, and the payload was validated
            //    against the owner schema (operational fields only), so the actor
            //    passes the base gate without any privilege elevation.
            return this.update(
                actor,
                experienceId,
                validated as ExperienceUpdateInput,
                ctx as ServiceContext
            );
        } catch (err) {
            if (err instanceof ServiceError) {
                return { error: { code: err.code, message: err.message } };
            }
            return {
                error: {
                    code: ServiceErrorCode.INTERNAL_ERROR,
                    message: err instanceof Error ? err.message : String(err)
                }
            };
        }
    }
}
