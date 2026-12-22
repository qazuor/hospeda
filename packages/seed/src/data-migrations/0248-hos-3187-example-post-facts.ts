/**
 * @fileoverview
 * Data migration: 0248-hos-3187-example-post-facts
 *
 * HOS-3187: HOS-3151 (commit 53456ce780) corrected five demo posts of the `example` seed
 * baseline (`src/data/post/{001,008,009,010,018}-*.json`): the national citrus festival placed in
 * Chajarí and in May, Liebig as "la cocina más grande del mundo" (and its 1903 date), a wrong
 * name for Liebig's national heritage status, and airline service at Concordia. `data/post/` is
 * on the dual-write guard's demo-only exemption list, so 0240 did not carry those fixes, and
 * staging, which was seeded with the example group before that commit, still serves the old
 * text. Production has no example posts (their slugs answer 404 there).
 *
 * The frozen before/after fragments live in `data/0248-hos-3187-example-post-facts.json`; they
 * are exactly the fragments 53456ce780 changed, so the migrated rows end byte-identical to the
 * current baseline.
 *
 * `group: 'required'`, not `'example'`, on purpose: the production gate refuses any pending
 * `example` migration and aborts the whole batch (see `prodGate.ts`). In production the posts
 * do not exist, so this migration finds no row and writes nothing.
 *
 * Guards, so an operator edit is never overwritten and a second run changes nothing:
 * - A post is looked up by slug; a missing post is skipped.
 * - The content is read once, every old fragment it still contains is replaced in memory, and
 *   the content is written once, only if something changed and only while it still holds the
 *   value that was read.
 * - Demo posts carry no translations, so only the Spanish `content` column is patched.
 */
import { posts } from '@repo/db/schemas';
import { and, eq } from 'drizzle-orm';
import { applyFragmentFixes } from './0240-hos-3151-stale-facts.js';
import payload from './data/0248-hos-3187-example-post-facts.json';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity: a non-destructive text correction whose baseline is already corrected. */
export const meta = {
    name: '0248-hos-3187-example-post-facts',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/** A frozen fragment replacement in a demo post's content. */
export interface ExamplePostFactFix {
    readonly table: 'posts';
    /** Post slug. */
    readonly key: string;
    readonly field: 'content';
    /** The text as it was seeded. */
    readonly from: string;
    /** The corrected text, identical to the current baseline fixture. */
    readonly to: string;
}

/** Frozen fragment replacements. */
export const examplePostFactFixes = payload as readonly ExamplePostFactFix[];

/**
 * Patches one post's content, only while it still holds the value that was read.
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
    readonly fixes: readonly ExamplePostFactFix[];
    readonly now: Date;
}): Promise<number> {
    const [row] = await ctx.db
        .select({ content: posts.content })
        .from(posts)
        .where(eq(posts.slug, slug))
        .limit(1);
    if (!row) return 0;
    const { value, applied } = applyFragmentFixes({ value: row.content, fixes });
    if (applied === 0) return 0;
    const written = await ctx.db
        .update(posts)
        .set({ content: value, updatedAt: now, updatedById: ctx.actor.id })
        .where(and(eq(posts.slug, slug), eq(posts.content, row.content)))
        .returning({ id: posts.id });
    return written.length > 0 ? applied : 0;
}

/**
 * Corrects the stale facts in the five demo posts, skipping anything an operator already changed.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns How many fragments were rewritten.
 */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const now = new Date();
    const bySlug = new Map<string, ExamplePostFactFix[]>();
    for (const fix of examplePostFactFixes) {
        bySlug.set(fix.key, [...(bySlug.get(fix.key) ?? []), fix]);
    }

    let fragmentsUpdated = 0;
    for (const [slug, fixes] of bySlug) {
        fragmentsUpdated += await patchPost({ ctx, slug, fixes, now });
    }

    return {
        summary: `Corrected ${fragmentsUpdated} stale fragment(s) in demo posts`,
        counts: { fragmentsUpdated }
    };
}
