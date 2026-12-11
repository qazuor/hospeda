import {
    AdminReopenTrialRequestSchema,
    AdminReopenTrialResponseSchema,
    PermissionEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { entityNotFoundError, isSystemActor, ServiceError } from '@repo/service-core';
import { InvalidTrialMachineInputError, reopenTrialByAdmin } from '@repo/verticals';
import { getActorFromContext } from '../../../utils/actor';
import { getClock } from '../../../utils/clock';
import { createErrorResponse } from '../../../utils/response-helpers';
import { createAdminRoute } from '../../../utils/route-factory';
import { getTrialMachinePorts } from '../../../utils/trial/trial-machine-ports';

/** `error.details.reason` of the 409 when the trial is not `TRIAL_EXPIRED` (HOS-2966). */
export const TRIAL_NOT_EXPIRED = 'TRIAL_NOT_EXPIRED';

/**
 * Administrative action 11 through T9 (HOS-2966): reopens another person's
 * expired trial with N days counted from now, a mandatory reason and its own
 * `trial.reopened` audit event. Coverage comes back through the after-commit
 * notice, which republishes the listings unpublished by billing.
 */
export const adminReopenTrialRoute = createAdminRoute({
    method: 'post',
    path: '/reopen',
    summary: 'Reopen an expired trial',
    description:
        "Administrative action 11 (T9): reopens another person's TRIAL_EXPIRED trial with 1 to 365 days counted from now and a mandatory reason. A trial in any other status answers 409 CONFLICT with details.reason TRIAL_NOT_EXPIRED; the actor's own account is refused at step 3.",
    tags: ['Trials'],
    requiredPermissions: [PermissionEnum.TRIAL_EXTEND],
    requestBody: AdminReopenTrialRequestSchema,
    responseSchema: AdminReopenTrialResponseSchema,
    successStatusCode: 200,
    handler: async (ctx, _params, body) => {
        const actor = getActorFromContext(ctx);
        try {
            const result = await reopenTrialByAdmin({
                ...getTrialMachinePorts(),
                clock: getClock().clock,
                input: {
                    ...AdminReopenTrialRequestSchema.parse(body),
                    actorId: actor.id,
                    actorPermissions: actor.permissions,
                    isSystemActor: isSystemActor(actor)
                }
            });
            if (!result.reopened) {
                switch (result.reason) {
                    case 'FORBIDDEN':
                        throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'Forbidden');
                    case 'NO_TRIAL':
                        throw entityNotFoundError({ entityName: 'Trial' });
                    case 'NOT_EXPIRED':
                        return createErrorResponse(
                            {
                                code: 'CONFLICT',
                                message: 'Trial is not expired',
                                reason: TRIAL_NOT_EXPIRED,
                                details: { reason: TRIAL_NOT_EXPIRED, status: result.status }
                            },
                            ctx,
                            409
                        );
                    default: {
                        const neverResult: never = result;
                        throw new Error(`Unhandled trial reopen result: ${String(neverResult)}`);
                    }
                }
            }
            return {
                previousEndsAt: result.previousEndsAt.toISOString(),
                endsAt: result.endsAt.toISOString(),
                totalDays: result.totalDays
            };
        } catch (error) {
            if (error instanceof InvalidTrialMachineInputError) {
                return createErrorResponse(
                    { code: ServiceErrorCode.VALIDATION_ERROR, message: error.message },
                    ctx,
                    400
                );
            }
            throw error;
        }
    }
});
