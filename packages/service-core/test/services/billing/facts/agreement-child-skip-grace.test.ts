// HOS-3547 (A2.12): no agreement child emits a grace fact, and the static rule watches it.
import {
    manualPaymentModel,
    manualPayments,
    payments,
    providerLinks,
    subscriptions
} from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { PermissionEnum } from '@repo/schemas';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildSuspendedFact } from '../../../../src/services/billing/facts/suspended-fact.js';
import { enterGraceOnRejectedCharge } from '../../../../src/services/billing/subscription/enter-grace.service.js';
import { exitGraceOnCreditedPayment } from '../../../../src/services/billing/subscription/exit-grace.service.js';
import { openDueManualInstallments } from '../../../../src/services/billing/subscription/open-manual-installment.service.js';
import { reactivateSuspendedOnCreditedPayment } from '../../../../src/services/billing/subscription/reactivate-suspended.service.js';
import { registerManualPayment } from '../../../../src/services/billing/subscription/register-manual-payment.service.js';
import {
    childSkipNow,
    childSkipPorts,
    childSkipRow,
    fakeFactDb
} from './support/agreement-child-skip-fixtures.ts';

const state = vi.hoisted(() => ({ db: undefined as unknown }));

vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    getDb: () => state.db
}));
vi.mock('@repo/verticals', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/verticals')>()),
    isAdministrativeActionPermitted: () => true,
    resolveAdministrativeActionStep: () => ({ allowed: true, step: 'acc_3' })
}));

afterEach(() => vi.restoreAllMocks());

/** A SUCCEEDED payment row that names the driven subscription. */
const succeededPayment = (paymentId: string, subscriptionId: string) => ({
    id: paymentId,
    subscriptionId,
    status: 'SUCCEEDED',
    amount: 100,
    currency: 'ARS'
});

/** A provider link row for the driven subscription. */
const link = { subscriptionId: 'ignored', provider: 'MERCADO_PAGO', providerId: 'auth' };

describe('buildSuspendedFact skips an agreement child', () => {
    it('returns undefined for a child and a fact for an ordinary principal', () => {
        const child = childSkipRow({ paymentMethod: 'AGREEMENT', status: 'ACTIVE' });
        const principal = childSkipRow({ paymentMethod: 'CARD', status: 'ACTIVE' });
        const args = {
            occurredAt: childSkipNow,
            trigger: 'GRACE_EXPIRED' as const,
            occurrenceId: 'occ'
        };
        expect(
            buildSuspendedFact({
                subscription: { ...child, graceStartedAt: null } as never,
                ...args
            })
        ).toBeUndefined();
        expect(
            buildSuspendedFact({
                subscription: { ...principal, graceStartedAt: null } as never,
                ...args
            })
        ).toMatchObject({
            kind: 'SUSPENDED_FOR_ARREARS',
            subscriptionClass: 'PRINCIPAL',
            vertical: 'venue'
        });
    });
});

describe('grace facts of an agreement child (HOS-3547)', () => {
    it('a child leaving grace emits no RECOVERED (exit-grace)', async () => {
        const row = childSkipRow({ paymentMethod: 'AGREEMENT', status: 'GRACE_PERIOD' });
        const paymentId = crypto.randomUUID();
        const ports = childSkipPorts();
        state.db = fakeFactDb(
            new Map<object, readonly object[]>([
                [payments, [succeededPayment(paymentId, row.id)]],
                [subscriptions, [{ subscription: row, providerLink: link }]]
            ])
        );
        const result = await exitGraceOnCreditedPayment({ paymentId }, ports);
        expect(result).toEqual({ outcome: 'NOT_APPLICABLE', reason: 'NOT_CARD_PRINCIPAL' });
        expect(ports.billingFacts.emit).not.toHaveBeenCalled();
    });

    it('a child leaving suspension emits no RECOVERED (reactivate-suspended)', async () => {
        const row = childSkipRow({ paymentMethod: 'AGREEMENT', status: 'SUSPENDED' });
        const paymentId = crypto.randomUUID();
        const ports = childSkipPorts();
        state.db = fakeFactDb(
            new Map<object, readonly object[]>([
                [payments, [succeededPayment(paymentId, row.id)]],
                [subscriptions, [{ subscription: row, providerLink: link }]]
            ])
        );
        const result = await reactivateSuspendedOnCreditedPayment({ paymentId }, ports);
        expect(result).toEqual({
            outcome: 'NOT_APPLICABLE',
            reason: 'NOT_CARD_PRINCIPAL',
            subscriptionId: row.id
        });
        expect(ports.billingFacts.emit).not.toHaveBeenCalled();
    });

    it('a child entering grace emits no GRACE_STARTED (enter-grace)', async () => {
        const row = childSkipRow({ paymentMethod: 'AGREEMENT', status: 'ACTIVE' });
        const ports = childSkipPorts();
        state.db = fakeFactDb(new Map([[providerLinks, [{ subscription: row }]]]));
        const provider = new FakePaymentProvider({
            clock: { now: () => childSkipNow },
            idNamespace: crypto.randomUUID(),
            honestAbout: [
                { lie: 'M1', why: 'the fixture needs the authorization creation to land' },
                { lie: 'M8', why: 'the rejected charge must be readable at once' }
            ],
            withoutBehaviour: [{ behaviour: 'RP12', why: 'the card validation charge is not ours' }]
        });
        const { authorizationId } = await provider.authorize({
            reference: row.id,
            reason: 'Agreement',
            amount: { amountMinor: 1500, currency: 'ARS' },
            cadence: { everyMonths: 1 },
            returnUrl: 'https://example.test/return'
        });
        const { chargeId } = await provider.failChargeCycle({
            authorizationId,
            declineReason: 'issuer_declined'
        });
        const result = await enterGraceOnRejectedCharge(
            { chargeId },
            { ...ports, provider, payments: { hasCreditedPayment: async () => false } }
        );
        expect(result).toEqual({ outcome: 'NOT_APPLICABLE', reason: 'NOT_CARD_PRINCIPAL' });
        expect(ports.billingFacts.emit).not.toHaveBeenCalled();
    });

    it('a child opens no installment and emits no GRACE_STARTED (open-manual-installment)', async () => {
        const row = childSkipRow({ paymentMethod: 'AGREEMENT', status: 'ACTIVE' });
        const ports = childSkipPorts();
        state.db = fakeFactDb(new Map([[subscriptions, [row]]]));
        vi.spyOn(manualPaymentModel, 'findDueManualSubscriptions').mockResolvedValue([
            row
        ] as never);
        const summary = await openDueManualInstallments(
            { pageSize: 10 },
            {
                ...ports,
                planPolicy: async () => ({
                    graceDays: 10,
                    allowsPause: false,
                    current: true,
                    sellable: false
                })
            }
        );
        expect(summary).toMatchObject({ opened: 0, skipped: 1 });
        expect(ports.billingFacts.emit).not.toHaveBeenCalled();
    });

    it('a child refuses manual registration and emits no RECOVERED (register-manual-payment)', async () => {
        const row = childSkipRow({ paymentMethod: 'AGREEMENT', status: 'GRACE_PERIOD' });
        const ports = childSkipPorts();
        const installment = {
            id: crypto.randomUUID(),
            subscriptionId: row.id,
            status: 'AWAITING',
            periodStart: childSkipNow
        };
        state.db = fakeFactDb(
            new Map<object, readonly object[]>([
                [subscriptions, [row]],
                [manualPayments, [installment]]
            ])
        );
        vi.spyOn(manualPaymentModel, 'lockInstallment').mockResolvedValue(installment as never);
        await expect(
            registerManualPayment(
                {
                    actor: {
                        id: row.userId,
                        roles: [],
                        permissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS]
                    },
                    subscriptionId: row.id,
                    manualPaymentId: installment.id
                },
                ports
            )
        ).rejects.toMatchObject({ reason: 'AGREEMENT_CHILD_ACT_ON_PAYER' });
        expect(ports.billingFacts.emit).not.toHaveBeenCalled();
    });
});
