import { OwnerRedundantAddonsResponseSchema } from '@repo/schemas';
import { redundantAddonsPorts } from '../../services/billing-addon/redundant-addons.ports';
import { findRedundantPacks } from '../../services/billing-addon/redundant-addons.service';
import { getActorFromContext, isGuestActor } from '../../utils/actor';
import { createErrorResponse } from '../../utils/response-helpers';
import { createProtectedRoute } from '../../utils/route-factory';

/**
 * List the signed-in owner's live add-on packs that no longer help them (HOS-3205).
 * Read-only: cancelling is the owner's choice, through the existing withdrawal route.
 */
export const protectedRedundantAddonsRoute = createProtectedRoute({
    method: 'get',
    path: '/redundant',
    summary: 'List own add-on packs that no longer help',
    description:
        'Returns the live recurring packs the plan already covers or the rubro does not use, each with its reason. Nothing is cancelled.',
    tags: ['Billing addons'],
    responseSchema: OwnerRedundantAddonsResponseSchema,
    handler: async (ctx) => {
        const actor = getActorFromContext(ctx);
        if (isGuestActor(actor))
            return createErrorResponse(
                { code: 'UNAUTHORIZED', message: 'Authentication required' },
                ctx,
                401
            );
        const packs = await findRedundantPacks({ userId: actor.id, ports: redundantAddonsPorts });
        return {
            items: packs.map(({ addonInstanceId, slug, name, targetName, reason }) => ({
                addonInstanceId,
                slug,
                name,
                targetName,
                reason
            }))
        };
    }
});
