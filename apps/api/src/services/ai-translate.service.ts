/**
 * AI Content Translation Service (SPEC-212).
 *
 * Orchestrates AI translation for content entities (accommodation, destination,
 * event, post, pointOfInterest). Uses the existing AI engine with feature='translate'.
 *
 * Design:
 * - Single-entity translate: translates one entity's fields to target locales.
 * - Batch translate: iterates entities with concurrency control.
 * - No streaming — uses generateText (complete response).
 * - Retry: 1 automatic retry on transient errors, then skip + log.
 * - Fallback: if target locale translation fails, keep Spanish value.
 *
 * @module services/ai-translate
 */

import { AiModerationBlockedError } from '@repo/ai-core';
import { getDb } from '@repo/db';
import type { AiFeature, I18nText, TranslationMeta } from '@repo/schemas';
import { computeTranslationSourceHash } from '@repo/service-core';
import { and, eq, gt, isNull } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { apiLogger } from '../utils/logger.js';
import { createConfiguredAiService } from './ai-service.factory.js';
import { readSourceText } from './translation/read-source-text.js';
import {
    isSeoTranslatableField,
    isSeoTranslatedLocale,
    readSeoTranslatedText,
    SEO_I18N_COLUMN,
    translateSeoFieldWithLengthCheck,
    validateManualSeoValue,
    validateSeoTranslation
} from './translation/seo-translation-fields.js';
import {
    type ContentLocale,
    ENTITY_FIELDS,
    getEntityTable,
    I18N_COLUMN_MAP,
    i18nColumn,
    type TranslatableEntityType
} from './translation/translatable-entities.js';
import { shouldTranslatePair } from './translation/translation-pair-refresh.js';
import {
    type TranslationPairWrite,
    type WriteTranslationPairsResult,
    writeTranslationPairs
} from './translation/translation-pair-writer.js';
import { meterTranslationSpend } from './translation/translation-spend-metering.js';

export type { ContentLocale, TranslatableEntityType };

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** All content locales, used to derive target locales from a source locale. */
const CONTENT_LOCALES: readonly ContentLocale[] = ['es', 'en', 'pt'] as const;

/** Human-readable language names for prompt construction. */
const LOCALE_NAMES: Record<ContentLocale, string> = {
    es: 'Spanish',
    en: 'English',
    pt: 'Portuguese'
};

/**
 * Default target locales for the batch path (Spanish is the implicit source).
 * The single-entity path derives targets from the caller's source locale.
 */
const TARGET_LOCALES = ['en', 'pt'] as const;

/** Delay between concurrency batches to stay under provider rate limits. */
const BATCH_DELAY_MS = 500;

const FEATURE: AiFeature = 'translate';

// ---------------------------------------------------------------------------
// Input / Output types
// ---------------------------------------------------------------------------

export interface TranslateEntityInput {
    /** Owner editor jobs must stop before processing pairs when not configured. */
    readonly requireEditorAvailability?: boolean;
    entityType: TranslatableEntityType;
    entityId: string;
    /** Source field values, expressed in {@link sourceLocale}. */
    fields: Record<string, string>;
    /** Locale the source `fields` are written in. Defaults to `'es'`. */
    sourceLocale?: ContentLocale;
    /**
     * Locales to translate into. Defaults to every content locale except
     * {@link sourceLocale} (the source is never translated into itself).
     */
    targetLocales?: ContentLocale[];
    /**
     * When `true`, skip any (field, locale) pair that already has a non-empty
     * value, or that is MANUAL in `translationMeta` even when empty (HOS-2658
     * AC-9/AC-31: an owner's or staff's manual value is never re-translated, so
     * it is skipped BEFORE any provider call) — translate only the missing
     * locales. Requires a DB read, so it is `false` by default (the batch / auto
     * paths manage idempotency themselves).
     */
    onlyMissing?: boolean;
    /**
     * With {@link onlyMissing}, also treat a STALE machine pair as missing
     * (HOS-3199): `autoTranslated: true` with a `sourceHash` that differs from
     * the hash of the current source value in {@link fields}, or with no
     * `sourceHash` at all (written before HOS-2658, HOS-3202). MANUAL pairs and
     * filled pairs without meta are still never touched. Only the admin batch
     * sets it; the single-entity routes keep filling gaps only.
     */
    refreshStale?: boolean;
    /**
     * `"field:locale"` pairs never sent to the provider (HOS-2658). The metered
     * runner fills it with the MANUAL pairs so no paid call is made for a
     * translation the writer would throw away.
     */
    skipPairs?: ReadonlySet<string>;
}

export interface TranslateResult {
    fieldType: string;
    /** Target locale this result was produced for (never the source locale). */
    locale: ContentLocale;
    translatedText: string;
    success: boolean;
    error?: string;
}

export interface TranslateEntityResult {
    entityId: string;
    translations: TranslateResult[];
    totalTokens: number;
    /**
     * Input tokens summed across every provider call this translation made
     * (one per field × target locale). Split out from {@link totalTokens}
     * because `ai_usage` prices input and output tokens at different rates —
     * see HOS-328.
     */
    promptTokens: number;
    /** Output tokens summed across every provider call. See {@link promptTokens}. */
    completionTokens: number;
    provider: string;
    model: string;
    /**
     * Spend of provider calls that answered (and were billed) but whose output
     * was rejected afterwards, e.g. a URL placeholder that did not round-trip
     * (HOS-2658 AC-19). Kept apart from the success totals above so callers
     * that bill only delivered translations keep their behaviour; absent when
     * no such call happened.
     */
    failedSpend?: {
        promptTokens: number;
        completionTokens: number;
        provider: string;
        model: string;
    };
}

export interface BatchTranslateInput {
    entityType: TranslatableEntityType;
    /** Staff user the batch's provider spend is metered to (HOS-3213). */
    userId: string;
    cursor?: string;
    batchSize?: number;
    concurrency?: number;
}

export interface BatchTranslateResult {
    translated: number;
    /** Entities skipped because every target locale was already translated. */
    skipped: number;
    failed: number;
    nextCursor?: string;
    errors: Array<{ entityId: string; error: string }>;
}

// ---------------------------------------------------------------------------
// Translation helpers
// ---------------------------------------------------------------------------

/**
 * Fields whose value is a proper name rather than translatable prose (HOS-789).
 *
 * `name` is the commercial name an accommodation, destination, or event trades
 * under — what a guest searches for and what is painted on the sign. `title`
 * (posts) is deliberately NOT here: a blog headline is prose and must be
 * translated.
 *
 * Before HOS-789 the user prompt never said which field it was translating, so
 * the model had nothing to distinguish "Cheroga Casa Quinta" from a sentence.
 * It translated the name into English ("Cheroga Country House") and left the
 * Portuguese one alone — same field, same call, opposite outcomes.
 */
const PROPER_NAME_FIELDS: ReadonlySet<string> = new Set(['name']);

/**
 * Builds the user prompt for translating a single field from a source locale to
 * a target locale.
 *
 * `fieldType` is what lets the model tell a proper name from prose — the system
 * prompt forbids translating proper nouns, but only this turn says whether the
 * text in front of it IS one.
 *
 * Exported so the AI model sweep (HOS-2217,
 * `scripts/ai-sweep/render-sweep-tasks.ts`) renders the exact user turn
 * production sends instead of re-implementing it.
 *
 * @param fieldValue - Source text, already passed through {@link protectUrls}.
 * @param sourceLocale - Locale the source text is written in.
 * @param targetLocale - Locale to translate into.
 * @param fieldType - Field name (`name` is treated as a proper name).
 * @param extraInstruction - Optional constraint placed before the text, e.g.
 *   the SEO length bounds of a retry (HOS-3189).
 * @returns The user turn sent to the `translate` feature.
 */
export function buildTranslationPrompt(
    fieldValue: string,
    sourceLocale: ContentLocale,
    targetLocale: ContentLocale,
    fieldType: string,
    extraInstruction?: string
): string {
    const base = `Translate the following ${LOCALE_NAMES[sourceLocale]} text to ${LOCALE_NAMES[targetLocale]}:`;
    const instruction = extraInstruction ? `${base}\n\n${extraInstruction}` : base;

    if (PROPER_NAME_FIELDS.has(fieldType)) {
        return `${instruction}\n\nThis text is the "${fieldType}" field — the proper name the listing trades under, not prose. Reproduce it EXACTLY as written, character for character, including every descriptive word inside it. Do not translate it, adapt it, reorder it, or expand it. Returning it completely unchanged is the expected outcome.\n\n${fieldValue}`;
    }

    return `${instruction}\n\n${fieldValue}`;
}

// ---------------------------------------------------------------------------
// URL protection (HOS-1030)
//
// The translation model routinely "translates" the PATH segment of a URL,
// because out of context a path like `/pagina` reads as an ordinary Spanish
// word to translate — measured: `[link](https://ejemplo.test/pagina)` came
// back with the visible link text untouched but the URL itself rewritten to
// `https://ejemplo.test/page` in English. The direct cost is a 404: a host
// publishes `misitio.com/reservas` and the English ficha links to
// `misitio.com/bookings`, a path that does not exist on their server.
//
// Defense: before a field ever reaches the model, every URL in it — inside
// a markdown link (`[text](url)`) or standalone in prose — is swapped for an
// opaque placeholder token, so there is nothing in the destination for the
// model to translate. The placeholder is swapped back for the real URL
// after the response returns, verified against an EXACT count first — see
// `translateField` below for what happens when that verification fails.
// ---------------------------------------------------------------------------

/**
 * Wraps a URL index in a placeholder token that shields it from the
 * translation model.
 *
 * The triple-curly-brace, `ALL_CAPS_WITH_UNDERSCORES` shape is deliberate:
 * curly-brace interpolation (`{{var}}`) is the dominant "do not translate
 * this" convention across mainstream localization pipelines (i18next,
 * react-intl, ICU MessageFormat) — it is the token shape an LLM has seen
 * treated as opaque most often in training, so it is the least likely to be
 * quietly re-worded, re-cased, or have its punctuation "corrected". None of
 * its characters (`{`, `}`, digits, `_`, uppercase letters) ever appear
 * inside a real URL, so restoring it can never collide with URL content; and
 * none of them are markdown-significant (`(`, `)`, `[`, `]`), so the token
 * drops safely into the URL slot of a markdown link without disturbing the
 * surrounding link syntax.
 */
function urlPlaceholder(index: number): string {
    return `{{{HOSPEDA_URL_${index}}}}`;
}

/**
 * Reads a URL starting at `text[start]`, honoring balanced parentheses and
 * stopping at the first UNMATCHED `)`. This one rule handles two cases at
 * once: a Wikipedia-style URL containing its own parens
 * (`.../Foo_(bar)`) survives intact, while a markdown link's closing paren
 * (`[text](url)`) still correctly ends the URL instead of being swallowed
 * into it.
 *
 * Also stops at whitespace or `< > " '`, none of which are ever part of a
 * real, unencoded URL.
 *
 * @returns The raw URL text and the index immediately after it — for a URL
 *   that stopped on an unmatched `)`, `end` points AT that `)`.
 */
function readUrlBalanced(text: string, start: number): { value: string; end: number } {
    let i = start;
    let depth = 0;
    while (i < text.length) {
        const ch = text.charAt(i);
        if (ch === '(') {
            depth++;
        } else if (ch === ')') {
            if (depth === 0) break;
            depth--;
        } else if (/[\s<>"']/.test(ch)) {
            break;
        }
        i++;
    }
    return { value: text.slice(start, i), end: i };
}

/**
 * Replaces the URL inside every markdown link (`[text](url)`) with a
 * placeholder, leaving the link text itself untouched so the model still
 * translates it.
 *
 * Link text is assumed not to contain nested `[`/`]`, the same assumption
 * `RICH_DESCRIPTION_PATTERNS`'s markdown-link pattern makes
 * (`apps/api/src/lib/content-detection.ts`). A malformed/unterminated link
 * (no matching `)`, or whitespace inside the URL) is left exactly as found —
 * it falls through to {@link protectBareUrls}, which still protects the
 * `http(s)://` inside it as a standalone URL.
 */
function protectMarkdownLinkUrls(text: string, urls: string[]): string {
    const linkOpenRegex = /\[[^\]]*\]\(/g;
    let result = '';
    let cursor = 0;
    let match = linkOpenRegex.exec(text);
    while (match !== null) {
        const urlStart = match.index + match[0].length;
        const { value, end } = readUrlBalanced(text, urlStart);
        const closesProperly = text.charAt(end) === ')';
        if (value && closesProperly) {
            result += text.slice(cursor, urlStart);
            result += urlPlaceholder(urls.length);
            urls.push(value);
            cursor = end;
            linkOpenRegex.lastIndex = end;
        }
        match = linkOpenRegex.exec(text);
    }
    result += text.slice(cursor);
    return result;
}

/**
 * Replaces every standalone (non-markdown-link) `http(s)://` URL in `text`
 * with a placeholder. Run AFTER {@link protectMarkdownLinkUrls} so a
 * markdown link's URL — already swapped for a placeholder — is never
 * re-matched here.
 *
 * Trailing sentence punctuation (`. , ; : ! ?`) immediately after the URL is
 * trimmed off and left in the surrounding prose, mirroring the exact
 * trailing-punctuation problem `VIDEO_EMBED_PATTERNS` already solves for
 * video URLs (`apps/api/src/lib/content-detection.ts`) — without this,
 * `"https://x.com/pagina."` would pull the sentence's closing period into
 * the protected span.
 */
function protectBareUrls(text: string, urls: string[]): string {
    const urlStartRegex = /\bhttps?:\/\//g;
    let result = '';
    let cursor = 0;
    let match = urlStartRegex.exec(text);
    while (match !== null) {
        const start = match.index;
        if (start >= cursor) {
            const { end } = readUrlBalanced(text, start);
            let trimmedEnd = end;
            while (trimmedEnd > start && /[.,;:!?]/.test(text.charAt(trimmedEnd - 1))) {
                trimmedEnd--;
            }
            result += text.slice(cursor, start);
            result += urlPlaceholder(urls.length);
            urls.push(text.slice(start, trimmedEnd));
            cursor = trimmedEnd;
            urlStartRegex.lastIndex = trimmedEnd;
        }
        match = urlStartRegex.exec(text);
    }
    result += text.slice(cursor);
    return result;
}

/**
 * Replaces every URL in `text` — inside a markdown link or standalone —
 * with an opaque placeholder, returning the placeholder-substituted text and
 * the list of URLs it removed, indexed to match {@link urlPlaceholder}.
 *
 * Exported for the AI model sweep (HOS-2217), which must shield URLs exactly
 * as {@link translateField} does before rendering the user turn.
 *
 * @param text - Source field text.
 * @returns `{ protectedText, urls }`.
 */
export function protectUrls(text: string): { protectedText: string; urls: string[] } {
    const urls: string[] = [];
    const withMarkdownProtected = protectMarkdownLinkUrls(text, urls);
    const protectedText = protectBareUrls(withMarkdownProtected, urls);
    return { protectedText, urls };
}

/**
 * Restores every {@link urlPlaceholder} token in `text` back to its
 * original URL.
 *
 * Verifies an EXACT match first: every index in `[0, urls.length)` must
 * appear in `text` exactly once, with no extra, duplicate, or out-of-range
 * placeholder, before anything is substituted. Restitution is all-or-
 * nothing on purpose — {@link translateField} treats any mismatch as a hard
 * failure rather than persisting a partially-restored (or, worse, a
 * raw-placeholder-leaking) translation. See the HOS-1030 note above.
 */
function restoreUrls(text: string, urls: string[]): { restored: string; ok: boolean } {
    const counts = new Array<number>(urls.length).fill(0);
    let sawInvalid = false;
    const placeholderRegex = /\{\{\{HOSPEDA_URL_(\d+)\}\}\}/g;
    let match = placeholderRegex.exec(text);
    while (match !== null) {
        const raw = match[1];
        const index = raw === undefined ? Number.NaN : Number(raw);
        if (Number.isInteger(index) && index >= 0 && index < counts.length) {
            counts[index] = (counts[index] ?? 0) + 1;
        } else {
            sawInvalid = true;
        }
        match = placeholderRegex.exec(text);
    }
    const ok = !sawInvalid && counts.every((count) => count === 1);
    if (!ok) {
        return { restored: text, ok: false };
    }

    let restored = text;
    for (let index = 0; index < urls.length; index++) {
        const url = urls[index];
        if (url !== undefined) {
            restored = restored.split(urlPlaceholder(index)).join(url);
        }
    }
    return { restored, ok: true };
}

/**
 * A provider call that answered — and was therefore billed — but whose output
 * could not be used (HOS-2658 AC-19). Carries the call's usage so the spend can
 * be metered as `error` instead of being dropped.
 */
class PaidTranslationOutputError extends Error {
    readonly usage: { promptTokens: number; completionTokens: number };
    readonly provider: string;
    readonly model: string;

    constructor({
        message,
        usage,
        provider,
        model
    }: {
        readonly message: string;
        readonly usage: { promptTokens: number; completionTokens: number };
        readonly provider: string;
        readonly model: string;
    }) {
        super(message);
        this.name = 'PaidTranslationOutputError';
        this.usage = usage;
        this.provider = provider;
        this.model = model;
    }
}

/**
 * Translates a single text field to a target locale using the AI engine.
 * Returns the translated text or the original on failure.
 */
async function translateField(
    aiService: Awaited<ReturnType<typeof createConfiguredAiService>>,
    fieldValue: string,
    sourceLocale: ContentLocale,
    targetLocale: ContentLocale,
    fieldType: string,
    extraInstruction?: string
): Promise<{
    text: string;
    usage: { promptTokens: number; completionTokens: number; totalTokens: number };
    provider: string;
    model: string;
}> {
    // HOS-1030: shield every URL in the source text before it ever reaches
    // the model — see the "URL protection" section above.
    const { protectedText, urls } = protectUrls(fieldValue);
    const prompt = buildTranslationPrompt(
        protectedText,
        sourceLocale,
        targetLocale,
        fieldType,
        extraInstruction
    );

    const result = await aiService.generateText({
        feature: FEATURE,
        prompt,
        locale: targetLocale
    });

    const { restored, ok } = restoreUrls(result.text, urls);
    if (!ok) {
        // A placeholder was dropped, duplicated, or corrupted in the model's
        // response — restoring it would either leak a raw
        // `{{{HOSPEDA_URL_n}}}` token onto the public site or silently swap
        // in the wrong URL. Neither is acceptable, so this throws and lets
        // `translateFieldWithRetry`'s catch block treat it as an ordinary
        // translation failure: logged, and the source-locale value is kept
        // untouched instead of persisting anything corrupted.
        throw new PaidTranslationOutputError({
            message: `ai-translate: URL placeholder mismatch translating field "${fieldType}" to ${targetLocale} — expected ${urls.length} URL(s) to round-trip intact, refusing to persist a corrupted translation`,
            usage: {
                promptTokens: result.usage.promptTokens,
                completionTokens: result.usage.completionTokens
            },
            provider: result.provider,
            model: result.model
        });
    }

    return {
        text: restored,
        usage: result.usage,
        provider: result.provider,
        model: result.model
    };
}

/** Per-field translation outcome, carrying usage/provider/model for metering. */
interface FieldTranslationOutcome {
    result: TranslateResult;
    totalTokens: number;
    /** Input tokens for this single provider call (HOS-328). */
    promptTokens: number;
    /** Output tokens for this single provider call (HOS-328). */
    completionTokens: number;
    provider: string | null;
    model: string | null;
    /** Usage of a call that was billed but whose output was rejected (AC-19). */
    paidFailure?: {
        promptTokens: number;
        completionTokens: number;
        provider: string;
        model: string;
    };
}

/**
 * The spend of a failed call that the provider already charged for (HOS-2658
 * AC-19): an answer refused after `generateText` returned
 * ({@link PaidTranslationOutputError}), or a generation whose OUTPUT the engine's
 * moderation blocked (`AiModerationBlockedError` carrying `spend`). An input
 * moderation block never reached the provider and yields nothing.
 *
 * @param error - The error the translation call threw.
 * @returns `{ paidFailure }` when the call was paid, otherwise `{}`.
 */
function resolvePaidFailure(error: unknown): Pick<FieldTranslationOutcome, 'paidFailure'> {
    if (error instanceof PaidTranslationOutputError) {
        return {
            paidFailure: {
                promptTokens: error.usage.promptTokens,
                completionTokens: error.usage.completionTokens,
                provider: error.provider,
                model: error.model
            }
        };
    }
    if (error instanceof AiModerationBlockedError && error.direction === 'output' && error.spend) {
        return {
            paidFailure: {
                promptTokens: error.spend.usage.promptTokens,
                completionTokens: error.spend.usage.completionTokens,
                provider: error.spend.provider,
                model: error.spend.model
            }
        };
    }
    return {};
}

/**
 * Translates a single field with retry logic.
 * On failure, returns the original Spanish text and null usage metadata.
 */
async function translateFieldWithRetry(
    aiService: Awaited<ReturnType<typeof createConfiguredAiService>>,
    fieldValue: string,
    sourceLocale: ContentLocale,
    targetLocale: ContentLocale,
    fieldType: string,
    entityId: string,
    extraInstruction?: string
): Promise<FieldTranslationOutcome> {
    try {
        const result = await translateField(
            aiService,
            fieldValue,
            sourceLocale,
            targetLocale,
            fieldType,
            extraInstruction
        );
        return {
            result: {
                fieldType,
                locale: targetLocale,
                translatedText: result.text,
                success: true
            },
            totalTokens: result.usage.totalTokens,
            promptTokens: result.usage.promptTokens,
            completionTokens: result.usage.completionTokens,
            provider: result.provider,
            model: result.model
        };
    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        apiLogger.warn(
            { entityId, fieldType, targetLocale, error: errorMessage },
            'ai-translate: translation failed for field, keeping Spanish value'
        );
        return {
            result: {
                fieldType,
                locale: targetLocale,
                translatedText: fieldValue,
                success: false,
                error: errorMessage
            },
            totalTokens: 0,
            promptTokens: 0,
            completionTokens: 0,
            provider: null,
            model: null,
            ...resolvePaidFailure(error)
        };
    }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Translates a single content entity's text fields to target locales.
 *
 * @param input - Entity type, ID, field values, and optional target locales.
 * @returns Translation results with usage metadata.
 */
export async function translateEntity(input: TranslateEntityInput): Promise<TranslateEntityResult> {
    const {
        entityType,
        entityId,
        fields,
        sourceLocale = 'es',
        onlyMissing = false,
        refreshStale = false
    } = input;
    const targetLocales =
        input.targetLocales ?? CONTENT_LOCALES.filter((locale) => locale !== sourceLocale);

    // When asked to translate only the gaps, read the existing i18n values so we
    // can skip (field, locale) pairs that are already populated.
    const existing = onlyMissing ? await loadExistingTranslations(entityType, entityId) : null;

    const aiService = await createConfiguredAiService(
        input.requireEditorAvailability ? { requireEditorFeature: 'translate' } : undefined
    );
    const translations: TranslateResult[] = [];
    let totalTokens = 0;
    let promptTokens = 0;
    let completionTokens = 0;
    let provider = '';
    let model = '';
    let failedSpend: TranslateEntityResult['failedSpend'];

    for (const [fieldType, fieldValue] of Object.entries(fields)) {
        if (!fieldValue || fieldValue.trim().length === 0) {
            continue;
        }
        const currentSourceHash = existing
            ? computeTranslationSourceHash({ text: fieldValue }).hash
            : '';

        for (const locale of targetLocales) {
            // Never translate the source into itself.
            if (locale === sourceLocale) {
                continue;
            }
            // HOS-3189: an SEO override is translated only FROM Spanish (`seo`)
            // and only INTO `seoI18n.{en,pt}`.
            if (
                isSeoTranslatableField(fieldType) &&
                (sourceLocale !== 'es' || !isSeoTranslatedLocale(locale))
            ) {
                continue;
            }
            // When translating only the gaps, skip filled pairs (a whitespace-only
            // value is not "filled") and MANUAL pairs, empty ones included
            // (AC-31). With `refreshStale` a stale machine pair is a gap too
            // (HOS-3199).
            if (
                existing &&
                !shouldTranslatePair({
                    value: existing.values[fieldType]?.[locale],
                    pairMeta: existing.meta?.[fieldType]?.[locale],
                    currentSourceHash,
                    refreshStale
                })
            ) {
                continue;
            }
            // Skip pairs the caller excluded (MANUAL pairs) before any provider call.
            if (input.skipPairs?.has(`${fieldType}:${locale}`)) {
                continue;
            }

            const outcome = isSeoTranslatableField(fieldType)
                ? await translateSeoFieldWithLengthCheck({
                      field: fieldType,
                      sourceText: fieldValue,
                      attempt: ({ lengthInstruction }) =>
                          translateFieldWithRetry(
                              aiService,
                              fieldValue,
                              sourceLocale,
                              locale,
                              fieldType,
                              entityId,
                              lengthInstruction
                          )
                  })
                : await translateFieldWithRetry(
                      aiService,
                      fieldValue,
                      sourceLocale,
                      locale,
                      fieldType,
                      entityId
                  );

            translations.push(outcome.result);

            if (outcome.result.success) {
                // Accumulate per-call usage and remember the provider/model that
                // actually served the request (used for persisted metadata).
                totalTokens += outcome.totalTokens;
                promptTokens += outcome.promptTokens;
                completionTokens += outcome.completionTokens;
                if (outcome.provider) {
                    provider = outcome.provider;
                }
                if (outcome.model) {
                    model = outcome.model;
                }
            } else if (outcome.paidFailure) {
                failedSpend = {
                    promptTokens:
                        (failedSpend?.promptTokens ?? 0) + outcome.paidFailure.promptTokens,
                    completionTokens:
                        (failedSpend?.completionTokens ?? 0) + outcome.paidFailure.completionTokens,
                    provider: outcome.paidFailure.provider,
                    model: outcome.paidFailure.model
                };
            }
        }
    }

    return {
        entityId,
        translations,
        totalTokens,
        promptTokens,
        completionTokens,
        provider,
        model,
        ...(failedSpend ? { failedSpend } : {})
    };
}

/**
 * Reads the current i18n values and the `translationMeta` of an entity.
 *
 * Used by {@link translateEntity} when `onlyMissing` is set, to decide which
 * (field, locale) pairs already have content, are MANUAL, or are stale
 * machine translations (see `shouldTranslatePair`).
 *
 * @returns Object with `values` (fieldType → { locale → value } for non-empty
 *   i18n columns) and the stored `meta` (`null` when the row has none).
 */
async function loadExistingTranslations(
    entityType: TranslatableEntityType,
    entityId: string
): Promise<{
    values: Record<string, Partial<Record<ContentLocale, string>>>;
    meta: TranslationMeta | null;
}> {
    const table = getEntityTable(entityType);
    const i18nColumnMap = I18N_COLUMN_MAP[entityType];
    const db = getDb();

    const selection: Record<string, PgColumn> = { translationMeta: table.translationMeta };
    for (const column of Object.values(i18nColumnMap)) {
        selection[column] = i18nColumn(table, column);
    }

    const [row] = await db.select(selection).from(table).where(eq(table.id, entityId)).limit(1);
    const existingRow = (row ?? {}) as Record<string, unknown>;

    const values: Record<string, Partial<Record<ContentLocale, string>>> = {};
    for (const [fieldType, column] of Object.entries(i18nColumnMap)) {
        if (isSeoTranslatableField(fieldType)) {
            const seoI18n = existingRow[SEO_I18N_COLUMN];
            values[fieldType] = {
                en: readSeoTranslatedText({ seoI18n, field: fieldType, locale: 'en' }).text,
                pt: readSeoTranslatedText({ seoI18n, field: fieldType, locale: 'pt' }).text
            };
            continue;
        }
        const value = existingRow[column] as I18nText | null;
        if (value) {
            values[fieldType] = { es: value.es, en: value.en, pt: value.pt };
        }
    }
    const meta = (existingRow.translationMeta ?? null) as TranslationMeta | null;
    return { values, meta };
}

/**
 * Persists translation results to the database.
 *
 * Builds one `ai` pair write per successful result (its `sourceHash` is the
 * hash of the source value it was translated from) and delegates to the single
 * writer, which merges under a row lock, never overwrites a MANUAL pair unless
 * it is listed in `overrideManualPairs`, and gates every value with Zod.
 * Failed results are never written, so the renderer falls back to Spanish and a
 * later run can retry them.
 *
 * @param overrideManualPairs - `"field:locale"` keys that may be written even
 *   onto a MANUAL pair ("Traducir con IA", HOS-2658).
 * @returns The writer result (written / skipped pairs, whether the row exists).
 */
export async function persistTranslations(
    entityType: TranslatableEntityType,
    entityId: string,
    fieldValues: Record<string, string>,
    results: readonly TranslateResult[],
    provider: string,
    model: string,
    sourceLocale: ContentLocale = 'es',
    overrideManualPairs?: ReadonlySet<string>
): Promise<WriteTranslationPairsResult> {
    const i18nColumnMap = I18N_COLUMN_MAP[entityType];
    const writes: TranslationPairWrite[] = [];
    for (const result of results) {
        if (!result.success || !i18nColumnMap[result.fieldType]) continue;
        if (result.locale === sourceLocale) continue;
        // HOS-3189: an SEO value outside the SeoSchema bounds is never saved,
        // whichever path produced the result.
        if (
            isSeoTranslatableField(result.fieldType) &&
            !validateSeoTranslation({ field: result.fieldType, text: result.translatedText }).ok
        ) {
            continue;
        }
        const { hash } = computeTranslationSourceHash({
            text: fieldValues[result.fieldType] ?? ''
        });
        writes.push({
            field: result.fieldType,
            locale: result.locale,
            value: result.translatedText,
            origin: 'ai',
            sourceHash: hash,
            provider,
            model,
            overrideManual:
                overrideManualPairs?.has(`${result.fieldType}:${result.locale}`) ?? false
        });
    }

    return writeTranslationPairs({
        entityType,
        entityId,
        writes,
        sourceMirror: fieldValues,
        sourceLocale
    });
}

/**
 * Loads the current non-empty translatable text fields for an entity.
 *
 * Shared by the protected translate route so route handlers do not duplicate
 * table resolution or field extraction.
 *
 * @returns The field map, or `null` when the entity does not exist.
 */
export async function loadTranslatableFields(
    entityType: TranslatableEntityType,
    entityId: string,
    sourceLocale: ContentLocale = 'es'
): Promise<Record<string, string> | null> {
    const table = getEntityTable(entityType);
    const db = getDb();
    const [row] = await db.select().from(table).where(eq(table.id, entityId)).limit(1);

    if (!row) {
        return null;
    }

    const data = row as Record<string, unknown>;
    const i18nColumnMap = I18N_COLUMN_MAP[entityType];
    const fields: Record<string, string> = {};
    for (const field of ENTITY_FIELDS[entityType]) {
        // For Spanish the plain column holds the canonical source; for other
        // locales read the value from the per-field i18n column.
        let value: unknown;
        if (sourceLocale === 'es') {
            // HOS-143 G-6 / HOS-2658: fields with no plain column
            // (`pointOfInterest.name`, `venue.entryNote`) fall back to the
            // i18n column's `es` key inside `readSourceText`.
            value = readSourceText({ entityType, row: data, field }).text;
        } else if (isSeoTranslatableField(field)) {
            // HOS-3189: the SEO override is translated only from Spanish.
            continue;
        } else {
            const i18nCol = i18nColumnMap[field];
            const i18nValue = i18nCol ? (data[i18nCol] as I18nText | null) : null;
            value = i18nValue?.[sourceLocale];
        }
        if (typeof value === 'string' && value.trim().length > 0) {
            fields[field] = value;
        }
    }
    return fields;
}

/**
 * The ownership columns of a translatable row, as the authorization policy
 * needs them (HOS-584).
 *
 * One shape covers all entity types because they do not share a single owner
 * column: an accommodation carries `ownerId`, editorial content (`event`,
 * `post`) carries `authorId`, and a destination carries neither. A column the
 * table does not have reads as `null` here, which the policy treats as "this
 * row is not tied to anyone through that field" — never as a match. Deciding
 * WHICH columns count for a given entity type is the policy's job, not this
 * loader's; see `routes/ai/protected/translate.authorization.ts`.
 */
export interface TranslationEntityOwnership {
    readonly ownerId: string | null;
    readonly authorId: string | null;
    readonly createdById: string | null;
}

/**
 * Reads a translatable row's ownership columns.
 *
 * Deliberately a separate query from {@link loadTranslatableFields} rather than
 * a widened return on it: this runs BEFORE any authorization decision, and the
 * caller must be able to refuse without ever having loaded — let alone
 * translated — the content. One extra indexed primary-key read is nothing next
 * to the up-to-eight provider calls it guards.
 *
 * Soft-deleted rows are NOT filtered out, matching `loadTranslatableFields`.
 *
 * @param entityType - The content table to read.
 * @param entityId - The row's UUID.
 * @returns The ownership columns, or `null` when no such row exists.
 */
export async function loadTranslationEntityOwnership(
    entityType: TranslatableEntityType,
    entityId: string
): Promise<TranslationEntityOwnership | null> {
    const table = getEntityTable(entityType);
    const db = getDb();
    const [row] = await db.select().from(table).where(eq(table.id, entityId)).limit(1);

    if (!row) {
        return null;
    }

    const data = row as Record<string, unknown>;
    const readId = (value: unknown): string | null =>
        typeof value === 'string' && value.length > 0 ? value : null;

    return {
        ownerId: readId(data.ownerId),
        authorId: readId(data.authorId),
        createdById: readId(data.createdById)
    };
}

/** Input for an admin manual translation override. */
export interface ManualOverrideInput {
    entityType: TranslatableEntityType;
    entityId: string;
    fieldType: string;
    locale: 'en' | 'pt';
    value: string;
}

/** Result of a manual override attempt. */
export type ManualOverrideResult =
    | { ok: true }
    | { ok: false; code: 'INVALID_FIELD' | 'INVALID_VALUE' | 'NOT_FOUND' };

/**
 * Applies an admin manual translation override for a single field/locale.
 *
 * Reads the field's current Spanish source and delegates ONE `manual` pair
 * write (with the source's hash, HOS-2658 DL-6) to the single writer, so the
 * pair is flagged `autoTranslated: false` and future auto-translation never
 * overwrites it, while the editor can still tell when the Spanish changed.
 * An SEO value (HOS-3189) outside the `SeoSchema` bounds returns
 * `INVALID_VALUE` and writes nothing.
 */
export async function applyManualOverride(
    input: ManualOverrideInput
): Promise<ManualOverrideResult> {
    const { entityType, entityId, fieldType, locale, value } = input;

    if (!I18N_COLUMN_MAP[entityType][fieldType]) {
        return { ok: false, code: 'INVALID_FIELD' };
    }
    // HOS-3189: a manual SEO value must fit SeoSchema too ('' removes it).
    if (
        isSeoTranslatableField(fieldType) &&
        !validateManualSeoValue({ field: fieldType, value }).ok
    ) {
        return { ok: false, code: 'INVALID_VALUE' };
    }

    const table = getEntityTable(entityType);
    const [row] = await getDb().select().from(table).where(eq(table.id, entityId)).limit(1);
    if (!row) {
        return { ok: false, code: 'NOT_FOUND' };
    }

    const { text } = readSourceText({
        entityType,
        row: row as Record<string, unknown>,
        field: fieldType
    });
    const { hash } = computeTranslationSourceHash({ text });
    const result = await writeTranslationPairs({
        entityType,
        entityId,
        writes: [{ field: fieldType, locale, value, origin: 'manual', sourceHash: hash }]
    });

    return result.found ? { ok: true } : { ok: false, code: 'NOT_FOUND' };
}

/**
 * Reads the stored translation of one target pair from a loaded row: SEO
 * fields from `seoI18n.<locale>.<key>` (HOS-3189), the rest from the field's
 * i18n column.
 *
 * @returns The stored value, `''` when absent.
 */
function readTranslatedValue({
    row,
    field,
    column,
    locale
}: {
    readonly row: Readonly<Record<string, unknown>>;
    readonly field: string;
    readonly column: string;
    readonly locale: (typeof TARGET_LOCALES)[number];
}): string {
    if (isSeoTranslatableField(field)) {
        return readSeoTranslatedText({ seoI18n: row[SEO_I18N_COLUMN], field, locale }).text;
    }
    return (row[column] as I18nText | null | undefined)?.[locale] ?? '';
}

/**
 * Batch translates entities of a given type.
 * Processes entities in pages with concurrency control.
 *
 * @param input - Batch configuration (entity type, cursor, batch size, concurrency).
 * @returns Batch results with counts and next cursor.
 */
export async function batchTranslate(input: BatchTranslateInput): Promise<BatchTranslateResult> {
    const { entityType, cursor, batchSize = 10, concurrency = 3, userId } = input;

    const table = getEntityTable(entityType);
    const i18nColumnMap = I18N_COLUMN_MAP[entityType];
    const db = getDb();
    const fields = ENTITY_FIELDS[entityType];

    // Fetch a page of entities
    const conditions = [isNull(table.deletedAt)];
    if (cursor) {
        conditions.push(gt(table.id, cursor));
    }

    const entities = (await db
        .select({ id: table.id })
        .from(table)
        .where(and(...conditions))
        .orderBy(table.id)
        .limit(batchSize + 1)) as Array<{ id: string }>; // +1 to detect if there's a next page

    const hasMore = entities.length > batchSize;
    const pageEntities = hasMore ? entities.slice(0, batchSize) : entities;

    let translated = 0;
    let skipped = 0;
    let failed = 0;
    const errors: Array<{ entityId: string; error: string }> = [];

    type EntityOutcome = {
        entityId: string;
        status: 'translated' | 'skipped' | 'failed';
        error?: string;
    };

    // Process entities with concurrency control
    for (let i = 0; i < pageEntities.length; i += concurrency) {
        const batch = pageEntities.slice(i, i + concurrency);

        const results = await Promise.allSettled<EntityOutcome>(
            batch.map(async (entity): Promise<EntityOutcome> => {
                // Fetch the entity's current text fields + existing translations
                const [entityData] = await db
                    .select()
                    .from(table)
                    .where(eq(table.id, entity.id))
                    .limit(1);

                if (!entityData) {
                    return { entityId: entity.id, status: 'failed', error: 'Entity not found' };
                }

                const row = entityData as Record<string, unknown>;

                // Extract field values
                const fieldValues: Record<string, string> = {};
                for (const field of fields) {
                    const value = readSourceText({ entityType, row, field }).text;
                    if (value.trim().length > 0) {
                        fieldValues[field] = value;
                    }
                }

                if (Object.keys(fieldValues).length === 0) {
                    return { entityId: entity.id, status: 'skipped' };
                }

                // Idempotency: skip when no target pair needs work (AC-13 — no
                // redundant cost on re-runs). A pair needs work when it is empty
                // or a STALE machine translation (HOS-3199); a MANUAL pair, empty
                // or not, and a filled pair without meta never do.
                const meta = (row.translationMeta ?? null) as TranslationMeta | null;
                const fullyTranslated = Object.entries(fieldValues).every(([field, source]) => {
                    const col = i18nColumnMap[field];
                    if (!col) return false;
                    const currentSourceHash = computeTranslationSourceHash({ text: source }).hash;
                    return TARGET_LOCALES.every(
                        (locale) =>
                            !shouldTranslatePair({
                                value: readTranslatedValue({ row, field, column: col, locale }),
                                pairMeta: meta?.[field]?.[locale],
                                currentSourceHash,
                                refreshStale: true
                            })
                    );
                });
                if (fullyTranslated) {
                    return { entityId: entity.id, status: 'skipped' };
                }

                // Translate only the gaps, then persist. `onlyMissing` skips the
                // pairs that already hold a value or are MANUAL before any paid
                // call (HOS-3189): without it, adding the SEO fields would have
                // re-translated every already-translated field of each row whose
                // SEO override was the only gap. `refreshStale` re-translates a
                // machine pair whose Spanish changed (HOS-3199); an SEO value
                // typed in the SeoEditor is MANUAL since HOS-3199, and one typed
                // before it has no meta, so neither is ever touched.
                //
                // HOS-3213: each entity is one metered request. Without this the
                // batch spent provider tokens and left no `ai_usage` row.
                const startedAtMs = Date.now();
                const translateResult = await translateEntity({
                    entityType,
                    entityId: entity.id,
                    fields: fieldValues,
                    onlyMissing: true,
                    refreshStale: true
                });
                const logContext = {
                    entityType,
                    entityId: entity.id,
                    trigger: 'admin-batch'
                };

                try {
                    await persistTranslations(
                        entityType,
                        entity.id,
                        fieldValues,
                        translateResult.translations,
                        translateResult.provider,
                        translateResult.model
                    );
                } catch (persistError) {
                    await meterTranslationSpend({
                        userId,
                        result: translateResult,
                        startedAtMs,
                        persistenceFailed: true,
                        logContext
                    });
                    throw persistError;
                }
                await meterTranslationSpend({
                    userId,
                    result: translateResult,
                    startedAtMs,
                    logContext
                });

                return { entityId: entity.id, status: 'translated' };
            })
        );

        for (const result of results) {
            if (result.status === 'fulfilled') {
                if (result.value.status === 'translated') {
                    translated++;
                } else if (result.value.status === 'skipped') {
                    skipped++;
                } else {
                    failed++;
                    errors.push({
                        entityId: result.value.entityId,
                        error: result.value.error ?? 'Unknown error'
                    });
                }
            } else {
                failed++;
                const error =
                    result.reason instanceof Error ? result.reason.message : String(result.reason);
                errors.push({ entityId: 'unknown', error });
            }
        }

        // Throttle between concurrency batches to respect provider rate limits.
        if (i + concurrency < pageEntities.length) {
            await new Promise((resolve) => setTimeout(resolve, BATCH_DELAY_MS));
        }
    }

    const lastEntity =
        hasMore && pageEntities.length > 0 ? pageEntities[pageEntities.length - 1] : undefined;
    const nextCursor = lastEntity?.id;

    apiLogger.info(
        { entityType, translated, skipped, failed, hasMore: !!nextCursor },
        'ai-translate: batch complete'
    );

    return {
        translated,
        skipped,
        failed,
        nextCursor,
        errors
    };
}
