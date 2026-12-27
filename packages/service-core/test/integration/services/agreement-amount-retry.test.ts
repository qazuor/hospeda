// HOS-3374 (A4.2): the sweep completes a decrease that did not reach the provider, and nothing else.
import {
    agreements,
    agreementVersions,
    asc,
    eq,
    providerLinks,
    reconciliationMarks,
    subscriptions
} from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { createPaymentReconciliationMarkPayments } from '../../../src/services/billing/payment/payment-ledger.js';
import { openReconciliationMark } from '../../../src/services/billing/reconciliation/open-reconciliation-mark.service.js';
import { createAmountComparison } from '../../../src/services/billing/reconciliation/sweep/comparisons/amount-comparison.js';
import {
    createRecordedAmountMutationDecisions,
    recordAmountMutationDecided
} from '../../../src/services/billing/reconciliation/sweep/comparisons/amount-mutation-decision.js';
import type { AmountMutationDecisions } from '../../../src/services/billing/reconciliation/sweep/comparisons/amount-mutation-decisions.port.js';
import type { ExpectedAmountPolicy } from '../../../src/services/billing/reconciliation/sweep/comparisons/expected-amount.js';
import { runReconciliationSweep } from '../../../src/services/billing/reconciliation/sweep/reconciliation-sweep.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    resetSeededReconciliationInventory,
    trackSeededReconciliationRow,
    withSeededReconciliationInventory
} from './reconciliation-sweep-fixtures.js';
import {
    linkedAgreement,
    retireAgreements,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';
import { seedDecrease } from './support/agreement-version-fixtures.js';

afterEach(async () => {
    resetSeededReconciliationInventory();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

const DAY_MS = 86_400_000;
const OLD = 9_000;
const NEW = 6_000;
const THIRD = 7_500;

/** An agreement whose decrease was decided a day ago; the provider shows `held`. */
async function decidedDecrease(input: {
    readonly status: 'APPLYING' | 'FAILED';
    readonly held: number;
}) {
    const f = await linkedAgreement({ amountMinor: OLD });
    if (input.held !== OLD)
        await f.provider.changeAmount({
            authorizationId: f.authorizationId,
            amount: { amountMinor: input.held, currency: 'ARS' }
        });
    const decidedAt = new Date(f.clock.now().getTime() - DAY_MS);
    const decreaseId = await seedDecrease({
        agreement: f,
        amountMinor: NEW,
        status: input.status,
        createdAt: decidedAt
    });
    await getServiceTestDb().transaction((tx) =>
        recordAmountMutationDecided({
            subscriptionId: f.payerId,
            transition: 'S52',
            decidedAt,
            actor: { type: 'admin', id: f.userId },
            correlationId: crypto.randomUUID(),
            changes: [{ field: 'agreement_version_id', new: decreaseId }],
            tx
        })
    );
    return { ...f, decreaseId, changeAmount: vi.spyOn(f.provider, 'changeAmount').mockClear() };
}
type Decided = Awaited<ReturnType<typeof decidedDecrease>>;

const amountsSent = (f: Decided) =>
    f.changeAmount.mock.calls.map(([call]) => call.amount.amountMinor);

/** The amount comparison of the payer alone, with the recorded decision unless one is injected. */
async function compare(
    f: Decided,
    ports: {
        readonly mutations?: AmountMutationDecisions;
        readonly expectedAmounts?: ExpectedAmountPolicy;
        readonly shownCurrency?: string;
    } = {}
) {
    const db = getServiceTestDb();
    const [subscription] = await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, f.payerId));
    const [providerLink] = await db
        .select()
        .from(providerLinks)
        .where(eq(providerLinks.subscriptionId, f.payerId));
    if (!subscription || !providerLink) throw new Error('Payer missing');
    const startedAt = f.clock.now();
    const read = await f.provider.readAuthorization({ authorizationId: f.authorizationId });
    const shown = ports.shownCurrency
        ? {
              ...read,
              snapshot: {
                  ...read.snapshot,
                  amount: { ...read.snapshot.amount, currency: ports.shownCurrency }
              }
          }
        : read;
    return createAmountComparison({
        provider: f.provider,
        clock: f.clock,
        mutations: ports.mutations ?? createRecordedAmountMutationDecisions(),
        ...(ports.expectedAmounts ? { expectedAmounts: ports.expectedAmounts } : {})
    })({ subscription, providerLink, read: shown, act: { kind: 'decision', startedAt } });
}

const divergence = (expected: number, held: number) => [
    {
        reason: 'DIVERGENCIA_DE_MONTO',
        detail: [
            { field: 'reconciliation_mark.expected_minor', new: expected },
            { field: 'provider.authorization_amount_minor', new: held }
        ]
    }
];

describe('AC-8.19 a decrease still being applied', () => {
    it('over the old amount it is sent again and the provider ends with the new one', async () => {
        const f = await decidedDecrease({ status: 'APPLYING', held: OLD });
        expect(await compare(f)).toEqual([]);
        expect(amountsSent(f)).toEqual([NEW]);
        const { snapshot } = await f.provider.readAuthorization({
            authorizationId: f.authorizationId
        });
        expect(snapshot.amount.amountMinor).toBe(NEW);
    });

    it('over a third amount it sends nothing and reports the divergence', async () => {
        const f = await decidedDecrease({ status: 'APPLYING', held: THIRD });
        expect(await compare(f)).toEqual(divergence(NEW, THIRD));
        expect(amountsSent(f)).toEqual([]);
    });

    it('over the old number in another currency it sends nothing', async () => {
        const f = await decidedDecrease({ status: 'APPLYING', held: OLD });
        expect(await compare(f, { shownCurrency: 'USD' })).toEqual(divergence(NEW, OLD));
        expect(amountsSent(f)).toEqual([]);
    });

    it('in the sweep, a third amount opens one MOT:5 on the payer and leaves MOT:27 alone', async () => {
        // Arrange
        const f = await decidedDecrease({ status: 'APPLYING', held: THIRD });
        trackSeededReconciliationRow(f.payerId);
        await openReconciliationMark({
            subject: { kind: 'SUBSCRIPTION', subscriptionId: f.payerId },
            reason: 'VERSION_DE_ACUERDO_SIN_APLICAR',
            actor: { type: 'admin', id: f.userId },
            correlationId: crypto.randomUUID()
        });
        const sweep = () =>
            withSeededReconciliationInventory(() =>
                runReconciliationSweep(
                    { mode: 'single' },
                    {
                        provider: f.provider,
                        clock: f.clock,
                        markPayments: createPaymentReconciliationMarkPayments(f.clock),
                        comparisons: [
                            createAmountComparison({
                                provider: f.provider,
                                clock: f.clock,
                                mutations: createRecordedAmountMutationDecisions()
                            })
                        ]
                    }
                )
            );

        // Act
        const first = await sweep();
        const second = await sweep();

        // Assert
        expect(first).toMatchObject({ marksOpened: 1, rowsFailed: 0 });
        expect(second).toMatchObject({ marksOpened: 0, rowsFailed: 0 });
        const marks = await getServiceTestDb()
            .select({ reason: reconciliationMarks.reason, liftedAt: reconciliationMarks.liftedAt })
            .from(reconciliationMarks)
            .where(eq(reconciliationMarks.subscriptionId, f.payerId))
            .orderBy(asc(reconciliationMarks.reason));
        expect(marks).toEqual([
            { reason: 'DIVERGENCIA_DE_MONTO', liftedAt: null },
            { reason: 'VERSION_DE_ACUERDO_SIN_APLICAR', liftedAt: null }
        ]);
        expect(amountsSent(f)).toEqual([]);
    });
});

describe('AC-8.12 a decrease that failed', () => {
    it.each([
        ['the abandoned amount', NEW],
        ['a third amount', THIRD]
    ])('over %s it is reported and never sent', async (_name, held) => {
        const f = await decidedDecrease({ status: 'FAILED', held });
        expect(await compare(f)).toEqual(divergence(OLD, held));
        expect(amountsSent(f)).toEqual([]);
    });

    it('over the amount in force there is nothing to do', async () => {
        const f = await decidedDecrease({ status: 'FAILED', held: OLD });
        expect(await compare(f)).toEqual([]);
        expect(amountsSent(f)).toEqual([]);
    });

    it('failed after the expected amount was read, it reports nothing with a stale amount', async () => {
        const f = await decidedDecrease({ status: 'FAILED', held: THIRD });
        const divergences = await compare(f, {
            expectedAmounts: {
                expectedAmount: async () => ({
                    kind: 'COMPARABLE',
                    amountMinor: NEW,
                    currency: 'ARS',
                    source: 'AGREEMENT_VERSION'
                })
            }
        });
        expect(divergences).toEqual([]);
        expect(amountsSent(f)).toEqual([]);
    });
});

describe('an act that commits between the comparison and the send', () => {
    it.each([
        'agreement',
        'version'
    ] as const)('an abandon that holds the %s is waited for, and nothing is sent', async (held) => {
        // Arrange
        const f = await decidedDecrease({ status: 'APPLYING', held: OLD });
        const abandon = (tx: Pick<ReturnType<typeof getServiceTestDb>, 'update'>) =>
            tx
                .update(agreementVersions)
                .set({ status: 'FAILED', closedAt: f.clock.now() })
                .where(eq(agreementVersions.id, f.decreaseId));

        // Act
        let compared: ReturnType<typeof compare> | undefined;
        await getServiceTestDb().transaction(async (tx) => {
            if (held === 'agreement')
                await tx
                    .select()
                    .from(agreements)
                    .where(eq(agreements.id, f.agreementId))
                    .for('update');
            else await abandon(tx);
            compared = compare(f);
            await waitForLockWaiters();
            // Reached with the agreement alone: the comparison took no version before it.
            if (held === 'agreement') await abandon(tx);
        });

        // Assert
        expect(await compared).toEqual([]);
        expect(amountsSent(f)).toEqual([]);
    });

    it.each([
        ['instant', { decidedAt: new Date('2026-12-26T11:00:00Z') }],
        ['version', { agreementVersionId: crypto.randomUUID() }]
    ])('a decision with another %s sends nothing', async (_name, change) => {
        const f = await decidedDecrease({ status: 'APPLYING', held: OLD });
        const recorded = createRecordedAmountMutationDecisions();
        const divergences = await compare(f, {
            mutations: {
                findLatest: async (input) => {
                    const latest = await recorded.findLatest(input);
                    return latest && input.tx ? { ...latest, ...change } : latest;
                }
            }
        });
        expect(divergences).toEqual([]);
        expect(amountsSent(f)).toEqual([]);
    });

    it('holds no lock while the provider is called', async () => {
        const f = await decidedDecrease({ status: 'APPLYING', held: OLD });
        const free: number[] = [];
        const send = f.changeAmount.getMockImplementation();
        f.changeAmount.mockImplementation(async (input) => {
            await getServiceTestDb().transaction(async (tx) => {
                const rows = [
                    await tx
                        .select({ id: agreements.id })
                        .from(agreements)
                        .where(eq(agreements.id, f.agreementId))
                        .for('update', { noWait: true }),
                    await tx
                        .select({ id: agreementVersions.id })
                        .from(agreementVersions)
                        .where(eq(agreementVersions.agreementId, f.agreementId))
                        .for('update', { noWait: true })
                ];
                free.push(...rows.map((found) => found.length));
            });
            return send ? send(input) : { accepted: true, resourceId: input.authorizationId };
        });
        expect(await compare(f)).toEqual([]);
        expect(free).toEqual([1, 2]);
        expect(amountsSent(f)).toEqual([NEW]);
    });
});
