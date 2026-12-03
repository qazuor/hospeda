import { z } from 'zod';
import type { ChargeSnapshot } from '../../provider/payment-provider';
import { readMercadoPagoChargeWindow } from './mercadopago-charge-window';
import { type MercadoPagoSend, parseResponse, providerError } from './mercadopago-http';
import { nullAsAbsent } from './mercadopago-null-as-absent';
import {
    isMercadoPagoPaymentLinkableByReference,
    MercadoPagoPaymentLinkFieldsSchema,
    readMercadoPagoAuthorizationLink
} from './mercadopago-payment-link';
import {
    type AuthorizationForReference,
    assertMercadoPagoLinkAgreesWithReference,
    type MercadoPagoWarn,
    resolveMercadoPagoLinkByReference
} from './mercadopago-reference-link';

const ReadChargeResponseSchema = z.object({
    id: z.union([z.string(), z.number()]).transform(String),
    date_created: z.string().datetime({ offset: true }),
    external_reference: z.string().nullable().optional(),
    ...MercadoPagoPaymentLinkFieldsSchema.shape,
    // Every documented Mercado Pago payment status; anything else still fails closed.
    status: z.enum([
        'pending',
        'in_process',
        'authorized',
        'in_mediation',
        'cancelled',
        'approved',
        'rejected',
        'refunded',
        'charged_back'
    ]),
    status_detail: z.string().nullable().optional(),
    transaction_amount: z.number().nonnegative(),
    currency_id: z.string().min(1),
    // null is read as absent, so an approved payment without it still fails closed below.
    transaction_amount_refunded: nullAsAbsent({ schema: z.number().nonnegative() }),
    refunds: nullAsAbsent({
        schema: z.array(
            z.object({
                id: z.union([z.string(), z.number()]).transform(String),
                amount: z.number().nonnegative(),
                status: z.string().min(1)
            })
        )
    })
});

/**
 * Maps a Mercado Pago payment status to the domain. `authorized` (reserved,
 * not captured), `in_mediation` (disputed, money held) and `cancelled`
 * (closed before collection) are neither a collection we may count nor a
 * decline we may act on (grace, expiry), so they read as `pending` (HOS-1724).
 */
function toChargeStatus({
    status
}: {
    readonly status: z.infer<typeof ReadChargeResponseSchema>['status'];
}): ChargeSnapshot['status'] {
    if (
        status === 'in_process' ||
        status === 'authorized' ||
        status === 'in_mediation' ||
        status === 'cancelled'
    )
        return 'pending';
    if (status === 'refunded' || status === 'charged_back') return 'approved';
    return status;
}

/**
 * Reads a Mercado Pago payment by id into the domain charge snapshot.
 *
 * Its authorization link is the OR of every source we know, in order (HOS-2748). None is ever
 * dropped, so the read keeps working whichever field Mercado Pago sends tomorrow:
 *
 * 1. `metadata.preapproval_id`;
 * 2. `point_of_interaction.transaction_data.subscription_id` (1 and 2 must agree);
 * 3. + 4. the payment's reference is one of ours with an authorization we hold, AND that
 *    authorization's charge records list the payment (`resolveMercadoPagoLinkByReference`).
 *
 * 3 and 4 run only when 1 and 2 name nothing and the payment does not say it is something else
 * (a one-time page payment or a card validation): those keep reading `authorizationId: null`.
 * When 1 or 2 do name a link and the reference is one of ours holding a DIFFERENT authorization,
 * the read fails closed like 1 and 2 disagreeing (`assertMercadoPagoLinkAgreesWithReference`).
 *
 * @param args.now - The current instant, from the injected clock (bounds the source 3 deferral)
 * @param args.authorizationForReference - Our lookup for sources 3 and 4; absent, they are skipped
 * @param args.warn - Where adapter warnings go; absent, they are dropped
 */
export async function readMercadoPagoCharge(args: {
    readonly chargeId: string;
    readonly send: MercadoPagoSend;
    readonly now: Date;
    readonly sleep?: (ms: number) => Promise<void>;
    readonly authorizationForReference?: AuthorizationForReference;
    readonly warn?: MercadoPagoWarn;
}): Promise<ChargeSnapshot> {
    const response = await args.send({
        capability: 'read',
        path: `/v1/payments/${encodeURIComponent(args.chargeId)}`,
        method: 'GET'
    });
    const parsed = await parseResponse(ReadChargeResponseSchema, response, 'read');
    const ownLink = readMercadoPagoAuthorizationLink(parsed);
    if (ownLink !== null)
        await assertMercadoPagoLinkAgreesWithReference({
            link: ownLink,
            reference: parsed.external_reference ?? null,
            authorizationForReference: args.authorizationForReference
        });
    const authorizationId =
        ownLink ??
        (parsed.transaction_amount > 0 && isMercadoPagoPaymentLinkableByReference(parsed)
            ? await resolveMercadoPagoLinkByReference({
                  chargeId: parsed.id,
                  reference: parsed.external_reference ?? null,
                  paymentCreatedAt: parsed.date_created,
                  now: args.now,
                  authorizationForReference: args.authorizationForReference,
                  ...(args.warn ? { warn: args.warn } : {}),
                  send: args.send,
                  ...(args.sleep ? { sleep: args.sleep } : {})
              })
            : null);
    const status = toChargeStatus({ status: parsed.status });
    const refundedAmount = parsed.transaction_amount_refunded;
    if (
        refundedAmount === undefined &&
        ['approved', 'refunded', 'charged_back'].includes(parsed.status)
    )
        throw providerError('UNAVAILABLE', 'read', 'Mercado Pago payment has no refunded amount');
    const toMinor = (amount: number): number => {
        const minor = Math.round(amount * 100);
        if (!Number.isSafeInteger(minor))
            throw providerError(
                'UNAVAILABLE',
                'read',
                'Mercado Pago payment amount exceeds safe minor units'
            );
        return minor;
    };
    return {
        chargeId: parsed.id,
        createdAt: parsed.date_created,
        expiresAt:
            authorizationId === null
                ? null
                : await readMercadoPagoChargeWindow({
                      authorizationId,
                      payment: { id: parsed.id, createdAt: parsed.date_created },
                      send: args.send,
                      ...(args.sleep ? { sleep: args.sleep } : {})
                  }),
        purpose:
            authorizationId === null &&
            parsed.external_reference == null &&
            parsed.transaction_amount === 0
                ? 'cardValidation'
                : 'charge',
        authorizationId,
        reference: parsed.external_reference ?? null,
        status,
        declineReason: status === 'rejected' ? (parsed.status_detail ?? null) : null,
        amount: {
            amountMinor: toMinor(parsed.transaction_amount),
            currency: parsed.currency_id
        },
        refundedAmount: {
            amountMinor: toMinor(refundedAmount ?? 0),
            currency: parsed.currency_id
        },
        refunds: (parsed.refunds ?? []).map((r) => ({
            refundId: r.id,
            amount: { amountMinor: toMinor(r.amount), currency: parsed.currency_id },
            accredited: r.status === 'approved',
            ...(r.status === 'rejected' || r.status === 'cancelled' ? { rejected: true } : {})
        })),
        chargedBack: parsed.status === 'charged_back'
    };
}
