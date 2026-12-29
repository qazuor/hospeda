/**
 * HOS-3280: the PDF of a commercial proposal, checked by reading back its text,
 * positions and page count (AC-1.10, AC-2.5, AC-2.6, AC-2.7).
 */
import { Socket } from 'node:net';
import { VerticalEnum } from '@repo/schemas';
import type { ProposalRenderInput } from '@repo/service-core';
import {
    decodePDFRawStream,
    PDFArray,
    PDFDocument,
    type PDFPage,
    PDFRawStream,
    StandardFonts
} from 'pdf-lib';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildProposalContent } from '../../../src/services/commercial-proposal/proposal-content';
import { PROPOSAL_COPY } from '../../../src/services/commercial-proposal/proposal-copy';
import { renderProposalPdf } from '../../../src/services/commercial-proposal/proposal-render';
import {
    CONDITIONS_COLOR,
    FOOTER_RESERVE
} from '../../../src/services/commercial-proposal/proposal-render.sections';
import { MARGIN, PAGE_HEIGHT, PAGE_WIDTH } from '../../../src/services/pdf-kit';

type Line = ProposalRenderInput['content']['lines'][number];

/** One drawn string, with its baseline in PDF coordinates (from the bottom). */
interface Drawn {
    readonly text: string;
    readonly size: number;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly rotated: boolean;
}

const ISSUED_AT = new Date('2026-03-02T01:30:00.000Z');
const WIN_ANSI = new TextDecoder('windows-1252');

let widthOf: (input: { text: string; size: number; bold: boolean }) => number;

beforeAll(async () => {
    const doc = await PDFDocument.create();
    const regular = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    widthOf = ({ text, size, bold: isBold }) =>
        (isBold ? bold : regular).widthOfTextAtSize(text, size);
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

const line = (vertical: VerticalEnum, features: number, limits: number): Line => ({
    vertical,
    planId: '11111111-1111-4111-8111-111111111111',
    planVersionId: '22222222-2222-4222-8222-222222222222',
    planName: 'Plan Zafiro Secreto',
    adjusted: true,
    entitlements: Array.from({ length: features }, (_, index) => ({
        key: 'publish_accommodations',
        label: `Prestación ${vertical} número ${index} con un nombre bastante largo para medir`,
        quota: index % 2 === 0 ? null : 1000 + index
    })),
    limits: Array.from({ length: limits }, (_, index) => ({
        key: 'max_accommodations',
        label: `Tope ${vertical} ${index}`,
        value: 3
    })),
    complements: [
        {
            addonId: '33333333-3333-4333-8333-333333333333',
            addonVersionId: '44444444-4444-4444-8444-444444444444',
            slug: 'slug-interno',
            name: `Complemento de ${vertical}`,
            quantity: 2
        }
    ]
});

const renderInput = (overrides: Partial<ProposalRenderInput> = {}): ProposalRenderInput => ({
    locale: 'es',
    number: 42,
    versionNumber: 2,
    issuedAt: ISSUED_AT,
    validUntil: '2026-03-16',
    recipientName: 'Ana Pérez',
    recipientCompany: 'Hotel Sol',
    content: {
        schemaVersion: 1,
        lines: [line(VerticalEnum.ACCOMMODATION, 2, 1)],
        items: ['Sesión de fotos']
    },
    amountMinor: 2_500_000,
    cycle: 'monthly',
    paymentMethod: 'MANUAL',
    conditionsText: 'Condiciones del cliente',
    isDraft: false,
    ...overrides
});

/** Five verticals, many features, 20 items and the longest conditions. */
const longest = (overrides: Partial<ProposalRenderInput> = {}): ProposalRenderInput =>
    renderInput({
        recipientName: 'Nombre '.repeat(17).trim(),
        recipientCompany: 'Empresa '.repeat(20).trim(),
        content: {
            schemaVersion: 1,
            lines: Object.values(VerticalEnum).map((vertical) => line(vertical, 30, 10)),
            items: Array.from(
                { length: 20 },
                (_, index) => `Ítem ${index} ${'detalle '.repeat(35)}fin${index}`
            )
        },
        conditionsText: `${'condición general de la propuesta. '.repeat(142)}FINAL`,
        ...overrides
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

/** The strings of one page, in drawing order. */
function drawnOn(page: PDFPage): Drawn[] {
    const pattern =
        /\/(\S+) ([\d.]+) Tf\s+(?:[\d.]+ TL\s+)?([-\d.e]+) ([-\d.e]+) [-\d.e]+ [-\d.e]+ ([-\d.e]+) ([-\d.e]+) Tm\s+<([0-9A-Fa-f]*)> Tj/g;
    return [...decodePage(page).matchAll(pattern)].map((match) => {
        const [, font = '', size = '0', , b = '0', x = '0', y = '0', hex = ''] = match;
        const text = WIN_ANSI.decode(Buffer.from(hex, 'hex'));
        return {
            text,
            size: Number(size),
            x: Number(x),
            y: Number(y),
            width: widthOf({ text, size: Number(size), bold: font.includes('Bold') }),
            rotated: Math.abs(Number(b)) > 0.01
        };
    });
}

async function read(input: ProposalRenderInput) {
    const bytes = await renderProposalPdf(input);
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    const pages = doc.getPages().map(drawnOn);
    const all = pages.flat();
    return { bytes, doc, pages, all, text: all.map((entry) => entry.text).join(' ') };
}

/** Every string outside the footer and the watermark, joined with single spaces. */
const bodyText = (pages: Drawn[][]): string =>
    pages
        .flat()
        .filter((entry) => !entry.rotated && entry.y > FOOTER_RESERVE - 20)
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

describe('renderProposalPdf - content', () => {
    it('prints every block of an issued version on one page', async () => {
        const { pages, text } = await read(renderInput());

        expect(pages).toHaveLength(1);
        for (const expected of [
            'Hospeda',
            'Propuesta comercial',
            'P-0042 v2',
            '1 de marzo de 2026',
            '16 de marzo de 2026',
            'Ana Pérez',
            'Hotel Sol',
            'Alojamiento',
            'Sesión de fotos',
            'Condiciones del cliente',
            '× 2',
            'Página 1 de 1'
        ]) {
            expect(text).toContain(expected);
        }
        expect(text).not.toMatch(/Zafiro|slug-interno|BORRADOR/);
    });

    it('prints the total once, in pesos, and no other amount', async () => {
        const input = renderInput();
        const { amount } = buildProposalContent(input).total;

        const { all, text } = await read(input);

        expect(amount).toContain('25.000');
        expect(all.filter((entry) => entry.text === amount)).toHaveLength(1);
        expect(all.filter((entry) => entry.text.includes('$'))).toHaveLength(1);
        expect(text.match(/25[.,]000/g)).toHaveLength(1);
    });

    it.each(['en', 'pt'] as const)('words the whole document in %s', async (locale) => {
        const copy = PROPOSAL_COPY[locale];
        const input = renderInput({ locale });

        const { pages, text } = await read(input);

        const footer = buildProposalContent(input).footer;
        for (const expected of [
            copy.title,
            copy.preparedFor,
            copy.alsoIncluded,
            copy.total,
            footer.pageOf({ page: 1, pages: pages.length })
        ]) {
            expect(text).toContain(expected);
        }
        for (const spanish of [
            PROPOSAL_COPY.es.title,
            PROPOSAL_COPY.es.issuedAt,
            PROPOSAL_COPY.es.alsoIncluded,
            'marzo',
            'US$',
            'R$'
        ]) {
            expect(text).not.toContain(spanish);
        }
        expect(text).toMatch(/25[.,]000/);
    });
});

describe('renderProposalPdf - pages', () => {
    it('cuts and overlaps nothing on the longest proposal', async () => {
        const input = longest();
        const { pages } = await read(input);
        const body = bodyText(pages);

        expect(pages.length).toBeGreaterThan(2);
        for (const block of input.content.lines) {
            for (const { label } of [...block.entitlements, ...block.limits]) {
                expect(body).toContain(label);
            }
            expect(body).toContain(`Complemento de ${block.vertical}`);
        }
        for (const item of input.content.items) expect(body).toContain(item);
        expect(body).toContain(input.conditionsText);
        expect(body).toContain(input.recipientName);
        expect(body).toContain(input.recipientCompany);
        for (const [index, entries] of pages.entries()) {
            expect(overlaps(entries.filter((entry) => !entry.rotated))).toEqual([]);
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
    });

    it('keeps the conditions smaller than the body and at least 8 points', async () => {
        const { all } = await read(longest());
        const conditions = all.filter((entry) => entry.text.includes('condición general'));
        const items = all.filter((entry) => entry.text.includes('detalle'));

        expect(Math.min(...all.map((entry) => entry.size))).toBeGreaterThanOrEqual(8);
        expect(conditions[0]?.size).toBeLessThan(items[0]?.size ?? 0);
    });

    it('never splits the total box, wherever it falls', async () => {
        const pagesUsed = new Set<number>();
        for (let features = 0; features <= 56; features += 1) {
            const input = renderInput({
                content: {
                    schemaVersion: 1,
                    lines: [line(VerticalEnum.ACCOMMODATION, features, 0)],
                    items: []
                }
            });
            const { total } = buildProposalContent(input);

            const { pages } = await read(input);

            const at = (text: string) =>
                pages.findIndex((entries) => entries.some((entry) => entry.text === text));
            const page = at(total.amount);
            expect(page).toBeGreaterThanOrEqual(0);
            expect(at(total.label)).toBe(page);
            expect(at(total.period)).toBe(page);
            expect(at(`${total.paymentMethod.label}: ${total.paymentMethod.value}`)).toBe(page);
            const amount = pages[page]?.find((entry) => entry.text === total.amount);
            expect(amount?.y).toBeGreaterThan(FOOTER_RESERVE);
            pagesUsed.add(page);
        }
        expect(pagesUsed.size).toBeGreaterThan(1);
    }, 60_000);

    it('watermarks every page of a draft', async () => {
        const { pages } = await read(longest({ isDraft: true }));

        expect(pages.length).toBeGreaterThan(2);
        for (const entries of pages) {
            expect(entries.filter((entry) => entry.rotated).map((entry) => entry.text)).toEqual([
                'BORRADOR'
            ]);
        }
    });
});

describe('renderProposalPdf - determinism and privacy', () => {
    it('gives the same bytes for the same input at another time, without network', async () => {
        const connect = vi.spyOn(Socket.prototype, 'connect');
        const fetched = vi.spyOn(globalThis, 'fetch');
        const first = await renderProposalPdf(renderInput());
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2031-07-07T07:07:07.000Z'));

        const second = await renderProposalPdf(renderInput());

        expect(Buffer.from(second).equals(Buffer.from(first))).toBe(true);
        expect(connect).not.toHaveBeenCalled();
        expect(fetched).not.toHaveBeenCalled();
    });

    it('dates the file with the issue instant and names no amount or recipient', async () => {
        const { doc } = await read(renderInput());

        expect(doc.getCreationDate()).toEqual(ISSUED_AT);
        expect(doc.getModificationDate()).toEqual(ISSUED_AT);
        expect(doc.getTitle()).toBe('Propuesta comercial P-0042 v2');
        const metadata = [
            doc.getTitle(),
            doc.getAuthor(),
            doc.getSubject(),
            doc.getKeywords(),
            doc.getCreator(),
            doc.getProducer()
        ].join(' ');
        expect(metadata).not.toMatch(/Ana|Pérez|Hotel|25[.,]?000|2500000/);
    });
});

describe('renderProposalPdf - group subtitles and conditions gray', () => {
    it.each([
        ['es', 'Funciones', 'Límites', 'Complementos'],
        ['en', 'Features', 'Limits', 'Add-ons'],
        ['pt', 'Funcionalidades', 'Limites', 'Complementos']
    ] as const)('prints the group subtitles in %s', async (locale, features, limits, complements) => {
        const { text } = await read(renderInput({ locale }));

        expect(text).toContain(features);
        expect(text).toContain(limits);
        expect(text).toContain(complements);
    });

    it('omits the subtitle of an empty group', async () => {
        const input = renderInput({
            content: {
                schemaVersion: 1,
                lines: [{ ...line(VerticalEnum.ACCOMMODATION, 2, 0), complements: [] }],
                items: []
            }
        });

        const { text } = await read(input);

        expect(text).toContain('Funciones');
        expect(text).not.toContain('Límites');
        expect(text).not.toContain('Complementos');
    });

    it('draws the conditions in a gray of at least 4.5:1 on white', () => {
        const relative = (channel: number): number =>
            channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
        const luminance = (c: { red: number; green: number; blue: number }): number =>
            0.2126 * relative(c.red) + 0.7152 * relative(c.green) + 0.0722 * relative(c.blue);
        const white = { red: 1, green: 1, blue: 1 };
        const ratio = (luminance(white) + 0.05) / (luminance(CONDITIONS_COLOR) + 0.05);

        expect(ratio).toBeGreaterThanOrEqual(4.5);
    });
});
