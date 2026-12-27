// Standardized error class for the DB layer

/**
 * Custom error class for database operations, including full context.
 * @class
 * @extends Error
 */
export class DbError extends Error {
    /**
     * The entity (table/model) where the error occurred.
     */
    public entity: string;
    /**
     * The method or action where the error occurred.
     */
    public method: string;
    /**
     * The parameters used in the operation.
     */
    public params: unknown;

    /**
     * Creates a new DbError instance.
     * @param entity - The entity (table/model) name
     * @param method - The method or action name
     * @param params - The parameters used in the operation
     * @param message - The error message
     * @param cause - Optional original error that caused this DbError
     */
    constructor(entity: string, method: string, params: unknown, message: string, cause?: Error) {
        super(message, { cause });
        this.name = 'DbError';
        this.entity = entity;
        this.method = method;
        this.params = params;
        Object.setPrototypeOf(this, DbError.prototype);
    }
}

/**
 * Helper to throw a DbError with full context.
 * @param entity - The entity (table/model) name
 * @param method - The method or action name
 * @param params - The parameters used in the operation
 * @param message - The error message
 * @param cause - Optional original error that caused this DbError
 * @throws {DbError}
 */
export const throwDbError = (
    entity: string,
    method: string,
    params: unknown,
    message: string,
    cause?: Error
): never => {
    throw new DbError(entity, method, params, message, cause);
};

/**
 * Thrown to intentionally abort a transaction. Re-thrown by withTransaction without wrapping in DbError.
 *
 * Use this as a sentinel when a caller needs to roll back a transaction on purpose rather than due to
 * an unexpected database failure. `withTransaction` catches this error and re-throws it as-is so callers
 * can distinguish intentional rollbacks from actual DB errors.
 *
 * @example
 * ```ts
 * await withTransaction(async (tx) => {
 *   const existing = await userModel.findOne({ email }, tx);
 *   if (existing) {
 *     throw new TransactionRollbackError('User already exists');
 *   }
 *   await userModel.create(data, tx);
 * });
 * ```
 */
export class TransactionRollbackError extends Error {
    readonly name = 'TransactionRollbackError';

    /**
     * Creates a new TransactionRollbackError.
     * @param message - Description of why the transaction was rolled back
     * @param cause - Optional underlying error that triggered the rollback decision
     */
    constructor(message = 'Transaction intentionally rolled back', cause?: Error) {
        super(message, { cause });
        Object.setPrototypeOf(this, TransactionRollbackError.prototype);
    }
}

/**
 * Reduces a driver error to a message that is safe to log and rethrow for
 * telemetry writes (HOS-2187).
 *
 * Drizzle's "Failed query" error embeds the statement AND its bound parameters,
 * which for `entity_interactions` / `entity_favorite_activity` are the visitor
 * hash or the pseudonymous account key. Those must reach neither the logs nor
 * Sentry, so only the SQLSTATE code survives (Postgres puts it on the error or on
 * its `cause`).
 *
 * @param error - Whatever the driver or Drizzle threw.
 * @returns An Error carrying a value-free message plus, when known, the SQLSTATE and the
 *   constraint name (`code`, `constraint`), so it can stand in for the original as a `cause`.
 */
export function toSafeDbError(error: unknown): Error {
    const candidates = [error, (error as { cause?: unknown } | null)?.cause];
    let code: string | undefined;
    let constraint: string | undefined;
    for (const candidate of candidates) {
        const value = (candidate as { code?: unknown } | null | undefined)?.code;
        if (typeof value === 'string' && /^[0-9A-Z]{5}$/.test(value)) {
            code = value;
            const name = (candidate as { constraint?: unknown }).constraint;
            constraint = typeof name === 'string' ? name : undefined;
            break;
        }
    }
    const safe = new Error(`database operation failed${code ? ` (SQLSTATE ${code})` : ''}`);
    return code === undefined ? safe : Object.assign(safe, { code, constraint });
}
