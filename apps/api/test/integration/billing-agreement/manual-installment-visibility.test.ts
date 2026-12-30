import { createHash, randomBytes } from 'node:crypto';
import {
    agreementLinks,
    agreements,
    agreementVersionLines,
    agreementVersions,
    eq,
    getDb,
    manualPaymentModel,
    manualPayments,
    platformSettings,
    subscriptions,
    users
} from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { registerManualPayment } from '@repo/service-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildManualReceiptSnapshot } from '../../../../../packages/service-core/src/services/billing/payment/receipt-snapshot';
import { offered } from '../../../../../packages/service-core/test/integration/services/support/agreement-dry-run-fixtures';
import { outboxBeforeCancelNotice } from '../../../../../packages/service-core/test/integration/services/support/outbox-before-cancel-notice';
import { noTouristVip } from '../../../../../packages/service-core/test/integration/services/support/tourist-vip';
import { initApp } from '../../../src/app';
import { resetRateLimitStore } from '../../../src/middlewares/rate-limit';
import { readOwnManualInstallments } from '../../../src/routes/billing-subscription/read-own-manual-installments';
import { injectClock, systemClock } from '../../../src/utils/clock';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';

const now = new Date('2027-02-01T03:00:00Z');
const dueAt = new Date('2027-02-11T03:00:00Z');
const base = '/api/v1/protected/billing/agreements';
const publicBase = '/api/v1/public/billing/agreement-links';
let app: ReturnType<typeof initApp>;

beforeAll(async () => {
    vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
    await testDb.setup();
    validateApiEnv();
    app = initApp();
    injectClock({ clock: { now: () => new Date(now) } });
});
beforeEach(() => resetRateLimitStore());
afterEach(async () => {
    vi.restoreAllMocks();
    await getDb()
        .delete(platformSettings)
        .where(eq(platformSettings.key, 'billing.manualPaymentInstructions'));
});
afterAll(async () => {
    injectClock({ clock: systemClock });
    vi.unstubAllEnvs();
    await testDb.teardown();
});

async function fixture(userId?: string) {
    const db = getDb();
    const offer = await db.transaction((tx) => offered(tx, { paymentMethod: 'MANUAL', userId }));
    const [payer] = await db
        .insert(subscriptions)
        .values({
            userId: offer.userId,
            class: 'ACUERDO',
            paymentMethod: 'MANUAL',
            status: 'PENDING_AUTHORIZATION',
            agreementVersionId: offer.versionId,
            authorizationWindowEndsAt: dueAt,
            authorizationWindowDeadlineVersion: 1
        })
        .returning();
    if (!payer) throw new Error('Missing fixture payer');
    await db
        .insert(manualPayments)
        .values({ subscriptionId: payer.id, periodStart: now, status: 'AWAITING' });
    const token = randomBytes(32).toString('base64url');
    const [link] = await db
        .insert(agreementLinks)
        .values({
            tokenHash: createHash('sha256').update(token).digest('hex'),
            customerUserId: offer.userId,
            agreementVersionId: offer.versionId,
            expiresAt: dueAt,
            locale: 'es',
            createdBy: offer.userId
        })
        .returning();
    if (!link) throw new Error('Missing fixture link');
    return { ...offer, payer, link, token, db };
}

async function call(path: string, body?: object, userId?: string) {
    const response = await app.request(path, {
        method: body ? 'POST' : 'GET',
        headers: {
            'content-type': 'application/json',
            'user-agent': 'vitest',
            ...(userId
                ? {
                      'x-mock-actor-id': userId,
                      'x-mock-actor-role': 'USER',
                      'x-mock-actor-permissions': JSON.stringify([PermissionEnum.BILLING_VIEW_OWN])
                  }
                : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {})
    });
    return { status: response.status, json: await response.json() };
}

describe('manual agreement installment visibility', () => {
    it('M1 prices an old installment like the registration snapshot after a decrease', async () => {
        const f = await fixture();
        const periodStart = new Date('2025-02-01T03:00:00Z');
        const decreasedAt = new Date('2025-02-05T03:00:00Z');
        await f.db
            .update(manualPayments)
            .set({ periodStart })
            .where(eq(manualPayments.subscriptionId, f.payer.id));
        await f.db
            .update(agreements)
            .set({ status: 'ACTIVE' })
            .where(eq(agreements.id, f.agreementId));
        await f.db
            .update(agreementVersions)
            .set({
                status: 'SUPERSEDED',
                activatedAt: periodStart,
                closedAt: decreasedAt
            })
            .where(eq(agreementVersions.id, f.versionId));
        const [decrease] = await f.db
            .insert(agreementVersions)
            .values({
                agreementId: f.agreementId,
                versionNumber: 2,
                paymentMethod: 'MANUAL',
                amountMinor: 30_000,
                cycle: 'monthly',
                changeKind: 'DECREASE',
                status: 'ACTIVE',
                activatedAt: decreasedAt,
                createdBy: f.userId
            })
            .returning();
        if (!decrease) throw new Error('Missing decrease');
        const lines = await f.db
            .select()
            .from(agreementVersionLines)
            .where(eq(agreementVersionLines.agreementVersionId, f.versionId));
        await f.db.insert(agreementVersionLines).values(
            lines.map(({ vertical, planVersionId }) => ({
                agreementVersionId: decrease.id,
                vertical,
                planVersionId
            }))
        );
        const [payer] = await f.db
            .update(subscriptions)
            .set({
                status: 'GRACE_PERIOD',
                graceStartedAt: periodStart,
                graceEndsAt: dueAt,
                agreementVersionId: decrease.id
            })
            .where(eq(subscriptions.id, f.payer.id))
            .returning();
        if (!payer) throw new Error('Missing payer');
        const snapshot = await buildManualReceiptSnapshot({
            tx: f.db,
            subscription: payer,
            priceAt: periodStart,
            periodStart
        });
        expect(snapshot?.amounts?.totalMinor).toBe(50_000);
        const mine = await call(`${base}/mine`, undefined, f.userId);
        expect(mine.status).toBe(200);
        expect(mine.json.data.agreements[0].version.amountMinor).toBe(30_000);
        expect(mine.json.data.agreements[0].openInstallment.amountMinor).toBe(
            snapshot?.amounts?.totalMinor
        );
    });

    it('M2 keeps both cards when an ACTIVE payer has an awaiting installment without a deadline', async () => {
        const anomalous = await fixture();
        await anomalous.db
            .update(agreements)
            .set({ status: 'ACTIVE' })
            .where(eq(agreements.id, anomalous.agreementId));
        await anomalous.db
            .update(agreementVersions)
            .set({ status: 'ACTIVE', activatedAt: now })
            .where(eq(agreementVersions.id, anomalous.versionId));
        await anomalous.db
            .update(subscriptions)
            .set({ status: 'ACTIVE', graceEndsAt: null })
            .where(eq(subscriptions.id, anomalous.payer.id));
        const healthy = await fixture(anomalous.userId);
        await healthy.db.insert(platformSettings).values({
            key: 'billing.manualPaymentInstructions',
            value: { text: 'Transfer instructions' },
            updatedBy: healthy.userId
        });
        const warn = vi.spyOn(console, 'warn');
        const mine = await call(`${base}/mine`, undefined, healthy.userId);
        expect(mine.status).toBe(200);
        const warnings = JSON.stringify(warn.mock.calls);
        expect(warnings).toContain('Open agreement installment has no payment deadline');
        expect(warnings).toContain(anomalous.payer.id);
        for (const privateValue of [anomalous.userId, anomalous.token, 'Costa Group'])
            expect(warnings).not.toContain(privateValue);
        expect(mine.json.data.agreements).toHaveLength(2);
        expect(mine.json.data.agreements).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    agreementId: anomalous.agreementId,
                    openInstallment: null,
                    howToPay: null
                }),
                expect.objectContaining({
                    agreementId: healthy.agreementId,
                    howToPay: 'Transfer instructions',
                    openInstallment: {
                        amountMinor: 50_000,
                        periodStart: now.toISOString(),
                        dueAt: dueAt.toISOString(),
                        lastPayableDay: '2027-02-10',
                        first: true
                    }
                })
            ])
        );
    });

    it.each([
        'ACTIVATED',
        'VERSION_CLOSED'
    ] as const)('M3 returns 410 when %s closes the installment between link reads', async (reason) => {
        const f = await fixture();
        const find = manualPaymentModel.findAwaitingInstallment.bind(manualPaymentModel);
        const read = vi
            .spyOn(manualPaymentModel, 'findAwaitingInstallment')
            .mockImplementationOnce(async (input) => {
                await f.db
                    .update(agreementLinks)
                    .set({ revokedAt: now, revokeReason: reason })
                    .where(eq(agreementLinks.id, f.link.id));
                await f.db
                    .update(manualPayments)
                    .set(
                        reason === 'ACTIVATED'
                            ? { status: 'REGISTERED', registeredAt: now, registeredBy: f.userId }
                            : { status: 'DECLARED_UNPAID' }
                    )
                    .where(eq(manualPayments.subscriptionId, f.payer.id));
                return find(input);
            });
        const result = await call(`${publicBase}/resolve`, { token: f.token });
        expect(read).toHaveBeenCalledOnce();
        expect(result.status).toBe(410);
        expect(result.json.error.details.cause).toBe(
            reason === 'ACTIVATED' ? 'USED' : 'VERSION_CLOSED'
        );
        expect(result.json.data).toBeUndefined();
        expect(JSON.stringify(result.json)).not.toContain('Costa Group');
    });

    it('AC-12.13/54 resolves the manual payment deadline and literal instructions independently of mine', async () => {
        const f = await fixture();
        const text = 'Transfer\n<b>Payment reference</b>';
        await f.db.insert(platformSettings).values({
            key: 'billing.manualPaymentInstructions',
            value: { text },
            updatedBy: f.userId
        });
        const result = await call(`${publicBase}/resolve`, { token: f.token });
        expect(result.status).toBe(200);
        expect(result.json.data).toMatchObject({
            state: 'MANUAL_PAYMENT_DUE',
            dueAt: dueAt.toISOString(),
            lastPayableDay: '2027-02-10',
            howToPay: text
        });
    });
    it('AC-12.13/14/54 exposes the first installment and literal instructions without consuming the link', async () => {
        const f = await fixture();
        const text = 'Transfer\n<b>Use your reference</b>';
        await f.db.insert(platformSettings).values({
            key: 'billing.manualPaymentInstructions',
            value: { text },
            updatedBy: f.userId
        });
        const mine = await call(`${base}/mine`, undefined, f.userId);
        expect(mine.status).toBe(200);
        expect(mine.json.data.agreements[0]).toMatchObject({
            authorize: null,
            howToPay: text,
            openInstallment: {
                amountMinor: 50_000,
                periodStart: now.toISOString(),
                dueAt: dueAt.toISOString(),
                lastPayableDay: '2027-02-10',
                first: true
            }
        });
        for (let visit = 0; visit < 2; visit++) {
            const resolved = await call(`${publicBase}/resolve`, { token: f.token });
            expect(resolved.status).toBe(200);
            expect(resolved.json.data).toMatchObject({
                state: 'MANUAL_PAYMENT_DUE',
                customerTradeName: 'Costa Group',
                amountMinor: 50_000,
                cycle: 'monthly',
                items: ['Photo session'],
                dueAt: dueAt.toISOString(),
                lastPayableDay: '2027-02-10',
                howToPay: text
            });
            expect(resolved.json.data.lines).toHaveLength(1);
            for (const id of [f.token, f.payer.id, f.link.id, f.versionId])
                expect(JSON.stringify(resolved.json)).not.toContain(id);
        }
        expect(
            await f.db.select().from(agreementLinks).where(eq(agreementLinks.id, f.link.id))
        ).toEqual([f.link]);
        expect(await readOwnManualInstallments(f.userId)).toEqual([]);
    });

    it.each([
        null,
        '   '
    ])('AC-12.54 returns null for unset or blank instructions (%s)', async (text) => {
        const f = await fixture();
        if (text !== null)
            await f.db.insert(platformSettings).values({
                key: 'billing.manualPaymentInstructions',
                value: { text },
                updatedBy: f.userId
            });
        expect(
            (await call(`${base}/mine`, undefined, f.userId)).json.data.agreements[0].howToPay
        ).toBeNull();
        expect(
            (await call(`${publicBase}/resolve`, { token: f.token })).json.data.howToPay
        ).toBeNull();
    });

    it('AC-12.14 reads a recurring installment from its grace deadline', async () => {
        const f = await fixture();
        await f.db
            .update(subscriptions)
            .set({ status: 'GRACE_PERIOD', graceStartedAt: now, graceEndsAt: dueAt })
            .where(eq(subscriptions.id, f.payer.id));
        const mine = await call(`${base}/mine`, undefined, f.userId);
        expect(mine.status).toBe(200);
        expect(mine.json.data.agreements[0].openInstallment).toMatchObject({
            first: false,
            dueAt: dueAt.toISOString(),
            lastPayableDay: '2027-02-10'
        });
        expect(await readOwnManualInstallments(f.userId)).toEqual([]);
    });

    it('AC-12.14/4.14 keeps a lapsed offer with no payer or instructions and expires its link', async () => {
        const f = await fixture();
        await f.db.insert(platformSettings).values({
            key: 'billing.manualPaymentInstructions',
            value: { text: 'Transfer instructions' },
            updatedBy: f.userId
        });
        await f.db
            .update(subscriptions)
            .set({ status: 'CANCELLED' })
            .where(eq(subscriptions.id, f.payer.id));
        const mine = await call(`${base}/mine`, undefined, f.userId);
        expect(mine.status).toBe(200);
        expect(mine.json.data.agreements).toHaveLength(1);
        expect(mine.json.data.agreements[0]).toMatchObject({
            payer: null,
            openInstallment: null,
            howToPay: null
        });
        const resolved = await call(`${publicBase}/resolve`, { token: f.token });
        expect(resolved.status).toBe(410);
        expect(JSON.stringify(resolved.json)).toContain('EXPIRED');
        expect(resolved.json.data).toBeUndefined();
    });

    it('AC-12.15 returns no terms after activation revokes a paid offer link', async () => {
        const f = await fixture();
        const [installment] = await f.db
            .select()
            .from(manualPayments)
            .where(eq(manualPayments.subscriptionId, f.payer.id));
        if (!installment) throw new Error('Missing installment');
        const staffId = crypto.randomUUID();
        await f.db
            .insert(users)
            .values({ id: staffId, slug: staffId, email: `${staffId}@example.test` });
        await registerManualPayment(
            {
                actor: {
                    id: staffId,
                    roles: [RoleEnum.ADMIN],
                    permissions: Object.values(PermissionEnum)
                },
                subscriptionId: f.payer.id,
                manualPaymentId: installment.id
            },
            {
                clock: { now: () => now },
                agreementActivation: {
                    provider: new FakePaymentProvider({
                        clock: { now: () => now },
                        idNamespace: f.payer.id
                    }),
                    beforeCancelNotice: outboxBeforeCancelNotice(),
                    touristVipInheritance: noTouristVip
                }
            }
        );
        const mine = await call(`${base}/mine`, undefined, f.userId);
        expect(mine.status).toBe(200);
        expect(mine.json.data.agreements[0]).toMatchObject({
            openInstallment: null,
            howToPay: null
        });
        const result = await call(`${publicBase}/resolve`, { token: f.token });
        expect(result.status).toBe(410);
        expect(result.json.data).toBeUndefined();
        expect(JSON.stringify(result.json)).not.toContain('Costa Group');
    });

    it('AC-12.16 refuses both authorization paths without changing subscriptions, installments or links', async () => {
        const f = await fixture();
        const snapshot = async () => ({
            payers: await f.db
                .select()
                .from(subscriptions)
                .where(eq(subscriptions.userId, f.userId)),
            payments: await f.db
                .select()
                .from(manualPayments)
                .where(eq(manualPayments.subscriptionId, f.payer.id)),
            links: await f.db.select().from(agreementLinks).where(eq(agreementLinks.id, f.link.id))
        });
        const before = await snapshot();
        for (const result of [
            await call(`${base}/${f.agreementId}/authorize`, { versionId: f.versionId }, f.userId),
            await call(`${publicBase}/authorize`, { token: f.token })
        ]) {
            expect(result.status).toBe(409);
            expect(result.json.error.reason).toBe('AGREEMENT_NOT_CARD');
        }
        expect(await snapshot()).toEqual(before);
    });
});
