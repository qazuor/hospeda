import { expect, it } from 'vitest';
import { toOwnScheduledChange } from '../../../../src/services/billing/subscription/read-scheduled-changes';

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
    expect(toOwnScheduledChange({ row })).toEqual({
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
        toOwnScheduledChange({ row: { ...row, planMigrationSubscriptionId: 'migration' } }).undoable
    ).toBe(false);
});
