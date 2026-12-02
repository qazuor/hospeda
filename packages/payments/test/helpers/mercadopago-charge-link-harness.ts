/**
 * Shared harness of the HOS-2748 charge link tests: the measured payloads of payment
 * 191621639421 (preapproval 9e4a7d5b…, authorized payment 7034505049) and an adapter over a
 * stubbed Mercado Pago. Not a test file itself.
 */
import { createAdjustableClock } from '@repo/test-clock';
import { vi } from 'vitest';
import { MercadoPagoPaymentProvider } from '../../src/adapters/mercadopago/mercadopago-payment-provider';
import type { MercadoPagoWarn } from '../../src/adapters/mercadopago/mercadopago-reference-link';
import type { AuthorizationForReference } from '../../src/index';

export const SUBSCRIPTION = 'a79cbb4c-4ba6-413b-92d5-e28f25b2be25';
export const PREAPPROVAL = '9e4a7d5b1a78425db6477698a90c86ae';
export const OTHER_PREAPPROVAL = 'ffffffffffffffffffffffffffffffff';
export const PAYMENT = '191621639421';
export const RECORD = '7034505049';
export const CREATED = '2026-12-01T15:39:58.000-03:00';

/** The clock every adapter uses unless a test passes its own: two seconds after `CREATED`. */
export const clock = createAdjustableClock({ start: new Date('2026-12-01T18:40:00.000Z') });

/** The lost first charge, as measured: no metadata link, no point of interaction. */
export function firstChargeWithoutLink(
    overrides: Record<string, unknown> = {}
): Record<string, unknown> {
    return {
        id: Number(PAYMENT),
        date_created: CREATED,
        external_reference: SUBSCRIPTION,
        metadata: {},
        operation_type: 'regular_payment',
        status: 'approved',
        status_detail: 'accredited',
        transaction_amount: 15000,
        transaction_amount_refunded: 0,
        currency_id: 'ARS',
        refunds: [],
        ...overrides
    };
}

/** The charge record of the payment, as `/authorized_payments` returns it. */
export function chargeRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id: Number(RECORD),
        date_created: CREATED,
        external_reference: SUBSCRIPTION,
        preapproval_id: PREAPPROVAL,
        status: 'processed',
        payment: { id: Number(PAYMENT), status: 'approved', status_detail: 'accredited' },
        ...overrides
    };
}

/**
 * An adapter over a stubbed Mercado Pago: the payment, the records of each preapproval and one
 * record by id. Every request path is kept.
 */
export function adapterFor(args: {
    readonly payment?: Record<string, unknown>;
    readonly recordsByAuthorization?: Readonly<Record<string, readonly Record<string, unknown>[]>>;
    readonly recordById?: Record<string, unknown>;
    readonly authorizationForReference?: AuthorizationForReference;
    readonly warn?: MercadoPagoWarn;
    readonly clock?: ReturnType<typeof createAdjustableClock>;
}) {
    const paths: string[] = [];
    const adapter = new MercadoPagoPaymentProvider({
        clock: args.clock ?? clock,
        accessToken: 'test-token',
        ...(args.authorizationForReference
            ? { authorizationForReference: args.authorizationForReference }
            : {}),
        ...(args.warn ? { warn: args.warn } : {}),
        fetch: async (input) => {
            const url = new URL(String(input));
            paths.push(url.pathname);
            const json = (body: unknown) =>
                new Response(JSON.stringify(body), {
                    status: 200,
                    headers: { 'content-type': 'application/json' }
                });
            if (url.pathname === '/authorized_payments/search') {
                const results =
                    args.recordsByAuthorization?.[url.searchParams.get('preapproval_id') ?? ''] ??
                    [];
                return json({ paging: { total: results.length }, results });
            }
            if (url.pathname === `/authorized_payments/${RECORD}`)
                return json(args.recordById ?? chargeRecord());
            if (url.pathname === `/v1/payments/${PAYMENT}`)
                return json(args.payment ?? firstChargeWithoutLink());
            return new Response('{}', { status: 404 });
        }
    });
    return { adapter, paths };
}

/** Our lookup: the subscription of HOS-2748 holds the measured preapproval. */
export function ourLookup(answer: string | null = PREAPPROVAL) {
    return vi.fn<AuthorizationForReference>(async () => answer);
}

/** The records of the measured preapproval: they list the measured payment. */
export const RECORDS = { [PREAPPROVAL]: [chargeRecord()] } as const;
