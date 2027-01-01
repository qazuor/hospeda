import { buildSearchCondition, PostModel } from '@repo/db';
import { EntityOptionsListSchema, EntityOptionsQuerySchema, PermissionEnum } from '@repo/schemas';
import { createAdminRoute } from '../../../utils/route-factory';

const posts = new PostModel();

/** Minimal, draft-inclusive post identities for relation pickers. */
export const adminPostOptionsRoute = createAdminRoute({
    method: 'get',
    path: '/options',
    summary: 'Post options (admin lookup)',
    description:
        'Returns post identities matching the title, including drafts but excluding deleted posts.',
    tags: ['Posts'],
    // The same permission as the admin list these identities come from.
    requiredPermissions: [PermissionEnum.POST_VIEW_ALL],
    requestQuery: EntityOptionsQuerySchema.shape,
    responseSchema: EntityOptionsListSchema,
    options: { customRateLimit: { requests: 120, windowMs: 60000 } },
    handler: async (_ctx, _params, _body, query) => {
        const { q, limit } = EntityOptionsQuerySchema.parse(query ?? {});
        const search = q ? buildSearchCondition(q, ['title'], posts.getTable()) : undefined;
        const { items } = await posts.findAll(
            {},
            { page: 1, pageSize: limit },
            search ? [search] : undefined
        );
        return { items: items.map(({ id, title, slug }) => ({ id, label: title, slug })) };
    }
});
