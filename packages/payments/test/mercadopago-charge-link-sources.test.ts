/**
 * TEST:HOS2748:1 — every authorization link source of a Mercado Pago payment, alone and together.
 *
 * Since 2026-12-01 a FIRST charge (`operation_type: regular_payment`) comes with `metadata: {}`
 * and no `point_of_interaction` (lie M15). The shapes below are the measured payloads of
 * HOS-2748 (payment 191621639421, preapproval 9e4a7d5b…, authorized payment 7034505049), with
 * the fields the adapter does not read left out.
 */
import { createAdjustableClock } from '@repo/test-clock';
import { describe, expect, it, vi } from 'vitest';
import { MercadoPagoPaymentProvider } from '../src/adapters/mercadopago/mercadopago-payment-provider';
import type { AuthorizationForReference } from '../src/index';
import { PaymentProviderError } from '../src/provider/errors';

const SUBSCRIPTION = 'a79cbb4c-4ba6-413b-92d5-e28f25b2be25';
const PREAPPROVAL = '9e4a7d5b1a78425db6477698a90c86ae';
const OTHER_PREAPPROVAL = 'ffffffffffffffffffffffffffffffff';
const PAYMENT = '191621639421';
const RECORD = '7034505049';
const CREATED = '2026-12-01T15:39:58.000-03:00';

const clock = createAdjustableClock({ start: new Date('2026-12-01T18:40:00.000Z') });

/** The lost first charge, as measured: no metadata link, no point of interaction. */
function firstChargeWithoutLink(overrides: Record<string, unknown> = {}): Record<string, unknown> {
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
function chargeRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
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
function adapterFor(args: {
    readonly payment?: Record<string, unknown>;
    readonly recordsByAuthorization?: Readonly<Record<string, readonly Record<string, unknown>[]>>;
    readonly recordById?: Record<string, unknown>;
    readonly authorizationForReference?: AuthorizationForReference;
}) {
    const paths: string[] = [];
    const adapter = new MercadoPagoPaymentProvider({
        clock,
        accessToken: 'test-token',
        ...(args.authorizationForReference
            ? { authorizationForReference: args.authorizationForReference }
            : {}),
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
function ourLookup(answer: string | null = PREAPPROVAL) {
    return vi.fn<AuthorizationForReference>(async () => answer);
}

const RECORDS = { [PREAPPROVAL]: [chargeRecord()] } as const;

describe('TEST:HOS2748:1 the authorization link of a payment is the OR of every source', () => {
    it('source 1 alone: metadata.preapproval_id links it, without asking our lookup', async () => {
        // Arrange
        const lookup = ourLookup();
        const { adapter } = adapterFor({
            payment: firstChargeWithoutLink({ metadata: { preapproval_id: PREAPPROVAL } }),
            recordsByAuthorization: RECORDS,
            authorizationForReference: lookup
        });

        // Act
        const { snapshot } = await adapter.readCharge({ chargeId: PAYMENT });

        // Assert
        expect(snapshot.authorizationId).toBe(PREAPPROVAL);
        expect(lookup).not.toHaveBeenCalled();
    });

    it('source 2 alone: the point of interaction links it (the shape before 2026-12-01)', async () => {
        // Arrange
        const lookup = ourLookup();
        const { adapter } = adapterFor({
            payment: firstChargeWithoutLink({
                point_of_interaction: {
                    type: 'SUBSCRIPTIONS',
                    transaction_data: { subscription_id: PREAPPROVAL }
                }
            }),
            recordsByAuthorization: RECORDS,
            authorizationForReference: lookup
        });

        // Act
        const { snapshot } = await adapter.readCharge({ chargeId: PAYMENT });

        // Assert
        expect(snapshot.authorizationId).toBe(PREAPPROVAL);
        expect(lookup).not.toHaveBeenCalled();
    });

    it('a renewal with both sources (recurring_payment) still links it', async () => {
        // Arrange
        const { adapter } = adapterFor({
            payment: firstChargeWithoutLink({
                operation_type: 'recurring_payment',
                metadata: { preapproval_id: PREAPPROVAL },
                point_of_interaction: {
                    type: 'SUBSCRIPTIONS',
                    transaction_data: { subscription_id: PREAPPROVAL }
                }
            }),
            recordsByAuthorization: RECORDS
        });

        // Act
        const { snapshot } = await adapter.readCharge({ chargeId: PAYMENT });

        // Assert
        expect(snapshot.authorizationId).toBe(PREAPPROVAL);
    });

    it('sources 1 and 2 that disagree still fail closed', async () => {
        // Arrange
        const { adapter } = adapterFor({
            payment: firstChargeWithoutLink({
                metadata: { preapproval_id: PREAPPROVAL },
                point_of_interaction: {
                    type: 'SUBSCRIPTIONS',
                    transaction_data: { subscription_id: OTHER_PREAPPROVAL }
                }
            })
        });

        // Act + Assert
        await expect(adapter.readCharge({ chargeId: PAYMENT })).rejects.toMatchObject({
            code: 'UNAVAILABLE',
            message: 'Mercado Pago returned conflicting authorization links'
        });
    });

    it('sources 3 + 4 alone: the measured lost payment links through our reference and its records', async () => {
        // Arrange
        const lookup = ourLookup();
        const { adapter, paths } = adapterFor({
            recordsByAuthorization: RECORDS,
            authorizationForReference: lookup
        });

        // Act
        const { snapshot } = await adapter.readCharge({ chargeId: PAYMENT });

        // Assert
        expect(snapshot.authorizationId).toBe(PREAPPROVAL);
        expect(snapshot.purpose).toBe('charge');
        expect(snapshot.reference).toBe(SUBSCRIPTION);
        expect(snapshot.status).toBe('approved');
        expect(lookup).toHaveBeenCalledWith({ reference: SUBSCRIPTION });
        expect(paths).toContain('/authorized_payments/search');
    });

    it('a REJECTED first charge without link is linked too, so the decline path can run', async () => {
        // Arrange
        const { adapter } = adapterFor({
            payment: firstChargeWithoutLink({
                status: 'rejected',
                status_detail: 'cc_rejected_high_risk',
                transaction_amount_refunded: undefined
            }),
            recordsByAuthorization: {
                [PREAPPROVAL]: [
                    chargeRecord({
                        payment: { id: Number(PAYMENT), status: 'rejected' }
                    })
                ]
            },
            authorizationForReference: ourLookup()
        });

        // Act
        const { snapshot } = await adapter.readCharge({ chargeId: PAYMENT });

        // Assert
        expect(snapshot.authorizationId).toBe(PREAPPROVAL);
        expect(snapshot.status).toBe('rejected');
        expect(snapshot.declineReason).toBe('cc_rejected_high_risk');
    });

    it('every source absent and no lookup wired: unlinked, exactly as before', async () => {
        // Arrange
        const { adapter, paths } = adapterFor({ recordsByAuthorization: RECORDS });

        // Act
        const { snapshot } = await adapter.readCharge({ chargeId: PAYMENT });

        // Assert
        expect(snapshot.authorizationId).toBeNull();
        expect(snapshot.reference).toBe(SUBSCRIPTION);
        expect(paths).toEqual([`/v1/payments/${PAYMENT}`]);
    });

    it('a reference that is not ours (a page purchase id) stays unlinked and reads no records', async () => {
        // Arrange
        const lookup = ourLookup(null);
        const { adapter, paths } = adapterFor({
            payment: firstChargeWithoutLink({ external_reference: 'purchase-123' }),
            recordsByAuthorization: RECORDS,
            authorizationForReference: lookup
        });

        // Act
        const { snapshot } = await adapter.readCharge({ chargeId: PAYMENT });

        // Assert
        expect(snapshot.authorizationId).toBeNull();
        expect(snapshot.reference).toBe('purchase-123');
        expect(lookup).toHaveBeenCalledWith({ reference: 'purchase-123' });
        expect(paths).toEqual([`/v1/payments/${PAYMENT}`]);
    });

    it('a one-time page payment (CHECKOUT) never asks our lookup, even if it would answer', async () => {
        // Arrange
        const lookup = ourLookup();
        const { adapter } = adapterFor({
            payment: firstChargeWithoutLink({
                operation_type: 'regular_payment',
                point_of_interaction: { type: 'CHECKOUT' }
            }),
            recordsByAuthorization: RECORDS,
            authorizationForReference: lookup
        });

        // Act
        const { snapshot } = await adapter.readCharge({ chargeId: PAYMENT });

        // Assert
        expect(snapshot.authorizationId).toBeNull();
        expect(lookup).not.toHaveBeenCalled();
    });

    it('a card validation never asks our lookup, by operation type or by zero amount', async () => {
        // Arrange
        const lookup = ourLookup();
        const byType = adapterFor({
            payment: firstChargeWithoutLink({ operation_type: 'card_validation' }),
            authorizationForReference: lookup
        });
        const byAmount = adapterFor({
            payment: firstChargeWithoutLink({
                operation_type: undefined,
                external_reference: null,
                transaction_amount: 0
            }),
            authorizationForReference: lookup
        });

        // Act
        const typed = (await byType.adapter.readCharge({ chargeId: PAYMENT })).snapshot;
        const zero = (await byAmount.adapter.readCharge({ chargeId: PAYMENT })).snapshot;

        // Assert
        expect(typed.authorizationId).toBeNull();
        expect(zero.authorizationId).toBeNull();
        expect(zero.purpose).toBe('cardValidation');
        expect(lookup).not.toHaveBeenCalled();
    });

    it('a zero-amount payment never asks our lookup, even with our reference and no type', async () => {
        // Arrange
        const lookup = ourLookup();
        const { adapter } = adapterFor({
            payment: firstChargeWithoutLink({ operation_type: undefined, transaction_amount: 0 }),
            recordsByAuthorization: RECORDS,
            authorizationForReference: lookup
        });

        // Act
        const { snapshot } = await adapter.readCharge({ chargeId: PAYMENT });

        // Assert
        expect(snapshot.authorizationId).toBeNull();
        expect(lookup).not.toHaveBeenCalled();
    });

    it('our reference whose authorization does NOT list the payment is never linked: the read defers', async () => {
        // Arrange: our subscription holds a preapproval whose records name another payment.
        const { adapter } = adapterFor({
            recordsByAuthorization: {
                [OTHER_PREAPPROVAL]: [
                    chargeRecord({
                        preapproval_id: OTHER_PREAPPROVAL,
                        payment: { id: 999, status: 'approved' }
                    })
                ]
            },
            authorizationForReference: ourLookup(OTHER_PREAPPROVAL)
        });

        // Act
        const error = await adapter.readCharge({ chargeId: PAYMENT }).then(
            () => null,
            (caught: unknown) => caught
        );

        // Assert
        expect(error).toBeInstanceOf(PaymentProviderError);
        expect(error).toMatchObject({ code: 'UNAVAILABLE', incompleteRead: true });
    });

    it('our reference whose authorization has no records yet defers instead of dropping the charge', async () => {
        // Arrange
        const { adapter } = adapterFor({
            recordsByAuthorization: {},
            authorizationForReference: ourLookup()
        });

        // Act + Assert
        await expect(adapter.readCharge({ chargeId: PAYMENT })).rejects.toMatchObject({
            code: 'UNAVAILABLE',
            incompleteRead: true
        });
    });

    it('an empty answer from our lookup is read as "not ours"', async () => {
        // Arrange
        const { adapter, paths } = adapterFor({ authorizationForReference: ourLookup('') });

        // Act
        const { snapshot } = await adapter.readCharge({ chargeId: PAYMENT });

        // Assert
        expect(snapshot.authorizationId).toBeNull();
        expect(paths).toEqual([`/v1/payments/${PAYMENT}`]);
    });
});

describe('TEST:HOS2748:1 a subscription_authorized_payment notice names the charge of its record', () => {
    const recordNotice = JSON.stringify({
        type: 'subscription_authorized_payment',
        entity: 'authorized_payment',
        action: 'created',
        data: { id: RECORD }
    });
    const paymentNotice = JSON.stringify({ type: 'payment', data: { id: PAYMENT } });

    it('reads the record by id and decodes a charge notice for its payment', async () => {
        // Arrange
        const { adapter, paths } = adapterFor({});

        // Act
        const notice = await adapter.decodeNotice({ headers: {}, body: recordNotice });

        // Assert
        expect(notice).toEqual({ resourceKind: 'charge', resourceId: PAYMENT, version: '0' });
        expect(paths).toEqual([`/authorized_payments/${RECORD}`]);
    });

    it('decodes to the very notice the payment delivery decodes to, so one payment row is written', async () => {
        // Arrange
        const { adapter } = adapterFor({});

        // Act: in either order, and twice.
        const notices = [
            await adapter.decodeNotice({ headers: {}, body: recordNotice }),
            await adapter.decodeNotice({ headers: {}, body: paymentNotice }),
            await adapter.decodeNotice({ headers: {}, body: recordNotice })
        ];

        // Assert
        expect(new Set(notices.map((notice) => JSON.stringify(notice))).size).toBe(1);
    });

    it('a record our account cannot find (404) is not a charge either: INVALID_NOTICE', async () => {
        // Arrange
        const { adapter } = adapterFor({});
        const unknown = JSON.stringify({
            type: 'subscription_authorized_payment',
            data: { id: 'unknown-record' }
        });

        // Act + Assert
        await expect(adapter.decodeNotice({ headers: {}, body: unknown })).rejects.toMatchObject({
            code: 'INVALID_NOTICE',
            capability: 'notify'
        });
    });

    it.each([
        ['no payment', chargeRecord({ payment: undefined })],
        ['a null payment', chargeRecord({ payment: null })],
        ['a payment without id', chargeRecord({ payment: { status: 'scheduled' } })],
        ['a payment with a null id', chargeRecord({ payment: { id: null } })]
    ])('a record with %s is not a charge yet: INVALID_NOTICE', async (_label, record) => {
        // Arrange
        const { adapter } = adapterFor({ recordById: record });

        // Act + Assert
        await expect(
            adapter.decodeNotice({ headers: {}, body: recordNotice })
        ).rejects.toMatchObject({ code: 'INVALID_NOTICE', capability: 'notify' });
    });
});
