import { expect, it } from 'vitest';
import { totalCourtesyMonths } from '../../../src/lib/billing/my-subscription-notices';

it('adds live and deferred courtesy months of the same vertical only', () => {
    expect(
        totalCourtesyMonths({
            row: { vertical: 'accommodation', liveCourtesyMonths: 1 },
            deferredCourtesies: [
                { vertical: 'accommodation', balanceMonths: 2 },
                { vertical: 'venue', balanceMonths: 5 }
            ]
        })
    ).toBe(3);
});
