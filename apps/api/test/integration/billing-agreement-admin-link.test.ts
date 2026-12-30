import {
    agreementLinkModel,
    agreementLinks,
    agreementVersionLines,
    agreementVersions,
    auditLogEntries,
    eq,
    getDb,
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

const base = '/api/v1/admin/billing/agreements';
const clock = { now: () => new Date('2027-03-20T12:00:00Z') };
const app = initApp({
    clock,
    paymentProvider: new FakePaymentProvider({ clock, idNamespace: crypto.randomUUID() })
});
const actorId = crypto.randomUUID();
async function request(id: string, method = 'POST', body: unknown = {}, actor: string = actorId) {
    return app.request(`${base}/${id}/payment-link`, {
        method,
        headers: {
            'user-agent': 'vitest',
            'content-type': 'application/json',
            'x-mock-actor-id': actor,
            'x-mock-actor-role': 'ADMIN',
            'x-mock-actor-permissions': JSON.stringify([
                PermissionEnum.ACCESS_API_ADMIN,
                PermissionEnum.BILLING_MANAGE_AGREEMENTS
            ])
        },
        ...(method === 'POST' ? { body: JSON.stringify(body) } : {})
    });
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

describe('agreement payment links', () => {
    it('refuses a decrease version', async () => {
        const f = await getDb().transaction((tx) => seedAgreement({ tx }));
        await getDb()
            .update(agreementVersions)
            .set({ status: 'SUPERSEDED', closedAt: clock.now() })
            .where(eq(agreementVersions.id, f.versionId));
        const versionId = crypto.randomUUID();
        await getDb().insert(agreementVersions).values({
            id: versionId,
            agreementId: f.agreementId,
            versionNumber: 2,
            changeKind: 'DECREASE',
            paymentMethod: 'CARD',
            cycle: 'monthly',
            amountMinor: 1500,
            graceDays: 7,
            status: 'ACTIVE',
            activatedAt: clock.now(),
            createdBy: actorId
        });
        const lines = await getDb()
            .select()
            .from(agreementVersionLines)
            .where(eq(agreementVersionLines.agreementVersionId, f.versionId));
        await getDb()
            .insert(agreementVersionLines)
            .values(
                lines.map(({ vertical, planVersionId }) => ({
                    agreementVersionId: versionId,
                    vertical,
                    planVersionId
                }))
            );
        const response = await request(f.agreementId);
        expect(response.status).toBe(409);
        expect((await response.json()).error.reason).toBe('AGREEMENT_VERSION_NOT_OFFERED');
    });
    it('revokes consumed and open links while preserving the pending payer', async () => {
        const f = await getDb().transaction((tx) => seedAgreement({ tx, state: 'PENDING' }));
        const first = await request(f.agreementId);
        expect(first.status).toBe(201);
        await getDb()
            .update(agreementLinks)
            .set({ consumedAt: clock.now(), consumedSubscriptionId: f.payerId })
            .where(eq(agreementLinks.agreementVersionId, f.versionId));
        await getDb()
            .insert(agreementLinks)
            .values({
                tokenHash: crypto.randomUUID().replaceAll('-', '').repeat(2),
                customerUserId: f.userId,
                agreementVersionId: f.versionId,
                expiresAt: new Date('2027-04-03T12:00:00Z'),
                locale: 'es',
                createdBy: actorId
            });
        const payer = await getDb()
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, f.payerId));
        expect((await request(f.agreementId, 'DELETE')).status).toBe(204);
        const links = await getDb()
            .select()
            .from(agreementLinks)
            .where(eq(agreementLinks.agreementVersionId, f.versionId));
        expect(links).toHaveLength(2);
        expect(
            links.every((link) => link.revokedAt !== null && link.revokeReason === 'STAFF_REVOKED')
        ).toBe(true);
        expect(
            await getDb().select().from(subscriptions).where(eq(subscriptions.id, f.payerId))
        ).toEqual(payer);
    });
    it('never logs the issued URL or token, including the administrative audit', async () => {
        const f = await getDb().transaction((tx) => seedAgreement({ tx, state: 'PENDING' }));
        const logs = ['info', 'warn', 'error', 'debug'].map((method) =>
            vi.spyOn(apiLogger, method as 'info')
        );
        const auditSpy = vi.spyOn(audit, 'auditLog');
        try {
            const response = await request(f.agreementId);
            expect(response.status).toBe(201);
            const { data } = await response.json();
            const token = data.url.split('#t=')[1];
            expect(token.length).toBeGreaterThan(20);
            const recorded = JSON.stringify([
                logs.map((log) => log.mock.calls),
                auditSpy.mock.calls,
                await getDb().select().from(auditLogEntries)
            ]);
            expect(recorded).not.toContain(token);
            expect(recorded).not.toContain(data.url);
        } finally {
            for (const log of logs) log.mockRestore();
            auditSpy.mockRestore();
        }
    });
    it('maps a lost open-link index race to a conflict, never an internal error', async () => {
        const f = await getDb().transaction((tx) => seedAgreement({ tx, state: 'PENDING' }));
        const insert = vi.spyOn(agreementLinkModel, 'insert').mockRejectedValueOnce(
            Object.assign(new Error('Unique violation'), {
                code: '23505',
                constraint: 'uq_agreement_link_open_agreement_version'
            })
        );
        try {
            const response = await request(f.agreementId);
            expect(response.status).toBe(409);
            expect((await response.json()).error).toMatchObject({
                code: 'ALREADY_EXISTS',
                reason: 'AGREEMENT_LINK_CONCURRENT_ISSUE'
            });
        } finally {
            insert.mockRestore();
        }
    });
    it.each([
        'CARD',
        'MANUAL'
    ] as const)('issues %s links with selected and default locale and revokes twice', async (paymentMethod) => {
        const f = await getDb().transaction((tx) =>
            seedAgreement({ tx, paymentMethod, state: 'PENDING' })
        );
        const first = await request(f.agreementId, 'POST', { locale: 'pt' });
        expect(first.status).toBe(201);
        const { data } = await first.json();
        expect(data.locale).toBe('pt');
        expect(data.url).toContain('/pt/acuerdo/#t=');
        expect(data.expiresAt).toBe('2027-04-03T12:00:00.000Z');
        const second = await request(f.agreementId);
        expect(second.status).toBe(201);
        expect((await second.json()).data.locale).toBe('es');
        const links = await getDb()
            .select()
            .from(agreementLinks)
            .where(eq(agreementLinks.agreementVersionId, f.versionId));
        expect(links).toHaveLength(2);
        expect(links.filter((row) => row.revokedAt === null)).toHaveLength(1);
        expect(JSON.stringify(links)).not.toContain(data.url.split('#t=')[1]);
        expect((await request(f.agreementId, 'DELETE')).status).toBe(204);
        expect((await request(f.agreementId, 'DELETE')).status).toBe(204);
        const revoked = await getDb()
            .select()
            .from(agreementLinks)
            .where(eq(agreementLinks.agreementVersionId, f.versionId));
        expect(revoked.every((row) => row.revokedAt !== null)).toBe(true);
    });
    it('refuses active versions, unknown agreements and own agreements', async () => {
        const f = await getDb().transaction((tx) => seedAgreement({ tx }));
        const active = await request(f.agreementId);
        expect(active.status).toBe(409);
        expect((await active.json()).error.reason).toBe('AGREEMENT_VERSION_NOT_OFFERED');
        expect((await request(crypto.randomUUID())).status).toBe(404);
        expect((await request(crypto.randomUUID(), 'DELETE')).status).toBe(404);
        expect((await request(f.agreementId, 'POST', {}, f.userId)).status).toBe(403);
    });
    it('serializes concurrent issue requests and leaves exactly one open link', async () => {
        const f = await getDb().transaction((tx) => seedAgreement({ tx, state: 'PENDING' }));
        const responses = await Promise.all([request(f.agreementId), request(f.agreementId)]);
        expect(responses.map((response) => response.status)).toEqual([201, 201]);
        const links = await getDb()
            .select()
            .from(agreementLinks)
            .where(eq(agreementLinks.agreementVersionId, f.versionId));
        expect(links.filter((row) => row.revokedAt === null)).toHaveLength(1);
        expect(links.filter((row) => row.revokeReason === 'REGENERATED')).toHaveLength(1);
    });
});
