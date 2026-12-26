import { postTags } from '@repo/db/schemas';
import { LifecycleStatusEnum, PermissionEnum, ServiceErrorCode, TagColorEnum } from '@repo/schemas';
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

    it.each([
        'lifecycleState:asc',
        'createdAt:desc'
    ])('shows every tag once when %s ties across pages', async (sort) => {
        await withServiceTestTransaction(async (tx) => {
            const total = 45;
            const pageSize = 10;
            await tx.insert(postTags).values(
                Array.from({ length: total }, (_, index) => ({
                    name: `${prefix} tie ${index}`,
                    slug: `sort-fixture-tie-${index}`,
                    lifecycleState: LifecycleStatusEnum.ACTIVE,
                    createdAt: new Date('2026-01-01T00:00:00Z'),
                    color: TagColorEnum.ORANGE
                }))
            );
            const service = new PostTagService({ logger: createLoggerMock() });
            const ids: string[] = [];

            for (let page = 1; page <= Math.ceil(total / pageSize); page++) {
                const result = await service.listAdmin(
                    actor,
                    { search: `${prefix} tie`, sort, page, pageSize },
                    { tx }
                );
                ids.push(...(result.data?.items.map(({ id }) => id) ?? []));
            }

            expect(ids).toHaveLength(total);
            expect(ids).toEqual([...ids].sort());
        });
    });

    it('rejects a sort field that does not exist', async () => {
        await withServiceTestTransaction(async (tx) => {
            const service = new PostTagService({ logger: createLoggerMock() });

            await expect(
                service.listAdmin(actor, { sort: 'foo:asc' }, { tx })
            ).rejects.toMatchObject({ code: ServiceErrorCode.VALIDATION_ERROR });
        });
    });
});
