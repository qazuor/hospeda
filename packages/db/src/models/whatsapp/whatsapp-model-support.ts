/**
 * @file whatsapp-model-support.ts
 *
 * Helpers shared by the WhatsApp assistant models (HOS-2185): error wrapping that
 * keeps the original error as `cause` (HOS-1174) and the typed link conflict.
 */

import { DbError } from '../../utils/error.ts';
import { logError, logQuery } from '../../utils/logger.ts';

/** Which unique rule a rejected link insert hit. */
export type WhatsappLinkConflictTarget = 'user' | 'phone';

/**
 * Thrown by `WhatsappLinkModel.createActive` when the user or the phone already
 * has an active link (AC-5). The PostgreSQL error, with its SQLSTATE `23505`,
 * stays reachable as `cause`.
 */
export class WhatsappLinkConflictError extends DbError {
    /** Stable discriminator for callers. */
    public readonly code = 'LINK_CONFLICT' as const;
    /** Whether the user or the phone collided. */
    public readonly conflictsOn: WhatsappLinkConflictTarget;

    constructor(input: {
        readonly params: unknown;
        readonly conflictsOn: WhatsappLinkConflictTarget;
        readonly cause: Error;
    }) {
        super(
            'whatsappLink',
            'createActive',
            input.params,
            `WhatsApp link conflict on ${input.conflictsOn}`,
            input.cause
        );
        // DbError pins the prototype to itself, which would hide this subclass.
        Object.setPrototypeOf(this, WhatsappLinkConflictError.prototype);
        this.name = 'WhatsappLinkConflictError';
        this.conflictsOn = input.conflictsOn;
    }
}

/** Logs a successful query; logging never breaks the operation. */
export function logWhatsappOk(input: {
    readonly entity: string;
    readonly method: string;
    readonly context: unknown;
    readonly result: unknown;
}): void {
    try {
        logQuery(input.entity, input.method, input.context, input.result);
    } catch {}
}

/**
 * Logs a failed query and rethrows it as a {@link DbError} that keeps the
 * original error as `cause`.
 *
 * @throws DbError always.
 */
export function failWhatsappModel(input: {
    readonly entity: string;
    readonly method: string;
    readonly context: unknown;
    readonly error: unknown;
}): never {
    const err = input.error instanceof Error ? input.error : new Error(String(input.error));
    try {
        logError(input.entity, input.method, input.context, err);
    } catch {}
    throw new DbError(input.entity, input.method, input.context, err.message, err);
}

/**
 * Finds a PostgreSQL unique violation (`23505`) in an error chain.
 *
 * @returns The violating `code`/`constraint`, or null when the chain has none.
 */
export function findUniqueViolation(error: unknown): { readonly constraint?: string } | null {
    const seen = new Set<unknown>();
    let current = error;
    while (current && typeof current === 'object' && !seen.has(current)) {
        seen.add(current);
        const candidate = current as { code?: string; constraint?: string; cause?: unknown };
        if (candidate.code === '23505') return { constraint: candidate.constraint };
        current = candidate.cause;
    }
    return null;
}
