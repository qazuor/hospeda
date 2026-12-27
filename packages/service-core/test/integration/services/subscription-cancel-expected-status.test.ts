import { eq, subscriptions } from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { cancelActiveSubscription } from '../../../src/services/billing/subscription/cancel-active-subscription.service.js';
import { cancelDirectSubscription } from '../../../src/services/billing/subscription/cancel-direct-subscription.service.js';
import { cancelPausedSubscription } from '../../../src/services/billing/subscription/cancel-paused-subscription.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    cancelActiveNow,
    retireCancelActiveRows,
    seedCancelActive,
    unusedComplementPolicy
} from './support/cancel-active-fixtures.js';
import { outboxBeforeCancelNotice } from './support/outbox-before-cancel-notice.js';

const clock = { now: () => cancelActiveNow };

afterEach(retireCancelActiveRows);
afterAll(closeServiceTestPool);

/** The status each act reads under its lock is not the one the person confirmed over. */
describe('cancellation over an expected status', () => {
    it.each([
        ['S23', cancelDirectSubscription, 'SUSPENDED', 'ACTIVE'],
        ['S23 over the other direct origin', cancelDirectSubscription, 'SUSPENDED', 'GRACE_PERIOD'],
        ['S11', cancelActiveSubscription, 'ACTIVE', 'SUSPENDED'],
        ['S22', cancelPausedSubscription, 'PAUSED', 'ACTIVE']
    ] as const)('%s refuses and writes nothing', async (_label, act, expectedStatus, status) => {
        const fake = new FakePaymentProvider({ idNamespace: crypto.randomUUID(), clock });
        const seeded = await seedCancelActive({ fake, status });
        const cancel = vi.spyOn(fake, 'cancel');

        await expect(
            act(
                {
                    actor: { id: seeded.userId, roles: [], permissions: [] },
                    subscriptionId: seeded.subscriptionId,
                    expectedStatus
                },
                {
                    provider: fake,
                    clock,
                    beforeCancelNotice: outboxBeforeCancelNotice({ deliver: true }),
                    coverageNotices: { emitCoverageChanged: async () => undefined },
                    orphanhood: unusedComplementPolicy,
                    complements: unusedComplementPolicy
                }
            )
        ).rejects.toMatchObject({
            reason: 'CANCELLATION_STATUS_CHANGED',
            details: { currentStatus: status }
        });

        const [row] = await getServiceTestDb()
            .select({ status: subscriptions.status })
            .from(subscriptions)
            .where(eq(subscriptions.id, seeded.subscriptionId));
        expect(row?.status).toBe(status);
        expect(cancel).not.toHaveBeenCalled();
    });
});
