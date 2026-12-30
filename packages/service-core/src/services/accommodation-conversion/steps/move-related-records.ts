/**
 * What other people and the team tied to the origins of a merge (HOS-55, U13.11, docs/06 section
 * 6): favourites, printed QR codes, the notes of the blog and the external reputation.
 *
 * It runs before the origins are deleted: the trigger of `extras/003` erases the favourites of a
 * listing the moment `deleted_at` is set.
 *
 * @module services/accommodation-conversion/steps/move-related-records
 */
import {
    accommodationExternalListings,
    accommodationExternalReputation,
    and,
    asc,
    type DrizzleClient,
    entitySlugHistory,
    eq,
    inArray,
    isNull,
    posts,
    qrCodes,
    userBookmarks
} from '@repo/db';
import { EntityTypeEnum, SlugRedirectEntityTypeEnum } from '@repo/schemas';
import { type ApplyConversionContext, checkedConversion } from '../apply-conversion-types';
import type { ConversionSource } from '../conversion-source-reader';

interface ReadInput {
    readonly tx: DrizzleClient;
    readonly source: ConversionSource;
}

/** A row of an origin, and the origin it is of. */
interface OriginRow {
    readonly id: string;
    readonly listingId: string;
}

/** A printed code, with the address it opened. */
interface MovedQrCode extends OriginRow {
    readonly targetUrl: string;
    readonly newTargetUrl: string;
    /** It stays tied to its origin: the listing that stays has a code of the same purpose. */
    readonly keepsListing: boolean;
}

/** The external listing of a platform, with its reputation when it has one. */
interface MovedReputation extends OriginRow {
    readonly platform: string;
    readonly reputationId: string | null;
}

/** What {@link moveRelatedRecords} moves, and what goes with the origins because it is repeated. */
export interface MovedRelatedRecords {
    readonly favorites: readonly OriginRow[];
    /** One more of a person who already has the listing that stays. Erased with their origin. */
    readonly repeatedFavorites: readonly OriginRow[];
    readonly qrCodes: readonly MovedQrCode[];
    readonly posts: readonly OriginRow[];
    readonly reputations: readonly MovedReputation[];
    /** Of a platform the listing that stays has already. */
    readonly keptReputations: readonly MovedReputation[];
}

const originIdsOf = ({ targetId, listings }: ConversionSource): readonly string[] =>
    listings.map(({ id }) => id).filter((id) => id !== targetId);

/** The segment of the address of an accommodation, in the three languages. */
const PUBLIC_SEGMENT = 'alojamientos';

/**
 * The address of a code with the slug of the listing that stays. The site, the language and the
 * query do not change. An address that is not the one of the origin is returned as it is: somebody
 * of the team pointed that code elsewhere.
 *
 * @param input.targetUrl - The address the code opens
 * @param input.oldSlugs - The slug of the origin and the ones it had
 * @param input.newSlug - The slug of the listing that stays
 */
export function repointListingUrl({
    targetUrl,
    oldSlugs,
    newSlug
}: {
    readonly targetUrl: string;
    readonly oldSlugs: ReadonlySet<string>;
    readonly newSlug: string;
}): string {
    if (!URL.canParse(targetUrl)) return targetUrl;
    const url = new URL(targetUrl);
    const segments = url.pathname.split('/');
    const at = segments.indexOf(PUBLIC_SEGMENT) + 1;
    const old = new Set([...oldSlugs].map((slug) => encodeURIComponent(slug)));
    if (at === 0 || !old.has(segments[at] ?? '')) return targetUrl;
    segments[at] = encodeURIComponent(newSlug);
    url.pathname = segments.join('/');
    return url.toString();
}

/** One favourite per person: the one of the listing that stays, or else the oldest. */
async function planFavorites({ tx, source }: ReadInput) {
    const { targetId, listings } = source;
    const rows = await tx
        .select({
            id: userBookmarks.id,
            listingId: userBookmarks.entityId,
            userId: userBookmarks.userId
        })
        .from(userBookmarks)
        .where(
            and(
                eq(userBookmarks.entityType, EntityTypeEnum.ACCOMMODATION),
                inArray(
                    userBookmarks.entityId,
                    listings.map(({ id }) => id)
                ),
                isNull(userBookmarks.deletedAt)
            )
        )
        .orderBy(asc(userBookmarks.createdAt), asc(userBookmarks.id));
    const people = new Set(
        rows.filter(({ listingId }) => listingId === targetId).map(({ userId }) => userId)
    );
    const favorites: OriginRow[] = [];
    const repeatedFavorites: OriginRow[] = [];
    for (const { id, listingId, userId } of rows) {
        if (listingId === targetId) continue;
        (people.has(userId) ? repeatedFavorites : favorites).push({ id, listingId });
        people.add(userId);
    }
    return { favorites, repeatedFavorites };
}

/** Every live code of the origins. The database admits one per listing and purpose. */
async function planQrCodes({ tx, source }: ReadInput): Promise<readonly MovedQrCode[]> {
    const { targetId, listings } = source;
    const ids = listings.map(({ id }) => id);
    const rows = await tx
        .select({
            id: qrCodes.id,
            listingId: qrCodes.entityId,
            purpose: qrCodes.purpose,
            targetUrl: qrCodes.targetUrl
        })
        .from(qrCodes)
        .where(
            and(
                eq(qrCodes.entityType, EntityTypeEnum.ACCOMMODATION),
                inArray(qrCodes.entityId, ids),
                isNull(qrCodes.deletedAt)
            )
        )
        .orderBy(asc(qrCodes.createdAt), asc(qrCodes.id));
    const history = await tx
        .select({ listingId: entitySlugHistory.entityId, slug: entitySlugHistory.oldSlug })
        .from(entitySlugHistory)
        .where(
            and(
                eq(entitySlugHistory.entityType, SlugRedirectEntityTypeEnum.ACCOMMODATION),
                inArray(entitySlugHistory.entityId, ids)
            )
        );
    const slugOf = (id: string) => listings.find((listing) => listing.id === id)?.slug ?? '';
    const taken = new Set(
        rows.filter(({ listingId }) => listingId === targetId).map(({ purpose }) => purpose)
    );
    return rows.flatMap(({ id, listingId, purpose, targetUrl }) => {
        if (listingId === null || listingId === targetId) return [];
        // Codes without a purpose never clash.
        const keepsListing = purpose !== null && taken.has(purpose);
        taken.add(purpose);
        const oldSlugs = new Set([
            slugOf(listingId),
            ...history.filter((row) => row.listingId === listingId).map(({ slug }) => slug)
        ]);
        const newTargetUrl = repointListingUrl({ targetUrl, oldSlugs, newSlug: slugOf(targetId) });
        return [{ id, listingId, targetUrl, newTargetUrl, keepsListing }];
    });
}

/** The platforms the listing that stays does not have. Of two origins with one, the oldest. */
async function planReputations({ tx, source }: ReadInput) {
    const { targetId, listings } = source;
    const rows = await tx
        .select({
            id: accommodationExternalListings.id,
            listingId: accommodationExternalListings.accommodationId,
            platform: accommodationExternalListings.platform,
            reputationId: accommodationExternalReputation.id
        })
        .from(accommodationExternalListings)
        .leftJoin(
            accommodationExternalReputation,
            eq(accommodationExternalReputation.listingId, accommodationExternalListings.id)
        )
        .where(
            and(
                inArray(
                    accommodationExternalListings.accommodationId,
                    listings.map(({ id }) => id)
                ),
                isNull(accommodationExternalListings.deletedAt)
            )
        )
        .orderBy(
            asc(accommodationExternalListings.createdAt),
            asc(accommodationExternalListings.id)
        );
    const taken = new Set(
        rows.filter(({ listingId }) => listingId === targetId).map(({ platform }) => platform)
    );
    const reputations: MovedReputation[] = [];
    const keptReputations: MovedReputation[] = [];
    for (const { listingId, ...row } of rows) {
        if (listingId === null || listingId === targetId) continue;
        (taken.has(row.platform) ? keptReputations : reputations).push({ ...row, listingId });
        taken.add(row.platform);
    }
    return { reputations, keptReputations };
}

/**
 * Decides what a merge does with each of these rows. It only reads, so the copy that is stored
 * before anything changes and the step that changes it say the same.
 *
 * @param input.tx - The transaction, with the listings locked
 * @param input.source - The listings
 */
export async function readMovedRelatedRecords(input: ReadInput): Promise<MovedRelatedRecords> {
    const notes = await input.tx
        .select({ id: posts.id, listingId: posts.relatedAccommodationId })
        .from(posts)
        .where(inArray(posts.relatedAccommodationId, [...originIdsOf(input.source)]))
        .orderBy(asc(posts.id));
    return {
        ...(await planFavorites(input)),
        ...(await planReputations(input)),
        qrCodes: await planQrCodes(input),
        posts: notes.map(({ id, listingId }) => ({ id, listingId: listingId ?? '' }))
    };
}

const idsOf = (rows: readonly { readonly id: string }[]) => rows.map(({ id }) => id);

/** Moves each external listing with its reputation. */
async function placeReputations(
    tx: DrizzleClient,
    targetId: string,
    moved: readonly MovedReputation[]
): Promise<void> {
    for (const { id, platform, reputationId } of moved) {
        await tx
            .update(accommodationExternalListings)
            .set({ accommodationId: targetId })
            .where(eq(accommodationExternalListings.id, id));
        // What an external listing the owner removed left behind: the index still counts it, and the
        // next reading of the platform would write over it.
        await tx
            .delete(accommodationExternalReputation)
            .where(
                and(
                    eq(accommodationExternalReputation.accommodationId, targetId),
                    eq(accommodationExternalReputation.platform, platform as 'GOOGLE')
                )
            );
        if (reputationId === null) continue;
        await tx
            .update(accommodationExternalReputation)
            .set({ accommodationId: targetId })
            .where(eq(accommodationExternalReputation.id, reputationId));
    }
}

/**
 * Passes the favourites, codes, notes and reputation of the origins to the listing that stays. The
 * `slug` of a code is printed and never changes; no code is turned off.
 *
 * @param ctx - The context of the application
 */
export async function moveRelatedRecords(ctx: ApplyConversionContext): Promise<void> {
    const { tx, conversion, actor, counts } = ctx;
    if (conversion.kind !== 'MERGE') return;
    const { source } = checkedConversion(ctx);
    const { targetId } = source;
    const moved = await readMovedRelatedRecords({ tx, source });
    await tx
        .update(userBookmarks)
        .set({ entityId: targetId })
        .where(inArray(userBookmarks.id, idsOf(moved.favorites)));
    for (const { id, newTargetUrl, keepsListing } of moved.qrCodes) {
        await tx
            .update(qrCodes)
            .set({
                targetUrl: newTargetUrl,
                updatedById: actor.id,
                ...(keepsListing ? {} : { entityId: targetId })
            })
            .where(eq(qrCodes.id, id));
    }
    await tx
        .update(posts)
        .set({ relatedAccommodationId: targetId })
        .where(inArray(posts.id, idsOf(moved.posts)));
    await placeReputations(tx, targetId, moved.reputations);
    counts.favorites = moved.favorites.length;
    counts.repeatedFavorites = moved.repeatedFavorites.length;
    counts.qrCodes = moved.qrCodes.length;
    counts.posts = moved.posts.length;
    counts.externalReputations = moved.reputations.length;
}
