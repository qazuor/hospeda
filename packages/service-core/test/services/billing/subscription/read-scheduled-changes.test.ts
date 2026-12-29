import { expect, it } from 'vitest';
import { toOwnScheduledChange } from '../../../../src/services/billing/subscription/read-scheduled-changes';

const NOW = new Date('2026-12-27T12:00:00.000Z');
const row = {
    effectiveAt: new Date('2027-01-13T12:00:00.000Z'),
    planMigrationSubscriptionId: null,
    slug: 'owner-basico',
    name: 'Básico',
    amount: 1800000,
    currency: 'ARS',
    cycle: 'monthly'
};

it('P-131: names the target plan with its price, and only the owner change is undoable', () => {
    expect(toOwnScheduledChange({ row, now: NOW })).toEqual({
        effectiveAt: '2027-01-13T12:00:00.000Z',
        target: {
            slug: 'owner-basico',
            name: 'Básico',
            amount: 1800000,
            currency: 'ARS',
            cycle: 'monthly'
        },
        undoable: true
    });
    expect(
        toOwnScheduledChange({
            row: { ...row, planMigrationSubscriptionId: 'migration' },
            now: NOW
        }).undoable
    ).toBe(false);
});

it.each([
    ['one millisecond before its date', -1, true],
    ['at its date', 0, false],
    ['after its date, still waiting for the cron', 60_000, false]
])('a change is undoable only before it is due: %s', (_label, offset, undoable) => {
    const now = new Date(row.effectiveAt.getTime() + offset);
    expect(toOwnScheduledChange({ row, now }).undoable).toBe(undoable);
});
