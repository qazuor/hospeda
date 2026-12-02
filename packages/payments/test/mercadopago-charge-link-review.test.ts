/**
 * HOS-2748 review fixes over the charge link sources (TEST:HOS2748:1 harness):
 *
 * - a link the payment names itself (sources 1 and 2) is cross-checked against our reference and
 *   fails closed when our reference holds a different authorization;
 * - the reference deferral (source 3 not confirmed by source 4) is bounded by the payment age
 *   (`REFERENCE_LINK_DEFERRAL_WINDOW_MS`), after which the payment reads unlinked and warns.
 */
import { createAdjustableClock } from '@repo/test-clock';
import { describe, expect, it, vi } from 'vitest';
import type { MercadoPagoWarn } from '../src/adapters/mercadopago/mercadopago-reference-link';
import { REFERENCE_LINK_DEFERRAL_WINDOW_MS } from '../src/index';
import { PaymentProviderError } from '../src/provider/errors';
import {
    adapterFor,
    CREATED,
    chargeRecord,
    firstChargeWithoutLink,
    OTHER_PREAPPROVAL,
    ourLookup,
    PAYMENT,
    PREAPPROVAL,
    RECORDS,
    SUBSCRIPTION
} from './helpers/mercadopago-charge-link-harness';

describe('HOS-2748 review: a link the payment names itself is cross-checked against our reference', () => {
    const renewal = (link: string) =>
        firstChargeWithoutLink({
            operation_type: 'recurring_payment',
            metadata: { preapproval_id: link },
            point_of_interaction: {
                type: 'SUBSCRIPTIONS',
                transaction_data: { subscription_id: link }
            }
        });

    it('our reference holding the same authorization: links it', async () => {
        // Arrange
        const { adapter } = adapterFor({
            payment: renewal(PREAPPROVAL),
            recordsByAuthorization: RECORDS,
            authorizationForReference: ourLookup(PREAPPROVAL)
        });

        // Act
        const { snapshot } = await adapter.readCharge({ chargeId: PAYMENT });

        // Assert
        expect(snapshot.authorizationId).toBe(PREAPPROVAL);
    });

    it('our reference holding a DIFFERENT authorization: fails closed like sources 1 and 2 disagreeing', async () => {
        // Arrange
        const { adapter } = adapterFor({
            payment: renewal(PREAPPROVAL),
            recordsByAuthorization: RECORDS,
            authorizationForReference: ourLookup(OTHER_PREAPPROVAL)
        });

        // Act
        const error = await adapter.readCharge({ chargeId: PAYMENT }).then(
            () => null,
            (caught: unknown) => caught
        );

        // Assert
        expect(error).toBeInstanceOf(PaymentProviderError);
        expect(error).toMatchObject({
            code: 'UNAVAILABLE',
            message: 'Mercado Pago returned conflicting authorization links'
        });
        expect((error as PaymentProviderError).incompleteRead).not.toBe(true);
    });

    it("a reference that is not ours: the payment's own link wins", async () => {
        // Arrange
        const lookup = ourLookup(null);
        const { adapter } = adapterFor({
            payment: { ...renewal(PREAPPROVAL), external_reference: 'purchase-123' },
            recordsByAuthorization: RECORDS,
            authorizationForReference: lookup
        });

        // Act
        const { snapshot } = await adapter.readCharge({ chargeId: PAYMENT });

        // Assert
        expect(snapshot.authorizationId).toBe(PREAPPROVAL);
        expect(lookup).toHaveBeenCalledWith({ reference: 'purchase-123' });
    });

    it("no lookup wired (e.g. the watch bridge): the payment's own link wins, as before", async () => {
        // Arrange
        const { adapter } = adapterFor({
            payment: renewal(PREAPPROVAL),
            recordsByAuthorization: RECORDS
        });

        // Act
        const { snapshot } = await adapter.readCharge({ chargeId: PAYMENT });

        // Assert
        expect(snapshot.authorizationId).toBe(PREAPPROVAL);
    });
});

describe('HOS-2748 review: the reference deferral is bounded by the payment age', () => {
    /** The relinked case: our subscription now holds a new preapproval that never lists the old charge. */
    const relinkedRecords = {
        [OTHER_PREAPPROVAL]: [
            chargeRecord({
                preapproval_id: OTHER_PREAPPROVAL,
                payment: { id: 999, status: 'approved' }
            })
        ]
    } as const;
    const createdMs = new Date(CREATED).getTime();

    it('young payment not listed: defers (UNAVAILABLE, incompleteRead) and does not warn', async () => {
        // Arrange
        const warn = vi.fn<MercadoPagoWarn>();
        const { adapter } = adapterFor({
            clock: createAdjustableClock({
                start: new Date(createdMs + REFERENCE_LINK_DEFERRAL_WINDOW_MS - 1000)
            }),
            recordsByAuthorization: relinkedRecords,
            authorizationForReference: ourLookup(OTHER_PREAPPROVAL),
            warn
        });

        // Act + Assert
        await expect(adapter.readCharge({ chargeId: PAYMENT })).rejects.toMatchObject({
            code: 'UNAVAILABLE',
            incompleteRead: true
        });
        expect(warn).not.toHaveBeenCalled();
    });

    it('old payment not listed: reads unlinked as before HOS-2748 and warns with ids only', async () => {
        // Arrange
        const warn = vi.fn<MercadoPagoWarn>();
        const { adapter } = adapterFor({
            clock: createAdjustableClock({
                start: new Date(createdMs + REFERENCE_LINK_DEFERRAL_WINDOW_MS + 1000)
            }),
            recordsByAuthorization: relinkedRecords,
            authorizationForReference: ourLookup(OTHER_PREAPPROVAL),
            warn
        });

        // Act
        const { snapshot } = await adapter.readCharge({ chargeId: PAYMENT });

        // Assert
        expect(snapshot.authorizationId).toBeNull();
        expect(snapshot.expiresAt).toBeNull();
        expect(snapshot.reference).toBe(SUBSCRIPTION);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0]?.[0].context).toEqual({
            chargeId: PAYMENT,
            subscriptionId: SUBSCRIPTION,
            authorizationId: OTHER_PREAPPROVAL
        });
    });

    it('old payment that IS listed: still links it', async () => {
        // Arrange
        const warn = vi.fn<MercadoPagoWarn>();
        const { adapter } = adapterFor({
            clock: createAdjustableClock({
                start: new Date(createdMs + 3 * REFERENCE_LINK_DEFERRAL_WINDOW_MS)
            }),
            recordsByAuthorization: RECORDS,
            authorizationForReference: ourLookup(PREAPPROVAL),
            warn
        });

        // Act
        const { snapshot } = await adapter.readCharge({ chargeId: PAYMENT });

        // Assert
        expect(snapshot.authorizationId).toBe(PREAPPROVAL);
        expect(warn).not.toHaveBeenCalled();
    });
});
