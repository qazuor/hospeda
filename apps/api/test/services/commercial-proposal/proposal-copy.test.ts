/**
 * HOS-3277: the fixed texts of the proposal PDF in the three languages
 * (AC-2.7).
 */
import { COMMERCIAL_PROPOSAL_LOCALES, VerticalEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    PROPOSAL_COPY,
    type ProposalCopy
} from '../../../src/services/commercial-proposal/proposal-copy';

/** Every string of one language, functions and nested maps included. */
const flatten = (copy: ProposalCopy) => ({
    ...copy,
    pageOf: copy.pageOf({ page: 2, pages: 3 })
});

const strings = (value: unknown): string[] =>
    typeof value === 'string' ? [value] : Object.values(value as object).flatMap(strings);

const EXPECTED = {
    es: {
        title: 'Propuesta comercial',
        issuedAt: 'Fecha de emisión',
        validUntil: 'Válida hasta',
        preparedFor: 'Preparada para',
        alsoIncluded: 'También incluye',
        total: 'Total',
        perMonth: 'por mes',
        perYear: 'por año',
        paymentMethod: 'Método de pago',
        paymentMethods: { CARD: 'Tarjeta', MANUAL: 'Transferencia o efectivo' },
        conditions: 'Condiciones generales',
        pageOf: 'Página 2 de 3',
        unlimited: 'Ilimitado',
        draftWatermark: 'BORRADOR',
        verticals: {
            accommodation: 'Alojamiento',
            venue: 'Comer y salir',
            experience: 'Experiencias',
            tourist: 'Turista VIP',
            partner: 'Aliados'
        },
        groupFeatures: 'Funciones',
        groupLimits: 'Límites',
        groupComplements: 'Complementos'
    },
    en: {
        title: 'Commercial proposal',
        issuedAt: 'Issue date',
        validUntil: 'Valid until',
        preparedFor: 'Prepared for',
        alsoIncluded: 'Also included',
        total: 'Total',
        perMonth: 'per month',
        perYear: 'per year',
        paymentMethod: 'Payment method',
        paymentMethods: { CARD: 'Card', MANUAL: 'Bank transfer or cash' },
        conditions: 'General conditions',
        pageOf: 'Page 2 of 3',
        unlimited: 'Unlimited',
        draftWatermark: 'DRAFT',
        verticals: {
            accommodation: 'Accommodation',
            venue: 'Food & nightlife',
            experience: 'Experiences',
            tourist: 'Tourist VIP',
            partner: 'Partners'
        },
        groupFeatures: 'Features',
        groupLimits: 'Limits',
        groupComplements: 'Add-ons'
    },
    pt: {
        title: 'Proposta comercial',
        issuedAt: 'Data de emissão',
        validUntil: 'Válida até',
        preparedFor: 'Preparada para',
        alsoIncluded: 'Também inclui',
        total: 'Total',
        perMonth: 'por mês',
        perYear: 'por ano',
        paymentMethod: 'Forma de pagamento',
        paymentMethods: { CARD: 'Cartão', MANUAL: 'Transferência ou dinheiro' },
        conditions: 'Condições gerais',
        pageOf: 'Página 2 de 3',
        unlimited: 'Ilimitado',
        draftWatermark: 'RASCUNHO',
        verticals: {
            accommodation: 'Hospedagem',
            venue: 'Comer e sair',
            experience: 'Experiências',
            tourist: 'Turista VIP',
            partner: 'Parceiros'
        },
        groupFeatures: 'Funcionalidades',
        groupLimits: 'Limites',
        groupComplements: 'Complementos'
    }
} as const;

describe('PROPOSAL_COPY (HOS-3277)', () => {
    it.each(COMMERCIAL_PROPOSAL_LOCALES)('says in %s exactly what it must', (locale) => {
        expect(flatten(PROPOSAL_COPY[locale])).toEqual(EXPECTED[locale]);
    });

    it.each(COMMERCIAL_PROPOSAL_LOCALES)('names every vertical in %s', (locale) => {
        expect(Object.keys(PROPOSAL_COPY[locale].verticals).sort()).toEqual(
            Object.values(VerticalEnum).sort()
        );
    });

    it.each(COMMERCIAL_PROPOSAL_LOCALES)('mentions no tax, price sign or plan in %s', (locale) => {
        const texts = strings(flatten(PROPOSAL_COPY[locale]));

        expect(texts).toHaveLength(23);
        for (const text of texts) {
            expect(text).not.toMatch(/\b(iva|impuestos?|tax(es)?|vat|impostos?)\b/i);
            expect(text).not.toMatch(/\bplan(es|s|o|os)?\b|b[aá]sico|premium|\$/i);
        }
    });
});
