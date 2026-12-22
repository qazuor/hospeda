/**
 * SeoEditor edits of the translated SEO override recorded as MANUAL pairs
 * (HOS-3199).
 *
 * The admin SeoEditor saves `seoI18n` (`en` / `pt`) through the entity PATCH of
 * a destination, event or post. The service writes the column as sent, but
 * before HOS-3199 nothing recorded WHO wrote it: a hand-typed title showed as
 * "automatic" in the translation section, and a cleared one was refilled by
 * the next batch. This module records every `(field, locale)` the edit changed
 * as a MANUAL pair in `translationMeta`, through the single translation writer,
 * with the hash of the Spanish SEO source (`seo.title` / `seo.description`) —
 * the same shape `applyManualOverride` writes.
 *
 * Only a pair whose sent value differs from the value stored BEFORE the update
 * is written: an unchanged pair is a resend of the other locale or key (the
 * editor sends the whole `seoI18n`), and writing it would flip an AUTOMATIC
 * pair to MANUAL and stop the batch from ever refreshing it.
 *
 * A cleared value (`''`, a missing key, or a `null` `seoI18n`) is written as a
 * MANUAL pair with value `''`. For `SeoSchema` `''` means "no override", so
 * the page falls back to its generated title, and a MANUAL pair is never
 * refilled by the batch or by "Traducir ahora" — an editor who deliberately
 * cleared a value does not see it come back. It is the same outcome as the
 * manual-override route given `''`.
 *
 * The source write and the pair write are two transactions (the service owns
 * the first and the writer opens its own row-locked one); a manual write
 * always wins over a concurrent AI write, and the writer re-checks MANUAL
 * state under its lock.
 *
 * @module services/translation/staff-seo-i18n-pairs
 */

import { getDb } from '@repo/db';
import { SEO_TRANSLATED_LOCALES, type SeoI18n, type SeoTranslatedLocale } from '@repo/schemas';
import { computeTranslationSourceHash } from '@repo/service-core';
import { eq } from 'drizzle-orm';
import {
    readSeoSourceText,
    readSeoTranslatedText,
    SEO_FIELD_KEYS,
    SEO_I18N_COLUMN,
    type SeoTranslatableField
} from './seo-translation-fields.js';
import {
    getEntityTable,
    i18nColumn,
    type TranslatableEntityType
} from './translatable-entities.js';
import { type TranslationPairWrite, writeTranslationPairs } from './translation-pair-writer.js';

/** Entity types whose admin PATCH carries a SeoEditor `seoI18n`. */
export type SeoEditorEntityType = Extract<TranslatableEntityType, 'destination' | 'event' | 'post'>;

/** One changed SEO pair. */
export interface ChangedSeoPair {
    readonly field: SeoTranslatableField;
    readonly locale: SeoTranslatedLocale;
    /** The value sent (`''` when cleared). */
    readonly value: string;
}

const SEO_FIELDS = Object.keys(SEO_FIELD_KEYS) as readonly SeoTranslatableField[];

/**
 * Lists the SEO pairs whose sent value differs from the stored one.
 *
 * @param input.before - `seoI18n` stored before the update.
 * @param input.sent - `seoI18n` the request carried (`null` clears all).
 * @returns The changed pairs, in field then locale order.
 */
export function diffSeoI18nPairs({
    before,
    sent
}: {
    readonly before: unknown;
    readonly sent: SeoI18n | null;
}): readonly ChangedSeoPair[] {
    const changed: ChangedSeoPair[] = [];
    for (const field of SEO_FIELDS) {
        for (const locale of SEO_TRANSLATED_LOCALES) {
            const previous = readSeoTranslatedText({ seoI18n: before, field, locale }).text;
            const value = readSeoTranslatedText({ seoI18n: sent, field, locale }).text;
            if (value !== previous) changed.push({ field, locale, value });
        }
    }
    return changed;
}

/** Input of {@link prepareStaffSeoI18nPairs}. */
export interface PrepareStaffSeoI18nPairsInput {
    readonly entityType: SeoEditorEntityType;
    readonly entityId: string;
    /** The validated request body (only its `seoI18n` key is read). */
    readonly body: Readonly<Record<string, unknown>>;
}

/** What {@link prepareStaffSeoI18nPairs} returns: the post-update step. */
export interface StaffSeoI18nPairs {
    /**
     * Records the changed pairs as MANUAL and refreshes `seoI18n` /
     * `translationMeta` on the entity to answer with.
     *
     * @param input.updated - The entity the service returned.
     * @returns The entity to answer with and the pairs written.
     */
    apply<TEntity>(input: { readonly updated: TEntity }): Promise<{
        readonly entity: TEntity;
        readonly written: readonly ChangedSeoPair[];
    }>;
}

/**
 * Reads the stored `seoI18n` BEFORE the service update, so the pairs the edit
 * changed can be told apart from a resend. Does nothing (no read) when the
 * body carries no `seoI18n`.
 *
 * Call it before `service.update(...)` and call `apply` on the result after a
 * successful update.
 *
 * @param input - Entity type and id, and the request body.
 * @returns The post-update step.
 */
export async function prepareStaffSeoI18nPairs(
    input: PrepareStaffSeoI18nPairsInput
): Promise<StaffSeoI18nPairs> {
    const { entityType, entityId, body } = input;
    if (!Object.hasOwn(body, SEO_I18N_COLUMN) || body[SEO_I18N_COLUMN] === undefined) {
        return { apply: async ({ updated }) => ({ entity: updated, written: [] }) };
    }

    const sent = (body[SEO_I18N_COLUMN] ?? null) as SeoI18n | null;
    const table = getEntityTable(entityType);
    const seoI18nColumn = i18nColumn(table, SEO_I18N_COLUMN);
    const [stored] = await getDb()
        .select({ seoI18n: seoI18nColumn })
        .from(table)
        .where(eq(table.id, entityId))
        .limit(1);
    const before = (stored as { seoI18n?: unknown } | undefined)?.seoI18n ?? null;

    return {
        apply: async ({ updated }) => {
            const changed = diffSeoI18nPairs({ before, sent });
            if (changed.length === 0) return { entity: updated, written: [] };

            // TYPE-WORKAROUND: entity types have no index signature, and only `seo` is read from the row.
            const row = updated as unknown as Readonly<Record<string, unknown>>;
            const writes: TranslationPairWrite[] = changed.map(({ field, locale, value }) => ({
                field,
                locale,
                value,
                origin: 'manual',
                sourceHash: computeTranslationSourceHash({
                    text: readSeoSourceText({ row, field }).text
                }).hash
            }));
            await writeTranslationPairs({ entityType, entityId, writes });

            const [reread] = await getDb()
                .select({ seoI18n: seoI18nColumn, translationMeta: table.translationMeta })
                .from(table)
                .where(eq(table.id, entityId))
                .limit(1);
            return { entity: reread ? { ...updated, ...reread } : updated, written: changed };
        }
    };
}
