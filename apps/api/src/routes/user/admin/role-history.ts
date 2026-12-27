/**
 * GET /api/v1/admin/users/{id}/role-history (HOS-3799, AC-F7b-5.3).
 *
 * @module routes/user/admin/role-history
 */
import { PermissionEnum, UserIdSchema, UserRoleHistoryEntrySchema } from '@repo/schemas';
import { listUserRoleHistory, ServiceError } from '@repo/service-core';
import { extractPaginationParams, getPaginationResponse } from '../../../utils/pagination';
import { createAdminListRoute } from '../../../utils/route-factory';

/**
 * The roles granted to and revoked from one person, newest first, with who did it, when and why.
 * It asks for the same permission as `GET /{id}/role-grants`.
 */
export const adminGetUserRoleHistoryRoute = createAdminListRoute({
    method: 'get',
    path: '/{id}/role-history',
    summary: 'Get the role changes of a user (admin)',
    description:
        'Returns every role granted to or revoked from the user, newest first, with who did it (null for the system) and why.',
    tags: ['Users'],
    requiredPermissions: [PermissionEnum.USER_READ_ALL],
    requestParams: { id: UserIdSchema },
    responseSchema: UserRoleHistoryEntrySchema,
    handler: async (_ctx, params, _body, query) => {
        const { page, pageSize } = extractPaginationParams(query);
        const result = await listUserRoleHistory({ userId: params.id as string, page, pageSize });
        if (result.error) throw new ServiceError(result.error.code, result.error.message);

        return {
            items: [...(result.data?.items ?? [])],
            pagination: getPaginationResponse(result.data?.total ?? 0, { page, pageSize })
        };
    }
});
