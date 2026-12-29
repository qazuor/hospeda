import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import {
    createPageFlow,
    type Fonts,
    PAGE_HEIGHT,
    type PageFlow
} from '../../../src/services/pdf-kit/index.js';

async function createFlow(input?: {
    readonly topMargin?: number;
    readonly bottomReserve?: number;
}): Promise<{ readonly doc: PDFDocument; readonly fonts: Fonts; readonly flow: PageFlow }> {
    const doc = await PDFDocument.create();
    const fonts = {
        regular: await doc.embedFont(StandardFonts.Helvetica),
        bold: await doc.embedFont(StandardFonts.HelveticaBold)
    };
    return {
        doc,
        fonts,
        flow: createPageFlow({
            doc,
            fonts,
            topMargin: input?.topMargin ?? 40,
            bottomReserve: input?.bottomReserve ?? 40
        })
    };
}

describe('createPageFlow', () => {
    it('splits a wrapped list between lines and pages', async () => {
        const { doc, flow } = await createFlow({
            topMargin: 40,
            bottomReserve: PAGE_HEIGHT - 100
        });

        flow.list({
            items: [
                'First item wraps over several lines',
                'Second item also wraps over several lines'
            ],
            width: 90,
            size: 10,
            lineHeight: 20
        });

        expect(doc.getPageCount()).toBeGreaterThan(1);
        expect(flow.cursor.y).toBeLessThanOrEqual(100);
    });

    it('keeps a bullet whole when keepTogether moves it instead of splitting it', async () => {
        const { doc, flow } = await createFlow({
            topMargin: 40,
            bottomReserve: PAGE_HEIGHT - 200
        });
        flow.spacer({ height: 150 });
        const firstPage = vi.spyOn(doc.getPage(0), 'drawText');

        flow.list({
            items: ['alpha beta gamma delta epsilon zeta eta'],
            width: 40,
            size: 10,
            lineHeight: 20,
            keepTogether: true
        });

        expect(doc.getPageCount()).toBe(2);
        const firstPageText = firstPage.mock.calls.map(([text]) => text as string).join(' ');
        expect(firstPageText).not.toMatch(/alpha|beta|gamma|delta|epsilon|zeta|eta/);
    });

    it('moves a heading before it would be left without the following line', async () => {
        const { doc, flow } = await createFlow({
            topMargin: 40,
            bottomReserve: PAGE_HEIGHT - 100
        });

        flow.spacer({ height: 40 });
        flow.heading({ text: 'Kept heading', size: 10, lineHeight: 12, keepWithNext: true });

        expect(doc.getPageCount()).toBe(2);
        expect(flow.cursor.page).toBe(doc.getPage(1));
        expect(flow.cursor.y).toBe(52);
    });

    it('keeps a heading with a following block when its measured height is reserved', async () => {
        const { doc, flow } = await createFlow({
            topMargin: 40,
            bottomReserve: PAGE_HEIGHT - 120
        });
        flow.spacer({ height: 40 });

        flow.heading({ text: 'Block heading', size: 10, lineHeight: 12, keepWithNext: 50 });
        flow.block({ height: 50, draw: vi.fn() });

        expect(doc.getPageCount()).toBe(2);
        expect(flow.cursor.page).toBe(doc.getPage(1));
        expect(flow.cursor.y).toBe(102);
    });

    it('moves an indivisible block to the next page and draws it once', async () => {
        const { doc, flow } = await createFlow({
            topMargin: 40,
            bottomReserve: PAGE_HEIGHT - 120
        });
        const draw = vi.fn();
        flow.spacer({ height: 50 });

        flow.block({ height: 50, draw });

        expect(doc.getPageCount()).toBe(2);
        expect(draw).toHaveBeenCalledOnce();
        expect(draw.mock.calls[0]?.[0]).toMatchObject({ page: doc.getPage(1), y: 40 });
        expect(flow.cursor.y).toBe(90);
    });

    it('rejects an indivisible block taller than the usable page', async () => {
        const { flow } = await createFlow({ topMargin: 40, bottomReserve: 40 });

        expect(() =>
            flow.block({
                height: PAGE_HEIGHT,
                draw: vi.fn()
            })
        ).toThrow(/block height .* exceeds usable page height/);
    });

    it('keeps newline-separated paragraphs separate and breaks over-wide words', async () => {
        const { doc, fonts, flow } = await createFlow();
        const drawText = vi.spyOn(doc.getPage(0), 'drawText');

        flow.paragraph({
            text: 'a\nb Supercalifragilisticexpialidocious',
            width: 100,
            size: 10
        });

        const drawn = drawText.mock.calls.map(([text]) => text);
        expect(drawn.slice(0, 2)).toEqual(['a', 'b']);
        expect(drawn.length).toBeGreaterThan(2);
        expect(drawn.every((line) => fonts.regular.widthOfTextAtSize(line, 10) <= 100)).toBe(true);
    });

    it('draws a list marker and measures its drawable representation', async () => {
        const { doc, flow } = await createFlow();
        const drawText = vi.spyOn(doc.getPage(0), 'drawText');

        flow.list({ items: ['First item'], marker: '🛎️', width: 100, size: 10 });

        expect(drawText.mock.calls.map(([text]) => text)).toEqual(['??', 'First item']);
    });

    it('does not open a page for spacing or trailing empty lines', async () => {
        const { doc, flow } = await createFlow({
            topMargin: 40,
            bottomReserve: PAGE_HEIGHT - 100
        });

        flow.spacer({ height: 55 });
        flow.spacer({ height: 12 });
        flow.paragraph({ text: '\n\n', lineHeight: 12 });

        expect(doc.getPageCount()).toBe(1);
        expect(flow.cursor.y).toBe(100);
    });

    it('does not open a page for trailing empty lines of a list item', async () => {
        const { doc, flow } = await createFlow({
            topMargin: 40,
            bottomReserve: PAGE_HEIGHT - 100
        });

        flow.spacer({ height: 40 });
        flow.list({ items: ['end\n\n\n'], lineHeight: 12 });

        expect(doc.getPageCount()).toBe(1);
        expect(flow.cursor.y).toBe(100);
    });

    it('runs the footer after pagination with zero-based indexes and the final total', async () => {
        const { doc, flow } = await createFlow({
            topMargin: 40,
            bottomReserve: PAGE_HEIGHT - 100
        });
        flow.paragraph({ text: 'one two three four five six seven', width: 50, lineHeight: 20 });
        const footer = vi.fn();

        flow.finish({ footer });

        expect(footer).toHaveBeenCalledTimes(doc.getPageCount());
        expect(footer.mock.calls.map(([, index, total]) => [index, total])).toEqual(
            doc.getPages().map((_, index, pages) => [index, pages.length])
        );
        expect(() => flow.spacer({ height: 1 })).toThrow('Page flow is already finished');
    });
});
