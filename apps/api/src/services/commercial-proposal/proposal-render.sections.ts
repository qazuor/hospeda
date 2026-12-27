/**
 * @module services/commercial-proposal/proposal-render.sections
 *
 * The sections of the commercial proposal PDF (HOS-3280, spec section 9), laid
 * out top-down on a page flow. Each one receives only {@link ProposalPrintable}.
 */

import { emailPalette } from '@repo/email';
import { degrees, type PDFImage, type PDFPage } from 'pdf-lib';
import {
    COLOR,
    CONTENT_WIDTH,
    drawBox,
    drawRule,
    drawText,
    type Fonts,
    hex,
    LEADING,
    MARGIN,
    PAGE_HEIGHT,
    PAGE_WIDTH,
    type PageFlow,
    wrapText
} from '../pdf-kit';
import type { ProposalPrintable, ProposalVerticalBlock } from './proposal-content';

/** Height the footer keeps free at the bottom of every page. */
export const FOOTER_RESERVE = 76;

/** Smallest type of the document: the conditions stay legible. */
const CONDITIONS_SIZE = 8.5;

const BODY_SIZE = 10.5;

/** Size of the group subtitles inside a vertical. */
const GROUP_SIZE = 9;

/** Size of a section title. */
const TITLE_SIZE = 13;

/** Line height of a group subtitle. */
const GROUP_LINE = GROUP_SIZE * LEADING;

/** Gap a section title leaves before its content. */
const TITLE_TRAIL = 2;

/** Gap a group subtitle leaves before its first bullet. */
const GROUP_TRAIL = 1;

/** Gap before a group subtitle. */
const GROUP_LEAD = 3;

/** Height a heading must reserve so the first bullet of `items` stays with it. */
function firstBulletReserve(flow: PageFlow, items: readonly string[]): number {
    if (items.length === 0) return 0;
    return flow.measureFirstItem({ items, size: BODY_SIZE });
}

/**
 * Conditions gray: `neutral[600]` from the palette the PDF already draws with.
 * Darker than `COLOR.muted` and 8.45:1 on white, well over the 4.5:1 AA floor.
 */
export const CONDITIONS_COLOR = hex(emailPalette.userFooterMutedText);

/** Logo, brand, title, number, version and the two dates. */
export function drawHeader({
    flow,
    printable,
    logo,
    brand
}: {
    readonly flow: PageFlow;
    readonly printable: ProposalPrintable;
    readonly logo: PDFImage;
    readonly brand: string;
}): void {
    const { header } = printable;
    flow.block({
        height: 100,
        draw: ({ page, y, fonts }) => {
            const pen = { page, fonts };
            const right = PAGE_WIDTH - MARGIN;
            page.drawImage(logo, {
                x: MARGIN,
                y: PAGE_HEIGHT - y - 40,
                width: 40,
                height: 40
            });
            drawText(pen, { value: brand, x: MARGIN + 50, y: y + 27, size: 18, bold: true });
            drawText(pen, {
                value: header.title,
                x: right,
                y: y + 16,
                size: 18,
                bold: true,
                align: 'right'
            });
            drawText(pen, {
                value: `${header.number} ${header.version}`,
                x: right,
                y: y + 34,
                size: 12,
                bold: true,
                color: COLOR.accent,
                align: 'right'
            });
            [header.issuedAt, header.validUntil].forEach((field, index) => {
                drawText(pen, {
                    value: `${field.label}: ${field.value}`,
                    x: right,
                    y: y + 52 + index * 14,
                    size: 10,
                    color: COLOR.muted,
                    align: 'right'
                });
            });
            drawBox(pen, {
                x: MARGIN,
                y: y + 80,
                width: CONTENT_WIDTH,
                height: 3,
                color: COLOR.accent
            });
        }
    });
}

/** A section title that never stays alone at the bottom of a page. */
function drawTitle(flow: PageFlow, text: string, keepWithNext = 0): void {
    flow.spacer({ height: 10 });
    flow.heading({ text, size: TITLE_SIZE, color: COLOR.band, keepWithNext });
    flow.spacer({ height: TITLE_TRAIL });
}

/** A small group subtitle that never stays alone at the bottom of a page. */
function drawGroupTitle(flow: PageFlow, text: string, keepWithNext = 0): void {
    flow.spacer({ height: GROUP_LEAD });
    flow.heading({ text, size: GROUP_SIZE, color: COLOR.muted, keepWithNext });
    flow.spacer({ height: GROUP_TRAIL });
}

/** Who the proposal is for. The email is not printed. */
export function drawPreparedFor(flow: PageFlow, printable: ProposalPrintable): void {
    const { title, name, company } = printable.preparedFor;
    // Keep with the first line of the name, drawn at 12 pt.
    drawTitle(flow, title, TITLE_TRAIL + 12 * LEADING);
    flow.paragraph({ text: name, size: 12, bold: true });
    if (company) flow.paragraph({ text: company, size: BODY_SIZE, color: COLOR.muted });
}

/** Features, limits and complements of one vertical. */
export function drawVertical(flow: PageFlow, block: ProposalVerticalBlock): void {
    const groups = [
        {
            title: block.groupTitles.features,
            items: block.features.map(({ label, quota }) =>
                quota === null ? label : `${label}: ${quota}`
            )
        },
        {
            title: block.groupTitles.limits,
            items: block.limits.map(({ label, value }) => `${label}: ${value}`)
        },
        {
            title: block.groupTitles.complements,
            items: block.complements.map(({ name, quantity }) => `${name} ${quantity}`)
        }
    ];
    const first = groups.find((group) => group.items.length > 0);
    // The section title stays with the first group's subtitle and its first bullet.
    const titleReserve = first
        ? TITLE_TRAIL +
          GROUP_LEAD +
          GROUP_LINE +
          GROUP_TRAIL +
          firstBulletReserve(flow, first.items)
        : 0;
    drawTitle(flow, block.title, titleReserve);
    for (const group of groups) {
        if (group.items.length === 0) continue;
        drawGroupTitle(flow, group.title, GROUP_TRAIL + firstBulletReserve(flow, group.items));
        flow.list({ items: group.items, size: BODY_SIZE, keepTogether: true });
        flow.spacer({ height: 4 });
    }
}

/** The free text items, when there are any. */
export function drawAlsoIncluded(flow: PageFlow, printable: ProposalPrintable): void {
    if (!printable.alsoIncluded) return;
    const { items } = printable.alsoIncluded;
    drawTitle(flow, printable.alsoIncluded.title, TITLE_TRAIL + firstBulletReserve(flow, items));
    flow.list({ items, size: BODY_SIZE, keepTogether: true });
}

/** The total on a highlighted box that never splits. */
export function drawTotal(flow: PageFlow, printable: ProposalPrintable): void {
    const { total } = printable;
    flow.spacer({ height: 14 });
    flow.block({
        height: 74,
        draw: ({ page, y, fonts }) => {
            const pen = { page, fonts };
            const onBand = { color: COLOR.onBand } as const;
            const left = MARGIN + 16;
            const right = PAGE_WIDTH - MARGIN - 16;
            drawBox(pen, { x: MARGIN, y, width: CONTENT_WIDTH, height: 66, color: COLOR.band });
            drawText(pen, {
                value: total.label,
                x: left,
                y: y + 30,
                size: 14,
                bold: true,
                ...onBand
            });
            drawText(pen, {
                value: total.amount,
                x: right,
                y: y + 30,
                size: 20,
                bold: true,
                align: 'right',
                ...onBand
            });
            drawText(pen, {
                value: total.period,
                x: right,
                y: y + 50,
                size: 11,
                align: 'right',
                ...onBand
            });
            drawText(pen, {
                value: `${total.paymentMethod.label}: ${total.paymentMethod.value}`,
                x: left,
                y: y + 50,
                size: 10,
                ...onBand
            });
            drawBox(pen, {
                x: MARGIN,
                y: y + 66,
                width: CONTENT_WIDTH,
                height: 3,
                color: COLOR.orange
            });
        }
    });
}

/** The general conditions, in smaller type and a darker gray. */
export function drawConditions(flow: PageFlow, printable: ProposalPrintable): void {
    drawTitle(flow, printable.conditions.title, TITLE_TRAIL + CONDITIONS_SIZE * LEADING);
    flow.paragraph({
        text: printable.conditions.text,
        size: CONDITIONS_SIZE,
        color: CONDITIONS_COLOR
    });
}

/** Contact, number with version and "page X of Y" at the bottom of one page. */
export function drawFooter({
    page,
    fonts,
    printable,
    index,
    total
}: {
    readonly page: PDFPage;
    readonly fonts: Fonts;
    readonly printable: ProposalPrintable;
    readonly index: number;
    readonly total: number;
}): void {
    const pen = { page, fonts };
    const { footer } = printable;
    const top = PAGE_HEIGHT - FOOTER_RESERVE + 20;
    drawRule(pen, { x: MARGIN, y: top, width: CONTENT_WIDTH });
    let y = top + 15;
    for (const line of wrapText({
        text: footer.contact.join('   ·   '),
        font: fonts.regular,
        size: 9,
        maxWidth: CONTENT_WIDTH
    })) {
        drawText(pen, {
            value: line,
            x: PAGE_WIDTH / 2,
            y,
            size: 9,
            color: COLOR.muted,
            align: 'center'
        });
        y += 9 * LEADING;
    }
    drawText(pen, { value: footer.reference, x: MARGIN, y: y + 6, size: 9, color: COLOR.muted });
    drawText(pen, {
        value: footer.pageOf({ page: index + 1, pages: total }),
        x: PAGE_WIDTH - MARGIN,
        y: y + 6,
        size: 9,
        color: COLOR.muted,
        align: 'right'
    });
}

/** A translucent diagonal word over the whole page. */
export function drawWatermark({
    page,
    fonts,
    text
}: {
    readonly page: PDFPage;
    readonly fonts: Fonts;
    readonly text: string;
}): void {
    const size = 90;
    const width = fonts.bold.widthOfTextAtSize(text, size);
    const angle = 45;
    const half = width / 2 / Math.SQRT2;
    page.drawText(text, {
        x: PAGE_WIDTH / 2 - half + size / 4,
        y: PAGE_HEIGHT / 2 - half - size / 4,
        size,
        font: fonts.bold,
        color: COLOR.muted,
        rotate: degrees(angle),
        opacity: 0.15
    });
}
