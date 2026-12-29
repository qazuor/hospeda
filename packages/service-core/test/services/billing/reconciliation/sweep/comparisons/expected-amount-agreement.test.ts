// HOS-3579 (A2.44): what the reconciliation expects from an agreement payer comes from its version.
import type { DrizzleClient } from '@repo/db';
import { describe, expect, it } from 'vitest';
import type { AgreementAmountVersion } from '../../../../../../src/services/billing/agreement/agreement-amount-at.js';
import { createCutExpectedAmountPolicy } from '../../../../../../src/services/billing/reconciliation/sweep/comparisons/expected-amount.js';

const at = (iso: string) => new Date(iso);
/** The charge that activated the payer was made before the activation. */
const payerCreatedAt = at('2026-12-01T12:00:00Z');
const activatedAt = at('2026-12-01T12:10:00Z');
const applyingAt = at('2027-02-10T00:00:00Z');
const decreasedAt = at('2027-02-10T06:00:00Z');

const initial: AgreementAmountVersion = {
    id: 'initial',
    status: 'ACTIVE',
    changeKind: 'INITIAL',
    amountMinor: 9_000,
    currency: 'ARS',
    createdAt: at('2026-11-20T00:00:00Z'),
    activatedAt,
    closedAt: null
};
const applying: AgreementAmountVersion = {
    ...initial,
    id: 'decrease',
    status: 'APPLYING',
    changeKind: 'DECREASE',
    amountMinor: 6_000,
    createdAt: applyingAt,
    activatedAt: null
};
const decreased = [
    { ...initial, status: 'SUPERSEDED', closedAt: decreasedAt },
    { ...applying, status: 'ACTIVE', activatedAt: decreasedAt }
] as const;

/** A connection that answers each read in order: the payer, then its versions. */
function database(...answers: readonly (readonly unknown[])[]) {
    const pending = [...answers];
    const reads = { count: 0 };
    const tx = {
        select: () => {
            const answer = pending[reads.count++] ?? [];
            const chain = {
                from: () => chain,
                innerJoin: () => chain,
                where: async () => answer
            };
            return chain;
        }
    };
    return { reads, tx: tx as unknown as DrizzleClient };
}

function expectedOf(
    versions: readonly AgreementAmountVersion[],
    purpose: { kind: 'AUTHORIZATION' } | { kind: 'PERIOD'; chargeCreatedAt: Date },
    payer: { readonly paymentMethod?: string; readonly agreementVersionId?: string } = {}
) {
    const { tx } = database(
        [
            {
                paymentMethod: 'CARD',
                createdAt: payerCreatedAt,
                agreementVersionId: 'initial',
                agreementId: 'agreement',
                ...payer
            }
        ],
        versions
    );
    return createCutExpectedAmountPolicy().expectedAmount({
        subscription: { id: 'payer', class: 'ACUERDO', planVersionId: null, billingOptionId: null },
        purpose,
        executor: tx
    });
}
const comparable = (amountMinor: number) => ({
    kind: 'COMPARABLE',
    amountMinor,
    currency: 'ARS',
    source: 'AGREEMENT_VERSION'
});
const period = (iso: string) => ({ kind: 'PERIOD', chargeCreatedAt: at(iso) }) as const;

describe('AUTHORIZATION: what the provider must hold now', () => {
    it.each([
        ['the version in force', [initial], comparable(9_000)],
        ['the version being applied', [initial, applying], comparable(6_000)],
        ['the decrease once applied', decreased, comparable(6_000)],
        [
            'the version in force after a decrease failed',
            [initial, { ...applying, status: 'FAILED', closedAt: decreasedAt } as const],
            comparable(9_000)
        ],
        [
            'nothing while the offer is not accepted',
            [{ ...initial, status: 'OFFERED', activatedAt: null } as const],
            { kind: 'NOT_COMPARABLE', reason: 'NO_VERSION' }
        ]
    ])('%s', async (_name, versions, expected) => {
        expect(await expectedOf(versions, { kind: 'AUTHORIZATION' })).toEqual(expected);
    });
});

describe('PERIOD: what one charge had to cost', () => {
    it('AC-8.11 a first charge made before the activation is compared with the first version', async () => {
        const charge = period('2026-12-01T12:05:00Z');
        expect(charge.chargeCreatedAt < activatedAt).toBe(true);
        expect(await expectedOf([initial], charge)).toEqual(comparable(9_000));
    });

    it.each([
        ['before the decrease', '2027-02-01T12:00:00Z', comparable(9_000)],
        [
            'while it was being applied',
            '2027-02-10T03:00:00Z',
            { kind: 'NOT_COMPARABLE', reason: 'VERSION_APPLYING' }
        ],
        ['after the decrease', '2027-03-01T12:00:00Z', comparable(6_000)],
        [
            'before the payer existed',
            '2026-12-01T11:59:59Z',
            { kind: 'NOT_COMPARABLE', reason: 'NO_VERSION' }
        ]
    ])('%s', async (_name, iso, expected) => {
        expect(
            await expectedOf(decreased, period(iso), { agreementVersionId: 'decrease' })
        ).toEqual(expected);
    });

    it('a manual payer has no lower bound: its first period may start before its row', async () => {
        expect(
            await expectedOf([initial], period('2026-12-01T11:59:59Z'), { paymentMethod: 'MANUAL' })
        ).toEqual(comparable(9_000));
    });
});

describe('rows without an agreement price', () => {
    it('a payer without a version has nothing to compare', async () => {
        const { tx, reads } = database([]);
        const expected = await createCutExpectedAmountPolicy({ executor: tx }).expectedAmount({
            subscription: {
                id: 'payer',
                class: 'ACUERDO',
                planVersionId: null,
                billingOptionId: null
            },
            purpose: { kind: 'AUTHORIZATION' }
        });
        expect(expected).toEqual({ kind: 'NOT_COMPARABLE', reason: 'NO_VERSION' });
        expect(reads.count).toBe(1);
    });

    it.each([
        ['COMPLEMENTO', 'NOT_PRINCIPAL'],
        ['LAPIDA', 'NOT_PRINCIPAL'],
        // An agreement child: a principal without a billing option of its own.
        ['PRINCIPAL', 'NO_ANCHOR']
    ])('%s keeps its answer and reads nothing', async (subscriptionClass, reason) => {
        const { tx, reads } = database([]);
        const expected = await createCutExpectedAmountPolicy({ executor: tx }).expectedAmount({
            subscription: {
                id: 'row',
                class: subscriptionClass,
                planVersionId: 'version',
                billingOptionId: null
            },
            purpose: { kind: 'AUTHORIZATION' }
        });
        expect(expected).toEqual({ kind: 'NOT_COMPARABLE', reason });
        expect(reads.count).toBe(0);
    });
});
