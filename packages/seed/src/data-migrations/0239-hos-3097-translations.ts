/**
 * @fileoverview HOS-3097: curated pt-BR and neutral-English translations for
 * destinations with Search Console impressions, their FAQs, cited editorial
 * guides and events with traffic.
 *
 * A locale is written only while it is blank or still mirrors Spanish. An
 * edited translation is preserved, and a field whose Spanish source no longer
 * matches the reviewed source is skipped. Every pair written by this migration
 * is marked AUTOMATIC with agent provenance and the source hash.
 *
 * Owner review (R2) also reworded the Spanish source of some fields (no «pueblo» or
 * «pueblito» describing a locality). Spanish already lives in deployed databases, so
 * each reworded field carries its exact previous text in
 * `data/0239-hos-3097-source-corrections.json`: the live Spanish is replaced only while
 * it still equals that previous text, so an editor's later change is never overwritten.
 * The Spanish SEO overrides get the same treatment in `helpers/hos-3097-seo-corrections.ts`.
 *
 * HOS-3151 (0240) corrected stale facts in two of these sources (the San José summary and
 * the Concordia airport sentence of `como-llegar-costa-del-uruguay`). The payload carries
 * the corrected Spanish, and a field may declare several accepted previous texts, so the
 * rewrite works whether 0240 already ran on the database or runs right after this one.
 *
 * `contentOnly` is required because the real posts/events were introduced by
 * earlier content-only migrations and have no baseline fixture. A fresh database
 * therefore runs this migration after creating them; destination updates then
 * become no-ops because their baseline already carries the same translations.
 */
import { destinationFaqs, destinations, events, posts } from '@repo/db/schemas';
import type { I18nText, TranslationMeta } from '@repo/schemas';
import { I18nTextSchema, TranslationMetaSchema } from '@repo/schemas';
import { computeTranslationSourceHash } from '@repo/service-core';
import { and, eq, isNull } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { deterministicFixtureId } from '../utils/deterministicFixtureId.js';
import sourceCorrectionList from './data/0239-hos-3097-source-corrections.json';
import payload from './data/0239-hos-3097-translations.json';
import { correctDestinationSeo } from './helpers/hos-3097-seo-corrections.js';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity for this non-destructive, required content migration. */
export const meta = {
    name: '0239-hos-3097-translations',
    group: 'required',
    destructive: false,
    contentOnly: true
} as const satisfies SeedMigrationModule['meta'];

const TRANSLATED_AT = '2026-12-19T00:00:00.000Z';
const TARGET_LOCALES = ['pt', 'en'] as const;

type TargetLocale = (typeof TARGET_LOCALES)[number];

interface FaqTranslation {
    readonly index: number;
    readonly question: I18nText;
    readonly answer: I18nText;
}

interface DestinationTranslation {
    readonly seedKey: string;
    readonly slug: string;
    readonly summary: I18nText;
    readonly description: I18nText;
    readonly faqs: readonly FaqTranslation[];
}

interface PostTranslation {
    readonly slug: string;
    readonly title: I18nText;
    readonly summary: I18nText;
    readonly content: I18nText;
}

interface EventTranslation {
    readonly slug: string;
    readonly name: I18nText;
    readonly summary: I18nText;
    readonly description: I18nText;
}

/** Frozen, reviewable translation source shared by the baseline and live backfill. */
export const translationPayload = payload as unknown as {
    readonly destinations: readonly DestinationTranslation[];
    readonly posts: readonly PostTranslation[];
    readonly events: readonly EventTranslation[];
};

/** One reworded Spanish source: an exact text it replaces in live databases. */
export interface SourceCorrection {
    readonly kind: 'destination' | 'post';
    readonly slug: string;
    /** `summary`, `description`, `content`, ... or `faqs[N].question` / `faqs[N].answer`. */
    readonly field: string;
    readonly previousEs: string;
    /**
     * Why the Spanish changed: the owner review (R2, «pueblo» wording) or the HOS-3151
     * stale-fact fixes (0240). A field may list one entry per accepted previous text.
     */
    readonly cause: 'owner-review-r2' | 'hos-3151-stale-facts';
}

/** Frozen list of Spanish sources reworded by the owner review (R2) and HOS-3151. */
export const sourceCorrections = sourceCorrectionList as readonly SourceCorrection[];

const previousSourcesByKey = new Map<string, readonly string[]>();
for (const { kind, slug, field, previousEs } of sourceCorrections) {
    const key = `${kind}:${slug}:${field}`;
    previousSourcesByKey.set(key, [...(previousSourcesByKey.get(key) ?? []), previousEs]);
}

function previousSource({
    kind,
    slug,
    field
}: {
    readonly kind: SourceCorrection['kind'];
    readonly slug: string;
    readonly field: string;
}): readonly string[] | undefined {
    return previousSourcesByKey.get(`${kind}:${slug}:${field}`);
}

interface FieldMapping {
    readonly field: string;
    readonly sourceColumn: string;
    readonly i18nColumn: string;
    readonly value: I18nText;
    /** Reviewed Spanish texts this field replaces while the live source still equals one. */
    readonly previousSource?: readonly string[];
}

interface CurrentField extends FieldMapping {
    readonly currentSource: unknown;
    readonly currentI18n: unknown;
}

interface TranslationPatch {
    readonly columns: Readonly<Record<string, I18nText | string>>;
    readonly translationMeta: TranslationMeta;
    readonly pairsWritten: number;
    readonly sourcesCorrected: number;
}

type TranslationTable = PgTable & {
    readonly id: PgColumn;
    readonly deletedAt: PgColumn;
};

function asTable(table: PgTable): TranslationTable {
    return table as unknown as TranslationTable;
}

function column(table: TranslationTable, name: string): PgColumn {
    return (table as unknown as Readonly<Record<string, PgColumn>>)[name] as PgColumn;
}

function asObject(value: unknown): Readonly<Record<string, unknown>> {
    return value !== null && typeof value === 'object'
        ? (value as Readonly<Record<string, unknown>>)
        : {};
}

function asText(value: unknown): string {
    return typeof value === 'string' ? value : '';
}

function cloneMeta(value: unknown): TranslationMeta {
    return Object.fromEntries(
        Object.entries(asObject(value)).map(([field, locales]) => [field, { ...asObject(locales) }])
    ) as TranslationMeta;
}

/**
 * Builds an additive patch without overwriting an edited source or translation.
 *
 * A Spanish source is rewritten only when the field declares `previousSource` and the
 * live source still equals one of those texts exactly. Any other Spanish (an editor's change) skips the
 * field entirely, as for fields without a correction.
 *
 * @param input.fields - Current database values and their reviewed translations.
 * @param input.currentMeta - Existing provenance, preserved pair by pair.
 * @returns New columns, merged metadata, pairs to write and Spanish sources corrected.
 */
export function buildTranslationPatch({
    fields,
    currentMeta
}: {
    readonly fields: readonly CurrentField[];
    readonly currentMeta: unknown;
}): TranslationPatch {
    const columns: Record<string, I18nText | string> = {};
    const translationMeta = cloneMeta(currentMeta);
    let pairsWritten = 0;
    let sourcesCorrected = 0;

    for (const field of fields) {
        const source = asText(field.currentSource);
        const correctsSource =
            field.previousSource?.includes(source) === true && source !== field.value.es;
        if (!source || (source !== field.value.es && !correctsSource)) continue;
        const current = asObject(field.currentI18n);
        const next: I18nText = {
            es: field.value.es,
            en: asText(current.en),
            pt: asText(current.pt)
        };
        const writtenMeta: Partial<Record<TargetLocale, TranslationMeta[string][string]>> = {};

        for (const locale of TARGET_LOCALES) {
            const existing = asText(current[locale]);
            const mayFill =
                existing.trim() === '' || existing === source || existing === field.value.es;
            if (!mayFill || existing === field.value[locale]) continue;
            next[locale] = field.value[locale];
            writtenMeta[locale] = {
                autoTranslated: true,
                translatedAt: TRANSLATED_AT,
                provider: 'agent',
                model: 'kimi-k3.1-pro',
                sourceHash: computeTranslationSourceHash({ text: field.value.es }).hash
            };
            pairsWritten += 1;
        }

        if (correctsSource) {
            columns[field.sourceColumn] = field.value.es;
            columns[field.i18nColumn] = I18nTextSchema.parse(next);
            sourcesCorrected += 1;
        }
        if (Object.keys(writtenMeta).length === 0) continue;
        columns[field.i18nColumn] = I18nTextSchema.parse(next);
        translationMeta[field.field] = {
            ...(translationMeta[field.field] ?? {}),
            ...writtenMeta
        };
    }

    return {
        columns,
        translationMeta: TranslationMetaSchema.parse(translationMeta),
        pairsWritten,
        sourcesCorrected
    };
}

interface TranslateRowResult {
    readonly found: boolean;
    readonly updated: boolean;
    readonly pairsWritten: number;
    readonly sourcesCorrected: number;
}

/** Applies one row patch and reports missing rows separately from idempotent no-ops. */
async function translateRow({
    ctx,
    table: inputTable,
    matchColumn,
    matchValue,
    fields,
    includeMetadata
}: {
    readonly ctx: SeedMigrationCtx;
    readonly table: PgTable;
    readonly matchColumn: 'id' | 'slug';
    readonly matchValue: string;
    readonly fields: readonly FieldMapping[];
    readonly includeMetadata: boolean;
}): Promise<TranslateRowResult> {
    const table = asTable(inputTable);
    const match = column(table, matchColumn);
    const selection: Record<string, PgColumn> = {};
    for (const field of fields) {
        selection[field.sourceColumn] = column(table, field.sourceColumn);
        selection[field.i18nColumn] = column(table, field.i18nColumn);
    }
    if (includeMetadata) selection.translationMeta = column(table, 'translationMeta');

    // Lock the unique id/slug row until the runner's transaction commits. Without
    // this lock an editor could change or soft-delete the row after our read and
    // the update below would overwrite that newer editorial state.
    const rows = await ctx.db
        .select(selection)
        .from(table)
        .where(and(eq(match, matchValue), isNull(table.deletedAt)))
        .for('update');
    const row = rows[0] as unknown as Readonly<Record<string, unknown>> | undefined;
    if (!row) return { found: false, updated: false, pairsWritten: 0, sourcesCorrected: 0 };

    const patch = buildTranslationPatch({
        currentMeta: row.translationMeta,
        fields: fields.map((field) => ({
            ...field,
            currentSource: row[field.sourceColumn],
            currentI18n: row[field.i18nColumn]
        }))
    });
    if (patch.pairsWritten === 0 && patch.sourcesCorrected === 0) {
        return { found: true, updated: false, pairsWritten: 0, sourcesCorrected: 0 };
    }

    const updated = await ctx.db
        .update(table)
        .set({
            ...patch.columns,
            ...(includeMetadata ? { translationMeta: patch.translationMeta } : {}),
            updatedAt: new Date(),
            updatedById: ctx.actor.id
        })
        .where(eq(match, matchValue))
        .returning({ id: table.id });
    return {
        found: true,
        updated: updated.length > 0,
        pairsWritten: patch.pairsWritten,
        sourcesCorrected: patch.sourcesCorrected
    };
}

function destinationFields(item: DestinationTranslation): readonly FieldMapping[] {
    return [
        {
            field: 'summary',
            sourceColumn: 'summary',
            i18nColumn: 'summaryI18n',
            value: item.summary,
            previousSource: previousSource({
                kind: 'destination',
                slug: item.slug,
                field: 'summary'
            })
        },
        {
            field: 'description',
            sourceColumn: 'description',
            i18nColumn: 'descriptionI18n',
            value: item.description,
            previousSource: previousSource({
                kind: 'destination',
                slug: item.slug,
                field: 'description'
            })
        }
    ];
}

/** Applies the frozen payload to live rows, preserving all editorial overrides. */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const counts = {
        contentRowsUpdated: 0,
        destinationFaqsUpdated: 0,
        pairsWritten: 0,
        sourcesCorrected: 0,
        missingRows: 0
    };
    const apply = async (result: TranslateRowResult) => {
        if (!result.found) counts.missingRows += 1;
        if (result.updated) counts.contentRowsUpdated += 1;
        counts.pairsWritten += result.updated ? result.pairsWritten : 0;
        counts.sourcesCorrected += result.updated ? result.sourcesCorrected : 0;
    };

    for (const item of translationPayload.destinations) {
        const id = deterministicFixtureId({ seedKey: `destination:${item.seedKey}` });
        await apply(
            await translateRow({
                ctx,
                table: destinations,
                matchColumn: 'id',
                matchValue: id,
                fields: destinationFields(item),
                includeMetadata: true
            })
        );
        for (const faq of item.faqs) {
            const result = await translateRow({
                ctx,
                table: destinationFaqs,
                matchColumn: 'id',
                matchValue: deterministicFixtureId({
                    seedKey: `destinationFaq:${item.seedKey}:${faq.index}`
                }),
                fields: (['question', 'answer'] as const).map((field) => ({
                    field,
                    sourceColumn: field,
                    i18nColumn: `${field}I18n`,
                    value: faq[field],
                    previousSource: previousSource({
                        kind: 'destination',
                        slug: item.slug,
                        field: `faqs[${faq.index}].${field}`
                    })
                })),
                includeMetadata: false
            });
            const before = counts.contentRowsUpdated;
            await apply(result);
            if (counts.contentRowsUpdated > before) {
                counts.contentRowsUpdated -= 1;
                counts.destinationFaqsUpdated += 1;
            }
        }
    }

    for (const item of translationPayload.posts) {
        await apply(
            await translateRow({
                ctx,
                table: posts,
                matchColumn: 'slug',
                matchValue: item.slug,
                fields: (['title', 'summary', 'content'] as const).map((field) => ({
                    field,
                    sourceColumn: field,
                    i18nColumn: `${field}I18n`,
                    value: item[field],
                    previousSource: previousSource({ kind: 'post', slug: item.slug, field })
                })),
                includeMetadata: true
            })
        );
    }

    for (const item of translationPayload.events) {
        await apply(
            await translateRow({
                ctx,
                table: events,
                matchColumn: 'slug',
                matchValue: item.slug,
                fields: [
                    {
                        field: 'name',
                        sourceColumn: 'name',
                        i18nColumn: 'nameI18n',
                        value: item.name
                    },
                    {
                        field: 'summary',
                        sourceColumn: 'summary',
                        i18nColumn: 'summaryI18n',
                        value: item.summary
                    },
                    {
                        field: 'description',
                        sourceColumn: 'description',
                        i18nColumn: 'descriptionI18n',
                        value: item.description
                    }
                ],
                includeMetadata: true
            })
        );
    }

    const seo = await correctDestinationSeo(ctx);

    return {
        summary: `Translated ${counts.contentRowsUpdated} content rows and ${counts.destinationFaqsUpdated} destination FAQs (${counts.pairsWritten} locale pairs, ${counts.sourcesCorrected} Spanish sources corrected, ${seo.seoKeysCorrected} SEO keys corrected); ${counts.missingRows} rows were absent`,
        counts: { ...counts, ...seo }
    };
}
