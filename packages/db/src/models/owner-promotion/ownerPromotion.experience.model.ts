import type { ExperiencePromoBadge, OwnerPromotion } from '@repo/schemas';
import { and, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { ownerPromotions } from '../../schemas/owner-promotion/owner_promotion.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { DbError } from '../../utils/error.ts';
import { logError, logQuery } from '../../utils/logger.ts';

/**
 * Experience-specific owner promotion queries (HOS-2705), kept separate from the
 * accommodation and venue reads. Every query filters by `entity_type = 'experience'`
 * first, so an experience promotion is never read as an owner-wide accommodation one.
 */
export class OwnerPromotionExperienceModel extends BaseModelImpl<OwnerPromotion> {
    protected table = ownerPromotions;
    public entityName = 'ownerPromotions';

    protected getTableName(): string {
        return 'ownerPromotions';
    }

    /** Returns the per-experience promo badge of every experience that has a current promotion. */
    async findExperienceIdsWithActivePromo({
        experienceIds
    }: {
        readonly experienceIds: readonly string[];
    }): Promise<ReadonlyMap<string, ExperiencePromoBadge>> {
        if (experienceIds.length === 0) return new Map();
        const method = 'findExperienceIdsWithActivePromo';
        const now = new Date();
        try {
            const rows = await this.getClient()
                .select({
                    entityId: ownerPromotions.entityId,
                    hasPlus: sql<boolean>`bool_or(${ownerPromotions.touristAudience} = 'plus')`,
                    hasVip: sql<boolean>`bool_or(${ownerPromotions.touristAudience} = 'vip')`
                })
                .from(ownerPromotions)
                .where(
                    and(
                        eq(ownerPromotions.entityType, 'experience'),
                        inArray(ownerPromotions.entityId, [...experienceIds]),
                        eq(ownerPromotions.lifecycleState, 'ACTIVE'),
                        isNull(ownerPromotions.deletedAt),
                        lte(ownerPromotions.validFrom, now),
                        or(isNull(ownerPromotions.validUntil), gte(ownerPromotions.validUntil, now))
                    )
                )
                .groupBy(ownerPromotions.entityId);
            const badges = new Map<string, ExperiencePromoBadge>();
            for (const row of rows) {
                if (!row.entityId) continue;
                badges.set(row.entityId, {
                    hasPromo: true,
                    vipOnly: !row.hasPlus,
                    hasFreePromotion: Boolean(row.hasPlus),
                    hasVipPromotion: Boolean(row.hasVip)
                });
            }
            return badges;
        } catch (error) {
            const params = { experienceCount: experienceIds.length };
            logError(this.entityName, method, params, error as Error);
            throw new DbError(this.entityName, method, params, (error as Error).message);
        }
    }

    /** Finds current public PLUS promotions for a published experience detail. */
    async findActiveForExperience({
        experienceId
    }: {
        readonly experienceId: string;
    }): Promise<OwnerPromotion[]> {
        const method = 'findActiveForExperience';
        const now = new Date();
        try {
            const rows = await this.getClient()
                .select()
                .from(ownerPromotions)
                .where(
                    and(
                        eq(ownerPromotions.entityType, 'experience'),
                        eq(ownerPromotions.entityId, experienceId),
                        eq(ownerPromotions.lifecycleState, 'ACTIVE'),
                        eq(ownerPromotions.touristAudience, 'plus'),
                        isNull(ownerPromotions.deletedAt),
                        lte(ownerPromotions.validFrom, now),
                        or(isNull(ownerPromotions.validUntil), gte(ownerPromotions.validUntil, now))
                    )
                );
            return rows as OwnerPromotion[];
        } catch (error) {
            logError(this.entityName, method, { experienceId }, error as Error);
            throw new DbError(this.entityName, method, { experienceId }, (error as Error).message);
        }
    }

    /** Counts active experience promotions of an owner holding a quota slot, including future starts. */
    async countActiveForExperienceOwner(
        { ownerId }: { readonly ownerId: string },
        tx?: DrizzleClient
    ): Promise<number> {
        const method = 'countActiveForExperienceOwner';
        try {
            const now = new Date();
            const rows = await this.getClient(tx)
                .select({ id: ownerPromotions.id })
                .from(ownerPromotions)
                .where(
                    and(
                        eq(ownerPromotions.ownerId, ownerId),
                        eq(ownerPromotions.entityType, 'experience'),
                        eq(ownerPromotions.lifecycleState, 'ACTIVE'),
                        isNull(ownerPromotions.deletedAt),
                        or(isNull(ownerPromotions.validUntil), gte(ownerPromotions.validUntil, now))
                    )
                );
            logQuery(this.entityName, method, { ownerId }, { total: rows.length });
            return rows.length;
        } catch (error) {
            logError(this.entityName, method, { ownerId }, error as Error);
            throw new DbError(this.entityName, method, { ownerId }, (error as Error).message);
        }
    }

    /** Lists every non-deleted promotion for one experience, newest first. */
    async findByExperience(
        { experienceId }: { readonly experienceId: string },
        tx?: DrizzleClient
    ): Promise<OwnerPromotion[]> {
        const method = 'findByExperience';
        try {
            const rows = await this.getClient(tx)
                .select()
                .from(ownerPromotions)
                .where(
                    and(
                        eq(ownerPromotions.entityType, 'experience'),
                        eq(ownerPromotions.entityId, experienceId),
                        isNull(ownerPromotions.deletedAt)
                    )
                )
                .orderBy(desc(ownerPromotions.createdAt));
            logQuery(this.entityName, method, { experienceId }, { total: rows.length });
            return rows as OwnerPromotion[];
        } catch (error) {
            logError(this.entityName, method, { experienceId }, error as Error);
            throw new DbError(this.entityName, method, { experienceId }, (error as Error).message);
        }
    }

    /** Finds one non-deleted promotion only when it hangs from the given experience. */
    async findOneOfExperience(
        {
            promotionId,
            experienceId
        }: { readonly promotionId: string; readonly experienceId: string },
        tx?: DrizzleClient
    ): Promise<OwnerPromotion | null> {
        const method = 'findOneOfExperience';
        try {
            const rows = await this.getClient(tx)
                .select()
                .from(ownerPromotions)
                .where(
                    and(
                        eq(ownerPromotions.id, promotionId),
                        eq(ownerPromotions.entityType, 'experience'),
                        eq(ownerPromotions.entityId, experienceId),
                        isNull(ownerPromotions.deletedAt)
                    )
                )
                .limit(1);
            logQuery(this.entityName, method, { promotionId, experienceId }, rows);
            return (rows[0] as OwnerPromotion | undefined) ?? null;
        } catch (error) {
            const params = { promotionId, experienceId };
            logError(this.entityName, method, params, error as Error);
            throw new DbError(this.entityName, method, params, (error as Error).message);
        }
    }
}
