import {
    agreements,
    agreementVersionItems,
    agreementVersionLines,
    agreementVersions,
    asc,
    auditLogEntries,
    billingOptions,
    count,
    emailOutbox,
    eq,
    getDb,
    planVersions,
    subscriptions,
    users
} from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { PermissionEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { seedAgreement } from '../../../../packages/service-core/test/integration/services/agreement-fixtures';
import { seedPrivatePlanVersion } from '../../../../packages/service-core/test/integration/services/support/agreement-offer-fixtures';
import {
    seedCoveragePlanVersion,
    seedCoverageSubscription
} from '../../../../packages/service-core/test/integration/services/support/coverage-fixtures';
import { seedPermanentGrant } from '../../../../packages/service-core/test/integration/services/support/permanent-grant-fixtures';
import { initApp } from '../../src/app';
import * as audit from '../../src/utils/audit-logger';
import { validateApiEnv } from '../../src/utils/env';
import { apiLogger } from '../../src/utils/logger';
import { testDb } from '../e2e/setup/test-database';
import { seedAdminAgreementOfferRequest as fixture } from './billing-agreement-offer-fixture';

const base = '/api/v1/admin/billing/agreements';
const clock = { now: () => new Date('2027-03-20T12:00:00Z') };
const app = initApp({
    clock,
    paymentProvider: new FakePaymentProvider({ clock, idNamespace: crypto.randomUUID() })
});
const actorId = crypto.randomUUID();
function headers(allowed = true) {
    return {
        'user-agent': 'vitest',
        'content-type': 'application/json',
        'x-mock-actor-id': actorId,
        'x-mock-actor-role': 'ADMIN',
        'x-mock-actor-permissions': JSON.stringify([
            PermissionEnum.ACCESS_API_ADMIN,
            ...(allowed ? [PermissionEnum.BILLING_MANAGE_AGREEMENTS] : [])
        ])
    };
}
async function post(path: string, body: unknown, allowed = true) {
    const response = await app.request(`${base}${path}`, {
        method: 'POST',
        headers: headers(allowed),
        body: JSON.stringify(body)
    });
    return { response, body: await response.json() };
}
async function counts() {
    const db = getDb();
    return Promise.all([
        db.select({ n: count() }).from(users),
        db.select({ n: count() }).from(agreements),
        db.select({ n: count() }).from(agreementVersions),
        db.select({ n: count() }).from(subscriptions),
        db.select({ n: count() }).from(emailOutbox)
    ]);
}
beforeAll(async () => {
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    process.env.HOSPEDA_API_DEBUG_ERRORS = 'false';
    await testDb.setup();
    validateApiEnv();
    await getDb()
        .insert(users)
        .values({ id: actorId, slug: actorId, email: `${actorId}@example.test` });
});
afterAll(async () => {
    await testDb.clean();
    await testDb.teardown();
});

describe('admin agreement offers', () => {
    it('waits for an unclosed declined attempt before a MANUAL offer', async () => {
        const request = await fixture();
        if (request.customer.kind !== 'EXISTING') throw new Error('Expected existing customer');
        const plan = await seedCoveragePlanVersion(getDb(), VerticalEnum.VENUE);
        await seedCoverageSubscription(getDb(), {
            userId: request.customer.userId,
            vertical: VerticalEnum.VENUE,
            ...plan,
            status: 'CHARGE_DECLINED'
        });
        const before = await counts();
        const result = await post('', { ...request, paymentMethod: 'MANUAL', graceDays: null });
        expect(result.response.status).toBe(409);
        expect(result.body.error.reason).toBe('PREVIOUS_ATTEMPT_CLOSING');
        expect(await counts()).toEqual(before);
    });
    it('names the external subscription that already grants tourist VIP', async () => {
        const request = await fixture();
        if (request.customer.kind !== 'EXISTING') throw new Error('Expected existing customer');
        const publicPlan = await seedCoveragePlanVersion(getDb(), VerticalEnum.VENUE);
        const [version] = await getDb()
            .select()
            .from(planVersions)
            .where(eq(planVersions.id, publicPlan.planVersionId));
        const [option] = await getDb()
            .select()
            .from(billingOptions)
            .where(eq(billingOptions.id, publicPlan.billingOptionId));
        if (!version || !option) throw new Error('Missing plan fixture');
        const planVersionId = crypto.randomUUID();
        const billingOptionId = crypto.randomUUID();
        await getDb()
            .insert(planVersions)
            .values({ ...version, id: planVersionId, current: false, inheritsTouristVip: true });
        await getDb()
            .insert(billingOptions)
            .values({ ...option, id: billingOptionId, planVersionId });
        await seedCoverageSubscription(getDb(), {
            userId: request.customer.userId,
            vertical: VerticalEnum.VENUE,
            planVersionId,
            billingOptionId,
            status: 'ACTIVE'
        });
        const [subscription] = await getDb()
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.userId, request.customer.userId));
        if (!subscription) throw new Error('Missing subscription');
        const tourist = await seedPrivatePlanVersion(getDb(), { vertical: 'tourist' });
        const result = await post('', {
            ...request,
            lines: [{ vertical: 'tourist', planVersionId: tourist }]
        });
        expect(result.response.status).toBe(422);
        expect(result.body.error).toMatchObject({
            reason: 'AGREEMENT_TOURIST_VIP_REDUNDANT',
            details: { inheritingSubscriptionId: subscription.id }
        });
    });
    it('serializes two offers for the same existing customer', async () => {
        const request = await fixture();
        const responses = await Promise.all([post('', request), post('', request)]);
        expect(responses.map(({ response }) => response.status).sort()).toEqual([201, 409]);
        expect(responses.find(({ response }) => response.status === 409)?.body.error.reason).toBe(
            'AGREEMENT_ALREADY_OFFERED'
        );
    });
    it.each([
        'CARD',
        'MANUAL'
    ] as const)('offers %s with ordered items and rejects a duplicate with public details', async (paymentMethod) => {
        const request = {
            ...(await fixture()),
            paymentMethod,
            graceDays: paymentMethod === 'CARD' ? 5 : null
        };
        const result = await post('', request);
        expect(result.response.status).toBe(201);
        expect(result.response.headers.get('cache-control')).toContain('no-store');
        const [version] = await getDb()
            .select()
            .from(agreementVersions)
            .where(eq(agreementVersions.id, result.body.data.versionId));
        expect(version).toMatchObject({
            agreementId: result.body.data.agreementId,
            versionNumber: 1,
            status: 'OFFERED',
            changeKind: 'INITIAL',
            paymentMethod
        });
        const [line] = await getDb()
            .select()
            .from(agreementVersionLines)
            .where(eq(agreementVersionLines.agreementVersionId, result.body.data.versionId));
        expect(line).toMatchObject(request.lines[0] ?? {});
        const items = await getDb()
            .select()
            .from(agreementVersionItems)
            .where(eq(agreementVersionItems.agreementVersionId, result.body.data.versionId))
            .orderBy(asc(agreementVersionItems.position));
        expect(items.map((row) => row.text)).toEqual(request.items);
        if (request.customer.kind !== 'EXISTING') throw new Error('Expected existing customer');
        const rows = await getDb()
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.userId, request.customer.userId));
        expect(rows).toHaveLength(paymentMethod === 'CARD' ? 0 : 2);
        const duplicate = await post('', request);
        expect(duplicate.response.status).toBe(409);
        expect(duplicate.body.error).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'AGREEMENT_ALREADY_OFFERED',
            details: { existingAgreementId: result.body.data.agreementId }
        });
    });
    it('previews every problem without creating a new account and rolls back a refused offer', async () => {
        const request = {
            ...(await fixture()),
            customer: {
                kind: 'NEW',
                name: 'New customer',
                email: `${crypto.randomUUID()}@example.test`,
                customerAsked: true
            },
            amountMinor: 1,
            graceDays: 28,
            lines: []
        };
        const before = await counts();
        const auditsBefore = await getDb().select({ n: count() }).from(auditLogEntries);
        const preview = await post('/preview', request);
        expect(preview.response.status).toBe(200);
        expect(preview.body.data.valid).toBe(false);
        expect(preview.body.data.problems.map((p: { code: string }) => p.code)).toEqual(
            expect.arrayContaining([
                'AGREEMENT_AMOUNT_OUT_OF_RANGE',
                'AGREEMENT_GRACE_NOT_BELOW_CYCLE',
                'AGREEMENT_NO_LINES'
            ])
        );
        expect(await counts()).toEqual(before);
        expect(await getDb().select({ n: count() }).from(auditLogEntries)).toEqual(auditsBefore);
        expect((await post('', request)).response.status).toBe(422);
        expect(await counts()).toEqual(before);
    });
    it.each([
        [{ amountMinor: 1 }, 422, 'AGREEMENT_AMOUNT_OUT_OF_RANGE'],
        [{ amountMinor: 2147483647 }, 422, 'AGREEMENT_AMOUNT_OUT_OF_RANGE'],
        [{ graceDays: 28 }, 422, 'AGREEMENT_GRACE_NOT_BELOW_CYCLE'],
        [{ cycle: 'annual', graceDays: 365 }, 422, 'AGREEMENT_GRACE_NOT_BELOW_CYCLE'],
        [{ paymentMethod: 'MANUAL', graceDays: 5 }, 400, undefined],
        [{ lines: [] }, 422, 'AGREEMENT_NO_LINES'],
        [{ paymentMethod: undefined }, 400, undefined],
        [{ items: [''] }, 400, undefined],
        [{ items: ['x'.repeat(301)] }, 400, undefined],
        [{ items: Array.from({ length: 21 }, () => 'item') }, 400, undefined]
    ])('rejects invalid terms %j', async (change, status, reason) => {
        const result = await post('', { ...(await fixture()), ...change });
        expect(result.response.status).toBe(status);
        expect(result.body.error.code).toBe('VALIDATION_ERROR');
        if (reason) expect(result.body.error.reason).toBe(reason);
    });
    it('checks permission before shape and forbids own-account previews', async () => {
        expect(
            (
                await app.request(base, {
                    method: 'POST',
                    headers: { 'user-agent': 'vitest', 'content-type': 'application/json' },
                    body: '{}'
                })
            ).status
        ).toBe(401);
        expect((await post('', {}, false)).response.status).toBe(403);
        expect((await post('/preview', {}, false)).response.status).toBe(403);
        const result = await post('/preview', {
            ...(await fixture()),
            customer: { kind: 'EXISTING', userId: actorId }
        });
        expect(result.response.status).toBe(403);
        expect(result.body.error.reason).toBe('ADMINISTRATIVE_ACTION_FORBIDDEN');
        expect(result.body.error.details).toBeUndefined();
        expect(
            (
                await post('', {
                    ...(await fixture()),
                    customer: { kind: 'EXISTING', userId: actorId }
                })
            ).response.status
        ).toBe(403);
    });
    it('reads eligibility without writes and rejects an unknown customer', async () => {
        const request = await fixture();
        if (request.customer.kind !== 'EXISTING') throw new Error('Expected existing customer');
        const before = await counts();
        const auditsBefore = await getDb().select({ n: count() }).from(auditLogEntries);
        const response = await app.request(
            `${base}/customers/${request.customer.userId}/eligibility`,
            { headers: headers() }
        );
        expect(response.status).toBe(200);
        expect((await response.json()).data.blocking).toEqual([]);
        expect(await counts()).toEqual(before);
        expect(await getDb().select({ n: count() }).from(auditLogEntries)).toEqual(auditsBefore);
        expect(
            (
                await app.request(`${base}/customers/${crypto.randomUUID()}/eligibility`, {
                    headers: headers()
                })
            ).status
        ).toBe(404);
    });
    it('warns in the eligibility read about a title the customer already has', async () => {
        const request = await fixture();
        if (request.customer.kind !== 'EXISTING') throw new Error('Expected existing customer');
        const plan = await seedCoveragePlanVersion(getDb(), VerticalEnum.VENUE);
        await seedCoverageSubscription(getDb(), {
            userId: request.customer.userId,
            vertical: VerticalEnum.VENUE,
            ...plan,
            status: 'ACTIVE'
        });

        const response = await app.request(
            `${base}/customers/${request.customer.userId}/eligibility`,
            { headers: headers() }
        );

        expect((await response.json()).data).toMatchObject({
            blocking: [],
            warnings: [
                {
                    reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
                    row: { kind: 'SUBSCRIPTION', vertical: 'venue' }
                }
            ]
        });
    });
    it('creates one new account across concurrent offers, without logging its email', async () => {
        const request = {
            ...(await fixture()),
            customer: {
                kind: 'NEW',
                name: 'Customer',
                email: `${crypto.randomUUID()}@example.test`,
                customerAsked: true
            }
        };
        const logs = ['info', 'warn', 'error', 'debug'].map((method) =>
            vi.spyOn(apiLogger, method as 'info')
        );
        const auditSpy = vi.spyOn(audit, 'auditLog');
        try {
            const results = await Promise.all([
                post('', request),
                post('', {
                    ...request,
                    customer: { ...request.customer, email: request.customer.email.toUpperCase() }
                })
            ]);
            expect(results.map(({ response }) => response.status).sort()).toEqual([201, 409]);
            const accounts = await getDb()
                .select()
                .from(users)
                .where(eq(users.email, request.customer.email));
            expect(accounts).toHaveLength(1);
            const failed = results.find(({ response }) => response.status === 409);
            expect(failed?.body.error).toMatchObject({
                reason: 'AGREEMENT_CUSTOMER_EXISTS',
                details: { userId: accounts[0]?.id }
            });
            expect(JSON.stringify(logs.map((log) => log.mock.calls))).not.toContain(
                request.customer.email
            );
            expect(JSON.stringify(auditSpy.mock.calls)).not.toContain(request.customer.email);
            expect(auditSpy).toHaveBeenCalledWith(
                expect.objectContaining({
                    metadata: expect.objectContaining({ administrativeAction: 'ACC_28' })
                })
            );
        } finally {
            for (const log of logs) log.mockRestore();
            auditSpy.mockRestore();
        }
    });
    it.each([
        'banned',
        'isSystemAccount'
    ] as const)('refuses an unavailable %s customer without public detail', async (field) => {
        const request = await fixture();
        if (request.customer.kind !== 'EXISTING') throw new Error('Expected existing customer');
        await getDb()
            .update(users)
            .set({ [field]: true })
            .where(eq(users.id, request.customer.userId));
        const before = await counts();
        const result = await post('', request);
        expect(result.response.status).toBe(422);
        expect(result.body.error.reason).toBe('AGREEMENT_CUSTOMER_UNAVAILABLE');
        expect(result.body.error.details).toBeUndefined();
        expect(await counts()).toEqual(before);
    });
    it('rejects a noncurrent line', async () => {
        const request = await fixture();
        const line = request.lines[0];
        if (!line) throw new Error('Missing fixture line');
        await getDb()
            .update(planVersions)
            .set({ current: false })
            .where(eq(planVersions.id, line.planVersionId));
        const result = await post('', request);
        expect(result.response.status).toBe(422);
        expect(result.body.error.reason).toBe('AGREEMENT_LINE_NOT_CURRENT');
    });
    it('rejects a public line', async () => {
        const request = await fixture();
        const plan = await seedCoveragePlanVersion(getDb(), VerticalEnum.VENUE);
        const result = await post('', {
            ...request,
            lines: [{ vertical: 'venue', planVersionId: plan.planVersionId }]
        });
        expect(result.response.status).toBe(422);
        expect(result.body.error.reason).toBe('AGREEMENT_LINE_NOT_PRIVATE');
    });
    it('warns about a permanent grant and still offers', async () => {
        const request = await fixture();
        if (request.customer.kind !== 'EXISTING') throw new Error('Expected existing customer');
        await seedPermanentGrant(getDb(), {
            beneficiaryUserId: request.customer.userId,
            grantedBy: actorId,
            anchors: [{ vertical: VerticalEnum.VENUE }]
        });
        const preview = await post('/preview', request);
        expect(preview.body.data).toMatchObject({ valid: true, blocking: [] });
        expect(preview.body.data.warnings).toMatchObject([
            {
                reason: 'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT',
                row: { kind: 'PERMANENT_GRANT', vertical: 'venue' }
            }
        ]);
        expect((await post('', request)).response.status).toBe(201);
    });
    it('warns about a live subscription and still offers', async () => {
        const request = await fixture();
        if (request.customer.kind !== 'EXISTING') throw new Error('Expected existing customer');
        const plan = await seedCoveragePlanVersion(getDb(), VerticalEnum.VENUE);
        await seedCoverageSubscription(getDb(), {
            userId: request.customer.userId,
            vertical: VerticalEnum.VENUE,
            ...plan,
            status: 'ACTIVE'
        });
        const preview = await post('/preview', request);
        expect(preview.body.data).toMatchObject({ valid: true, blocking: [] });
        expect(preview.body.data.warnings).toMatchObject([
            {
                reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
                row: { kind: 'SUBSCRIPTION', vertical: 'venue' }
            }
        ]);
        expect((await post('', request)).response.status).toBe(201);
    });
    it('refuses redundant tourist VIP and accepts an optional Partner line', async () => {
        const request = await fixture();
        const tourist = await seedPrivatePlanVersion(getDb(), { vertical: 'tourist' });
        const partner = await seedPrivatePlanVersion(getDb(), {
            vertical: 'partner',
            inheritsTouristVip: true
        });
        const lines = [
            { vertical: 'tourist', planVersionId: tourist },
            { vertical: 'partner', planVersionId: partner }
        ];
        const result = await post('', { ...request, lines });
        expect(result.response.status).toBe(422);
        expect(result.body.error.reason).toBe('AGREEMENT_TOURIST_VIP_REDUNDANT');
        expect((await post('', { ...request, lines: [lines[1]] })).response.status).toBe(201);
    });
    it('accepts an offer consisting only of its optional Partner line', async () => {
        const request = await fixture();
        const planVersionId = await seedPrivatePlanVersion(getDb(), { vertical: 'partner' });
        expect(
            (await post('', { ...request, lines: [{ vertical: 'partner', planVersionId }] }))
                .response.status
        ).toBe(201);
    });
    it('accepts a positive MANUAL amount below the CARD provider floor', async () => {
        expect(
            (
                await post('', {
                    ...(await fixture()),
                    paymentMethod: 'MANUAL',
                    graceDays: null,
                    amountMinor: 1
                })
            ).response.status
        ).toBe(201);
    });
    it.each([
        'ACTIVE',
        'CANCEL_SCHEDULED'
    ] as const)('maps a previous agreement whose payer is %s', async (state) => {
        const request = await fixture();
        if (request.customer.kind !== 'EXISTING') throw new Error('Expected existing customer');
        const previous = await getDb().transaction((tx) =>
            seedAgreement({
                tx,
                userId: request.customer.kind === 'EXISTING' ? request.customer.userId : undefined,
                state
            })
        );
        const manual = await post('', { ...request, paymentMethod: 'MANUAL', graceDays: null });
        expect(manual.response.status).toBe(409);
        expect(manual.body.error.reason).toBe(
            state === 'ACTIVE' ? 'AGREEMENT_ALREADY_LIVE' : 'AGREEMENT_PREVIOUS_NOT_ENDED'
        );
        expect(manual.body.error.details).toEqual(
            state === 'ACTIVE'
                ? { existingAgreementId: previous.agreementId }
                : { previousAgreementId: previous.agreementId }
        );
        const card = await post('', request);
        expect(card.response.status).toBe(state === 'ACTIVE' ? 409 : 201);
    });
});
