/**
 * HOS-3060 security review: the in-flight claim is a fenced lease. A call that
 * is still running when its claim goes stale must not write after its
 * deadline, so the resume of the same target cannot apply a second month.
 */
import { courtesyGrants, eq, isNotNull, referralRewards, SYSTEM_USER_ID } from '@repo/db';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyPendingReferralReward } from '../../../src/services/billing/referral/referral-reward-application.js';
import { REFERRAL_CLAIM_STALE_MS } from '../../../src/services/billing/referral/referral-reward-claim.js';
import { grantTemporaryCourtesy } from '../../../src/services/billing/subscription/grant-temporary-courtesy.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    courtesyNow,
    retireCourtesyFixtures,
    seedCourtesyPrincipal
} from './support/courtesy-fixtures.js';
import { setReferralProgram } from './support/referral-fixtures.js';
import {
    engineClock,
    enginePorts,
    ensureSystemUser,
    pendingReward,
    retireOpenReferrals,
    rewardOf
} from './support/referral-reward-fixtures.js';

const db = getServiceTestDb();

beforeEach(async () => {
    await setReferralProgram({ holdDays: 30 });
    await ensureSystemUser();
    await retireOpenReferrals();
});
afterEach(async () => {
    await db
        .update(referralRewards)
        .set({ courtesyGrantId: null })
        .where(isNotNull(referralRewards.courtesyGrantId));
    await retireCourtesyFixtures();
});
afterAll(closeServiceTestPool);

async function grantsOf(subscriptionId: string) {
    return db
        .select()
        .from(courtesyGrants)
        .where(eq(courtesyGrants.subscriptionId, subscriptionId));
}

/** A promise the test resolves by hand, plus a signal that it was reached. */
function gate() {
    let open: () => void = () => undefined;
    let arrive: () => void = () => undefined;
    const opened = new Promise<void>((resolve) => {
        open = resolve;
    });
    const arrived = new Promise<void>((resolve) => {
        arrive = resolve;
    });
    return { open, arrive, opened, arrived };
}

const grantInput = (subscriptionId: string, deadlineAt: Date) => ({
    subscriptionId,
    months: 1,
    grantedBy: SYSTEM_USER_ID,
    reason: 'support goodwill',
    deadlineAt
});

type SlowAt = 'BEFORE_PROVIDER' | 'INSIDE_PROVIDER_PAUSE';

/**
 * Runs the race the security review described: the first call is still in
 * flight when its claim goes stale; the resume decides to retry the same
 * target; then the slow call lands; only then does the resume's call run.
 */
async function raceSlowCallAgainstResume(slowAt: SlowAt) {
    const first = gate();
    let providerPauses = 0;
    const referrer = await seedCourtesyPrincipal({
        onPause: async () => {
            providerPauses += 1;
            if (slowAt !== 'INSIDE_PROVIDER_PAUSE' || providerPauses > 1) return;
            first.arrive();
            await first.opened;
        }
    });
    const { referralId } = await pendingReward(referrer.userId);
    const clock = engineClock();
    const slowPorts = enginePorts({
        clock,
        referrer,
        ...(slowAt === 'BEFORE_PROVIDER'
            ? {
                  grantCourtesy: async (input, ports) => {
                      first.arrive();
                      await first.opened;
                      return grantTemporaryCourtesy(input, ports);
                  }
              }
            : {})
    });
    const second = gate();
    const resumePorts = enginePorts({
        clock,
        referrer,
        grantCourtesy: async (input, ports) => {
            second.arrive();
            await second.opened;
            return grantTemporaryCourtesy(input, ports);
        }
    });

    const slow = applyPendingReferralReward({ referralId }, slowPorts);
    await first.arrived;
    clock.set({ at: new Date(courtesyNow.getTime() + REFERRAL_CLAIM_STALE_MS + 60_000) });
    const resume = applyPendingReferralReward({ referralId }, resumePorts);
    await second.arrived;
    first.open();
    const slowResult = await slow;
    const grantsAfterSlow = await grantsOf(referrer.subscriptionId);
    // The fake provider's clock is fixed at courtesyNow; bring the engine clock
    // back so the resume's own provider read is not older than its act.
    clock.set({ at: courtesyNow });
    second.open();
    const resumeResult = await resume;
    return {
        referralId,
        slowResult,
        grantsAfterSlow,
        resumeResult,
        grants: await grantsOf(referrer.subscriptionId)
    };
}

describe('HOS-3060 fenced lease: a slow call cannot land after its claim went stale', () => {
    it('slow before the provider: it never pauses, and the resume grants exactly one month', async () => {
        // Act
        const run = await raceSlowCallAgainstResume('BEFORE_PROVIDER');

        // Assert
        expect(run.slowResult.outcome).not.toBe('APPLIED');
        expect(run.grantsAfterSlow).toHaveLength(0);
        expect(run.resumeResult).toEqual({ outcome: 'APPLIED', kind: 'COURTESY_MONTH' });
        expect(run.grants).toHaveLength(1);
        expect(run.grants[0]).toMatchObject({ months: 1, reason: `referral:${run.referralId}` });
        expect(await rewardOf(run.referralId)).toMatchObject({
            status: 'APPLIED',
            courtesyGrantId: run.grants[0]?.id
        });
    });

    it('slow inside the MercadoPago pause: it writes nothing past its deadline, and nothing is granted twice', async () => {
        // Act
        const run = await raceSlowCallAgainstResume('INSIDE_PROVIDER_PAUSE');

        // Assert: the fenced write is left unrecorded (reconciliation mark), and the
        // resume cannot extend a courtesy the slow call never wrote. The fake
        // refuses to pause an already-paused preapproval, so the month stays banked.
        expect(run.slowResult.outcome).not.toBe('APPLIED');
        expect(run.grantsAfterSlow).toHaveLength(0);
        expect(run.resumeResult).toEqual({ outcome: 'BANKED', reason: 'COURTESY_NOT_APPLIED' });
        expect(run.grants).toHaveLength(0);
        expect(await rewardOf(run.referralId)).toMatchObject({ status: 'PENDING_APPLICATION' });
    });
});

describe('HOS-3060 grantTemporaryCourtesy honours its deadline', () => {
    it('S9 past the deadline: no provider pause, nothing written', async () => {
        // Arrange
        const referrer = await seedCourtesyPrincipal();

        // Act
        const result = await grantTemporaryCourtesy(
            grantInput(referrer.subscriptionId, new Date(courtesyNow.getTime() - 1)),
            referrer.ports
        );

        // Assert
        expect(result).toEqual({ outcome: 'NOT_APPLIED' });
        expect(referrer.harness.calls.filter((call) => call.startsWith('pause:'))).toHaveLength(0);
        expect(await grantsOf(referrer.subscriptionId)).toHaveLength(0);
    });

    it('S34 past the deadline: the live courtesy is not extended', async () => {
        // Arrange: a live courtesy, then a deadline that passes before the write.
        const referrer = await seedCourtesyPrincipal();
        await grantTemporaryCourtesy(
            grantInput(referrer.subscriptionId, new Date(courtesyNow.getTime() + 60_000)),
            referrer.ports
        );

        // Act
        const result = await grantTemporaryCourtesy(
            grantInput(referrer.subscriptionId, new Date(courtesyNow.getTime() - 1)),
            referrer.ports
        );

        // Assert
        expect(result).toEqual({ outcome: 'NOT_APPLIED' });
        const [grant] = await grantsOf(referrer.subscriptionId);
        expect(grant?.months).toBe(1);
    });

    it('a deadline still ahead does not change the grant', async () => {
        const referrer = await seedCourtesyPrincipal();
        const result = await grantTemporaryCourtesy(
            grantInput(referrer.subscriptionId, new Date(courtesyNow.getTime() + 60_000)),
            referrer.ports
        );
        expect(result).toMatchObject({ outcome: 'GRANTED' });
    });
});
