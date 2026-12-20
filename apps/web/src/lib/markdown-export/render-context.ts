/**
 * @file markdown-export/render-context.ts
 * @description What every entity renderer of the Markdown twin shares
 * (HOS-962): the render context and the section builders more than one entity
 * uses (FAQs, ratings, catalog amenities, opening hours, metadata lines).
 *
 * Every builder here reads the PROJECTED payload (`pickPublicFields`), never
 * the raw API response.
 */

import { isMissingTranslation } from '@repo/i18n/web';
import type { DetailFaq } from '@/data/types';
import { faqsInPageLanguage, normalizeOpeningHours, toDestinationFaqs } from '@/lib/api/transforms';
import { translateAmenityName } from '@/lib/catalog-names';
import { resolveExperienceFaqs } from '@/lib/experience/experience-faqs';
import type { PluralTranslationFn, SupportedLocale, TranslationFn } from '@/lib/i18n';
import { type I18nTextLike, resolveI18nTextWithLegacyFallback } from '@/lib/resolve-i18n-text';
import { ORDERED_DAY_KEYS } from '@/lib/venue-hours';
import {
    formatIsoDate,
    type MarkdownSection,
    renderBulletList,
    renderLabelled,
    renderLink
} from './markdown-document';
import { escapeMarkdownText, richTextToMarkdown } from './rich-text-to-markdown';

/** Projected public payload (see `public-fields.ts`). */
export type ProjectedPayload = Readonly<Record<string, unknown>>;

/** Everything a renderer needs besides the payload. */
export interface MarkdownRenderContext {
    /** Locale of the requested `.md` URL. */
    readonly locale: SupportedLocale;
    /** Translator bound to {@link locale}. */
    readonly t: TranslationFn;
    /** Plural-aware translator bound to {@link locale} (`_one` / `_other` keys). */
    readonly tPlural: PluralTranslationFn;
    /** Public site origin (no trailing slash). */
    readonly siteOrigin: string;
    /** Absolute URL of the HTML page this document mirrors (same locale). */
    readonly htmlUrl: string;
    /**
     * Absolute URL of the Spanish `.md`, set only when {@link locale} is not
     * really translated (HOS-3081): the document then points at it as canonical.
     */
    readonly canonicalMarkdownUrl: string | null;
    /**
     * The FAQs of this document, from the same source as the HTML page and
     * already filtered by the agent-channel rule (see {@link resolveDocumentFaqs}).
     */
    readonly faqs: readonly DetailFaq[];
}

/**
 * Whether an agent channel may use a FAQ: the rule the AI chat applies before
 * building its context (`accommodation-ai-context.ts`, HOS-393 AC-11). A FAQ
 * without the flag (rows that predate it) is usable, matching the column default.
 *
 * @param params.faq - A public FAQ row.
 * @returns `false` only when the owner turned the FAQ off for agents.
 */
export function isFaqUsableByAgents({ faq }: { readonly faq: ProjectedPayload }): boolean {
    return faq.isUsableByAi !== false;
}

/**
 * The document's FAQs, chosen like the HTML page chooses them: the FAQs the
 * detail payload embeds, else those of the dedicated endpoint
 * (`resolveExperienceFaqs`, the venue page's inline equivalent). FAQs turned off
 * for agents are then dropped, from either source.
 *
 * @param params.inline - Projected `faqs` of the detail payload.
 * @param params.fetched - Projected rows of the dedicated endpoint, if read.
 * @param params.locale - Document locale.
 * @returns The FAQs, before the page-language filter.
 */
export function resolveDocumentFaqs({
    inline,
    fetched,
    locale
}: {
    readonly inline: unknown;
    readonly fetched: unknown;
    readonly locale: SupportedLocale;
}): readonly DetailFaq[] {
    const usable = (rows: unknown): ProjectedPayload[] =>
        Array.isArray(rows)
            ? rows.filter(
                  (row): row is ProjectedPayload =>
                      row !== null && typeof row === 'object' && isFaqUsableByAgents({ faq: row })
              )
            : [];
    if (Array.isArray(inline) && inline.length > 0) {
        return toDestinationFaqs(usable(inline), locale);
    }
    return resolveExperienceFaqs({ inlineFaqs: [], fetched: usable(fetched) }).faqs;
}

/** Reads a field of the projected payload as a record (or `null`). */
export function readRecord(payload: ProjectedPayload, key: string): ProjectedPayload | null {
    const value = payload[key];
    return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? (value as ProjectedPayload)
        : null;
}

/** Reads a field as an array of records. */
export function readRecords(payload: ProjectedPayload, key: string): readonly ProjectedPayload[] {
    const value = payload[key];
    if (!Array.isArray(value)) return [];
    return value.filter(
        (item): item is ProjectedPayload => item !== null && typeof item === 'object'
    );
}

/** Reads a field as a trimmed string (`''` when absent). */
export function readString(payload: ProjectedPayload | null, key: string): string {
    const value = payload?.[key];
    return typeof value === 'string' ? value.trim() : '';
}

/** Reads a field as a finite number, or `null`. */
export function readNumber(payload: ProjectedPayload | null, key: string): number | null {
    const value = payload?.[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Reads a field as an array of non-empty strings. */
export function readStrings(payload: ProjectedPayload, key: string): readonly string[] {
    const value = payload[key];
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is string => typeof item === 'string' && item.trim() !== '');
}

/**
 * Resolves a translatable text slot the way the HTML page does: the locale's
 * own text, else the legacy plain (Spanish) column, else any other locale.
 */
export function resolveText({
    payload,
    i18nKey,
    legacyKey,
    locale
}: {
    readonly payload: ProjectedPayload;
    readonly i18nKey: string;
    readonly legacyKey: string;
    readonly locale: SupportedLocale;
}): string {
    return resolveI18nTextWithLegacyFallback({
        i18n: payload[i18nKey] as I18nTextLike | string | undefined,
        legacy: payload[legacyKey],
        locale
    }).trim();
}

/**
 * Translates an i18n key, falling back to `fallback` when the key is missing.
 *
 * @param params.t - Translator.
 * @param params.key - Full key.
 * @param params.fallback - Text used when the key has no translation.
 */
export function translateOr({
    t,
    key,
    fallback
}: {
    readonly t: TranslationFn;
    readonly key: string;
    readonly fallback: string;
}): string {
    const value = t(key);
    return isMissingTranslation({ key, value }) ? fallback : value;
}

/**
 * The metadata bullet lines under the summary: the HTML page, the update date
 * and, for an untranslated locale, the notice plus the canonical Spanish `.md`.
 *
 * The date is the payload's own public `updatedAt`, and only that. When the
 * public projection carries none (every entity but posts today), the line is
 * left out: the request time is not when the content changed.
 */
export function buildMetaLines({
    context,
    payload
}: {
    readonly context: MarkdownRenderContext;
    readonly payload: ProjectedPayload;
}): readonly string[] {
    const { t, htmlUrl, canonicalMarkdownUrl } = context;
    const date = formatIsoDate({ value: payload.updatedAt });
    const lines = [
        `${escapeMarkdownText({ text: t('common.markdownExport.meta.webPage') })}: ${htmlUrl}`
    ];
    if (date !== null) {
        lines.push(renderLabelled({ label: t('common.markdownExport.meta.updated'), value: date }));
    }
    if (canonicalMarkdownUrl !== null) {
        lines.push(
            escapeMarkdownText({ text: t('common.markdownExport.meta.untranslatedNotice') })
        );
        lines.push(
            renderLink({
                text: t('common.markdownExport.meta.canonical'),
                url: canonicalMarkdownUrl
            })
        );
    }
    return lines;
}

/** The description section from the body slot (rich variant first, when present). */
export function buildDescriptionSection({
    context,
    body
}: {
    readonly context: MarkdownRenderContext;
    readonly body: string;
}): MarkdownSection {
    return {
        key: 'description',
        heading: context.t('common.markdownExport.sections.description'),
        body: richTextToMarkdown({
            raw: body,
            siteOrigin: context.siteOrigin,
            locale: context.locale
        })
    };
}

/**
 * The FAQ section: only FAQs whose text is really in the page language, the
 * same rule the HTML page and its FAQPage JSON-LD apply (HOS-3081).
 */
export function buildFaqSection({
    context
}: {
    readonly context: MarkdownRenderContext;
}): MarkdownSection {
    const faqs = faqsInPageLanguage(context.faqs, context.locale);
    const body = faqs
        .filter((faq) => faq.question.trim() && faq.answer.trim())
        .map(
            (faq) =>
                `### ${escapeMarkdownText({ text: faq.question }).trim()}\n\n${richTextToMarkdown({
                    raw: faq.answer,
                    siteOrigin: context.siteOrigin,
                    locale: context.locale,
                    baseLevel: 4
                })}`
        )
        .join('\n\n');
    return { key: 'faqs', heading: context.t('common.markdownExport.sections.faqs'), body };
}

/** The ratings section (only when at least one review exists). */
export function buildReviewsSection({
    context,
    payload
}: {
    readonly context: MarkdownRenderContext;
    readonly payload: ProjectedPayload;
}): MarkdownSection {
    const rating = readNumber(payload, 'averageRating');
    const count = readNumber(payload, 'reviewsCount');
    const body =
        rating !== null && count !== null && count > 0
            ? escapeMarkdownText({
                  text: context.tPlural('common.markdownExport.labels.rating', count, {
                      rating: rating.toFixed(1)
                  })
              })
            : '';
    return { key: 'reviews', heading: context.t('common.markdownExport.sections.reviews'), body };
}

/** Localized labels of the catalog amenities a listing links. */
export function amenityLabels({
    context,
    payload
}: {
    readonly context: MarkdownRenderContext;
    readonly payload: ProjectedPayload;
}): readonly string[] {
    return readRecords(payload, 'amenities')
        .map((item) => readString(item, 'slug'))
        .filter((slug) => slug.length > 0)
        .map((slug) => translateAmenityName({ t: context.t, name: slug }));
}

/** The services section from labelled groups (`### label` + list each). */
export function buildServicesSection({
    context,
    groups
}: {
    readonly context: MarkdownRenderContext;
    readonly groups: readonly { readonly label: string; readonly items: readonly string[] }[];
}): MarkdownSection {
    const nonEmpty = groups.filter((group) => group.items.length > 0);
    const body =
        nonEmpty.length === 1
            ? renderBulletList({ items: nonEmpty[0]?.items ?? [] })
            : nonEmpty
                  .map(
                      (group) =>
                          `### ${escapeMarkdownText({ text: group.label }).trim()}\n\n${renderBulletList({ items: group.items })}`
                  )
                  .join('\n\n');
    return { key: 'services', heading: context.t('common.markdownExport.sections.services'), body };
}

/**
 * The opening-hours section from the payload's `openingHours`
 * (`{ timezone, days: { mon: { closed, shifts } } }`), normalized by the same
 * function the HTML page uses, Monday first.
 */
export function buildHoursSection({
    context,
    payload
}: {
    readonly context: MarkdownRenderContext;
    readonly payload: ProjectedPayload;
}): MarkdownSection {
    const days = normalizeOpeningHours(payload.openingHours);
    const lines: string[] = [];
    if (days) {
        for (const day of ORDERED_DAY_KEYS) {
            const entry = days[day];
            if (!entry) continue;
            const label = context.t(`venue.detail.openingHours.${day}`, day);
            const value =
                !entry.isOpen || entry.shifts.length === 0
                    ? context.t('common.markdownExport.labels.closed')
                    : entry.shifts.map((shift) => `${shift.open}–${shift.close}`).join(', ');
            lines.push(renderLabelled({ label, value }));
        }
    }
    return {
        key: 'hours',
        heading: context.t('common.markdownExport.sections.hours'),
        body: lines.map((line) => `- ${line}`).join('\n')
    };
}

/** The location section: the public destination the entity belongs to, linked. */
export function buildDestinationLines({
    context,
    destination
}: {
    readonly context: MarkdownRenderContext;
    readonly destination: ProjectedPayload | null;
}): readonly string[] {
    const name = readString(destination, 'name');
    if (!name) return [];
    const slug = readString(destination, 'slug');
    const label = escapeMarkdownText({
        text: context.t('common.markdownExport.labels.destination')
    });
    const value = slug
        ? renderLink({
              text: name,
              url: `${context.siteOrigin}/${context.locale}/destinos/${encodeURIComponent(slug)}/`
          })
        : escapeMarkdownText({ text: name });
    return [`**${label}:** ${value}`];
}
