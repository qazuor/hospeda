import { PDFDocument, StandardFonts } from 'pdf-lib';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    drawText,
    fitLines,
    PAGE_HEIGHT,
    type Pen,
    wrapText
} from '../../../src/services/pdf-kit/index.js';

describe('pdf-kit', () => {
    let pen: Pen;

    beforeEach(async () => {
        const doc = await PDFDocument.create();
        pen = {
            page: doc.addPage(),
            fonts: {
                regular: await doc.embedFont(StandardFonts.Helvetica),
                bold: await doc.embedFont(StandardFonts.HelveticaBold)
            }
        };
    });

    it('aligns text from the requested anchor and uses top-down coordinates', () => {
        const spy = vi.spyOn(pen.page, 'drawText');
        const value = 'Aligned';
        const size = 12;
        const anchor = 240;
        const width = pen.fonts.regular.widthOfTextAtSize(value, size);

        drawText(pen, { value, x: anchor, y: 80, size });
        drawText(pen, { value, x: anchor, y: 90, size, align: 'center' });
        drawText(pen, { value, x: anchor, y: 100, size, align: 'right' });

        expect(spy.mock.calls[0]?.[1]).toMatchObject({ x: anchor, y: PAGE_HEIGHT - 80 });
        expect(spy.mock.calls[1]?.[1]?.x).toBeCloseTo(anchor - width / 2);
        expect(spy.mock.calls[2]?.[1]?.x).toBeCloseTo(anchor - width);
    });

    it('wraps text without exceeding the available width', () => {
        const size = 11;
        const maxWidth = 75;
        const lines = wrapText({
            text: 'A paragraph with several words and anExtraordinarilyLongToken',
            font: pen.fonts.regular,
            size,
            maxWidth
        });

        expect(lines.length).toBeGreaterThan(2);
        expect(
            lines.every((line) => pen.fonts.regular.widthOfTextAtSize(line, size) <= maxWidth)
        ).toBe(true);
    });

    it('caps wrapped text and marks the clipped final line with an ellipsis', () => {
        const size = 11;
        const maxWidth = 90;
        const lines = fitLines(pen, {
            value: 'This value needs many lines and must be visibly clipped at the configured limit',
            size,
            maxWidth,
            maxLines: 2
        });

        expect(lines).toHaveLength(2);
        expect(lines[1]).toMatch(/…$/);
        expect(pen.fonts.regular.widthOfTextAtSize(lines[1] ?? '', size)).toBeLessThanOrEqual(
            maxWidth
        );
    });
});
