import { AccommodationModel, FeatureModel, features, RAccommodationFeatureModel } from '@repo/db';
import type {
    Accommodation,
    AccommodationFeatureRelation,
    AccommodationIdType,
    Feature,
    FeatureIdType
} from '@repo/schemas';
import {
    AddFeatureToAccommodationInputSchema,
    FeatureCreateInputSchema as CreateFeatureSchema,
    FeatureAdminSearchSchema,
    GetAccommodationsByFeatureSchema,
    GetFeaturesForAccommodationSchema,
    LifecycleStatusEnum,
    RemoveFeatureFromAccommodationInputSchema,
    HttpFeatureSearchSchema as SearchFeatureSchema,
    ServiceErrorCode,
    FeatureUpdateInputSchema as UpdateFeatureSchema,
    VisibilityEnum
} from '@repo/schemas';
import { sql } from 'drizzle-orm';
import type { z } from 'zod';
import { BaseCrudRelatedService } from '../../base/base.crud.related.service';
import type { CrudNormalizersFromSchemas } from '../../base/base.crud.types';
import type { ServiceOutput } from '../../types';
import { type Actor, type ServiceConfig, type ServiceContext, ServiceError } from '../../types';
import { resolveCatalogSort } from '../../utils/catalog-sort';
// generateFeatureSlug removed: JSONB name column dropped in SPEC-266 T-001.
import { normalizeListInput, normalizeViewInput } from './feature.normalizers';
import {
    checkCanAddFeatureToAccommodation,
    checkCanAdminList,
    checkCanCountFeatures,
    checkCanCreateFeature,
    checkCanDeleteFeature,
    // `checkCanGetAccommodationsByFeature` / `checkCanGetFeaturesForAccommodation`
    // are deliberately NOT imported: both read methods below serve routes on the
    // public tier, and gating a public read behind an EDIT permission is what
    // killed those two endpoints in production (H-38). The helpers stay in
    // `feature.permissions.ts` for a future admin-tier route — the defect was
    // calling them from a public path, not the helpers themselves.
    checkCanListFeatures,
    checkCanRemoveFeatureFromAccommodation,
    checkCanRestoreFeature,
    checkCanUpdateFeature,
    checkCanViewFeature
} from './feature.permissions';

/** Junction-page cap for {@link FeatureService.getAccommodationsByFeature} (unchanged by HOS-288). */
const ACCOMMODATIONS_BY_FEATURE_PAGE_SIZE = 100;

/**
 * Service for managing features. Implements business logic, permissions, and hooks for Feature entities.
 * @extends BaseCrudRelatedService
 */
export class FeatureService extends BaseCrudRelatedService<
    Feature,
    FeatureModel,
    RAccommodationFeatureModel,
    typeof CreateFeatureSchema,
    typeof UpdateFeatureSchema,
    typeof SearchFeatureSchema
> {
    static readonly ENTITY_NAME = 'feature';
    protected readonly entityName = FeatureService.ENTITY_NAME;
    public readonly model: FeatureModel;

    public readonly createSchema = CreateFeatureSchema;
    public readonly updateSchema = UpdateFeatureSchema;
    public readonly searchSchema = SearchFeatureSchema;
    /**
     * Admin search schema for feature list filtering.
     * Uses default _executeAdminSearch() because all entity-specific filter fields
     * map directly to table column names (no JSONB extraction, field renames, or range filters needed).
     */
    protected readonly adminSearchSchema = FeatureAdminSearchSchema;

    protected getDefaultListRelations() {
        return undefined;
    }

    /**
     * Features are searched by `slug`.
     *
     * Same shape as `AmenityService`: SPEC-266 dropped the `name` column and
     * labels come from `@repo/i18n` keyed by slug, so the inherited
     * `['name']` default matched nothing and admin search returned the whole
     * catalogue (HOS-1117).
     */
    protected override getSearchableColumns(): string[] {
        return ['slug'];
    }

    protected readonly normalizers: CrudNormalizersFromSchemas<
        typeof CreateFeatureSchema,
        typeof UpdateFeatureSchema,
        typeof SearchFeatureSchema
    > = {
        list: normalizeListInput,
        view: normalizeViewInput
    };

    protected readonly accommodationModel: AccommodationModel;

    constructor(
        ctx: ServiceConfig,
        model?: FeatureModel,
        relatedModel?: RAccommodationFeatureModel,
        accommodationModel?: AccommodationModel
    ) {
        super(ctx, FeatureService.ENTITY_NAME, relatedModel);
        this.model = model ?? new FeatureModel();
        this.accommodationModel = accommodationModel ?? new AccommodationModel();
    }

    /**
     * Lifecycle hook: normalizes input before creating a feature.
     * Slug must be provided explicitly; auto-generation from name is no longer
     * possible because the JSONB `name` column was dropped in SPEC-266 T-001.
     */
    protected async _beforeCreate(
        data: z.infer<typeof CreateFeatureSchema>,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<Partial<Feature>> {
        const slug = data.slug;

        // Set default values for optional fields
        const isBuiltin = data.isBuiltin ?? false;
        const isFeatured = data.isFeatured ?? false;

        return {
            ...data,
            slug,
            isBuiltin,
            isFeatured
        };
    }

    /**
     * Lifecycle hook: normalizes input before updating a feature.
     * Slug must be provided explicitly; auto-generation from name is no longer
     * possible because the JSONB `name` column was dropped in SPEC-266 T-001.
     */
    protected async _beforeUpdate(
        data: z.infer<typeof UpdateFeatureSchema>,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<Partial<Feature>> {
        const slug = data.slug;
        return { ...data, slug };
    }

    protected _canCreate(actor: Actor, _data: z.infer<typeof CreateFeatureSchema>): void {
        checkCanCreateFeature(actor);
    }
    protected _canUpdate(actor: Actor, entity: Feature): void {
        checkCanUpdateFeature(actor, entity);
    }
    protected _canDelete(actor: Actor, entity: Feature): void {
        checkCanDeleteFeature(actor, entity);
    }
    protected _canView(actor: Actor, entity: Feature): void {
        checkCanViewFeature(actor, entity);
    }
    protected _canList(actor: Actor): void {
        checkCanListFeatures(actor);
    }
    protected _canSearch(actor: Actor): void {
        checkCanListFeatures(actor);
    }
    protected _canCount(actor: Actor): void {
        checkCanCountFeatures(actor);
    }

    protected _canSoftDelete(actor: Actor, entity: Feature): void {
        checkCanDeleteFeature(actor, entity);
    }
    protected _canHardDelete(actor: Actor, entity: Feature): void {
        checkCanDeleteFeature(actor, entity);
    }
    protected _canRestore(actor: Actor, entity: Feature): void {
        // HOS-3812: the admin restore route gates on FEATURE_DELETE (there is no
        // FEATURE_RESTORE), so the service asks for the very same permission.
        checkCanRestoreFeature(actor, entity);
    }
    protected _canUpdateVisibility(actor: Actor, entity: Feature, _newVisibility?: unknown): void {
        checkCanUpdateFeature(actor, entity);
    }

    protected _canAddFeatureToAccommodation(actor: Actor): void {
        checkCanAddFeatureToAccommodation(actor);
    }
    protected _canRemoveFeatureFromAccommodation(actor: Actor): void {
        checkCanRemoveFeatureFromAccommodation(actor);
    }
    /**
     * @inheritdoc
     * Verifies admin access via base class, then checks entity-specific permission.
     */
    protected async _canAdminList(actor: Actor): Promise<void> {
        await super._canAdminList(actor);
        checkCanAdminList(actor);
    }
    protected async _executeSearch(
        params: z.infer<typeof SearchFeatureSchema>,
        _actor: Actor,
        ctx: ServiceContext
    ): Promise<{ items: Feature[]; total: number }> {
        const { slug, isFeatured, isBuiltin, applicableVertical, category } = params;
        // BaseCrudRead.search strips page/pageSize before this hook and re-publishes
        // them on ctx.pagination (SPEC-088). Without forwarding them the model applied
        // its own default and every list was capped at 20 rows, whatever pageSize the
        // caller asked for.
        const page = ctx.pagination?.page ?? 1;
        const pageSize = ctx.pagination?.pageSize ?? 10;
        const where: Record<string, unknown> = {};
        // The JSONB name column was dropped in SPEC-266 T-001. Text search is now
        // done via the slug field (exact match). safeIlike on features.slug is
        // available for callers that need partial slug matching.
        if (slug) where.slug = slug;
        if (typeof isFeatured === 'boolean') where.isFeatured = isFeatured;
        if (typeof isBuiltin === 'boolean') where.isBuiltin = isBuiltin;
        // HOS-2058: `?category=VIEW` filters by FeatureCategoryEnum (NULL rows never match).
        if (category) where.category = category;
        // FeatureModel applies no soft-delete default, so a retired catalog row
        // (data migration 0147) would otherwise reach the public filters.
        where.deletedAt = null;

        // SPEC-266 T-005: array containment filter for applicable_verticals.
        // buildWhereClause cannot handle text[] containment, so we build the
        // SQL condition manually and pass it as additionalConditions.
        const additionalConditions = applicableVertical
            ? [sql`${applicableVertical} = ANY(${features.applicableVerticals})`]
            : undefined;

        const { items, total } = await this.model.findAll(
            where,
            {
                page,
                pageSize,
                // HOS-2068: allow-listed sort only, with a deterministic tie-break.
                ...resolveCatalogSort({ pagination: ctx.pagination })
            },
            additionalConditions
        );
        return { items, total };
    }

    protected async _executeCount(
        params: z.infer<typeof SearchFeatureSchema>,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<{ count: number }> {
        const { slug, isFeatured, isBuiltin, applicableVertical, category } = params;
        const where: Record<string, unknown> = {};
        // The JSONB name column was dropped in SPEC-266 T-001. Text search is now
        // done via the slug field (exact match). safeIlike on features.slug is
        // available for callers that need partial slug matching.
        if (slug) where.slug = slug;
        if (typeof isFeatured === 'boolean') where.isFeatured = isFeatured;
        if (typeof isBuiltin === 'boolean') where.isBuiltin = isBuiltin;
        // HOS-2058: `?category=VIEW` filters by FeatureCategoryEnum (NULL rows never match).
        if (category) where.category = category;
        // FeatureModel applies no soft-delete default, so a retired catalog row
        // (data migration 0147) would otherwise reach the public filters.
        where.deletedAt = null;

        // SPEC-266 T-005: array containment filter for applicable_verticals.
        const additionalConditions = applicableVertical
            ? [sql`${applicableVertical} = ANY(${features.applicableVerticals})`]
            : undefined;

        const count = await this.model.count(where, { additionalConditions });
        return { count };
    }

    /**
     * Searches for features with accommodation counts.
     * Uses a single batch COUNT query instead of N+1 individual queries.
     *
     * The JSONB `name` column was dropped in SPEC-266 T-001. Text search is now
     * done via the `slug` field (exact match). Partial slug matching can be
     * added by callers using `safeIlike(features.slug, term)` in additional conditions.
     *
     * @param actor - The actor performing the action
     * @param params - The search parameters with optional filters
     * @param ctx - Optional service context carrying transaction and hookState.
     * @returns Features with accommodation counts
     */
    public async searchForList(
        actor: Actor,
        params: {
            filters?: { slug?: string; isFeatured?: boolean; isBuiltin?: boolean };
            pagination?: { page?: number; pageSize?: number };
        } = {},
        _ctx?: ServiceContext
    ): Promise<{
        items: Array<Feature & { accommodationCount?: number }>;
        total: number;
    }> {
        await this._canSearch(actor);
        const { pagination, filters = {} } = params;
        const { slug, isFeatured, isBuiltin } = filters;
        const page = pagination?.page ?? 1;
        const pageSize = pagination?.pageSize ?? 10;

        const where: Record<string, unknown> = {};
        // The JSONB name column was dropped in SPEC-266 T-001. Text search is now
        // done via the slug field (exact match). safeIlike on features.slug is
        // available for callers that need partial slug matching.
        if (slug) where.slug = slug;
        if (typeof isFeatured === 'boolean') where.isFeatured = isFeatured;
        if (typeof isBuiltin === 'boolean') where.isBuiltin = isBuiltin;

        const { items, total } = await this.model.findAll(where, { page, pageSize });

        // Batch fetch accommodation counts in a single query instead of N+1
        const featureIds = items.map((feature) => feature.id as string);
        const countsMap = await this.relatedModel.countAccommodationsByFeatureIds(featureIds);

        const itemsWithCounts = items.map((feature) => ({
            ...feature,
            accommodationCount: countsMap.get(feature.id as string) ?? 0
        }));

        return {
            items: itemsWithCounts,
            total
        };
    }

    protected createDefaultRelatedModel(): RAccommodationFeatureModel {
        return new RAccommodationFeatureModel();
    }

    /**
     * Adds a feature to an accommodation, ensuring validation, permissions, and uniqueness.
     * @param actor - The actor performing the action
     * @param params - The params required to add the feature to the accommodation
     * @param ctx - Optional service context carrying transaction and hookState.
     */
    public async addFeatureToAccommodation(
        actor: Actor,
        params: z.infer<typeof AddFeatureToAccommodationInputSchema>,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ relation: AccommodationFeatureRelation }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'addFeatureToAccommodation',
            input: { actor, ...params },
            schema: AddFeatureToAccommodationInputSchema,
            ctx,
            execute: async (validatedParams, actor) => {
                await this._canAddFeatureToAccommodation(actor);
                const { accommodationId, featureId, comments } = validatedParams;
                // Verify feature exists AND is live: `findOne` does not filter
                // `deletedAt`, and this adds a NEW link, so a retired catalog row
                // is refused like a missing one (HOS-2067).
                const feature = await this.model.findOne({ id: featureId as FeatureIdType });
                if (!feature || feature.deletedAt) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Feature not found');
                }
                const accommodation = await this.accommodationModel.findOne({
                    id: accommodationId as AccommodationIdType
                });
                if (!accommodation) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
                }
                // Verify that the relation does not already exist
                const existing = await this.relatedModel.findOne({
                    accommodationId: accommodationId as AccommodationIdType,
                    featureId: featureId as FeatureIdType
                });
                if (existing) {
                    throw new ServiceError(
                        ServiceErrorCode.ALREADY_EXISTS,
                        'Feature already added to accommodation'
                    );
                }
                // Create the relation
                const relation = await this.relatedModel.create({
                    accommodationId: accommodationId as AccommodationIdType,
                    featureId: featureId as FeatureIdType,
                    comments: comments || undefined // handle null
                });
                return { relation };
            }
        });
    }

    /**
     * Removes a feature from an accommodation.
     * @param actor - The actor performing the action
     * @param params - The params required to remove the feature from the accommodation
     * @param ctx - Optional service context carrying transaction and hookState.
     */
    public async removeFeatureFromAccommodation(
        actor: Actor,
        params: z.infer<typeof RemoveFeatureFromAccommodationInputSchema>,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ relation: AccommodationFeatureRelation }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'removeFeatureFromAccommodation',
            input: { actor, ...params },
            schema: RemoveFeatureFromAccommodationInputSchema,
            ctx,
            execute: async (validatedParams, actor) => {
                await this._canRemoveFeatureFromAccommodation(actor);
                const { accommodationId, featureId } = validatedParams;
                // Verify relation exists (implies feature exists, no separate check needed)
                const existing = await this.relatedModel.findOne({
                    accommodationId: accommodationId as AccommodationIdType,
                    featureId: featureId as FeatureIdType
                });
                if (!existing) {
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        'Feature relation not found for this accommodation'
                    );
                }
                // Remove relation using softDelete and ensure it returns non-null
                const softDeleted = await this.relatedModel.softDelete(
                    {
                        accommodationId: accommodationId as AccommodationIdType,
                        featureId: featureId as FeatureIdType
                    },
                    actor.id
                );
                if (!softDeleted) {
                    throw new ServiceError(
                        ServiceErrorCode.INTERNAL_ERROR,
                        'Failed to delete feature relation'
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
     * Retrieves all features for a given accommodation.
     * @param actor - The actor performing the action
     * @param params - The params containing the accommodation ID
     * @param ctx - Optional service context carrying transaction and hookState.
     */
    public async getFeaturesForAccommodation(
        actor: Actor,
        params: z.infer<typeof GetFeaturesForAccommodationSchema>,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ features: Feature[] }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getFeaturesForAccommodation',
            input: { actor, ...params },
            schema: GetFeaturesForAccommodationSchema,
            ctx,
            execute: async (validatedParams) => {
                // No permission gate: this serves `GET
                // /api/v1/public/features/accommodation/{id}`, a PUBLIC route
                // (`createPublicRoute`, no `requiredPermissions`, `cacheTTL: 300`).
                //
                // It used to call `checkCanGetFeaturesForAccommodation`, which
                // demands `ACCOMMODATION_FEATURES_EDIT` — permission to EDIT the
                // catalog — so every visitor got 403 and the endpoint was dead in
                // production (H-38). A feature list is already rendered on the
                // public accommodation page; there was nothing to protect.
                const { accommodationId } = validatedParams;
                // Single query with JOIN instead of 2 sequential queries
                const { items: relationsWithFeature } =
                    await this.relatedModel.findAllWithRelations(
                        { feature: true },
                        { accommodationId },
                        { page: 1, pageSize: 100 }
                    );

                const features = relationsWithFeature
                    .filter((r) => 'feature' in r && r.feature != null)
                    .map((r) => (r as AccommodationFeatureRelation & { feature: Feature }).feature)
                    .sort((a, b) => (b.displayWeight ?? 50) - (a.displayWeight ?? 50));

                return { features };
            }
        });
    }

    /**
     * Retrieves all accommodations that have a specific feature.
     *
     * HOS-288 — the `PUBLIC`/`ACTIVE` predicates below are load-bearing. This route's prefix is
     * in `PUBLIC_CACHE_ENDPOINTS`, the public cache key carries NO Authorization, and
     * `cacheMiddleware` runs BEFORE `authMiddleware` (only 200/404 are stored), so the first
     * privileged 200 is replayed to every anonymous caller for the TTL: the gate below is
     * DECORATIVE and the RESPONSE is what must be anonymous-safe. That also rules out
     * owner-scoping, and `ACCOMMODATION_FEATURES_EDIT` is held by multi-tenant `RoleEnum.HOST`.
     * Long form + the open follow-up: `getAccommodationsByFeature.soft-delete.test.ts`.
     *
     * @param actor - The actor performing the action
     * @param params - The params containing the feature ID
     * @param ctx - Optional service context carrying transaction and hookState.
     */
    public async getAccommodationsByFeature(
        actor: Actor,
        params: z.infer<typeof GetAccommodationsByFeatureSchema>,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ accommodations: Accommodation[] }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getAccommodationsByFeature',
            input: { actor, ...params },
            schema: GetAccommodationsByFeatureSchema,
            ctx,
            execute: async (validatedParams) => {
                // No permission gate: this serves `GET
                // /api/v1/public/features/{featureId}/accommodations`, a PUBLIC
                // list route (`createPublicListRoute`, no `requiredPermissions`,
                // `cacheTTL: 300`).
                //
                // It used to call `checkCanGetAccommodationsByFeature`, which
                // demands `ACCOMMODATION_FEATURES_EDIT`, so every visitor got 403
                // (H-38). Per the note above, that gate was DECORATIVE anyway —
                // the cache runs before auth on this prefix and its key carries
                // no Authorization. What keeps the payload anonymous-safe is the
                // `PUBLIC` + `ACTIVE` + soft-delete filtering below, and that
                // stays exactly as it was.
                const { featureId } = validatedParams;
                const feature = await this.model.findOne({ id: featureId as FeatureIdType });
                if (!feature) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Feature not found');
                }
                // Step 1 — the feature's accommodation ids, straight off the junction.
                const { items: relations } = await this.relatedModel.findAll(
                    { featureId },
                    { page: 1, pageSize: ACCOMMODATIONS_BY_FEATURE_PAGE_SIZE }
                );

                const accommodationIds = [
                    ...new Set(
                        relations
                            .map(
                                (r) => (r as AccommodationFeatureRelation).accommodationId as string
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

                return { accommodations };
            }
        });
    }
}
