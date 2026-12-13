/**
 * Outcome logging for the transactional auth emails (password reset and
 * verification), HOS-2936.
 *
 * `sendAppEmail` reports `success: true` both when the provider accepted the
 * message and when the recipient allowlist dropped every recipient
 * (`skipped: true`). Logging "dispatched to provider" on `success` alone
 * therefore claimed a send that never happened on staging.
 *
 * @module lib/auth-email-log
 */

import type { SendEmailResult } from '@repo/email';

/** Minimal logger surface needed here (satisfied by `@repo/logger` instances). */
export interface AuthEmailLogger {
    readonly info: (fields: Record<string, unknown>, message: string) => void;
    readonly warn: (fields: Record<string, unknown>, message: string) => void;
}

/** Input for {@link logAuthEmailOutcome}. */
export interface LogAuthEmailOutcomeInput {
    readonly logger: AuthEmailLogger;
    /** Send result from `sendAppEmail`. */
    readonly result: SendEmailResult;
    /** Account the email was meant for. */
    readonly userId: string;
    /** Recipient address. Only its domain is ever logged. */
    readonly email: string;
    /** Capitalised email kind, e.g. `Password reset` or `Verification`. */
    readonly label: string;
}

/**
 * Logs what really happened to an auth email: sent, dropped by the recipient
 * allowlist, or failed. The full address is never logged, only its domain.
 *
 * @param input - Logger, send result and the recipient/account identifiers
 */
export function logAuthEmailOutcome(input: LogAuthEmailOutcomeInput): void {
    const { logger, result, userId, email, label } = input;
    if (!result.success) {
        logger.warn({ userId, error: result.error }, `Failed to send ${label.toLowerCase()} email`);
        return;
    }
    if (result.skipped) {
        const recipientDomain = email.slice(email.lastIndexOf('@') + 1).toLowerCase();
        logger.warn(
            { userId, recipientDomain },
            `${label} email NOT sent: dropped by recipient allowlist`
        );
        return;
    }
    logger.info({ userId }, `${label} email dispatched to provider`);
}
