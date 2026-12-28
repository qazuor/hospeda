import { eq, subscriptions } from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { cancelActiveSubscription } from '../../../src/services/billing/subscription/cancel-active-subscription.service.js';
import { cancelDirectSubscription } from '../../../src/services/billing/subscription/cancel-direct-subscription.service.js';
import { cancelPendingAttempt } from '../../../src/services/billing/subscription/cancel-pending-attempt.service.js';
import { previewSubscriptionCancellation } from '../../../src/services/billing/subscription/cancellation-preview.js';
import { forfeitCourtesyAndPause } from '../../../src/services/billing/subscription/forfeit-courtesy-pause.service.js';
import { previewPause } from '../../../src/services/billing/subscription/pause-preview.js';
import { pauseSubscription } from '../../../src/services/billing/subscription/pause-subscription.service.js';
import { previewSubscriptionRevocation } from '../../../src/services/billing/subscription/revocation-reading.js';
import type { Actor } from '../../../src/types/index.js';
import { agreementFixtureNow, seedAgreement } from './agreement-fixtures.ts';
import { closeServiceTestPool, getServiceTestDb } from './helpers.ts';
import { orphanPorts } from './support/addon-orphan-fixtures.js';
import { unusedComplementPolicy } from './support/cancel-active-fixtures.js';
import { outboxBeforeCancelNotice } from './support/outbox-before-cancel-notice.js';
import { pausePlanPolicy } from './support/pause-fixtures.js';

afterAll(closeServiceTestPool);

const owner = (id: string): Actor => ({ id, roles: [], permissions: [] });
const admin = (): Actor => ({
    id: crypto.randomUUID(),
    roles: [],
    permissions: [
        PermissionEnum.BILLING_CANCEL_SUBSCRIPTION,
        PermissionEnum.BILLING_MANAGE_AGREEMENTS
    ]
});
const clock = { now: () => agreementFixtureNow };
const planPolicy = pausePlanPolicy(false);

function cancelPorts(fake: FakePaymentProvider) {
    return {
        provider: fake,
        clock,
        beforeCancelNotice: outboxBeforeCancelNotice({ deliver: true }),
        complements: unusedComplementPolicy,
        coverageNotices: { emitCoverageChanged: async () => undefined }
    };
}

async function childStatus(childId: string): Promise<string | undefined> {
    const [row] = await getServiceTestDb()
        .select({ status: subscriptions.status })
        .from(subscriptions)
        .where(eq(subscriptions.id, childId));
    return row?.status;
}

describe('agreement child refusals (AC-7.2, AC-7.4)', () => {
    it('S11 cancel on a child answers AGREEMENT_CHILD_ACT_ON_PAYER and writes nothing', async () => {
        const fake = new FakePaymentProvider({ idNamespace: crypto.randomUUID(), clock });
        const f = await getServiceTestDb().transaction(async (tx) =>
            seedAgreement({ tx, state: 'ACTIVE', lines: [{ vertical: 'venue' }] })
        );
        const childId = f.childIds[0];
        if (!childId) throw new Error('Fixture has no child');
        await expect(
            cancelActiveSubscription(
                { actor: owner(f.userId), subscriptionId: childId },
                cancelPorts(fake)
            )
        ).rejects.toMatchObject({
            code: ServiceErrorCode.ALREADY_EXISTS,
            reason: 'AGREEMENT_CHILD_ACT_ON_PAYER',
            details: { payerSubscriptionId: f.payerId }
        });
        expect(await childStatus(childId)).toBe('ACTIVE');
    });

    it('direct cancel on a child answers AGREEMENT_CHILD_ACT_ON_PAYER and writes nothing', async () => {
        const fake = new FakePaymentProvider({ idNamespace: crypto.randomUUID(), clock });
        const f = await getServiceTestDb().transaction(async (tx) =>
            seedAgreement({ tx, state: 'SUSPENDED', lines: [{ vertical: 'venue' }] })
        );
        const childId = f.childIds[0];
        if (!childId) throw new Error('Fixture has no child');
        await expect(
            cancelDirectSubscription(
                { actor: owner(f.userId), subscriptionId: childId },
                {
                    ...cancelPorts(fake),
                    orphanhood: orphanPorts(getServiceTestDb()).ports
                }
            )
        ).rejects.toMatchObject({
            code: ServiceErrorCode.ALREADY_EXISTS,
            reason: 'AGREEMENT_CHILD_ACT_ON_PAYER',
            details: { payerSubscriptionId: f.payerId }
        });
        expect(await childStatus(childId)).toBe('SUSPENDED');
    });

    it('cancellation preview on a child answers AGREEMENT_CHILD_ACT_ON_PAYER', async () => {
        const f = await getServiceTestDb().transaction(async (tx) =>
            seedAgreement({ tx, state: 'ACTIVE', lines: [{ vertical: 'venue' }] })
        );
        const childId = f.childIds[0];
        if (!childId) throw new Error('Fixture has no child');
        await expect(
            previewSubscriptionCancellation(
                { actor: owner(f.userId), subscriptionId: childId },
                { clock, complements: unusedComplementPolicy }
            )
        ).rejects.toMatchObject({
            code: ServiceErrorCode.ALREADY_EXISTS,
            reason: 'AGREEMENT_CHILD_ACT_ON_PAYER',
            details: { payerSubscriptionId: f.payerId }
        });
    });

    it('pending-attempt cancel on a child answers AGREEMENT_CHILD_ACT_ON_PAYER', async () => {
        const fake = new FakePaymentProvider({ idNamespace: crypto.randomUUID(), clock });
        const f = await getServiceTestDb().transaction(async (tx) =>
            seedAgreement({ tx, state: 'PENDING', lines: [{ vertical: 'venue' }] })
        );
        const childId = f.childIds[0];
        if (!childId) throw new Error('Fixture has no child');
        await expect(
            cancelPendingAttempt(
                { subscriptionId: childId, userId: f.userId },
                {
                    provider: fake,
                    clock,
                    beforeCancelNotice: outboxBeforeCancelNotice({ deliver: true })
                }
            )
        ).rejects.toMatchObject({
            code: ServiceErrorCode.ALREADY_EXISTS,
            reason: 'AGREEMENT_CHILD_ACT_ON_PAYER',
            details: { payerSubscriptionId: f.payerId }
        });
        expect(await childStatus(childId)).toBe('PENDING_AUTHORIZATION');
    });

    it('S36 revocation preview on a child answers AGREEMENT_CHILD_ACT_ON_PAYER', async () => {
        const f = await getServiceTestDb().transaction(async (tx) =>
            seedAgreement({ tx, state: 'ACTIVE', lines: [{ vertical: 'venue' }] })
        );
        const childId = f.childIds[0];
        if (!childId) throw new Error('Fixture has no child');
        await expect(
            previewSubscriptionRevocation({ actor: admin(), subscriptionId: childId }, { clock })
        ).rejects.toMatchObject({
            code: ServiceErrorCode.ALREADY_EXISTS,
            reason: 'AGREEMENT_CHILD_ACT_ON_PAYER',
            details: { payerSubscriptionId: f.payerId }
        });
    });

    it('pause on a child and on the payer answers AGREEMENT_PAUSE_NOT_AVAILABLE', async () => {
        const fake = new FakePaymentProvider({ idNamespace: crypto.randomUUID(), clock });
        const f = await getServiceTestDb().transaction(async (tx) =>
            seedAgreement({ tx, state: 'ACTIVE', lines: [{ vertical: 'venue' }] })
        );
        const childId = f.childIds[0];
        if (!childId) throw new Error('Fixture has no child');
        const ports = {
            provider: fake,
            clock,
            planPolicy,
            complements: unusedComplementPolicy,
            coverageNotices: { emitCoverageChanged: async () => undefined }
        };
        await expect(
            pauseSubscription({ subscriptionId: childId, requestedMonths: 1 }, ports)
        ).resolves.toMatchObject({ outcome: 'REFUSED', reason: 'AGREEMENT_PAUSE_NOT_AVAILABLE' });
        await expect(
            pauseSubscription({ subscriptionId: f.payerId, requestedMonths: 1 }, ports)
        ).resolves.toMatchObject({ outcome: 'REFUSED', reason: 'AGREEMENT_PAUSE_NOT_AVAILABLE' });
        await expect(
            previewPause(
                { subscriptionId: childId },
                { clock, planPolicy, complements: unusedComplementPolicy }
            )
        ).resolves.toMatchObject({ offered: false, reason: 'AGREEMENT_PAUSE_NOT_AVAILABLE' });
    });

    it('S35 courtesy forfeit on a child and on the payer answers AGREEMENT_PAUSE_NOT_AVAILABLE', async () => {
        const fake = new FakePaymentProvider({ idNamespace: crypto.randomUUID(), clock });
        const f = await getServiceTestDb().transaction(async (tx) =>
            seedAgreement({ tx, state: 'ACTIVE', lines: [{ vertical: 'venue' }] })
        );
        const childId = f.childIds[0];
        if (!childId) throw new Error('Fixture has no child');
        const ports = {
            provider: fake,
            clock,
            planPolicy,
            complements: unusedComplementPolicy,
            coverageNotices: { emitCoverageChanged: async () => undefined }
        };
        await expect(
            forfeitCourtesyAndPause(
                { subscriptionId: childId, requestedMonths: 1, courtesyForfeitConfirmed: true },
                ports
            )
        ).resolves.toMatchObject({
            outcome: 'REFUSED',
            reason: 'AGREEMENT_PAUSE_NOT_AVAILABLE'
        });
        await expect(
            forfeitCourtesyAndPause(
                { subscriptionId: f.payerId, requestedMonths: 1, courtesyForfeitConfirmed: true },
                ports
            )
        ).resolves.toMatchObject({
            outcome: 'REFUSED',
            reason: 'AGREEMENT_PAUSE_NOT_AVAILABLE'
        });
    });
});
