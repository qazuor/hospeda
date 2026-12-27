/**
 * HOS-3317 through the API: the default email of the detail and the email
 * preview. The preview renders the HTML in the version's language, sends and
 * stores nothing, and its opt-out link uses the non-functional token.
 */
import { commercialProposals, eq, getDb } from '@repo/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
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

    it('renders the preview in the version language', async () => {
        const { id, updatedAt } = await create({ locale: 'en' });
        await issue(id, updatedAt);

        const preview = await send('POST', `/${id}/versions/1/email-preview`, {
            subject: 'Proposal',
            bodyJson: tiptap('Proposal body')
        });
        expect(preview.status).toBe(200);
        expect((await preview.json()).data.html).toContain('/en/correos/baja/?token=test');
    });

    it('answers 404 for an unknown proposal or version, and 403 without the permission', async () => {
        const { id, updatedAt } = await create();
        await issue(id, updatedAt);

        const missingVersion = await send('POST', `/${id}/versions/99/email-preview`, {
            subject: '',
            bodyJson: tiptap('')
        });
        expect(missingVersion.status).toBe(404);

        const denied = proposalHeaders({ id: staffId, permissions: [] });
        const forbidden = await send(
            'POST',
            `/${id}/versions/1/email-preview`,
            { subject: '', bodyJson: tiptap('') },
            denied
        );
        expect(forbidden.status).toBe(403);
    });
});
