import { postTags } from '@repo/db/schemas';
import { LifecycleStatusEnum, PermissionEnum, TagColorEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { PostTagService } from '../../../src/services/tag/post-tag.service';
import type { Actor } from '../../../src/types';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers';

const actor: Actor = {
    id: '00000000-0000-4000-8000-000000004269',
    roles: [],
    permissions: [PermissionEnum.POST_TAG_VIEW]
};

const prefix = 'Post tag sort fixture';
const tags = [
    {
        name: `${prefix} Charlie`,
        slug: 'sort-fixture-alpha',
        lifecycleState: LifecycleStatusEnum.INACTIVE,
        createdAt: new Date('2026-01-02T00:00:00Z')
    },
    {
        name: `${prefix} Alpha`,
        slug: 'sort-fixture-bravo',
        lifecycleState: LifecycleStatusEnum.ARCHIVED,
        createdAt: new Date('2026-01-01T00:00:00Z')
    },
    {
        name: `${prefix} Bravo`,
        slug: 'sort-fixture-charlie',
        lifecycleState: LifecycleStatusEnum.ACTIVE,
        createdAt: new Date('2026-01-03T00:00:00Z')
    }
];

describe('PostTagService.listAdmin ordering in PostgreSQL', () => {
    afterAll(closeServiceTestPool);

    it.each([
        ['name:asc', ['Alpha', 'Bravo', 'Charlie']],
        ['name:desc', ['Charlie', 'Bravo', 'Alpha']],
        ['slug:desc', ['Bravo', 'Alpha', 'Charlie']],
        ['lifecycleState:asc', ['Bravo', 'Charlie', 'Alpha']],
        ['createdAt:desc', ['Bravo', 'Charlie', 'Alpha']]
    ])('applies %s before slicing pages', async (sort, suffixes) => {
        await withServiceTestTransaction(async (tx) => {
            await tx
                .insert(postTags)
                .values(tags.map((tag) => ({ ...tag, color: TagColorEnum.ORANGE })));
            const service = new PostTagService({ logger: createLoggerMock() });
            const query = { search: prefix, sort, pageSize: 2 };

            const first = await service.listAdmin(actor, { ...query, page: 1 }, { tx });
            const second = await service.listAdmin(actor, { ...query, page: 2 }, { tx });

            expect(first.error).toBeUndefined();
            expect(second.error).toBeUndefined();
            expect(first.data?.total).toBe(3);
            expect(second.data?.total).toBe(3);
            const expectedNames = suffixes.map((suffix) => `${prefix} ${suffix}`);
            expect(first.data?.items.map(({ name }) => name)).toEqual(expectedNames.slice(0, 2));
            expect(second.data?.items.map(({ name }) => name)).toEqual(expectedNames.slice(2));
        });
    });
});
