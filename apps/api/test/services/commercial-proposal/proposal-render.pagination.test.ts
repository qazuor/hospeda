/**
 * HOS-3280: the layout rules of the proposal PDF, verified page by page on the
 * generated file (never on the internal page-flow functions): a section title
 * or group subtitle never stays alone at the bottom of a page, no bullet ever
 * splits across pages, and the conditions keep their darker gray.
 *
 * The sweep varies the number of features (1 to 60) so the page cut falls in
 * every position, and uses real catalog names in es, en and pt.
 */
import {
    CATALOG_KEY_DEFINITIONS,
    type CommercialProposalLocale,
    VerticalEnum
} from '@repo/schemas';
import type { ProposalRenderInput } from '@repo/service-core';
import { decodePDFRawStream, PDFArray, PDFDocument, type PDFPage, PDFRawStream } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { buildProposalContent } from '../../../src/services/commercial-proposal/proposal-content';
import { createProposalLabelResolver } from '../../../src/services/commercial-proposal/proposal-labels';
import { renderProposalPdf } from '../../../src/services/commercial-proposal/proposal-render';
import { FOOTER_RESERVE } from '../../../src/services/commercial-proposal/proposal-render.sections';

const ISSUED_AT = new Date('2026-03-02T01:30:00.000Z');
const WIN_ANSI = new TextDecoder('windows-1252');

const UUID = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const COMMERCIAL_ENTITLEMENT_KEYS = CATALOG_KEY_DEFINITIONS.filter(
    (entry) => entry.keyClass === 'COMMERCIAL' && entry.kind === 'entitlement'
).map((entry) => entry.key);

const COMMERCIAL_LIMIT_KEYS = CATALOG_KEY_DEFINITIONS.filter(
    (entry) => entry.keyClass === 'COMMERCIAL' && entry.kind === 'limit'
).map((entry) => entry.key);

/** The real catalog names of the given feature keys. */
function featureLabels(
    locale: CommercialProposalLocale,
    vertical: VerticalEnum,
    keys: readonly string[]
): readonly string[] {
    const resolver = createProposalLabelResolver();
    return keys.map((key) => resolver.entitlementLabel({ vertical, key, locale }));
}

function limitLabels(locale: CommercialProposalLocale, keys: readonly string[]): readonly string[] {
    const resolver = createProposalLabelResolver();
    return keys.map((key) => resolver.limitLabel({ key, locale }));
}

type Line = ProposalRenderInput['content']['lines'][number];

function line(
    locale: CommercialProposalLocale,
    vertical: VerticalEnum,
    featureKeys: readonly string[],
    limitKeys: readonly string[]
): { readonly line: Line; readonly bullets: readonly string[] } {
    const featureTexts = featureLabels(locale, vertical, featureKeys);
    const limitTexts = limitLabels(locale, limitKeys);
    const complementTexts = [`Complemento de ${vertical} uno`, `Complemento de ${vertical} dos`];
    // A long complement name so removing `keepTogether` from the vertical list
    // splits this bullet across pages and turns this suite red.
    if (vertical === VerticalEnum.ACCOMMODATION) {
        complementTexts.push(LONG_COMPLEMENT);
    }
    return {
        line: {
            vertical,
            planId: UUID(1),
            planVersionId: UUID(2),
            planName: 'Plan interno',
            adjusted: false,
            entitlements: featureTexts.map((label) => ({
                key: 'publish_accommodations',
                label,
                quota: null
            })),
            limits: limitTexts.map((label) => ({ key: 'max_accommodations', label, value: 3 })),
            complements: complementTexts.map((name, index) => ({
                addonId: UUID(10 + index),
                addonVersionId: UUID(100 + index),
                slug: `slug-${index}`,
                name,
                quantity: index + 1
            }))
        },
        bullets: [
            ...featureTexts,
            ...limitTexts.map((label) => `${label}: 3`),
            ...complementTexts.map((name, index) => `${name} × ${index + 1}`)
        ]
    };
}

interface Render {
    readonly input: ProposalRenderInput;
    readonly bullets: readonly string[];
}

/** Two long free-text items, so a bullet wraps and can straddle a page break. */
const LONG_ITEMS = [
    'Primer ítem libre de la propuesta que envuelve varias líneas para medir el corte, con una descripción larga que obliga a partir en más de un renglón y verifica que la viñeta entera salte completa a la página siguiente sin partirse',
    'Segundo ítem libre con otra descripción extensa de varias líneas, redactada para que el salto de página pueda caer dentro de la viñeta y así confirmar que se mantiene entera y no se reparte entre dos páginas'
];

/** A long complement name, so the vertical's list keeps it together on one page. */
const LONG_COMPLEMENT =
    'Complemento de larga duración que envuelve varias líneas para medir el corte de página dentro de la lista de complementos y confirmar que la viñeta entera salta completa sin partirse entre dos páginas';

function build(locale: CommercialProposalLocale, features: number): Render {
    // Disjoint key slices per vertical so every bullet is unique across lines.
    const first = line(
        locale,
        VerticalEnum.ACCOMMODATION,
        COMMERCIAL_ENTITLEMENT_KEYS.slice(0, features),
        COMMERCIAL_LIMIT_KEYS.slice(0, 2)
    );
    const second = line(
        locale,
        VerticalEnum.VENUE,
        COMMERCIAL_ENTITLEMENT_KEYS.slice(features, features + 3),
        COMMERCIAL_LIMIT_KEYS.slice(2, 4)
    );
    return {
        input: {
            locale,
            number: 1,
            versionNumber: 1,
            issuedAt: ISSUED_AT,
            validUntil: '2026-03-16',
            recipientName: 'Ana Pérez',
            recipientCompany: null,
            content: {
                schemaVersion: 1,
                lines: [first.line, second.line],
                items: LONG_ITEMS
            },
            amountMinor: 1000,
            cycle: 'monthly',
            paymentMethod: 'MANUAL',
            conditionsText: 'Condiciones generales de contraste 12345',
            isDraft: false
        },
        bullets: [...first.bullets, ...second.bullets, ...LONG_ITEMS]
    };
}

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

/** One drawn string with its baseline (PDF coords) and fill color. */
interface Drawn {
    readonly text: string;
    readonly size: number;
    readonly x: number;
    readonly y: number;
    readonly rotated: boolean;
    readonly color: { readonly r: number; readonly g: number; readonly b: number };
}

function drawnOn(page: PDFPage): Drawn[] {
    const tokens = decodePage(page).split(/\s+/);
    const out: Drawn[] = [];
    let color = { r: 0, g: 0, b: 0 };
    let size = 0;
    let x = 0;
    let y = 0;
    let rotated = false;
    for (let i = 0; i < tokens.length; i += 1) {
        const token = tokens[i];
        if (token === 'rg') {
            color = {
                r: Number(tokens[i - 3]),
                g: Number(tokens[i - 2]),
                b: Number(tokens[i - 1])
            };
        } else if (token === 'Tf') {
            size = Number(tokens[i - 1]);
        } else if (token === 'Tm') {
            const b = Number(tokens[i - 5]);
            x = Number(tokens[i - 2]);
            y = Number(tokens[i - 1]);
            rotated = Math.abs(b) > 0.01;
        } else if (token === 'Tj') {
            const hex = tokens[i - 1]?.match(/^<([0-9A-Fa-f]*)>$/)?.[1];
            if (hex) {
                out.push({
                    text: WIN_ANSI.decode(Buffer.from(hex, 'hex')),
                    size,
                    x,
                    y,
                    rotated,
                    color
                });
            }
        }
    }
    return out;
}

/** The body text of one page, normalized: outside footer and watermark. */
function bodyText(entries: Drawn[]): string {
    return entries
        .filter((entry) => !entry.rotated && entry.y > FOOTER_RESERVE - 20)
        .map((entry) => entry.text)
        .join(' ')
        .replace(/\s+/g, ' ');
}

/** Every string the document draws as a heading or group subtitle. */
function headings(input: ProposalRenderInput): ReadonlySet<string> {
    const printable = buildProposalContent(input);
    const result = new Set<string>([printable.preparedFor.title, printable.conditions.title]);
    if (printable.alsoIncluded) result.add(printable.alsoIncluded.title);
    for (const vertical of printable.verticals) {
        result.add(vertical.title);
        result.add(vertical.groupTitles.features);
        result.add(vertical.groupTitles.limits);
        result.add(vertical.groupTitles.complements);
    }
    return result;
}

async function render({ input, bullets }: Render): Promise<void> {
    const bytes = await renderProposalPdf(input);
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    const pages = doc.getPages().map(drawnOn);
    const headingSet = headings(input);

    expect(pages.length).toBeGreaterThanOrEqual(1);
    for (const [index, entries] of pages.entries()) {
        const body = entries.filter((entry) => !entry.rotated && entry.y > FOOTER_RESERVE - 20);
        const last = body[body.length - 1]?.text;
        expect(headingSet.has(last ?? ''), `page ${index + 1} ends with the title "${last}"`).toBe(
            false
        );
    }

    const pageTexts = pages.map(bodyText);
    for (const bullet of bullets) {
        const whole = pageTexts.filter((text) => text.includes(bullet));
        expect(whole, `bullet split across pages: "${bullet}"`).toHaveLength(1);
    }

    // The conditions keep the darker gray (`#4d4d4d`, neutral[600]), compared
    // against its literal value, never against the exported constant.
    const conditions = pages.flat().filter((entry) => entry.text.includes('12345'));
    expect(conditions.length).toBeGreaterThan(0);
    const conditionsGray = 77 / 255;
    for (const entry of conditions) {
        expect(entry.color.r).toBeCloseTo(conditionsGray, 4);
        expect(entry.color.g).toBeCloseTo(conditionsGray, 4);
        expect(entry.color.b).toBeCloseTo(conditionsGray, 4);
    }
}

describe('proposal render pagination rules', () => {
    it('never leaves a title alone and never splits a bullet across every feature count (es)', async () => {
        for (let features = 1; features <= 60; features += 1) {
            await render(build('es', features));
        }
    }, 120_000);

    it.each(['en', 'pt'] as const)('keeps the same layout rules in %s', async (locale) => {
        for (const features of [1, 4, 8, 12, 16, 20, 28, 36, 44, 52, 60]) {
            await render(build(locale, features));
        }
    }, 120_000);
});
