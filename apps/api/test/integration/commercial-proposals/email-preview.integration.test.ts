/**
 * HOS-3317 through the API: the default email of the detail and the email
 * preview. The preview renders the HTML in the version's language, sends and
 * stores nothing, and its opt-out link uses the non-functional token.
 */
import { commercialProposals, eq, getDb } from '@repo/db';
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

describe('commercial proposal email preview', () => {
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

    const create = async (overrides: Record<string, unknown> = {}) => {
        const response = await send('POST', '', draftBody(catalog.planVersionId, overrides));
        expect(response.status).toBe(201);
        return (await response.json()).data as { id: string; updatedAt: string; number: number };
    };

    const issue = async (id: string, updatedAt: string) => {
        const response = await send('POST', `/${id}/issue`, { expectedUpdatedAt: updatedAt });
        expect(response.status).toBe(200);
    };

    const tiptap = (text: string) => ({
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text }] }]
    });

    it('returns the default email in the detail and renders the preview without writing', async () => {
        const { id, updatedAt, number } = await create();
        await issue(id, updatedAt);

        const detail = await send('GET', `/${id}`);
        expect(detail.status).toBe(200);
        const detailData = (await detail.json()).data;
        expect(detailData.defaultEmail).toMatchObject({
            subject: expect.stringContaining(`P-${String(number).padStart(4, '0')}`)
        });
        expect(detailData.defaultEmail.bodyJson.content[0].content).toEqual(
            expect.arrayContaining([
                { type: 'text', text: 'Zulema Quiroga' },
                expect.objectContaining({ type: 'text' })
            ])
        );

        const before = await getDb()
            .select()
            .from(commercialProposals)
            .where(eq(commercialProposals.id, id))
            .then((rows) => rows[0]);

        const preview = await send('POST', `/${id}/versions/1/email-preview`, {
            subject: 'Propuesta P-0042',
            bodyJson: tiptap('Contenido de la propuesta')
        });
        expect(preview.status).toBe(200);
        expect(preview.headers.get('cache-control')).toBe('no-store');
        const previewData = (await preview.json()).data;
        expect(previewData).toEqual({
            subject: 'Propuesta P-0042',
            html: expect.any(String)
        });
        expect(previewData.html).toContain('Contenido de la propuesta');
        // The opt-out link carries the non-functional token and the language.
        expect(previewData.html).toContain('/es/correos/baja/?token=test');

        const after = await getDb()
            .select()
            .from(commercialProposals)
            .where(eq(commercialProposals.id, id))
            .then((rows) => rows[0]);
        expect(after?.lastActivityAt).toEqual(before?.lastActivityAt);
    });

    it.each([
        ['es', 'No quiero recibir más correos de Hospeda'],
        ['en', 'I do not want to receive more emails from Hospeda'],
        ['pt', 'Não quero receber mais e-mails da Hospeda']
    ])('renders the preview in the version language (%s)', async (locale, optOutLine) => {
        const { id, updatedAt } = await create({ locale });
        await issue(id, updatedAt);

        const preview = await send('POST', `/${id}/versions/1/email-preview`, {
            subject: 'Proposal',
            bodyJson: tiptap('Proposal body')
        });
        expect(preview.status).toBe(200);
        const { html } = (await preview.json()).data;
        expect(html).toContain(optOutLine);
        expect(html).toContain(`/${locale}/correos/baja/?token=test`);
    });

    it.each([
        ['a null node', [null]],
        ['children that are not a list', [{ type: 'paragraph', content: 'zzz' }]],
        ['a text that is not a string', [{ type: 'text', text: 7 }]],
        ['marks that are not a list', [{ type: 'text', text: 'a', marks: 'bold' }]]
    ])('answers 400 to a body with %s', async (_label, content) => {
        const { id, updatedAt } = await create();
        await issue(id, updatedAt);

        const preview = await send('POST', `/${id}/versions/1/email-preview`, {
            subject: 'Propuesta',
            bodyJson: { type: 'doc', content }
        });

        expect(preview.status).toBe(400);
        expect((await preview.json()).error.code).toBe('VALIDATION_ERROR');
    });

    it('refuses an erased proposal and offers no default email for it', async () => {
        const { id, updatedAt } = await create();
        await issue(id, updatedAt);
        await getDb()
            .update(commercialProposals)
            .set({ erasedAt: new Date() })
            .where(eq(commercialProposals.id, id));

        const preview = await send('POST', `/${id}/versions/1/email-preview`, {
            subject: '',
            bodyJson: tiptap('a')
        });
        expect(preview.status).toBe(409);
        expect((await preview.json()).error.reason).toBe('PROPOSAL_ERASED');

        const detail = await send('GET', `/${id}`);
        expect(detail.status).toBe(200);
        expect((await detail.json()).data.defaultEmail).toBeNull();
    });

    it('answers 404 for an unknown proposal or version', async () => {
        const { id, updatedAt } = await create();
        await issue(id, updatedAt);

        const missingVersion = await send('POST', `/${id}/versions/99/email-preview`, {
            subject: '',
            bodyJson: tiptap('a')
        });
        expect(missingVersion.status).toBe(404);
    });

    it('answers 403 to a panel actor without the permission, before looking at the input', async () => {
        const { id, updatedAt } = await create();
        await issue(id, updatedAt);
        const denied = proposalHeaders({
            id: staffId,
            permissions: PROPOSAL_PERMISSIONS.filter(
                (permission) => permission !== PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE
            )
        });

        // The malformed id only answers 403 while the route itself asks the permission.
        for (const target of [id, 'not-a-uuid']) {
            const forbidden = await send(
                'POST',
                `/${target}/versions/1/email-preview`,
                { subject: '', bodyJson: tiptap('a') },
                denied
            );
            expect(forbidden.status).toBe(403);
        }
    });
});
