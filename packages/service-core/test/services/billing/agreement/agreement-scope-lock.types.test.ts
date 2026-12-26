import { expect, it } from 'vitest';
import type { AgreementScopeLock } from '../../../../src/services/billing/agreement/agreement-scope-lock.ts';

it('requires the module-private proof, not just an agreement id', () => {
    // @ts-expect-error Only the lock functions can produce the private brand.
    const forged: AgreementScopeLock = { agreementId: 'unlocked' };
    expect(forged.agreementId).toBe('unlocked');
});
