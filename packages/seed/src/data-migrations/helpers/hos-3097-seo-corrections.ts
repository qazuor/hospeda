/**
 * @fileoverview HOS-3097 owner review (R2) for the Spanish SEO overrides of destinations:
 * no «pueblo/pueblito» describing a locality in `seo.title`, `seo.description` or the
 * legacy `seo.keywords` array that older rows may still carry.
 *
 * Each correction stores the exact previous value. A live key is rewritten only while it
 * still equals that value (deep equality for `keywords`), so an editor's later change is
 * never overwritten. Every other key of the `seo` object is preserved.
 */
import { destinations } from '@repo/db/schemas';
import { and, eq, isNull } from 'drizzle-orm';
import { deterministicFixtureId } from '../../utils/deterministicFixtureId.js';
import seoCorrectionList from '../data/0239-hos-3097-seo-corrections.json';
import type { SeedMigrationCtx } from '../types.js';

/** SEO keys the review touched. `keywords` is legacy JSONB, absent from `SeoSchema`. */
export type SeoCorrectionKey = 'title' | 'description' | 'keywords';

/** One reworded SEO override: its exact previous and new value. */
export interface SeoCorrection {
    readonly seedKey: string;
    readonly slug: string;
    readonly key: SeoCorrectionKey;
    readonly previous: string | readonly string[];
    readonly next: string | readonly string[];
}

/** Frozen list of SEO overrides reworded by the owner review (R2). */
export const seoCorrections = seoCorrectionList as readonly SeoCorrection[];

function sameValue(left: unknown, right: unknown): boolean {
    return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * Applies the corrections to one `seo` object without touching edited keys.
 *
 * @param input.seo - The live `seo` JSONB value.
 * @param input.corrections - Corrections declared for this destination.
 * @returns The patched object and how many keys changed (0 means leave the row alone).
 */
export function buildSeoPatch({
    seo,
    corrections
}: {
    readonly seo: unknown;
    readonly corrections: readonly SeoCorrection[];
}): { readonly seo: Readonly<Record<string, unknown>>; readonly keysCorrected: number } {
    const current =
        seo !== null && typeof seo === 'object' ? (seo as Readonly<Record<string, unknown>>) : {};
    const next: Record<string, unknown> = { ...current };
    let keysCorrected = 0;
    for (const correction of corrections) {
        if (!sameValue(current[correction.key], correction.previous)) continue;
        next[correction.key] = Array.isArray(correction.next)
            ? [...correction.next]
            : correction.next;
        keysCorrected += 1;
    }
    return { seo: next, keysCorrected };
}

/**
 * Rewrites the reviewed SEO keys of every corrected destination still holding them.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns How many SEO keys and destination rows were corrected.
 */
export async function correctDestinationSeo(
    ctx: SeedMigrationCtx
): Promise<{ readonly seoKeysCorrected: number; readonly seoRowsUpdated: number }> {
    const bySeedKey = new Map<string, SeoCorrection[]>();
    for (const correction of seoCorrections) {
        bySeedKey.set(correction.seedKey, [
            ...(bySeedKey.get(correction.seedKey) ?? []),
            correction
        ]);
    }

    let seoKeysCorrected = 0;
    let seoRowsUpdated = 0;
    for (const [seedKey, corrections] of bySeedKey) {
        const id = deterministicFixtureId({ seedKey: `destination:${seedKey}` });
        // Row lock until the runner's transaction commits, as in translateRow.
        const rows = await ctx.db
            .select({ seo: destinations.seo })
            .from(destinations)
            .where(and(eq(destinations.id, id), isNull(destinations.deletedAt)))
            .for('update');
        const row = rows[0];
        if (!row) continue;
        const patch = buildSeoPatch({ seo: row.seo, corrections });
        if (patch.keysCorrected === 0) continue;
        const updated = await ctx.db
            .update(destinations)
            .set({
                seo: patch.seo as typeof destinations.$inferInsert.seo,
                updatedAt: new Date(),
                updatedById: ctx.actor.id
            })
            .where(eq(destinations.id, id))
            .returning({ id: destinations.id });
        if (updated.length === 0) continue;
        seoKeysCorrected += patch.keysCorrected;
        seoRowsUpdated += 1;
    }
    return { seoKeysCorrected, seoRowsUpdated };
}
