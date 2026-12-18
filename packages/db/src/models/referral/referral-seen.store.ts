/**
 * @file referral-seen.store.ts
 *
 * The referrer's «referrals last seen at» marker (HOS-3144): when the user last
 * opened Mi cuenta > Referidos. A referral that changed after it is reported as
 * a `referral_updates` pending item and gets a «nuevo» badge.
 *
 * Stored in `users.settings.referralsSeenAt` (ISO string), the same JSONB
 * namespace What's New keeps its per-user seen state in, so no migration is
 * needed. The write is ONE atomic `settings || jsonb_build_object(...)`: no
 * read-modify-write, so a concurrent write to any other settings key is never
 * lost and this key is never clobbered by one.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { users } from '../../schemas/user/user.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/** Reads and writes the referrals-seen marker of one user. */
export class ReferralSeenStore {
    /**
     * Reads the marker.
     *
     * @param input.userId - The referrer
     * @param input.tx - Optional transaction client
     * @returns `seenAt`, or `null` when the user never opened the page (or the
     *   stored value is not a valid instant)
     */
    async readSeenAt(input: {
        readonly userId: string;
        readonly tx?: DrizzleClient;
    }): Promise<{ readonly seenAt: Date | null }> {
        const rows = await (input.tx ?? getDb())
            .select({ raw: sql<string | null>`${users.settings} ->> 'referralsSeenAt'` })
            .from(users)
            .where(eq(users.id, input.userId))
            .limit(1);
        const raw = rows[0]?.raw ?? null;
        if (!raw) return { seenAt: null };
        const seenAt = new Date(raw);
        return { seenAt: Number.isNaN(seenAt.getTime()) ? null : seenAt };
    }

    /**
     * Sets the marker to `seenAt`, merging the one key into `settings`.
     * A soft-deleted user is not written.
     *
     * @param input.userId - The referrer
     * @param input.seenAt - The new marker value
     * @param input.tx - Optional transaction client
     * @returns `updated`: whether a row was written
     */
    async writeSeenAt(input: {
        readonly userId: string;
        readonly seenAt: Date;
        readonly tx?: DrizzleClient;
    }): Promise<{ readonly updated: boolean }> {
        const rows = await (input.tx ?? getDb())
            .update(users)
            .set({
                settings: sql`COALESCE(${users.settings}, '{}'::jsonb) || jsonb_build_object('referralsSeenAt', ${input.seenAt.toISOString()}::text)`
            })
            .where(and(eq(users.id, input.userId), isNull(users.deletedAt)))
            .returning({ id: users.id });
        return { updated: rows.length > 0 };
    }
}

/** Shared instance. */
export const referralSeenStore = new ReferralSeenStore();
