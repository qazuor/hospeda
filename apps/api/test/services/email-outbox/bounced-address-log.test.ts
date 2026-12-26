/** HOS-4494: the fingerprint of a bounced address, and who adds it. */
import { afterEach, describe, expect, it, vi } from 'vitest';

const model = vi.hoisted(() => ({
    hasHardBounce: vi.fn(),
    recordEmailAttempt: vi.fn(),
    recordProviderHardBounce: vi.fn()
}));
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    notificationLogModel: model
}));

import {
    bouncedAddressLog,
    fingerprintAddress
} from '../../../src/services/email-outbox/bounced-address-log';
import { env, validateApiEnv } from '../../../src/utils/env';

const ADDRESS = 'ana@example.com';

validateApiEnv();
const secret = env.HOSPEDA_BETTER_AUTH_SECRET;

describe('fingerprintAddress', () => {
    afterEach(() => {
        env.HOSPEDA_BETTER_AUTH_SECRET = secret;
    });

    it('is the same for the same address whatever its case and spaces', () => {
        const fingerprint = fingerprintAddress({ address: ADDRESS });
        expect(fingerprintAddress({ address: '  Ana@Example.COM ' })).toBe(fingerprint);
        expect(fingerprintAddress({ address: 'ana2@example.com' })).not.toBe(fingerprint);
        expect(fingerprint).toMatch(/^[0-9a-f]{64}$/);
    });

    it('depends on the key of the server', () => {
        const fingerprint = fingerprintAddress({ address: ADDRESS });
        env.HOSPEDA_BETTER_AUTH_SECRET = 'another-secret-of-at-least-32-characters';
        expect(fingerprintAddress({ address: ADDRESS })).not.toBe(fingerprint);
    });
});

describe('bouncedAddressLog', () => {
    it('asks and records with the fingerprint of the address', async () => {
        const recipientFingerprint = fingerprintAddress({ address: ADDRESS });
        await bouncedAddressLog.hasHardBounce({ recipient: ADDRESS });
        await bouncedAddressLog.recordProviderHardBounce({
            recipient: ADDRESS,
            provider: 'brevo',
            idempotencyKey: 'k',
            at: new Date()
        });
        await bouncedAddressLog.recordEmailAttempt({
            outboxId: 'o',
            recipient: ADDRESS,
            template: 't',
            subject: 's',
            status: 'bounced',
            emailClass: 'transactional',
            at: new Date()
        });
        for (const spy of Object.values(model)) {
            expect(spy).toHaveBeenCalledWith(
                expect.objectContaining({ recipient: ADDRESS, recipientFingerprint })
            );
        }
    });
});
