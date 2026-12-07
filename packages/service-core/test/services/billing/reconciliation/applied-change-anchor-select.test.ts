/**
 * HOS-2780 D-16: `selectAppliedChange` ties a subscription fact to the S38 event its own
 * transaction wrote (the event's recorded `txid` equals the fact's), never to the latest
 * event onto the same pair. Events written before D-16 carry no `txid`: a single one is
 * used, several are `AMBIGUOUS`. An event recorded by another transaction is never picked.
 */
import { describe, expect, it } from 'vitest';
import {
    type AppliedChangeEvent,
    selectAppliedChange
} from '../../../../src/services/billing/reconciliation/sweep/comparisons/applied-change-anchor';

const VERSION_A = 'version-a';
const OPTION_A = 'option-a';
const VERSION_B = 'version-b';
const OPTION_B = 'option-b';

/** One S38 event moving `from` → `to`, with an optional recorded txid and migration. */
function s38Event(input: {
    readonly from: readonly [string, string];
    readonly to: readonly [string, string];
    readonly effectiveAt: string;
    readonly txid?: string;
    readonly migrationId?: string | null;
}): AppliedChangeEvent {
    return {
        occurredAt: new Date(new Date(input.effectiveAt).getTime() + 3_600_000),
        changes: [
            { field: 'plan_version_id', old: input.from[0], new: input.to[0] },
            { field: 'billing_option_id', old: input.from[1], new: input.to[1] },
            { field: 'effective_at', new: input.effectiveAt },
            { field: 'plan_migration_subscription_id', new: input.migrationId ?? null },
            ...(input.txid ? [{ field: 'txid', new: input.txid }] : [])
        ]
    };
}

const A = [VERSION_A, OPTION_A] as const;
const B = [VERSION_B, OPTION_B] as const;

describe('selectAppliedChange (D-16)', () => {
    describe('A→B, B→A, A→B, each with its txid', () => {
        const events = [
            s38Event({ from: A, to: B, effectiveAt: '2027-01-01T03:00:00.000Z', txid: '1001' }),
            s38Event({ from: B, to: A, effectiveAt: '2027-02-01T03:00:00.000Z', txid: '1002' }),
            s38Event({
                from: A,
                to: B,
                effectiveAt: '2027-03-01T03:00:00.000Z',
                txid: '1003',
                migrationId: 'participant-1'
            })
        ];

        it.each([
            ['1001', VERSION_B, OPTION_B, '2027-01-01T03:00:00.000Z', null],
            ['1002', VERSION_A, OPTION_A, '2027-02-01T03:00:00.000Z', null],
            ['1003', VERSION_B, OPTION_B, '2027-03-01T03:00:00.000Z', 'participant-1']
        ] as const)('the fact of txid %s resolves to its own event', (factTxid, planVersionId, billingOptionId, effectiveAt, migrationId) => {
            // Act
            const selection = selectAppliedChange({
                events,
                planVersionId,
                billingOptionId,
                factTxid
            });

            // Assert
            expect(selection).toEqual({
                outcome: 'FOUND',
                change: {
                    effectiveAt: new Date(effectiveAt),
                    planMigrationSubscriptionId: migrationId
                }
            });
        });

        it('the first A→B fact, translated after the second A→B, still gets the first event', () => {
            // Act: the order the events are handed in does not matter either.
            const selection = selectAppliedChange({
                events: [...events].reverse(),
                planVersionId: VERSION_B,
                billingOptionId: OPTION_B,
                factTxid: '1001'
            });

            // Assert
            expect(selection).toMatchObject({
                outcome: 'FOUND',
                change: { effectiveAt: new Date('2027-01-01T03:00:00.000Z') }
            });
        });
    });

    describe('events written before D-16 (no txid)', () => {
        it('a single legacy event onto the pair is used', () => {
            // Arrange
            const events = [
                s38Event({ from: A, to: B, effectiveAt: '2027-01-01T03:00:00.000Z' }),
                s38Event({ from: B, to: A, effectiveAt: '2027-02-01T03:00:00.000Z' })
            ];

            // Act
            const selection = selectAppliedChange({
                events,
                planVersionId: VERSION_B,
                billingOptionId: OPTION_B,
                factTxid: '2001'
            });

            // Assert
            expect(selection).toEqual({
                outcome: 'FOUND',
                change: {
                    effectiveAt: new Date('2027-01-01T03:00:00.000Z'),
                    planMigrationSubscriptionId: null
                }
            });
        });

        it('several legacy events onto the pair are AMBIGUOUS, never the latest', () => {
            // Arrange
            const events = [
                s38Event({ from: A, to: B, effectiveAt: '2027-01-01T03:00:00.000Z' }),
                s38Event({ from: B, to: A, effectiveAt: '2027-02-01T03:00:00.000Z' }),
                s38Event({ from: A, to: B, effectiveAt: '2027-03-01T03:00:00.000Z' })
            ];

            // Act
            const selection = selectAppliedChange({
                events,
                planVersionId: VERSION_B,
                billingOptionId: OPTION_B,
                factTxid: '2001'
            });

            // Assert
            expect(selection).toEqual({ outcome: 'AMBIGUOUS', candidates: 2 });
        });

        it('an event of the fact txid wins over legacy events onto the same pair', () => {
            // Arrange
            const events = [
                s38Event({ from: A, to: B, effectiveAt: '2027-01-01T03:00:00.000Z' }),
                s38Event({ from: B, to: A, effectiveAt: '2027-02-01T03:00:00.000Z' }),
                s38Event({ from: A, to: B, effectiveAt: '2027-03-01T03:00:00.000Z' }),
                s38Event({ from: B, to: A, effectiveAt: '2027-04-01T03:00:00.000Z', txid: '3' }),
                s38Event({ from: A, to: B, effectiveAt: '2027-05-01T03:00:00.000Z', txid: '4' })
            ];

            // Act
            const selection = selectAppliedChange({
                events,
                planVersionId: VERSION_B,
                billingOptionId: OPTION_B,
                factTxid: '4'
            });

            // Assert
            expect(selection).toMatchObject({
                outcome: 'FOUND',
                change: { effectiveAt: new Date('2027-05-01T03:00:00.000Z') }
            });
        });
    });

    describe('an event recorded by another transaction', () => {
        it('is never picked: the fact has no S38 event (NONE)', () => {
            // Arrange: a later raw write moved the row back onto B in txid 9001.
            const events = [
                s38Event({ from: A, to: B, effectiveAt: '2027-01-01T03:00:00.000Z', txid: '1001' })
            ];

            // Act
            const selection = selectAppliedChange({
                events,
                planVersionId: VERSION_B,
                billingOptionId: OPTION_B,
                factTxid: '9001'
            });

            // Assert
            expect(selection).toEqual({ outcome: 'NONE' });
        });

        it('a legacy event is used while a non-matching txid event onto the pair is ignored', () => {
            // Arrange
            const events = [
                s38Event({ from: A, to: B, effectiveAt: '2027-01-01T03:00:00.000Z' }),
                s38Event({ from: B, to: A, effectiveAt: '2027-02-01T03:00:00.000Z', txid: '7' }),
                s38Event({ from: A, to: B, effectiveAt: '2027-03-01T03:00:00.000Z', txid: '8' })
            ];

            // Act
            const selection = selectAppliedChange({
                events,
                planVersionId: VERSION_B,
                billingOptionId: OPTION_B,
                factTxid: '5'
            });

            // Assert
            expect(selection).toMatchObject({
                outcome: 'FOUND',
                change: { effectiveAt: new Date('2027-01-01T03:00:00.000Z') }
            });
        });
    });

    it('two events of the fact txid onto the pair are AMBIGUOUS', () => {
        // Arrange
        const events = [
            s38Event({ from: A, to: B, effectiveAt: '2027-01-01T03:00:00.000Z', txid: '42' }),
            s38Event({ from: A, to: B, effectiveAt: '2027-02-01T03:00:00.000Z', txid: '42' })
        ];

        // Act
        const selection = selectAppliedChange({
            events,
            planVersionId: VERSION_B,
            billingOptionId: OPTION_B,
            factTxid: '42'
        });

        // Assert
        expect(selection).toEqual({ outcome: 'AMBIGUOUS', candidates: 2 });
    });

    it('no event onto the pair → NONE', () => {
        // Act
        const selection = selectAppliedChange({
            events: [s38Event({ from: B, to: A, effectiveAt: '2027-01-01T03:00:00.000Z' })],
            planVersionId: VERSION_B,
            billingOptionId: OPTION_B,
            factTxid: '1'
        });

        // Assert
        expect(selection).toEqual({ outcome: 'NONE' });
    });
});
