/** HOS-3329: HTTP permissions, atomic conversion and its audit record. */
import { commercialProposals, eq, getDb, users } from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { seedProposal } from '../../../../packages/service-core/test/integration/services/commercial-proposal-list.fixtures';
import { initApp } from '../../src/app';
import * as audit from '../../src/utils/audit-logger';
import { validateApiEnv } from '../../src/utils/env';
import { testDb } from '../e2e/setup/test-database';
import { seedAdminAgreementOfferRequest } from './billing-agreement-offer-fixture';

const clock = { now: () => new Date('2027-03-20T12:00:00Z') };
const app = initApp({
    clock,
    paymentProvider: new FakePaymentProvider({ clock, idNamespace: crypto.randomUUID() })
});
const actorId = crypto.randomUUID();
const base = '/api/v1/admin/billing/agreements';
function headers(permission = true) {
    return {
        'user-agent': 'vitest',
        'content-type': 'application/json',
        'x-mock-actor-id': actorId,
        'x-mock-actor-role': 'ADMIN',
        'x-mock-actor-permissions': JSON.stringify([
            PermissionEnum.ACCESS_API_ADMIN,
            PermissionEnum.BILLING_MANAGE_AGREEMENTS,
            ...(permission ? [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE] : [])
        ])
    };
}
const post = (body: unknown, permission = true) =>
    app.request(base, { method: 'POST', headers: headers(permission), body: JSON.stringify(body) });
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
    vi.restoreAllMocks();
    await testDb.clean();
    await testDb.teardown();
});

describe('proposal conversion offer', () => {
    it('orders guest, permission, validation and existence refusals', async () => {
        const guest = await app.request(base, {
            method: 'POST',
            headers: { 'user-agent': 'vitest', 'content-type': 'application/json' },
            body: JSON.stringify({ proposalId: 'invalid' })
        });
        expect(guest.status).toBe(401);
        expect((await post({ proposalId: 'invalid' }, false)).status).toBe(403);
        expect((await post({ proposalId: 'invalid' })).status).toBe(400);
        const request = await seedAdminAgreementOfferRequest();
        expect((await post({ ...request, proposalId: 'invalid' })).status).toBe(400);
        const missing = await post({ ...request, proposalId: crypto.randomUUID() });
        expect(missing.status).toBe(404);
    });

    it('offers once, links the account and audits convert with the proposal id', async () => {
        const request = await seedAdminAgreementOfferRequest();
        const { id } = await seedProposal(getDb(), actorId, {
            versions: [{ validUntil: '2026-04-10' }],
            outcome: 'ACCEPTED'
        });
        const auditSpy = vi.spyOn(audit, 'auditLog');
        const response = await post({ ...request, proposalId: id });
        expect(response.status).toBe(201);
        const body = await response.json();
        const [proposal] = await getDb()
            .select()
            .from(commercialProposals)
            .where(eq(commercialProposals.id, id));
        if (request.customer.kind !== 'EXISTING') throw new Error('Expected existing customer');
        expect(proposal).toMatchObject({
            agreementId: body.data.agreementId,
            linkedUserId: request.customer.userId,
            convertedBy: actorId
        });
        expect(auditSpy).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'update',
                resourceId: id,
                resourceType: 'commercial_proposal',
                metadata: { operation: 'convert' }
            })
        );
        const duplicate = await post({ ...request, proposalId: id });
        expect(duplicate.status).toBe(409);
        expect((await duplicate.json()).error.reason).toBe('PROPOSAL_ALREADY_CONVERTED');
    });
});
