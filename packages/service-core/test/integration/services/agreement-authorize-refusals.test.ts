import { agreementModel, eq, idempotencyKeys, inArray, subscriptions } from '@repo/db';
import { AgreementAuthorizeBlockReasonSchema } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { claimAgreementAuthorization } from '../../../src/services/billing/agreement/claim-agreement-authorization';
import * as evaluator from '../../../src/services/billing/agreement/evaluate-agreement-authorize';
import { agreementFixtureNow as now } from './agreement-fixtures';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers';
import { FROZEN, offered, setting } from './support/agreement-dry-run-fixtures';

afterAll(closeServiceTestPool);
afterEach(() => vi.restoreAllMocks());

const previousAgreementId = crypto.randomUUID();
const availableAfter = '2027-01-10T00:00:00.000Z';
const blocking = [
    {
        kind: 'SUBSCRIPTION' as const,
        id: crypto.randomUUID(),
        vertical: 'venue',
        status: 'ACTIVE',
        paymentMethod: 'CARD'
    }
] as const;
const cases = [
    {
        reason: 'AGREEMENT_PREVIOUS_NOT_ENDED',
        code: 'ALREADY_EXISTS',
        details: { previousAgreementId, availableAfter }
    },
    {
        reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
        code: 'ALREADY_EXISTS',
        details: { blockingVerticals: ['venue'], blocking }
    },
    {
        reason: 'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT',
        code: 'ALREADY_EXISTS',
        details: {
            blockingVerticals: ['venue'],
            blocking: [{ ...blocking[0], kind: 'PERMANENT_GRANT' as const, paymentMethod: null }]
        }
    },
    { reason: 'AGREEMENT_AMOUNT_OUT_OF_RANGE', code: 'VALIDATION_ERROR', details: {} },
    { reason: 'AGREEMENT_TOURIST_VIP_REDUNDANT', code: 'VALIDATION_ERROR', details: {} },
    { reason: 'NEW_PAID_SIGNUPS_FROZEN', code: 'NEW_PAID_SIGNUPS_FROZEN', details: {} }
] as const;

describe('agreement authorization refusal contract', () => {
    it('covers every dry-run refusal', () => {
        expect(cases.map(({ reason }) => reason).sort()).toEqual(
            [...AgreementAuthorizeBlockReasonSchema.options].sort()
        );
    });

    it.each(cases)('preserves code, reason and details for $reason', async ({
        reason,
        code,
        details
    }) => {
        await withServiceTestTransaction(async (tx) => {
            const offer = await offered(tx);
            vi.spyOn(evaluator, 'checkAgreementAuthorizable').mockResolvedValue({
                allowed: false,
                reason,
                ...details
            });
            await expect(
                claimAgreementAuthorization({
                    ...offer,
                    actorUserId: offer.userId,
                    payerEmail: 'Payer@example.test',
                    confirmedDeclinedIds: [],
                    now,
                    tx
                })
            ).rejects.toMatchObject({ code, reason, details });
        });
    });

    it.each([
        'CREATED',
        'REUSED',
        'RECREATED'
    ] as const)('AC-3.5 freezes %s without inserting or changing payer, children or keys', async (decision) => {
        await withServiceTestTransaction(async (tx) => {
            const offer = await offered(tx, { verticals: ['venue', 'partner'] });
            await setting(tx, offer.userId, FROZEN, { frozen: false });
            const input = {
                ...offer,
                actorUserId: offer.userId,
                payerEmail: 'Payer@example.test',
                confirmedDeclinedIds: [],
                now,
                tx
            };
            if (decision !== 'CREATED') {
                const first = await claimAgreementAuthorization(input);
                await tx
                    .update(idempotencyKeys)
                    .set({
                        completedAt: now,
                        result:
                            decision === 'REUSED'
                                ? {
                                      applied: true,
                                      authorizationId: 'checkout',
                                      checkoutUrl: 'https://example.test/checkout'
                                  }
                                : { outcome: 'REJECTED_BY_PROVIDER', code: 'REJECTED' }
                    })
                    .where(eq(idempotencyKeys.key, first.idempotencyKey));
            }
            const readSubscriptions = () =>
                tx
                    .select()
                    .from(subscriptions)
                    .where(eq(subscriptions.userId, offer.userId))
                    .orderBy(subscriptions.id);
            const before = await readSubscriptions();
            const readKeys = () =>
                tx
                    .select()
                    .from(idempotencyKeys)
                    .where(
                        inArray(
                            idempotencyKeys.subjectId,
                            tx
                                .select({ id: subscriptions.id })
                                .from(subscriptions)
                                .where(eq(subscriptions.userId, offer.userId))
                        )
                    )
                    .orderBy(idempotencyKeys.key);
            const keysBefore = await readKeys();
            await setting(tx, offer.userId, FROZEN, { frozen: true });
            const attempt = {
                ...input,
                payerEmail: decision === 'REUSED' ? undefined : 'Corrected@example.test'
            };
            await expect(claimAgreementAuthorization(attempt)).rejects.toMatchObject({
                code: 'NEW_PAID_SIGNUPS_FROZEN',
                reason: 'NEW_PAID_SIGNUPS_FROZEN'
            });
            expect(await readSubscriptions()).toEqual(before);
            expect(await readKeys()).toEqual(keysBefore);
            expect(before).toHaveLength(decision === 'CREATED' ? 0 : 3);
            expect(keysBefore).toHaveLength(decision === 'CREATED' ? 0 : 1);
            const terms = await agreementModel.findVersionWithLines({
                tx,
                versionId: offer.versionId
            });
            expect(terms?.agreement.status).toBe('OFFERED');
            expect(terms?.version.status).toBe('OFFERED');
            await setting(tx, offer.userId, FROZEN, { frozen: false });
            expect((await claimAgreementAuthorization(attempt)).decision).toBe(decision);
        });
    });
});
