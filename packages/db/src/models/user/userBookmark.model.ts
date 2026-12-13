import type { UserBookmark } from '@repo/schemas';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { getDb } from '../../client.ts';
import { userBookmarks } from '../../schemas/user/user_bookmark.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

export class UserBookmarkModel extends BaseModelImpl<UserBookmark> {
    protected table = userBookmarks;
    public entityName = 'userBookmarks';

    protected override readonly validRelationKeys = ['user'] as const;

    protected getTableName(): string {
        return 'userBookmarks';
    }

    /**
     * Number of DISTINCT accounts that currently have the entity saved.
     *
     * `user_bookmarks` has no unique constraint on (user, entity) for active rows,
     * so two concurrent saves can leave two rows for one account. Counting rows
     * would then report two "current saves" for one person (HOS-2187). Counting
     * distinct `user_id` cannot be inflated by that race, and needs no change to
     * existing data.
     *
     * @param input - Entity identity (`entityType` is the `entity_type_enum` value).
     * @param tx - Optional transaction client.
     * @returns The distinct active savers.
     */
    async countDistinctActiveUsers(
        input: { readonly entityId: string; readonly entityType: string },
        tx?: DrizzleClient
    ): Promise<number> {
        const db = tx ?? getDb();
        const rows = await db
            .select({ total: sql<number>`COUNT(DISTINCT ${userBookmarks.userId})::int` })
            .from(userBookmarks)
            .where(
                and(
                    eq(userBookmarks.entityId, input.entityId),
                    eq(userBookmarks.entityType, input.entityType as never),
                    isNull(userBookmarks.deletedAt)
                )
            );
        return Number(rows[0]?.total ?? 0);
    }
}

/** Singleton instance of UserBookmarkModel for use across the application. */
export const userBookmarkModel = new UserBookmarkModel();
