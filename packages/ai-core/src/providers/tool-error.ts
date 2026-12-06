/**
 * Model-safe tool failures for `runAgent` (HOS-2185 §6.2).
 *
 * A tool's `execute` can throw anything, including errors whose message holds
 * SQL, hostnames or user data. That message would reach the model as the tool
 * result and land in the persisted tool-call records. This module replaces it
 * with a generic message and keeps the original only as `cause`, for
 * server-side logging.
 *
 * @module ai-core/providers/tool-error
 */

/**
 * Error thrown in place of a tool's own failure. Its `message` is safe to show
 * the model; the original error is `cause`.
 */
export class ToolExecutionError extends Error {
    /** Name of the tool that failed. */
    readonly toolName: string;

    /**
     * @param input - The failing tool's name and the original error.
     */
    constructor(input: { readonly toolName: string; readonly cause: unknown }) {
        super(`Tool ${input.toolName} failed`, { cause: input.cause });
        this.name = 'ToolExecutionError';
        this.toolName = input.toolName;
    }
}
