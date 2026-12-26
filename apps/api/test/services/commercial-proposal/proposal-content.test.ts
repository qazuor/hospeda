/**
 * HOS-3278: the printable content never carries the plan, prints one amount in
 * pesos and dates in the proposal's language.
 */
import { UNLIMITED_LIMIT_VALUE, VerticalEnum } from '@repo/schemas';
import type { ProposalRenderInput } from '@repo/service-core';
import { describe, expect, it } from 'vitest';
import { buildProposalContent } from '../../../src/services/commercial-proposal/proposal-content';

type Line = ProposalRenderInput['content']['lines'][number];

const PLAN_ID = '11111111-1111-4111-8111-111111111111';
const PLAN_VERSION_ID = '22222222-2222-4222-8222-222222222222';
const ADDON_ID = '33333333-3333-4333-8333-333333333333';
const ADDON_VERSION_ID = '44444444-4444-4444-8444-444444444444';

function proposalLine(overrides: Partial<Line> = {}): Line {
    return {
        vertical: VerticalEnum.ACCOMMODATION,
        planId: PLAN_ID,
        planVersionId: PLAN_VERSION_ID,
        planName: 'Plan Zafiro Secreto',
        adjusted: true,
        entitlements: [
            { key: 'publish_accommodations', label: 'Publicar alojamientos', quota: null },
            { key: 'can_use_calendar', label: 'Calendario', quota: 1200 },
            { key: 'view_basic_stats', label: 'Estadísticas', quota: UNLIMITED_LIMIT_VALUE }
        ],
        limits: [
            { key: 'max_accommodations', label: 'Alojamientos publicados', value: 3 },
            {
                key: 'max_photos_per_accommodation',
                label: 'Fotos',
                value: UNLIMITED_LIMIT_VALUE
            }
        ],
        complements: [
            {
                addonId: ADDON_ID,
                addonVersionId: ADDON_VERSION_ID,
                slug: 'extra-accommodations-slug',
                name: 'Pack de alojamientos',
                quantity: 2
            }
        ],
        ...overrides
    };
}

function renderInput(overrides: Partial<ProposalRenderInput> = {}): ProposalRenderInput {
    return {
        locale: 'es',
        number: 42,
        versionNumber: 2,
        // 22:30 of 1 March in Argentina.
        issuedAt: new Date('2026-03-02T01:30:00.000Z'),
        validUntil: '2026-03-16',
        recipientName: 'Ana Pérez',
        recipientCompany: 'Hotel Sol',
        content: { schemaVersion: 1, lines: [proposalLine()], items: ['Sesión de fotos'] },
        amountMinor: 2_500_000,
        cycle: 'monthly',
        paymentMethod: 'MANUAL',
        conditionsText: 'Condiciones del cliente',
        isDraft: false,
        ...overrides
    };
}

// Intl separates symbol and number with a no-break space.
describe('buildProposalContent - blocks', () => {
    it('builds every block of the document', () => {
        const printable = buildProposalContent(renderInput());

        expect({ ...printable, footer: { ...printable.footer, pageOf: undefined } }).toEqual({
            metadata: {
                title: 'Propuesta comercial P-0042 v2',
                issuedAt: new Date('2026-03-02T01:30:00.000Z')
            },
            watermark: null,
            header: {
                title: 'Propuesta comercial',
                number: 'P-0042',
                version: 'v2',
                issuedAt: { label: 'Fecha de emisión', value: '1 de marzo de 2026' },
                validUntil: { label: 'Válida hasta', value: '16 de marzo de 2026' }
            },
            preparedFor: { title: 'Preparada para', name: 'Ana Pérez', company: 'Hotel Sol' },
            verticals: [
                {
                    title: 'Alojamiento',
                    groupTitles: {
                        features: 'Funciones',
                        limits: 'Límites',
                        complements: 'Complementos'
                    },
                    features: [
                        { label: 'Publicar alojamientos', quota: null },
                        { label: 'Calendario', quota: '1.200' },
                        { label: 'Estadísticas', quota: 'Ilimitado' }
                    ],
                    limits: [
                        { label: 'Alojamientos publicados', value: '3' },
                        { label: 'Fotos', value: 'Ilimitado' }
                    ],
                    complements: [{ name: 'Pack de alojamientos', quantity: '× 2' }]
                }
            ],
            alsoIncluded: { title: 'También incluye', items: ['Sesión de fotos'] },
            total: {
                label: 'Total',
                amount: '$\u00a025.000,00',
                period: 'por mes',
                paymentMethod: { label: 'Método de pago', value: 'Transferencia o efectivo' }
            },
            conditions: { title: 'Condiciones generales', text: 'Condiciones del cliente' },
            footer: {
                contact: ['info@hospeda.com.ar', '+54 3442 470650', 'www.hospeda.com.ar'],
                reference: 'P-0042 v2',
                pageOf: undefined
            }
        });
        expect(printable.footer.pageOf({ page: 1, pages: 3 })).toBe('Página 1 de 3');
    });

    it('prints one block per vertical in order, and no empty items block', () => {
        const printable = buildProposalContent(
            renderInput({
                content: {
                    schemaVersion: 1,
                    lines: [proposalLine({ vertical: VerticalEnum.VENUE }), proposalLine()],
                    items: []
                },
                recipientCompany: null,
                isDraft: true,
                cycle: 'annual',
                paymentMethod: 'CARD'
            })
        );

        expect(printable.verticals.map((block) => block.title)).toEqual([
            'Comer y salir',
            'Alojamiento'
        ]);
        expect(printable.alsoIncluded).toBeNull();
        expect(printable.preparedFor.company).toBeNull();
        expect(printable.watermark).toBe('BORRADOR');
        expect(printable.total.period).toBe('por año');
        expect(printable.total.paymentMethod.value).toBe('Tarjeta');
    });
});

describe('buildProposalContent - no internal data', () => {
    it.each([
        'es',
        'en',
        'pt'
    ] as const)('never carries the plan, its ids or the add-on slug in %s', (locale) => {
        const adjusted = buildProposalContent(renderInput({ locale }));
        const untouched = buildProposalContent(
            renderInput({
                locale,
                content: {
                    schemaVersion: 1,
                    lines: [proposalLine({ adjusted: false })],
                    items: ['Sesión de fotos']
                }
            })
        );

        const text = JSON.stringify(adjusted);
        for (const internal of [
            'Zafiro',
            PLAN_ID,
            PLAN_VERSION_ID,
            ADDON_ID,
            ADDON_VERSION_ID,
            'extra-accommodations-slug',
            'max_accommodations',
            'adjusted',
            'planName'
        ]) {
            expect(text).not.toContain(internal);
        }
        expect(JSON.stringify(untouched)).toBe(text);
    });
});

describe('buildProposalContent - language', () => {
    it.each([
        [
            'es',
            '$\u00a025.000,00',
            '1 de marzo de 2026',
            '16 de marzo de 2026',
            'por mes',
            'Ilimitado'
        ],
        ['en', 'ARS\u00a025,000.00', 'March 1, 2026', 'March 16, 2026', 'per month', 'Unlimited'],
        [
            'pt',
            'ARS\u00a025.000,00',
            '1 de março de 2026',
            '16 de março de 2026',
            'por mês',
            'Ilimitado'
        ]
    ] as const)('prints amount and dates in %s', (locale, amount, issued, until, period, none) => {
        const printable = buildProposalContent(renderInput({ locale }));

        expect(printable.total.amount).toBe(amount);
        expect(printable.total.amount).not.toMatch(/US\$|R\$/);
        expect(printable.header.issuedAt.value).toBe(issued);
        expect(printable.header.validUntil.value).toBe(until);
        expect(printable.total.period).toBe(period);
        expect(printable.verticals[0]?.limits[1]?.value).toBe(none);
        expect(JSON.stringify(printable).match(/25[.,]000/g)).toHaveLength(1);
    });

    it('keeps the cents of the total', () => {
        const printable = buildProposalContent(renderInput({ amountMinor: 2_500_050 }));

        expect(printable.total.amount).toBe('$\u00a025.000,50');
    });
});
