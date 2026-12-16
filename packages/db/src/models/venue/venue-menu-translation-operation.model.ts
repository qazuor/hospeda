import { VENUE_MENU_TRANSLATION_MAX_ROWS_PER_OPERATION } from '@repo/schemas';
import { and, eq, sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { venueMenuTranslationOperation as operations } from '../../schemas/ai/venue-menu-translation-operation.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/** Maximum age for a continuation; adding batches does not extend it. */
export const VENUE_MENU_TRANSLATION_OPERATION_TTL_MS = 10 * 60_000;

/** Serialize admission per owner, including new operations on different listings. */
export async function admitVenueMenuTranslationBatch(input: {
    readonly ownerId: string;
    readonly venueId: string;
    readonly operationId: string;
    readonly rows: number;
    readonly checkQuota: (context: {
        readonly tx: DrizzleClient;
        readonly now: Date;
    }) => Promise<void>;
    readonly db?: DrizzleClient;
}): Promise<{ readonly outcome: 'admitted' | 'expired' | 'row-limit' }> {
    const { ownerId, venueId, operationId, rows, checkQuota } = input;
    const maxRows = VENUE_MENU_TRANSLATION_MAX_ROWS_PER_OPERATION;
    if (rows > maxRows) return { outcome: 'row-limit' };

    return (input.db ?? getDb()).transaction(async (tx) => {
        await tx.execute(
            sql`SELECT pg_advisory_xact_lock(hashtextextended(${`venue-menu-translate:${ownerId}`}, 0))`
        );
        const now = new Date();
        const scope = and(
            eq(operations.ownerId, ownerId),
            eq(operations.venueId, venueId),
            eq(operations.operationId, operationId)
        );
        const [existing] = await tx.select().from(operations).where(scope).limit(1);
        if (existing) {
            if (
                now.getTime() - existing.createdAt.getTime() >=
                VENUE_MENU_TRANSLATION_OPERATION_TTL_MS
            ) {
                return { outcome: 'expired' };
            }
            const total = existing.rows + rows;
            if (total > maxRows) return { outcome: 'row-limit' };
            await tx.update(operations).set({ rows: total }).where(scope);
        } else {
            await checkQuota({ tx, now });
            await tx
                .insert(operations)
                .values({ ownerId, venueId, operationId, rows, createdAt: now });
        }

        return { outcome: 'admitted' };
    });
}

/**
 * Give back a batch admitted by {@link admitVenueMenuTranslationBatch} when it
 * delivered nothing and spent nothing. Removing the last rows of an operation
 * deletes its receipt, so that click no longer counts toward the monthly quota.
 */
export async function releaseVenueMenuTranslationBatch(input: {
    readonly ownerId: string;
    readonly venueId: string;
    readonly operationId: string;
    readonly rows: number;
    readonly db?: DrizzleClient;
}): Promise<void> {
    const { ownerId, venueId, operationId, rows } = input;
    await (input.db ?? getDb()).transaction(async (tx) => {
        await tx.execute(
            sql`SELECT pg_advisory_xact_lock(hashtextextended(${`venue-menu-translate:${ownerId}`}, 0))`
        );
        const scope = and(
            eq(operations.ownerId, ownerId),
            eq(operations.venueId, venueId),
            eq(operations.operationId, operationId)
        );
        const [existing] = await tx.select().from(operations).where(scope).limit(1);
        if (!existing) return;
        const remaining = existing.rows - rows;
        if (remaining > 0) await tx.update(operations).set({ rows: remaining }).where(scope);
        else await tx.delete(operations).where(scope);
    });
}
