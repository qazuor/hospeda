/**
 * HOS-3281: `isWinAnsiPrintable` agrees with what the embedded Helvetica of
 * pdf-lib can encode, for every BMP code point. A difference here means a
 * customer would see a `?` where the form and the service allowed the character
 * (or be refused for one the font can draw); the fix belongs in
 * `isWinAnsiPrintable`, never as an exception in this test.
 */
import { isWinAnsiPrintable } from '@repo/schemas';
import { PDFDocument, type PDFFont, StandardFonts } from 'pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';

let font: PDFFont;

beforeAll(async () => {
    const doc = await PDFDocument.create();
    font = await doc.embedFont(StandardFonts.Helvetica);
});

/** Whether the embedded Helvetica can encode `char`, by pdf-lib's own predicate. */
function helveticaEncodes(char: string): boolean {
    try {
        font.encodeText(char);
        return true;
    } catch {
        return false;
    }
}

describe('isWinAnsiPrintable vs the embedded Helvetica', () => {
    it('agrees on every code point from U+0020 to U+FFFF', () => {
        for (let codePoint = 0x20; codePoint <= 0xffff; codePoint += 1) {
            // Lone surrogates are not characters; skip the range.
            if (codePoint >= 0xd800 && codePoint <= 0xdfff) continue;
            const char = String.fromCodePoint(codePoint);
            const hex = `U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`;
            expect(isWinAnsiPrintable({ text: char }), hex).toBe(helveticaEncodes(char));
        }
    });
});
