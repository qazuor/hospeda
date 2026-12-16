/**
 * @file markdown-export/content-markdown.ts
 * @description Markdown twins of the three editorial detail pages (HOS-962):
 * destinations, events and posts.
 *
 * Each renderer receives the payload already projected by `pickPublicFields`.
 */

import { MARKET_TIMEZONE } from '@repo/utils';
import { formatDate, formatPrice } from '@/lib/format-utils';
import { buildMarkdownDocument, renderLabelled } from './markdown-document';
import {
    buildDescriptionSection,
    buildDestinationLines,
    buildFaqSection,
    buildMetaLines,
    buildReviewsSection,
    type MarkdownRenderContext,
    type ProjectedPayload,
    readNumber,
    readRecord,
    readString,
    resolveText,
    translateOr
} from './render-context';

/** Input every editorial renderer takes. */
export interface ContentMarkdownInput {
    /** Payload projected by `pickPublicFields`. */
    readonly payload: ProjectedPayload;
    /** Render context. */
    readonly context: MarkdownRenderContext;
}

/**
 * Markdown twin of a destination detail page. The name is a proper noun and
 * is never translated (same rule as the HTML page and HOS-3081).
 *
 * @param input - See {@link ContentMarkdownInput}.
 * @returns The Markdown document.
 */
export function buildDestinationMarkdown({ payload, context }: ContentMarkdownInput): string {
    const { locale } = context;
    const summary = resolveText({ payload, i18nKey: 'summaryI18n', legacyKey: 'summary', locale });
    const description = resolveText({
        payload,
        i18nKey: 'descriptionI18n',
        legacyKey: 'description',
        locale
    });
    return buildMarkdownDocument({
        title: readString(payload, 'name'),
        summary,
        meta: buildMetaLines({ context, updatedAt: undefined }),
        sections: [
            buildDescriptionSection({ context, body: description }),
            buildFaqSection({ context, payload }),
            buildReviewsSection({ context, payload })
        ]
    });
}

/** Formats an event date in the market timezone; `''` when it does not parse. */
function formatEventDate({
    value,
    allDay,
    context
}: {
    readonly value: unknown;
    readonly allDay: boolean;
    readonly context: MarkdownRenderContext;
}): string {
    if (!(typeof value === 'string' || value instanceof Date)) return '';
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return formatDate({
        date,
        locale: context.locale,
        options: allDay
            ? { dateStyle: 'long', timeZone: MARKET_TIMEZONE }
            : { dateStyle: 'long', timeStyle: 'short', timeZone: MARKET_TIMEZONE }
    });
}

/** The prices section of an event. */
function eventPrices({ payload, context }: ContentMarkdownInput): string {
    const { t, locale } = context;
    const pricing = readRecord(payload, 'pricing');
    if (!pricing) return '';
    if (pricing.isFree === true) return t('common.markdownExport.labels.free');
    const currency = readString(pricing, 'currency') || 'ARS';
    const format = (amount: number) => formatPrice({ amount, currency, locale });
    const price = readNumber(pricing, 'price');
    const from = readNumber(pricing, 'priceFrom');
    const to = readNumber(pricing, 'priceTo');
    if (from !== null && to !== null && to > from) {
        return renderLabelled({
            label: t('common.markdownExport.labels.priceFrom'),
            value: `${format(from)} – ${format(to)}`
        });
    }
    const amount = price ?? from;
    return amount !== null && amount > 0
        ? renderLabelled({
              label: t('common.markdownExport.labels.priceFrom'),
              value: format(amount)
          })
        : '';
}

/**
 * Markdown twin of an event detail page.
 *
 * @param input - See {@link ContentMarkdownInput}.
 * @returns The Markdown document.
 */
export function buildEventMarkdown(input: ContentMarkdownInput): string {
    const { payload, context } = input;
    const { t, locale } = context;
    const name = resolveText({ payload, i18nKey: 'nameI18n', legacyKey: 'name', locale });
    const summary = resolveText({ payload, i18nKey: 'summaryI18n', legacyKey: 'summary', locale });
    const description = resolveText({
        payload,
        i18nKey: 'descriptionI18n',
        legacyKey: 'description',
        locale
    });

    const date = readRecord(payload, 'date');
    const allDay = date?.isAllDay === true;
    const start = formatEventDate({ value: date?.start, allDay, context });
    const end = formatEventDate({ value: date?.end, allDay, context });
    const dateLines: string[] = [];
    if (start)
        dateLines.push(
            renderLabelled({ label: t('common.markdownExport.labels.start'), value: start })
        );
    if (end && end !== start) {
        dateLines.push(
            renderLabelled({ label: t('common.markdownExport.labels.end'), value: end })
        );
    }
    if (allDay && start) dateLines.push(t('common.markdownExport.labels.allDay'));

    const location = readRecord(payload, 'location');
    const placeName = readString(location, 'placeName');
    const locationLines: string[] = [];
    if (placeName) {
        locationLines.push(
            renderLabelled({ label: t('common.markdownExport.labels.place'), value: placeName })
        );
    }
    locationLines.push(
        ...buildDestinationLines({
            context,
            destination: readRecord(location ?? {}, 'cityDestination')
        })
    );

    const category = readString(payload, 'category');
    const categoryLine = category
        ? renderLabelled({
              label: t('common.markdownExport.labels.category'),
              value: translateOr({
                  t,
                  key: `events.categories.${category.toLowerCase()}`,
                  fallback: category
              })
          })
        : '';

    return buildMarkdownDocument({
        title: name,
        summary,
        meta: buildMetaLines({ context, updatedAt: undefined }),
        sections: [
            {
                key: 'dates',
                heading: t('common.markdownExport.sections.dates'),
                body: dateLines.map((line) => `- ${line}`).join('\n')
            },
            buildDescriptionSection({ context, body: description }),
            {
                key: 'location',
                heading: t('common.markdownExport.sections.location'),
                body: locationLines.map((line) => `- ${line}`).join('\n')
            },
            {
                key: 'prices',
                heading: t('common.markdownExport.sections.prices'),
                body: eventPrices(input)
            },
            {
                key: 'details',
                heading: t('common.markdownExport.sections.details'),
                body: categoryLine ? `- ${categoryLine}` : ''
            }
        ]
    });
}

/**
 * Markdown twin of a post (publicación) detail page.
 *
 * @param input - See {@link ContentMarkdownInput}.
 * @returns The Markdown document.
 */
export function buildPostMarkdown({ payload, context }: ContentMarkdownInput): string {
    const { t, locale } = context;
    const title = resolveText({ payload, i18nKey: 'titleI18n', legacyKey: 'title', locale });
    const summary = resolveText({ payload, i18nKey: 'summaryI18n', legacyKey: 'summary', locale });
    const content = resolveText({ payload, i18nKey: 'contentI18n', legacyKey: 'content', locale });
    const category = readString(payload, 'category');
    const details: string[] = [];
    if (category) {
        details.push(
            renderLabelled({
                label: t('common.markdownExport.labels.category'),
                value: translateOr({
                    t,
                    key: `blog.categories.${category.toLowerCase()}`,
                    fallback: category
                })
            })
        );
    }
    const published = formatEventDate({ value: payload.publishedAt, allDay: true, context });
    if (published) {
        details.push(
            renderLabelled({ label: t('common.markdownExport.labels.published'), value: published })
        );
    }
    return buildMarkdownDocument({
        title,
        summary,
        meta: buildMetaLines({ context, updatedAt: payload.updatedAt ?? payload.publishedAt }),
        sections: [
            {
                key: 'details',
                heading: t('common.markdownExport.sections.details'),
                body: details.map((line) => `- ${line}`).join('\n')
            },
            buildDescriptionSection({ context, body: content })
        ]
    });
}
