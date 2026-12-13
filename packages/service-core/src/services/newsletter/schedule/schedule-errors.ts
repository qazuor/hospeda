import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types/index.js';

/** Stable schedule business-rule refusals. */
export type ScheduleErrorReason =
    | 'SEND_MODE_NOT_AVAILABLE'
    | 'SCHEDULE_ENDED'
    | 'SCHEDULE_NOT_ACTIVE'
    | 'SCHEDULE_NOT_PAUSED'
    | 'SCHEDULE_VERSION_CONFLICT'
    | 'SCHEDULE_SIMULATION_STALE'
    | 'SCHEDULE_RUN_IN_FLIGHT';

/** Map a schedule rule to the service error contract. */
export function scheduleError({ reason }: { readonly reason: ScheduleErrorReason }): ServiceError {
    const messages: Record<ScheduleErrorReason, string> = {
        SEND_MODE_NOT_AVAILABLE: 'Only automatic newsletter schedules are available',
        SCHEDULE_ENDED: 'The newsletter schedule has ended',
        SCHEDULE_NOT_ACTIVE: 'The newsletter schedule is not active',
        SCHEDULE_NOT_PAUSED: 'The newsletter schedule is not paused',
        SCHEDULE_VERSION_CONFLICT: 'The current newsletter schedule version has changed',
        SCHEDULE_SIMULATION_STALE: 'Run a new simulation before sending a test email',
        SCHEDULE_RUN_IN_FLIGHT: 'A newsletter edition is in progress. Try again after it finishes.'
    };
    return reason === 'SEND_MODE_NOT_AVAILABLE'
        ? new ServiceError(ServiceErrorCode.VALIDATION_ERROR, messages[reason], undefined, reason)
        : new ServiceError(ServiceErrorCode.ALREADY_EXISTS, messages[reason], undefined, reason);
}
