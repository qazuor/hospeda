import {
    AdminAgreementDetailResponseSchema,
    AdminAgreementListResponseSchema,
    PermissionEnum
} from '@repo/schemas';
import { z } from 'zod';
import {
    readAdminAgreement,
    readAdminAgreements
} from '../../../services/billing-agreement/read-admin-agreements.js';
import { getClock } from '../../../utils/clock.js';
import { extractPaginationParams } from '../../../utils/pagination.js';
import { createAdminListRoute, createAdminRoute } from '../../../utils/route-factory.js';

/** Staff list with explicitly declared search and lifecycle filters. */
export const adminListAgreementsRoute = createAdminListRoute({
    method: 'get',
    path: '/',
    summary: 'List commercial agreements',
    description: 'Paginated agreements with current terms and the resolved payer status.',
    tags: ['Billing'],
    requiredPermissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS],
    requestQuery: {
        q: z.string().trim().max(200).optional(),
        status: AdminAgreementDetailResponseSchema.shape.status.optional()
    },
    responseSchema: AdminAgreementListResponseSchema.shape.items.element,
    handler: async (ctx, _params, _body, query) => {
        ctx.header('Cache-Control', 'private, no-store');
        return readAdminAgreements({
            ...extractPaginationParams(query),
            q: query?.q as string | undefined,
            status: query?.status as 'OFFERED' | 'ACTIVE' | 'ENDED' | 'WITHDRAWN' | undefined
        });
    }
});

/** Staff detail exposes state, never authorization link secrets. */
export const adminGetAgreementRoute = createAdminRoute({
    method: 'get',
    path: '/{id}',
    summary: 'Read commercial agreement',
    description:
        'Agreement versions, customer, payer, children, manual installment and link state.',
    tags: ['Billing'],
    requiredPermissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS],
    requestParams: { id: z.string().uuid() },
    responseSchema: AdminAgreementDetailResponseSchema,
    handler: async (ctx, params) => {
        ctx.header('Cache-Control', 'private, no-store');
        return readAdminAgreement({
            agreementId: params.id as string,
            now: getClock().clock.now()
        });
    }
});
