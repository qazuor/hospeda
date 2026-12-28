/**
 * HOS-3319 and HOS-3328 in the register of panel changes (spec section 14): a
 * send leaves its intent and its result there, with field names and no value,
 * and reading the conversion leaves nothing. Brevo's endpoint is replaced.
 */
import { randomUUID } from 'node:crypto';
import { auditLogEntries, eq, getDb } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    createProposalApp,
    draftBody,
    PROPOSAL_PERMISSIONS,
    proposalHeaders,
    proposalsPath,
    seedCatalog,
    seedStaff
} from './fixtures';

// The mock actor headers carry no name or email; a session does.
vi.mock('../../../src/utils/actor', async (importOriginal) => {
    const original = await importOriginal<typeof import('../../../src/utils/actor')>();
    return {
        ...original,
        getActorFromContext: (ctx: Parameters<typeof original.getActorFromContext>[0]) => ({
            ...original.getActorFromContext(ctx),
            name: 'Laura Vega',
            email: 'laura@hospeda.com.ar'
        })
    };
});

const rowsOf = (id: string) =>
    getDb().select().from(auditLogEntries).where(eq(auditLogEntries.targetId, id));

describe('commercial proposals in the panel audit', () => {
    let app: ReturnType<typeof createProposalApp>;
    let staffId: string;
    let catalog: Awaited<ReturnType<typeof seedCatalog>>;
    const provider = vi.fn(
        async (_url: unknown, _init?: unknown) =>
            new Response(JSON.stringify({ messageId: '<ok@brevo>' }), { status: 201 })
    );

    beforeAll(async () => {
        vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
        vi.stubEnv('HOSPEDA_EMAIL_API_KEY', randomUUID());
        vi.stubEnv('HOSPEDA_EMAIL_RECIPIENT_ALLOWLIST', '');
        await testDb.setup();
        validateApiEnv();
        vi.stubGlobal('fetch', provider);
        app = createProposalApp();
        staffId = await seedStaff();
        catalog = await seedCatalog();
    });
    afterAll(async () => {
        await catalog?.retire();
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
        await testDb.teardown();
    });

    const call = async (method: string, path: string, body?: unknown) => {
        const response = await app.request(`${proposalsPath}${path}`, {
            method,
            headers: proposalHeaders({
                id: staffId,
                permissions: [...PROPOSAL_PERMISSIONS, PermissionEnum.BILLING_MANAGE_AGREEMENTS]
            }),
            ...(body === undefined ? {} : { body: JSON.stringify(body) })
        });
        expect(response.status).toBeLessThan(300);
        return (await response.json()).data;
    };
    const issued = async (): Promise<string> => {
        const { id, updatedAt } = await call('POST', '', draftBody(catalog.planVersionId));
        await call('POST', `/${id}/issue`, { expectedUpdatedAt: updatedAt });
        return id;
    };

    it('records a send as an intent and its result, without a value', async () => {
        const id = await issued();
        const body = {
            to: `ana-${randomUUID()}@example.test`,
            subject: 'Asunto reservado',
            bodyJson: {
                type: 'doc',
                content: [
                    { type: 'paragraph', content: [{ type: 'text', text: 'Mensaje reservado' }] }
                ]
            },
            idempotencyKey: randomUUID()
        };

        await call('POST', `/${id}/versions/1/send`, body);

        expect(provider).toHaveBeenCalledOnce();
        const rows = (await rowsOf(id)).filter(({ action }) => action === 'send');
        const intent = rows.find(({ intentId }) => intentId === null);
        const result = rows.find(({ intentId }) => intentId !== null);
        expect(rows).toHaveLength(2);
        const same = {
            actorId: staffId,
            entity: 'commercial-proposals',
            changedFields: ['to', 'subject', 'bodyJson', 'idempotencyKey']
        };
        expect(intent).toMatchObject({ ...same, statusCode: null });
        expect(result).toMatchObject({ ...same, statusCode: 200, intentId: intent?.id });
        const stored = JSON.stringify(rows);
        for (const value of [body.to, body.subject, 'Mensaje reservado', body.idempotencyKey]) {
            expect(stored).not.toContain(value);
        }
    });

    it('records nothing when the conversion is read', async () => {
        const id = await issued();
        await call('POST', `/${id}/outcome`, { versionNumber: 1, outcome: 'ACCEPTED' });
        const before = await rowsOf(id);

        await call('GET', `/${id}/conversion`);

        expect(before.length).toBeGreaterThan(0);
        expect(await rowsOf(id)).toHaveLength(before.length);
    });
});
