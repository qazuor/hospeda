import {
    type EntityRef,
    type EntityRefType,
    PermissionEnum,
    ResolveEntityRefsInputSchema,
    ResolveEntityRefsOutputSchema
} from '@repo/schemas';
import { resolveEntityRefs } from '@repo/service-core';
import { getActorFromContext } from '../../utils/actor';
import { createAdminRoute } from '../../utils/route-factory';

// Mirror the administrative read routes. Add-ons and both kinds of payment are
// read in subscription inspection; refunds also have their own operations queue.
const readPermissions = {
    accommodation: [PermissionEnum.ACCOMMODATION_VIEW_ALL],
    experience: [PermissionEnum.EXPERIENCE_VIEW_ALL],
    venue: [PermissionEnum.VENUE_VIEW_ALL],
    destination: [PermissionEnum.DESTINATION_VIEW_ALL],
    event: [PermissionEnum.EVENT_VIEW_ALL],
    post: [PermissionEnum.POST_VIEW_ALL],
    user: [PermissionEnum.USER_READ_ALL],
    hostTrade: [PermissionEnum.HOST_TRADE_VIEW_ALL],
    partner: [PermissionEnum.PARTNER_MANAGE],
    subscription: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
    addonInstance: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
    payment: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
    manualPayment: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
    refund: [PermissionEnum.BILLING_REFUND],
    plan: [PermissionEnum.MAINTENANCE_MODE_WRITE]
} satisfies Record<EntityRefType, readonly PermissionEnum[]>;

/** Resolves a mixed batch without querying (or disclosing) denied types. */
export const adminResolveEntityRefsRoute = createAdminRoute({
    method: 'post',
    path: '/resolve',
    summary: 'Resolve entity references (admin)',
    description:
        'Resolves up to 100 references, returning forbidden entries without names or context.',
    tags: ['Entity references'],
    requiredPermissions: [PermissionEnum.ACCESS_PANEL_ADMIN],
    successStatusCode: 200,
    requestBody: ResolveEntityRefsInputSchema,
    responseSchema: ResolveEntityRefsOutputSchema,
    handler: async (ctx, _params, body) => {
        const { permissions } = getActorFromContext(ctx);
        const { refs } = ResolveEntityRefsInputSchema.parse(body);
        const distinct = refs.filter(
            ({ type, id }, index, refs) =>
                refs.findIndex(
                    (ref) => ref.type === type && ref.id.toLowerCase() === id.toLowerCase()
                ) === index
        );
        const canRead = ({ type }: { readonly type: EntityRefType }) =>
            readPermissions[type].every((permission) => permissions.includes(permission));
        const { refFor } = await resolveEntityRefs({ refs: distinct.filter(canRead) });
        return {
            refs: distinct.map(
                (ref): EntityRef =>
                    canRead(ref)
                        ? refFor(ref)
                        : { ...ref, status: 'forbidden', name: null, context: [] }
            )
        };
    }
});
