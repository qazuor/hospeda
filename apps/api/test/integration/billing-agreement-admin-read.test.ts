import {
    agreementAdjustmentRequests,
    agreementLinks,
    agreementResponseStates,
    agreements,
    agreementVersionLines,
    agreementVersions,
    eq,
    getDb,
    manualPaymentModel,
    partners,
    permanentGrants,
    permanentGrantVerticals,
    planVersions,
    platformSettings,
    subscriptions,
    users
} from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { AGREEMENT_DEFAULTS, PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openReconciliationMark } from '../../../../packages/service-core/src/services/billing/reconciliation/open-reconciliation-mark.service';
import { seedAgreement } from '../../../../packages/service-core/test/integration/services/agreement-fixtures';
import { initApp } from '../../src/app';
import { validateApiEnv } from '../../src/utils/env';
import { testDb } from '../e2e/setup/test-database';

const route = '/api/v1/admin/billing/agreements';
const clock = { now: () => new Date('2027-03-20T12:00:00.000Z') };
const app = initApp({
    clock,
    paymentProvider: new FakePaymentProvider({ clock, idNamespace: crypto.randomUUID() })
});
const actorId = crypto.randomUUID();
function headers(allowed = true) {
    return {
        'user-agent': 'vitest',
        'x-mock-actor-id': actorId,
        'x-mock-actor-role': 'ADMIN',
        'x-mock-actor-permissions': JSON.stringify([
            PermissionEnum.ACCESS_API_ADMIN,
            ...(allowed ? [PermissionEnum.BILLING_MANAGE_AGREEMENTS] : [])
        ])
    };
}
async function read(path: string, allowed = true) {
    const response = await app.request(`${route}${path}`, { headers: headers(allowed) });
    return { response, body: await response.json() };
}
beforeAll(async () => {
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    await testDb.setup();
    validateApiEnv();
});
afterAll(async () => {
    await testDb.clean();
    await testDb.teardown();
});

describe('admin agreement reads', () => {
    it('returns bounded response history belonging only to the requested agreement', async () => {
        const db = getDb();
        const f = await db.transaction((tx) => seedAgreement({ tx }));
        const other = await db.transaction((tx) => seedAgreement({ tx }));
        await db.insert(agreementResponseStates).values({
            agreementVersionId: f.versionId,
            waitingForTitles: true,
            interestedAt: clock.now(),
            interestActorId: f.userId
        });
        await db.insert(agreementAdjustmentRequests).values([
            ...Array.from({ length: 101 }, (_, index) => ({
                versionId: f.versionId,
                customerUserId: f.userId,
                message: `Adjustment ${index}`,
                requestId: crypto.randomUUID(),
                createdAt: clock.now()
            })),
            {
                versionId: other.versionId,
                customerUserId: other.userId,
                message: 'Other customer',
                requestId: crypto.randomUUID(),
                createdAt: clock.now()
            }
        ]);
        const result = await read(`/${f.agreementId}`);
        expect(result.response.status).toBe(200);
        const history = result.body.data.responseHistory;
        expect(history.states).toEqual([
            {
                versionId: f.versionId,
                interestedAt: clock.now().toISOString(),
                waitingForTitles: true,
                responseExpiresAt: null
            }
        ]);
        expect(history.adjustments).toHaveLength(100);
        expect(history.hasMore).toBe(true);
        expect(
            history.adjustments.every((row: { versionId: string }) => row.versionId === f.versionId)
        ).toBe(true);
        expect(JSON.stringify(history)).not.toContain('Other customer');
        expect((await read(`/${f.agreementId}`, false)).response.status).toBe(403);
    });
    it('answers what blocks the pending offer, and nothing without one', async () => {
        const db = getDb();
        const f = await db.transaction((tx) =>
            seedAgreement({ tx, state: 'PENDING', amountMinor: 3000 })
        );
        // The cap was lowered under the offer: the terms themselves are refused today.
        await db.insert(platformSettings).values({
            key: 'billing.agreementDefaults',
            value: { ...AGREEMENT_DEFAULTS, maxChargeMinor: 2000 },
            updatedBy: f.userId
        });
        const [anchor] = await db
            .select({ planId: planVersions.planId, planVersionId: planVersions.id })
            .from(planVersions)
            .innerJoin(
                agreementVersionLines,
                eq(agreementVersionLines.planVersionId, planVersions.id)
            )
            .where(eq(agreementVersionLines.agreementVersionId, f.versionId));
        if (!anchor) throw new Error('Missing fixture line');
        const [grant] = await db
            .insert(permanentGrants)
            .values({
                beneficiaryUserId: f.userId,
                grantedBy: f.userId,
                includesAddons: false,
                reason: 'Earlier access',
                affectedSubscriptionIds: []
            })
            .returning({ id: permanentGrants.id });
        if (!grant) throw new Error('Missing fixture grant');
        await db.insert(permanentGrantVerticals).values({
            permanentGrantId: grant.id,
            vertical: 'venue',
            planId: anchor.planId,
            floorPlanVersionId: anchor.planVersionId
        });
        const responseExpiresAt = new Date('2027-04-01T12:00:00.000Z');
        await db.insert(agreementResponseStates).values({
            agreementVersionId: f.versionId,
            waitingForTitles: false,
            responseExpiresAt,
            readyAt: clock.now()
        });
        const pending = (await read(`/${f.agreementId}`)).body.data.responseHistory;
        expect(pending.warnings).toEqual([
            expect.objectContaining({
                reason: 'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT',
                row: expect.objectContaining({ id: grant.id, vertical: 'venue' })
            })
        ]);
        expect(pending.problems).toEqual([
            expect.objectContaining({ code: 'AGREEMENT_AMOUNT_OUT_OF_RANGE' })
        ]);
        await db
            .delete(platformSettings)
            .where(eq(platformSettings.key, 'billing.agreementDefaults'));
        expect(pending.states).toEqual([
            expect.objectContaining({ responseExpiresAt: responseExpiresAt.toISOString() })
        ]);

        await db
            .update(agreementVersions)
            .set({ status: 'WITHDRAWN', closedAt: clock.now() })
            .where(eq(agreementVersions.id, f.versionId));
        await db
            .update(agreements)
            .set({ status: 'WITHDRAWN', endReason: 'WITHDRAWN', endedAt: clock.now() })
            .where(eq(agreements.id, f.agreementId));
        const closed = (await read(`/${f.agreementId}`)).body.data.responseHistory;
        expect(closed.warnings).toEqual([]);
        expect(closed.problems).toEqual([]);
    });
    it('shows the open manual installment and an unclaimed customer', async () => {
        const db = getDb();
        const f = await db.transaction((tx) =>
            seedAgreement({ tx, paymentMethod: 'MANUAL', state: 'PENDING', amountMinor: 9000 })
        );
        await db.update(users).set({ provisionedAt: clock.now() }).where(eq(users.id, f.userId));
        await db
            .update(subscriptions)
            .set({
                authorizationWindowDeadlineVersion: 1,
                authorizationWindowEndsAt: new Date('2027-03-31T03:00:00.000Z')
            })
            .where(eq(subscriptions.id, f.payerId));
        const installment = await db.transaction((tx) =>
            manualPaymentModel.insertAwaitingInstallment({
                tx,
                subscriptionId: f.payerId,
                periodStart: clock.now()
            })
        );
        const result = await read(`/${f.agreementId}`);
        expect(result.response.status).toBe(200);
        expect(result.body.data.customer.claimed).toBe(false);
        expect(result.body.data.openInstallment).toEqual({
            manualPaymentId: installment.id,
            amountMinor: 9000,
            periodStart: clock.now().toISOString(),
            dueAt: '2027-03-31T03:00:00.000Z',
            lastPayableDay: '2027-03-30',
            first: true
        });
    });
    it('gates both reads before validation and reports missing agreements', async () => {
        expect((await read('', false)).response.status).toBe(403);
        expect((await read('/invalid', false)).response.status).toBe(403);
        expect((await read('/invalid')).response.status).toBe(400);
        expect((await read(`/${crypto.randomUUID()}`)).response.status).toBe(404);
        expect((await read('?unknown=value')).response.status).toBe(400);
    });

    it('filters by trade name and email, escapes wildcards, and paginates', async () => {
        const db = getDb();
        const prefix = `read-${crypto.randomUUID()}`;
        const f = await db.transaction((tx) => seedAgreement({ tx }));
        const other = await db.transaction((tx) => seedAgreement({ tx }));
        await db
            .update(agreements)
            .set({ tradeName: `${prefix} %` })
            .where(eq(agreements.id, f.agreementId));
        await db
            .update(agreements)
            .set({ tradeName: `${prefix} other` })
            .where(eq(agreements.id, other.agreementId));
        const result = await read(`?q=${prefix}&status=ACTIVE&page=1&pageSize=1`);
        expect(result.response.status).toBe(200);
        expect(result.body.data.items).toHaveLength(1);
        expect(result.body.data.pagination).toMatchObject({ total: 2, page: 1, pageSize: 1 });
        const literal = await read(`?q=${encodeURIComponent(`${prefix} %`)}`);
        expect(
            literal.body.data.items.map((item: { agreementId: string }) => item.agreementId)
        ).toEqual([f.agreementId]);
        expect((await read(`?q=${f.userId}%40example.test`)).body.data.items).toHaveLength(1);
        expect((await read(`?q=${prefix}&status=OFFERED`)).body.data.items).toHaveLength(0);
    });

    it('reads the live payer across versions, flags drift and exposes only link state', async () => {
        const db = getDb();
        const f = await db.transaction((tx) =>
            seedAgreement({ tx, amountMinor: 9000, lines: [{ vertical: 'partner' }] })
        );
        const replacement = crypto.randomUUID();
        await db
            .update(agreementVersions)
            .set({ status: 'SUPERSEDED', closedAt: clock.now() })
            .where(eq(agreementVersions.id, f.versionId));
        await db.insert(agreementVersions).values({
            id: replacement,
            agreementId: f.agreementId,
            versionNumber: 2,
            changeKind: 'DECREASE',
            paymentMethod: 'CARD',
            cycle: 'monthly',
            amountMinor: 6000,
            graceDays: 7,
            status: 'ACTIVE',
            activatedAt: clock.now(),
            createdBy: f.userId
        });
        const [line] = await db
            .select()
            .from(agreementVersionLines)
            .where(eq(agreementVersionLines.agreementVersionId, f.versionId));
        if (!line) throw new Error('Missing fixture line');
        await db.insert(agreementVersionLines).values({
            agreementVersionId: replacement,
            vertical: line.vertical,
            planVersionId: line.planVersionId
        });
        // Response state exists only for the INITIAL version (database trigger); a replacement
        // can still carry its own adjustment request.
        await db.insert(agreementResponseStates).values({
            agreementVersionId: f.versionId,
            waitingForTitles: false,
            interestedAt: clock.now(),
            interestActorId: f.userId
        });
        await db.insert(agreementAdjustmentRequests).values(
            [
                { versionId: f.versionId, message: 'Original version request' },
                { versionId: replacement, message: 'Replacement version request' }
            ].map((row) => ({ ...row, customerUserId: f.userId, requestId: crypto.randomUUID() }))
        );
        await db
            .update(subscriptions)
            .set({ status: 'SUSPENDED' })
            .where(eq(subscriptions.payerSubscriptionId, f.payerId));
        const hash = crypto.randomUUID().replaceAll('-', '').repeat(2);
        await db.insert(agreementLinks).values({
            tokenHash: hash,
            customerUserId: f.userId,
            agreementVersionId: replacement,
            expiresAt: new Date('2028-01-01T00:00:00.000Z'),
            locale: 'es',
            createdBy: f.userId
        });
        const detail = await read(`/${f.agreementId}`);
        expect(detail.response.status).toBe(200);
        expect(detail.body.data.payer.subscriptionId).toBe(f.payerId);
        expect(detail.body.data.children).toEqual([
            expect.objectContaining({ misaligned: true, status: 'SUSPENDED' })
        ]);
        expect(detail.body.data.versions).toHaveLength(2);
        expect(detail.body.data.responseHistory.states).toEqual([
            expect.objectContaining({
                versionId: f.versionId,
                interestedAt: clock.now().toISOString()
            })
        ]);
        expect(detail.body.data.responseHistory.adjustments).toHaveLength(2);
        expect(detail.body.data.responseHistory.adjustments).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    versionId: f.versionId,
                    message: 'Original version request'
                }),
                expect.objectContaining({
                    versionId: replacement,
                    message: 'Replacement version request'
                })
            ])
        );
        expect(detail.body.data.customer.hasPartnerProfile).toBe(false);
        expect(detail.body.data.link.state).toBe('OPEN');
        expect(detail.body.data.openInstallment).toBeNull();
        expect(JSON.stringify(detail.body)).not.toContain(hash);
        expect(JSON.stringify(detail.body)).not.toContain('token');
        await db
            .insert(partners)
            .values({ ownerUserId: f.userId, name: 'Partner profile', slug: crypto.randomUUID() });
        expect((await read(`/${f.agreementId}`)).body.data.customer.hasPartnerProfile).toBe(true);
        const list = await read(`?q=${f.userId}%40example.test`);
        expect(list.body.data.items[0]).toMatchObject({
            payerStatus: 'ACTIVE',
            currentVersion: { versionId: replacement }
        });
    });

    it('shows the last terms in force of an ended agreement, not a failed decrease', async () => {
        const db = getDb();
        const f = await db.transaction((tx) => seedAgreement({ tx, amountMinor: 9000 }));
        const failed = crypto.randomUUID();
        await db.insert(agreementVersions).values({
            id: failed,
            agreementId: f.agreementId,
            versionNumber: 2,
            changeKind: 'DECREASE',
            paymentMethod: 'CARD',
            cycle: 'monthly',
            amountMinor: 6000,
            graceDays: 7,
            status: 'FAILED',
            closedAt: clock.now(),
            createdBy: f.userId
        });
        const lines = await db
            .select()
            .from(agreementVersionLines)
            .where(eq(agreementVersionLines.agreementVersionId, f.versionId));
        await db.insert(agreementVersionLines).values(
            lines.map(({ vertical, planVersionId }) => ({
                agreementVersionId: failed,
                vertical,
                planVersionId
            }))
        );
        await db
            .update(agreementVersions)
            .set({ status: 'ENDED', closedAt: clock.now() })
            .where(eq(agreementVersions.id, f.versionId));
        await db
            .update(agreements)
            .set({ status: 'ENDED', endReason: 'CUSTOMER_CANCELLED', endedAt: clock.now() })
            .where(eq(agreements.id, f.agreementId));
        await db.insert(agreementLinks).values({
            tokenHash: crypto.randomUUID().replaceAll('-', '').repeat(2),
            customerUserId: f.userId,
            agreementVersionId: f.versionId,
            expiresAt: new Date('2028-01-01T00:00:00.000Z'),
            locale: 'es',
            createdBy: f.userId
        });
        const list = await read(`?q=${f.userId}%40example.test`);
        expect(list.body.data.items[0].currentVersion).toMatchObject({
            versionId: f.versionId,
            status: 'ENDED',
            amountMinor: 9000
        });
        expect((await read(`/${f.agreementId}`)).body.data.link.state).toBe('OPEN');
    });

    it('reports the open marks of the payer and of each child', async () => {
        const db = getDb();
        const f = await db.transaction((tx) =>
            seedAgreement({ tx, lines: [{ vertical: 'accommodation' }, { vertical: 'venue' }] })
        );
        const children = await db
            .select({ id: subscriptions.id })
            .from(subscriptions)
            .where(eq(subscriptions.payerSubscriptionId, f.payerId))
            .orderBy(subscriptions.id);
        const [marked, clean] = children;
        if (!marked || !clean) throw new Error('Missing fixture children');
        const open = (
            subscriptionId: string,
            reason: 'VERSION_DE_ACUERDO_SIN_APLICAR' | 'HIJA_DE_ACUERDO_DESALINEADA'
        ) =>
            db.transaction((tx) =>
                openReconciliationMark({
                    tx,
                    subject: { kind: 'SUBSCRIPTION', subscriptionId },
                    reason,
                    actor: { type: 'job' },
                    correlationId: crypto.randomUUID()
                })
            );
        await open(f.payerId, 'VERSION_DE_ACUERDO_SIN_APLICAR');
        await open(marked.id, 'HIJA_DE_ACUERDO_DESALINEADA');
        const { data } = (await read(`/${f.agreementId}`)).body;
        expect(data.openMarks).toHaveLength(2);
        const childMark = data.openMarks.find(
            (mark: { subscriptionId: string }) => mark.subscriptionId === marked.id
        );
        expect(childMark.reason).toBe('HIJA_DE_ACUERDO_DESALINEADA');
        expect(data.openMarks).toContainEqual({
            markId: expect.any(String),
            reason: 'VERSION_DE_ACUERDO_SIN_APLICAR',
            subscriptionId: f.payerId
        });
        const childOf = (id: string) =>
            data.children.find((row: { subscriptionId: string }) => row.subscriptionId === id);
        expect(childOf(marked.id).openMarkId).toBe(childMark.markId);
        expect(childOf(clean.id).openMarkId).toBeNull();
    });
});
