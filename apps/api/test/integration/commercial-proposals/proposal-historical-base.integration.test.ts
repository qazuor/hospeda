/** HOS-3305: historical grants are admin-only context, never a proposal snapshot. */
import {
    commercialProposalVersions,
    eq,
    getDb,
    planVersionEntitlements,
    planVersionLimits,
    planVersions
} from '@repo/db';
import { CommercialProposalDetailSchema } from '@repo/schemas';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { drawsText, inflatedStreams } from '../../helpers/pdf-text';
import {
    createProposalApp,
    draftBody,
    proposalHeaders,
    proposalsPath,
    seedCatalog,
    seedStaff
} from './fixtures';

let app: ReturnType<typeof createProposalApp>;
let staffId: string;
let catalog: Awaited<ReturnType<typeof seedCatalog>>;
let newVersionId: string | undefined;

beforeAll(async () => {
    vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
    vi.stubEnv('HOSPEDA_DISABLE_AUTH', 'false');
    await testDb.setup();
    validateApiEnv();
    app = createProposalApp();
    staffId = await seedStaff();
    catalog = await seedCatalog();
});

afterAll(async () => {
    if (newVersionId)
        await getDb()
            .update(planVersions)
            .set({ current: false })
            .where(eq(planVersions.id, newVersionId));
    await catalog?.retire();
    vi.unstubAllEnvs();
    await testDb.teardown();
});

it('returns the old unadjusted base after republication without persisting or printing it', async () => {
    const request = (method: string, path: string, body?: unknown) =>
        app.request(`${proposalsPath}${path}`, {
            method,
            headers: proposalHeaders({ id: staffId }),
            ...(body === undefined ? {} : { body: JSON.stringify(body) })
        });
    const created = await request('POST', '', draftBody(catalog.planVersionId));
    expect(created.status).toBe(201);
    const { data: draft } = await created.json();
    const db = getDb();
    await db.transaction(async (tx) => {
        const [old] = await tx
            .select()
            .from(planVersions)
            .where(eq(planVersions.id, catalog.planVersionId));
        if (!old) throw new Error('Expected old plan version');
        await tx.update(planVersions).set({ current: false }).where(eq(planVersions.id, old.id));
        const [next] = await tx
            .insert(planVersions)
            .values({
                planId: old.planId,
                vertical: old.vertical,
                rank: old.rank,
                sellable: true,
                current: true,
                trialDays: 0,
                allowsPause: false
            })
            .returning();
        if (!next) throw new Error('Expected new plan version');
        newVersionId = next.id;
        await tx
            .insert(planVersionEntitlements)
            .values({ planVersionId: next.id, key: 'publish_accommodations' });
        await tx
            .insert(planVersionLimits)
            .values({ planVersionId: next.id, key: 'max_accommodations', value: 8 });
    });

    const response = await request('GET', `/${draft.id}`);
    expect(response.status).toBe(200);
    const detail = CommercialProposalDetailSchema.parse((await response.json()).data);
    expect(detail.draftLineBases).toEqual([
        {
            planVersionId: catalog.planVersionId,
            entitlements: [
                { key: 'publish_accommodations', quota: null },
                { key: 'view_basic_stats', quota: null }
            ],
            limits: [{ key: 'max_accommodations', value: 3 }]
        }
    ]);
    expect(detail.warnings).toContainEqual({ code: 'PLAN_REPUBLISHED', path: 'lines.0' });
    expect(detail.versions[0]?.content.lines[0]?.limits).toEqual([
        { key: 'max_accommodations', value: 4, label: expect.any(String) }
    ]);

    const [stored] = await db
        .select()
        .from(commercialProposalVersions)
        .where(eq(commercialProposalVersions.proposalId, draft.id));
    expect(stored?.content).toEqual(detail.versions[0]?.content);
    expect(JSON.stringify(stored?.content)).not.toContain('draftLineBases');
    const preview = await request('GET', `/${draft.id}/versions/1/pdf`);
    expect(preview.status).toBe(200);
    const bytes = new Uint8Array(await preview.arrayBuffer());
    expect(drawsText(bytes, 'Zulema')).toBe(true);
    // This benefit belongs only to the original base, not to the adjusted draft.
    expect(drawsText(bytes, 'Estadísticas')).toBe(false);
    const readable = `${Buffer.from(bytes).toString('latin1')}\n${inflatedStreams(bytes).toString('latin1')}`;
    expect(readable).not.toContain('draftLineBases');
    expect(readable).not.toContain(catalog.planVersionId);
    const after = await request('GET', `/${draft.id}`);
    const afterDetail = CommercialProposalDetailSchema.parse((await after.json()).data);
    expect(afterDetail.versions[0]?.content).toEqual(stored?.content);
    expect(afterDetail.versions[0]?.document).toBeNull();
});
