/**
 * What happens to the photos of the unit groups when the plan of the owner allows fewer per unit
 * (HOS-55, AC-16.10): some of each group stay visible and the rest are archived. Nothing is
 * deleted, and the owner restores the ones they choose.
 *
 * It counts what the upload counts: every visible photo of the group, its cover included, whatever
 * its moderation state. The ones that stay are chosen approved first, then pending, then rejected,
 * each by `sortOrder` and `id`, so that the public page never loses a photo the plan still allows.
 * With every photo approved, those are the first ones. It is safe to run again: with no surplus it
 * writes nothing.
 *
 * @module services/accommodation-unit/unit-photo-surplus
 */
import {
    accommodationMediaModel,
    accommodations,
    accommodationUnitGroups,
    and,
    asc,
    type DrizzleClient,
    eq,
    getDb,
    inArray,
    isNull
} from '@repo/db';
import { type AccommodationMedia, isUnlimitedLimit, ModerationStatusEnum } from '@repo/schemas';
import { type LockedUnitListing, lockUnitGroup } from './unit-listing-lock';
import { runUnitChange } from './unit-post-commit';

/** The families that have unit groups. */
const UNIT_FAMILIES = ['COMPLEX', 'HOTEL'] as const;

/** The most rows one read of the model returns. */
const PAGE_SIZE = 200;

/** What one run archived. */
export interface UnitPhotoSurplusResult {
    /** How many photos went to the archive. */
    readonly archived: number;
}

/** Which photos keep their place first: the lower, the sooner. */
const KEEP_RANK: Readonly<Record<ModerationStatusEnum, number>> = {
    [ModerationStatusEnum.APPROVED]: 0,
    [ModerationStatusEnum.PENDING]: 1,
    [ModerationStatusEnum.REJECTED]: 2
};

/** Every visible photo of a group, the ones that stay first. Their `sortOrder` is not touched. */
async function readVisiblePhotos({
    accommodationId,
    unitGroupId,
    tx
}: {
    readonly accommodationId: string;
    readonly unitGroupId: string;
    readonly tx: DrizzleClient;
}): Promise<AccommodationMedia[]> {
    const photos: AccommodationMedia[] = [];
    for (let page = 1; ; page++) {
        const { items, total } = await accommodationMediaModel.findByAccommodation({
            accommodationId,
            owner: { unitGroupId },
            state: 'visible',
            page,
            pageSize: PAGE_SIZE,
            tx
        });
        photos.push(...items);
        if (items.length === 0 || photos.length >= total) break;
    }
    return photos.sort(
        (a, b) =>
            KEEP_RANK[a.moderationState] - KEEP_RANK[b.moderationState] ||
            a.sortOrder - b.sortOrder ||
            a.id.localeCompare(b.id)
    );
}

/** Archives the surplus of every group of one listing, in one transaction. */
function archiveListingSurplus({
    ownerId,
    accommodationId,
    limit
}: {
    readonly ownerId: string;
    readonly accommodationId: string;
    readonly limit: number;
}): Promise<number> {
    return runUnitChange(async (tx) => {
        // Lock order of the whole program: listing, then group. The upload and the restore take
        // the same two, so no photo arrives between the count and the write.
        const [row] = await tx
            .select({
                id: accommodations.id,
                ownerId: accommodations.ownerId,
                name: accommodations.name,
                slug: accommodations.slug,
                destinationId: accommodations.destinationId,
                family: accommodations.family,
                unitNoun: accommodations.unitNoun,
                publicationStatus: accommodations.publicationStatus
            })
            .from(accommodations)
            .where(
                and(
                    eq(accommodations.id, accommodationId),
                    eq(accommodations.ownerId, ownerId),
                    inArray(accommodations.family, [...UNIT_FAMILIES]),
                    isNull(accommodations.deletedAt)
                )
            )
            .for('update');
        if (!row) return { result: 0, edit: null };
        // TYPE-WORKAROUND: the query keeps only the families with units, which have a unit noun.
        const listing = row as LockedUnitListing;

        const groups = await tx
            .select({ id: accommodationUnitGroups.id })
            .from(accommodationUnitGroups)
            .where(
                and(
                    eq(accommodationUnitGroups.accommodationId, accommodationId),
                    isNull(accommodationUnitGroups.deletedAt)
                )
            )
            .orderBy(asc(accommodationUnitGroups.id));
        const archivedAt = new Date();
        let archived = 0;
        for (const { id: unitGroupId } of groups) {
            await lockUnitGroup({ accommodationId, groupId: unitGroupId, tx });
            const photos = await readVisiblePhotos({ accommodationId, unitGroupId, tx });
            for (const { id } of photos.slice(limit)) {
                await accommodationMediaModel.update({ id }, { state: 'archived', archivedAt }, tx);
                archived++;
            }
        }
        return {
            result: archived,
            edit: archived > 0 ? { listing, actor: null, fields: ['media'] } : null
        };
    });
}

/**
 * Archives the photos of the unit groups of an owner that are over their plan, keeping of each
 * group the ones this module ranks first. Each listing is its own transaction, with one event and one refresh.
 *
 * It does not judge the coverage of the owner: without coverage, do not call it.
 *
 * @param input.ownerId - The owner of the listings
 * @param input.readLimit - The `max_photos_per_unit` in force for one listing, read right before
 *   its transaction. `0`, which is also a plan without the key, archives nothing: the units stay
 *   stored and come back with their photos (AC-16.3)
 * @returns How many photos were archived
 * @throws {AggregateError} After trying every listing, when some of them failed
 */
export async function archiveUnitPhotoSurplus({
    ownerId,
    readLimit
}: {
    readonly ownerId: string;
    readonly readLimit: (input: { readonly accommodationId: string }) => Promise<number>;
}): Promise<UnitPhotoSurplusResult> {
    const listings = await getDb()
        .select({ id: accommodations.id })
        .from(accommodations)
        .where(
            and(
                eq(accommodations.ownerId, ownerId),
                inArray(accommodations.family, [...UNIT_FAMILIES]),
                isNull(accommodations.deletedAt)
            )
        )
        .orderBy(asc(accommodations.id));
    let archived = 0;
    const failures: unknown[] = [];
    for (const { id: accommodationId } of listings) {
        try {
            const limit = await readLimit({ accommodationId });
            if (limit <= 0 || isUnlimitedLimit({ value: limit })) continue;
            archived += await archiveListingSurplus({ ownerId, accommodationId, limit });
        } catch (error) {
            failures.push(error);
        }
    }
    if (failures.length > 0) {
        // The causes travel in the message: a log prints only that of an aggregate.
        const causes = failures.map((error) => String(error)).join('; ');
        throw new AggregateError(
            failures,
            `Unit photo surplus failed for owner ${ownerId}: ${causes}`
        );
    }
    return { archived };
}
