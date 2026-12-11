/**
 * @file active-user-lookup.ts
 * @description The one database check that decides whether a user id may still
 * act through a credential that never creates a session: it refuses a missing,
 * soft-deleted (H-163) or banned account. Shared by the `/mcp` bearer
 * middleware (`mcp-auth-lookups.ts`) and the WhatsApp assistant (HOS-2185),
 * where a link row, like a bearer token, outlives the account state.
 */

import { eq, getDb, users } from '@repo/db';
import { isBanActive } from '../lib/auth-deleted-user-guard';
import type { ActorSourceUser } from './actor';

/**
 * Looks up the user behind a session-less credential. One primary-key read of
 * the columns the actor needs plus the account-state columns.
 *
 * A bearer token or a WhatsApp link never creates a session, so neither the
 * deletion gate nor the admin plugin's ban gate on session creation would run
 * for it: this lookup is where that gate lives for them.
 *
 * @param input - Options object (RO-RO).
 * @param input.userId - The user id the credential resolves to.
 * @returns The actor source fields, or `null` when the account is missing,
 *   soft-deleted or under an active ban (a ban whose `banExpires` passed is
 *   not active).
 */
export async function findActiveUserForActor(input: {
    readonly userId: string;
}): Promise<ActorSourceUser | null> {
    const rows = await getDb()
        .select({
            id: users.id,
            name: users.displayName,
            email: users.email,
            image: users.image,
            emailVerified: users.emailVerified,
            mustChangePassword: users.mustChangePassword,
            deletedAt: users.deletedAt,
            banned: users.banned,
            banExpires: users.banExpires
        })
        .from(users)
        .where(eq(users.id, input.userId))
        .limit(1);

    const row = rows[0];
    if (!row || row.deletedAt) {
        return null;
    }
    if (isBanActive({ banned: row.banned, banExpires: row.banExpires })) {
        return null;
    }
    return {
        id: row.id,
        name: row.name,
        email: row.email,
        image: row.image,
        emailVerified: row.emailVerified,
        mustChangePassword: row.mustChangePassword
    };
}
