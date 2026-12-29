import {
    addons,
    addonVersions,
    agreementModel,
    agreementVersionLines,
    agreementVersions,
    type DrizzleClient,
    eq,
    idempotencyKeys,
    privatePlanComplements,
    providerLinks,
    sql,
    subscriptions
} from '@repo/db';
import { AgreementsMineResponseSchema } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { claimAgreementAuthorization } from '../../../src/services/billing/agreement/claim-agreement-authorization';
import { readOwnAgreements } from '../../../src/services/billing/agreement/read-own-agreements.service';
import { agreementFixtureNow as now, seedAgreement } from './agreement-fixtures';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers';
import { offered, ordinary } from './support/agreement-dry-run-fixtures';

afterAll(closeServiceTestPool);
afterEach(() => vi.restoreAllMocks());

async function read(tx: DrizzleClient, userId: string) {
    const response = await readOwnAgreements({ tx, userId, now });
    expect(AgreementsMineResponseSchema.parse(response)).toEqual(response);
    return response.agreements;
}

describe('own agreements', () => {
    it('AC-3.11 lists ACTIVE first and refuses the OFFERED until the old agreement ends', async () => {
        await withServiceTestTransaction(async (tx) => {
            const active = await seedAgreement({
                tx,
                state: 'CANCEL_SCHEDULED',
                lines: [{ vertical: 'partner' }]
            });
            const offer = await offered(tx, { userId: active.userId });
            const entries = await read(tx, active.userId);
            expect(entries.map(({ agreementId }) => agreementId)).toEqual([
                active.agreementId,
                offer.agreementId
            ]);
            expect(entries[0]).toMatchObject({
                status: 'ACTIVE',
                authorize: null,
                payer: {
                    status: 'CANCEL_SCHEDULED',
                    serviceEndsAt: new Date(now.getTime() + 86_400_000).toISOString()
                }
            });
            expect(entries[1]).toMatchObject({
                status: 'OFFERED',
                payer: null,
                pendingVersion: null,
                authorize: {
                    allowed: false,
                    reason: 'AGREEMENT_PREVIOUS_NOT_ENDED',
                    previousAgreementId: active.agreementId,
                    availableAfter: new Date(now.getTime() + 86_400_000).toISOString()
                }
            });
            await tx
                .update(subscriptions)
                .set({ status: 'CANCELLED', serviceEndsAt: null })
                .where(eq(subscriptions.userId, active.userId));
            await agreementModel.transitionAgreement({
                tx,
                agreementId: active.agreementId,
                from: 'ACTIVE',
                to: 'ENDED',
                endReason: 'STAFF_CANCELLED',
                now
            });
            const after = await read(tx, active.userId);
            expect(after).toHaveLength(1);
            expect(after[0]).toMatchObject({
                agreementId: offer.agreementId,
                authorize: { allowed: true }
            });
        });
    });

    it('AC-3.15 ignores historical declined attempts even when they retain provider links', async () => {
        await withServiceTestTransaction(async (tx) => {
            const offer = await offered(tx);
            const declined = await ordinary(tx, {
                userId: offer.userId,
                vertical: 'venue',
                status: 'CHARGE_DECLINED'
            });
            await tx.insert(providerLinks).values({
                subscriptionId: declined.subscriptionId,
                provider: 'MERCADO_PAGO',
                providerId: `cancelled-${declined.subscriptionId}`
            });
            expect((await read(tx, offer.userId))[0]?.authorize).toEqual({ allowed: true });
        });
    });

    it('AC-3.16 keeps the charged ACTIVE version separate from an APPLYING decrease', async () => {
        await withServiceTestTransaction(async (tx) => {
            const active = await seedAgreement({ tx, amountMinor: 50_000 });
            expect((await read(tx, active.userId))[0]?.pendingVersion).toBeNull();
            const [original] = await tx
                .select()
                .from(agreementVersions)
                .where(eq(agreementVersions.id, active.versionId));
            if (!original) throw new Error('Missing original version');
            await tx.insert(agreementVersions).values({
                ...original,
                id: crypto.randomUUID(),
                versionNumber: 2,
                status: 'APPLYING',
                changeKind: 'DECREASE',
                amountMinor: 25_000,
                activatedAt: null
            });
            const [entry] = await read(tx, active.userId);
            expect(entry?.version).toMatchObject({
                versionId: active.versionId,
                amountMinor: 50_000
            });
            expect(entry?.pendingVersion).toEqual({ amountMinor: 25_000, status: 'APPLYING' });
            expect(entry?.authorize).toBeNull();
        });
    });

    it('AC-14.9 reads named complements with quantities and ordered free items', async () => {
        await withServiceTestTransaction(async (tx) => {
            const active = await seedAgreement({ tx });
            const [line] = await tx
                .select()
                .from(agreementVersionLines)
                .where(eq(agreementVersionLines.agreementVersionId, active.versionId));
            if (!line) throw new Error('Missing line');
            const addonId = crypto.randomUUID();
            const addonVersionId = crypto.randomUUID();
            const slug = `photos-${addonId}`;
            await tx.insert(addons).values({ id: addonId, slug, name: 'Professional photos' });
            await tx.insert(addonVersions).values({
                id: addonVersionId,
                addonId,
                validity: 'WHILE_SUBSCRIPTION_ALIVE',
                scopeType: 'VERTICAL_SUBSCRIPTION'
            });
            await tx
                .insert(privatePlanComplements)
                .values({ planVersionId: line.planVersionId, addonVersionId, quantity: 3 });
            const [entry] = await read(tx, active.userId);
            expect(entry?.version.lines[0]?.complements).toEqual([
                { slug, name: 'Professional photos', quantity: 3 }
            ]);
            expect(entry?.version.items).toEqual(['Integration benefit']);
        });
    });

    it('masks the email, reads the newest rejection and computes checkout expiry', async () => {
        await withServiceTestTransaction(async (tx) => {
            const offer = await offered(tx);
            const claim = await claimAgreementAuthorization({
                ...offer,
                actorUserId: offer.userId,
                payerEmail: 'Joanna@gmail.com',
                confirmedDeclinedIds: [],
                now,
                tx
            });
            await tx
                .update(idempotencyKeys)
                .set({
                    completedAt: now,
                    result: {
                        applied: true,
                        authorizationId: 'authorization',
                        checkoutUrl: 'https://example.test/checkout'
                    }
                })
                .where(eq(idempotencyKeys.key, claim.idempotencyKey));
            const [checkout] = await read(tx, offer.userId);
            expect(checkout?.payer).toMatchObject({
                declaredPayerEmailMasked: 'J***@g***.com',
                checkoutPending: true,
                rejectionCause: null
            });
            expect(JSON.stringify(checkout)).not.toContain('Joanna');
            expect(
                (
                    await readOwnAgreements({
                        tx,
                        userId: offer.userId,
                        now: claim.payer.authorizationWindowEndsAt ?? now
                    })
                ).agreements[0]?.payer?.checkoutPending
            ).toBe(false);
            await tx.insert(idempotencyKeys).values({
                key: crypto.randomUUID(),
                subjectId: claim.payer.id,
                operation: 'PREAPPROVAL_CREATE',
                createdAt: new Date(now.getTime() + 1),
                completedAt: new Date(now.getTime() + 1),
                result: {
                    outcome: 'REJECTED_BY_PROVIDER',
                    code: 'REJECTED',
                    refusal: 'PAYER_EMAIL_NOT_ACCEPTED'
                }
            });
            expect((await read(tx, offer.userId))[0]?.payer).toMatchObject({
                checkoutPending: false,
                rejectionCause: 'PAYER_EMAIL_NOT_ACCEPTED'
            });
        });
    });

    it('excludes foreign and ended agreements and active agreements without a live payer', async () => {
        await withServiceTestTransaction(async (tx) => {
            const closed = await seedAgreement({ tx, state: 'CANCELLED' });
            await seedAgreement({ tx, state: 'ABANDONED', userId: closed.userId });
            await offered(tx);
            expect(await read(tx, closed.userId)).toEqual([]);
            const active = await seedAgreement({ tx, userId: closed.userId });
            await tx
                .update(subscriptions)
                .set({ status: 'CANCELLED' })
                .where(eq(subscriptions.id, active.payerId));
            expect(await read(tx, closed.userId)).toEqual([]);
        });
    });

    it('MANUAL has no authorization, masked email, rejection, pending version or installment yet', async () => {
        await withServiceTestTransaction(async (tx) => {
            const manual = await seedAgreement({ tx, paymentMethod: 'MANUAL', state: 'PENDING' });
            const [entry] = await read(tx, manual.userId);
            expect(entry).toMatchObject({
                authorize: null,
                pendingVersion: null,
                openInstallment: null,
                howToPay: null,
                payer: {
                    declaredPayerEmailMasked: null,
                    rejectionCause: null,
                    checkoutPending: false
                }
            });
        });
    });

    it('returns only schema-admitted blocker fields', async () => {
        await withServiceTestTransaction(async (tx) => {
            const offer = await offered(tx);
            await ordinary(tx, { userId: offer.userId, vertical: 'venue' });
            expect((await read(tx, offer.userId))[0]?.authorize).toEqual({
                allowed: false,
                reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
                blockingVerticals: ['venue']
            });
        });
    });

    it('takes no locks or writes and keeps the query count constant as lines grow', async () => {
        await withServiceTestTransaction(async (tx) => {
            const one = await offered(tx);
            const many = await offered(tx, { verticals: ['venue', 'partner', 'experience'] });
            await tx.transaction(async (readOnly) => {
                await readOnly.execute(sql`SET TRANSACTION READ ONLY`);
                const spy = vi.spyOn(readOnly, 'select');
                expect(await read(readOnly as unknown as DrizzleClient, one.userId)).toHaveLength(
                    1
                );
                const count = spy.mock.calls.length;
                expect(count).toBeGreaterThan(0);
                spy.mockClear();
                const [entry] = await read(readOnly as unknown as DrizzleClient, many.userId);
                expect(entry?.version.lines).toHaveLength(3);
                expect(spy.mock.calls.length).toBe(count);
                spy.mockRestore();
            });
        });
    });
});
