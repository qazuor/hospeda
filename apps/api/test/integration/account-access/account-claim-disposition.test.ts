/**
 * HOS-4544 (AC-19.7) — which agreement a claimed draft answers to when the customer has had
 * more than one, and the customer lock that keeps an older sign-in from undoing a closure.
 */

import {
    accountClaimModel,
    agreements,
    eq,
    getDb,
    inArray,
    subscriptions,
    withTransaction
} from '@repo/db';
import { lockCustomerRow } from '@repo/service-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitForLockWaiters } from '../../../../../packages/service-core/test/integration/services/support/agreement-lifecycle-fixtures';
import { initApp } from '../../../src/app';
import { persistClaimResumptions } from '../../../src/services/account-claim/account-claim-disposition';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    MATRIX_NOW,
    publicationControls,
    resetPublicationControls
} from '../listing-publication/publication-routes.helpers';
import {
    activate,
    addVersion,
    at,
    both,
    type Claimed,
    claimedDrafts,
    closeAgreement,
    explicitDrafts,
    signIn
} from './account-claim-agreement.helpers';

vi.mock('../../../src/utils/listing-publication/ports', async (importOriginal) => {
    const { buildMatrixPublicationPorts } = await import(
        '../listing-publication/publication-routes.helpers'
    );
    return buildMatrixPublicationPorts(await importOriginal());
});

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    initApp({ clock: { now: () => MATRIX_NOW } });
});
beforeEach(resetPublicationControls);
afterAll(async () => {
    await testDb.teardown();
});

/** Offers the same customer a second agreement. */
async function offerAnother(c: Claimed) {
    const agreementId = crypto.randomUUID();
    await getDb().insert(agreements).values({
        id: agreementId,
        customerUserId: c.userId,
        tradeName: 'Second agreement',
        status: 'OFFERED',
        createdBy: c.userId
    });
    const versionId = await addVersion({ agreementId, userId: c.userId, versionNumber: 1 });
    return { ...c, agreementId, versionId };
}

/** Ends an activated agreement, its payer and children with it. */
async function endAgreement(c: Claimed) {
    await getDb()
        .update(subscriptions)
        .set({ status: 'CANCELLED' })
        .where(eq(subscriptions.userId, c.userId));
    await getDb()
        .update(agreements)
        .set({ status: 'ENDED', endReason: 'CUSTOMER_CANCELLED', endedAt: at(0) })
        .where(eq(agreements.id, c.agreementId));
}

const closures = {
    withdrawn: (c: Claimed) => closeAgreement(c, 'WITHDRAWN'),
    ended: async (c: Claimed) => {
        await activate(c, c.versionId);
        await endAgreement(c);
    }
};

describe('a claimed draft across two agreements (HOS-4544, AC-19.7)', () => {
    it.each([
        'withdrawn',
        'ended'
    ] as const)('answers to the %s one although a newer offer is open', async (closure) => {
        const c = await claimedDrafts();
        await closures[closure](c);
        const second = await offerAnother(c);
        const explicit = { ...explicitDrafts, waitingFor: [c.agreementId] };

        expect(await signIn(c)).toMatchObject(explicit);
        await activate(second, second.versionId);
        publicationControls.covered = true;
        expect(await signIn(c)).toMatchObject(explicit);
    });

    it('stays explicit when a newer offer activated before the next sign-in', async () => {
        const c = await claimedDrafts();
        expect(await signIn(c)).toMatchObject({
            dispositions: both('WAITING_AGREEMENT'),
            waitingFor: [c.agreementId]
        });
        await closeAgreement(c, 'WITHDRAWN');
        const second = await offerAnother(c);
        await activate(second, second.versionId);
        publicationControls.covered = true;

        expect(await signIn(c)).toMatchObject({
            ...explicitDrafts,
            waitingFor: [c.agreementId]
        });
    });

    it('keeps answering to the agreement it waited for when a later offer is withdrawn', async () => {
        const c = await claimedDrafts();
        await signIn(c);
        await activate(c, c.versionId);
        await closeAgreement(await offerAnother(c), 'WITHDRAWN');
        publicationControls.covered = true;

        const after = await signIn(c);

        expect(after).toMatchObject({
            accommodation: 'PUBLISHED',
            venue: 'DRAFT',
            waitingFor: [c.agreementId]
        });
        expect(after.dispositions).toEqual({
            accommodation: 'AUTO',
            venue: 'EXPLICIT_PUBLICATION_REQUIRED'
        });
    });
});

describe('a claimed draft whose agreement ran and ended (HOS-4544)', () => {
    it('takes a Publish press', async () => {
        const c = await claimedDrafts();
        await closures.ended(c);
        publicationControls.covered = true;

        expect(await signIn(c)).toMatchObject({
            ...explicitDrafts,
            waitingFor: [c.agreementId]
        });
    });
});

describe('a sign-in against the closure of the offer (HOS-4544)', () => {
    it('waits for the customer lock and cannot undo the explicit mark', async () => {
        const c = await claimedDrafts();
        // Read before the withdrawal, as an older sign-in would have.
        const listings = await accountClaimModel.listListings({
            userId: c.userId,
            onlyPending: true
        });
        const ids = listings.map(({ id }) => id);
        const stored = async () =>
            (await accountClaimModel.listListings({ userId: c.userId }))
                .filter(({ id }) => ids.includes(id))
                .map(({ resumeDisposition }) => resumeDisposition);
        let pending: ReturnType<typeof persistClaimResumptions> | undefined;
        let settled = false;

        await withTransaction(async (tx) => {
            await lockCustomerRow({ tx, userId: c.userId });
            await tx
                .update(agreements)
                .set({ status: 'WITHDRAWN', endReason: 'WITHDRAWN', endedAt: at(0) })
                .where(inArray(agreements.id, [c.agreementId]));
            pending = persistClaimResumptions({ userId: c.userId, listings }).finally(() => {
                settled = true;
            });
            await waitForLockWaiters();
            expect(settled).toBe(false);
            // What a sign-in made after the withdrawal stores.
            for (const id of ids)
                await accountClaimModel.setListingResumption(
                    {
                        id,
                        waitingAgreementId: c.agreementId,
                        resumeDisposition: 'EXPLICIT_PUBLICATION_REQUIRED'
                    },
                    tx
                );
        });
        await pending;

        expect(await stored()).toEqual([
            'EXPLICIT_PUBLICATION_REQUIRED',
            'EXPLICIT_PUBLICATION_REQUIRED'
        ]);
    });
});
