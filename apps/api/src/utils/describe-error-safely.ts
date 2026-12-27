/** What a log may say about an error whose text or fields can hold personal data. */
export interface SafeErrorDescription {
    readonly name: string;
    readonly code?: string;
}

/** Reads a string `code` (a Node, Redis or SQLSTATE code) off an unknown error. */
function readCode(error: unknown): string | undefined {
    if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
    return typeof error.code === 'string' ? error.code : undefined;
}

/**
 * Describes an error by its class and code only (HOS-3795). A failed query quotes its
 * parameters in the message, and a Redis error carries the command arguments, so logging
 * either would copy the email and IP of a sign-in into the general log.
 *
 * @param error - Anything thrown.
 * @returns The error class and, when there is one, its code or the code of its cause.
 */
export function describeErrorSafely(error: unknown): SafeErrorDescription {
    if (!(error instanceof Error)) return { name: 'UnknownError' };
    const code = readCode(error) ?? readCode(error.cause);
    return { name: error.name, ...(code ? { code } : {}) };
}
