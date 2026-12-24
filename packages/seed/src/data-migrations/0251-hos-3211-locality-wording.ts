/**
 * @fileoverview
 * Data migration: 0251-hos-3211-locality-wording
 *
 * HOS-3211: two content fixes the owner asked for.
 *
 * 1. Eleven curated editorial posts (`data/real-blog-posts/`, created by 0025) called a
 *    locality «pueblo» / «pueblito» in running text, in two titles and in three SEO
 *    descriptions. The owner rule is that a locality is never a «pueblo» unless the word is
 *    part of a proper name (Pueblo Liebig) or means «people» (pueblos originarios). Only
 *    the offending phrases change; each is replaced by «localidad(es)», «localidad chica»
 *    or «ciudad chica» with the surrounding agreement fixed.
 * 2. The summary of Concepción del Uruguay opened with «Primera capital histórica de Entre
 *    Ríos», a claim with no source (HOS-3193 already removed it from the posts). It now
 *    says «Capital de Entre Ríos entre 1860 y 1883», the wording the issue proposed and
 *    0249 already uses. The en/pt summary translations follow, and their
 *    `translation_meta` source hash moves with the Spanish summary.
 *
 * The 22 curated posts carry no en/pt translation of these phrases: only five posts have
 * translations (0239) and none of them uses «pueblo». The frozen before/after fragments live
 * in `data/0251-hos-3211-locality-wording.json`.
 *
 * Baseline (dual-write): `data/real-blog-posts/*.json` (what 0025 inserts on a fresh
 * database) and `src/data/destination/011-destination-concepcion-del-uruguay.json` carry the
 * corrected text, so a migrated row ends byte-identical to a fresh one and, on a fresh
 * database, this migration finds nothing to change.
 *
 * `group: 'required'`, not `'example'`: the production gate refuses a pending `example`
 * migration, and these rows must reach production.
 *
 * Guards, so an operator edit is never overwritten and a second run changes nothing: a row is
 * read once, every old fragment it still contains is replaced in memory, and the row is
 * written once, only while every patched column still holds the value that was read.
 * A fragment an editor already rewrote is simply not found.
 */
import { posts } from '@repo/db/schemas';
import { and, eq, isNull, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import {
    applyFragmentFixesToJson,
    type DestinationSummaryFix,
    groupBy,
    patchDestinationSummary,
    unchanged
} from './0249-hos-3193-example-post-facts.js';
import payload from './data/0251-hos-3211-locality-wording.json';
import { applyFragmentFixes, type FragmentFix } from './helpers/fragmentFixes.js';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity: a non-destructive text correction whose baseline is already corrected. */
export const meta = {
    name: '0251-hos-3211-locality-wording',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/** Post columns this migration may patch. `seo` is jsonb. */
export type LocalityPostField = 'title' | 'summary' | 'content' | 'seo';

/** A frozen fragment replacement in a curated post. */
export interface LocalityPostFix extends FragmentFix {
    /** Post slug. */
    readonly key: string;
    readonly field: LocalityPostField;
}

/** Frozen fragment replacements in the curated posts. */
export const localityPostFixes = payload.posts as readonly LocalityPostFix[];

/** Frozen fragment replacements in destination summaries (es, en and pt). */
export const localityDestinationFixes = payload.destinations as readonly DestinationSummaryFix[];

const POST_COLUMNS: Readonly<Record<LocalityPostField, PgColumn>> = {
    title: posts.title,
    summary: posts.summary,
    content: posts.content,
    seo: posts.seo
};

const POST_FIELDS = Object.keys(POST_COLUMNS) as LocalityPostField[];

type PostRow = Readonly<Record<LocalityPostField, unknown>>;

/**
 * Patches one post's columns, only while each patched column still holds the value read.
 *
 * @param input - Migration context, post slug, its fixes and the audit timestamp.
 * @returns How many fragments were rewritten (0 when the post is missing or already fixed).
 */
async function patchPost({
    ctx,
    slug,
    fixes,
    now
}: {
    readonly ctx: SeedMigrationCtx;
    readonly slug: string;
    readonly fixes: readonly LocalityPostFix[];
    readonly now: Date;
}): Promise<number> {
    const [row] = (await ctx.db
        .select({
            title: posts.title,
            summary: posts.summary,
            content: posts.content,
            seo: posts.seo
        })
        .from(posts)
        .where(eq(posts.slug, slug))
        .limit(1)) as unknown as PostRow[];
    if (!row) return 0;

    const changes: Partial<Pick<typeof posts.$inferInsert, LocalityPostField>> = {};
    const guards: SQL[] = [];
    let applied = 0;
    for (const field of POST_FIELDS) {
        const fieldFixes = fixes.filter((fix) => fix.field === field);
        const current = row[field];
        if (fieldFixes.length === 0 || current === null || current === undefined) continue;
        const json = field === 'seo';
        const patched = json
            ? applyFragmentFixesToJson({ value: current, fixes: fieldFixes })
            : applyFragmentFixes({ value: String(current), fixes: fieldFixes });
        if (patched.applied === 0) continue;
        Object.assign(changes, { [field]: patched.value });
        guards.push(unchanged({ column: POST_COLUMNS[field], value: current, json }));
        applied += patched.applied;
    }
    if (applied === 0) return 0;

    const written = await ctx.db
        .update(posts)
        .set({ ...changes, updatedAt: now, updatedById: ctx.actor.id })
        .where(and(eq(posts.slug, slug), isNull(posts.deletedAt), ...guards))
        .returning({ id: posts.id });
    return written.length > 0 ? applied : 0;
}

/**
 * Replaces «pueblo» wording for a locality in the curated posts and drops the unsourced
 * «primera capital» claim from Concepción del Uruguay's summary, skipping anything an
 * operator already changed.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns How many post fragments and destination summaries were rewritten.
 */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const now = new Date();

    let postFragmentsUpdated = 0;
    for (const [slug, fixes] of groupBy(localityPostFixes, (fix) => fix.key)) {
        postFragmentsUpdated += await patchPost({ ctx, slug, fixes, now });
    }

    let destinationSummariesUpdated = 0;
    for (const [seedKey, fixes] of groupBy(localityDestinationFixes, (fix) => fix.seedKey)) {
        if (await patchDestinationSummary({ ctx, seedKey, fixes, now })) {
            destinationSummariesUpdated += 1;
        }
    }

    return {
        summary: `Corrected ${postFragmentsUpdated} fragment(s) in curated posts and ${destinationSummariesUpdated} destination summary(ies)`,
        counts: { postFragmentsUpdated, destinationSummariesUpdated }
    };
}
