/**
 * HOS-4466 (AC-F1-12.2): each admin tag list answers only its own tier, through the
 * real HTTP stack and a real PostgreSQL.
 *
 * The bug: the route forced `type: 'USER'`, but the service validated its input with a
 * schema that did not know `type`, so the filter was dropped and the moderation list
 * also answered the system tags. Those have no owner and the panel refused the page.
 */
import { getDb, inArray, tags } from '@repo/db';
import { PermissionEnum, RoleEnum, TagTypeEnum } from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { actorHeaders, createOwner } from '../listing-publication/publication-routes.helpers';

const app = initApp();

interface ListBody {
    readonly data: {
        readonly items: { id: string; type: string; ownerId: string | null }[];
        readonly pagination: { total: number; totalPages: number; hasNextPage: boolean };
    };
}

describe('admin tag lists (HOS-4466)', () => {
    const ids: Record<TagTypeEnum, string[]> = { USER: [], SYSTEM: [], INTERNAL: [] };
    let moderatorId: string;

    beforeAll(async () => {
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        await testDb.setup();
        validateApiEnv();
    });
    beforeEach(async () => {
        await testDb.clean();
        await getDb().delete(tags);
        const ownerId = (await createOwner()).id;
        moderatorId = (await createOwner()).id;
        for (const type of Object.values(TagTypeEnum)) ids[type] = [];
        // Interleaved in time, so a filter applied after the page would show.
        let minute = 0;
        for (let round = 0; round < 3; round++) {
            for (const type of Object.values(TagTypeEnum)) {
                const id = crypto.randomUUID();
                await getDb()
                    .insert(tags)
                    .values({
                        id,
                        name: `Tag ${type} ${round}`,
                        type,
                        ownerId: type === TagTypeEnum.USER ? ownerId : null,
                        color: 'BLUE',
                        createdAt: new Date(Date.UTC(2026, 0, 1, 0, minute++))
                    });
                ids[type].push(id);
            }
        }
    });
    afterAll(async () => {
        await getDb()
            .delete(tags)
            .where(inArray(tags.id, Object.values(ids).flat()));
        await testDb.teardown();
    });

    async function list(path: string, query = ''): Promise<ListBody['data']> {
        const res = await app.request(`/api/v1/admin/tags/${path}${query}`, {
            headers: actorHeaders({
                id: moderatorId,
                role: RoleEnum.SUPER_ADMIN,
                permissions: Object.values(PermissionEnum)
            })
        });
        expect(res.status, await res.clone().text()).toBe(200);
        return ((await res.json()) as ListBody).data;
    }

    it('moderation answers only user tags, with their total and every page', async () => {
        const first = await list('user', '?page=1&pageSize=2');
        const second = await list('user', '?page=2&pageSize=2');

        expect(first.pagination).toMatchObject({ total: 3, totalPages: 2, hasNextPage: true });
        expect(second.pagination).toMatchObject({ total: 3, totalPages: 2, hasNextPage: false });
        expect([first.items.length, second.items.length]).toEqual([2, 1]);
        const items = [...first.items, ...second.items];
        expect(items.map((item) => item.id).sort()).toEqual([...ids.USER].sort());
        expect(items.every((item) => item.type === 'USER' && item.ownerId !== null)).toBe(true);
    });

    it.each([
        ['system', TagTypeEnum.SYSTEM],
        ['internal', TagTypeEnum.INTERNAL]
    ] as const)('the %s list answers only its own tier', async (path, type) => {
        const { items, pagination } = await list(path);

        expect(items.map((item) => item.id).sort()).toEqual([...ids[type]].sort());
        expect(pagination.total).toBe(3);
    });
});
