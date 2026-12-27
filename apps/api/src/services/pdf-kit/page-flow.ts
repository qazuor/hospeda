import { PageSizes, type PDFDocument, type PDFPage, type RGB } from 'pdf-lib';
import { toDrawableText, wrapText } from '../listing-brochure/brochure-render.js';
import { COLOR, CONTENT_WIDTH, drawText, type Fonts, LEADING, MARGIN } from './pdf-kit.js';

/** Current top-down drawing position exposed by a page flow. */
export interface PageFlowCursor {
    readonly page: PDFPage;
    readonly y: number;
}

/** Configuration for a page flow. */
export interface CreatePageFlowInput {
    readonly doc: PDFDocument;
    readonly fonts: Fonts;
    readonly topMargin: number;
    readonly bottomReserve: number;
}

/** Shared text options for paragraphs, headings and lists. */
export interface PageFlowTextInput {
    readonly text: string;
    readonly x?: number;
    readonly width?: number;
    readonly size?: number;
    readonly lineHeight?: number;
    readonly bold?: boolean;
    readonly color?: RGB;
}

/** Heading options. `true` reserves one line; a number reserves an exact following block height. */
export interface PageFlowHeadingInput extends PageFlowTextInput {
    readonly keepWithNext?: boolean | number;
}

/** Options for a list whose items may wrap across pages. */
export interface PageFlowListInput extends Omit<PageFlowTextInput, 'text'> {
    readonly items: readonly string[];
    readonly marker?: string;
    readonly markerGap?: number;
    /**
     * Keep each bullet whole: if one does not fit in the remaining space it
     * moves to the next page instead of splitting. A bullet taller than a page
     * still splits.
     */
    readonly keepTogether?: boolean;
}

/** Context passed to an indivisible block's drawing callback. */
export interface PageFlowBlockContext {
    readonly page: PDFPage;
    readonly y: number;
    readonly fonts: Fonts;
}

/** An indivisible block measured before it is drawn. */
export interface PageFlowBlockInput {
    readonly height: number;
    readonly draw: (context: PageFlowBlockContext) => void;
}

/** Input for advancing the flow without drawing. */
export interface PageFlowSpacerInput {
    readonly height: number;
}

/** Final page callback, invoked only after the total page count is known. */
export interface PageFlowFinishInput {
    readonly footer: (page: PDFPage, index: number, total: number) => void;
}

/** Stateful operations for laying out top-down PDF content. */
export interface PageFlow {
    readonly cursor: PageFlowCursor;
    paragraph(input: PageFlowTextInput): void;
    list(input: PageFlowListInput): void;
    heading(input: PageFlowHeadingInput): void;
    block(input: PageFlowBlockInput): void;
    spacer(input: PageFlowSpacerInput): void;
    finish(input: PageFlowFinishInput): void;
    /**
     * Height the first item of `input` would occupy, so a heading can reserve
     * it and never stay alone at the bottom. A bullet taller than a page is
     * measured as its first two lines.
     */
    measureFirstItem(input: PageFlowListInput): number;
}

interface ResolvedTextStyle {
    readonly x: number;
    readonly width: number;
    readonly size: number;
    readonly lineHeight: number;
    readonly bold: boolean;
    readonly color: RGB;
}

const DEFAULT_SIZE = 11;

function assertNonNegative(input: { name: string; value: number }): void {
    if (!Number.isFinite(input.value) || input.value < 0) {
        throw new Error(`Page flow ${input.name} must be a finite non-negative number`);
    }
}

function resolveTextStyle(input: PageFlowTextInput): ResolvedTextStyle {
    const size = input.size ?? DEFAULT_SIZE;
    const lineHeight = input.lineHeight ?? size * LEADING;
    const width = input.width ?? CONTENT_WIDTH;
    if (!Number.isFinite(size) || size <= 0) {
        throw new Error('Page flow text size must be a finite positive number');
    }
    if (!Number.isFinite(lineHeight) || lineHeight <= 0) {
        throw new Error('Page flow line height must be a finite positive number');
    }
    if (!Number.isFinite(width) || width <= 0) {
        throw new Error('Page flow text width must be a finite positive number');
    }
    return {
        x: input.x ?? MARGIN,
        width,
        size,
        lineHeight,
        bold: input.bold ?? false,
        color: input.color ?? COLOR.text
    };
}

function wrapParagraphs(input: {
    readonly text: string;
    readonly font: Fonts['regular'];
    readonly size: number;
    readonly width: number;
}): readonly string[] {
    return input.text.split(/\r?\n/).flatMap((paragraph) => {
        const lines = wrapText({
            text: paragraph,
            font: input.font,
            size: input.size,
            maxWidth: input.width
        });
        return lines.length > 0 ? lines : [''];
    });
}

/**
 * Creates an A4 page flow that measures content before drawing it.
 *
 * Text uses top-down coordinates, splits only between lines, and opens pages
 * before entering the footer reserve. Footer indexes are zero-based.
 */
export function createPageFlow(input: CreatePageFlowInput): PageFlow {
    assertNonNegative({ name: 'top margin', value: input.topMargin });
    assertNonNegative({ name: 'bottom reserve', value: input.bottomReserve });

    const pageHeight = PageSizes.A4[1];
    const usableHeight = pageHeight - input.topMargin - input.bottomReserve;
    if (usableHeight <= 0) {
        throw new Error('Page flow margins leave no usable page height');
    }

    const pages: PDFPage[] = [];
    let page = input.doc.addPage(PageSizes.A4);
    let y = input.topMargin;
    let finished = false;
    pages.push(page);

    const assertOpen = (): void => {
        if (finished) throw new Error('Page flow is already finished');
    };

    const addPage = (): void => {
        page = input.doc.addPage(PageSizes.A4);
        pages.push(page);
        y = input.topMargin;
    };

    const ensureFits = (height: number, kind: string): void => {
        assertNonNegative({ name: `${kind} height`, value: height });
        if (height > usableHeight) {
            throw new Error(
                `Page flow ${kind} height ${height} exceeds usable page height ${usableHeight}`
            );
        }
        if (y + height > pageHeight - input.bottomReserve) addPage();
    };

    const drawLine = (line: string, style: ResolvedTextStyle): void => {
        if (!line) {
            y = Math.min(y + style.lineHeight, pageHeight - input.bottomReserve);
            return;
        }
        ensureFits(style.lineHeight, 'line');
        drawText(
            { page, fonts: input.fonts },
            {
                value: line,
                x: style.x,
                y: y + style.size,
                size: style.size,
                bold: style.bold,
                color: style.color
            }
        );
        y += style.lineHeight;
    };

    const paragraph = (paragraphInput: PageFlowTextInput): void => {
        assertOpen();
        const style = resolveTextStyle(paragraphInput);
        const font = style.bold ? input.fonts.bold : input.fonts.regular;
        for (const line of wrapParagraphs({
            text: paragraphInput.text,
            font,
            size: style.size,
            width: style.width
        })) {
            drawLine(line, style);
        }
    };

    const heading = (headingInput: PageFlowHeadingInput): void => {
        assertOpen();
        const style = resolveTextStyle({ ...headingInput, bold: headingInput.bold ?? true });
        const font = style.bold ? input.fonts.bold : input.fonts.regular;
        const lines = wrapParagraphs({
            text: headingInput.text,
            font,
            size: style.size,
            width: style.width
        });
        const nextHeight =
            typeof headingInput.keepWithNext === 'number'
                ? headingInput.keepWithNext
                : headingInput.keepWithNext
                  ? style.lineHeight
                  : 0;
        assertNonNegative({ name: 'heading keep-with-next', value: nextHeight });
        const reservation = lines.length * style.lineHeight + nextHeight;
        if (reservation <= usableHeight) ensureFits(reservation, 'heading reservation');
        for (const line of lines) drawLine(line, style);
    };

    const listGeometry = (
        listInput: PageFlowListInput
    ): {
        readonly style: ResolvedTextStyle;
        readonly font: Fonts['regular'];
        readonly marker: string;
        readonly markerWidth: number;
        readonly itemWidth: number;
    } => {
        const style = resolveTextStyle({ ...listInput, text: '' });
        const font = style.bold ? input.fonts.bold : input.fonts.regular;
        const marker = toDrawableText({ text: listInput.marker ?? '•', font });
        const markerGap = listInput.markerGap ?? 6;
        assertNonNegative({ name: 'list marker gap', value: markerGap });
        const markerWidth = font.widthOfTextAtSize(marker, style.size) + markerGap;
        const itemWidth = style.width - markerWidth;
        if (itemWidth <= 0) throw new Error('Page flow list marker leaves no width for item text');
        return { style, font, marker, markerWidth, itemWidth };
    };

    const measureFirstItem = (listInput: PageFlowListInput): number => {
        const { style, font, itemWidth } = listGeometry(listInput);
        const item = listInput.items[0];
        if (item === undefined) return 0;
        const lines = wrapParagraphs({ text: item, font, size: style.size, width: itemWidth });
        const full = lines.length * style.lineHeight;
        // A bullet taller than a page is reserved only for its first two lines.
        return full <= usableHeight ? full : 2 * style.lineHeight;
    };

    const list = (listInput: PageFlowListInput): void => {
        assertOpen();
        const { style, font, marker, markerWidth, itemWidth } = listGeometry(listInput);

        for (const item of listInput.items) {
            const lines = wrapParagraphs({ text: item, font, size: style.size, width: itemWidth });
            if (listInput.keepTogether && lines.length > 0) {
                const itemHeight = lines.length * style.lineHeight;
                if (itemHeight <= usableHeight) ensureFits(itemHeight, 'list item');
            }
            lines.forEach((line, index) => {
                // An empty continuation line is only spacing and must not open a page.
                if (line || index === 0) ensureFits(style.lineHeight, 'line');
                if (index === 0) {
                    drawText(
                        { page, fonts: input.fonts },
                        {
                            value: marker,
                            x: style.x,
                            y: y + style.size,
                            size: style.size,
                            bold: style.bold,
                            color: style.color
                        }
                    );
                }
                drawLine(line, { ...style, x: style.x + markerWidth, width: itemWidth });
            });
        }
    };

    const block = (blockInput: PageFlowBlockInput): void => {
        assertOpen();
        ensureFits(blockInput.height, 'block');
        blockInput.draw({ page, y, fonts: input.fonts });
        y += blockInput.height;
    };

    const spacer = (spacerInput: PageFlowSpacerInput): void => {
        assertOpen();
        assertNonNegative({ name: 'spacer height', value: spacerInput.height });
        y = Math.min(y + spacerInput.height, pageHeight - input.bottomReserve);
    };

    const finish = (finishInput: PageFlowFinishInput): void => {
        assertOpen();
        finished = true;
        const total = pages.length;
        pages.forEach((flowPage, index) => {
            finishInput.footer(flowPage, index, total);
        });
    };

    return {
        get cursor() {
            return { page, y };
        },
        paragraph,
        list,
        heading,
        block,
        spacer,
        finish,
        measureFirstItem
    };
}
