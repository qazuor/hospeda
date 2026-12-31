/**
 * HOS-3391 / HOS-3410: a replacement of a pending offer against the customer's own authorization
 * claim, with the two transactions interleaved on purpose.
 */
import * as db from '@repo/db';
import type { AgreementVersionTerms, BillingDeadlineValues } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { claimAgreementAuthorization } from '../../../src/services/billing/agreement/claim-agreement-authorization.js';
import { publishAgreementVersion } from '../../../src/services/billing/agreement/publish-agreement-version.service.js';
import { agreementFixtureNow as now } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { staffActor } from './support/agreement-cancel-fixtures.js';
import { offered } from './support/agreement-dry-run-fixtures.js';
import { agreementClock, waitForLockWaiters } from './support/agreement-lifecycle-fixtures.js';
import { untouchedProvider } from './support/agreement-offer-harness.js';
import { termsOf, versionsOf } from './support/agreement-publish-fixtures.js';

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

const customers: string[] = [];

beforeAll(async () => {
    await getServiceTestDb()
        .insert(db.billingDeadlineVersions)
        .values({ version: 1, values: deadlines })
        .onConflictDoNothing();
});
afterEach(async () => {
    vi.restoreAllMocks();
    await getServiceTestDb()
        .update(db.subscriptions)
        .set({ status: 'CANCELLED' })
        .where(db.inArray(db.subscriptions.userId, customers.splice(0)));
});
afterAll(closeServiceTestPool);

/** A CARD offer nobody has pressed, its replacement by staff and the customer's claim on it. */
async function race(changes: Partial<AgreementVersionTerms>) {
    const offer = await getServiceTestDb().transaction((tx) => offered(tx));
    customers.push(offer.userId);
    const actor = await staffActor();
    const terms = await termsOf(offer.versionId, changes);
    const ports = {
        provider: untouchedProvider,
        clock: agreementClock(),
        beforeCancelNotice: { beforeCancel: vi.fn(async () => 'SENT' as const) }
    };
    return {
        ...offer,
        replace: () =>
            publishAgreementVersion({ actor, agreementId: offer.agreementId, terms }, ports),
        claim: () =>
            claimAgreementAuthorization({
                agreementId: offer.agreementId,
                versionId: offer.versionId,
                actorUserId: offer.userId,
                payerEmail: 'payer@example.test',
                confirmedDeclinedIds: [],
                now
            })
    };
}

/**
 * Runs `hook` around the agreement lock of the replacement's writing transaction, which is the
 * second one it takes: the first belongs to the validation that precedes any provider call.
 */
function onWritingLock(hook: { before?: () => Promise<void>; after?: () => Promise<void> }) {
    const lock = db.agreementModel.lockAgreement.bind(db.agreementModel);
    let locks = 0;
    vi.spyOn(db.agreementModel, 'lockAgreement').mockImplementation(async (input) => {
        locks += 1;
        const writing = locks === 2;
        if (writing) await hook.before?.();
        const row = await lock(input);
        if (writing) await hook.after?.();
        return row;
    });
}

const subscriptionsOf = (userId: string) =>
    getServiceTestDb()
        .select()
        .from(db.subscriptions)
        .where(db.eq(db.subscriptions.userId, userId));

describe('a customer who authorizes while staff replaces the offer', () => {
    it('refuses a CARD replacement when the payer appeared after the unlocked read', async () => {
        const x = await race({ amountMinor: 60_000 });
        let claimed = '';
        onWritingLock({
            before: async () => {
                claimed = (await x.claim()).payer.id;
            }
        });

        await expect(x.replace()).rejects.toMatchObject({
            reason: 'AGREEMENT_PAYER_AUTHORIZING'
        });

        expect((await versionsOf(x.agreementId)).map(({ id, status }) => [id, status])).toEqual([
            [x.versionId, 'OFFERED']
        ]);
        const rows = await subscriptionsOf(x.userId);
        expect(rows.map(({ status }) => status)).toEqual([
            'PENDING_AUTHORIZATION',
            'PENDING_AUTHORIZATION'
        ]);
        expect(rows.find(({ id }) => id === claimed)?.agreementVersionId).toBe(x.versionId);
    });

    it('makes the claim wait at the customer row on a CARD to MANUAL replacement', async () => {
        const x = await race({ paymentMethod: 'MANUAL', graceDays: null });
        let claim: Promise<unknown> = Promise.resolve();
        // The replacement holds the agreement and goes on only once the claim is blocked. Had it
        // not taken the customer row first, the claim would hold that row while waiting for the
        // agreement, and issuing the MANUAL payer would deadlock (40P01).
        onWritingLock({
            after: async () => {
                claim = x.claim().catch((error: unknown) => error);
                await waitForLockWaiters();
            }
        });

        const result = await x.replace();

        expect(result).toMatchObject({ status: 'OFFERED' });
        const claimed = await claim;
        expect(String((claimed as Error).message)).not.toContain('40P01');
        expect(claimed).toMatchObject({ reason: 'AGREEMENT_VERSION_NOT_OFFERED' });
        expect((await versionsOf(x.agreementId)).map(({ status }) => status)).toEqual([
            'WITHDRAWN',
            'OFFERED'
        ]);
        const rows = await subscriptionsOf(x.userId);
        expect(rows).toHaveLength(2);
        expect(rows.every((row) => row.agreementVersionId !== x.versionId)).toBe(true);
    });
});

describe('a database error while replacing', () => {
    it.each([
        ['the validation', 'lockAgreement'],
        ['the write', 'insertVersion']
    ] as const)('leaves %s without the query or its parameters', async (_name, method) => {
        const x = await race({ amountMinor: 60_000 });
        const item = 'Photo session';
        vi.spyOn(db.agreementModel, method).mockRejectedValue(
            Object.assign(new Error(`query failed, params: ${item}`), {
                params: [item],
                cause: { code: '23514' }
            })
        );

        const error = await x.replace().catch((raw: unknown) => raw);

        expect(error).toMatchObject({
            code: 'INTERNAL_ERROR',
            reason: 'AGREEMENT_ACCOUNT_WRITE_FAILED'
        });
        expect((error as Error).message).not.toContain(item);
        expect(error).not.toHaveProperty('params');
    });
});
