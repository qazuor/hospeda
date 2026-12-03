import { z } from 'zod';
import { providerError } from './mercadopago-http';

/**
 * Shared Mercado Pago payment fields that can identify its authorization.
 *
 * `operation_type` and `point_of_interaction.type` never link a payment by themselves: they only
 * say whether the reference fallback may be tried (`isMercadoPagoPaymentLinkableByReference`).
 */
export const MercadoPagoPaymentLinkFieldsSchema = z.object({
    metadata: z.object({ preapproval_id: z.unknown().optional() }).nullable().optional(),
    operation_type: z.unknown().optional(),
    point_of_interaction: z
        .object({
            type: z.unknown().optional(),
            transaction_data: z
                .object({ subscription_id: z.unknown().optional() })
                .nullable()
                .optional()
        })
        .nullable()
        .optional()
});

/** The payment fields the link readers look at, as parsed by `MercadoPagoPaymentLinkFieldsSchema`. */
export interface MercadoPagoPaymentLinkFields {
    readonly metadata?: { readonly preapproval_id?: unknown } | null;
    readonly operation_type?: unknown;
    readonly point_of_interaction?: {
        readonly type?: unknown;
        readonly transaction_data?: { readonly subscription_id?: unknown } | null;
    } | null;
}

/**
 * Point-of-interaction types that say the payment was NOT made under an authorization: a
 * one-time payment page (HOS-2179) reads `CHECKOUT`. Such a payment is never linked by its
 * reference, whatever the reference says.
 */
const NOT_AN_AUTHORIZATION_CHARGE_INTERACTIONS: readonly string[] = ['CHECKOUT'];

/** Operation types that are never a charge of an authorization (RP12: a card validation). */
const NOT_AN_AUTHORIZATION_CHARGE_OPERATIONS: readonly string[] = ['card_validation'];

function nonEmptyString(value: unknown): string | null {
    return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * Reads the payment authorization link from the payment itself and fails closed when its two
 * sources conflict. The two sources, in order:
 *
 * 1. `metadata.preapproval_id` (renewals carry it);
 * 2. `point_of_interaction.transaction_data.subscription_id` (renewals and, until 2026-12-01,
 *    first charges carried it).
 *
 * Since 2026-12-01 a first charge carries neither (HOS-2748, lie M15): `null` here does not mean
 * "not a charge of an authorization". The reference fallback (`resolveMercadoPagoLinkByReference`)
 * runs after this one.
 */
export function readMercadoPagoAuthorizationLink(
    input: MercadoPagoPaymentLinkFields
): string | null {
    const metadataId = nonEmptyString(input.metadata?.preapproval_id);
    const interactionId = nonEmptyString(
        input.point_of_interaction?.transaction_data?.subscription_id
    );
    if (metadataId !== null && interactionId !== null && metadataId !== interactionId)
        throw providerError(
            'UNAVAILABLE',
            'read',
            'Mercado Pago returned conflicting authorization links'
        );
    return metadataId ?? interactionId;
}

/**
 * Whether a payment that names no authorization may still be linked through its reference
 * (HOS-2748). It may not when the payment says it is something else: a one-time page payment
 * (`point_of_interaction.type` `CHECKOUT`) or a card validation (`operation_type`
 * `card_validation`). Anything else, including a type Mercado Pago adds tomorrow, may try the
 * fallback, which still needs our own link AND the provider's charge records to agree.
 */
export function isMercadoPagoPaymentLinkableByReference(
    input: MercadoPagoPaymentLinkFields
): boolean {
    const interaction = nonEmptyString(input.point_of_interaction?.type);
    if (interaction !== null && NOT_AN_AUTHORIZATION_CHARGE_INTERACTIONS.includes(interaction))
        return false;
    const operation = nonEmptyString(input.operation_type);
    if (operation !== null && NOT_AN_AUTHORIZATION_CHARGE_OPERATIONS.includes(operation))
        return false;
    return true;
}
