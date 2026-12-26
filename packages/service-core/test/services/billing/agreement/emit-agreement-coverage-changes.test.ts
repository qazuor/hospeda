import { expect, it, vi } from 'vitest';
import { emitAgreementCoverageChanges } from '../../../../src/services/billing/agreement/emit-agreement-coverage-changes.ts';

it('deduplicates vertical notices and continues after a failed delivery', async () => {
    const emitCoverageChanged = vi
        .fn()
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValue(undefined);
    await emitAgreementCoverageChanges(
        { userId: 'owner', verticals: ['venue', 'venue', 'experience'] },
        { emitCoverageChanged }
    );
    expect(emitCoverageChanged.mock.calls).toEqual([
        [{ userId: 'owner', vertical: 'venue', sourceType: 'SUBSCRIPTION', change: 'CHANGED' }],
        [{ userId: 'owner', vertical: 'experience', sourceType: 'SUBSCRIPTION', change: 'CHANGED' }]
    ]);
});
