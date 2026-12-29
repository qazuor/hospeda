import {
    agreementModel,
    agreements,
    billingDeadlineVersions,
    type DrizzleClient,
    desc,
    eq,
    idempotencyKeys,
    providerLinks,
    subscriptions
} from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import {
    claimAgreementAuthorization,
    mapAgreementAuthorizationWriteError
} from '../../../src/services/billing/agreement/claim-agreement-authorization';
import { agreementFixtureNow as now, seedAgreement } from './agreement-fixtures';
import { closeServiceTestPool, getServiceTestDb, withServiceTestTransaction } from './helpers';
import { capAt, offered, ordinary } from './support/agreement-dry-run-fixtures';
import { seedPermanentGrant } from './support/permanent-grant-fixtures';

afterAll(closeServiceTestPool);
afterEach(() => vi.restoreAllMocks());
const email = 'Declared@example.test';
const request = (
    offer: { agreementId: string; versionId: string; userId: string },
    tx?: DrizzleClient
) => ({
    agreementId: offer.agreementId,
    versionId: offer.versionId,
    actorUserId: offer.userId,
    payerEmail: email,
    confirmedDeclinedIds: [],
    now,
    tx
});
const rows = (tx: DrizzleClient, userId: string) =>
    tx.select().from(subscriptions).where(eq(subscriptions.userId, userId));

describe('agreement authorization claim', () => {
    it('AC-3.2 commits exact payer, children and payer-only key together', async () => {
        await withServiceTestTransaction(async (tx) => {
            const offer = await offered(tx, { verticals: ['venue', 'partner'] });
            const result = await claimAgreementAuthorization(request(offer, tx));
            const [deadline] = await tx
                .select()
                .from(billingDeadlineVersions)
                .orderBy(desc(billingDeadlineVersions.version))
                .limit(1);
            expect(result.decision).toBe('CREATED');
            expect(result.payer).toMatchObject({
                userId: offer.userId,
                class: 'ACUERDO',
                paymentMethod: 'CARD',
                status: 'PENDING_AUTHORIZATION',
                agreementVersionId: offer.versionId,
                declaredPayerEmail: email,
                vertical: null,
                planVersionId: null,
                billingOptionId: null,
                authorizationWindowDeadlineVersion: deadline?.version,
                authorizationWindowEndsAt: new Date(
                    now.getTime() + (deadline?.values['10'].cardHours ?? 0) * 3_600_000
                )
            });
            const all = await rows(tx, offer.userId);
            expect(all).toHaveLength(3);
            const terms = await agreementModel.findVersionWithLines({
                tx,
                versionId: offer.versionId
            });
            for (const line of terms?.lines ?? []) {
                const child = all.find((row) => row.vertical === line.vertical);
                expect(child).toMatchObject({
                    class: 'PRINCIPAL',
                    paymentMethod: 'AGREEMENT',
                    status: 'PENDING_AUTHORIZATION',
                    payerSubscriptionId: result.payer.id,
                    planVersionId: line.planVersionId,
                    billingOptionId: null,
                    succeedsId: null,
                    authorizationWindowEndsAt: null,
                    authorizationWindowDeadlineVersion: null
                });
                expect(
                    await tx
                        .select()
                        .from(idempotencyKeys)
                        .where(eq(idempotencyKeys.subjectId, child?.id ?? ''))
                ).toEqual([]);
                expect(
                    await tx
                        .select()
                        .from(providerLinks)
                        .where(eq(providerLinks.subscriptionId, child?.id ?? ''))
                ).toEqual([]);
            }
            expect(
                await tx
                    .select()
                    .from(idempotencyKeys)
                    .where(eq(idempotencyKeys.subjectId, result.payer.id))
            ).toMatchObject([
                { key: result.idempotencyKey, operation: 'PREAPPROVAL_CREATE', completedAt: null }
            ]);
        });
    });

    it('reuses a completed checkout, recreates a refusal on the same payer and never replaces inline', async () => {
        await withServiceTestTransaction(async (tx) => {
            const offer = await offered(tx);
            const input = request(offer, tx);
            const first = await claimAgreementAuthorization(input);
            await expect(claimAgreementAuthorization(input)).rejects.toMatchObject({
                reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS'
            });
            await tx
                .update(idempotencyKeys)
                .set({
                    completedAt: now,
                    result: {
                        applied: true,
                        authorizationId: 'test-authorization',
                        checkoutUrl: 'https://example.test/checkout'
                    }
                })
                .where(eq(idempotencyKeys.key, first.idempotencyKey));
            expect(
                await claimAgreementAuthorization({ ...input, payerEmail: undefined })
            ).toMatchObject({
                decision: 'REUSED',
                idempotencyKey: first.idempotencyKey,
                payer: { id: first.payer.id }
            });
            await expect(
                claimAgreementAuthorization({ ...input, payerEmail: 'Other@example.test' })
            ).rejects.toMatchObject({ reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS' });
            await tx
                .update(idempotencyKeys)
                .set({ result: { outcome: 'REJECTED_BY_PROVIDER', code: 'REJECTED' } })
                .where(eq(idempotencyKeys.key, first.idempotencyKey));
            await expect(
                claimAgreementAuthorization({ ...input, payerEmail: undefined })
            ).rejects.toMatchObject({ reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS' });
            const recreated = await claimAgreementAuthorization({
                ...input,
                payerEmail: 'Corrected@example.test'
            });
            expect(recreated).toMatchObject({
                decision: 'RECREATED',
                payer: { id: first.payer.id, declaredPayerEmail: 'Corrected@example.test' }
            });
            expect(recreated.idempotencyKey).not.toBe(first.idempotencyKey);
            const persisted = await rows(tx, offer.userId);
            expect(persisted).toHaveLength(2);
            expect(persisted.find(({ id }) => id === first.payer.id)).toMatchObject({
                declaredPayerEmail: 'Corrected@example.test'
            });
        });
    });

    it('AC-3.6 hides lifecycle and method from another customer', async () => {
        await withServiceTestTransaction(async (tx) => {
            const offer = await offered(tx, { paymentMethod: 'MANUAL' });
            await expect(
                claimAgreementAuthorization({
                    ...request(offer, tx),
                    actorUserId: crypto.randomUUID()
                })
            ).rejects.toMatchObject({ code: 'NOT_FOUND' });
            expect(await rows(tx, offer.userId)).toEqual([]);
        });
    });

    it('AC-3.4 returns the offered version id, including null after withdrawal', async () => {
        await withServiceTestTransaction(async (tx) => {
            const offer = await offered(tx);
            await expect(
                claimAgreementAuthorization({
                    ...request(offer, tx),
                    versionId: crypto.randomUUID()
                })
            ).rejects.toMatchObject({
                reason: 'AGREEMENT_VERSION_NOT_OFFERED',
                details: { offeredVersionId: offer.versionId }
            });
            await agreementModel.transitionVersion({
                tx,
                versionId: offer.versionId,
                from: 'OFFERED',
                to: 'WITHDRAWN',
                now
            });
            await expect(claimAgreementAuthorization(request(offer, tx))).rejects.toMatchObject({
                reason: 'AGREEMENT_VERSION_NOT_OFFERED',
                details: { offeredVersionId: null }
            });
            expect(await rows(tx, offer.userId)).toEqual([]);
        });
    });

    it.each([
        'ENDED',
        'WITHDRAWN'
    ] as const)('AC-3.8 refuses %s without writing', async (status) => {
        await withServiceTestTransaction(async (tx) => {
            const offer = await offered(tx);
            await tx
                .update(agreements)
                .set({ status, endReason: 'WITHDRAWN', endedAt: now })
                .where(eq(agreements.id, offer.agreementId));
            await expect(claimAgreementAuthorization(request(offer, tx))).rejects.toMatchObject({
                reason: 'AGREEMENT_NOT_LIVE'
            });
            expect(await rows(tx, offer.userId)).toEqual([]);
        });
    });

    it('refuses MANUAL before writing', async () => {
        await withServiceTestTransaction(async (tx) => {
            const offer = await offered(tx, { paymentMethod: 'MANUAL' });
            await expect(claimAgreementAuthorization(request(offer, tx))).rejects.toMatchObject({
                reason: 'AGREEMENT_NOT_CARD'
            });
            expect(await rows(tx, offer.userId)).toEqual([]);
        });
    });

    it('AC-3.9 refuses a previous agreement even without overlapping verticals', async () => {
        await withServiceTestTransaction(async (tx) => {
            const previous = await seedAgreement({
                tx,
                state: 'CANCEL_SCHEDULED',
                lines: [{ vertical: 'partner' }]
            });
            const offer = await offered(tx, { userId: previous.userId });
            const before = await rows(tx, offer.userId);
            await expect(claimAgreementAuthorization(request(offer, tx))).rejects.toMatchObject({
                reason: 'AGREEMENT_PREVIOUS_NOT_ENDED',
                details: { previousAgreementId: previous.agreementId }
            });
            expect(await rows(tx, offer.userId)).toEqual(before);
        });
    });

    it.each([
        'cap',
        'vip'
    ] as const)('AC-3.12 revalidates changed %s and writes nothing', async (kind) => {
        await withServiceTestTransaction(async (tx) => {
            const offer = await offered(tx, {
                verticals: kind === 'vip' ? ['tourist'] : ['venue']
            });
            if (kind === 'cap') await capAt(tx, offer.userId, 49_999);
            else
                await ordinary(tx, {
                    userId: offer.userId,
                    vertical: 'accommodation',
                    inheritsTouristVip: true
                });
            const before = await rows(tx, offer.userId);
            await expect(claimAgreementAuthorization(request(offer, tx))).rejects.toMatchObject({
                code: 'VALIDATION_ERROR',
                reason:
                    kind === 'cap'
                        ? 'AGREEMENT_AMOUNT_OUT_OF_RANGE'
                        : 'AGREEMENT_TOURIST_VIP_REDUNDANT'
            });
            expect(await rows(tx, offer.userId)).toEqual(before);
        });
    });

    it('AC-9.4 refuses a permanent grant in a line vertical', async () => {
        await withServiceTestTransaction(async (tx) => {
            const offer = await offered(tx);
            await seedPermanentGrant(tx, {
                beneficiaryUserId: offer.userId,
                grantedBy: offer.userId,
                anchors: [{ vertical: 'venue' }]
            });
            await expect(claimAgreementAuthorization(request(offer, tx))).rejects.toMatchObject({
                reason: 'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT'
            });
            expect(await rows(tx, offer.userId)).toEqual([]);
        });
    });

    it('requires confirmation of every declined attempt from the pre-pass', async () => {
        await withServiceTestTransaction(async (tx) => {
            const offer = await offered(tx);
            const declined = await ordinary(tx, {
                userId: offer.userId,
                vertical: 'venue',
                status: 'CHARGE_DECLINED'
            });
            await expect(claimAgreementAuthorization(request(offer, tx))).rejects.toMatchObject({
                reason: 'PREVIOUS_ATTEMPT_CLOSING'
            });
            expect(await rows(tx, offer.userId)).toHaveLength(1);
            expect(
                await claimAgreementAuthorization({
                    ...request(offer, tx),
                    confirmedDeclinedIds: [declined.subscriptionId]
                })
            ).toMatchObject({ decision: 'CREATED' });
        });
    });

    it('rolls back payer, first child and key when the second child insert fails', async () => {
        const db = getServiceTestDb();
        const offer = await db.transaction((tx) =>
            offered(tx, { verticals: ['venue', 'partner'] })
        );
        const real = agreementModel.findVersionWithLines.bind(agreementModel);
        vi.spyOn(agreementModel, 'findVersionWithLines').mockImplementation(async (input) => {
            const terms = await real(input);
            // The checker sees valid terms; the insert read gets an invalid second FK.
            if (terms && input.versionId === offer.versionId && reads++ > 0)
                return {
                    ...terms,
                    lines: terms.lines.map((line, index) =>
                        index === 1 ? { ...line, planVersionId: crypto.randomUUID() } : line
                    )
                };
            return terms;
        });
        let reads = 0;
        await expect(claimAgreementAuthorization(request(offer))).rejects.toThrow();
        expect(await rows(db, offer.userId)).toEqual([]);
    });

    it('two simultaneous claims leave exactly one payer and one set of children', async () => {
        const db = getServiceTestDb();
        const offer = await db.transaction((tx) =>
            offered(tx, { verticals: ['venue', 'partner'] })
        );
        const results = await Promise.allSettled([
            claimAgreementAuthorization(request(offer)),
            claimAgreementAuthorization(request(offer))
        ]);
        expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
        expect(results.find(({ status }) => status === 'rejected')).toMatchObject({
            reason: { reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS' }
        });
        expect(await rows(db, offer.userId)).toHaveLength(3);
    });

    it('maps only named unique constraints and preserves unknown failures', () => {
        for (const [constraint, reason] of [
            ['uq_subscription_commitment_origin', 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION'],
            ['uq_subscription_live_payer_per_version', 'PREVIOUS_ATTEMPT_IN_PROGRESS']
        ]) {
            try {
                mapAgreementAuthorizationWriteError({ cause: { code: '23505', constraint } });
            } catch (error) {
                expect(error).toMatchObject({ reason });
            }
        }
        const error = new Error('unknown failure');
        expect(() => mapAgreementAuthorizationWriteError(error)).toThrow(error);
    });
});
