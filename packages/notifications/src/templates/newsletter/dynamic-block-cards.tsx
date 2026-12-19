import { Img } from '@react-email/components';
import { EMAIL_TINTED_BOX_CLASS, emailPalette } from '@repo/email';
import { type CSSProperties, Fragment, type ReactElement } from 'react';
import { sanitizeEmailHtml } from '../../utils/tiptap-email-renderer.js';

/** Supported newsletter card locales. */
export type NewsletterCardLocale = 'es' | 'en' | 'pt';

/** Plain-text card fields, structurally compatible with the resolver's DynamicCard. */
export interface NewsletterDynamicCard {
    readonly name: string;
    readonly summary: string;
    readonly bodyHtml?: string;
    readonly imageUrl: string | null;
    readonly url: string;
    /** Optional grouping heading (What's New, HOS-2985); see {@link groupCardIds}. */
    readonly section?: { readonly key: string; readonly rank: number; readonly title: string };
}

/** Locale variants of a card; Spanish is the fallback. */
export type NewsletterLocalizedCard = Readonly<
    Partial<Record<NewsletterCardLocale, NewsletterDynamicCard>>
>;

/** JSON-safe resolver projection: convert its cards Map with Object.fromEntries. */
export interface NewsletterResolvedBlock {
    readonly blockKey: string;
    /** Entity type from the frozen resolution, absent in legacy snapshots. */
    readonly entityType?: string;
    readonly hidden: boolean;
    readonly itemIds: readonly string[];
    readonly cards: Readonly<Record<string, NewsletterLocalizedCard>>;
}

/** Frozen block and recipient locale; no user HTML is accepted. */
export interface DynamicBlockCardsProps {
    readonly block: NewsletterResolvedBlock;
    readonly locale: NewsletterCardLocale;
}

const CTA = {
    ACCOMMODATION: { es: 'Ver alojamiento', en: 'View accommodation', pt: 'Ver hospedagem' },
    VENUE: { es: 'Ver local', en: 'View venue', pt: 'Ver estabelecimento' },
    POST: { es: 'Leer nota', en: 'Read article', pt: 'Ler publicação' },
    EVENT: { es: 'Ver evento', en: 'View event', pt: 'Ver evento' },
    EXPERIENCE: { es: 'Ver experiencia', en: 'View experience', pt: 'Ver experiência' },
    PARTNER: { es: 'Ver partner', en: 'View partner', pt: 'Ver parceiro' }
} as const satisfies Record<string, Record<NewsletterCardLocale, string>>;

function isListingEntityType(entityType: string): entityType is keyof typeof CTA {
    return Object.hasOwn(CTA, entityType);
}

/**
 * Cover width in CSS pixels. The card loader crops Cloudinary covers to 320x240
 * (4:3 at 2x), so the rendered cover is 160x120.
 */
const COVER_WIDTH = 160;

/** Longest summary shown on a card; email clients cannot clamp lines. */
const SUMMARY_MAX_CHARS = 110;

/**
 * Shorten a summary to {@link SUMMARY_MAX_CHARS} at a word boundary.
 *
 * @param input.text - The plain-text summary.
 * @returns The summary, or its prefix followed by an ellipsis.
 */
export function truncateSummary({ text }: { readonly text: string }): string {
    const clean = text.trim().replace(/\s+/g, ' ');
    if (clean.length <= SUMMARY_MAX_CHARS) return clean;
    const cut = clean.slice(0, SUMMARY_MAX_CHARS);
    const lastSpace = cut.lastIndexOf(' ');
    const head = lastSpace > SUMMARY_MAX_CHARS * 0.6 ? cut.slice(0, lastSpace) : cut;
    return `${head.replace(/[\s.,;:!?-]+$/, '')}…`;
}

/** The tinted-box class lets the layout's dark-mode block repaint the fill and border. */
const cardStyle: CSSProperties = {
    border: `1px solid ${emailPalette.border}`,
    borderRadius: '8px',
    backgroundColor: emailPalette.surface
};
const coverCellStyle: CSSProperties = { width: `${COVER_WIDTH}px`, padding: '12px 0 12px 12px' };
const coverStyle: CSSProperties = {
    display: 'block',
    width: `${COVER_WIDTH}px`,
    height: 'auto',
    maxWidth: `${COVER_WIDTH}px`,
    borderRadius: '6px',
    border: 0
};
const textCellStyle: CSSProperties = { padding: '12px 16px', color: emailPalette.text };
const nameStyle: CSSProperties = {
    fontSize: '17px',
    lineHeight: '22px',
    fontWeight: 700,
    margin: '0 0 6px'
};
const summaryStyle: CSSProperties = {
    fontSize: '14px',
    lineHeight: '20px',
    color: emailPalette.mutedText,
    margin: '0 0 10px'
};
const linkStyle: CSSProperties = {
    fontSize: '14px',
    lineHeight: '20px',
    fontWeight: 700,
    color: emailPalette.link,
    textDecoration: 'none'
};

function isHttps({ url }: { readonly url: string }): boolean {
    try {
        return new URL(url).protocol === 'https:';
    } catch {
        return false;
    }
}

const sectionTitleStyle: CSSProperties = {
    fontSize: '18px',
    lineHeight: '24px',
    fontWeight: 700,
    color: emailPalette.text,
    margin: '20px 0 10px'
};

/**
 * Order a block's cards into section groups (What's New, HOS-2985).
 *
 * Grouping applies only when EVERY resolved card carries a `section` and there
 * are at least two distinct section keys; otherwise the ids keep their order and
 * no heading is produced (a recipient with a single group gets no titles, and
 * non-What's-New blocks are untouched). Groups are ordered by `rank`; inside a
 * group the incoming (newest-first) order is preserved. The heading is attached
 * to the first id of each group.
 *
 * @param input.block - The resolved block.
 * @param input.locale - Recipient locale; falls back to `es` per card.
 * @returns Ordered ids and the heading to print before each group's first id.
 */
export function groupCardIds({
    block,
    locale
}: {
    readonly block: NewsletterResolvedBlock;
    readonly locale: NewsletterCardLocale;
}): { readonly ids: readonly string[]; readonly headings: ReadonlyMap<string, string> } {
    const headings = new Map<string, string>();
    const sections = block.itemIds.map((id) => {
        const variants = Object.hasOwn(block.cards, id) ? block.cards[id] : undefined;
        return (variants?.[locale] ?? variants?.es)?.section;
    });
    const keys = new Set(sections.map((section) => section?.key));
    if (sections.some((section) => !section) || keys.size < 2) {
        return { ids: block.itemIds, headings };
    }
    const entries = block.itemIds.map((id, index) => ({
        id,
        index,
        section: sections[index] as NonNullable<(typeof sections)[number]>
    }));
    entries.sort((a, b) => a.section.rank - b.section.rank || a.index - b.index);
    let previous: string | undefined;
    for (const { id, section } of entries) {
        if (section.key !== previous) headings.set(id, section.title);
        previous = section.key;
    }
    return { ids: entries.map(({ id }) => id), headings };
}

/**
 * Render ordered cards as compact horizontal rows: a 4:3 cover on the left and
 * the name, a shortened summary and a text link on the right. Table cells only,
 * so the layout holds in Outlook and on mobile without media queries.
 */
export function DynamicBlockCards({ block, locale }: DynamicBlockCardsProps): ReactElement | null {
    if (block.hidden || block.itemIds.length === 0) return null;
    const { ids, headings } = groupCardIds({ block, locale });
    const entityType = block.entityType ?? 'ACCOMMODATION';
    const isListing = isListingEntityType(entityType);
    const cta = (isListing ? CTA[entityType] : CTA.ACCOMMODATION)[locale];

    return (
        <>
            {ids.map((id) => {
                const variants = Object.hasOwn(block.cards, id) ? block.cards[id] : undefined;
                const card = variants?.[locale] ?? variants?.es;
                if (!card) return null;
                const name = card.name.trim() ? card.name : (variants?.es?.name ?? '');
                const summary = card.summary.trim() ? card.summary : (variants?.es?.summary ?? '');
                const hasCover = card.imageUrl !== null && isHttps({ url: card.imageUrl });
                const hasLink = isHttps({ url: card.url });
                const heading = headings.get(id);
                return (
                    <Fragment key={id}>
                        {heading && <h2 style={sectionTitleStyle}>{heading}</h2>}
                        <table
                            role="presentation"
                            width="100%"
                            cellPadding={0}
                            cellSpacing={0}
                            border={0}
                            data-newsletter-card={id}
                            style={{ margin: '0 0 12px' }}
                        >
                            <tbody>
                                <tr>
                                    <td
                                        className={EMAIL_TINTED_BOX_CLASS}
                                        style={cardStyle}
                                    >
                                        <table
                                            role="presentation"
                                            width="100%"
                                            cellPadding={0}
                                            cellSpacing={0}
                                            border={0}
                                        >
                                            <tbody>
                                                <tr>
                                                    {hasCover && card.imageUrl && (
                                                        <td
                                                            width={COVER_WIDTH}
                                                            valign="top"
                                                            style={coverCellStyle}
                                                        >
                                                            {hasLink ? (
                                                                <a
                                                                    href={card.url}
                                                                    data-utm-content="dynamic-card-image"
                                                                >
                                                                    <Img
                                                                        src={card.imageUrl}
                                                                        alt={name}
                                                                        width={COVER_WIDTH}
                                                                        style={coverStyle}
                                                                    />
                                                                </a>
                                                            ) : (
                                                                <Img
                                                                    src={card.imageUrl}
                                                                    alt={name}
                                                                    width={COVER_WIDTH}
                                                                    style={coverStyle}
                                                                />
                                                            )}
                                                        </td>
                                                    )}
                                                    <td
                                                        valign="top"
                                                        style={textCellStyle}
                                                    >
                                                        <h3 style={nameStyle}>
                                                            {isListing && hasLink ? (
                                                                <a
                                                                    href={card.url}
                                                                    style={{
                                                                        ...linkStyle,
                                                                        fontSize: 'inherit',
                                                                        lineHeight: 'inherit'
                                                                    }}
                                                                    data-utm-content="dynamic-card"
                                                                >
                                                                    {name}
                                                                </a>
                                                            ) : (
                                                                name
                                                            )}
                                                        </h3>
                                                        {card.bodyHtml ? (
                                                            <div
                                                                style={summaryStyle}
                                                                // biome-ignore lint/security/noDangerouslySetInnerHtml: sanitize again at the email rendering boundary.
                                                                dangerouslySetInnerHTML={{
                                                                    // nosemgrep: typescript.react.security.audit.react-dangerouslysetinnerhtml.react-dangerouslysetinnerhtml -- sanitised via sanitizeEmailHtml (allowlist) at the email rendering boundary
                                                                    __html: sanitizeEmailHtml(
                                                                        card.bodyHtml
                                                                    )
                                                                }}
                                                            />
                                                        ) : (
                                                            <p style={summaryStyle}>
                                                                {truncateSummary({ text: summary })}
                                                            </p>
                                                        )}
                                                        {hasLink && (
                                                            <a
                                                                href={card.url}
                                                                style={linkStyle}
                                                                data-utm-content="dynamic-card"
                                                            >
                                                                {`${cta} →`}
                                                            </a>
                                                        )}
                                                    </td>
                                                </tr>
                                            </tbody>
                                        </table>
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                    </Fragment>
                );
            })}
        </>
    );
}
