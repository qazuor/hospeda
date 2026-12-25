import { and, desc, eq, isNull, or, sql } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import {
    type InsertPublicStatsAccessLink,
    publicStatsAccessLinks,
    type SelectPublicStatsAccessLink
} from '../../schemas/platform/public-stats-access-link.dbschema.ts';
import { users } from '../../schemas/user/user.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/** Inferred row type for `public_stats_access_links`. */
export type PublicStatsAccessLinkRecord = SelectPublicStatsAccessLink;

/** A link row with the display name of its creator. */
export interface PublicStatsAccessLinkWithCreator extends PublicStatsAccessLinkRecord {
    /** Creator's display name, when the account has one. */
    readonly createdByName: string | null;
}

/** Most links the admin list returns. */
export const PUBLIC_STATS_ACCESS_LINK_LIST_LIMIT = 200;

/**
 * Model for `public_stats_access_links` (HOS-3217 F2 §6.12): the personal links
 * that unlock the detailed stats mode. Only the SHA-256 of a token is stored.
 * Rows are never deleted: revocation is a timestamp.
 */
export class PublicStatsAccessLinkModel extends BaseModelImpl<PublicStatsAccessLinkRecord> {
    protected table = publicStatsAccessLinks;
    public entityName = 'public_stats_access_links';

    protected getTableName(): string {
        return 'publicStatsAccessLinks';
    }

    /**
     * Stores a new link.
     *
     * @param input.values - The row (with the token HASH, never the token)
     * @param input.tx - Optional transaction client
     */
    async insertLink(input: {
        readonly values: InsertPublicStatsAccessLink;
        readonly tx?: DrizzleClient;
    }): Promise<PublicStatsAccessLinkRecord> {
        const db = this.getClient(input.tx);
        const [row] = await db.insert(publicStatsAccessLinks).values(input.values).returning();
        if (!row) throw new Error('public_stats_access_links insert returned no row');
        return row;
    }

    /**
     * The one row whose token hash matches, or `undefined`. A single indexed read:
     * the caller decides expired/revoked from the row, so every miss costs the same.
     *
     * @param input.tokenHash - SHA-256 hex of the raw token
     * @param input.tx - Optional transaction client
     */
    async findByTokenHash(input: {
        readonly tokenHash: string;
        readonly tx?: DrizzleClient;
    }): Promise<PublicStatsAccessLinkRecord | undefined> {
        const db = this.getClient(input.tx);
        const rows = await db
            .select()
            .from(publicStatsAccessLinks)
            .where(eq(publicStatsAccessLinks.tokenHash, input.tokenHash))
            .limit(1);
        return rows[0];
    }

    /**
     * Newest links first, with their creator's display name.
     *
     * @param input.tx - Optional transaction client
     */
    async listWithCreator(
        input: { readonly tx?: DrizzleClient } = {}
    ): Promise<PublicStatsAccessLinkWithCreator[]> {
        const db = this.getClient(input.tx);
        const rows = await db
            .select({ link: publicStatsAccessLinks, createdByName: users.displayName })
            .from(publicStatsAccessLinks)
            .leftJoin(users, eq(users.id, publicStatsAccessLinks.createdBy))
            .orderBy(desc(publicStatsAccessLinks.createdAt))
            .limit(PUBLIC_STATS_ACCESS_LINK_LIST_LIMIT);
        return rows.map((r) => ({ ...r.link, createdByName: r.createdByName ?? null }));
    }

    /**
     * One link with its creator's display name, or `undefined`.
     *
     * @param input.id - Link id
     * @param input.tx - Optional transaction client
     */
    async findByIdWithCreator(input: {
        readonly id: string;
        readonly tx?: DrizzleClient;
    }): Promise<PublicStatsAccessLinkWithCreator | undefined> {
        const db = this.getClient(input.tx);
        const rows = await db
            .select({ link: publicStatsAccessLinks, createdByName: users.displayName })
            .from(publicStatsAccessLinks)
            .leftJoin(users, eq(users.id, publicStatsAccessLinks.createdBy))
            .where(eq(publicStatsAccessLinks.id, input.id))
            .limit(1);
        const row = rows[0];
        return row ? { ...row.link, createdByName: row.createdByName ?? null } : undefined;
    }

    /**
     * Revokes a link. Idempotent: an already revoked link keeps its original
     * `revoked_at`/`revoked_by`. Effective at once (nothing caches the lookup).
     *
     * @param input.id - Link id
     * @param input.revokedBy - Admin revoking
     * @param input.now - Revocation instant
     * @param input.tx - Optional transaction client
     * @returns The row after the call, or `undefined` when the id does not exist
     */
    async revoke(input: {
        readonly id: string;
        readonly revokedBy: string;
        readonly now: Date;
        readonly tx?: DrizzleClient;
    }): Promise<PublicStatsAccessLinkRecord | undefined> {
        const db = this.getClient(input.tx);
        const [updated] = await db
            .update(publicStatsAccessLinks)
            .set({ revokedAt: input.now, revokedBy: input.revokedBy })
            .where(
                and(
                    eq(publicStatsAccessLinks.id, input.id),
                    isNull(publicStatsAccessLinks.revokedAt)
                )
            )
            .returning();
        if (updated) return updated;
        const rows = await db
            .select()
            .from(publicStatsAccessLinks)
            .where(eq(publicStatsAccessLinks.id, input.id))
            .limit(1);
        return rows[0];
    }

    /**
     * Counts an opening, at most one per `debounceMinutes`, and only while the link
     * is live (not revoked, not expired) so a race with a revocation cannot count.
     * One conditional UPDATE: no read-modify-write.
     *
     * @param input.id - Link id
     * @param input.now - Opening instant
     * @param input.debounceMinutes - Minimum minutes between counted openings
     * @param input.tx - Optional transaction client
     * @returns True when this call counted an opening
     */
    async recordOpen(input: {
        readonly id: string;
        readonly now: Date;
        readonly debounceMinutes: number;
        readonly tx?: DrizzleClient;
    }): Promise<boolean> {
        const db = this.getClient(input.tx);
        const threshold = new Date(input.now.getTime() - input.debounceMinutes * 60_000);
        const updated = await db
            .update(publicStatsAccessLinks)
            .set({
                firstOpenedAt: sql`COALESCE(${publicStatsAccessLinks.firstOpenedAt}, ${input.now.toISOString()}::timestamptz)`,
                lastOpenedAt: input.now,
                openCount: sql`${publicStatsAccessLinks.openCount} + 1`
            })
            .where(
                and(
                    eq(publicStatsAccessLinks.id, input.id),
                    isNull(publicStatsAccessLinks.revokedAt),
                    sql`${publicStatsAccessLinks.expiresAt} > ${input.now.toISOString()}::timestamptz`,
                    or(
                        isNull(publicStatsAccessLinks.lastOpenedAt),
                        sql`${publicStatsAccessLinks.lastOpenedAt} < ${threshold.toISOString()}::timestamptz`
                    )
                )
            )
            .returning({ id: publicStatsAccessLinks.id });
        return updated.length > 0;
    }
}
