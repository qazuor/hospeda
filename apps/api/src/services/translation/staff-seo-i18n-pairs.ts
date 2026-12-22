/**
 * SeoEditor edits of the translated SEO override, merged into the stored
 * `seoI18n` and recorded as MANUAL pairs in the same transaction
 * (HOS-3199, HOS-3201).
 *
 * The admin SeoEditor saves `seoI18n` (`en` / `pt`) through the entity
 * PATCH/PUT of a destination, event or post. {@link updateWithStaffSeoI18n} is
 * the ONLY way those routes write the column. It does three things:
 *
 * 1. **Merge, never replace (HOS-3201 #1).** The body's `seoI18n` is a PATCH of
 *    pairs: a locale or a key the body does not carry keeps its STORED value.
 *    A key set to `''` clears that pair, a locale set to `null` clears both of
 *    its keys, and `seoI18n: null` clears every pair. The SeoEditor sends only
 *    the pairs the editor changed, so a locale the editor never touched cannot
 *    be overwritten with the stale copy the page loaded (an AI batch may have
 *    filled it in the meantime), and cannot be recorded as MANUAL.
 * 2. **MANUAL meta.** Every pair whose merged value differs from the stored one
 *    is recorded as a MANUAL pair in `translationMeta`, through the single
 *    translation writer, with the hash of the Spanish SEO source
 *    (`seo.title` / `seo.description`) — the shape `applyManualOverride`
 *    writes. A MANUAL pair is never refilled by the batch or by "Traducir
 *    ahora", so a deliberately cleared value does not come back.
 * 3. **One transaction (HOS-3201 #2).** The stored row is read under a row lock
 *    (`FOR UPDATE`), the service update and the pair write run in that same
 *    transaction, and a failure anywhere rolls back both. Before HOS-3201 the
 *    meta was written after the update committed: if that write failed the
 *    column stayed saved WITHOUT meta, and a retry diffed to nothing.
 *    The transaction sets `lock_timeout` for its own lock waits, and the
 *    `update` callback is bounded in time: a callback that forgets `ctx` runs
 *    its update on another connection, which waits on this row lock forever,
 *    and that bound turns the hang into an error.
 *
 * Known limit: the services' `_afterUpdate` side effects (cache revalidation,
 * the IndexNow `onEntityChange` notice, fire-and-forget translation) run
 * inside the transaction, before the commit, and still fire if it later rolls
 * back. Neither `withServiceTransaction` nor `BaseCrudService` has an
 * after-commit hook; the revalidation is debounced and the notice coalesced,
 * and the translation only fires for `name` / `summary` / `description`
 * changes, which a SeoEditor body does not carry.
 *
 * A body without `seoI18n` takes the plain path: no transaction, no read.
 *
 * Error contract: auth, permission and body shape are decided by the route
 * factory before the handler runs. A missing row reaches the service update,
 * which answers NOT_FOUND; that and any business-rule error come back as the
 * service's own `ServiceOutput` after the transaction is rolled back.
 *
 * @module services/translation/staff-seo-i18n-pairs
 */

import type { DrizzleClient } from '@repo/db';
import { SEO_TRANSLATED_LOCALES, type SeoI18n, type SeoTranslatedLocale } from '@repo/schemas';
import {
    computeTranslationSourceHash,
    type ServiceContext,
    type ServiceOutput,
    withServiceTransaction
} from '@repo/service-core';
import { eq, sql } from 'drizzle-orm';
import {
    mergeSeoI18nValue,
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

/** Entity types whose admin PATCH/PUT carries a SeoEditor `seoI18n`. */
export type SeoEditorEntityType = Extract<TranslatableEntityType, 'destination' | 'event' | 'post'>;

/** One changed SEO pair. */
export interface ChangedSeoPair {
    readonly field: SeoTranslatableField;
    readonly locale: SeoTranslatedLocale;
    /** The value written (`''` when cleared). */
    readonly value: string;
}

const SEO_FIELDS = Object.keys(SEO_FIELD_KEYS) as readonly SeoTranslatableField[];

/** `lock_timeout` of the SeoEditor transaction (HOS-3201). */
const LOCK_TIMEOUT = '5s';

/**
 * How long the `update` callback may take before the transaction gives up
 * (HOS-3201). `lock_timeout` cannot catch a callback that forgets `ctx`: its
 * `service.update` runs on ANOTHER connection, waits on this transaction's row
 * lock, and the waiting statement is not ours to time out. This transaction is
 * idle meanwhile, so `statement_timeout` does not fire either. Without this
 * bound the request hangs forever (measured).
 */
const UPDATE_JOIN_TIMEOUT_MS = 10_000;

/** Rejects when `promise` takes longer than {@link UPDATE_JOIN_TIMEOUT_MS}. */
async function boundUpdate<T>({ promise }: { readonly promise: Promise<T> }): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(
            () =>
                reject(
                    new Error(
                        `staff-seo-i18n-pairs: the update did not finish in ${UPDATE_JOIN_TIMEOUT_MS}ms; did its service.update receive ctx?`
                    )
                ),
            UPDATE_JOIN_TIMEOUT_MS
        );
    });
    try {
        return await Promise.race([promise, timeout]);
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Lists the SEO pairs whose next value differs from the stored one.
 *
 * @param input.before - `seoI18n` stored before the update.
 * @param input.sent - `seoI18n` about to be stored (`null` clears all).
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

/**
 * Merges a SeoEditor `seoI18n` PATCH into the stored value.
 *
 * - `sent === null` clears everything (returns `null`);
 * - a locale the body does not carry (absent or `undefined`) keeps its stored
 *   keys; a locale set to `null` clears both keys;
 * - inside a carried locale, a key the body does not carry keeps its stored
 *   value; a string (`''` included) replaces it.
 *
 * A pair whose value would not change is left untouched, so a no-op edit does
 * not reshape the column.
 *
 * @param input.stored - `seoI18n` stored before the update (any shape).
 * @param input.sent - The body's `seoI18n`.
 * @returns Object with the merged `seoI18n`.
 */
export function mergeSeoI18nPatch({
    stored,
    sent
}: {
    readonly stored: unknown;
    readonly sent: SeoI18n | null;
}): { readonly seoI18n: SeoI18n | null } {
    if (sent === null) return { seoI18n: null };

    let next = (stored ?? null) as SeoI18n | null;
    for (const locale of SEO_TRANSLATED_LOCALES) {
        const localeSent = sent[locale];
        if (localeSent === undefined) continue;
        for (const field of SEO_FIELDS) {
            const sentValue = localeSent === null ? '' : localeSent[SEO_FIELD_KEYS[field]];
            if (typeof sentValue !== 'string') continue;
            const current = readSeoTranslatedText({ seoI18n: next, field, locale }).text;
            if (sentValue === current) continue;
            next = mergeSeoI18nValue({ current: next, field, locale, value: sentValue }).seoI18n;
        }
    }
    return { seoI18n: next };
}

/** The `data` / `ctx` handed to {@link UpdateWithStaffSeoI18nInput.update}. */
export interface StaffSeoUpdateCall {
    /** The request body, with `seoI18n` replaced by the merged value when present. */
    readonly data: Readonly<Record<string, unknown>>;
    /** The transaction context to pass to `service.update` (`undefined` on the plain path). */
    readonly ctx: ServiceContext | undefined;
}

/** Input of {@link updateWithStaffSeoI18n}. */
export interface UpdateWithStaffSeoI18nInput<TEntity> {
    readonly entityType: SeoEditorEntityType;
    readonly entityId: string;
    /** The validated request body. */
    readonly body: Readonly<Record<string, unknown>>;
    /**
     * Runs the entity service update. MUST forward `ctx` to `service.update`,
     * so the update joins the transaction the pairs are written in.
     */
    readonly update: (call: StaffSeoUpdateCall) => Promise<ServiceOutput<TEntity>>;
}

/** Carries a service error out of the transaction so it rolls back. */
class StaffSeoUpdateRollback extends Error {
    readonly output: unknown;

    constructor({ output }: { readonly output: unknown }) {
        super('staff-seo-i18n-pairs: service update refused, rolling back');
        this.output = output;
    }
}

/**
 * Runs an entity PATCH/PUT that may carry a SeoEditor `seoI18n`: merges it into
 * the stored value, runs the service update, and records the changed pairs as
 * MANUAL, all in one transaction.
 *
 * @param input - Entity type and id, the body and the service update.
 * @returns The service output. On success, `data` carries the post-write
 *   `seoI18n` and `translationMeta`.
 * @throws Whatever the pair write throws (the transaction is rolled back).
 */
export async function updateWithStaffSeoI18n<TEntity>(
    input: UpdateWithStaffSeoI18nInput<TEntity>
): Promise<ServiceOutput<TEntity>> {
    const { entityType, entityId, body, update } = input;
    if (!Object.hasOwn(body, SEO_I18N_COLUMN) || body[SEO_I18N_COLUMN] === undefined) {
        return update({ data: body, ctx: undefined });
    }

    const sent = (body[SEO_I18N_COLUMN] ?? null) as SeoI18n | null;
    const table = getEntityTable(entityType);
    const seoI18nColumn = i18nColumn(table, SEO_I18N_COLUMN);

    try {
        return await withServiceTransaction(async (ctx): Promise<ServiceOutput<TEntity>> => {
            // biome-ignore lint/style/noNonNullAssertion: withServiceTransaction always populates tx (see its JSDoc).
            const tx = ctx.tx!;
            // Bounds every lock wait THIS transaction makes (the row lock below,
            // the writer's re-lock). sql.raw is safe: a constant, never input.
            await tx.execute(sql`SET LOCAL lock_timeout = ${sql.raw(`'${LOCK_TIMEOUT}'`)}`);
            const [stored] = await tx
                .select({ seoI18n: seoI18nColumn })
                .from(table)
                .where(eq(table.id, entityId))
                .for('update');
            const before = (stored as { seoI18n?: unknown } | undefined)?.seoI18n ?? null;
            const { seoI18n: merged } = mergeSeoI18nPatch({ stored: before, sent });

            const result = await boundUpdate({
                promise: update({ data: { ...body, [SEO_I18N_COLUMN]: merged }, ctx })
            });
            if (result.error) throw new StaffSeoUpdateRollback({ output: result });

            const entity = await recordManualPairs({
                entityType,
                entityId,
                before,
                merged,
                updated: result.data,
                tx
            });
            return { data: entity };
        });
    } catch (error) {
        if (error instanceof StaffSeoUpdateRollback) {
            return error.output as ServiceOutput<TEntity>;
        }
        throw error;
    }
}

/**
 * Writes the changed pairs as MANUAL inside `tx` and re-reads `seoI18n` /
 * `translationMeta` to answer with.
 */
async function recordManualPairs<TEntity>({
    entityType,
    entityId,
    before,
    merged,
    updated,
    tx
}: {
    readonly entityType: SeoEditorEntityType;
    readonly entityId: string;
    readonly before: unknown;
    readonly merged: SeoI18n | null;
    readonly updated: TEntity;
    readonly tx: DrizzleClient;
}): Promise<TEntity> {
    const changed = diffSeoI18nPairs({ before, sent: merged });
    if (changed.length === 0) return updated;

    // TYPE-WORKAROUND: entity types have no index signature, and only `seo` is read from the row.
    const row = updated as unknown as Readonly<Record<string, unknown>>;
    const writes: TranslationPairWrite[] = changed.map(({ field, locale, value }) => ({
        field,
        locale,
        value,
        origin: 'manual',
        sourceHash: computeTranslationSourceHash({ text: readSeoSourceText({ row, field }).text })
            .hash
    }));
    await writeTranslationPairs({ entityType, entityId, writes, tx });

    const table = getEntityTable(entityType);
    const [reread] = await tx
        .select({
            seoI18n: i18nColumn(table, SEO_I18N_COLUMN),
            translationMeta: table.translationMeta
        })
        .from(table)
        .where(eq(table.id, entityId))
        .limit(1);
    return reread ? { ...updated, ...reread } : updated;
}
