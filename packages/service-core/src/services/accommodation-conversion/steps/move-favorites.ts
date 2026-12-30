/**
 * The favourites of the origins of a merge (HOS-55, U13.11). A person is left with one, with
 * everything they had written in the others: those are erased with their origin.
 *
 * @module services/accommodation-conversion/steps/move-favorites
 */
import { and, asc, type DrizzleClient, eq, inArray, isNull, userBookmarks } from '@repo/db';
import { EntityTypeEnum, UserBookmarkSchema } from '@repo/schemas';
import type { ConversionSource } from '../conversion-source-reader';

interface FavoritesInput {
    readonly tx: DrizzleClient;
    readonly source: ConversionSource;
}

type SelectUserBookmark = typeof userBookmarks.$inferSelect;
/** What a person writes in a favourite. */
type FavoriteContent = Pick<SelectUserBookmark, 'name' | 'description' | 'collectionId'>;
type Favorite = Pick<SelectUserBookmark, 'id' | 'userId'> &
    FavoriteContent & { readonly listingId: string };

/** One favourite of an origin. */
interface OriginFavorite {
    readonly id: string;
    readonly listingId: string;
}

/** Which favourites pass, and which ones are repeated. */
export interface MovedFavorites {
    readonly favorites: readonly OriginFavorite[];
    readonly repeatedFavorites: readonly OriginFavorite[];
}

const isBlank = (text: string | null): boolean => !text?.trim();

/** Two notes with a blank line between them, or the first one when both do not fit. */
function joinNotes(kept: string | null, repeated: string | null): string | null {
    if (isBlank(repeated) || kept === repeated) return kept;
    if (isBlank(kept)) return repeated;
    const joined = `${kept}\n\n${repeated}`;
    return UserBookmarkSchema.shape.description.safeParse(joined).success ? joined : kept;
}

/**
 * What the favourite that stays says after taking what it does not have from the repeated ones.
 *
 * @param input.kept - The one that stays
 * @param input.repeated - The others of that person, the oldest first
 */
export function joinFavoriteContent({
    kept,
    repeated
}: {
    readonly kept: FavoriteContent;
    readonly repeated: readonly FavoriteContent[];
}): FavoriteContent {
    return repeated.reduce<FavoriteContent>(
        (content, other) => ({
            name: isBlank(content.name) ? other.name : content.name,
            description: joinNotes(content.description, other.description),
            collectionId: content.collectionId ?? other.collectionId
        }),
        { name: kept.name, description: kept.description, collectionId: kept.collectionId }
    );
}

/** The live favourites of the listings, the oldest first. */
const favoritesOf = ({ tx, source }: FavoritesInput) =>
    tx
        .select({
            id: userBookmarks.id,
            listingId: userBookmarks.entityId,
            userId: userBookmarks.userId,
            name: userBookmarks.name,
            description: userBookmarks.description,
            collectionId: userBookmarks.collectionId
        })
        .from(userBookmarks)
        .where(
            and(
                eq(userBookmarks.entityType, EntityTypeEnum.ACCOMMODATION),
                inArray(
                    userBookmarks.entityId,
                    source.listings.map(({ id }) => id)
                ),
                isNull(userBookmarks.deletedAt)
            )
        )
        .orderBy(asc(userBookmarks.createdAt), asc(userBookmarks.id));

/** One group per person: the favourite of the listing that stays, or else the oldest, and the rest. */
function groupByPerson(rows: readonly Favorite[], targetId: string) {
    return [...new Set(rows.map(({ userId }) => userId))].map((person) => {
        const own = rows.filter(({ userId }) => userId === person);
        const kept = own.find(({ listingId }) => listingId === targetId) ?? (own[0] as Favorite);
        return {
            kept,
            repeated: own.filter((row) => row !== kept && row.listingId !== targetId)
        };
    });
}

function planOf(rows: readonly Favorite[], targetId: string): MovedFavorites {
    const groups = groupByPerson(rows, targetId);
    const ref = ({ id, listingId }: Favorite): OriginFavorite => ({ id, listingId });
    return {
        favorites: groups
            .filter(({ kept }) => kept.listingId !== targetId)
            .map(({ kept }) => ref(kept)),
        repeatedFavorites: groups.flatMap(({ repeated }) => repeated.map(ref))
    };
}

/**
 * Which favourites {@link moveFavorites} passes. It only reads, and answers nothing a person wrote.
 *
 * @param input.tx - The transaction, with the listings locked
 * @param input.source - The listings
 */
export async function readMovedFavorites(input: FavoritesInput): Promise<MovedFavorites> {
    return planOf(await favoritesOf(input), input.source.targetId);
}

/**
 * Passes one favourite per person to the listing that stays, with what the repeated ones said.
 *
 * It takes the favourites first, so one its owner is removing or writing in is read as it ends.
 *
 * @param input.tx - The transaction, with the listings locked
 * @param input.source - The listings
 * @returns Which ones passed and which ones were repeated
 */
export async function moveFavorites({ tx, source }: FavoritesInput): Promise<MovedFavorites> {
    const { targetId } = source;
    const rows = await favoritesOf({ tx, source }).for('update');
    for (const { kept, repeated } of groupByPerson(rows, targetId)) {
        if (kept.listingId === targetId && repeated.length === 0) continue;
        await tx
            .update(userBookmarks)
            .set({ entityId: targetId, ...joinFavoriteContent({ kept, repeated }) })
            .where(eq(userBookmarks.id, kept.id));
    }
    return planOf(rows, targetId);
}
