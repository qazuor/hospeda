// HOS-3563 (A2.21): the authorization window of an agreement expires (S3, S43, AC-5.2, AC-6.6).
import {
    billingDeadlineVersions,
    eq,
    getDb,
    inArray,
    subscriptionModel,
    subscriptions
} from '@repo/db';
import type { BillingDeadlineValues } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { activateAgreementPayer } from '../../../src/services/billing/agreement/activate-agreement-payer.js';
import { expireAuthorizationWindows } from '../../../src/services/billing/subscription/expire-authorization-windows.service.js';
import { driftChild } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    decisionsOf,
    lineVerticals,
    mailAgreement,
    mailsOf,
    statusesOf
} from './support/agreement-cancel-fixtures.js';
import {
    agreementState,
    linkedAgreement,
    recordingPorts,
    retireAgreements,
    threeLines,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';
import { outboxBeforeCancelNotice } from './support/outbox-before-cancel-notice.js';

const deadlines = {
    '10': { cardHours: 72, manualDays: 7 },
    '11': { noticeDays: 60, contactDays: [30, 7] },
    '12': { noticeDays: 60, contactDays: [30, 7] },
    '13': { daysBefore: [5, 1] },
    '14': { daysBefore: 7 },
    '15': { hoursRemaining: 24 },
    '16': { days: 7 },
    '17': { days: 7 },
    '18': { days: 180 },
    '19': { minutes: 60 }
} satisfies BillingDeadlineValues;
const HOUR_MS = 3_600_000;
const four = (status: string) => Array.from({ length: 4 }, () => status);
const ABANDONED = [...four('ABANDONED'), 'OFFERED', 'OFFERED'];
const LIVE = [...four('ACTIVE'), 'ACTIVE', 'ACTIVE'];

beforeAll(async () => {
    await getServiceTestDb()
        .insert(billingDeadlineVersions)
        .values({ version: 1, values: deadlines })
        .onConflictDoNothing();
});
afterEach(async () => {
    vi.restoreAllMocks();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

/** An offered agreement whose window closed an hour ago, and the sweep that looks at it alone. */
async function expiredAgreement(
    input: { readonly approved?: boolean; readonly delivered?: boolean } = {}
) {
    const f = await linkedAgreement({
        state: 'PENDING',
        approved: input.approved,
        lines: threeLines
    });
    const windowEndsAt = new Date(f.clock.now().getTime() + HOUR_MS);
    await getServiceTestDb()
        .update(subscriptions)
        .set({ authorizationWindowDeadlineVersion: 1, authorizationWindowEndsAt: windowEndsAt })
        .where(eq(subscriptions.id, f.payerId));
    f.clock.advance({ ms: 2 * HOUR_MS });
    const recording = recordingPorts({
        ...f,
        beforeCancelNotice: outboxBeforeCancelNotice({ deliver: input.delivered ?? true })
    });
    const original = subscriptionModel.findExpiredAuthorizationWindows.bind(subscriptionModel);
    const selected: string[] = [];
    vi.spyOn(subscriptionModel, 'findExpiredAuthorizationWindows').mockImplementation(
        async (query) => {
            const rows = (await original({ ...query, limit: 10_000 })).filter(
                (row) => row.subscription.userId === f.userId
            );
            selected.push(...rows.map((row) => row.subscription.id));
            return rows;
        }
    );
    return {
        ...recording,
        f,
        windowEndsAt,
        selected,
        cancel: vi.spyOn(f.provider, 'cancel'),
        sweep: () => expireAuthorizationWindows(100, recording.ports)
    };
}

describe('AC-5.2 a window nobody authorized', () => {
    it('abandons payer and children once, keeps the offer and sends one notice', async () => {
        // Arrange
        const a = await expiredAgreement();

        // Act
        const first = await a.sweep();
        const second = await a.sweep();

        // Assert
        expect(first).toMatchObject({ abandoned: 1, activated: 0, cancelCalls: 1, failed: 0 });
        expect(second).toMatchObject({ abandoned: 0, cancelCalls: 0, failed: 0 });
        expect(await statusesOf(a.f)).toEqual(ABANDONED);
        const state = await agreementState(a.f);
        expect(state.marks).toEqual([]);
        expect(state.losses).toEqual([]);
        expect(await decisionsOf({ payerId: a.f.payerId, reason: 'S3' })).toHaveLength(1);
        expect(a.cancel).toHaveBeenCalledExactlyOnceWith({ authorizationId: a.f.authorizationId });
        // An agreement reports no CHECKOUT_ABANDONED, and nothing was covered to announce.
        expect(a.facts).toEqual([]);
        expect(a.coverage).toEqual([]);
        // AC-6.6: the sweep read the payer once and never a child.
        expect(a.selected).toEqual([a.f.payerId]);
    });

    it('both mails name the agreement and its lines, never a vertical', async () => {
        const a = await expiredAgreement();
        await a.sweep();
        const named = {
            subscriptionId: a.f.payerId,
            locale: 'es',
            agreement: mailAgreement,
            accountUnclaimed: false
        };
        const incomplete = await mailsOf({
            userId: a.f.userId,
            template: 'billing.signup-incomplete'
        });
        expect(incomplete.map((mail) => mail.payload)).toEqual([
            { ...named, paymentMethod: 'CARD', windowEndsAt: a.windowEndsAt.toISOString() }
        ]);
        const before = await mailsOf({ userId: a.f.userId, template: 'billing.before-cancel' });
        expect(before.map((mail) => mail.payload)).toEqual([named]);
    });

    it('a cancellation that cannot go out yet is left decided for the retry', async () => {
        const a = await expiredAgreement({ delivered: false });
        expect(await a.sweep()).toMatchObject({ abandoned: 1, cancelCalls: 0, noticePending: 1 });
        expect(await statusesOf(a.f)).toEqual(ABANDONED);
        expect(a.cancel).not.toHaveBeenCalled();
        expect(await decisionsOf({ payerId: a.f.payerId, reason: 'S3' })).toHaveLength(1);
    });

    it('a drifted child is marked and does not stop the rest', async () => {
        // Arrange
        const a = await expiredAgreement();
        const [drifted = ''] = a.f.childIds;
        await driftChild({ tx: getServiceTestDb(), childId: drifted, status: 'ACTIVE' });

        // Act
        const summary = await a.sweep();

        // Assert
        expect(summary).toMatchObject({ abandoned: 1, failed: 0 });
        const state = await agreementState(a.f);
        expect(state.payer.status).toBe('ABANDONED');
        for (const child of state.children)
            expect(child.status).toBe(child.id === drifted ? 'ACTIVE' : 'ABANDONED');
        expect(state.marks.map((mark) => [mark.reason, mark.subscriptionId])).toEqual([
            ['HIJA_DE_ACUERDO_DESALINEADA', drifted]
        ]);
    });

    it('a failed propagation leaves everything pending for the next pass', async () => {
        // Arrange: the notice is the last write of the transaction.
        const a = await expiredAgreement();
        const { emailOutboxModel } = await import('@repo/db');
        const enqueue = emailOutboxModel.enqueue.bind(emailOutboxModel);
        vi.spyOn(emailOutboxModel, 'enqueue').mockImplementation(async (row, tx) => {
            if (row.template === 'billing.signup-incomplete') throw new Error('outbox down');
            return enqueue(row, tx);
        });

        // Act and assert
        expect(await a.sweep()).toMatchObject({ abandoned: 0, failed: 1 });
        expect(await statusesOf(a.f)).toEqual([
            ...four('PENDING_AUTHORIZATION'),
            'OFFERED',
            'OFFERED'
        ]);
    });
});

describe('S3 against an authorization', () => {
    it('activates the whole agreement when the provider says it is authorized', async () => {
        const a = await expiredAgreement({ approved: true });
        expect(await a.sweep()).toMatchObject({ abandoned: 0, activated: 1, failed: 0 });
        expect(await statusesOf(a.f)).toEqual(LIVE);
        expect(a.cancel).not.toHaveBeenCalled();
        expect(a.coverage.map((event) => event.vertical).sort()).toEqual(lineVerticals);
        expect(
            await mailsOf({ userId: a.f.userId, template: 'billing.signup-incomplete' })
        ).toEqual([]);
    });

    it('an activation that holds the payer wins: S3 writes nothing', async () => {
        // Arrange
        const a = await expiredAgreement();
        let expiring: ReturnType<typeof a.sweep> | undefined;

        // Act
        await getDb().transaction(async (tx) => {
            await activateAgreementPayer(
                { subscriptionId: a.f.payerId, now: a.f.clock.now(), tx },
                a.ports
            );
            expiring = a.sweep();
            await waitForLockWaiters();
        });

        // Assert
        expect(await expiring).toMatchObject({ abandoned: 0, skipped: 1, failed: 0 });
        expect(await statusesOf(a.f)).toEqual(LIVE);
        expect(await decisionsOf({ payerId: a.f.payerId, reason: 'S3' })).toEqual([]);
    });

    it('S3 that holds the payer wins: the activation is a no-op', async () => {
        // Arrange: a third session holds the children, so S3 stops with the payer written.
        const a = await expiredAgreement();
        let expiring: ReturnType<typeof a.sweep> | undefined;
        let activating: ReturnType<typeof activateAgreementPayer> | undefined;

        // Act
        await getServiceTestDb().transaction(async (tx) => {
            await tx
                .select()
                .from(subscriptions)
                .where(inArray(subscriptions.id, a.f.childIds))
                .for('update');
            expiring = a.sweep();
            await waitForLockWaiters();
            activating = activateAgreementPayer(
                { subscriptionId: a.f.payerId, now: a.f.clock.now() },
                a.ports
            );
            await waitForLockWaiters(2);
        });

        // Assert
        expect(await expiring).toMatchObject({ abandoned: 1, failed: 0 });
        expect(await activating).toEqual({ activated: false, terminal: true });
        expect(await statusesOf(a.f)).toEqual(ABANDONED);
        expect(a.facts).toEqual([]);
    });
});
