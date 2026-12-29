// HOS-3374: the agreement retry rule costs an ordinary subscription nothing: not one extra read.
import type { SelectProviderLink, SelectSubscription } from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { describe, expect, it, vi } from 'vitest';
import { createAmountComparison } from '../../../../../../src/services/billing/reconciliation/sweep/comparisons/amount-comparison.js';

const DAY_MS = 86_400_000;
const now = new Date('2026-12-26T12:00:00Z');

vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    getDb: () => {
        throw new Error('an ordinary subscription must not read here');
    }
}));

async function compare(input: { readonly decidedAt: Date; readonly transition: 'S30' | 'S37' }) {
    const provider = new FakePaymentProvider({
        idNamespace: crypto.randomUUID(),
        clock: { now: () => now },
        honestAbout: [{ lie: 'M1', why: 'the fixture needs the authorization creation to land' }]
    });
    const { authorizationId } = await provider.authorize({
        reference: 'row',
        reason: 'Plan',
        // An amount nobody of ours decided: an ordinary subscription is still sent ours.
        amount: { amountMinor: 700_000, currency: 'ARS' },
        cadence: { everyMonths: 1 },
        returnUrl: 'https://example.test/return'
    });
    await provider.approve({ authorizationId });
    const read = await provider.readAuthorization({ authorizationId });
    const changeAmount = vi.spyOn(provider, 'changeAmount');
    const findLatest = vi.fn(async () => ({
        transition: input.transition,
        decidedAt: input.decidedAt,
        agreementVersionId: null
    }));
    const divergences = await createAmountComparison({
        provider,
        clock: { now: () => now },
        expectedAmounts: {
            expectedAmount: async () => ({
                kind: 'COMPARABLE',
                amountMinor: 250_000,
                currency: 'ARS',
                source: 'ANCHORED'
            })
        },
        mutations: { findLatest }
    })({
        subscription: { id: 'row', class: 'PRINCIPAL', status: 'ACTIVE' } as SelectSubscription,
        providerLink: { providerId: authorizationId } as SelectProviderLink,
        read,
        act: { kind: 'decision', startedAt: now }
    });
    return {
        divergences,
        sent: changeAmount.mock.calls.map(([call]) => call.amount.amountMinor),
        decisionReads: findLatest.mock.calls
    };
}

describe('an ordinary subscription', () => {
    it.each([
        'S30',
        'S37'
    ] as const)('inside the window %s is sent again over any amount', async (transition) => {
        expect(await compare({ transition, decidedAt: new Date(now.getTime() - DAY_MS) })).toEqual({
            divergences: [],
            sent: [250_000],
            decisionReads: [[{ subscriptionId: 'row' }]]
        });
    });

    it('after the window it is marked and nothing is sent', async () => {
        const { divergences, sent } = await compare({
            transition: 'S30',
            decidedAt: new Date(now.getTime() - 3 * DAY_MS)
        });
        expect(sent).toEqual([]);
        expect(divergences).toMatchObject([{ reason: 'DIVERGENCIA_DE_MONTO' }]);
    });
});
