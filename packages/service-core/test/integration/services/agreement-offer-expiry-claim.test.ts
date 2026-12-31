/**
 * HOS-4543 (A8-EXPIRY): once the deadline passed while free, a second authorization may only
 * continue the existing attempt inside its own window. A new payer would extend the offer.
 */
import {
    agreementResponseStates,
    eq,
    idempotencyKeys,
    providerLinks,
    subscriptions
} from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { claimAgreementAuthorization } from '../../../src/services/billing/agreement/claim-agreement-authorization.js';
import { agreementFixtureNow as now } from './agreement-fixtures.js';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.js';
import { offered } from './support/agreement-dry-run-fixtures.js';

afterAll(closeServiceTestPool);

const HOUR_MS = 3_600_000;
const at = (hours: number) => new Date(now.getTime() + hours * HOUR_MS);
const applied = {
    applied: true,
    authorizationId: 'preapproval',
    checkoutUrl: 'https://example.test/checkout'
};
const rejected = { outcome: 'REJECTED_BY_PROVIDER', code: 'REJECTED' };

type Tx = Parameters<Parameters<typeof withServiceTestTransaction>[0]>[0];

/** A first attempt inside its window, on an offer whose deadline is one hour after it. */
async function attempted(tx: Tx, result: object) {
    const offer = await offered(tx);
    const input = {
        ...offer,
        actorUserId: offer.userId,
        payerEmail: 'payer@example.test',
        confirmedDeclinedIds: [],
        now,
        tx
    };
    const first = await claimAgreementAuthorization(input);
    await tx
        .update(idempotencyKeys)
        .set({ completedAt: now, result })
        .where(eq(idempotencyKeys.key, first.idempotencyKey));
    // A refused creation left no mandate at the provider.
    if (result === applied)
        await tx.insert(providerLinks).values({
            subscriptionId: first.payer.id,
            provider: 'MERCADO_PAGO',
            providerId: `preapproval-${first.payer.id}`
        });
    // The attempt's own rows exist before the deadline and must not count as blockers.
    await tx
        .update(subscriptions)
        .set({ createdAt: now })
        .where(eq(subscriptions.userId, offer.userId));
    await tx.insert(agreementResponseStates).values({
        agreementVersionId: offer.versionId,
        waitingForTitles: false,
        responseExpiresAt: at(1)
    });
    const snapshot = async () => ({
        subscriptions: await tx
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.userId, offer.userId))
            .orderBy(subscriptions.id),
        keys: await tx
            .select()
            .from(idempotencyKeys)
            .where(eq(idempotencyKeys.subjectId, first.payer.id))
    });
    /** A second press with another email, which replaces the attempt. */
    const replace = (when: Date) =>
        claimAgreementAuthorization({
            ...input,
            payerEmail: 'other@example.test',
            attemptToReplace: {
                payerId: first.payer.id,
                status: 'PENDING_AUTHORIZATION',
                providerId: `preapproval-${first.payer.id}`,
                providerStatus: 'pending',
                newestKey: first.idempotencyKey
            },
            now: when
        });
    return { input, first, snapshot, replace };
}

const expired = { reason: 'AGREEMENT_OFFER_EXPIRED' };

describe('A8-EXPIRY a passed deadline is not extended by authorizing again', () => {
    it('refuses to replace the attempt and leaves it untouched', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await attempted(tx, applied);
            const before = await f.snapshot();

            await expect(f.replace(at(2))).rejects.toMatchObject(expired);

            expect(await f.snapshot()).toEqual(before);
        });
    });

    it('reuses the checkout with the same window', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await attempted(tx, applied);

            const again = await claimAgreementAuthorization({
                ...f.input,
                payerEmail: undefined,
                now: at(2)
            });

            expect(again.decision).toBe('REUSED');
            expect(again.payer.id).toBe(f.first.payer.id);
            expect(again.payer.authorizationWindowEndsAt).toEqual(
                f.first.payer.authorizationWindowEndsAt
            );
        });
    });

    it('recreates a rejected creation on the same payer and window', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await attempted(tx, rejected);

            const again = await claimAgreementAuthorization({ ...f.input, now: at(2) });

            expect(again.decision).toBe('RECREATED');
            expect(again.payer.id).toBe(f.first.payer.id);
            expect(again.payer.authorizationWindowEndsAt).toEqual(
                f.first.payer.authorizationWindowEndsAt
            );
        });
    });

    it('recreates nothing once the window of the attempt ended', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await attempted(tx, rejected);
            const before = await f.snapshot();
            const windowEnd = f.first.payer.authorizationWindowEndsAt as Date;

            await expect(
                claimAgreementAuthorization({ ...f.input, now: windowEnd })
            ).rejects.toMatchObject({ reason: 'COMMITMENT_TAKEN' });

            expect(await f.snapshot()).toEqual(before);
        });
    });

    it('still replaces the attempt before the deadline', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await attempted(tx, applied);

            const again = await f.replace(at(0.5));

            expect(again.decision).toBe('CREATED');
            expect(again.payer.id).not.toBe(f.first.payer.id);
        });
    });
});
