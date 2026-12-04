/**
 * @file owner-inbox-accommodation-ids.ts
 * @description The ONE query that decides which accommodations belong to an
 * owner's conversation inbox. The inbox list, the thread view, the inbox badge
 * route (`/owner/unread-count`) and the pending-items «mensajes sin leer» source
 * all scope by `ownerId` alone, soft-deleted accommodations included, so a
 * conversation about a deleted listing still shows and still counts. Reading it
 * from here keeps the badge and the inbox from disagreeing (HOS-2756).
 *
 * @module routes/conversations/protected/owner/owner-inbox-accommodation-ids
 */

import { accommodations, getDb } from '@repo/db';
import { eq } from 'drizzle-orm';

/**
 * Ids of every accommodation the owner has, soft-deleted ones included.
 *
 * @param ownerId - The owner's user id.
 * @returns The accommodation ids (empty when the owner has none).
 */
export async function listOwnerInboxAccommodationIds(ownerId: string): Promise<string[]> {
    const rows = await getDb()
        .select({ id: accommodations.id })
        .from(accommodations)
        .where(eq(accommodations.ownerId, ownerId));
    return rows.map((row) => row.id);
}
