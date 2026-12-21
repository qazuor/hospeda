/**
 * HOS-3169: no PUBLIC destination read may serve a destination the public
 * cannot see. A destination is public when it is APPROVED + PUBLIC + ACTIVE +
 * not deleted AND every destination above it is too.
 *
 * The fixture keeps one hidden destination per hidden state (PENDING, PRIVATE,
 * DRAFT, INACTIVE, deleted) PRESENT in the database, twice:
 * - a hidden CITY under the public department (the row itself is hidden);
 * - a public CITY under a hidden DEPARTMENT (an ancestor is hidden).
 * The public department and its public city are the control: they prove the
 * rows exist and the endpoints do serve them.
 *
 * Admin keeps seeing everything (mock-actor headers, test-only).
 */
import { randomUUID } from 'node:crypto';
import { destinations, getDb } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import {
    findCreationDestination,
    listCreationDestinations
} from '../../../src/mcp/tools/listing/listing-creation-catalog';
import { clearCache } from '../../../src/middlewares/cache';
import { validateApiEnv } from '../../../src/utils/env';
import { createTestUser } from '../../e2e/setup/seed-helpers';
import { testDb } from '../../e2e/setup/test-database';

// The admin assertions use the test-only mock-actor headers, which the actor
// middleware only honours when CI is not set.
delete process.env.CI;

type DestinationInsert = typeof destinations.$inferInsert;

const PUBLIC_STATE = {
    moderationState: 'APPROVED',
    visibility: 'PUBLIC',
    lifecycleState: 'ACTIVE'
} as const satisfies Partial<DestinationInsert>;

/** Every hidden state, keyed by a slug-safe label. */
const HIDDEN: Readonly<Record<string, Partial<DestinationInsert>>> = {
    pending: { moderationState: 'PENDING' },
    private: { visibility: 'PRIVATE' },
    draft: { lifecycleState: 'DRAFT' },
    inactive: { lifecycleState: 'INACTIVE' },
    deleted: { deletedAt: new Date('2026-12-01T00:00:00Z') }
};
const HIDDEN_KEYS = Object.keys(HIDDEN);

interface Node {
    readonly id: string;
    readonly slug: string;
    readonly path: string;
    readonly pathIds: string;
}

interface Tree {
    readonly province: Node;
    readonly department: Node;
    readonly city: Node;
    /** Hidden city under the public department, per hidden state. */
    readonly hiddenCity: Readonly<Record<string, Node>>;
    /** Hidden department under the province, per hidden state. */
    readonly hiddenDepartment: Readonly<Record<string, Node>>;
    /** Public city under the hidden department, per hidden state. */
    readonly cityUnderHidden: Readonly<Record<string, Node>>;
}

async function insertNode({
    slug,
    type,
    level,
    parent,
    state = {}
}: {
    readonly slug: string;
    readonly type: 'PROVINCE' | 'DEPARTMENT' | 'CITY';
    readonly level: number;
    readonly parent?: Node;
    readonly state?: Partial<DestinationInsert>;
}): Promise<Node> {
    const path = parent ? `${parent.path}/${slug}` : `/${slug}`;
    const pathIds = parent ? (parent.pathIds ? `${parent.pathIds}/${parent.id}` : parent.id) : '';
    const [row] = await getDb()
        .insert(destinations)
        .values({
            slug,
            name: slug,
            summary: 'Destination seeded for the HOS-3169 public reads test.',
            description: 'Destination seeded for the HOS-3169 public reads test.',
            location: {
                country: 'Argentina',
                state: 'ER',
                coordinates: { lat: '-32.48', long: '-58.23' }
            },
            ...PUBLIC_STATE,
            ...state,
            destinationType: type,
            parentDestinationId: parent?.id ?? null,
            path,
            pathIds,
            level
        })
        .returning({ id: destinations.id });
    if (!row) throw new Error(`seed returned no row for ${slug}`);
    return { id: row.id, slug, path, pathIds };
}

async function seedTree(): Promise<Tree> {
    const s = randomUUID().slice(0, 8);
    const province = await insertNode({ slug: `h3169-prov-${s}`, type: 'PROVINCE', level: 2 });
    const department = await insertNode({
        slug: `h3169-dept-${s}`,
        type: 'DEPARTMENT',
        level: 3,
        parent: province
    });
    const city = await insertNode({
        slug: `h3169-city-${s}`,
        type: 'CITY',
        level: 4,
        parent: department
    });
    const hiddenCity: Record<string, Node> = {};
    const hiddenDepartment: Record<string, Node> = {};
    const cityUnderHidden: Record<string, Node> = {};
    for (const key of HIDDEN_KEYS) {
        hiddenCity[key] = await insertNode({
            slug: `h3169-city-${key}-${s}`,
            type: 'CITY',
            level: 4,
            parent: department,
            state: HIDDEN[key]
        });
        const hiddenDept = await insertNode({
            slug: `h3169-dept-${key}-${s}`,
            type: 'DEPARTMENT',
            level: 3,
            parent: province,
            state: HIDDEN[key]
        });
        hiddenDepartment[key] = hiddenDept;
        cityUnderHidden[key] = await insertNode({
            slug: `h3169-city-under-${key}-${s}`,
            type: 'CITY',
            level: 4,
            parent: hiddenDept
        });
    }
    return { province, department, city, hiddenCity, hiddenDepartment, cityUnderHidden };
}

const adminActor = {
    id: '',
    roles: [RoleEnum.ADMIN],
    permissions: [
        PermissionEnum.ACCESS_PANEL_ADMIN,
        PermissionEnum.ACCESS_API_ADMIN,
        PermissionEnum.DESTINATION_VIEW_ALL
    ]
};

describe('Public destination reads hide hidden destinations (HOS-3169)', () => {
    let app: ReturnType<typeof initApp>;
    let tree: Tree;
    const base = '/api/v1/public/destinations';
    const headers = { 'user-agent': 'vitest' };

    const get = async (url: string) => app.request(url, { headers });
    const getJson = async (url: string) => {
        const res = await get(url);
        expect(res.status).toBe(200);
        const body = await res.json();
        return body.data;
    };
    const slugsOf = (items: ReadonlyArray<{ slug: string }>) => items.map((i) => i.slug).sort();
    /** Deleted PUBLIC rows answer 410 (HOS-117 T-022); every other hidden row 404. */
    const expectedHiddenStatus = (key: string) => (key === 'deleted' ? 410 : 404);

    beforeAll(async () => {
        await testDb.setup();
        await testDb.clean();
        clearCache();
        validateApiEnv();
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        app = initApp();
    });

    beforeEach(async () => {
        tree = await seedTree();
    });

    afterEach(async () => {
        await testDb.clean();
        clearCache();
    });

    afterAll(async () => {
        await testDb.teardown();
    });

    describe('detail by slug, id and path', () => {
        it('serves the public city (control)', async () => {
            expect((await get(`${base}/slug/${tree.city.slug}`)).status).toBe(200);
            expect((await get(`${base}/${tree.city.id}`)).status).toBe(200);
            expect(
                (await get(`${base}/by-path?path=${encodeURIComponent(tree.city.path)}`)).status
            ).toBe(200);
        });

        it.each(HIDDEN_KEYS)('never serves a %s city, and never with 403', async (key) => {
            const city = tree.hiddenCity[key] as Node;
            const expected = expectedHiddenStatus(key);
            expect((await get(`${base}/slug/${city.slug}`)).status).toBe(expected);
            expect((await get(`${base}/${city.id}`)).status).toBe(expected);
            expect(
                (await get(`${base}/by-path?path=${encodeURIComponent(city.path)}`)).status
            ).toBe(expected);
        });

        it.each(HIDDEN_KEYS)('answers 404 for a public city under a %s department', async (key) => {
            const city = tree.cityUnderHidden[key] as Node;
            expect((await get(`${base}/slug/${city.slug}`)).status).toBe(404);
            expect((await get(`${base}/${city.id}`)).status).toBe(404);
            expect(
                (await get(`${base}/by-path?path=${encodeURIComponent(city.path)}`)).status
            ).toBe(404);
            expect((await get(`${base}/${city.id}/breadcrumb`)).status).toBe(404);
        });
    });

    describe('reads built on one destination', () => {
        /** Every public read keyed by a destination id, besides detail and hierarchy. */
        const subReads = (id: string) => [
            `${base}/${id}/stats`,
            `${base}/${id}/summary`,
            `${base}/${id}/accommodations`,
            `${base}/${id}/points-of-interest`,
            `${base}/${id}/weather`
        ];

        it('serves every read of the public city (control)', async () => {
            for (const url of subReads(tree.city.id)) {
                expect({ url, status: (await get(url)).status }).toEqual({ url, status: 200 });
            }
        });

        it.each(
            HIDDEN_KEYS
        )('answers 404 on every read of a public city under a %s department', async (key) => {
            const city = tree.cityUnderHidden[key] as Node;
            for (const url of subReads(city.id)) {
                expect({ url, status: (await get(url)).status }).toEqual({ url, status: 404 });
            }
        });
    });

    describe('public count (GET /api/v1/public/stats)', () => {
        it('counts the public destinations only, like the list total', async () => {
            const list = await getJson(`${base}?pageSize=100`);
            const stats = await getJson('/api/v1/public/stats');
            // Province, department and city; no hidden row, no row under a hidden one.
            expect(slugsOf(list.items)).toEqual(
                [tree.province.slug, tree.department.slug, tree.city.slug].sort()
            );
            expect(list.pagination.total).toBe(3);
            expect(stats.destinations).toBe(list.pagination.total);
        });
    });

    describe('children, descendants and ancestors', () => {
        it('children of the province list only the public department', async () => {
            const data = await getJson(`${base}/${tree.province.id}/children`);
            expect(slugsOf(data.children)).toEqual([tree.department.slug]);
        });

        it('children of the public department list only the public city', async () => {
            const data = await getJson(`${base}/${tree.department.id}/children`);
            expect(slugsOf(data.children)).toEqual([tree.city.slug]);
        });

        it('descendants of the province skip hidden rows and everything under them', async () => {
            const data = await getJson(`${base}/${tree.province.id}/descendants`);
            expect(slugsOf(data.descendants)).toEqual(
                [tree.department.slug, tree.city.slug].sort()
            );
        });

        it('ancestors of the public city are the public chain', async () => {
            const data = await getJson(`${base}/${tree.city.id}/ancestors`);
            expect(data.ancestors.map((a: { slug: string }) => a.slug)).toEqual([
                tree.province.slug,
                tree.department.slug
            ]);
        });

        it.each(HIDDEN_KEYS)('answers 404 on every hierarchy read of a %s node', async (key) => {
            const dept = tree.hiddenDepartment[key] as Node;
            const city = tree.hiddenCity[key] as Node;
            const under = tree.cityUnderHidden[key] as Node;
            for (const url of [
                `${base}/${dept.id}/children`,
                `${base}/${dept.id}/descendants`,
                `${base}/${dept.id}/ancestors`,
                `${base}/${city.id}/ancestors`,
                `${base}/${under.id}/ancestors`,
                `${base}/${under.id}/children`
            ]) {
                expect({ url, status: (await get(url)).status }).toEqual({ url, status: 404 });
            }
        });
    });

    describe('GET /destinations?ancestorId=', () => {
        it('returns the public subtree only, with no hidden id in any path', async () => {
            const data = await getJson(`${base}?ancestorId=${tree.province.id}&pageSize=100`);
            expect(slugsOf(data.items)).toEqual([tree.department.slug, tree.city.slug].sort());
            expect(data.pagination.total).toBe(2);
            const hidden = HIDDEN_KEYS.map((k) => tree.hiddenDepartment[k] as Node);
            for (const item of data.items as Array<{ path?: string; pathIds?: string }>) {
                const exposed = `${item.path ?? ''}|${item.pathIds ?? ''}`;
                for (const node of hidden) {
                    expect(exposed).not.toContain(node.id);
                    expect(exposed).not.toContain(node.slug);
                }
            }
        });

        it.each(HIDDEN_KEYS)('returns nothing under a %s department', async (key) => {
            const dept = tree.hiddenDepartment[key] as Node;
            const data = await getJson(`${base}?ancestorId=${dept.id}&pageSize=100`);
            expect(data.items).toEqual([]);
        });

        it('keeps cities under a hidden ABOVE-ancestor out (hidden province)', async () => {
            const s = randomUUID().slice(0, 8);
            const province = await insertNode({
                slug: `h3169-hprov-${s}`,
                type: 'PROVINCE',
                level: 2,
                state: { moderationState: 'PENDING' }
            });
            const dept = await insertNode({
                slug: `h3169-hprov-dept-${s}`,
                type: 'DEPARTMENT',
                level: 3,
                parent: province
            });
            await insertNode({
                slug: `h3169-hprov-city-${s}`,
                type: 'CITY',
                level: 4,
                parent: dept
            });
            const data = await getJson(`${base}?ancestorId=${dept.id}&pageSize=100`);
            expect(data.items).toEqual([]);
        });

        it('the unfiltered CITY list leaves out hidden cities and cities under hidden departments', async () => {
            const data = await getJson(`${base}?destinationType=CITY&pageSize=100`);
            expect(slugsOf(data.items)).toEqual([tree.city.slug]);
            expect(data.pagination.total).toBe(1);
        });
    });

    describe('MCP listing creation catalog', () => {
        it('accepts the public city and lists it', async () => {
            expect(await findCreationDestination({ id: tree.city.id })).toEqual({
                id: tree.city.id,
                name: tree.city.slug
            });
            const listed = (await listCreationDestinations()) ?? [];
            expect(listed.map((d) => d.id)).toEqual([tree.city.id]);
        });

        it.each(
            HIDDEN_KEYS
        )('rejects a %s city and a city under a department in that state', async (key) => {
            const hidden = tree.hiddenCity[key] as Node;
            const under = tree.cityUnderHidden[key] as Node;
            expect(await findCreationDestination({ id: hidden.id })).toBeUndefined();
            expect(await findCreationDestination({ id: under.id })).toBeUndefined();
        });
    });

    describe('admin keeps seeing everything', () => {
        beforeEach(async () => {
            const user = await createTestUser({
                email: `hos3169-admin-${randomUUID()}@example.test`,
                slug: `hos3169-admin-${randomUUID()}`
            });
            adminActor.id = user.id;
        });

        const adminHeaders = () => ({
            'user-agent': 'vitest',
            accept: 'application/json',
            'x-mock-actor-id': adminActor.id,
            'x-mock-actor-role': adminActor.roles.join(','),
            'x-mock-actor-permissions': JSON.stringify(adminActor.permissions)
        });

        it.each(
            HIDDEN_KEYS
        )('reads a %s city and the children of a department in that state', async (key) => {
            const admin = '/api/v1/admin/destinations';
            const city = tree.hiddenCity[key] as Node;
            const dept = tree.hiddenDepartment[key] as Node;
            const detail = await app.request(`${admin}/${city.id}`, { headers: adminHeaders() });
            expect(detail.status).toBe(200);
            const children = await app.request(`${admin}/${dept.id}/children`, {
                headers: adminHeaders()
            });
            expect(children.status).toBe(200);
            const body = await children.json();
            expect(body.data.children.map((c: { id: string }) => c.id)).toEqual([
                (tree.cityUnderHidden[key] as Node).id
            ]);
        });
    });
});
