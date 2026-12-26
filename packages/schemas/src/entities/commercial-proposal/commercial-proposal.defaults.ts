/**
 * @module entities/commercial-proposal/commercial-proposal.defaults
 *
 * The `commercial.proposalDefaults` platform setting (HOS-3250, spec section
 * 15): the validity a new proposal starts with and the general conditions in
 * the three languages, with the initial text given by the owner.
 */

import { z } from 'zod';
import {
    type CommercialProposalLocale,
    PROPOSAL_CONDITIONS_MAX_LENGTH,
    PROPOSAL_MAX_VALIDITY_DAYS,
    PROPOSAL_MIN_VALIDITY_DAYS
} from './commercial-proposal.constants.js';
import { proposalTextSchema } from './commercial-proposal.schema.js';
import { isWinAnsiPrintable } from './win-ansi-printable.js';

/**
 * One language of the conditions. It must print on the PDF: an emoji here would
 * block every new draft.
 */
function conditionsSchema({ min }: { readonly min: number }) {
    return proposalTextSchema({ min, max: PROPOSAL_CONDITIONS_MAX_LENGTH }).refine(
        (text) => isWinAnsiPrintable({ text }),
        { message: 'zodError.entity.commercialProposal.text.notPrintable' }
    );
}

/** Value of `commercial.proposalDefaults`. An empty `en` or `pt` uses the Spanish text. */
export const CommercialProposalDefaultsSchema = z.object({
    /** Days a new proposal is valid for. */
    validityDays: z.number().int().min(PROPOSAL_MIN_VALIDITY_DAYS).max(PROPOSAL_MAX_VALIDITY_DAYS),
    /** General conditions printed on the PDF, by language. */
    conditions: z.object({
        es: conditionsSchema({ min: 1 }),
        en: conditionsSchema({ min: 0 }),
        pt: conditionsSchema({ min: 0 })
    })
});

/** TypeScript type inferred from {@link CommercialProposalDefaultsSchema}. */
export type CommercialProposalDefaults = z.infer<typeof CommercialProposalDefaultsSchema>;

/** Defaults seeded into an environment, and read while the setting is missing. */
export const COMMERCIAL_PROPOSAL_DEFAULTS: CommercialProposalDefaults = {
    validityDays: 15,
    conditions: {
        es: 'Esta propuesta es válida hasta la fecha indicada. Los precios están expresados en pesos argentinos. Incluye únicamente lo detallado en este documento. El servicio se activa una vez registrado el primer pago y se renueva en cada período hasta que alguna de las partes lo cancele. Los cambios sobre lo acordado se realizan mediante una nueva propuesta. El precio se mantiene fijo durante los primeros 6 meses. Después puede revisarse cada 6 meses, con un aviso previo de al menos 30 días. Si el cliente no está de acuerdo con el nuevo valor, puede cancelar sin costo antes de que entre en vigencia. En los planes anuales, el precio no cambia durante el año ya pagado.',
        en: "This proposal is valid until the date shown. Prices are stated in Argentine pesos. It includes only what is detailed in this document. The service is activated once the first payment is recorded and renews each period until either party cancels it. Changes to what was agreed are made through a new proposal. The price stays fixed for the first 6 months. After that, it may be reviewed every 6 months, with at least 30 days' prior notice. If the customer does not agree with the new price, they may cancel at no cost before it takes effect. On annual plans, the price does not change during the year already paid.",
        pt: 'Esta proposta é válida até a data indicada. Os preços estão expressos em pesos argentinos. Inclui somente o que está detalhado neste documento. O serviço é ativado após o registro do primeiro pagamento e é renovado a cada período até que uma das partes o cancele. As alterações no que foi acordado são feitas por meio de uma nova proposta. O preço permanece fixo durante os primeiros 6 meses. Depois disso, pode ser revisado a cada 6 meses, com aviso prévio de pelo menos 30 dias. Se o cliente não concordar com o novo valor, pode cancelar sem custo antes que ele entre em vigor. Nos planos anuais, o preço não muda durante o ano já pago.'
    }
};

/**
 * The conditions of a proposal in its language, falling back to Spanish when
 * that language is empty.
 *
 * @param input.conditions - The stored conditions
 * @param input.locale - Language of the proposal
 * @returns The text to snapshot
 */
export function resolveProposalConditions({
    conditions,
    locale
}: {
    readonly conditions: CommercialProposalDefaults['conditions'];
    readonly locale: CommercialProposalLocale;
}): string {
    return conditions[locale].trim() === '' ? conditions.es : conditions[locale];
}
