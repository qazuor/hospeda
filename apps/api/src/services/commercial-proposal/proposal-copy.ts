/**
 * @module services/commercial-proposal/proposal-copy
 *
 * Every word the commercial proposal PDF prints on its own (HOS-3250, spec
 * section 9), in the three languages a proposal can be written in. Typed so a
 * missing language or a missing string fails to compile.
 *
 * The strings live in code and not in `@repo/i18n`, like those of the payment
 * receipt. No text mentions taxes, a price or a plan.
 */

import type { CommercialProposalLocale, VerticalEnum } from '@repo/schemas';

/** The fixed strings of one language. */
export interface ProposalCopy {
    readonly title: string;
    readonly issuedAt: string;
    readonly validUntil: string;
    readonly preparedFor: string;
    readonly alsoIncluded: string;
    readonly total: string;
    readonly perMonth: string;
    readonly perYear: string;
    readonly paymentMethod: string;
    readonly paymentMethods: { readonly CARD: string; readonly MANUAL: string };
    readonly conditions: string;
    readonly pageOf: (input: { readonly page: number; readonly pages: number }) => string;
    readonly unlimited: string;
    readonly draftWatermark: string;
    readonly verticals: Readonly<Record<`${VerticalEnum}`, string>>;
    /** Group subtitles inside one vertical. */
    readonly groupFeatures: string;
    readonly groupLimits: string;
    readonly groupComplements: string;
}

/** Fixed copy of the proposal PDF by language. */
export const PROPOSAL_COPY: Readonly<Record<CommercialProposalLocale, ProposalCopy>> = {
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
        pageOf: ({ page, pages }) => `Página ${page} de ${pages}`,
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
        pageOf: ({ page, pages }) => `Page ${page} of ${pages}`,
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
        pageOf: ({ page, pages }) => `Página ${page} de ${pages}`,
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
};
