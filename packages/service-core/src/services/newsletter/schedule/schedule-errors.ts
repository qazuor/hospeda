import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types/index.js';

/** Stable schedule business-rule refusals. */
export type ScheduleErrorReason =
    | 'SEND_MODE_NOT_AVAILABLE'
    | 'SCHEDULE_ENDED'
    | 'SCHEDULE_NOT_PAUSED';

/** Map a schedule rule to the service error contract. */
export function scheduleError({ reason }: { readonly reason: ScheduleErrorReason }): ServiceError {
    const messages: Record<ScheduleErrorReason, string> = {
        SEND_MODE_NOT_AVAILABLE: 'Only automatic newsletter schedules are available',
        SCHEDULE_ENDED: 'Ended schedules cannot be restarted',
        SCHEDULE_NOT_PAUSED: 'The newsletter schedule is not paused'
    };
    return reason === 'SEND_MODE_NOT_AVAILABLE'
        ? new ServiceError(ServiceErrorCode.VALIDATION_ERROR, messages[reason], undefined, reason)
        : new ServiceError(ServiceErrorCode.ALREADY_EXISTS, messages[reason], undefined, reason);
}
