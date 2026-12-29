import type { AccommodationModel, ExperienceModel, UserModel, VenueModel } from '@repo/db';
import { type OwnerPromotion, OwnerPromotionEntityTypeEnum } from '@repo/schemas';
import type { ServiceContext } from '../../types';

/** Enriches an admin page, using at most one lookup per related table. */
export async function resolvePromotionNames({
    items,
    models,
    ctx
}: {
    readonly items: readonly OwnerPromotion[];
    readonly models: {
        readonly user: Pick<UserModel, 'findByIds'>;
        readonly accommodation: Pick<AccommodationModel, 'findByIds'>;
        readonly venue: Pick<VenueModel, 'findByIds'>;
        readonly experience: Pick<ExperienceModel, 'findByIds'>;
    };
    readonly ctx: ServiceContext;
}) {
    const ids = (type: OwnerPromotion['entityType']) => [
        ...new Set(
            items.flatMap((row) => (row.entityType === type && row.entityId ? [row.entityId] : []))
        )
    ];
    const [users, accommodations, venues, experiences] = await Promise.all([
        models.user.findByIds([...new Set(items.map((row) => row.ownerId))], ctx.tx),
        models.accommodation.findByIds(ids(OwnerPromotionEntityTypeEnum.ACCOMMODATION), ctx.tx),
        models.venue.findByIds(ids(OwnerPromotionEntityTypeEnum.VENUE), ctx.tx),
        models.experience.findByIds(ids(OwnerPromotionEntityTypeEnum.EXPERIENCE), ctx.tx)
    ]);
    const names = (
        rows: readonly { id: string; name?: string | null; deletedAt?: Date | null }[]
    ) => new Map(rows.filter((row) => !row.deletedAt).map((row) => [row.id, row.name]));
    const owners = new Map(
        users
            .filter((user) => !user.deletedAt)
            .map((user) => [
                user.id,
                user.displayName?.trim() ||
                    [user.firstName, user.lastName].filter(Boolean).join(' ').trim() ||
                    null
            ])
    );
    const entities = {
        accommodation: names(accommodations),
        venue: names(venues),
        experience: names(experiences)
    };
    return items.map((row) => ({
        ...row,
        ownerExists: owners.has(row.ownerId),
        ownerName: owners.get(row.ownerId) ?? null,
        entityName: row.entityId ? (entities[row.entityType].get(row.entityId) ?? null) : null
    }));
}
