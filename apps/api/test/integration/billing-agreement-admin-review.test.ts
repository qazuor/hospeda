import {
    accountClaimModel,
    accountClosureModel,
    agreementModel,
    agreements,
    agreementVersions,
    auditLogEntries,
    billingDeadlineVersions,
    count,
    desc,
    emailOutbox,
    emailOutboxModel,
    eq,
    getDb,
    manualPayments,
    partners,
    subscriptions,
    users
} from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { seedAgreement } from '../../../../packages/service-core/test/integration/services/agreement-fixtures';
import { initApp } from '../../src/app';
import * as audit from '../../src/utils/audit-logger';
import { validateApiEnv } from '../../src/utils/env';
import { apiLogger } from '../../src/utils/logger';
import { testDb } from '../e2e/setup/test-database';
import { seedAdminAgreementOfferRequest as fixture } from './billing-agreement-offer-fixture';

const base = '/api/v1/admin/billing/agreements';
let now = new Date('2027-03-20T12:00:00Z');
const clock = { now: () => now };
const app = initApp({
    clock,
    paymentProvider: new FakePaymentProvider({ clock, idNamespace: crypto.randomUUID() })
});
const actorId = crypto.randomUUID();
const actorEmail = `${actorId}@example.test`;
const headers = {
    'user-agent': 'vitest',
    'content-type': 'application/json',
    'x-mock-actor-id': actorId,
    'x-mock-actor-role': 'ADMIN',
    'x-mock-actor-permissions': JSON.stringify([
        PermissionEnum.ACCESS_API_ADMIN,
        PermissionEnum.BILLING_MANAGE_AGREEMENTS
    ])
};
async function request(path: string, body?: unknown) {
    const response = await app.request(`${base}${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    return { status: response.status, body: await response.json() };
}
async function snapshot() {
    const db = getDb();
    return Promise.all([
        db.select({ n: count() }).from(users),
        db.select({ n: count() }).from(agreements),
        db.select({ n: count() }).from(agreementVersions),
        db.select({ n: count() }).from(subscriptions),
        db.select({ n: count() }).from(emailOutbox),
        db.select({ n: count() }).from(auditLogEntries)
    ]);
}
const serialize = (value: unknown) =>
    JSON.stringify(value, (_key, item) =>
        item instanceof Error
            ? { ...item, message: item.message, stack: item.stack, cause: item.cause }
            : item
    );
beforeAll(async () => {
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    process.env.HOSPEDA_API_DEBUG_ERRORS = 'false';
    await testDb.setup();
    validateApiEnv();
    await getDb().insert(users).values({ id: actorId, slug: actorId, email: actorEmail });
});
afterAll(async () => {
    await testDb.clean();
    await testDb.teardown();
});

describe('agreement review regressions', () => {
    it.each([
        'lookup',
        'preview',
        'CARD',
        'MANUAL',
        'manual-mail',
        'claim-link'
    ] as const)('retains only SQLSTATE from a database failure in %s', async (scenario) => {
        const offer = await fixture();
        const email = `${crypto.randomUUID()}@example.test`;
        const token = `synthetic-${crypto.randomUUID()}`;
        const url = `https://example.test/claim#t=${token}`;
        const error = Object.assign(new Error(`Failed query params: ${email} ${url}`), {
            params: [email, url, token],
            cause: Object.assign(new Error(`Rejected ${email} ${url}`), {
                code: '08006',
                detail: token
            })
        });
        let path = '';
        let body: unknown = {
            ...offer,
            customer: { kind: 'NEW', name: 'Customer', email, customerAsked: true }
        };
        if (scenario === 'lookup') {
            path = '/customers/lookup';
            body = { email };
        }
        if (scenario === 'preview') path = '/preview';
        if (scenario === 'MANUAL' || scenario === 'manual-mail') {
            body = { ...offer, paymentMethod: 'MANUAL', graceDays: null };
        }
        if (scenario === 'claim-link') {
            const f = await getDb().transaction((tx) => seedAgreement({ tx }));
            await getDb().update(users).set({ provisionedAt: now }).where(eq(users.id, f.userId));
            path = `/${f.agreementId}/customer/claim-link`;
            body = {};
        }
        const before = await snapshot();
        const logs = ['info', 'warn', 'error', 'debug'].map((method) =>
            vi.spyOn(apiLogger, method as 'info')
        );
        const output = ['log', 'info', 'warn', 'error', 'debug'].map((method) =>
            vi.spyOn(console, method as 'info')
        );
        const auditSpy = vi.spyOn(audit, 'auditLog');
        const query =
            scenario === 'lookup' || scenario === 'preview'
                ? vi
                      .spyOn(accountClosureModel, 'findLiveAccountIdByEmail')
                      .mockRejectedValueOnce(error)
                : scenario === 'manual-mail' || scenario === 'claim-link'
                  ? vi.spyOn(emailOutboxModel, 'enqueue').mockRejectedValueOnce(error)
                  : scenario === 'CARD'
                    ? vi.spyOn(accountClaimModel, 'createAccount').mockRejectedValueOnce(error)
                    : vi.spyOn(agreementModel, 'insertOffer').mockRejectedValueOnce(error);
        try {
            const result = await request(path, body);
            expect(query).toHaveBeenCalledOnce();
            expect(result.status).toBe(500);
            const logged = serialize(logs.map((log) => log.mock.calls));
            expect(logged).toContain('08006');
            const surfaces = [
                serialize(result.body),
                logged,
                serialize(output.map((log) => log.mock.calls)),
                serialize(auditSpy.mock.calls),
                serialize(await getDb().select().from(auditLogEntries))
            ];
            for (const surface of surfaces) {
                for (const secret of [email, url, token]) expect(surface).not.toContain(secret);
            }
            expect((await snapshot()).slice(0, 5)).toEqual(before.slice(0, 5));
        } finally {
            query.mockRestore();
            auditSpy.mockRestore();
            for (const log of logs) log.mockRestore();
            for (const log of output) log.mockRestore();
        }
    });
    it.each([
        'missing',
        'active',
        'archived',
        'deleted'
    ] as const)('reports the %s Partner profile', async (state) => {
        const offer = await fixture();
        if (offer.customer.kind !== 'EXISTING') throw new Error('Expected customer');
        if (state !== 'missing')
            await getDb()
                .insert(partners)
                .values({
                    slug: crypto.randomUUID(),
                    name: 'Partner',
                    ownerUserId: offer.customer.userId,
                    lifecycleState: state === 'archived' ? 'ARCHIVED' : 'ACTIVE',
                    deletedAt: state === 'deleted' ? now : null
                });
        const before = await snapshot();
        const result = await request(`/customers/${offer.customer.userId}/eligibility`);
        expect(result.status).toBe(200);
        expect(result.body.data.hasPartnerProfile).toBe(state === 'active' || state === 'archived');
        expect(await snapshot()).toEqual(before);
    });
    it.each([
        'OFFERED',
        'ACTIVE',
        'BOTH'
    ] as const)('reports currentAgreement with %s', async (state) => {
        const offer = await fixture();
        if (offer.customer.kind !== 'EXISTING') throw new Error('Expected customer');
        const userId = offer.customer.userId;
        const active =
            state === 'OFFERED'
                ? null
                : await getDb().transaction((tx) =>
                      seedAgreement({ tx, userId, state: 'CANCEL_SCHEDULED' })
                  );
        const offered =
            state === 'ACTIVE'
                ? null
                : await getDb().transaction((tx) =>
                      seedAgreement({
                          tx,
                          userId,
                          state: 'PENDING',
                          lines: [{ vertical: 'partner' }]
                      })
                  );
        const before = await snapshot();
        const result = await request(`/customers/${userId}/eligibility`);
        expect(result.status).toBe(200);
        expect(result.body.data.currentAgreement).toEqual({
            agreementId: offered?.agreementId ?? active?.agreementId,
            status: offered ? 'OFFERED' : 'ACTIVE',
            payerStatus: offered ? 'PENDING_AUTHORIZATION' : 'CANCEL_SCHEDULED',
            serviceEndsAt: offered ? null : '2026-12-27T12:00:00.000Z'
        });
        // The reason is the publication guard's own: only an unanswered offer blocks.
        expect(result.body.data.publicationBlock).toBe(
            offered ? 'AGREEMENT_RESPONSE_REQUIRED' : null
        );
        expect(await snapshot()).toEqual(before);
    });
    it('refuses NEW preview with the actor mailbox', async () => {
        const offer = await fixture();
        const before = await snapshot();
        const result = await request('/preview', {
            ...offer,
            customer: {
                kind: 'NEW',
                name: 'Self',
                email: actorEmail.toUpperCase(),
                customerAsked: true
            }
        });
        expect(result.status).toBe(403);
        expect(result.body.error.reason).toBe('ADMINISTRATIVE_ACTION_FORBIDDEN');
        expect(await snapshot()).toEqual(before);
    });
    it('refuses own eligibility after resolving the customer', async () => {
        const before = await snapshot();
        const result = await request(`/customers/${actorId}/eligibility`);
        expect(result.status).toBe(403);
        expect(result.body.error.reason).toBe('ADMINISTRATIVE_ACTION_FORBIDDEN');
        expect((await request(`/customers/${crypto.randomUUID()}/eligibility`)).status).toBe(404);
        expect(await snapshot()).toEqual(before);
    });
    it.each([
        14, 15
    ])('opens the first MANUAL installment on March %s with PLAZO:10', async (day) => {
        now = new Date(`2027-03-${day}T12:00:00Z`);
        const offer = await fixture();
        const [deadline] = await getDb()
            .select()
            .from(billingDeadlineVersions)
            .orderBy(desc(billingDeadlineVersions.version))
            .limit(1);
        if (!deadline) throw new Error('Missing deadlines');
        const result = await request('', { ...offer, paymentMethod: 'MANUAL', graceDays: null });
        expect(result.status).toBe(201);
        const rows = await getDb()
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.agreementVersionId, result.body.data.versionId));
        const payer = rows.find((row) => row.class === 'ACUERDO');
        if (!payer) throw new Error('Missing payer');
        expect(payer.status).toBe('PENDING_AUTHORIZATION');
        expect(payer.authorizationWindowEndsAt).toEqual(
            new Date(now.getTime() + deadline.values['10'].manualDays * 86_400_000)
        );
        const installments = await getDb()
            .select()
            .from(manualPayments)
            .where(eq(manualPayments.subscriptionId, payer.id));
        expect(installments).toHaveLength(1);
        expect(installments[0]).toMatchObject({ periodStart: now, status: 'AWAITING' });
        const registered = await app.request(
            `/api/v1/admin/billing-subscription/${payer.id}/manual-payments/${installments[0]?.id}/register`,
            {
                method: 'POST',
                headers: {
                    ...headers,
                    'x-mock-actor-permissions': JSON.stringify([
                        PermissionEnum.ACCESS_API_ADMIN,
                        PermissionEnum.BILLING_MANAGE_AGREEMENTS,
                        PermissionEnum.BILLING_REGISTER_MANUAL_PAYMENT
                    ])
                },
                body: '{}'
            }
        );
        expect(registered.status).toBe(200);
        const [active] = await getDb()
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, payer.id));
        expect(active).toMatchObject({
            status: 'ACTIVE',
            nextChargeAt: new Date(day === 14 ? '2027-04-01T03:00:00Z' : '2027-05-01T03:00:00Z')
        });
        now = new Date('2027-03-20T12:00:00Z');
    });
});
