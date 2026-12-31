/**
 * The photos of a conversion (HOS-55, U13.9). A row is reassigned, never copied: two rows with one
 * file would make deleting one break the other. Nothing is deleted and the file never moves, so no
 * storage service is called.
 *
 * @module services/accommodation-conversion/steps/move-media
 */
import { accommodationMedia, and, eq } from '@repo/db';
import { type ApplyConversionContext, checkedConversion } from '../apply-conversion-types';
import { placeConversionPhotos } from '../photo-placement';

/**
 * Leaves the photos of some listings where the plan says. The database takes neither two covers,
 * nor an archived one, nor one in a group: every old cover goes first and the chosen one last.
 *
 * A photo sent to replace the cover of its old listing becomes a common one, with its review still
 * pending. The cover was chosen in the plan, and approving that photo later would replace it.
 *
 * @param input.ctx - The context of the application
 * @param input.listingIds - The listings whose photos are placed
 */
export async function placePhotosOf({
    ctx,
    listingIds
}: {
    readonly ctx: ApplyConversionContext;
    readonly listingIds: readonly string[];
}): Promise<void> {
    const { tx, counts } = ctx;
    const { source, plan } = checkedConversion(ctx);
    const { targetId } = source;
    const at = ctx.clock.now();
    const change = (
        photo: { readonly id: string; readonly listingId: string },
        values: Partial<typeof accommodationMedia.$inferInsert>
    ) =>
        tx
            .update(accommodationMedia)
            .set({ ...values, updatedAt: at })
            .where(
                and(
                    eq(accommodationMedia.accommodationId, photo.listingId),
                    eq(accommodationMedia.id, photo.id)
                )
            );

    const placements = placeConversionPhotos({ source, plan, caps: ctx.photoCaps }).filter(
        ({ listingId }) => listingIds.includes(listingId)
    );
    for (const { photo, listingId } of placements) {
        const isOldCover = photo.isFeatured && photo.id !== plan.coverPhotoId;
        if (!isOldCover && !photo.isCoverProposal) continue;
        await change(
            { id: photo.id, listingId },
            { isCoverProposal: false, ...(isOldCover ? { isFeatured: false } : {}) }
        );
    }
    let moved = 0;
    for (const { photo, listingId, isArchived, unitGroupId, sortOrder } of placements) {
        const changesListing = listingId !== targetId;
        const isNewlyArchived = isArchived && photo.state !== 'archived';
        const changesGroup = unitGroupId !== null;
        if (changesListing || isNewlyArchived || changesGroup) moved++;
        else if (isArchived || sortOrder === photo.sortOrder) continue;
        await change(
            { id: photo.id, listingId },
            {
                accommodationId: targetId,
                unitGroupId,
                sortOrder,
                ...(isNewlyArchived ? { state: 'archived', archivedAt: at } : {})
            }
        );
    }
    const cover = placements.find(({ photo }) => photo.id === plan.coverPhotoId)?.photo;
    if (cover && !cover.isFeatured) {
        await change({ id: cover.id, listingId: targetId }, { isFeatured: true });
    }
    counts.photos = (counts.photos ?? 0) + moved;
}

/**
 * Passes the photos of the origins to the listing that stays. Its own are placed already.
 *
 * @param ctx - The context of the application
 */
export async function moveMedia(ctx: ApplyConversionContext): Promise<void> {
    const { source } = checkedConversion(ctx);
    const listingIds = source.listings.map(({ id }) => id).filter((id) => id !== source.targetId);
    if (listingIds.length === 0) return;
    await placePhotosOf({ ctx, listingIds });
}
