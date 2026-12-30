import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import { extractPostgresErrorCause } from '../../../utils/postgres-error-cause';

/** Removes query parameters and causes, retaining only SQLSTATE; business errors pass through. */
export function mapAgreementQueryError(
    error: unknown,
    reason = 'AGREEMENT_ACCOUNT_WRITE_FAILED'
): never {
    const cause = extractPostgresErrorCause(error);
    if (cause || (error instanceof Error && 'params' in error)) {
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            `Agreement customer query failed (sqlstate: ${cause?.code ?? 'unknown'})`,
            undefined,
            reason
        );
    }
    throw error;
}
