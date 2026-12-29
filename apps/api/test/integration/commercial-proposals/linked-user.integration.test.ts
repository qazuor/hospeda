/**
 * HOS-3298 through the API: linking and unlinking an account stores only the
 * id, refuses an unknown account with 404 and a converted proposal with 409, keeps `last_activity_at` unchanged,
 * and the ON DELETE SET NULL leaves the link empty when the account is deleted.
 */
import { randomUUID } from 'node:crypto';
import { agreements, commercialProposals, eq, getDb, users } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    createProposalApp,
    draftBody,
    proposalHeaders,
    proposalsPath,
    seedCatalog,
    seedStaff
} from './fixtures';

const audit = vi.hoisted(() => vi.fn());
vi.mock('../../../src/utils/audit-logger', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    auditLog: audit
}));

const proposalAudits = () =>
    audit.mock.calls
        .map(([entry]) => entry)
        .filter((entry) => entry.resourceType === 'commercial_proposal');

describe('commercial proposal linked user', () => {
    let app: ReturnType<typeof createProposalApp>;
    let staffId: string;
    let catalog: Awaited<ReturnType<typeof seedCatalog>>;

    beforeAll(async () => {
        vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
        await testDb.setup();
        validateApiEnv();
        app = createProposalApp();
        staffId = await seedStaff();
        catalog = await seedCatalog();
    });
    afterEach(() => audit.mockClear());
    afterAll(async () => {
        await catalog?.retire();
        vi.unstubAllEnvs();
        await testDb.teardown();
    });

    const send = (
        method: string,
        path: string,
        body?: unknown,
        headers = proposalHeaders({ id: staffId })
    ) =>
        app.request(`${proposalsPath}${path}`, {
            method,
            headers,
            ...(body === undefined ? {} : { body: JSON.stringify(body) })
        });

    const create = async () => {
        const response = await send('POST', '', draftBody(catalog.planVersionId));
        expect(response.status).toBe(201);
        return (await response.json()).data as { id: string };
    };

    const findProposal = async (id: string) => {
        const [row] = await getDb()
            .select()
            .from(commercialProposals)
            .where(eq(commercialProposals.id, id));
        if (!row) throw new Error('proposal missing');
        return row;
    };

    it('links and unlinks an account, storing only its id and no activity', async () => {
        const { id } = await create();
        const before = await findProposal(id);
        const customerId = await seedStaff();
        audit.mockClear();

        const linked = await send('PUT', `/${id}/linked-user`, { userId: customerId });
        expect(linked.status).toBe(200);
        expect((await linked.json()).data).toEqual({ id, number: before.number });

        const after = await findProposal(id);
        expect(after.linkedUserId).toBe(customerId);
        expect(after.lastActivityAt).toEqual(before.lastActivityAt);
        expect(proposalAudits()).toEqual([
            expect.objectContaining({ action: 'update', metadata: { operation: 'link_user' } })
        ]);
        expect(JSON.stringify(proposalAudits())).not.toContain(customerId);

        const unlinked = await send('PUT', `/${id}/linked-user`, { userId: null });
        expect(unlinked.status).toBe(200);
        expect((await findProposal(id)).linkedUserId).toBeNull();
        expect(proposalAudits()[1]).toMatchObject({
            action: 'update',
            metadata: { operation: 'unlink_user' }
        });
    });

    it('refuses an unknown account with 404 and never creates one', async () => {
        const { id } = await create();
        const unknown = randomUUID();
        audit.mockClear();

        const refused = await send('PUT', `/${id}/linked-user`, { userId: unknown });

        expect(refused.status).toBe(404);
        expect((await refused.json()).error.reason).toBe('PROPOSAL_USER_NOT_FOUND');
        expect((await findProposal(id)).linkedUserId).toBeNull();
        expect(proposalAudits()).toEqual([]);
    });

    it('refuses to relink or unlink a converted proposal with 409', async () => {
        const { id } = await create();
        const customerId = await seedStaff();
        await send('PUT', `/${id}/linked-user`, { userId: customerId });
        const [agreement] = await getDb()
            .insert(agreements)
            .values({
                customerUserId: customerId,
                tradeName: 'Acuerdo convertido',
                status: 'ACTIVE',
                createdBy: staffId
            })
            .returning({ id: agreements.id });
        // Phase 5 has no route yet: this is what the conversion stores.
        await getDb()
            .update(commercialProposals)
            .set({ agreementId: agreement?.id, convertedAt: new Date(), convertedBy: staffId })
            .where(eq(commercialProposals.id, id));
        audit.mockClear();

        for (const userId of [await seedStaff(), null]) {
            const refused = await send('PUT', `/${id}/linked-user`, { userId });

            expect(refused.status).toBe(409);
            expect((await refused.json()).error).toMatchObject({
                code: 'ALREADY_EXISTS',
                reason: 'PROPOSAL_ALREADY_CONVERTED'
            });
        }
        expect((await findProposal(id)).linkedUserId).toBe(customerId);
        expect(proposalAudits()).toEqual([]);
    });

    it('answers 403 to an actor without the permission, for any id', async () => {
        const { id } = await create();
        const denied = proposalHeaders({
            id: staffId,
            permissions: [PermissionEnum.ACCESS_PANEL_ADMIN]
        });

        const real = await send('PUT', `/${id}/linked-user`, { userId: null }, denied);
        const unknown = await send('PUT', `/${randomUUID()}/linked-user`, { userId: null }, denied);

        expect(real.status).toBe(403);
        expect(unknown.status).toBe(403);
    });

    it('leaves the link empty when the account is deleted (ON DELETE SET NULL)', async () => {
        const { id } = await create();
        const customerId = await seedStaff();
        await send('PUT', `/${id}/linked-user`, { userId: customerId });
        expect((await findProposal(id)).linkedUserId).toBe(customerId);

        await getDb().delete(users).where(eq(users.id, customerId));

        expect((await findProposal(id)).linkedUserId).toBeNull();
    });
});
