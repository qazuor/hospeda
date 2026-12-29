import {
    AccommodationModel,
    accommodationTargetCondition,
    ExperienceModel,
    OwnerPromotionModel,
    UserModel,
    VenueModel
} from '@repo/db';
import { ownerPromotions } from '@repo/db/schemas';
import type {
    OwnerPromotion,
    OwnerPromotionCreateInput,
    OwnerPromotionSearchInput,
    OwnerPromotionUpdateInput,
    TouristAudienceEnum
} from '@repo/schemas';
import {
    LifecycleStatusEnum,
    OwnerPromotionAdminSearchSchema,
    OwnerPromotionCreateInputSchema,
    OwnerPromotionEntityTypeEnum,
    OwnerPromotionSearchSchema,
    OwnerPromotionUpdateInputSchema,
    ServiceErrorCode,
    TouristAudienceEnumSchema
} from '@repo/schemas';
import type { SQL } from 'drizzle-orm';
import { and, gte, isNull, lte, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { BaseCrudService } from '../../base/base.crud.service';
import {
    type Actor,
    type PaginatedListOutput,
    type ServiceConfig,
    type ServiceContext,
    ServiceError,
    type ServiceOutput
} from '../../types';
import {
    ALL_TOURIST_AUDIENCES,
    resolvePublicAudienceFilter
} from './ownerPromotion.audience-scope';
import {
    buildTouristAudienceCondition,
    type OwnerPromotionWithAccommodationSlug,
    withAccommodationSlugs
} from './ownerPromotion.exclusive-deals';
import {
    generateOwnerPromotionSlug,
    isVipResumption,
    resolveActivationStamps
} from './ownerPromotion.helpers';
import {
    emitOwnerPromotionLifecycleEvent,
    OwnerPromotionLifecycleEventType
} from './ownerPromotion.lifecycle-events';
import { resolvePromotionNames } from './ownerPromotion.names';
import {
    checkCanAdminList,
    checkCanCount,
    checkCanCreate,
    checkCanHardDelete,
    checkCanList,
    checkCanRestore,
    checkCanSearch,
    checkCanSoftDelete,
    checkCanUpdate,
    checkCanUpdateVisibility,
    checkCanView
} from './ownerPromotion.permissions';
import {
    assertCreateBenefit,
    resolvePromotionTarget,
    validatePromotionUpdate
} from './ownerPromotion.target';
import { buildAccommodationVisibilityCondition } from './ownerPromotion.visibility';

/**
 * Per-request mutable hook state for `OwnerPromotionService`.
 *
 * Carried inside `ServiceContext.hookState` across `_beforeUpdate` → `_afterUpdate`
 * to detect the non-ACTIVE → ACTIVE lifecycle transition without re-fetching.
 */
export interface OwnerPromotionHookState {
    /** ID of the entity being updated (injected by the `update()` override). */
    updateId?: string;
    /**
     * The `lifecycleState` value of the entity BEFORE the update was applied.
     * `undefined` when the entity was not fetched (e.g. no `updateId` set).
     */
    previousLifecycleState?: string;
    /**
     * HOS-2589 D-8: set by the API when it checked that the promotion's owner holds
     * `vip_only_promotions`. Only then may a paused «Solo VIP» promotion be resumed
     * as «Solo VIP»; without it the update is refused (ENTITLEMENT_REQUIRED).
     */
    vipOnlyVerified?: boolean;
}

/**
 * Whether a search `entityType` names something other than an accommodation. The public
 * search reads accommodation promotions only (HOS-2270), so such a value matches nothing.
 *
 * @param entityType - The `entityType` of a search input, when present.
 * @returns `true` when the value is present and not `accommodation`.
 */
function isNonAccommodationType(entityType: OwnerPromotionEntityTypeEnum | undefined): boolean {
    return entityType !== undefined && entityType !== OwnerPromotionEntityTypeEnum.ACCOMMODATION;
}

/**
 * Service for managing owner promotions (discounts for VIP tourists).
 * Only owners with Pro or Premium plans can create promotions.
 *
 * Permission model:
 * - `_ANY` permissions allow operating on any promotion regardless of ownership.
 * - `_OWN` permissions allow operating only on promotions owned by the actor.
 */
export class OwnerPromotionService extends BaseCrudService<
    OwnerPromotion,
    OwnerPromotionModel,
    typeof OwnerPromotionCreateInputSchema,
    typeof OwnerPromotionUpdateInputSchema,
    typeof OwnerPromotionSearchSchema
> {
    static readonly ENTITY_NAME = 'ownerPromotion';
    protected readonly entityName = OwnerPromotionService.ENTITY_NAME;
    protected readonly model: OwnerPromotionModel;

    protected readonly createSchema = OwnerPromotionCreateInputSchema;
    protected readonly updateSchema = OwnerPromotionUpdateInputSchema;
    protected readonly searchSchema = OwnerPromotionSearchSchema;

    protected getDefaultListRelations() {
        return { owner: true };
    }

    protected override async _afterAdminList(
        result: PaginatedListOutput<OwnerPromotion>,
        actor: Actor,
        ctx: ServiceContext
    ) {
        const list = await super._afterAdminList(result, actor, ctx);
        return {
            ...list,
            items: await resolvePromotionNames({
                items: list.items,
                models: {
                    user: this.userModel,
                    accommodation: this.accommodationModel,
                    venue: this.venueModel,
                    experience: this.experienceModel
                },
                ctx
            })
        };
    }

    private readonly userModel = new UserModel();

    /**
     * Returns the columns to search against when the `search` query param is provided.
     * Owner promotions are searched by title and description.
     */
    protected override getSearchableColumns(): string[] {
        return ['title', 'description'];
    }

    /**
     * AccommodationModel instance, used to resolve the ownerId of an accommodation
     * for D-4 owner-wide promotions in `_executeSearch` / `_executeCount`.
     */
    private readonly accommodationModel: AccommodationModel;

    /** Validates the target of a venue promotion (HOS-2270). */
    private readonly venueModel: VenueModel;

    /** Validates the target of an experience promotion (HOS-2705). */
    private readonly experienceModel: ExperienceModel;

    constructor(
        ctx: ServiceConfig & {
            model?: OwnerPromotionModel;
            accommodationModel?: AccommodationModel;
            venueModel?: VenueModel;
            experienceModel?: ExperienceModel;
        }
    ) {
        super(ctx, OwnerPromotionService.ENTITY_NAME);
        this.model = ctx.model ?? new OwnerPromotionModel();
        this.accommodationModel = ctx.accommodationModel ?? new AccommodationModel();
        this.venueModel = ctx.venueModel ?? new VenueModel();
        this.experienceModel = ctx.experienceModel ?? new ExperienceModel();
        this.adminSearchSchema = OwnerPromotionAdminSearchSchema;
    }

    /**
     * Builds the G-3 active-window condition:
     * `validFrom <= now AND (validUntil IS NULL OR validUntil >= now)`.
     * A NULL `validUntil` means no expiry. The `?? sql\`1=1\`` fallback avoids an
     * unsafe `as SQL` cast (`and()` is never actually undefined here).
     */
    private buildActiveWindowCondition(now: Date): SQL {
        return (
            and(
                lte(ownerPromotions.validFrom, now),
                or(isNull(ownerPromotions.validUntil), gte(ownerPromotions.validUntil, now))
            ) ?? sql`1=1`
        );
    }

    protected _canCreate(actor: Actor, data: OwnerPromotionCreateInput): void {
        checkCanCreate(actor, data);
    }

    /**
     * Lifecycle hook before create. Validates the target (no FK: the listing must
     * exist and be the owner's; HOS-2270/HOS-2361), checks the benefit (a `special_offer` text is moderated)
     * and derives a unique slug (NOT NULL, no DB default) when none is supplied.
     */
    protected async _beforeCreate(
        data: OwnerPromotionCreateInput,
        _actor: Actor,
        ctx: ServiceContext
    ): Promise<Partial<OwnerPromotion>> {
        const target = await resolvePromotionTarget({
            ownerId: data.ownerId,
            entityType: data.entityType,
            entityId: data.entityId,
            accommodationModel: this.accommodationModel,
            venueModel: this.venueModel,
            experienceModel: this.experienceModel,
            tx: ctx.tx
        });
        await assertCreateBenefit({
            entityType: target.entityType,
            discountType: data.discountType,
            description: data.description
        });
        const slug = data.slug ?? (await generateOwnerPromotionSlug(data.title, this.model));
        // HOS-2589 §7.7: a promotion created live is first activated now.
        const firstActivatedAt =
            (data.lifecycleState ?? LifecycleStatusEnum.ACTIVE) === LifecycleStatusEnum.ACTIVE
                ? new Date()
                : null;
        return { ...data, ...target, slug, firstActivatedAt };
    }

    protected _canUpdate(actor: Actor, entity: OwnerPromotion): void {
        checkCanUpdate(actor, entity);
    }

    protected _canSoftDelete(actor: Actor, entity: OwnerPromotion): void {
        checkCanSoftDelete(actor, entity);
    }

    protected _canHardDelete(actor: Actor, entity: OwnerPromotion): void {
        checkCanHardDelete(actor, entity);
    }

    protected _canRestore(actor: Actor, entity: OwnerPromotion): void {
        checkCanRestore(actor, entity);
    }

    protected _canView(actor: Actor, entity: OwnerPromotion): void {
        checkCanView(actor, entity);
    }

    protected _canList(actor: Actor): void {
        checkCanList(actor);
    }

    protected _canSearch(actor: Actor): void {
        checkCanSearch(actor);
    }

    protected _canCount(actor: Actor): void {
        checkCanCount(actor);
    }

    protected _canUpdateVisibility(
        actor: Actor,
        entity: OwnerPromotion,
        newVisibility: unknown
    ): void {
        checkCanUpdateVisibility(actor, entity, newVisibility);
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
        params: OwnerPromotionSearchInput,
        _actor: Actor,
        ctx: ServiceContext
    ) {
        // BaseCrudRead.search() strips page/pageSize/sortBy/sortOrder from params
        // before reaching this hook (SPEC-088 AC-088-03) and re-publishes them via
        // ctx.pagination. Reading from params would always yield the Zod defaults
        // (1/20) — pagination would be permanently broken. Read from ctx instead.
        const page = ctx.pagination?.page ?? 1;
        const pageSize = ctx.pagination?.pageSize ?? 20;

        // AC-005-01 strict enforcement: public search always filters by ACTIVE,
        // overriding any caller-supplied lifecycleState to prevent DRAFT/ARCHIVED
        // leakage via query-param manipulation. Admin path (adminList ->
        // _executeAdminSearch) is unaffected and honors caller filters.
        const filterParams = { ...params };
        filterParams.lifecycleState = LifecycleStatusEnum.ACTIVE;
        // SPEC-285 FIX 2: deletedAt: null guards against soft-deleted promos leaking
        // through the generic path (the D-4 path already filters these in the model).
        // HOS-2270: the ACCOMMODATION door; venue promotions never show up here.
        const publicFilter = {
            ...filterParams,
            deletedAt: null,
            entityType: OwnerPromotionEntityTypeEnum.ACCOMMODATION
        };

        // G-3 active-window: only return promos that are currently valid.
        // Added in SPEC-285 T-003a — previously the service did not filter by date.
        const now = new Date();
        const windowCondition = this.buildActiveWindowCondition(now);
        // HOS-2590: a VIP-only promotion reaches only a reader whose scope has `vip`.
        const { touristAudiences, audienceCondition } = resolvePublicAudienceFilter({ ctx });

        // HOS-2361: this list holds accommodation promotions only, so another
        // `entityType` matches nothing.
        if (isNonAccommodationType(params.entityType)) {
            return { items: [], total: 0 };
        }

        // D-4 (SPEC-285): when the caller supplies entityId (HTTP input), use
        // the OR query that includes owner-wide (entity_id IS NULL) promos for the
        // same owner — these would be silently invisible otherwise.
        if (params.entityId) {
            const accommodation = await this.accommodationModel.findById(params.entityId);
            if (!accommodation) {
                return { items: [], total: 0 };
            }
            return this.model.findActiveForAccommodation(
                {
                    accommodationId: params.entityId,
                    ownerId: accommodation.ownerId,
                    touristAudiences
                },
                { page, pageSize }
            );
        }

        return this.model.findAll(publicFilter, { page, pageSize }, [
            windowCondition,
            audienceCondition
        ]);
    }

    protected async _executeCount(
        params: OwnerPromotionSearchInput,
        _actor: Actor,
        _ctx: ServiceContext
    ) {
        // ACTIVE forced over any caller value (AC-005-01), deletedAt: null (SPEC-285 FIX 2),
        // accommodation type only (HOS-2270), active window (G-3). HOS-2590: NO audience
        // scope here: `count()` feeds the owner's `max_active_promotions` quota
        // (protected/create.ts), where VIP-only promotions must count too.
        const publicFilter = {
            ...params,
            lifecycleState: LifecycleStatusEnum.ACTIVE,
            deletedAt: null,
            entityType: OwnerPromotionEntityTypeEnum.ACCOMMODATION
        };
        const windowCondition = this.buildActiveWindowCondition(new Date());

        // D-4: use a dedicated count query (SPEC-285 FIX 3) to avoid fetching and
        // discarding up to 20 rows just to read `.total`. The WHERE conditions in
        // `countActiveForAccommodation` are identical to `findActiveForAccommodation`.
        if (isNonAccommodationType(params.entityType)) {
            return { count: 0 };
        }
        if (params.entityId) {
            const accommodation = await this.accommodationModel.findById(params.entityId);
            if (!accommodation) {
                return { count: 0 };
            }
            const count = await this.model.countActiveForAccommodation({
                accommodationId: params.entityId,
                ownerId: accommodation.ownerId,
                touristAudiences: ALL_TOURIST_AUDIENCES
            });
            return { count };
        }

        const count = await this.model.count(publicFilter, {
            additionalConditions: [windowCondition]
        });
        return { count };
    }

    // ── T-004 lifecycle hooks (SPEC-285 G-4) ──────────────────────────────────

    /**
     * Overrides `update()` to inject the entity ID into `hookState.updateId`
     * before the base class runs `_beforeUpdate`. The previous entity's
     * `lifecycleState` is then captured in `_beforeUpdate` and read in `_afterUpdate`
     * to detect the non-ACTIVE → ACTIVE transition that triggers the `activated` event.
     *
     * @param actor - The actor performing the update.
     * @param id - The ID of the promotion to update.
     * @param data - The partial update data.
     * @param ctx - Optional service context.
     */
    public override async update(
        actor: Actor,
        id: string,
        data: OwnerPromotionUpdateInput,
        ctx?: ServiceContext<OwnerPromotionHookState>
    ): Promise<ServiceOutput<OwnerPromotion>> {
        const resolvedCtx: ServiceContext<OwnerPromotionHookState> = {
            hookState: {},
            ...ctx
        };
        if (resolvedCtx.hookState) {
            resolvedCtx.hookState.updateId = id;
        }
        return super.update(actor, id, data, resolvedCtx as ServiceContext);
    }

    /**
     * Captures the previous `lifecycleState` before the update so `_afterUpdate`
     * can detect the non-ACTIVE → ACTIVE transition.
     */
    protected override async _beforeUpdate(
        data: OwnerPromotionUpdateInput,
        _actor: Actor,
        ctx: ServiceContext<OwnerPromotionHookState>
    ): Promise<Partial<OwnerPromotion>> {
        const id = ctx.hookState?.updateId;
        if (id && ctx.hookState) {
            const prev = await this.model.findById(id, ctx.tx);
            ctx.hookState.previousLifecycleState = prev?.lifecycleState ?? undefined;
            if (prev) {
                const vipOnlyVerified = ctx.hookState.vipOnlyVerified === true;
                if (!vipOnlyVerified && isVipResumption({ previous: prev, data })) {
                    // Defense in depth behind the route gate: whatever door the update
                    // came through, a paused «Solo VIP» promotion is not re-activated
                    // as «Solo VIP» unless the owner's key was checked (AC-38).
                    throw new ServiceError(
                        ServiceErrorCode.ENTITLEMENT_REQUIRED,
                        'Entitlement required',
                        { entitlementKey: 'vip_only_promotions' }
                    );
                }
                // HOS-2270/HOS-2361: target-dependent rules on re-target.
                const extra = await validatePromotionUpdate({
                    previous: prev,
                    data,
                    accommodationModel: this.accommodationModel,
                    venueModel: this.venueModel,
                    experienceModel: this.experienceModel,
                    tx: ctx.tx
                });
                return {
                    ...data,
                    ...extra,
                    ...resolveActivationStamps({
                        previous: prev,
                        data,
                        now: new Date(),
                        vipOnlyVerified
                    })
                } as Partial<OwnerPromotion>;
            }
        }
        return data as Partial<OwnerPromotion>;
    }

    /** Emits `owner_promotion.created` after a promotion is persisted (G-4, SPEC-285). */
    protected override async _afterCreate(
        entity: OwnerPromotion,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<OwnerPromotion> {
        await emitOwnerPromotionLifecycleEvent({
            type: OwnerPromotionLifecycleEventType.CREATED,
            promotionId: entity.id,
            ownerId: entity.ownerId,
            slug: entity.slug,
            accommodationId: entity.entityId ?? null,
            timestamp: new Date()
        });
        return entity;
    }

    /**
     * Emits `owner_promotion.activated` when a promotion goes from a non-ACTIVE state
     * to ACTIVE (G-4, SPEC-285). Not on no-op updates nor create-as-ACTIVE.
     */
    protected override async _afterUpdate(
        entity: OwnerPromotion,
        _actor: Actor,
        ctx: ServiceContext<OwnerPromotionHookState>
    ): Promise<OwnerPromotion> {
        const previousState = ctx.hookState?.previousLifecycleState;
        if (
            entity.lifecycleState === LifecycleStatusEnum.ACTIVE &&
            previousState !== undefined &&
            previousState !== LifecycleStatusEnum.ACTIVE
        ) {
            await emitOwnerPromotionLifecycleEvent({
                type: OwnerPromotionLifecycleEventType.ACTIVATED,
                promotionId: entity.id,
                ownerId: entity.ownerId,
                previousState,
                timestamp: new Date()
            });
        }
        return entity;
    }

    // ── HOS-21 T-005: gated exclusive-deals listing ───────────────────────────

    /**
     * Returns the gated exclusive-deals listing for a tourist (HOS-21).
     *
     * A separate read path: `_executeSearch` / `_executeCount` stay as-is for
     * the ungated public `list.ts` route (`PromotionBanner`). Each deal carries
     * its public `accommodationSlug` (owner decision 17).
     *
     * `audienceScope` is a plain function parameter, never part of the
     * Zod-validated search `params`, because it MUST be computed by the
     * caller (the `gateExclusiveDeals`-protected route handler) from the
     * actor's ACTUAL entitlements. A free tourist must never be able to
     * request VIP-tier deals by supplying a query parameter — passing an
     * untrusted scope here would be a broken-access-control bug.
     *
     * Same active-window / deletedAt / ACTIVE filtering as the public search.
     *
     * @param actor - The actor performing the read (public-view permission).
     * @param params - Pagination and optional `entityId` filter.
     * @param audienceScope - Server-computed tiers to include: `['plus']` for
     *   a plus tourist, `['plus', 'vip']` for a vip tourist (additive).
     * @param ctx - Optional service context.
     */
    public async findExclusiveDeals(
        actor: Actor,
        params: Pick<OwnerPromotionSearchInput, 'page' | 'pageSize' | 'entityId'>,
        audienceScope: TouristAudienceEnum[],
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ items: OwnerPromotionWithAccommodationSlug[]; total: number }>> {
        const resolvedCtx: ServiceContext = { hookState: {}, ...ctx };
        return this.runWithLoggingAndValidation({
            methodName: 'findExclusiveDeals',
            input: { actor, ...params, audienceScope },
            schema: z.object({
                page: z.coerce.number().int().min(1).default(1),
                pageSize: z.coerce.number().int().min(1).max(100).default(20),
                entityId: z.string().uuid().optional(),
                audienceScope: z.array(TouristAudienceEnumSchema).min(1)
            }),
            ctx: resolvedCtx,
            execute: async (validated, validatedActor, execCtx) => {
                checkCanSearch(validatedActor);

                const page = execCtx?.pagination?.page ?? validated.page;
                const pageSize = execCtx?.pagination?.pageSize ?? validated.pageSize;

                const publicFilter: Record<string, unknown> = {
                    lifecycleState: LifecycleStatusEnum.ACTIVE,
                    deletedAt: null,
                    // HOS-2270: an accommodation list; venues get theirs in HOS-2273.
                    entityType: OwnerPromotionEntityTypeEnum.ACCOMMODATION
                };

                const now = new Date();
                const windowCondition = this.buildActiveWindowCondition(now);
                const audienceCondition = buildTouristAudienceCondition({
                    scope: validated.audienceScope
                });
                const visibilityCondition = buildAccommodationVisibilityCondition();
                const conditions = [windowCondition, audienceCondition, visibilityCondition];
                if (validated.entityId) {
                    conditions.push(accommodationTargetCondition(validated.entityId));
                }

                const found = this.model.findAll(publicFilter, { page, pageSize }, conditions);
                const { accommodationModel } = this;
                return withAccommodationSlugs({ found, accommodationModel });
            }
        });
    }
}
