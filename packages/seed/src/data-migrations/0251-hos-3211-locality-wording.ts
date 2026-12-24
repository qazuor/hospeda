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
 * 2. Concepción del Uruguay claimed to be the «primera capital histórica de Entre Ríos» with
 *    no source (HOS-3193 already removed it from the posts). The claim goes from every place
 *    of the page: the summary and the description now say «capital de Entre Ríos entre 1860
 *    y 1883» (the wording the issue proposed, already used by 0249), and the SEO title says
 *    «Capital Histórica» (the page states it was declared so in 2014). The en/pt translations
 *    follow, and their `translation_meta` source hashes (`summary`, `description`, `seoTitle`)
 *    move with the Spanish text, only for a locale that was still in sync with it.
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
import { isDeepStrictEqual } from 'node:util';
import { destinations, posts } from '@repo/db/schemas';
import type { I18nText, Seo, SeoI18n, TranslationMeta } from '@repo/schemas';
import { computeTranslationSourceHash } from '@repo/service-core';
import { and, eq, isNull, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { deterministicFixtureId } from '../utils/deterministicFixtureId.js';
import {
    applyFragmentFixesToJson,
    groupBy,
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

/** A frozen fragment replacement in a destination's summary, description or SEO title. */
export interface LocalityDestinationFix extends FragmentFix {
    /** Seed key of the destination fixture (its id is derived from it). */
    readonly seedKey: string;
    /** Which translated text the fragment belongs to (selects the `translation_meta` entry). */
    readonly field: 'summary' | 'description' | 'seoTitle';
}

/** Frozen fragment replacements in destination texts (es, en and pt). */
export const localityDestinationFixes = payload.destinations as readonly LocalityDestinationFix[];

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

interface DestinationRow {
    readonly summary: string;
    readonly summaryI18n: I18nText | null;
    readonly description: string;
    readonly descriptionI18n: I18nText | null;
    readonly seo: Seo | null;
    readonly seoI18n: SeoI18n | null;
    readonly translationMeta: TranslationMeta | null;
}

/**
 * Moves the source hash of every locale that was in sync with the old Spanish text AND whose
 * own text was patched in this run. A locale whose text an editor rewrote (so it no longer
 * holds the old fragment) keeps its hash and stays flagged as needing a review.
 *
 * @param input - The metadata, its key, the old and the new Spanish text, and the locales whose
 *   translated text was patched.
 * @returns The new metadata (the same object when nothing moved).
 */
function refreshHashes({
    translationMeta: current,
    key,
    before,
    after,
    patchedLocales
}: {
    readonly translationMeta: TranslationMeta | null;
    readonly key: 'summary' | 'description' | 'seoTitle';
    readonly before: string;
    readonly after: string;
    readonly patchedLocales: ReadonlySet<string>;
}): TranslationMeta | null {
    const entries = current?.[key];
    if (!current || !entries || before === after) return current;
    const oldHash = computeTranslationSourceHash({ text: before }).hash;
    const newHash = computeTranslationSourceHash({ text: after }).hash;
    let moved = false;
    const next = Object.fromEntries(
        Object.entries(entries).map(([locale, entry]) => {
            if (entry.sourceHash !== oldHash || !patchedLocales.has(locale)) return [locale, entry];
            moved = true;
            return [locale, { ...entry, sourceHash: newHash }];
        })
    );
    return moved ? { ...current, [key]: next } : current;
}

/**
 * Patches one destination's summary, description and SEO title (es, en, pt) in a single
 * guarded write, moving the in-sync source hashes with the Spanish text.
 *
 * @param input - Migration context, destination seed key, its fixes and the audit timestamp.
 * @returns Whether the row was written.
 */
async function patchDestination({
    ctx,
    seedKey,
    fixes,
    now
}: {
    readonly ctx: SeedMigrationCtx;
    readonly seedKey: string;
    readonly fixes: readonly LocalityDestinationFix[];
    readonly now: Date;
}): Promise<boolean> {
    const id = deterministicFixtureId({ seedKey: `destination:${seedKey}` });
    const [row] = (await ctx.db
        .select({
            summary: destinations.summary,
            summaryI18n: destinations.summaryI18n,
            description: destinations.description,
            descriptionI18n: destinations.descriptionI18n,
            seo: destinations.seo,
            seoI18n: destinations.seoI18n,
            translationMeta: destinations.translationMeta
        })
        .from(destinations)
        .where(eq(destinations.id, id))
        .limit(1)) as unknown as DestinationRow[];
    if (!row) return false;

    const summary = applyFragmentFixes({ value: row.summary, fixes });
    const summaryI18n = applyFragmentFixesToJson({ value: row.summaryI18n, fixes });
    const description = applyFragmentFixes({ value: row.description, fixes });
    const descriptionI18n = applyFragmentFixesToJson({ value: row.descriptionI18n, fixes });
    const seo = applyFragmentFixesToJson({ value: row.seo, fixes });
    const seoI18n = applyFragmentFixesToJson({ value: row.seoI18n, fixes });
    const applied =
        summary.applied +
        summaryI18n.applied +
        description.applied +
        descriptionI18n.applied +
        seo.applied +
        seoI18n.applied;
    if (applied === 0) return false;

    const patchedLocales = ({
        before,
        after
    }: {
        readonly before: Readonly<Record<string, unknown>> | null;
        readonly after: unknown;
    }): ReadonlySet<string> =>
        new Set(
            Object.entries((after ?? {}) as Record<string, unknown>)
                .filter(([locale, value]) => !isDeepStrictEqual(before?.[locale], value))
                .map(([locale]) => locale)
        );
    const titles = (value: SeoI18n | null | unknown): Record<string, unknown> =>
        Object.fromEntries(
            Object.entries((value ?? {}) as Record<string, { title?: unknown }>).map(
                ([locale, entry]) => [locale, entry?.title]
            )
        );
    const oldTitle = row.seo?.title ?? '';
    const newTitle = (seo.value as Seo | null)?.title ?? '';
    let translationMeta = refreshHashes({
        translationMeta: row.translationMeta,
        key: 'summary',
        before: row.summary,
        after: summary.value,
        patchedLocales: patchedLocales({ before: row.summaryI18n, after: summaryI18n.value })
    });
    translationMeta = refreshHashes({
        translationMeta,
        key: 'description',
        before: row.description,
        after: description.value,
        patchedLocales: patchedLocales({
            before: row.descriptionI18n,
            after: descriptionI18n.value
        })
    });
    translationMeta = refreshHashes({
        translationMeta,
        key: 'seoTitle',
        before: oldTitle,
        after: newTitle,
        patchedLocales: patchedLocales({
            before: titles(row.seoI18n),
            after: titles(seoI18n.value)
        })
    });

    const written = await ctx.db
        .update(destinations)
        .set({
            summary: summary.value,
            summaryI18n: summaryI18n.value as I18nText | null,
            description: description.value,
            descriptionI18n: descriptionI18n.value as I18nText | null,
            seo: seo.value as Seo | null,
            seoI18n: seoI18n.value as SeoI18n | null,
            translationMeta,
            updatedAt: now,
            updatedById: ctx.actor.id
        })
        .where(
            and(
                eq(destinations.id, id),
                unchanged({ column: destinations.summary, value: row.summary, json: false }),
                unchanged({ column: destinations.summaryI18n, value: row.summaryI18n, json: true }),
                unchanged({
                    column: destinations.description,
                    value: row.description,
                    json: false
                }),
                unchanged({
                    column: destinations.descriptionI18n,
                    value: row.descriptionI18n,
                    json: true
                }),
                unchanged({ column: destinations.seo, value: row.seo, json: true }),
                unchanged({ column: destinations.seoI18n, value: row.seoI18n, json: true }),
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
        if (await patchDestination({ ctx, seedKey, fixes, now })) {
            destinationSummariesUpdated += 1;
        }
    }

    return {
        summary: `Corrected ${postFragmentsUpdated} fragment(s) in curated posts and ${destinationSummariesUpdated} destination summary(ies)`,
        counts: { postFragmentsUpdated, destinationSummariesUpdated }
    };
}
