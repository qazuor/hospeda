// HOS-3579 (A2.44): the sweep compares an agreement payer with its version, and sends an amount
// again only while a decrease is being applied (AC-8.11).
import { eq, payments, providerLinks, subscriptions } from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { createAmountComparison } from '../../../src/services/billing/reconciliation/sweep/comparisons/amount-comparison.js';
import { createCutExpectedAmountPolicy } from '../../../src/services/billing/reconciliation/sweep/comparisons/expected-amount.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    creditedCharge,
    linkedAgreement,
    recordingPorts,
    retireAgreements
} from './support/agreement-lifecycle-fixtures.js';
import { seedDecrease } from './support/agreement-version-fixtures.js';

afterEach(retireAgreements);
afterAll(closeServiceTestPool);

const DAY_MS = 86_400_000;
const INITIAL = 9_000;
const DECREASED = 6_000;
type Agreement = Awaited<ReturnType<typeof linkedAgreement>>;

async function payerOf(f: Agreement) {
    const [payer] = await getServiceTestDb()
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, f.payerId));
    if (!payer) throw new Error('Payer missing');
    return payer;
}

/** One amount comparison of the payer, with a decision recorded a day ago over `versionId`. */
async function compare(f: Agreement, versionId: string | null) {
    const changeAmount = vi.spyOn(f.provider, 'changeAmount');
    const [providerLink] = await getServiceTestDb()
        .select()
        .from(providerLinks)
        .where(eq(providerLinks.subscriptionId, f.payerId));
    if (!providerLink) throw new Error('Link missing');
    const subscription = await payerOf(f);
    const startedAt = f.clock.now();
    const read = await f.provider.readAuthorization({ authorizationId: f.authorizationId });
    changeAmount.mockClear();
    const divergences = await createAmountComparison({
        provider: f.provider,
        clock: f.clock,
        mutations: {
            findLatest: async () => ({
                transition: 'S53',
                decidedAt: new Date(startedAt.getTime() - DAY_MS),
                agreementVersionId: versionId
            })
        }
    })({ subscription, providerLink, read, act: { kind: 'decision', startedAt } });
    return { divergences, sent: changeAmount.mock.calls.map(([call]) => call.amount.amountMinor) };
}

const setProviderAmount = (f: Agreement, amountMinor: number) =>
    f.provider.changeAmount({
        authorizationId: f.authorizationId,
        amount: { amountMinor, currency: 'ARS' }
    });

describe('AC-8.11 the first charge of an agreement', () => {
    it('credited while the payer was pending, it is compared with the first version', async () => {
        // Arrange
        const f = await linkedAgreement({ state: 'PENDING', approved: true, amountMinor: INITIAL });
        f.clock.advance({ ms: 60_000 });
        await creditedCharge(f, recordingPorts(f).ports);
        const payer = await payerOf(f);
        const [payment] = await getServiceTestDb()
            .select()
            .from(payments)
            .where(eq(payments.subscriptionId, f.payerId));
        if (!payment) throw new Error('Payment missing');

        // Act
        const expected = await createCutExpectedAmountPolicy().expectedAmount({
            subscription: payer,
            purpose: { kind: 'PERIOD', chargeCreatedAt: payment.factAt }
        });

        // Assert
        expect(expected).toEqual({
            kind: 'COMPARABLE',
            amountMinor: INITIAL,
            currency: 'ARS',
            source: 'AGREEMENT_VERSION'
        });
        expect(payment.amount).toBe(INITIAL);
    });
});

describe('the sweep and the amount of an agreement', () => {
    it('the same amount needs nothing', async () => {
        const f = await linkedAgreement({ amountMinor: INITIAL });
        expect(await compare(f, f.versionId)).toEqual({ divergences: [], sent: [] });
    });

    it('while a decrease is being applied it sends the new amount again', async () => {
        const f = await linkedAgreement({ amountMinor: INITIAL });
        const versionId = await seedDecrease({
            agreement: f,
            amountMinor: DECREASED,
            status: 'APPLYING',
            createdAt: f.clock.now()
        });
        expect(await compare(f, versionId)).toEqual({ divergences: [], sent: [DECREASED] });
    });

    it.each([
        // The provider still shows the old amount after the decrease was applied here.
        ['ACTIVE', INITIAL, DECREASED],
        // The provider took the decrease that failed here.
        ['FAILED', DECREASED, INITIAL]
    ] as const)('a decrease already %s is marked, never sent', async (status, held, expected) => {
        // Arrange
        const f = await linkedAgreement({ amountMinor: INITIAL });
        await setProviderAmount(f, held);
        const versionId = await seedDecrease({
            agreement: f,
            amountMinor: DECREASED,
            status,
            createdAt: f.clock.now()
        });

        // Act
        const { divergences, sent } = await compare(f, versionId);

        // Assert
        expect(sent).toEqual([]);
        expect(divergences).toEqual([
            {
                reason: 'DIVERGENCIA_DE_MONTO',
                detail: [
                    { field: 'reconciliation_mark.expected_minor', new: expected },
                    { field: 'provider.authorization_amount_minor', new: held }
                ]
            }
        ]);
    });

    it('a decision that names no version never sends an amount', async () => {
        const f = await linkedAgreement({ amountMinor: INITIAL });
        await setProviderAmount(f, DECREASED);
        const { divergences, sent } = await compare(f, null);
        expect(sent).toEqual([]);
        expect(divergences).toHaveLength(1);
    });
});
