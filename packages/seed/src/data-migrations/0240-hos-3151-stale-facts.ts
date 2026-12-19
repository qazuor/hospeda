/**
 * @fileoverview
 * Data migration: 0240-hos-3151-stale-facts
 *
 * HOS-3151: HOS-3150 corrected false or unverifiable facts in the destination FAQs and
 * destination texts (0235). The same claims survived in other curated content the web shows
 * and that search engines and AIs read: real blog posts (the national citrus festival placed
 * in Chajarí, Chajarí named "capital de la citricultura", Concordia airport flights), three
 * points of interest ("primera cooperativa arrocera de América Latina", "museo único en su
 * tipo", "la primera colonia agrícola") and the San José destination summary and SEO title
 * ("primera colonia agrícola"). The Liebig Rural Tour event (created by 0027/0028, which have
 * no fixture baseline, so only this migration can fix it) repeated the "la cocina más grande
 * del mundo" nickname. The baseline fixtures now carry the corrected text; this migration
 * brings already-seeded databases to the same text.
 *
 * The frozen before/after fragments live in `data/0240-hos-3151-stale-facts.json`, so later
 * fixture edits never change what this migration does.
 *
 * Guards, so an operator edit is never overwritten and a second run changes nothing:
 * - Each field is read once, every old fragment it still contains is replaced in memory, and
 *   the field is written once, only if something changed and only while it still holds the
 *   value that was read. Operator edits elsewhere in the same text survive.
 * - A row that needs no change is not written at all, so its audit columns keep their values.
 * - The Spanish source is corrected even when translations exist (same stance as 0236); the
 *   stale translation is flagged by the translation-hash mechanism, not by this migration.
 */
import { destinations, events, pointsOfInterest, posts } from '@repo/db/schemas';
import { and, eq, type SQL, sql } from 'drizzle-orm';
import { deterministicFixtureId } from '../utils/deterministicFixtureId.js';
import payload from './data/0240-hos-3151-stale-facts.json';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/**
 * Ledger identity: a non-destructive `required` text correction.
 *
 * `contentOnly: true` because the Liebig Rural Tour event has NO fixture baseline: 0028 is the
 * only source of its text and still writes the old claim. On a fresh database
 * `--baseline-stamp` would otherwise ledger this migration as applied without running it, and
 * the content-only 0028 would then leave the false text in place. Left pending, it runs for real
 * after 0025/0028 (numeric order). The post, point-of-interest and destination fragments are
 * already corrected in the baseline there, so their `from` text is not found and they write nothing.
 */
export const meta = {
    name: '0240-hos-3151-stale-facts',
    group: 'required',
    destructive: false,
    contentOnly: true
} as const satisfies SeedMigrationModule['meta'];

/** Tables and fields this migration may patch. */
export type StaleFactTarget =
    | { readonly table: 'posts'; readonly field: 'content' }
    | { readonly table: 'events'; readonly field: 'description' }
    | { readonly table: 'pointsOfInterest'; readonly field: 'description' }
    | { readonly table: 'destinations'; readonly field: 'summary' | 'seo.title' };

/** A frozen fragment replacement: the seeded text and its corrected replacement. */
export type StaleFactFix = {
    /** Post slug, point-of-interest slug or destination seed key. */
    readonly key: string;
    readonly from: string;
    readonly to: string;
} & StaleFactTarget;

/** Frozen fragment replacements. */
export const staleFactFixes = payload as readonly StaleFactFix[];

/**
 * Replaces every old fragment still present in `value`.
 *
 * @param input - The current text and the fragment changes for that field.
 * @returns The patched text and how many fragments were found.
 */
export function applyFragmentFixes({
    value,
    fixes
}: {
    readonly value: string;
    readonly fixes: readonly { readonly from: string; readonly to: string }[];
}): { readonly value: string; readonly applied: number } {
    let next = value;
    let applied = 0;
    for (const { from, to } of fixes) {
        if (!next.includes(from)) continue;
        next = next.split(from).join(to);
        applied += 1;
    }
    return { value: next, applied };
}

/** Patches a jsonb key of a column, touching only that key and only while it still holds `current`. */
function patchJsonKey({
    column,
    key,
    value
}: {
    readonly column: SQL | typeof destinations.seo | typeof pointsOfInterest.descriptionI18n;
    readonly key: string;
    readonly value: string;
}): SQL {
    return sql`jsonb_set(${column}, ${`{${key}}`}::text[], to_jsonb(${value}::text))`;
}

/** Fixes of one (table, key, field) group. */
type FixGroup = readonly StaleFactFix[];

async function patchPost({
    ctx,
    slug,
    fixes,
    now
}: {
    readonly ctx: SeedMigrationCtx;
    readonly slug: string;
    readonly fixes: FixGroup;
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

async function patchEvent({
    ctx,
    slug,
    fixes,
    now
}: {
    readonly ctx: SeedMigrationCtx;
    readonly slug: string;
    readonly fixes: FixGroup;
    readonly now: Date;
}): Promise<number> {
    const [row] = await ctx.db
        .select({ description: events.description })
        .from(events)
        .where(eq(events.slug, slug))
        .limit(1);
    if (!row || typeof row.description !== 'string') return 0;
    const { value, applied } = applyFragmentFixes({ value: row.description, fixes });
    if (applied === 0) return 0;
    const written = await ctx.db
        .update(events)
        .set({ description: value, updatedAt: now, updatedById: ctx.actor.id })
        .where(and(eq(events.slug, slug), eq(events.description, row.description)))
        .returning({ id: events.id });
    return written.length > 0 ? applied : 0;
}

async function patchPointOfInterest({
    ctx,
    slug,
    fixes,
    now
}: {
    readonly ctx: SeedMigrationCtx;
    readonly slug: string;
    readonly fixes: FixGroup;
    readonly now: Date;
}): Promise<number> {
    const [row] = await ctx.db
        .select({
            description: pointsOfInterest.description,
            descriptionI18n: pointsOfInterest.descriptionI18n
        })
        .from(pointsOfInterest)
        .where(eq(pointsOfInterest.slug, slug))
        .limit(1);
    if (!row) return 0;
    const audit = { updatedAt: now, updatedById: ctx.actor.id };
    let applied = 0;
    let appliedI18n = 0;

    if (typeof row.description === 'string') {
        const patched = applyFragmentFixes({ value: row.description, fixes });
        if (patched.applied > 0) {
            const written = await ctx.db
                .update(pointsOfInterest)
                .set({ description: patched.value, ...audit })
                .where(
                    and(
                        eq(pointsOfInterest.slug, slug),
                        eq(pointsOfInterest.description, row.description)
                    )
                )
                .returning({ id: pointsOfInterest.id });
            if (written.length > 0) applied += patched.applied;
        }
    }

    const es = row.descriptionI18n?.es;
    if (typeof es === 'string') {
        const patched = applyFragmentFixes({ value: es, fixes });
        if (patched.applied > 0) {
            const guard: SQL = sql`${pointsOfInterest.descriptionI18n} ->> ${'es'} = ${es}`;
            const written = await ctx.db
                .update(pointsOfInterest)
                .set({
                    descriptionI18n: patchJsonKey({
                        column: pointsOfInterest.descriptionI18n,
                        key: 'es',
                        value: patched.value
                    }),
                    ...audit
                })
                .where(and(eq(pointsOfInterest.slug, slug), guard))
                .returning({ id: pointsOfInterest.id });
            if (written.length > 0) appliedI18n = patched.applied;
        }
    }
    // The plain column and the Spanish i18n copy carry the same fragment: count it once.
    return Math.max(applied, appliedI18n);
}

async function patchDestination({
    ctx,
    seedKey,
    field,
    fixes,
    now
}: {
    readonly ctx: SeedMigrationCtx;
    readonly seedKey: string;
    readonly field: 'summary' | 'seo.title';
    readonly fixes: FixGroup;
    readonly now: Date;
}): Promise<number> {
    const id = deterministicFixtureId({ seedKey: `destination:${seedKey}` });
    const [row] = await ctx.db
        .select({ summary: destinations.summary, seo: destinations.seo })
        .from(destinations)
        .where(eq(destinations.id, id))
        .limit(1);
    if (!row) return 0;
    const audit = { updatedAt: now, updatedById: ctx.actor.id };

    if (field === 'summary') {
        const { value, applied } = applyFragmentFixes({ value: row.summary, fixes });
        if (applied === 0) return 0;
        const written = await ctx.db
            .update(destinations)
            .set({ summary: value, ...audit })
            .where(and(eq(destinations.id, id), eq(destinations.summary, row.summary)))
            .returning({ id: destinations.id });
        return written.length > 0 ? applied : 0;
    }

    const current = (row.seo as Record<string, unknown> | null)?.title;
    if (typeof current !== 'string') return 0;
    const { value, applied } = applyFragmentFixes({ value: current, fixes });
    if (applied === 0) return 0;
    const guard: SQL = sql`${destinations.seo} ->> ${'title'} = ${current}`;
    const written = await ctx.db
        .update(destinations)
        .set({
            seo: patchJsonKey({ column: destinations.seo, key: 'title', value }),
            ...audit
        })
        .where(and(eq(destinations.id, id), guard))
        .returning({ id: destinations.id });
    return written.length > 0 ? applied : 0;
}

/**
 * Corrects the stale facts in real blog posts, points of interest and the San José
 * destination, skipping anything an operator already changed.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns How many fragments were rewritten.
 */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const now = new Date();
    const groups = new Map<string, StaleFactFix[]>();
    for (const fix of staleFactFixes) {
        const id = `${fix.table}|${fix.key}|${fix.field}`;
        groups.set(id, [...(groups.get(id) ?? []), fix]);
    }

    let fragmentsUpdated = 0;
    for (const fixes of groups.values()) {
        const [first] = fixes;
        if (!first) continue;
        if (first.table === 'posts') {
            fragmentsUpdated += await patchPost({ ctx, slug: first.key, fixes, now });
        } else if (first.table === 'events') {
            fragmentsUpdated += await patchEvent({ ctx, slug: first.key, fixes, now });
        } else if (first.table === 'pointsOfInterest') {
            fragmentsUpdated += await patchPointOfInterest({ ctx, slug: first.key, fixes, now });
        } else if (first.field === 'summary' || first.field === 'seo.title') {
            fragmentsUpdated += await patchDestination({
                ctx,
                seedKey: first.key,
                field: first.field,
                fixes,
                now
            });
        }
    }

    return {
        summary: `Corrected ${fragmentsUpdated}/${staleFactFixes.length} stale-fact fragments in blog posts, events, points of interest and destinations`,
        counts: { fragmentsUpdated }
    };
}
