import { DbError } from '../../utils/error.ts';
import { logError } from '../../utils/logger.ts';

/**
 * Logs a failed integration-model query and rethrows it as a {@link DbError}.
 *
 * @param input - The model name, the method, the log context and the caught error.
 * @throws DbError always.
 */
export function failIntegrationModel(input: {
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
