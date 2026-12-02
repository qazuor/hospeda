import { z } from 'zod';
import { PaymentProviderError } from '../../provider/errors';
import type { ProviderNotice } from '../../provider/payment-provider';
import { type MercadoPagoSend, parseResponse } from './mercadopago-http';
import { nullAsAbsent } from './mercadopago-null-as-absent';

/** The webhook types this decoder accepts. */
const PREAPPROVAL_NOTICE = 'subscription_preapproval';
const PAYMENT_NOTICE = 'payment';
const AUTHORIZED_PAYMENT_NOTICE = 'subscription_authorized_payment';

/**
 * The part of a charge record (`GET /authorized_payments/{id}`) the decoder needs: which payment
 * it names. A record still waiting for its payment reads `payment: null` or no payment id.
 */
const ChargeRecordReadSchema = z.object({
    id: z.union([z.string(), z.number()]).transform(String),
    payment: nullAsAbsent({
        schema: z.object({
            id: nullAsAbsent({ schema: z.union([z.string(), z.number()]).transform(String) })
        })
    })
});

/**
 * Decodes the JSON body used by Mercado Pago Webhooks. Signature checks belong to the receiver.
 *
 * - `subscription_preapproval` → an `authorization` notice.
 * - `payment` → a `charge` notice.
 * - `subscription_authorized_payment` (HOS-2748) → a `charge` notice for the payment the charge
 *   record names. The body names only the record, so the decoder reads that record by id
 *   (`send`) to learn its payment id. The notice still carries only kind, id and version: the
 *   charge's state comes, as for a `payment` notice, from a fresh `readCharge` (GUARD:G17), and the
 *   payment row is written once whichever of the two notices arrives first (`uq_payment_provider_fact`).
 *   A record that names no payment yet, or that our account cannot find (404), decodes as
 *   `INVALID_NOTICE`: there is no charge to read, and the `payment` notice (or a later record
 *   notice) brings it. Any other read failure propagates, so the delivery is retried.
 *
 * @param args.body - The delivery body
 * @param args.send - The adapter's request function; needed only for charge-record notices
 */
export async function decodeMercadoPagoNotice(args: {
    readonly body: string;
    readonly send?: MercadoPagoSend;
}): Promise<ProviderNotice> {
    let value: unknown;
    try {
        value = JSON.parse(args.body);
    } catch (cause) {
        throw invalidNotice({ type: 'unknown', cause });
    }

    const candidate = typeof value === 'object' && value !== null ? value : {};
    const type =
        'type' in candidate && typeof candidate.type === 'string' ? candidate.type : 'unknown';
    const data = 'data' in candidate ? candidate.data : undefined;
    const id = typeof data === 'object' && data !== null && 'id' in data ? data.id : undefined;
    if (
        (type !== PREAPPROVAL_NOTICE &&
            type !== PAYMENT_NOTICE &&
            type !== AUTHORIZED_PAYMENT_NOTICE) ||
        (typeof id !== 'string' && typeof id !== 'number')
    ) {
        throw invalidNotice({ type });
    }

    // A null version reads like an absent one (HOS-1724).
    const version = 'version' in candidate ? (candidate.version ?? undefined) : undefined;
    if (version !== undefined && typeof version !== 'string' && typeof version !== 'number') {
        throw invalidNotice({ type });
    }
    const noticeVersion = version === undefined ? '0' : String(version);
    if (type === AUTHORIZED_PAYMENT_NOTICE)
        return {
            resourceKind: 'charge',
            resourceId: await readChargeRecordPaymentId({ recordId: String(id), send: args.send }),
            version: noticeVersion
        };
    return {
        resourceKind: type === PREAPPROVAL_NOTICE ? 'authorization' : 'charge',
        resourceId: String(id),
        version: noticeVersion
    };
}

/** Reads one charge record by id and returns the payment id it names (HOS-2748). */
async function readChargeRecordPaymentId(args: {
    readonly recordId: string;
    readonly send: MercadoPagoSend | undefined;
}): Promise<string> {
    if (args.send === undefined)
        throw new PaymentProviderError({
            code: 'UNAVAILABLE',
            capability: 'notify',
            message: 'A Mercado Pago charge record notice needs a read to name its charge'
        });
    const response = await args.send({
        capability: 'read',
        method: 'GET',
        path: `/authorized_payments/${encodeURIComponent(args.recordId)}`
    });
    let record: z.infer<typeof ChargeRecordReadSchema>;
    try {
        record = await parseResponse(ChargeRecordReadSchema, response, 'read');
    } catch (error) {
        // A record our account cannot find names no charge we could read either: acknowledged,
        // like any other notice we do not process. The `payment` notice still brings the charge.
        if (error instanceof PaymentProviderError && error.code === 'NOT_FOUND')
            throw invalidNotice({ type: `${AUTHORIZED_PAYMENT_NOTICE} for an unknown record` });
        throw error;
    }
    const paymentId = record.payment?.id;
    if (paymentId === undefined || paymentId.length === 0)
        throw invalidNotice({ type: `${AUTHORIZED_PAYMENT_NOTICE} without a payment` });
    return paymentId;
}

function invalidNotice(args: {
    readonly type: string;
    readonly cause?: unknown;
}): PaymentProviderError {
    return new PaymentProviderError({
        code: 'INVALID_NOTICE',
        capability: 'notify',
        message: `Unsupported Mercado Pago notice type: ${args.type}`,
        ...(args.cause === undefined ? {} : { cause: args.cause })
    });
}
