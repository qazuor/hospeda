/**
 * HOS-3347 (AC-18.6) — the offer and the removal race over the same `users` row.
 * `removeUnclaimedAccount` takes the account lock and then checks
 * `accountHasBindingAgreement`, and the offer takes the same lock before creating
 * the agreement (A3.11). Whichever wins, an agreement can never be left on a
 * closed account.
 */

import {
    accountClosureModel,
    agreements,
    and,
    eq,
    getDb,
    inArray,
    users,
    withTransaction
} from '@repo/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { removeUnclaimedAccount } from '../../../src/services/account-claim/account-claim.service';
import { testDb } from '../../e2e/setup/test-database';

const BINDING_AGREEMENT_STATUSES = ['OFFERED', 'ACTIVE', 'ENDED'] as const;

beforeAll(async () => {
    await testDb.setup();
});
afterAll(async () => {
    await testDb.teardown();
});

/** Seeds an unclaimed account and the operator who created it. */
async function seedUnclaimedAccount(): Promise<{
    readonly userId: string;
    readonly operatorId: string;
}> {
    const operatorId = crypto.randomUUID();
    const userId = crypto.randomUUID();
    await getDb()
        .insert(users)
        .values({ id: operatorId, slug: operatorId, email: `${operatorId}@example.test` });
    await getDb()
        .insert(users)
        .values({
            id: userId,
            slug: userId,
            email: `${userId}@example.test`,
            provisionedAt: new Date(),
            provisionedById: operatorId
        });
    return { userId, operatorId };
}

/**
 * The offer side of the race (A3.11/A3.12 contract): takes the account lock, re-checks
 * the account is still live and unclaimed, and inserts the agreement in the same
 * transaction. Returns whether the agreement was created.
 */
async function offerAgreement(userId: string, operatorId: string): Promise<boolean> {
    return withTransaction(async (tx) => {
        await accountClosureModel.lockAccount({ tx, userId });
        const [account] = await tx.select().from(users).where(eq(users.id, userId));
        if (!account || account.deletedAt || account.claimedAt) return false;
        await tx.insert(agreements).values({
            id: crypto.randomUUID(),
            customerUserId: userId,
            tradeName: 'Race agreement',
            status: 'OFFERED',
            createdBy: operatorId
        });
        return true;
    });
}

describe('offer and removal race (HOS-3347, AC-18.6)', () => {
    it('never leaves an agreement on a closed account', async () => {
        const { userId, operatorId } = await seedUnclaimedAccount();

        const [removal] = await Promise.all([
            removeUnclaimedAccount({ userId, now: new Date() }),
            offerAgreement(userId, operatorId)
        ]);

        const [account] = await getDb().select().from(users).where(eq(users.id, userId));
        const binding = await getDb()
            .select({ id: agreements.id })
            .from(agreements)
            .where(
                and(
                    eq(agreements.customerUserId, userId),
                    inArray(agreements.status, [...BINDING_AGREEMENT_STATUSES])
                )
            );

        // Either the account was removed (then no agreement may remain), or the removal
        // saw the agreement and backed off (then it reports the AGREEMENT blocker).
        if (account?.deletedAt) {
            expect(binding).toEqual([]);
        } else {
            expect(removal).toEqual({ removed: false, blockedBy: 'AGREEMENT' });
        }
    });

    it('the offer commits first: the removal waits for the account, sees it and stops', async () => {
        const { userId, operatorId } = await seedUnclaimedAccount();
        let removal: Promise<unknown> = Promise.resolve();

        await withTransaction(async (tx) => {
            await accountClosureModel.lockAccount({ tx, userId });
            removal = removeUnclaimedAccount({ userId, now: new Date() });
            await new Promise((resolve) => setTimeout(resolve, 400));
            await tx.insert(agreements).values({
                id: crypto.randomUUID(),
                customerUserId: userId,
                tradeName: 'Race agreement',
                status: 'OFFERED',
                createdBy: operatorId
            });
        });

        expect(await removal).toEqual({ removed: false, blockedBy: 'AGREEMENT' });
        const [account] = await getDb().select().from(users).where(eq(users.id, userId));
        expect(account?.deletedAt).toBeNull();
    });

    it('the removal commits first: the offer finds a closed account and creates nothing', async () => {
        const { userId, operatorId } = await seedUnclaimedAccount();

        expect(await removeUnclaimedAccount({ userId, now: new Date() })).toEqual({
            removed: true,
            blockedBy: null
        });

        expect(await offerAgreement(userId, operatorId)).toBe(false);
    });
});
