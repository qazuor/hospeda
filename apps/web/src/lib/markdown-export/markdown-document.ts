/**
 * @file markdown-export/markdown-document.ts
 * @description Assembles the Markdown twin of a public detail page (HOS-962).
 *
 * Every entity renderer produces the same skeleton, so agents can rely on it:
 *
 * ```md
 * # <name>
 *
 * <summary paragraph>
 *
 * - Página web: <canonical HTML URL>
 * - Actualizado: <YYYY-MM-DD>
 *
 * ## Descripción {#descripcion}
 * …
 * ```
 *
 * Section anchors use the `{#id}` heading-attribute syntax (Pandoc, kramdown,
 * markdown-it-attrs). The ids are FIXED Spanish slugs, identical in every
 * locale, so a citation like `…/slug.md#ubicacion` stays valid whatever the
 * language and whatever the localized heading text says.
 */

import { escapeMarkdownText } from './rich-text-to-markdown';

/** Stable anchor ids of the sections a Markdown twin may carry. */
export const MARKDOWN_SECTION_ANCHORS = {
    description: 'descripcion',
    location: 'ubicacion',
    details: 'detalles',
    units: 'unidades',
    commonAreas: 'areas-comunes',
    services: 'servicios',
    prices: 'precios',
    hours: 'horarios',
    directions: 'como-llegar',
    dates: 'fechas',
    requirements: 'requisitos',
    faqs: 'preguntas-frecuentes',
    reviews: 'valoraciones'
} as const;

/** Key of a section anchor. */
export type MarkdownSectionKey = keyof typeof MARKDOWN_SECTION_ANCHORS;

/** One `##` section of the document. */
export interface MarkdownSection {
    /** Which section; decides the stable anchor. */
    readonly key: MarkdownSectionKey;
    /** Localized heading text. */
    readonly heading: string;
    /** Already-rendered Markdown body. Sections with an empty body are dropped. */
    readonly body: string;
}

/** Input of {@link buildMarkdownDocument}. */
export interface BuildMarkdownDocumentInput {
    /** Entity name (plain text, escaped here). */
    readonly title: string;
    /** One-paragraph summary (plain text, escaped here); omitted when empty. */
    readonly summary: string;
    /** Metadata lines rendered as a bullet list under the summary. */
    readonly meta: readonly string[];
    /** The `##` sections, in display order. */
    readonly sections: readonly MarkdownSection[];
}

/**
 * Renders a section heading with its stable anchor.
 *
 * @param params.section - The section.
 * @returns `## <heading> {#<anchor>}`.
 */
export function renderSectionHeading({
    section
}: {
    readonly section: Pick<MarkdownSection, 'key' | 'heading'>;
}): string {
    return `## ${escapeMarkdownText({ text: section.heading })} {#${MARKDOWN_SECTION_ANCHORS[section.key]}}`;
}

/**
 * Assembles the full Markdown document.
 *
 * @param input - See {@link BuildMarkdownDocumentInput}.
 * @returns The document, ending in a single newline.
 */
export function buildMarkdownDocument({
    title,
    summary,
    meta,
    sections
}: BuildMarkdownDocumentInput): string {
    const blocks: string[] = [`# ${escapeMarkdownText({ text: title }).trim()}`];
    const summaryText = escapeMarkdownText({ text: summary }).trim();
    if (summaryText) blocks.push(summaryText);
    if (meta.length > 0) blocks.push(meta.map((line) => `- ${line}`).join('\n'));
    for (const section of sections) {
        const body = section.body.trim();
        if (!body) continue;
        blocks.push(`${renderSectionHeading({ section })}\n\n${body}`);
    }
    return `${blocks.join('\n\n')}\n`;
}

/**
 * Renders a Markdown bullet list of plain-text items (escaped); `''` when empty.
 *
 * @param params.items - Plain-text items.
 * @returns The list.
 */
export function renderBulletList({ items }: { readonly items: readonly string[] }): string {
    return items
        .map((item) => escapeMarkdownText({ text: item }).trim())
        .filter((item) => item.length > 0)
        .map((item) => `- ${item}`)
        .join('\n');
}

/**
 * Renders a `label: value` line with the label in bold; the value is escaped.
 *
 * @param params.label - Localized label.
 * @param params.value - Plain-text value.
 * @returns `**label:** value`.
 */
export function renderLabelled({
    label,
    value
}: {
    readonly label: string;
    readonly value: string;
}): string {
    return `**${escapeMarkdownText({ text: label }).trim()}:** ${escapeMarkdownText({ text: value }).trim()}`;
}

/**
 * Renders a Markdown link to an absolute URL.
 *
 * @param params.text - Link text (escaped).
 * @param params.url - Absolute http(s) URL.
 * @returns `[text](url)`.
 */
export function renderLink({ text, url }: { readonly text: string; readonly url: string }): string {
    return `[${escapeMarkdownText({ text }).trim()}](${url})`;
}

/**
 * Formats a date-like value as `YYYY-MM-DD`, or `null` when it does not parse.
 *
 * @param params.value - ISO string, `Date`, or anything else.
 * @returns The calendar date (UTC).
 */
export function formatIsoDate({ value }: { readonly value: unknown }): string | null {
    if (!(typeof value === 'string' || value instanceof Date)) return null;
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    return date.toISOString().slice(0, 10);
}
