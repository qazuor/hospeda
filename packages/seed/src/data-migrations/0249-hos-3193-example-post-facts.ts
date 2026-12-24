/**
 * @fileoverview
 * Data migration: 0249-hos-3193-example-post-facts
 *
 * HOS-3193: the demo posts of the `example` seed (`src/data/post/`) still carried false or
 * doubtful facts that HOS-3187 left out of scope, plus the owner-rejected «pueblo/pueblito»
 * wording for a locality:
 * - Concepción del Uruguay presented as the capital of the Argentine Confederation (it was
 *   Paraná) and as the seat of «the second oldest university» (posts 001 and 009);
 * - «Festival Nacional de la Citricultura» instead of «Fiesta Nacional de la Citricultura»,
 *   and two unsourced figures (15.000 visitors, 1.000 runners) in post 008;
 * - unsourced charter flights to Colón and Federación in post 018;
 * - «pueblo(s)» meaning a locality in posts 001, 002, 004, 009, 010, 013, 014, 015, 016, 018.
 *
 * It also renames Liebig's national heritage status in the destination summary to the name the
 * owner decided in 0235 («Bien de Interés Industrial Nacional»). 0235 only fixed the
 * description; the summary and its en/pt translations kept «Bien Industrial de la Nación».
 *
 * The frozen before/after fragments live in `data/0249-hos-3193-example-post-facts.json`. They
 * are exactly the fragments this change made to the baseline fixtures, so a migrated row ends
 * byte-identical to the current baseline. Post fragments are measured against the text staging
 * serves once 0248 ran (0248 is pending there and runs first in the same batch).
 *
 * `group: 'required'`, not `'example'`, on purpose: the production gate refuses any pending
 * `example` migration and aborts the whole batch (see `prodGate.ts`). In production the demo
 * posts do not exist, so the post half finds no row; the Liebig half applies there too when the
 * summary still holds the old name.
 *
 * Guards, so an operator edit is never overwritten and a second run changes nothing:
 * - A row is read once; every old fragment it still contains is replaced in memory, and the
 *   row is written once, only if something changed and only while every patched column still
 *   holds the value that was read (jsonb columns compare as jsonb).
 * - Demo posts carry no translations, so only their Spanish columns are patched.
 * - Liebig's en/pt `translation_meta.summary` source hash is moved to the new Spanish summary
 *   only for a locale whose hash still matched the old one (that translation was patched in the
 *   same write, so it stays in sync); a stale or manual entry is left as it was.
 */
import { destinations, posts } from '@repo/db/schemas';
import type { I18nText, TranslationMeta } from '@repo/schemas';
import { computeTranslationSourceHash } from '@repo/service-core';
import { and, eq, isNull, type SQL, sql } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { deterministicFixtureId } from '../utils/deterministicFixtureId.js';
import payload from './data/0249-hos-3193-example-post-facts.json';
import { applyFragmentFixes, type FragmentFix } from './helpers/fragmentFixes.js';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity: a non-destructive text correction whose baseline is already corrected. */
export const meta = {
    name: '0249-hos-3193-example-post-facts',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/** Post columns this migration may patch. `seo` and `media` are jsonb. */
export type PostFactField = 'content' | 'summary' | 'seo' | 'media';

/** A frozen fragment replacement in a demo post. */
export interface PostFactFix extends FragmentFix {
    /** Post slug. */
    readonly key: string;
    readonly field: PostFactField;
}

/** A frozen fragment replacement in a destination summary and its translations. */
export interface DestinationSummaryFix extends FragmentFix {
    /** Seed key of the destination fixture (its id is derived from it). */
    readonly seedKey: string;
    readonly field: 'summary';
}

/** Frozen fragment replacements in the demo posts. */
export const postFactFixes = payload.posts as readonly PostFactFix[];

/** Frozen fragment replacements in destination summaries. */
export const destinationSummaryFixes = payload.destinations as readonly DestinationSummaryFix[];

const POST_COLUMNS: Readonly<Record<PostFactField, PgColumn>> = {
    content: posts.content,
    summary: posts.summary,
    seo: posts.seo,
    media: posts.media
};

const JSON_FIELDS: ReadonlySet<PostFactField> = new Set(['seo', 'media']);

/**
 * Replaces the old fragments in every string leaf of a jsonb value.
 *
 * @param input - The jsonb value and the fragment changes for it.
 * @returns The patched value and how many distinct fragments were found.
 */
export function applyFragmentFixesToJson({
    value,
    fixes
}: {
    readonly value: unknown;
    readonly fixes: readonly FragmentFix[];
}): { readonly value: unknown; readonly applied: number } {
    const found = new Set<FragmentFix>();
    const walk = (node: unknown): unknown => {
        if (typeof node === 'string') {
            let next = node;
            for (const fix of fixes) {
                const patched = applyFragmentFixes({ value: next, fixes: [fix] });
                if (patched.applied > 0) found.add(fix);
                next = patched.value;
            }
            return next;
        }
        if (Array.isArray(node)) return node.map(walk);
        if (node !== null && typeof node === 'object') {
            return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, walk(v)]));
        }
        return node;
    };
    const patched = walk(value);
    return { value: patched, applied: found.size };
}

/** Write guard: the column still holds the value that was read. */
export function unchanged({
    column,
    value,
    json
}: {
    readonly column: PgColumn;
    readonly value: unknown;
    readonly json: boolean;
}): SQL {
    if (value === null || value === undefined) return isNull(column);
    return json
        ? sql`${column} = ${JSON.stringify(value)}::jsonb`
        : (eq(column, value as string) as SQL);
}

type PostRow = Readonly<Record<PostFactField, unknown>>;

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
    readonly fixes: readonly PostFactFix[];
    readonly now: Date;
}): Promise<number> {
    const [row] = (await ctx.db
        .select({
            content: posts.content,
            summary: posts.summary,
            seo: posts.seo,
            media: posts.media
        })
        .from(posts)
        .where(eq(posts.slug, slug))
        .limit(1)) as unknown as PostRow[];
    if (!row) return 0;

    // The patched values keep the shape that was read; only string leaves changed.
    const changes: Partial<Pick<typeof posts.$inferInsert, PostFactField>> = {};
    const guards: SQL[] = [];
    let applied = 0;
    for (const field of Object.keys(POST_COLUMNS) as PostFactField[]) {
        const fieldFixes = fixes.filter((fix) => fix.field === field);
        const current = row[field];
        if (fieldFixes.length === 0 || current === null || current === undefined) continue;
        const json = JSON_FIELDS.has(field);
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
        .where(and(eq(posts.slug, slug), ...guards))
        .returning({ id: posts.id });
    return written.length > 0 ? applied : 0;
}

/** Destination columns read and written together. */
interface DestinationSummaryRow {
    readonly summary: string;
    readonly summaryI18n: I18nText | null;
    readonly translationMeta: TranslationMeta | null;
}

/**
 * Moves the summary source hash of every locale that was in sync with the old Spanish summary.
 *
 * @param input - The current metadata, the old and the new Spanish summary.
 * @returns The new metadata (the same object when nothing moved).
 */
function refreshSummaryHashes({
    translationMeta: current,
    before,
    after
}: {
    readonly translationMeta: TranslationMeta | null;
    readonly before: string;
    readonly after: string;
}): TranslationMeta | null {
    const entries = current?.summary;
    if (!current || !entries) return current;
    const oldHash = computeTranslationSourceHash({ text: before }).hash;
    const newHash = computeTranslationSourceHash({ text: after }).hash;
    let moved = false;
    const summary = Object.fromEntries(
        Object.entries(entries).map(([locale, entry]) => {
            if (entry.sourceHash !== oldHash) return [locale, entry];
            moved = true;
            return [locale, { ...entry, sourceHash: newHash }];
        })
    );
    return moved ? { ...current, summary } : current;
}

/**
 * Patches one destination summary and its translations in a single guarded write.
 *
 * @param input - Migration context, destination seed key, its fixes and the audit timestamp.
 * @returns Whether the row was written.
 */
export async function patchDestinationSummary({
    ctx,
    seedKey,
    fixes,
    now
}: {
    readonly ctx: SeedMigrationCtx;
    readonly seedKey: string;
    readonly fixes: readonly DestinationSummaryFix[];
    readonly now: Date;
}): Promise<boolean> {
    const id = deterministicFixtureId({ seedKey: `destination:${seedKey}` });
    const [row] = (await ctx.db
        .select({
            summary: destinations.summary,
            summaryI18n: destinations.summaryI18n,
            translationMeta: destinations.translationMeta
        })
        .from(destinations)
        .where(eq(destinations.id, id))
        .limit(1)) as unknown as DestinationSummaryRow[];
    if (!row) return false;

    const summary = applyFragmentFixes({ value: row.summary, fixes });
    const i18n = applyFragmentFixesToJson({ value: row.summaryI18n, fixes });
    if (summary.applied === 0 && i18n.applied === 0) return false;
    const translationMeta = refreshSummaryHashes({
        translationMeta: row.translationMeta,
        before: row.summary,
        after: summary.value
    });

    const written = await ctx.db
        .update(destinations)
        .set({
            summary: summary.value,
            summaryI18n: i18n.value as I18nText | null,
            translationMeta,
            updatedAt: now,
            updatedById: ctx.actor.id
        })
        .where(
            and(
                eq(destinations.id, id),
                unchanged({ column: destinations.summary, value: row.summary, json: false }),
                unchanged({
                    column: destinations.summaryI18n,
                    value: row.summaryI18n,
                    json: true
                }),
                unchanged({
                    column: destinations.translationMeta,
                    value: row.translationMeta,
                    json: true
                })
            )
        )
        .returning({ id: destinations.id });
    return written.length > 0;
}

/** Groups fixes by a key, preserving payload order. */
export function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
    const groups = new Map<string, T[]>();
    for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
    return groups;
}

/**
 * Corrects the stale facts and the locality wording in the demo posts and Liebig's summary,
 * skipping anything an operator already changed.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns How many post fragments and destination summaries were rewritten.
 */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const now = new Date();

    let postFragmentsUpdated = 0;
    for (const [slug, fixes] of groupBy(postFactFixes, (fix) => fix.key)) {
        postFragmentsUpdated += await patchPost({ ctx, slug, fixes, now });
    }

    let destinationSummariesUpdated = 0;
    for (const [seedKey, fixes] of groupBy(destinationSummaryFixes, (fix) => fix.seedKey)) {
        if (await patchDestinationSummary({ ctx, seedKey, fixes, now })) {
            destinationSummariesUpdated += 1;
        }
    }

    return {
        summary: `Corrected ${postFragmentsUpdated} fragment(s) in demo posts and ${destinationSummariesUpdated} destination summary(ies)`,
        counts: { postFragmentsUpdated, destinationSummariesUpdated }
    };
}
