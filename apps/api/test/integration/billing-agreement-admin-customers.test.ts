import {
    accountClosureModel,
    auditLogEntries,
    count,
    emailOutbox,
    eq,
    getDb,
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

const base = '/api/v1/admin/billing/agreements';
const clock = { now: () => new Date('2027-03-20T12:00:00Z') };
const app = initApp({
    clock,
    paymentProvider: new FakePaymentProvider({ clock, idNamespace: crypto.randomUUID() })
});
const actorId = crypto.randomUUID();
async function post(path: string, body?: unknown, id: string = actorId, allowed = true) {
    const response = await app.request(`${base}${path}`, {
        method: 'POST',
        headers: {
            'user-agent': 'vitest',
            'content-type': 'application/json',
            'x-mock-actor-id': id,
            'x-mock-actor-role': 'ADMIN',
            'x-mock-actor-permissions': JSON.stringify([
                PermissionEnum.ACCESS_API_ADMIN,
                ...(allowed ? [PermissionEnum.BILLING_MANAGE_AGREEMENTS] : [])
            ])
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    return { response, body: await response.json() };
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

describe('agreement customer endpoints', () => {
    it.each([
        'banned',
        'system'
    ] as const)('rejects a %s name-search candidate when reading eligibility', async (state) => {
        const id = crypto.randomUUID();
        await getDb()
            .insert(users)
            .values({
                id,
                slug: id,
                email: `${id}@example.test`,
                banned: state === 'banned',
                isSystemAccount: state === 'system'
            });
        const response = await app.request(`${base}/customers/${id}/eligibility`, {
            headers: {
                'user-agent': 'vitest',
                'x-mock-actor-id': actorId,
                'x-mock-actor-role': 'ADMIN',
                'x-mock-actor-permissions': JSON.stringify([
                    PermissionEnum.ACCESS_API_ADMIN,
                    PermissionEnum.BILLING_MANAGE_AGREEMENTS
                ])
            }
        });
        expect(response.status).toBe(422);
        expect((await response.json()).error.reason).toBe('AGREEMENT_CUSTOMER_UNAVAILABLE');
    });
    it('does not log an email attached to a failed database query', async () => {
        const email = `${crypto.randomUUID()}@example.test`;
        const query = vi
            .spyOn(accountClosureModel, 'findLiveAccountIdByEmail')
            .mockRejectedValueOnce(
                Object.assign(new Error(`Query failed for ${email}`), { params: [email] })
            );
        const errors = vi.spyOn(apiLogger, 'error');
        try {
            const result = await post('/customers/lookup', { email });
            expect(result.response.status).toBe(500);
            expect(JSON.stringify(result.body)).not.toContain(email);
            expect(JSON.stringify(errors.mock.calls)).not.toContain(email);
        } finally {
            query.mockRestore();
            errors.mockRestore();
        }
    });
    it('keeps lookup email out of logs and creates no administrative audit rows', async () => {
        const email = `${crypto.randomUUID()}@example.test`;
        const before = await getDb().select({ n: count() }).from(auditLogEntries);
        const logs = ['info', 'warn', 'error', 'debug'].map((method) =>
            vi.spyOn(apiLogger, method as 'info')
        );
        const auditSpy = vi.spyOn(audit, 'auditLog');
        try {
            expect((await post('/customers/lookup', { email })).response.status).toBe(200);
            expect(JSON.stringify(logs.map((log) => log.mock.calls))).not.toContain(email);
            expect(auditSpy).not.toHaveBeenCalled();
            expect(await getDb().select({ n: count() }).from(auditLogEntries)).toEqual(before);
        } finally {
            for (const log of logs) log.mockRestore();
            auditSpy.mockRestore();
        }
    });
    it.each([
        'claimed',
        'unclaimed',
        'banned',
        'system'
    ] as const)('looks up %s accounts case-insensitively', async (state) => {
        const id = crypto.randomUUID();
        const email = `Cap.${id}@Example.TEST`;
        await getDb()
            .insert(users)
            .values({
                id,
                slug: id,
                email,
                displayName: 'Customer',
                provisionedAt: state === 'unclaimed' ? clock.now() : null,
                banned: state === 'banned',
                isSystemAccount: state === 'system'
            });
        const result = await post('/customers/lookup', { email: `  ${email.toLowerCase()}  ` });
        expect(result.response.status).toBe(200);
        expect(result.body.data).toEqual({
            found: true,
            userId: id,
            displayName: 'Customer',
            claimed: state !== 'unclaimed',
            available: state !== 'banned' && state !== 'system'
        });
    });
    it('returns found false and requires only the agreement permission', async () => {
        expect(
            (await post('/customers/lookup', { email: `${crypto.randomUUID()}@example.test` })).body
                .data
        ).toEqual({ found: false });
        expect((await post('/customers/lookup', {}, actorId, false)).response.status).toBe(403);
        expect((await post('/customers/lookup', { email: 'invalid' })).response.status).toBe(400);
    });
    it.each([
        'deleted',
        'banned',
        'system'
    ] as const)('refuses %s customers before claimed state', async (state) => {
        const f = await getDb().transaction((tx) => seedAgreement({ tx }));
        for (const claimed of [false, true]) {
            await getDb()
                .update(users)
                .set({
                    provisionedAt: clock.now(),
                    claimedAt: claimed ? clock.now() : null,
                    deletedAt: state === 'deleted' ? clock.now() : null,
                    banned: state === 'banned',
                    isSystemAccount: state === 'system'
                })
                .where(eq(users.id, f.userId));
            const before = await getDb().select().from(emailOutbox);
            const result = await post(`/${f.agreementId}/customer/claim-link`);
            expect(result.response.status).toBe(422);
            expect(result.body.error.reason).toBe('AGREEMENT_CUSTOMER_UNAVAILABLE');
            expect(await getDb().select().from(emailOutbox)).toEqual(before);
        }
    });
    it('resends once inside the quiet period and refuses claimed, missing and own accounts', async () => {
        const f = await getDb().transaction((tx) => seedAgreement({ tx }));
        await getDb()
            .update(users)
            .set({ provisionedAt: clock.now() })
            .where(eq(users.id, f.userId));
        const path = `/${f.agreementId}/customer/claim-link`;
        expect((await post(path)).response.status).toBe(202);
        const first = await getDb()
            .select({ n: count() })
            .from(emailOutbox)
            .where(eq(emailOutbox.recipientUserId, f.userId));
        expect(first[0]?.n).toBe(1);
        expect((await post(path)).response.status).toBe(202);
        expect(
            await getDb()
                .select({ n: count() })
                .from(emailOutbox)
                .where(eq(emailOutbox.recipientUserId, f.userId))
        ).toEqual(first);
        expect((await post(path, undefined, f.userId)).response.status).toBe(403);
        await getDb().update(users).set({ claimedAt: clock.now() }).where(eq(users.id, f.userId));
        const claimed = await post(path);
        expect(claimed.response.status).toBe(409);
        expect(claimed.body.error.reason).toBe('ACCOUNT_ALREADY_CLAIMED');
        expect((await post(`/${crypto.randomUUID()}/customer/claim-link`)).response.status).toBe(
            404
        );
    });
});
