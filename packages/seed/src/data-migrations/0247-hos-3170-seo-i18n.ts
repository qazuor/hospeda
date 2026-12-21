/**
 * @fileoverview
 * Data migration: 0247-hos-3170-seo-i18n
 *
 * HOS-3170: writes English and Portuguese SEO overrides (`seo_i18n`) for the
 * destinations, guides and events whose content HOS-3097 translated (0239).
 * Before this, the `/en/` and `/pt/` pages of those rows had translated content
 * under a title and description that were either Spanish or generic.
 *
 * Scope is exactly the 0239 payload: 29 destinations, 5 guides and 16 events.
 * A row whose content was never translated keeps no SEO translation either, so
 * a translated snippet never sits on top of Spanish content.
 *
 * Every pair is additive and guarded, key by key (`title`, `description`):
 * - it is written only while the live Spanish `seo.<key>` still equals the
 *   Spanish text the translation was written from. An editor's later Spanish
 *   change (HOS-3088 included) makes the translation stale, so it is skipped;
 * - it never overwrites a translated value that is already there.
 * Each written pair is recorded in `translation_meta` under `seoTitle` /
 * `seoDescription` as AUTOMATIC with agent provenance and the source hash.
 *
 * `contentOnly` is required because guides and events have no baseline fixture
 * (they come from content-only migrations 0025/0027/0028). The destinations
 * carry the same values in their baseline fixtures (dual-write), so on a fresh
 * database the destination updates are no-ops.
 */
import { destinations, events, posts } from '@repo/db/schemas';
import type { SeoI18n, SeoTranslatedLocale, TranslationMeta } from '@repo/schemas';
import { SeoI18nSchema, TranslationMetaSchema } from '@repo/schemas';
import { computeTranslationSourceHash } from '@repo/service-core';
import { and, eq, isNull } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { deterministicFixtureId } from '../utils/deterministicFixtureId.js';
import payload from './data/0247-hos-3170-seo-translations.json';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity for this non-destructive, required content migration. */
export const meta = {
    name: '0247-hos-3170-seo-i18n',
    group: 'required',
    destructive: false,
    contentOnly: true,
    requiresColumns: [
        { table: 'destinations', column: 'seo_i18n' },
        { table: 'posts', column: 'seo_i18n' },
        { table: 'events', column: 'seo_i18n' }
    ]
} as const satisfies SeedMigrationModule['meta'];

/** When the translations were reviewed; stamped on every written pair. */
export const SEO_TRANSLATED_AT = '2026-12-20T00:00:00.000Z';
/** Provider/model recorded in `translation_meta` for every written pair. */
export const SEO_TRANSLATION_PROVENANCE = { provider: 'agent', model: 'claude-opus-5-5' } as const;

const LOCALES: readonly SeoTranslatedLocale[] = ['en', 'pt'];
const KEYS = ['title', 'description'] as const;
type SeoKey = (typeof KEYS)[number];

/** `translation_meta` field name for each SEO key. */
export const SEO_META_FIELD: Readonly<Record<SeoKey, string>> = {
    title: 'seoTitle',
    description: 'seoDescription'
};

/** Reviewed title/description pair of one locale. */
export interface SeoPair {
    readonly title: string;
    readonly description: string;
}

/** One row's reviewed Spanish source and its translations. */
export interface SeoTranslationEntry {
    readonly slug: string;
    readonly es: SeoPair;
    readonly en: SeoPair;
    readonly pt: SeoPair;
}

/** A destination entry also carries its fixture seed key (its id source). */
export interface DestinationSeoTranslationEntry extends SeoTranslationEntry {
    readonly seedKey: string;
}

/** Frozen, reviewable payload shared by the baseline and the live backfill. */
export const seoTranslationPayload = payload as {
    readonly destinations: readonly DestinationSeoTranslationEntry[];
    readonly posts: readonly SeoTranslationEntry[];
    readonly events: readonly SeoTranslationEntry[];
};

function asObject(value: unknown): Readonly<Record<string, unknown>> {
    return value !== null && typeof value === 'object'
        ? (value as Readonly<Record<string, unknown>>)
        : {};
}

function asText(value: unknown): string {
    return typeof value === 'string' ? value : '';
}

/**
 * The `translation_meta` entry recorded for one written pair.
 *
 * @param input.source - Spanish text the translation was written from.
 * @returns AUTOMATIC provenance with the source hash.
 */
export function seoMetaEntry({ source }: { readonly source: string }) {
    return {
        autoTranslated: true,
        translatedAt: SEO_TRANSLATED_AT,
        ...SEO_TRANSLATION_PROVENANCE,
        sourceHash: computeTranslationSourceHash({ text: source }).hash
    };
}

/** Result of planning one row. */
export interface SeoI18nPatch {
    readonly seoI18n: SeoI18n;
    readonly translationMeta: TranslationMeta;
    readonly pairsWritten: number;
}

/**
 * Plans the additive `seo_i18n` write for one row.
 *
 * @param input.seo - Live Spanish `seo` value.
 * @param input.seoI18n - Live `seo_i18n` value.
 * @param input.translationMeta - Live `translation_meta`, preserved entry by entry.
 * @param input.entry - Reviewed Spanish source and its translations.
 * @returns The patch, or `null` when every pair is guarded or already present.
 */
export function buildSeoI18nPatch({
    seo,
    seoI18n,
    translationMeta,
    entry
}: {
    readonly seo: unknown;
    readonly seoI18n: unknown;
    readonly translationMeta: unknown;
    readonly entry: SeoTranslationEntry;
}): SeoI18nPatch | null {
    const liveSpanish = asObject(seo);
    const next: Record<string, Record<string, unknown>> = {};
    for (const [locale, value] of Object.entries(asObject(seoI18n))) {
        next[locale] = { ...asObject(value) };
    }
    const meta: Record<string, Record<string, unknown>> = {};
    for (const [field, locales] of Object.entries(asObject(translationMeta))) {
        meta[field] = { ...asObject(locales) };
    }
    let pairsWritten = 0;

    for (const key of KEYS) {
        const source = entry.es[key];
        // A Spanish source that changed since review makes the translation stale.
        if (asText(liveSpanish[key]) !== source) continue;
        for (const locale of LOCALES) {
            const localeValue = next[locale] ?? {};
            if (asText(localeValue[key]).trim() !== '') continue;
            next[locale] = { ...localeValue, [key]: entry[locale][key] };
            const field = SEO_META_FIELD[key];
            meta[field] = { ...(meta[field] ?? {}), [locale]: seoMetaEntry({ source }) };
            pairsWritten += 1;
        }
    }

    if (pairsWritten === 0) return null;
    return {
        seoI18n: SeoI18nSchema.parse(next),
        translationMeta: TranslationMetaSchema.parse(meta),
        pairsWritten
    };
}

type SeoTable = PgTable & {
    readonly id: PgColumn;
    readonly slug: PgColumn;
    readonly deletedAt: PgColumn;
    readonly seo: PgColumn;
    readonly seoI18n: PgColumn;
    readonly translationMeta: PgColumn;
};

interface RowResult {
    readonly found: boolean;
    readonly pairsWritten: number;
}

/** Applies one row patch; reports a missing row separately from a no-op. */
async function translateRow({
    ctx,
    table: inputTable,
    matchColumn,
    matchValue,
    entry
}: {
    readonly ctx: SeedMigrationCtx;
    readonly table: PgTable;
    readonly matchColumn: 'id' | 'slug';
    readonly matchValue: string;
    readonly entry: SeoTranslationEntry;
}): Promise<RowResult> {
    // TYPE-WORKAROUND: the three tables share these columns; Drizzle's table
    // types do not overlap structurally, so one cast through `unknown`.
    const table = inputTable as unknown as SeoTable;
    const match = table[matchColumn];
    // Lock the row until the runner's transaction commits, so an editor's
    // concurrent change is never overwritten by the read below.
    const rows = await ctx.db
        .select({
            seo: table.seo,
            seoI18n: table.seoI18n,
            translationMeta: table.translationMeta
        })
        .from(table)
        .where(and(eq(match, matchValue), isNull(table.deletedAt)))
        .for('update');
    const row = rows[0] as
        | {
              readonly seo: unknown;
              readonly seoI18n: unknown;
              readonly translationMeta: unknown;
          }
        | undefined;
    if (!row) return { found: false, pairsWritten: 0 };

    const patch = buildSeoI18nPatch({ ...row, entry });
    if (!patch) return { found: true, pairsWritten: 0 };

    const updated = await ctx.db
        .update(table)
        .set({
            seoI18n: patch.seoI18n,
            translationMeta: patch.translationMeta,
            updatedAt: new Date(),
            updatedById: ctx.actor.id
        })
        .where(eq(match, matchValue))
        .returning({ id: table.id });
    return { found: true, pairsWritten: updated.length > 0 ? patch.pairsWritten : 0 };
}

/** Writes the reviewed en/pt SEO overrides, preserving every editorial value. */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const counts = { rowsUpdated: 0, pairsWritten: 0, missingRows: 0 };
    const apply = (result: RowResult) => {
        if (!result.found) counts.missingRows += 1;
        if (result.pairsWritten > 0) counts.rowsUpdated += 1;
        counts.pairsWritten += result.pairsWritten;
    };

    for (const entry of seoTranslationPayload.destinations) {
        apply(
            await translateRow({
                ctx,
                table: destinations,
                matchColumn: 'id',
                matchValue: deterministicFixtureId({ seedKey: `destination:${entry.seedKey}` }),
                entry
            })
        );
    }
    for (const entry of seoTranslationPayload.posts) {
        apply(
            await translateRow({
                ctx,
                table: posts,
                matchColumn: 'slug',
                matchValue: entry.slug,
                entry
            })
        );
    }
    for (const entry of seoTranslationPayload.events) {
        apply(
            await translateRow({
                ctx,
                table: events,
                matchColumn: 'slug',
                matchValue: entry.slug,
                entry
            })
        );
    }

    return {
        summary: `Wrote ${counts.pairsWritten} en/pt SEO pairs on ${counts.rowsUpdated} rows; ${counts.missingRows} rows were absent`,
        counts
    };
}
