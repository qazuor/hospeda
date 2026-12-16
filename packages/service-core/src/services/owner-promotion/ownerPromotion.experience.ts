/**
 * Experience promotions (HOS-2705): the owner's create, read, edit and delete of the
 * promotions of one experience.
 *
 * An experience promotion lives in the same table as an accommodation or venue one
 * (`owner_promotions`) and goes through the same {@link OwnerPromotionService}
 * lifecycle. Its inputs are the venue ones without the weekly window: no `minNights`,
 * no redemption cap, and the free-text `special_offer` benefit. This module is the
 * translation layer between the experience request schemas and the service's
 * create/update contract, and it owns the ownership rule of the experience routes:
 * the experience must be the actor's, and a promotion is reachable only through the
 * experience it hangs from. Everything that is not the owner's answers the same
 * `NOT_FOUND`.
 *
 * What the plan allows (entitlement and quota) is not decided here: the route's
 * listing-access pipeline does it before this runs.
 *
 * @module services/owner-promotion/ownerPromotion.experience
 */
import { ExperienceModel, OwnerPromotionModel } from '@repo/db';
import type {
    ExperiencePromotionCreateRequest,
    ExperiencePromotionUpdateRequest,
    OwnerPromotion,
    OwnerPromotionCreateInput
} from '@repo/schemas';
import {
    LifecycleStatusEnum,
    OwnerPromotionDiscountTypeEnum,
    OwnerPromotionEntityTypeEnum,
    TouristAudienceEnum
} from '@repo/schemas';
import type { Actor, ServiceConfig, ServiceOutput } from '../../types';
import { ServiceError } from '../../types';
import { entityNotFoundError } from '../../utils/not-found';
import {
    resolveListingDestinationSlug,
    scheduleListingRevalidation,
    standaloneListingRevalidationLogger
} from '../listing/listing-revalidation';
import { checkCanList } from './ownerPromotion.permissions';
import { OwnerPromotionService } from './ownerPromotion.service';
import { buildVenueUpdateInput } from './ownerPromotion.venue';

/** An experience's promotions and how many of them hold a slot of the owner's quota. */
export interface ExperiencePromotionList {
    readonly items: readonly OwnerPromotion[];
    /** Experience promotions of the OWNER (all their experiences) that hold a quota slot. */
    readonly activeCount: number;
}

/**
 * Translates an experience create request into the service's create input.
 *
 * `ownerId`, `entityType` and `entityId` come from the caller (the session and the
 * route), never from the request body. A `special_offer` keeps its text in
 * `description` and has a `discountValue` of 0.
 *
 * @param args.experience - The experience (its id and owner).
 * @param args.request - The validated request body.
 * @returns The input for {@link OwnerPromotionService.create}.
 */
export function buildExperienceCreateInput(args: {
    readonly experience: { readonly id: string; readonly ownerId: string };
    readonly request: ExperiencePromotionCreateRequest;
}): OwnerPromotionCreateInput {
    const { experience, request } = args;
    const isSpecial = request.discountType === OwnerPromotionDiscountTypeEnum.SPECIAL_OFFER;
    return {
        ownerId: experience.ownerId,
        entityType: OwnerPromotionEntityTypeEnum.EXPERIENCE,
        entityId: experience.id,
        accommodationId: null,
        title: request.title,
        description: isSpecial ? (request.specialOfferText ?? null) : (request.description ?? null),
        discountType: request.discountType,
        discountValue: isSpecial ? 0 : (request.discountValue ?? 0),
        minNights: null,
        maxRedemptions: null,
        validFrom: request.validFrom,
        validUntil: request.validUntil ?? null,
        lifecycleState: LifecycleStatusEnum.ACTIVE,
        // HOS-2589 D-4: «Para todos» by default; «Solo VIP» is gated at the route.
        touristAudience: request.touristAudience ?? TouristAudienceEnum.PLUS
    };
}

/**
 * Service of the promotions of one experience. Owner-only: an experience that is not
 * the actor's is a `NOT_FOUND`, byte-identical to one that does not exist.
 */
export class ExperiencePromotionService {
    private readonly promotions: OwnerPromotionService;
    private readonly model: OwnerPromotionModel;
    private readonly experienceModel: ExperienceModel;

    constructor(
        ctx: ServiceConfig & {
            promotionService?: OwnerPromotionService;
            model?: OwnerPromotionModel;
            experienceModel?: ExperienceModel;
        } = {}
    ) {
        this.promotions = ctx.promotionService ?? new OwnerPromotionService(ctx);
        this.model = ctx.model ?? new OwnerPromotionModel();
        this.experienceModel = ctx.experienceModel ?? new ExperienceModel();
    }

    /** Runs `fn` and turns a thrown {@link ServiceError} into a `ServiceOutput` error. */
    private async guard<T>(fn: () => Promise<T>): Promise<ServiceOutput<T>> {
        try {
            return { data: await fn() };
        } catch (error) {
            if (error instanceof ServiceError) return { error };
            throw error;
        }
    }

    /** Loads the experience and checks it is the actor's. Anything else is a 404. */
    private async loadOwnedExperience(args: {
        readonly actor: Actor;
        readonly experienceId: string;
    }) {
        const experience = await this.experienceModel.findById(args.experienceId);
        if (!experience || experience.deletedAt || experience.ownerId !== args.actor.id) {
            throw entityNotFoundError({ entityName: 'experience' });
        }
        return experience;
    }

    /** Loads a promotion of the experience, or the same 404 as a missing or foreign one. */
    private async loadExperiencePromotion(args: {
        readonly actor: Actor;
        readonly experienceId: string;
        readonly promotionId: string;
    }) {
        const experience = await this.loadOwnedExperience(args);
        const promotion = await this.model.findOneOfExperience({
            promotionId: args.promotionId,
            experienceId: args.experienceId
        });
        if (!promotion || promotion.ownerId !== args.actor.id) {
            throw entityNotFoundError({ entityName: 'ownerPromotion' });
        }
        return { experience, promotion };
    }

    /** Purges the experience's cached public page and lists after a promotion write. */
    private async revalidate(experience: Awaited<ReturnType<ExperienceModel['findById']>>) {
        if (!experience) return;
        await scheduleListingRevalidation({
            entityType: 'experience',
            entity: experience,
            resolveDestinationSlug: resolveListingDestinationSlug,
            logger: standaloneListingRevalidationLogger
        });
    }

    /**
     * Lists every promotion of the experience (any state) and the owner's quota usage.
     *
     * @param args.actor - The owner.
     * @param args.experienceId - The experience.
     */
    public async list(args: {
        readonly actor: Actor;
        readonly experienceId: string;
    }): Promise<ServiceOutput<ExperiencePromotionList>> {
        return this.guard(async () => {
            checkCanList(args.actor);
            await this.loadOwnedExperience(args);
            const [items, activeCount] = await Promise.all([
                this.model.findByExperience({ experienceId: args.experienceId }),
                this.model.countActiveForExperienceOwner({ ownerId: args.actor.id })
            ]);
            return { items, activeCount };
        });
    }

    /**
     * Creates a promotion of the experience, owned by the experience's owner.
     *
     * @param args.actor - The owner.
     * @param args.experienceId - The experience.
     * @param args.request - The validated create request.
     */
    public async create(args: {
        readonly actor: Actor;
        readonly experienceId: string;
        readonly request: ExperiencePromotionCreateRequest;
    }): Promise<ServiceOutput<OwnerPromotion>> {
        return this.guard(async () => {
            const experience = await this.loadOwnedExperience(args);
            const created = await this.promotions.create(
                args.actor,
                buildExperienceCreateInput({ experience, request: args.request })
            );
            if (created.error) throw created.error;
            await this.revalidate(experience);
            return created.data;
        });
    }

    /**
     * Edits a promotion of the experience (PUT and PATCH, including pause and re-activate).
     *
     * @param args.actor - The owner.
     * @param args.experienceId - The experience the promotion must hang from.
     * @param args.promotionId - The promotion.
     * @param args.request - The validated partial request.
     */
    public async update(args: {
        readonly actor: Actor;
        readonly experienceId: string;
        readonly promotionId: string;
        readonly request: ExperiencePromotionUpdateRequest;
        /** HOS-2589 D-8: the route checked the owner's `vip_only_promotions`. */
        readonly vipOnlyVerified?: boolean;
    }): Promise<ServiceOutput<OwnerPromotion>> {
        return this.guard(async () => {
            const { experience, promotion } = await this.loadExperiencePromotion(args);
            const updated = await this.promotions.update(
                args.actor,
                promotion.id,
                buildVenueUpdateInput({ existing: promotion, request: args.request }),
                { hookState: { vipOnlyVerified: args.vipOnlyVerified === true } }
            );
            if (updated.error) throw updated.error;
            await this.revalidate(experience);
            return updated.data;
        });
    }

    /**
     * Soft-deletes a promotion of the experience.
     *
     * @param args.actor - The owner.
     * @param args.experienceId - The experience the promotion must hang from.
     * @param args.promotionId - The promotion.
     */
    public async softDelete(args: {
        readonly actor: Actor;
        readonly experienceId: string;
        readonly promotionId: string;
    }): Promise<ServiceOutput<{ readonly count: number }>> {
        return this.guard(async () => {
            const { experience, promotion } = await this.loadExperiencePromotion(args);
            const deleted = await this.promotions.softDelete(args.actor, promotion.id);
            if (deleted.error) throw deleted.error;
            await this.revalidate(experience);
            return deleted.data;
        });
    }
}
