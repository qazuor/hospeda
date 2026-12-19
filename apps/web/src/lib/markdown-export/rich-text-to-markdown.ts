/**
 * @file markdown-export/rich-text-to-markdown.ts
 * @description Turns an owner-authored body field into clean Markdown for the
 * `.md` twin of a public detail page (HOS-962).
 *
 * Body fields arrive in three shapes (see `render-content.ts`): Markdown, HTML
 * from the admin TipTap editor, or plain text. Re-emitting the raw value would
 * ship TipTap HTML (and anything hostile hand-written inside a Markdown field)
 * to the agent, so the value goes through the SAME pipeline the HTML page uses
 * (`renderContent`: `marked` + `sanitizeHtml`) and the sanitized HTML is then
 * walked back into Markdown. The output therefore carries exactly what the
 * page shows, with no raw HTML.
 *
 * Only the structure a reader needs survives: paragraphs, headings (demoted
 * below the document's own `##` sections), lists, emphasis, links, quotes and
 * line breaks. Every other element contributes its text only.
 */

import { type DefaultTreeAdapterMap, parseFragment } from 'parse5';
import type { SupportedLocale } from '@/lib/i18n';
import { renderContent } from '@/lib/render-content';
import { resolveSafeExternalUrl } from '@/lib/safe-external-url';

type Node = DefaultTreeAdapterMap['node'];
type Element = DefaultTreeAdapterMap['element'];

/** Characters that would start Markdown syntax when they open or sit inside a text run. */
const MARKDOWN_SPECIALS = /([\\`*_[\]<>|])/g;

/**
 * Escapes the marker that would make a LINE a block of its own: an ATX heading
 * (`## x`), a list item (`- x`, `+ x`, `1. x`), a setext underline (`===`,
 * `---`) or a code fence (`` ``` ``, `~~~`). `>`, `*`, `|` and backticks are
 * already escaped wherever they appear by {@link escapeMarkdownText}.
 *
 * A backslash before ASCII punctuation is always a literal in CommonMark, so
 * escaping is safe even where the marker would not have mattered.
 *
 * @param params.line - One line of escaped inline text.
 * @returns The line, read as paragraph text by any Markdown parser.
 */
export function neutralizeBlockStart({ line }: { readonly line: string }): string {
    const ordered = /^(\s*\d{1,9})([.)])(?=\s|$)/.exec(line);
    if (ordered) return `${ordered[1]}\\${ordered[2]}${line.slice(ordered[0].length)}`;
    if (/^\s*(?:#{1,6}|[-+*])(?=\s|$)/.test(line) || /^\s*(?:=+|-+)\s*$/.test(line)) {
        return line.replace(/^(\s*)(\S)/, '$1\\$2');
    }
    if (/^\s*(?:`{3,}|~{3,})/.test(line)) return line.replace(/^(\s*)(\S)/, '$1\\$2');
    return line;
}

/**
 * Escapes text so it is read literally by a Markdown parser, including a
 * leading block marker (see {@link neutralizeBlockStart}).
 *
 * @param params.text - Plain text.
 * @returns The escaped text, with whitespace runs collapsed.
 */
export function escapeMarkdownText({ text }: { readonly text: string }): string {
    const escaped = text.replace(/\s+/g, ' ').replace(MARKDOWN_SPECIALS, '\\$1');
    return neutralizeBlockStart({ line: escaped });
}

/** Tag name of an element node, or `null` for text/comment nodes. */
function tagOf(node: Node): string | null {
    return 'tagName' in node ? node.tagName : null;
}

/** Child nodes of a node (empty for leaves). */
function childrenOf(node: Node): readonly Node[] {
    return 'childNodes' in node ? (node.childNodes as readonly Node[]) : [];
}

/** Attribute value of an element, or `undefined`. */
function attrOf(element: Element, name: string): string | undefined {
    return element.attrs.find((attr) => attr.name === name)?.value;
}

/** Renders the inline content of a node (no block separators). */
function renderInline(node: Node): string {
    if (node.nodeName === '#text' && 'value' in node) {
        return escapeMarkdownText({ text: node.value });
    }
    const tag = tagOf(node);
    const inner = () =>
        childrenOf(node)
            .map((child) => renderInline(child))
            .join('');
    switch (tag) {
        case 'br':
            return '  \n';
        case 'strong':
        case 'b': {
            const text = inner().trim();
            return text ? `**${text}**` : '';
        }
        case 'em':
        case 'i': {
            const text = inner().trim();
            return text ? `*${text}*` : '';
        }
        case 'code': {
            const text = inner().trim();
            return text ? `\`${text.replace(/`/g, '')}\`` : '';
        }
        case 'a': {
            const text = inner().trim();
            // The site's one scheme allow-list (http/https): anything else
            // keeps its text and loses the link. Never a link with no text.
            const href = resolveSafeExternalUrl(attrOf(node as Element, 'href'));
            if (!text) return '';
            if (!href) return text;
            return `[${text}](${href.replace(/[()\s]/g, encodeURIComponent)})`;
        }
        case 'img':
            return '';
        default:
            return inner();
    }
}

/**
 * Collapses the whitespace a block's inline rendering may carry and keeps every
 * line of it inside its block.
 *
 * A `<br>` starts a new line inside a paragraph, and a line that opens with a
 * block marker (`## Horarios`, `- lunes`, `===`) would otherwise become a block
 * of its own: a rogue heading at the level of the document's own sections.
 */
function tidy(text: string): string {
    // Leading spaces would turn a line into an indented code block; trailing
    // double spaces are the hard breaks `<br>` produced, so they stay.
    return text
        .split('\n')
        .map((line) => neutralizeBlockStart({ line: line.replace(/^ +/, '') }))
        .join('\n')
        .trim();
}

/** Renders a list element (`ul`/`ol`) at a nesting depth. */
function renderList(element: Element, depth: number): string {
    const ordered = element.tagName === 'ol';
    const indent = '   '.repeat(depth);
    const lines: string[] = [];
    let index = 1;
    for (const item of childrenOf(element)) {
        if (tagOf(item) !== 'li') continue;
        const inlineParts: string[] = [];
        const nested: string[] = [];
        for (const child of childrenOf(item)) {
            const childTag = tagOf(child);
            if (childTag === 'ul' || childTag === 'ol') {
                nested.push(renderList(child as Element, depth + 1));
            } else {
                inlineParts.push(renderInline(child));
            }
        }
        const text = tidy(inlineParts.join(' '));
        const marker = ordered ? `${index}.` : '-';
        index += 1;
        if (text) lines.push(`${indent}${marker} ${text}`);
        for (const block of nested) if (block) lines.push(block);
    }
    return lines.join('\n');
}

/** Renders block-level nodes into Markdown blocks. */
function renderBlocks(nodes: readonly Node[], headingOffset: number): string[] {
    const blocks: string[] = [];
    let inlineRun = '';
    const flush = () => {
        const text = tidy(inlineRun);
        if (text) blocks.push(text);
        inlineRun = '';
    };
    for (const node of nodes) {
        const tag = tagOf(node);
        if (tag === null) {
            inlineRun += renderInline(node);
            continue;
        }
        const headingMatch = /^h([1-6])$/.exec(tag);
        if (headingMatch) {
            flush();
            const level = Math.min(6, Number(headingMatch[1]) + headingOffset);
            // A heading is one line: a `<br>` inside it would end the heading
            // and leave the rest as a stray paragraph.
            const text = tidy(renderInline(node).replace(/ {2}\n/g, ' '));
            if (text) blocks.push(`${'#'.repeat(level)} ${text}`);
            continue;
        }
        switch (tag) {
            case 'p':
            case 'pre': {
                flush();
                const text = tidy(renderInline(node));
                if (text) blocks.push(text);
                break;
            }
            case 'ul':
            case 'ol': {
                flush();
                const list = renderList(node as Element, 0);
                if (list) blocks.push(list);
                break;
            }
            case 'blockquote': {
                flush();
                const inner = renderBlocks(childrenOf(node), headingOffset).join('\n\n');
                if (inner) {
                    blocks.push(
                        inner
                            .split('\n')
                            .map((line) => (line ? `> ${line}` : '>'))
                            .join('\n')
                    );
                }
                break;
            }
            case 'hr':
                flush();
                break;
            case 'div':
            case 'section':
            case 'article':
            case 'table':
            case 'tbody':
            case 'thead':
            case 'tr':
                flush();
                blocks.push(...renderBlocks(childrenOf(node), headingOffset));
                break;
            default:
                inlineRun += renderInline(node);
        }
    }
    flush();
    return blocks;
}

/** The highest (smallest-numbered) heading level in a tree, or `null` when none. */
function topHeadingLevel(nodes: readonly Node[]): number | null {
    let top: number | null = null;
    for (const node of nodes) {
        const tag = tagOf(node);
        const match = tag === null ? null : /^h([1-6])$/.exec(tag);
        const own = match ? Number(match[1]) : null;
        const nested = topHeadingLevel(childrenOf(node));
        for (const level of [own, nested]) {
            if (level !== null && (top === null || level < top)) top = level;
        }
    }
    return top;
}

/**
 * Converts an owner-authored body field into clean Markdown.
 *
 * @param params.raw - Raw body field (Markdown, HTML or plain text).
 * @param params.siteOrigin - Public site origin, forwarded to the sanitizer.
 * @param params.locale - Locale of the document; internal links are re-pointed
 *   at it (HOS-3171).
 * @param params.baseLevel - Level the body's highest heading is moved to, so the
 *   body nests under the document's `##` section (default `3`: whatever the
 *   owner used as top heading becomes `###`, and the rest keep their relative
 *   depth). Headings are only ever demoted, never promoted.
 * @returns Markdown without raw HTML; `''` for empty input.
 *
 * @example
 * richTextToMarkdown({ raw: '<p>Hola <strong>mundo</strong></p>', siteOrigin: 'https://hospeda.com.ar', locale: 'es' });
 * // → 'Hola **mundo**'
 */
export function richTextToMarkdown({
    raw,
    siteOrigin,
    locale,
    baseLevel = 3
}: {
    readonly raw: string | null | undefined;
    readonly siteOrigin: string;
    readonly locale: SupportedLocale;
    readonly baseLevel?: number;
}): string {
    if (typeof raw !== 'string' || raw.trim().length === 0) return '';
    const html = renderContent({ raw, siteOrigin, locale });
    const nodes = childrenOf(parseFragment(html));
    const top = topHeadingLevel(nodes);
    const offset = top === null ? 0 : Math.max(0, baseLevel - top);
    return renderBlocks(nodes, offset).join('\n\n');
}
