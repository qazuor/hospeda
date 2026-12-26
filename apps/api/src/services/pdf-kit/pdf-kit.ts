import { emailPalette } from '@repo/email';
import { PageSizes, type PDFFont, type PDFPage, type RGB, rgb } from 'pdf-lib';
import { toDrawableText, wrapText } from '../listing-brochure/brochure-render.js';

/** A4 page width in points. */
export const PAGE_WIDTH = PageSizes.A4[0];

/** A4 page height in points. */
export const PAGE_HEIGHT = PageSizes.A4[1];

/** Standard printable margin in points. */
export const MARGIN = 48;

/** Width available between the standard page margins. */
export const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;

/** Default line-height multiplier for printable documents. */
export const LEADING = 1.35;

/** Converts a six-digit CSS hex colour to a pdf-lib colour. */
export function hex(value: string): RGB {
    const n = Number.parseInt(value.slice(1), 16);
    return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/** Brand colours shared by Hospeda printable documents. */
export const COLOR = {
    band: hex(emailPalette.brandStrong),
    accent: hex(emailPalette.brand),
    teal: hex(emailPalette.accentTeal),
    orange: hex(emailPalette.accentOrange),
    text: hex(emailPalette.text),
    muted: hex(emailPalette.mutedText),
    rule: hex(emailPalette.userFooterRule),
    tint: hex(emailPalette.userFooterBackground),
    onBand: hex(emailPalette.surface)
} as const;

/** Standard regular and bold faces used by a printable document. */
export interface Fonts {
    readonly regular: PDFFont;
    readonly bold: PDFFont;
}

/** Drawing context shared by the PDF primitives. */
export interface Pen {
    readonly page: PDFPage;
    readonly fonts: Fonts;
}

/** Input for drawing one top-down text line. */
export interface DrawTextInput {
    readonly value: string;
    readonly x: number;
    readonly y: number;
    readonly size: number;
    readonly bold?: boolean;
    readonly color?: RGB;
    readonly align?: 'left' | 'right' | 'center';
}

/** Input for drawing one top-down filled rectangle. */
export interface DrawBoxInput {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly color: RGB;
}

/** Input for drawing one top-down horizontal rule. */
export interface DrawRuleInput {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly color?: RGB;
}

/** Input for wrapping and limiting text to a fixed number of lines. */
export interface FitLinesInput {
    readonly value: string;
    readonly size: number;
    readonly maxWidth: number;
    readonly maxLines: number;
    readonly bold?: boolean;
}

/** Draws one line with its baseline measured from the top of the page. */
export function drawText(pen: Pen, input: DrawTextInput): void {
    const font = input.bold ? pen.fonts.bold : pen.fonts.regular;
    const drawable = toDrawableText({ text: input.value, font });
    const width = font.widthOfTextAtSize(drawable, input.size);
    const x =
        input.align === 'right'
            ? input.x - width
            : input.align === 'center'
              ? input.x - width / 2
              : input.x;
    pen.page.drawText(drawable, {
        x,
        y: PAGE_HEIGHT - input.y,
        size: input.size,
        font,
        color: input.color ?? COLOR.text
    });
}

/** Draws a filled rectangle whose top edge is measured from the top of the page. */
export function drawBox(pen: Pen, input: DrawBoxInput): void {
    pen.page.drawRectangle({
        x: input.x,
        y: PAGE_HEIGHT - input.y - input.height,
        width: input.width,
        height: input.height,
        color: input.color
    });
}

/** Draws a horizontal rule whose position is measured from the top of the page. */
export function drawRule(pen: Pen, input: DrawRuleInput): void {
    pen.page.drawLine({
        start: { x: input.x, y: PAGE_HEIGHT - input.y },
        end: { x: input.x + input.width, y: PAGE_HEIGHT - input.y },
        thickness: 0.75,
        color: input.color ?? COLOR.rule
    });
}

/** Wraps and caps text, ending a truncated final line with an ellipsis. */
export function fitLines(pen: Pen, input: FitLinesInput): string[] {
    const font = input.bold ? pen.fonts.bold : pen.fonts.regular;
    const lines = wrapText({
        text: input.value,
        font,
        size: input.size,
        maxWidth: input.maxWidth
    });
    if (lines.length <= input.maxLines) return lines;
    const kept = lines.slice(0, input.maxLines);
    let last = kept[input.maxLines - 1] ?? '';
    const tooWide = (candidate: string) =>
        font.widthOfTextAtSize(toDrawableText({ text: `${candidate}…`, font }), input.size) >
        input.maxWidth;
    while (last.length > 1 && tooWide(last)) last = last.slice(0, -1);
    kept[input.maxLines - 1] = `${last.trimEnd()}…`;
    return kept;
}
