/**
 * HOS-3362 review round 2: a payer that vanishes under a live link, a failed claim write that
 * must not carry the payer email, and the path chosen by `via.kind` alone.
 */
import { inspect } from 'node:util';
import { eq, sql, subscriptionModel, subscriptions } from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { authorizeAgreement } from '../../../src/services/billing/agreement/authorize-agreement.service';
import { claimAgreementAuthorization } from '../../../src/services/billing/agreement/claim-agreement-authorization';
import { closeServiceTestPool } from './helpers';
import { EMAIL, linkAuthorizeFixture } from './support/agreement-link-authorize-fixtures';

afterAll(closeServiceTestPool);
afterEach(() => vi.restoreAllMocks());

const gone = (cause: string) => ({
    code: 'GONE',
    reason: 'AGREEMENT_LINK_NO_LONGER_VALID',
    details: { cause }
});

describe('the payer of a consumed link vanishes between the re-read and its lock', () => {
    /** Abandons the payer inside the claim, as S40 does: without any agreement lock. */
    async function cancelledMidClaim() {
        const f = await linkAuthorizeFixture();
        await f.viaLink();
        const find = subscriptionModel.findDeclinedWithProviderLinks.bind(subscriptionModel);
        let calls = 0;
        vi.spyOn(subscriptionModel, 'findDeclinedWithProviderLinks').mockImplementation(
            async (input) => {
                const found = await find(input);
                // Call 1 is the unlocked pre-pass; call 2 is inside the claim.
                if (++calls === 2)
                    await f.db
                        .update(subscriptions)
                        .set({ status: 'ABANDONED' })
                        .where(eq(subscriptions.userId, f.userId));
                return found;
            }
        );
        return f;
    }

    it('answers the dead link and never creates another payer', async () => {
        const f = await cancelledMidClaim();
        // The claim refuses the attempt; the link is dead by then, so its own 410 is answered.
        await expect(f.viaLink()).rejects.toMatchObject(gone('USED'));
        expect(await f.payers()).toHaveLength(1);
        expect(f.authorize).toHaveBeenCalledOnce();
    });

    it('the claim itself refuses with PREVIOUS_ATTEMPT_IN_PROGRESS', async () => {
        const f = await cancelledMidClaim();
        await subscriptionModel.findDeclinedWithProviderLinks({ userId: f.userId, verticals: [] });
        await expect(
            claimAgreementAuthorization({
                agreementId: f.agreementId,
                versionId: f.versionId,
                actorUserId: f.userId,
                link: { token: f.link.token, now: () => f.clock.now() },
                payerEmail: EMAIL,
                confirmedDeclinedIds: [],
                attemptToReplace: null,
                now: f.clock.now()
            })
        ).rejects.toMatchObject({ reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS' });
        expect(await f.payers()).toHaveLength(1);
    });
});

describe('a failed write of the claim never carries the payer email', () => {
    it.each([
        'link',
        'session'
    ] as const)('through the %s path only the SQLSTATE travels on', async (path) => {
        const f = await linkAuthorizeFixture();
        await f.db.execute(sql`CREATE OR REPLACE FUNCTION test_reject_payer() RETURNS trigger
            AS $$ BEGIN RAISE EXCEPTION 'rejected'; END $$ LANGUAGE plpgsql`);
        await f.db.execute(sql`CREATE TRIGGER test_reject_payer BEFORE INSERT ON subscription
            FOR EACH ROW EXECUTE FUNCTION test_reject_payer()`);
        let error: unknown;
        try {
            error = await (path === 'link' ? f.viaLink() : f.viaSession()).catch(
                (caught: unknown) => caught
            );
        } finally {
            await f.db.execute(sql`DROP TRIGGER test_reject_payer ON subscription`);
            await f.db.execute(sql`DROP FUNCTION test_reject_payer()`);
        }
        expect(error).toMatchObject({
            code: 'INTERNAL_ERROR',
            reason: 'AGREEMENT_CLAIM_WRITE_FAILED',
            message: 'Agreement claim query failed (sqlstate: P0001)'
        });
        expect(inspect(error, { depth: 10 }).toLowerCase()).not.toContain(EMAIL.toLowerCase());
        expect(await f.rows()).toEqual([]);
    });
});

describe('the path is chosen by via.kind alone', () => {
    it('a link input carrying another agreement still goes through the link', async () => {
        const f = await linkAuthorizeFixture();
        const other = await linkAuthorizeFixture();
        const mixed = {
            agreementId: other.agreementId,
            versionId: other.versionId,
            via: { kind: 'LINK', token: f.link.token },
            payerEmail: EMAIL
        } as const;
        // @ts-expect-error A link input cannot name an agreement.
        const result = await authorizeAgreement(mixed, f.ports);
        expect(Object.keys(result).sort()).toEqual(['checkoutUrl', 'reused']);
        expect(await f.payers()).toHaveLength(1);
        expect(await other.rows()).toEqual([]);
    });
});
