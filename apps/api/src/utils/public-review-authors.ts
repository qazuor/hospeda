/**
 * @file public-review-authors.ts
 * @description Batch lookup of the public author (name and avatar) of a page of
 * reviews, shared by the public review lists of the three listing verticals.
 *
 * `getDb()` is used directly to read a narrow set of non-sensitive user columns
 * for many ids in one query: `UserService._canView()` only lets a user read
 * their own record (or `USER_READ_ALL`), which cannot serve a public list.
 */
import { getDb, users } from '@repo/db';
import type { PublicReviewAuthor } from '@repo/schemas';
import { inArray } from 'drizzle-orm';
import { resolveReviewerDisplayName } from './reviewer-display-name';

/**
 * Reads the public author of each user id.
 *
 * The name follows {@link resolveReviewerDisplayName}. The avatar is
 * `users.image` (social login) or else `profile.avatar`; empty strings are
 * `null` so the UI falls back to initials.
 *
 * @param params.userIds - Reviewer user ids, duplicates and blanks allowed.
 * @returns A map keyed by user id; ids with no row are absent.
 */
export async function fetchPublicReviewAuthors({
    userIds
}: {
    readonly userIds: readonly (string | null | undefined)[];
}): Promise<ReadonlyMap<string, PublicReviewAuthor>> {
    const ids = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
    const authors = new Map<string, PublicReviewAuthor>();
    if (ids.length === 0) return authors;

    const rows = await getDb()
        .select({
            id: users.id,
            displayName: users.displayName,
            firstName: users.firstName,
            lastName: users.lastName,
            image: users.image,
            profile: users.profile
        })
        .from(users)
        .where(inArray(users.id, ids));

    for (const row of rows) {
        const avatar = (row.profile as { avatar?: string | null } | null)?.avatar ?? null;
        authors.set(row.id, {
            name: resolveReviewerDisplayName({ reviewer: row }),
            image: row.image || avatar || null
        });
    }
    return authors;
}
