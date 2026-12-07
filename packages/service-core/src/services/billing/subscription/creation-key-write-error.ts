import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import { extractPostgresErrorCause } from '../../../utils';

/**
 * A failed write of a creation key's result, stripped of everything the driver attached
 * (HOS-2728).
 *
 * A Drizzle query error carries the statement's bound parameters in its message and fields,
 * and the stored result holds the payer email the creation was sent with. The repo redactor
 * does not reliably mask every valid address (`anne'marie@…` survived as `anne'[REDACTED]`),
 * so the error is replaced before any logger sees it: the operation name and the SQLSTATE are
 * kept, and no cause, parameter or driver message travels on.
 *
 * @param input.operation - The model write that failed (for example `recordCreationRejected`)
 * @param input.error - What the write threw
 * @returns An `INTERNAL_ERROR` that is safe to log and to rethrow
 */
export function creationKeyWriteFailed(input: {
    readonly operation: string;
    readonly error: unknown;
}): ServiceError {
    const sqlstate = extractPostgresErrorCause(input.error)?.code ?? 'unknown';
    return new ServiceError(
        ServiceErrorCode.INTERNAL_ERROR,
        `Creation key write failed (operation: ${input.operation}, sqlstate: ${sqlstate})`,
        undefined,
        'CREATION_KEY_WRITE_FAILED'
    );
}
