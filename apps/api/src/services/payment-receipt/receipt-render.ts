/**
 * Lays a payment receipt out on one portrait A4 page (HOS-2566, redesigned with
 * Hospeda's identity in HOS-2682).
 *
 * Structure, taken from the references the owner chose: a header with the logo
 * and a colour band, a big title, two columns (who paid / number and dates), a
 * concepts table with a coloured header row, the subtotal and one discount line
 * per promo (when the receipt's HOS-2687 snapshot proved them), the total on a
 * highlighted band, a payment-details section, and a footer with Hospeda's
 * contact data.
 *
 * What the page SAYS comes from {@link buildReceiptContent}; this module only
 * places it. Colours are the brand's own, from `@repo/design-tokens` (through
 * the email palette `@repo/email` re-exports, the hex form of those tokens);
 * the mark is the owner's isotipo. The faces are the standard Helvetica pair:
 * the brand's Roboto/Geologica would need a font-embedding dependency the API
 * does not carry.
 *
 * The mechanism is the one every printable this API emits uses: `pdf-lib`, one
 * page. `toDrawableText` and `wrapText` come through the shared PDF kit rather
 * than being copied: the WinAnsi substitution rule is a correctness property (a payer
 * name the face cannot encode would raise inside `pdf-lib` and answer a 500).
 *
 * Determinism: same receipt, same bytes. Nothing reads the clock; the document
 * dates are pinned to the epoch.
 *
 * @module services/payment-receipt/receipt-render
 */

import { PDFDocument, type PDFImage, StandardFonts } from 'pdf-lib';
import {
    COLOR,
    CONTENT_WIDTH,
    drawBox,
    drawRule,
    drawText,
    type Fonts,
    fitLines,
    LEADING,
    MARGIN,
    PAGE_HEIGHT,
    PAGE_WIDTH,
    type Pen,
    wrapText
} from '../pdf-kit/index.js';
import { buildReceiptContent, type ReceiptContent } from './receipt-content.js';
import { RECEIPT_COPY, RECEIPT_NON_FISCAL_NOTICE } from './receipt-copy.js';
import { EMPTY_RECEIPT_DETAILS, type ReceiptDetails } from './receipt-details-read.js';
import { getReceiptLogoPng } from './receipt-logo.js';
import type { OwnReceipt } from './receipt-read.js';

/** Header: colour band, isotipo, wordmark, tagline, title and number. */
function drawHeader(pen: Pen, input: { content: ReceiptContent; logo: PDFImage }): number {
    drawBox(pen, { x: 0, y: 0, width: PAGE_WIDTH, height: 14, color: COLOR.band });
    drawBox(pen, { x: PAGE_WIDTH - 150, y: 0, width: 90, height: 14, color: COLOR.teal });
    drawBox(pen, { x: PAGE_WIDTH - 60, y: 0, width: 60, height: 14, color: COLOR.orange });

    const logoSize = 50;
    pen.page.drawImage(input.logo, {
        x: MARGIN,
        y: PAGE_HEIGHT - 44 - logoSize,
        width: logoSize,
        height: logoSize
    });
    const wordX = MARGIN + logoSize + 10;
    drawText(pen, {
        value: RECEIPT_COPY.brand,
        x: wordX,
        y: 72,
        size: 24,
        bold: true,
        // Owner decision (HOS-2682): the wordmark is black, the token text colour.
        color: COLOR.text
    });
    drawText(pen, {
        value: RECEIPT_COPY.tagline,
        x: wordX + 1,
        y: 88,
        size: 9.5,
        color: COLOR.muted
    });

    const right = PAGE_WIDTH - MARGIN;
    drawText(pen, {
        value: RECEIPT_COPY.title,
        x: right,
        y: 70,
        size: 22,
        bold: true,
        align: 'right'
    });
    drawText(pen, {
        value: input.content.numberLabel,
        x: right,
        y: 90,
        size: 12,
        bold: true,
        color: COLOR.accent,
        align: 'right'
    });

    drawBox(pen, { x: MARGIN, y: 112, width: CONTENT_WIDTH, height: 3, color: COLOR.accent });
    return 142;
}

/** Two columns: who paid on the left, number and dates on the right. */
function drawParties(pen: Pen, input: { content: ReceiptContent; top: number }): number {
    const leftWidth = CONTENT_WIDTH * 0.56;
    const rightX = MARGIN + leftWidth + 24;
    const rightWidth = PAGE_WIDTH - MARGIN - rightX;

    let left = input.top;
    const block = (label: string, lines: readonly string[]) => {
        if (lines.length === 0) return;
        drawText(pen, {
            value: label.toUpperCase(),
            x: MARGIN,
            y: left,
            size: 9,
            bold: true,
            color: COLOR.accent
        });
        left += 18;
        lines.forEach((value, index) => {
            const first = index === 0;
            const size = first ? 12.5 : 10;
            for (const line of fitLines(pen, {
                value,
                size,
                maxWidth: leftWidth,
                maxLines: 2,
                bold: first
            })) {
                drawText(pen, {
                    value: line,
                    x: MARGIN,
                    y: left,
                    size,
                    bold: first,
                    color: first ? COLOR.text : COLOR.muted
                });
                left += size * LEADING;
            }
            left += 2;
        });
        left += 10;
    };
    block(RECEIPT_COPY.paidBy, input.content.paidBy);
    block(RECEIPT_COPY.account, input.content.account);

    let right = input.top;
    for (const field of input.content.meta) {
        drawText(pen, { value: field.label, x: rightX, y: right, size: 9.5, color: COLOR.muted });
        drawText(pen, {
            value: field.value,
            x: PAGE_WIDTH - MARGIN,
            y: right,
            size: 10.5,
            bold: true,
            align: 'right'
        });
        right += 6;
        drawRule(pen, { x: rightX, y: right, width: rightWidth });
        right += 15;
    }
    return Math.max(left, right) + 8;
}

/** Concepts table: coloured header row and the one concept row. */
function drawTable(pen: Pen, input: { content: ReceiptContent; top: number }): number {
    const { line } = input.content;
    const conceptWidth = CONTENT_WIDTH * 0.5;
    const periodX = MARGIN + conceptWidth + 12;
    const amountRight = PAGE_WIDTH - MARGIN - 12;
    const onBand = { size: 10, bold: true, color: COLOR.onBand } as const;

    drawBox(pen, { x: MARGIN, y: input.top, width: CONTENT_WIDTH, height: 26, color: COLOR.band });
    const headY = input.top + 17;
    drawText(pen, { value: RECEIPT_COPY.tableConcept, x: MARGIN + 12, y: headY, ...onBand });
    drawText(pen, { value: RECEIPT_COPY.tablePeriod, x: periodX, y: headY, ...onBand });
    drawText(pen, {
        value: RECEIPT_COPY.tableAmount,
        x: amountRight,
        y: headY,
        ...onBand,
        align: 'right'
    });

    const innerWidth = conceptWidth - 12;
    const titleLines = fitLines(pen, {
        value: line.title,
        size: 11,
        maxWidth: innerWidth,
        maxLines: 2,
        bold: true
    });
    const subtitleLines = line.subtitle
        ? fitLines(pen, { value: line.subtitle, size: 9.5, maxWidth: innerWidth, maxLines: 2 })
        : [];
    const detailLines = [
        ...subtitleLines,
        ...(line.included ?? []).flatMap((value) =>
            fitLines(pen, { value, size: 9.5, maxWidth: innerWidth, maxLines: 2 })
        )
    ];
    const rowHeight = Math.max(40, 16 + titleLines.length * 15 + detailLines.length * 13);
    const rowTop = input.top + 26;
    drawBox(pen, {
        x: MARGIN,
        y: rowTop,
        width: CONTENT_WIDTH,
        height: rowHeight,
        color: COLOR.tint
    });

    let y = rowTop + 20;
    for (const value of titleLines) {
        drawText(pen, { value, x: MARGIN + 12, y, size: 11, bold: true });
        y += 15;
    }
    for (const value of detailLines) {
        drawText(pen, { value, x: MARGIN + 12, y, size: 9.5, color: COLOR.muted });
        y += 13;
    }
    if (line.period) drawText(pen, { value: line.period, x: periodX, y: rowTop + 20, size: 10 });
    if (line.amount) {
        drawText(pen, {
            value: line.amount,
            x: amountRight,
            y: rowTop + 20,
            size: 11,
            bold: true,
            align: 'right'
        });
    }
    drawRule(pen, { x: MARGIN, y: rowTop + rowHeight, width: CONTENT_WIDTH, color: COLOR.band });
    return rowTop + rowHeight + 22;
}

/**
 * The paid total on a highlighted band, preceded (HOS-2687) by the subtotal and
 * one discount line per promo code when the receipt's snapshot proved them.
 */
function drawTotals(pen: Pen, input: { content: ReceiptContent; top: number }): number {
    const width = 270;
    const x = PAGE_WIDTH - MARGIN - width;
    const { total, breakdown, refund } = input.content;
    let y = input.top;
    if (breakdown) {
        const rows = [breakdown.subtotal, ...breakdown.discounts];
        for (const row of rows) {
            const [label = ''] = fitLines(pen, {
                value: row.label,
                size: 10,
                maxWidth: width - 120,
                maxLines: 1
            });
            drawText(pen, { value: label, x: x + 12, y: y + 12, size: 10, color: COLOR.muted });
            drawText(pen, {
                value: row.value,
                x: x + width - 12,
                y: y + 12,
                size: 10.5,
                bold: true,
                align: 'right'
            });
            y += 20;
        }
        drawRule(pen, { x, y: y - 2, width });
        y += 8;
    }
    drawBox(pen, { x, y, width, height: 34, color: COLOR.band });
    drawText(pen, {
        value: total.label,
        x: x + 12,
        y: y + 21,
        size: 11,
        bold: true,
        color: COLOR.onBand
    });
    if (total.value) {
        drawText(pen, {
            value: total.value,
            x: x + width - 12,
            y: y + 22,
            size: 14,
            bold: true,
            color: COLOR.onBand,
            align: 'right'
        });
    }
    drawBox(pen, { x, y: y + 34, width, height: 3, color: COLOR.orange });
    y += 60;
    return refund ? drawRefund(pen, { refund, x, width, top: y - 12 }) : y;
}

/** The refund block (HOS-3027): its title, then one label/value row each, under the total band. */
function drawRefund(
    pen: Pen,
    input: {
        refund: NonNullable<ReceiptContent['refund']>;
        x: number;
        width: number;
        top: number;
    }
): number {
    let y = input.top;
    drawText(pen, {
        value: input.refund.title,
        x: input.x + 12,
        y: y + 12,
        size: 11,
        bold: true,
        color: COLOR.band
    });
    y += 22;
    for (const row of input.refund.rows) {
        drawText(pen, {
            value: row.label,
            x: input.x + 12,
            y: y + 12,
            size: 10,
            color: COLOR.muted
        });
        drawText(pen, {
            value: row.value,
            x: input.x + input.width - 12,
            y: y + 12,
            size: 10.5,
            bold: true,
            align: 'right'
        });
        y += 18;
    }
    drawRule(pen, { x: input.x, y: y + 4, width: input.width });
    return y + 30;
}

/** "Datos del pago" and the non-fiscal notice. */
function drawPayment(pen: Pen, input: { content: ReceiptContent; top: number }): void {
    const labelWidth = 120;
    drawText(pen, {
        value: RECEIPT_COPY.paymentDetails,
        x: MARGIN,
        y: input.top,
        size: 13,
        bold: true,
        color: COLOR.band
    });
    drawRule(pen, { x: MARGIN, y: input.top + 8, width: CONTENT_WIDTH });
    let y = input.top + 28;
    for (const field of input.content.payment) {
        drawText(pen, { value: field.label, x: MARGIN, y, size: 10, color: COLOR.muted });
        const lines = fitLines(pen, {
            value: field.value,
            size: 10.5,
            maxWidth: CONTENT_WIDTH - labelWidth,
            maxLines: 2,
            bold: true
        });
        for (const value of lines) {
            drawText(pen, { value, x: MARGIN + labelWidth, y, size: 10.5, bold: true });
            y += 10.5 * LEADING;
        }
        y += 5;
    }

    y += 12;
    const noticeLines = wrapText({
        text: RECEIPT_NON_FISCAL_NOTICE,
        font: pen.fonts.regular,
        size: 9.5,
        maxWidth: CONTENT_WIDTH - 32
    });
    const noticeHeight = 30 + noticeLines.length * 13;
    drawBox(pen, { x: MARGIN, y, width: CONTENT_WIDTH, height: noticeHeight, color: COLOR.tint });
    drawBox(pen, { x: MARGIN, y, width: 4, height: noticeHeight, color: COLOR.accent });
    drawText(pen, {
        value: RECEIPT_COPY.noticeTitle,
        x: MARGIN + 18,
        y: y + 18,
        size: 10,
        bold: true,
        color: COLOR.band
    });
    let noticeY = y + 33;
    for (const value of noticeLines) {
        drawText(pen, { value, x: MARGIN + 18, y: noticeY, size: 9.5 });
        noticeY += 13;
    }
}

/** Footer: thank-you line and the contact band. */
function drawFooter(pen: Pen, input: { content: ReceiptContent }): void {
    const bandHeight = 44;
    const bandTop = PAGE_HEIGHT - bandHeight;
    const center = PAGE_WIDTH / 2;
    drawText(pen, {
        value: RECEIPT_COPY.thanks,
        x: center,
        y: bandTop - 18,
        size: 11,
        bold: true,
        color: COLOR.band,
        align: 'center'
    });
    drawBox(pen, { x: 0, y: bandTop, width: PAGE_WIDTH, height: bandHeight, color: COLOR.band });
    drawBox(pen, { x: 0, y: bandTop, width: 60, height: 4, color: COLOR.orange });
    drawBox(pen, { x: 60, y: bandTop, width: 90, height: 4, color: COLOR.teal });
    drawText(pen, {
        value: input.content.contact.join('   ·   '),
        x: center,
        y: bandTop + 27,
        size: 10,
        color: COLOR.onBand,
        align: 'center'
    });
}

/**
 * Renders a receipt as a PDF.
 *
 * @param input.receipt - The receipt to print.
 * @param input.details - What else is known about the payment; omitted, the
 *   document prints what the receipt row alone carries.
 * @returns The complete PDF file.
 */
export async function renderReceiptPdf(input: {
    readonly receipt: OwnReceipt;
    readonly details?: ReceiptDetails;
}): Promise<Uint8Array<ArrayBuffer>> {
    const content = buildReceiptContent({
        receipt: input.receipt,
        details: input.details ?? EMPTY_RECEIPT_DETAILS
    });

    const doc = await PDFDocument.create();
    doc.setTitle(`${RECEIPT_COPY.title} ${content.numberLabel}`);
    doc.setAuthor(RECEIPT_COPY.brand);
    doc.setProducer(RECEIPT_COPY.brand);
    doc.setCreator(RECEIPT_COPY.brand);
    doc.setCreationDate(new Date(0));
    doc.setModificationDate(new Date(0));

    const fonts: Fonts = {
        regular: await doc.embedFont(StandardFonts.Helvetica),
        bold: await doc.embedFont(StandardFonts.HelveticaBold)
    };
    const logo = await doc.embedPng(getReceiptLogoPng());
    const pen: Pen = { page: doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]), fonts };

    const afterHeader = drawHeader(pen, { content, logo });
    const afterParties = drawParties(pen, { content, top: afterHeader });
    const afterTable = drawTable(pen, { content, top: afterParties });
    const afterTotals = drawTotals(pen, { content, top: afterTable });
    drawPayment(pen, { content, top: afterTotals });
    drawFooter(pen, { content });

    // A fresh, ArrayBuffer-backed copy: `Response` wants a BufferSource.
    return new Uint8Array(await doc.save());
}
