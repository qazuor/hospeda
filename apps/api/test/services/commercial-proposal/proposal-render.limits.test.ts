/**
 * HOS-3281: the largest proposal the schema admits, rendered with the real
 * catalog keys. Nothing is cut or overlaps, every page has the footer and the
 * correct "Page X of Y", the PDF stays far below the byte cap, and no base plan
 * name or slug reaches the text or the metadata in any language (AC-2.6, AC-2.8).
 */
import { CATALOG_KEY_DEFINITIONS, PROPOSAL_PDF_MAX_BYTES, VerticalEnum } from '@repo/schemas';
import type { ProposalRenderInput } from '@repo/service-core';
import {
    decodePDFRawStream,
    PDFArray,
    PDFDocument,
    type PDFPage,
    PDFRawStream,
    StandardFonts
} from 'pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildProposalContent } from '../../../src/services/commercial-proposal/proposal-content';
import { renderProposalPdf } from '../../../src/services/commercial-proposal/proposal-render';
import { FOOTER_RESERVE } from '../../../src/services/commercial-proposal/proposal-render.sections';
import { MARGIN, PAGE_HEIGHT, PAGE_WIDTH } from '../../../src/services/pdf-kit';

const ISSUED_AT = new Date('2026-03-02T01:30:00.000Z');
const WIN_ANSI = new TextDecoder('windows-1252');

/** The unique name the base plan carries; it must never reach the customer. */
const SECRET_PLAN_NAME = 'ZZPLANUNICO';
const SECRET_SLUG = 'zzplanunico-secreto';

const COMMERCIAL_KEYS = CATALOG_KEY_DEFINITIONS.filter((entry) => entry.keyClass === 'COMMERCIAL');
const ENTITLEMENT_KEYS = COMMERCIAL_KEYS.filter((entry) => entry.kind === 'entitlement').map(
    (entry) => entry.key
);
const LIMIT_KEYS = COMMERCIAL_KEYS.filter((entry) => entry.kind === 'limit').map(
    (entry) => entry.key
);

const UUID = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

let widthOf: (input: { text: string; size: number; bold: boolean }) => number;

beforeAll(async () => {
    const doc = await PDFDocument.create();
    const regular = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    widthOf = ({ text, size, bold: isBold }) =>
        (isBold ? bold : regular).widthOfTextAtSize(text, size);
});

type Line = ProposalRenderInput['content']['lines'][number];

/** One line with every commercial key and twenty complements. */
const line = (vertical: VerticalEnum): Line => ({
    vertical,
    planId: UUID(1),
    planVersionId: UUID(2),
    planName: SECRET_PLAN_NAME,
    adjusted: false,
    entitlements: ENTITLEMENT_KEYS.map((key) => ({ key, label: key, quota: null })),
    limits: LIMIT_KEYS.map((key) => ({ key, label: key, value: 3 })),
    complements: Array.from({ length: 20 }, (_, index) => ({
        addonId: UUID(10 + index),
        addonVersionId: UUID(100 + index),
        slug: SECRET_SLUG,
        name: `Complemento ${vertical} número ${index}`,
        quantity: index + 1
    }))
});

const longest = (locale: ProposalRenderInput['locale'] = 'es'): ProposalRenderInput => ({
    locale,
    number: 42,
    versionNumber: 2,
    issuedAt: ISSUED_AT,
    validUntil: '2026-03-16',
    recipientName: 'N'.repeat(120),
    recipientCompany: 'C'.repeat(160),
    content: {
        schemaVersion: 1,
        lines: Object.values(VerticalEnum).map((vertical) => line(vertical)),
        items: [
            'W'.repeat(300),
            ...Array.from(
                { length: 19 },
                (_, index) => `Ítem ${index} ${'detalle '.repeat(18)}fin${index}`
            )
        ]
    },
    amountMinor: 2_500_000,
    cycle: 'monthly',
    paymentMethod: 'MANUAL',
    // 5.000 characters: the exact maximum the schema admits.
    conditionsText: `${'Condición general de la propuesta comercial. '.repeat(111)}FINAL`,
    isDraft: false
});

const decodePage = (page: PDFPage): string => {
    const contents = page.node.Contents();
    const streams =
        contents instanceof PDFArray
            ? contents.asArray().map((ref) => page.doc.context.lookup(ref))
            : [contents];
    return streams
        .map((stream) =>
            stream instanceof PDFRawStream
                ? Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1')
                : ''
        )
        .join('\n');
};

/** One drawn string with its baseline in PDF coordinates (from the bottom). */
interface Drawn {
    readonly text: string;
    readonly size: number;
    readonly x: number;
    readonly y: number;
    readonly width: number;
}

function drawnOn(page: PDFPage): Drawn[] {
    const pattern =
        /\/(\S+) ([\d.]+) Tf\s+(?:[\d.]+ TL\s+)?([-\d.e]+) ([-\d.e]+) [-\d.e]+ [-\d.e]+ ([-\d.e]+) ([-\d.e]+) Tm\s+<([0-9A-Fa-f]*)> Tj/g;
    return [...decodePage(page).matchAll(pattern)].map((match) => {
        const [, font = '', size = '0', , , x = '0', y = '0', hex = ''] = match;
        const text = WIN_ANSI.decode(Buffer.from(hex, 'hex'));
        return {
            text,
            size: Number(size),
            x: Number(x),
            y: Number(y),
            width: widthOf({ text, size: Number(size), bold: font.includes('Bold') })
        };
    });
}

/** Every string outside the footer, joined with single spaces. */
const bodyText = (pages: Drawn[][]): string =>
    pages
        .flat()
        .filter((entry) => entry.y > FOOTER_RESERVE - 20)
        .map((entry) => entry.text)
        .join(' ')
        .replace(/\s+/g, ' ');

const overlaps = (entries: Drawn[]): string[] =>
    entries.flatMap((a, index) =>
        entries
            .slice(index + 1)
            .filter(
                (b) =>
                    Math.abs(a.y - b.y) < Math.min(a.size, b.size) * 0.9 &&
                    a.x < b.x + b.width - 0.5 &&
                    b.x < a.x + a.width - 0.5
            )
            .map((b) => `${a.text} / ${b.text}`)
    );

describe('proposal render limits', () => {
    it('draws five verticals with every key and nothing cut or overlapping', async () => {
        const input = longest();
        const bytes = await renderProposalPdf(input);
        const doc = await PDFDocument.load(bytes, { updateMetadata: false });
        const pages = doc.getPages().map(drawnOn);
        const body = bodyText(pages);

        expect(pages.length).toBeGreaterThan(1);
        // The PDF is far below the 5 MB cap: mostly text, one small logo.
        expect(bytes.byteLength).toBeLessThan(PROPOSAL_PDF_MAX_BYTES);

        // Every input text appears WHOLE, with its number: no key, quantity,
        // limit value, company, condition or the total is dropped or cut.
        for (const key of [...ENTITLEMENT_KEYS, ...LIMIT_KEYS]) {
            expect(body).toContain(key);
        }
        for (const key of LIMIT_KEYS) {
            expect(body).toContain(`${key}: 3`);
        }
        for (const vertical of Object.values(VerticalEnum)) {
            for (let index = 0; index < 20; index += 1) {
                expect(body).toContain(`Complemento ${vertical} número ${index} × ${index + 1}`);
            }
        }
        for (const item of input.content.items.slice(1)) expect(body).toContain(item);
        expect(body).toContain(input.conditionsText);
        expect(body).toContain(buildProposalContent(input).total.amount.replace(/\s+/g, ' '));

        // The max-length recipient, company and the 300-char word are drawn as
        // one unbroken run, not scattered letters that could hide a truncation.
        const allText = pages
            .flat()
            .map((entry) => entry.text)
            .join('');
        expect(allText).toContain(input.recipientName);
        expect(allText).toContain(input.recipientCompany);
        expect(allText).toContain('W'.repeat(300));

        for (const [index, entries] of pages.entries()) {
            expect(overlaps(entries)).toEqual([]);
            for (const entry of entries) {
                expect(entry.x).toBeGreaterThanOrEqual(MARGIN - 0.5);
                expect(entry.x + entry.width).toBeLessThanOrEqual(PAGE_WIDTH - MARGIN + 0.5);
                expect(entry.y).toBeGreaterThan(0);
                expect(entry.y).toBeLessThan(PAGE_HEIGHT);
            }
            const footer = entries.filter((entry) => entry.y <= FOOTER_RESERVE - 20);
            expect(footer.map((entry) => entry.text)).toEqual(
                expect.arrayContaining(['P-0042 v2', `Página ${index + 1} de ${pages.length}`])
            );
        }
    }, 60_000);

    it.each([
        'es',
        'en',
        'pt'
    ] as const)('names no base plan or slug in the text or metadata in %s', async (locale) => {
        const input = longest(locale);
        const bytes = await renderProposalPdf(input);
        const doc = await PDFDocument.load(bytes, { updateMetadata: false });
        const pages = doc.getPages().map(drawnOn);
        const text = pages
            .flat()
            .map((entry) => entry.text)
            .join(' ');

        expect(text).not.toContain(SECRET_PLAN_NAME);
        expect(text).not.toContain(SECRET_SLUG);
        const metadata = [
            doc.getTitle(),
            doc.getAuthor(),
            doc.getSubject(),
            doc.getKeywords(),
            doc.getCreator(),
            doc.getProducer()
        ].join(' ');
        expect(metadata).not.toContain(SECRET_PLAN_NAME);
        expect(metadata).not.toContain(SECRET_SLUG);
    });
});
