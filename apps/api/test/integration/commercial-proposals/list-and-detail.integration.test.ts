/**
 * HOS-3295: the list and the detail through the API: pages and filters, the
 * catalog warnings (AC-4.8), a 404 with its reason, the same 403 for any id
 * (AC-5.3), private responses and no catalog price.
 */
import { randomUUID } from 'node:crypto';
import { eq, getDb, planVersions } from '@repo/db';
import {
    CommercialProposalDetailSchema,
    CommercialProposalDraftSavedSchema,
    CommercialProposalListItemSchema,
    PermissionEnum
} from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    ADDON_PRICE,
    createProposalApp,
    draftBody,
    PLAN_PRICE,
    proposalHeaders,
    proposalsPath,
    seedCatalog,
    seedStaff
} from './fixtures';

/** Marks the proposals of this file, so the search sees only them. */
const MARK = `Lista${randomUUID().slice(0, 8)}`;

describe('commercial proposal list and detail routes', () => {
    let app: ReturnType<typeof createProposalApp>;
    let staffId: string;
    let catalog: Awaited<ReturnType<typeof seedCatalog>>;
    const ids: string[] = [];

    const get = (path: string, headers = proposalHeaders({ id: staffId })) =>
        app.request(`${proposalsPath}${path}`, { headers });

    beforeAll(async () => {
        vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
        await testDb.setup();
        validateApiEnv();
        app = createProposalApp();
        staffId = await seedStaff();
        catalog = await seedCatalog();
        for (const index of [1, 2, 3]) {
            const response = await app.request(proposalsPath, {
                method: 'POST',
                headers: proposalHeaders({ id: staffId }),
                body: JSON.stringify(
                    draftBody(catalog.planVersionId, { recipientName: `${MARK} ${index}` })
                )
            });
            expect(response.status).toBe(201);
            ids.push(CommercialProposalDraftSavedSchema.parse((await response.json()).data).id);
        }
    });
    afterAll(async () => {
        await catalog?.retire();
        vi.unstubAllEnvs();
        await testDb.teardown();
    });

    const page = async (query: string) => {
        const response = await get(`?q=${MARK}${query}`);
        expect(response.status).toBe(200);
        expect(response.headers.get('cache-control')).toBe('private, no-store');
        const { data } = await response.json();
        return {
            ids: data.items.map((item: unknown) => CommercialProposalListItemSchema.parse(item).id),
            total: data.pagination.total
        };
    };

    it('pages the proposals, newest first', async () => {
        expect(await page('&pageSize=2')).toEqual({ ids: [ids[2], ids[1]], total: 3 });
        expect(await page('&pageSize=2&page=2')).toEqual({ ids: [ids[0]], total: 3 });
    });

    it('filters by status and by search text', async () => {
        expect((await page('&status=DRAFT')).total).toBe(3);
        expect(await page('&status=ISSUED')).toEqual({ ids: [], total: 0 });
        const one = await get(`?q=${encodeURIComponent(`${MARK} 2`)}`);
        expect((await one.json()).data.items.map((item: { id: string }) => item.id)).toEqual([
            ids[1]
        ]);
    });

    it('refuses an unknown parameter or status', async () => {
        expect((await get('?limit2=4')).status).toBe(400);
        expect((await get('?status=LOST')).status).toBe(400);
    });

    it('returns the detail with no warning while the catalog is unchanged', async () => {
        const response = await get(`/${ids[0]}`);

        expect(response.status).toBe(200);
        expect(response.headers.get('cache-control')).toBe('private, no-store');
        const detail = CommercialProposalDetailSchema.parse((await response.json()).data);
        expect(detail).toMatchObject({
            id: ids[0],
            status: 'DRAFT',
            warnings: [],
            defaultEmail: null
        });
        expect(detail.versions[0]).toMatchObject({
            recipientName: `${MARK} 1`,
            createdByName: 'Proposal staff',
            document: null,
            sends: []
        });
    });

    it('answers 404 with its reason for an unknown proposal', async () => {
        const response = await get(`/${randomUUID()}`);

        expect(response.status).toBe(404);
        expect((await response.json()).error).toMatchObject({
            code: 'NOT_FOUND',
            reason: 'PROPOSAL_NOT_FOUND'
        });
    });

    it('answers the same 403 for a real id, an unknown one, the list and a bad query', async () => {
        const denied = proposalHeaders({
            id: staffId,
            permissions: [PermissionEnum.ACCESS_PANEL_ADMIN, PermissionEnum.BILLING_SETTINGS_VIEW]
        });
        const forbidden = async (path: string) => {
            const response = await get(path, denied);
            const { error } = await response.json();
            return { status: response.status, code: error.code, message: error.message };
        };

        const real = await forbidden(`/${ids[0]}`);
        expect(real.status).toBe(403);
        expect(await forbidden(`/${randomUUID()}`)).toEqual(real);
        // Only the route's own gate refuses before reading the id.
        expect(await forbidden('/not-an-id')).toEqual(real);
        expect((await forbidden('')).status).toBe(403);
        expect((await forbidden('?status=LOST')).status).toBe(403);
        expect((await get('', proposalHeaders())).status).toBe(401);
    });

    it('sends no catalog price', async () => {
        const bodies = [
            await (await get(`/${ids[0]}`)).text(),
            await (await get(`?q=${MARK}`)).text()
        ];

        for (const text of bodies) {
            expect(text).toContain(ids[0]);
            expect(text).not.toContain(String(PLAN_PRICE));
            expect(text).not.toContain(String(ADDON_PRICE));
        }
    });

    it('warns a republished plan and changes nothing', async () => {
        const [old] = await getDb()
            .select()
            .from(planVersions)
            .where(eq(planVersions.id, catalog.planVersionId));
        if (!old) throw new Error('seeded version missing');
        await getDb()
            .update(planVersions)
            .set({ current: false })
            .where(eq(planVersions.id, old.id));
        const { id: _id, createdAt: _c, updatedAt: _u, ...copy } = old;
        const [next] = await getDb()
            .insert(planVersions)
            .values({ ...copy, current: true })
            .returning();
        if (!next) throw new Error('new version missing');

        const read = async () =>
            CommercialProposalDetailSchema.parse((await (await get(`/${ids[0]}`)).json()).data);
        const first = await read();
        const second = await read();

        expect(first.warnings).toEqual([{ code: 'PLAN_REPUBLISHED', path: 'lines.0' }]);
        expect(first.versions[0]?.content.lines[0]?.planVersionId).toBe(old.id);
        expect(second.versions[0]?.updatedAt).toEqual(first.versions[0]?.updatedAt);

        await getDb()
            .update(planVersions)
            .set({ current: false })
            .where(eq(planVersions.id, next.id));
    });
});
