import type { ServiceOutput } from '@repo/service-core/types';
import { ServiceError } from '@repo/service-core/types';
import type { Context } from 'hono';
import { createErrorResponse } from '../../../utils/response-helpers';

/** Unwrap results without dropping status or the public business-rule reason. */
export function unwrapScheduleResult<T>(input: { readonly result: ServiceOutput<T> }): T {
    const { result } = input;
    if (result.error) {
        const { code, message, details, reason } = result.error;
        throw new ServiceError(code, message, details, reason);
    }
    return result.data;
}

/** Map schedule-specific rule refusals; the route factory handles ordinary service errors. */
export function scheduleResponse<T>({
    result,
    ctx
}: {
    readonly result: ServiceOutput<T>;
    readonly ctx: Context;
}): T | Response {
    const reason = result.error?.reason;
    if (result.error && reason) {
        if (reason === 'SEND_MODE_NOT_AVAILABLE' || reason === 'SIMULATION_LOCALE_NOT_GENERATED') {
            return createErrorResponse(
                { code: reason, reason, message: result.error.message },
                ctx,
                422
            );
        }
        if (
            reason === 'SCHEDULE_ENDED' ||
            reason === 'SCHEDULE_NOT_ACTIVE' ||
            reason === 'SCHEDULE_NOT_PAUSED'
        ) {
            return createErrorResponse(
                { code: result.error.code, reason, message: result.error.message },
                ctx,
                409
            );
        }
    }
    return unwrapScheduleResult({ result });
}
