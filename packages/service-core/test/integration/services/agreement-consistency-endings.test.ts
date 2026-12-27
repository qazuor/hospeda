// HOS-3602 (A2.63): an agreement ended by the real services is coherent for the consistency check.
import { eq, refunds } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { confirmRefund } from '../../../src/services/billing/refund/confirm-refund.service.js';
import { retryRefundProviderCalls } from '../../../src/services/billing/refund/retry-refund-provider-calls.service.js';
import { cancelActiveSubscription } from '../../../src/services/billing/subscription/cancel-active-subscription.service.js';
import { cancelDirectSubscription } from '../../../src/services/billing/subscription/cancel-direct-subscription.service.js';
import { revokeSubscription } from '../../../src/services/billing/subscription/revoke-subscription.service.js';
import { driftChild } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    ENDED,
    endableAgreement,
    ownerActor,
    SCHEDULED,
    staffActor,
    statusesOf
} from './support/agreement-cancel-fixtures.js';
import { consistencyFindings } from './support/agreement-consistency-fixtures.js';
import { creditedCharge, retireAgreements } from './support/agreement-lifecycle-fixtures.js';

afterEach(retireAgreements);
afterAll(closeServiceTestPool);

type Ending = Awaited<ReturnType<typeof endableAgreement>>;
const findingsOf = ({ f }: Ending) => consistencyFindings({ ...f, now: f.clock.now() });

describe('the consistency check over an agreement that ended well', () => {
    it.each([
        'GRACE',
        'SUSPENDED'
    ] as const)('cancelled from %s: nothing to mark', async (state) => {
        const a = await endableAgreement({ state });
        await cancelDirectSubscription(
            { actor: ownerActor(a.f.userId), subscriptionId: a.f.payerId },
            a.ports
        );
        expect(await statusesOf(a.f)).toEqual(ENDED);
        expect(await findingsOf(a)).toEqual([]);
    });

    it('with its end scheduled: payer and children share the date', async () => {
        const a = await endableAgreement();
        await creditedCharge(a.f, a.ports);
        await cancelActiveSubscription(
            { actor: ownerActor(a.f.userId), subscriptionId: a.f.payerId },
            a.ports
        );
        expect(await statusesOf(a.f)).toEqual(SCHEDULED);
        expect(await findingsOf(a)).toEqual([]);
    });

    it('revoked and refunded whole: nothing to mark, before nor after the refund', async () => {
        // Arrange
        const a = await endableAgreement({ amountMinor: 4_500_000 });
        await creditedCharge(a.f, a.ports);
        const staff = await staffActor();
        const actor = {
            ...staff,
            permissions: [...staff.permissions, PermissionEnum.BILLING_REFUND]
        };
        const { refundId } = await revokeSubscription(
            { actor, subscriptionId: a.f.payerId },
            a.ports
        );
        expect(await findingsOf(a)).toEqual([]);

        // Act
        const refundPorts = { clock: a.f.clock, provider: a.f.provider };
        const confirmed = await confirmRefund({ actor, refundId }, refundPorts);
        expect(confirmed.outcome).toBe('SENT');
        await retryRefundProviderCalls({ actor, refundId }, refundPorts);

        // Assert
        const [refund] = await getServiceTestDb()
            .select()
            .from(refunds)
            .where(eq(refunds.id, refundId));
        expect(refund?.status).toBe('EXECUTED');
        expect(await statusesOf(a.f)).toEqual(ENDED);
        expect(await findingsOf(a)).toEqual([]);
    });

    it('still reports a child left alive under the ended payer', async () => {
        const a = await endableAgreement({ state: 'SUSPENDED' });
        await cancelDirectSubscription(
            { actor: ownerActor(a.f.userId), subscriptionId: a.f.payerId },
            a.ports
        );
        const [alive = ''] = a.f.childIds;
        await driftChild({ tx: getServiceTestDb(), childId: alive, status: 'ACTIVE' });
        expect(await findingsOf(a)).toEqual([alive]);
    });
});
