/**
 * HOS-3293 through the API: issuing freezes the version and stores the PDF, the
 * download answers the stored bytes with private headers (AC-2.1, AC-3.8), and
 * a draft preview carries the watermark and writes no document row (AC-1.10).
 */
import { createHash } from 'node:crypto';
import { commercialProposalDocuments, commercialProposalVersions, eq, getDb } from '@repo/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { drawsText } from '../../helpers/pdf-text';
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

describe('commercial proposal issue and pdf', () => {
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
    afterEach(() => audit.mockClear());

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

    const body = (overrides: Record<string, unknown> = {}) =>
        draftBody(catalog.planVersionId, overrides);

    const findDocument = async (versionId: string) => {
        const [row] = await getDb()
            .select()
            .from(commercialProposalDocuments)
            .where(eq(commercialProposalDocuments.versionId, versionId));
        return row;
    };

    it('issues the draft and downloads the stored bytes with private headers', async () => {
        const created = await send('POST', '', body());
        expect(created.status).toBe(201);
        const { data } = await created.json();

        const issued = await send('POST', `/${data.id}/issue`, {
            expectedUpdatedAt: data.updatedAt
        });
        expect(issued.status).toBe(200);
        expect((await issued.json()).data).toMatchObject({ versionNumber: 1 });
        expect(proposalAudits()).toContainEqual(
            expect.objectContaining({
                action: 'update',
                metadata: { operation: 'issue', versionNumber: 1 }
            })
        );

        const [version] = await getDb()
            .select()
            .from(commercialProposalVersions)
            .where(eq(commercialProposalVersions.proposalId, data.id));
        if (!version) throw new Error('version missing');
        expect(version).toMatchObject({ status: 'ISSUED' });
        const document = await findDocument(version.id);
        expect(document).toBeTruthy();

        const pdf = await send('GET', `/${data.id}/versions/1/pdf`);
        expect(pdf.status).toBe(200);
        expect(pdf.headers.get('content-type')).toBe('application/pdf');
        expect(pdf.headers.get('cache-control')).toBe('private, no-store');
        expect(pdf.headers.get('content-disposition')).toContain('hospeda-propuesta-');
        const exposed = pdf.headers.get('access-control-expose-headers');
        expect(exposed).toContain('Content-Disposition');
        expect(exposed).toContain('X-Request-ID');
        const bytes = new Uint8Array(await pdf.arrayBuffer());
        expect(createHash('sha256').update(bytes).digest('hex')).toBe(document?.sha256);
        expect(Buffer.from(bytes).equals(Buffer.from(document?.pdf as Buffer))).toBe(true);
    });

    it('previews a draft with a watermark and stores no document row', async () => {
        const created = await send('POST', '', body());
        expect(created.status).toBe(201);
        const { data } = await created.json();

        const preview = await send('GET', `/${data.id}/versions/1/pdf`);
        expect(preview.status).toBe(200);
        expect(preview.headers.get('cache-control')).toBe('private, no-store');
        const bytes = new Uint8Array(await preview.arrayBuffer());
        expect(drawsText(bytes, 'BORRADOR')).toBe(true);

        const [version] = await getDb()
            .select()
            .from(commercialProposalVersions)
            .where(eq(commercialProposalVersions.proposalId, data.id));
        if (!version) throw new Error('version missing');
        expect(version.status).toBe('DRAFT');
        expect(await findDocument(version.id)).toBeUndefined();
    });

    it('answers 409 when the draft changed, and 404 for an unknown version', async () => {
        const created = await send('POST', '', body());
        const { data } = await created.json();

        const stale = await send('POST', `/${data.id}/issue`, {
            expectedUpdatedAt: new Date(0).toISOString()
        });
        expect(stale.status).toBe(409);
        expect((await stale.json()).error.reason).toBe('PROPOSAL_DRAFT_CHANGED');

        const missing = await send('GET', `/${data.id}/versions/99/pdf`);
        expect(missing.status).toBe(404);

        // An out-of-range version number is a shape refusal (400), never a
        // Postgres int4 overflow into a 500; the int4 max is a clean 404.
        const overflow = await send('GET', `/${data.id}/versions/2147483648/pdf`);
        expect(overflow.status).toBe(400);
        const maxInt = await send('GET', `/${data.id}/versions/2147483647/pdf`);
        expect(maxInt.status).toBe(404);
    });
});
