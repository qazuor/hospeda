/**
 * HOS-2728: window expiry abandons an unlinked card row locally (there is nothing to read or
 * cancel by id), but when one of its creations has an unknown outcome at the provider, the
 * abandonment is escalated to Sentry: an empty search is not proof that nothing was created.
 */
import { eq, idempotencyKeys, subscriptions } from '@repo/db';
import { registerCaptureHook, unregisterCaptureHook } from '@repo/logger';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdjustableClock } from '../../../../test-clock/src/adjustable-clock.js';
import { expireAuthorizationWindows } from '../../../src/services/billing/subscription/expire-authorization-windows.service';
import { rejectedCreationResult } from '../../../src/services/billing/subscription/resolve-live-commitment.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    createReconciliationFake,
    resetSeededReconciliationInventory,
    seedPendingCreation
} from './reconciliation-sweep-fixtures.js';
import {
    seededSubscriptionIds,
    withSeededSubscriptionSweep
} from './support/subscription-window-sweep';
import { noTouristVip } from './support/tourist-vip.ts';

afterAll(closeServiceTestPool);
beforeEach(resetSeededReconciliationInventory);
afterEach(() => {
    seededSubscriptionIds.clear();
    unregisterCaptureHook();
    vi.restoreAllMocks();
});

const WINDOW_ENDS_AT = new Date('2027-01-01T00:00:00.000Z');
/** One day after the seeded window closes. */
const AFTER_WINDOW = new Date('2027-01-02T00:00:00.000Z');

async function expiredRowWithKey(result: Record<string, unknown>) {
    const row = await seedPendingCreation({ authorizationWindowEndsAt: WINDOW_ENDS_AT });
    await getServiceTestDb()
        .update(idempotencyKeys)
        .set({ result, completedAt: new Date('2026-12-31T00:00:00.000Z') })
        .where(eq(idempotencyKeys.key, row.key!));
    seededSubscriptionIds.add(row.subscription.id);
    return row;
}

function expire() {
    const clock = createAdjustableClock({ start: AFTER_WINDOW });
    const { provider } = createReconciliationFake(clock);
    return withSeededSubscriptionSweep(20, () =>
        expireAuthorizationWindows(20, {
            provider,
            clock,
            beforeCancelNotice: { beforeCancel: async () => 'SENT' },
            touristVipInheritance: noTouristVip
        })
    );
}

function captureMessages(): string[] {
    const captured: string[] = [];
    // The logger hands the message as `extra.label` and a non-Error value as `extra.data`.
    registerCaptureHook((_error, extra) => {
        captured.push(`${String(extra.label)} ${JSON.stringify(extra.data)}`);
    });
    return captured;
}

async function statusOf(id: string) {
    const [row] = await getServiceTestDb()
        .select({ status: subscriptions.status })
        .from(subscriptions)
        .where(eq(subscriptions.id, id));
    return row?.status;
}

describe('HOS-2728 window expiry escalates an unresolved creation', () => {
    it('abandons the row and captures it when a creation answered an unmeasured 409', async () => {
        // Arrange
        const captured = captureMessages();
        const row = await expiredRowWithKey(
            rejectedCreationResult({ payerEmail: 'first@example.test' })
        );

        // Act
        const summary = await expire();

        // Assert
        expect(summary).toMatchObject({ abandoned: 1, cancelCalls: 0, failed: 0 });
        expect(await statusOf(row.subscription.id)).toBe('ABANDONED');
        expect(
            captured.filter(
                (message) =>
                    message.includes('unresolved provider creation') &&
                    message.includes(row.subscription.id)
            )
        ).toHaveLength(1);
    });

    it('abandons a row whose only creation was a measured refusal without escalating', async () => {
        // Arrange
        const captured = captureMessages();
        const row = await expiredRowWithKey(rejectedCreationResult({ refusal: 'NOT_CREATED' }));

        // Act
        const summary = await expire();

        // Assert
        expect(summary).toMatchObject({ abandoned: 1, failed: 0 });
        expect(captured.some((message) => message.includes(row.subscription.id))).toBe(false);
    });
});
