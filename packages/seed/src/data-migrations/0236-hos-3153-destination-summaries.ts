/**
 * @fileoverview
 * Data migration: 0236-hos-3153-destination-summaries
 *
 * HOS-3153: brings already-seeded destinations in line with the corrected
 * summaries, and fixes accents and voseo in Argentina's description and SEO copy.
 *
 * The frozen before/after pairs are independent of future fixture edits.
 * Each UPDATE matches the deterministic id and exact old field value, so an
 * editorial change to that field is preserved and a second run changes nothing.
 */
import { destinations } from '@repo/db/schemas';
import { and, eq, sql } from 'drizzle-orm';
import { deterministicFixtureId } from '../utils/deterministicFixtureId.js';
import fieldChanges from './data/0236-hos-3153-destination-fields.json';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity for this non-destructive required migration. */
export const meta = {
    name: '0236-hos-3153-destination-summaries',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/**
 * Applies the six copy changes only where the old seed value still matches.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns The number of fields actually updated.
 */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const now = new Date();
    const audit = { updatedAt: now, updatedById: ctx.actor.id };
    let fieldsUpdated = 0;
    for (const { seedKey, field, from, to } of fieldChanges) {
        const id = deterministicFixtureId({ seedKey: `destination:${seedKey}` });
        const matchId = eq(destinations.id, id);

        // Unlike 0235, correct the stale Spanish source even when translations exist.
        if (field === 'summary' || field === 'description') {
            const rows = await ctx.db
                .update(destinations)
                .set({ [field]: to, ...audit })
                .where(and(matchId, eq(destinations[field], from)))
                .returning({ id: destinations.id });
            fieldsUpdated += rows.length;
        } else if (field === 'seo.description') {
            // Patch the live JSONB value, preserving every sibling key.
            const rows = await ctx.db
                .update(destinations)
                .set({
                    seo: sql`jsonb_set(${destinations.seo}, '{description}', to_jsonb(${to}::text))`,
                    ...audit
                })
                .where(and(matchId, sql`${destinations.seo} ->> 'description' = ${from}`))
                .returning({ id: destinations.id });
            fieldsUpdated += rows.length;
        } else {
            throw new Error(`Unsupported destination field: ${field}`);
        }
    }

    return {
        summary: `Corrected ${fieldsUpdated}/${fieldChanges.length} destination text fields`,
        counts: { fieldsUpdated }
    };
}
