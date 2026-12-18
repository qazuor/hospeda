/**
 * @file referral-seen.store.ts
 *
 * The referrer's «referrals last seen at» marker (HOS-3144): when the user last
 * opened Mi cuenta > Referidos. A referral that changed after it is reported as
 * a `referral_updates` pending item and gets a «nuevo» badge.
 *
 * Stored in `users.settings.referralsSeenAt` (ISO string), the same JSONB
 * namespace What's New keeps its per-user seen state in, so no migration is
 * needed.
 *
 * ## What the write guarantees, and what it does not
 *
 * {@link ReferralSeenStore.writeSeenAt} is ONE atomic
 * `settings || jsonb_build_object(...)` statement that keeps the later of the
 * stored marker and the new value. So:
 *
 * - it never drops another settings key (it merges, it does not replace);
 * - two concurrent calls of this method never move the marker backwards.
 *
 * It does NOT protect the marker from the OTHER writers of `settings`.
 * `UserService.markWhatsNewSeen`, `markAdminTourSeen`, `completeProfile` and
 * a few routes read the whole object, change it in memory and write it back.
 * One that read before this write and saves after it restores the previous
 * marker (or drops it). Accepted: the cost is cosmetic. The referrals the user
 * already saw count again in the `referral_updates` pending item and get the
 * «nuevo» badge once more, until the next visit to the page. Nothing is lost
 * or charged.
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
     * Moves the marker forward to `seenAt`, merging the one key into
     * `settings`. Keeps the stored value when it is already later (a stale
     * page never moves the marker back). A soft-deleted user is not written.
     *
     * @param input.userId - The referrer
     * @param input.seenAt - The candidate marker value (the caller clamps it)
     * @param input.tx - Optional transaction client
     * @returns `updated`: whether a row was written; `seenAt`: the marker the
     *   row holds afterwards (`null` when nothing was written)
     */
    async writeSeenAt(input: {
        readonly userId: string;
        readonly seenAt: Date;
        readonly tx?: DrizzleClient;
    }): Promise<{ readonly updated: boolean; readonly seenAt: Date | null }> {
        const candidate = input.seenAt.toISOString();
        // `->>` of an ISO string casts cleanly; the stored value is only ever
        // written here, in this format.
        const kept = sql`GREATEST(COALESCE((${users.settings} ->> 'referralsSeenAt')::timestamptz, '-infinity'::timestamptz), ${candidate}::timestamptz)`;
        const rows = await (input.tx ?? getDb())
            .update(users)
            .set({
                settings: sql`COALESCE(${users.settings}, '{}'::jsonb) || jsonb_build_object('referralsSeenAt', to_char(${kept} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))`
            })
            .where(and(eq(users.id, input.userId), isNull(users.deletedAt)))
            .returning({ raw: sql<string | null>`${users.settings} ->> 'referralsSeenAt'` });
        const raw = rows[0]?.raw ?? null;
        return { updated: rows.length > 0, seenAt: raw ? new Date(raw) : null };
    }
}

/** Shared instance. */
export const referralSeenStore = new ReferralSeenStore();
