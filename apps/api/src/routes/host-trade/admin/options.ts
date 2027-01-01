import { buildSearchCondition, HostTradeModel } from '@repo/db';
import { EntityOptionsListSchema, EntityOptionsQuerySchema, PermissionEnum } from '@repo/schemas';
import { createAdminRoute } from '../../../utils/route-factory';

const hostTrades = new HostTradeModel();

/** Minimal, draft-inclusive host trade identities for relation pickers. */
export const adminHostTradeOptionsRoute = createAdminRoute({
    method: 'get',
    path: '/options',
    summary: 'Host trade options (admin lookup)',
    description:
        'Returns host trade identities matching the name, including drafts but excluding deleted records.',
    tags: ['HostTrades'],
    // The same permission as the admin list these identities come from.
    requiredPermissions: [PermissionEnum.HOST_TRADE_VIEW_ALL],
    requestQuery: EntityOptionsQuerySchema.shape,
    responseSchema: EntityOptionsListSchema,
    options: { customRateLimit: { requests: 120, windowMs: 60000 } },
    handler: async (_ctx, _params, _body, query) => {
        const { q, limit } = EntityOptionsQuerySchema.parse(query ?? {});
        const search = q ? buildSearchCondition(q, ['name'], hostTrades.getTable()) : undefined;
        const { items } = await hostTrades.findAll(
            // Unlike PostModel, this model does not drop deleted rows on its own.
            { deletedAt: null },
            { page: 1, pageSize: limit },
            search ? [search] : undefined
        );
        return { items: items.map(({ id, name, slug }) => ({ id, label: name, slug })) };
    }
});
