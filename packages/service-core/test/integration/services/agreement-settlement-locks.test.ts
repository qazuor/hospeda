/**
 * HOS-3381 (A4.7, AC-8.18): the transaction that follows the provider call re-takes the locks.
 * Another transaction is held open over the row while `apply` reaches it, so only a `FOR UPDATE`
 * makes it wait and read the committed state.
 */
import * as db from '@repo/db';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { lockAgreementScope } from '../../../src/services/billing/agreement/agreement-scope-lock.js';
import { applyAgreementVersion } from '../../../src/services/billing/agreement/apply-agreement-version.service.js';
import { failAgreementVersionInTx } from '../../../src/services/billing/agreement/fail-agreement-version.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { marksOf, versionEvents } from './support/agreement-applying-fixtures.js';
import { seedSystemUser } from './support/agreement-end-fixtures.js';
import {
    holdTransaction,
    retireAgreements,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';
import {
    changeFailure,
    NEW,
    payerRow,
    priceMails,
    type StuckDecrease,
    stuckDecrease,
    versionStatuses
} from './support/agreement-stuck-decrease-fixtures.js';

type HeldTransaction = ReturnType<typeof holdTransaction>;

beforeAll(async () => seedSystemUser(getServiceTestDb()));
afterEach(async () => {
    vi.restoreAllMocks();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

/**
 * Runs `apply` while `held()` keeps a transaction open, releases it once `apply` waits for its
 * lock, and returns what `apply` answered.
 */
async function applyAgainst(x: StuckDecrease, held: () => HeldTransaction | undefined) {
    const applying = applyAgreementVersion(
        { actor: x.actor, agreementId: x.f.agreementId, versionId: x.versionId },
        x.ports
    ).catch((error: unknown) => error);
    try {
        await waitForLockWaiters();
    } finally {
        await held()?.release();
    }
    return applying;
}

describe('AC-8.18 apply waits for the locks after the provider call', () => {
    it('waits for the payer row and refuses the grace committed meanwhile', async () => {
        const x = await stuckDecrease({ providerHolds: NEW });
        const real = x.f.provider.readAuthorization.bind(x.f.provider);
        x.read.mockRestore();
        let held: HeldTransaction | undefined;
        vi.spyOn(x.f.provider, 'readAuthorization').mockImplementationOnce(async (input) => {
            const answer = await real(input);
            held = holdTransaction((tx) =>
                tx
                    .update(db.subscriptions)
                    .set({
                        status: 'GRACE_PERIOD',
                        graceStartedAt: x.f.clock.now(),
                        graceEndsAt: x.f.clock.now()
                    })
                    .where(db.eq(db.subscriptions.id, x.f.payerId))
            );
            await held.ready;
            return answer;
        });

        const answer = await applyAgainst(x, () => held);

        expect(answer).toMatchObject({ reason: 'AGREEMENT_PAYER_NOT_ACTIVE' });
        expect(await versionStatuses(x)).toEqual(['ACTIVE', 'APPLYING']);
        expect((await payerRow(x))?.agreementVersionId).toBe(x.f.versionId);
        expect(await priceMails(x)).toEqual([]);
    });

    it('waits for the agreement and writes nothing over a version failed meanwhile', async () => {
        const x = await stuckDecrease();
        let held: HeldTransaction | undefined;
        // An unknown outcome: without the lock it would open a second mark on the failed version.
        x.change.mockImplementationOnce(async () => {
            held = holdTransaction(async (tx) => {
                const scopeLock = await lockAgreementScope({ tx, agreementId: x.f.agreementId });
                await failAgreementVersionInTx({
                    tx,
                    scopeLock,
                    payerId: x.f.payerId,
                    versionId: x.versionId,
                    actor: { type: 'admin', id: x.actor.id },
                    now: x.f.clock.now()
                });
            });
            await held.ready;
            throw changeFailure('UNAVAILABLE');
        });

        const answer = await applyAgainst(x, () => held);

        expect(answer).toMatchObject({ reason: 'AGREEMENT_VERSION_NOT_APPLYING' });
        expect(await versionStatuses(x)).toEqual(['ACTIVE', 'FAILED']);
        const marks = await marksOf(x.f.payerId, 'VERSION_DE_ACUERDO_SIN_APLICAR');
        expect(marks).toMatchObject([{ liftedBy: x.actor.id }]);
        expect(await versionEvents(x.versionId)).toHaveLength(1);
    });
});
