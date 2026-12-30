import { createHash, randomBytes } from 'node:crypto';
import {
    agreementLinks,
    eq,
    getDb,
    manualPayments,
    platformSettings,
    subscriptions,
    users
} from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { registerManualPayment } from '@repo/service-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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
    await getDb()
        .delete(platformSettings)
        .where(eq(platformSettings.key, 'billing.manualPaymentInstructions'));
});
afterAll(async () => {
    injectClock({ clock: systemClock });
    vi.unstubAllEnvs();
    await testDb.teardown();
});

async function fixture() {
    const db = getDb();
    const offer = await db.transaction((tx) => offered(tx, { paymentMethod: 'MANUAL' }));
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
