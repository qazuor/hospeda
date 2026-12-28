// Every act that ends an agreement locks it BEFORE its payer: the global order, so none deadlocks.
import { agreements, eq, payments, subscriptions } from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { mirrorProviderCancellationOnActive } from '../../../src/services/billing/notice/mirror-cancelled-on-active.js';
import { mirrorProviderCancellationOnGrace } from '../../../src/services/billing/notice/mirror-cancelled-on-grace.js';
import { cancelDirectSubscription } from '../../../src/services/billing/subscription/cancel-direct-subscription.service.js';
import { revokeSubscription } from '../../../src/services/billing/subscription/revoke-subscription.service.js';
import { applyS12ByChargeback } from '../../../src/services/billing/subscription/service-end-s12-chargeback.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    ENDED,
    endableAgreement,
    staffActor,
    statusesOf
} from './support/agreement-cancel-fixtures.js';
import { waitForBlockedWriter } from './support/agreement-end-fixtures.js';
import { creditedCharge, retireAgreements } from './support/agreement-lifecycle-fixtures.js';

afterEach(retireAgreements);
afterAll(closeServiceTestPool);

type Agreement = Awaited<ReturnType<typeof endableAgreement>>;
const closer = { closeSuccession: vi.fn() };
const acts = [
    {
        act: 'direct cancel',
        status: 'GRACE_PERIOD',
        run: async ({ f, ports }: Agreement) =>
            cancelDirectSubscription(
                { actor: await staffActor(), subscriptionId: f.payerId },
                ports
            )
    },
    {
        act: 'revocation',
        status: 'ACTIVE',
        run: async ({ f, ports }: Agreement) =>
            revokeSubscription({ actor: await staffActor(), subscriptionId: f.payerId }, ports)
    },
    {
        act: 'provider cancel on ACTIVE',
        status: 'ACTIVE',
        run: async ({ f, ports }: Agreement) =>
            mirrorProviderCancellationOnActive(
                { subscriptionId: f.payerId, readAt: f.clock.now() },
                { ...ports, successionCloser: closer }
            )
    },
    {
        act: 'provider cancel on grace',
        status: 'GRACE_PERIOD',
        run: async ({ f, ports }: Agreement) =>
            mirrorProviderCancellationOnGrace(
                { subscriptionId: f.payerId, readAt: f.clock.now() },
                { ...ports, successionCloser: closer }
            )
    },
    {
        act: 'chargeback',
        status: 'CANCEL_SCHEDULED',
        run: async ({ f, ports }: Agreement) => {
            const [payment] = await getServiceTestDb()
                .select()
                .from(payments)
                .where(eq(payments.subscriptionId, f.payerId));
            return applyS12ByChargeback(
                {
                    subscriptionId: f.payerId,
                    paymentId: payment?.id ?? '',
                    now: f.clock.now()
                },
                { ...ports, successorCutter: { cutSuccessor: vi.fn() } }
            );
        }
    }
] as const;

describe('lock order of the acts that end an agreement', () => {
    it.each(acts)('$act waits for the agreement without holding the payer', async (c) => {
        // Arrange
        const a = await endableAgreement();
        await creditedCharge(a.f, a.ports);
        const db = getServiceTestDb();
        const graced = c.status === 'GRACE_PERIOD';
        const at = a.f.clock.now();
        for (const id of [a.f.payerId, ...a.f.childIds])
            await db
                .update(subscriptions)
                .set({
                    status: c.status,
                    graceStartedAt: graced ? at : null,
                    graceEndsAt: graced ? new Date(at.getTime() + 86_400_000) : null,
                    serviceEndsAt: c.status === 'CANCEL_SCHEDULED' ? at : null
                })
                .where(eq(subscriptions.id, id));

        // Act: another connection holds only the agreement.
        const pending: { act?: Promise<unknown> } = {};
        const free = await db.transaction(async (tx) => {
            await tx
                .select()
                .from(agreements)
                .where(eq(agreements.id, a.f.agreementId))
                .for('update');
            pending.act = c.run(a);
            await waitForBlockedWriter();
            return tx
                .select({ id: subscriptions.id })
                .from(subscriptions)
                .where(eq(subscriptions.id, a.f.payerId))
                .for('update', { skipLocked: true });
        });
        await pending.act;

        // Assert
        expect(free).toEqual([{ id: a.f.payerId }]);
        expect(await statusesOf(a.f)).toEqual(ENDED);
    });
});
