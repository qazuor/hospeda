import { agreementModel, type DrizzleClient, eq, subscriptions } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { claimAgreementAuthorization } from '../../../src/services/billing/agreement/claim-agreement-authorization';
import { runS13InTransaction } from '../../../src/services/billing/grant/permanent-grant-s13';
import { agreementFixtureNow as now } from './agreement-fixtures';
import { closeServiceTestPool, getServiceTestDb } from './helpers';
import { offered } from './support/agreement-dry-run-fixtures';
import { waitForLockWaiters } from './support/agreement-lifecycle-fixtures';
import { addonPolicyFromTx } from './support/coverage-fixtures';
import { seedPermanentGrant } from './support/permanent-grant-fixtures';

afterAll(closeServiceTestPool);
const settle = (promise: Promise<unknown>) => promise.catch((error: unknown) => error);

async function held(work: (tx: DrizzleClient) => Promise<unknown>) {
    let release = () => {};
    let ready = () => {};
    let fail = (_error: unknown) => {};
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    const worked = new Promise<void>((resolve, reject) => {
        ready = resolve;
        fail = reject;
    });
    const transaction = getServiceTestDb().transaction(async (tx) => {
        await work(tx);
        ready();
        await gate;
    });
    transaction.catch(fail);
    await worked;
    return async () => {
        release();
        await transaction;
    };
}

async function grant(tx: DrizzleClient, userId: string) {
    const { grantId } = await seedPermanentGrant(tx, {
        beneficiaryUserId: userId,
        grantedBy: userId,
        anchors: [{ vertical: 'venue' }]
    });
    return runS13InTransaction(
        {
            tx,
            permanentGrantId: grantId,
            beneficiaryUserId: userId,
            verticals: ['venue'],
            now,
            actorId: userId
        },
        {
            orphanhood: {
                addonPolicy: addonPolicyFromTx(tx),
                listing: async () => {
                    throw new Error('No addon seeded');
                }
            }
        }
    );
}

describe('authorization lock races', () => {
    it.each([
        'grant',
        'authorize'
    ] as const)('AC-9.4 serializes when %s wins the customer lock', async (winner) => {
        const db = getServiceTestDb();
        const offer = await db.transaction((tx) => offered(tx));
        const input = {
            ...offer,
            actorUserId: offer.userId,
            payerEmail: 'payer@example.test',
            confirmedDeclinedIds: [],
            now
        };
        const release = await held((tx) =>
            winner === 'grant'
                ? grant(tx, offer.userId)
                : claimAgreementAuthorization({ ...input, tx })
        );
        const loser = settle(
            winner === 'grant'
                ? claimAgreementAuthorization(input)
                : db.transaction((tx) => grant(tx, offer.userId))
        );
        try {
            await waitForLockWaiters();
        } finally {
            await release();
        }
        expect(await loser).toMatchObject({
            reason:
                winner === 'grant'
                    ? 'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT'
                    : 'PERMANENT_GRANT_VERTICAL_IN_AGREEMENT'
        });
        expect(
            await db.select().from(subscriptions).where(eq(subscriptions.userId, offer.userId))
        ).toHaveLength(winner === 'grant' ? 0 : 2);
    });

    it('rereads the withdrawn offer after waiting for its agreement lock', async () => {
        const db = getServiceTestDb();
        const offer = await db.transaction((tx) => offered(tx));
        const release = await held(async (tx) => {
            await agreementModel.lockAgreement({ tx, agreementId: offer.agreementId });
            await agreementModel.lockVersions({ tx, agreementId: offer.agreementId });
            await agreementModel.transitionVersion({
                tx,
                versionId: offer.versionId,
                from: 'OFFERED',
                to: 'WITHDRAWN',
                now
            });
            await agreementModel.transitionAgreement({
                tx,
                agreementId: offer.agreementId,
                from: 'OFFERED',
                to: 'WITHDRAWN',
                endReason: 'WITHDRAWN',
                now
            });
        });
        const authorization = settle(
            claimAgreementAuthorization({
                ...offer,
                actorUserId: offer.userId,
                payerEmail: 'payer@example.test',
                confirmedDeclinedIds: [],
                now
            })
        );
        try {
            await waitForLockWaiters();
        } finally {
            await release();
        }
        expect(await authorization).toMatchObject({ reason: 'AGREEMENT_NOT_LIVE' });
        expect(
            await db.select().from(subscriptions).where(eq(subscriptions.userId, offer.userId))
        ).toEqual([]);
    });
});
