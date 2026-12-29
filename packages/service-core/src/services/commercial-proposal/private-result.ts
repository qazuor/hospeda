/**
 * @module services/commercial-proposal/private-result
 *
 * Hands the result of an operation out without logging it (HOS-3250, spec
 * section 17). `runWithLoggingAndValidation` serializes whatever its callback
 * returns, and a proposal's result holds names, amounts, messages or a PDF.
 */

import type { ServiceOutput } from '../../types/index.js';

/** Keeps one result aside while only its summary goes through the log. */
export interface PrivateResult<T> {
    /** Keeps the value and returns the summary, the only part that is logged. */
    keep<L>(value: T, summary: L): L;
    /** The kept value, or the error of the run. */
    output(result: ServiceOutput<unknown>): ServiceOutput<T>;
}

/**
 * Creates the holder of one operation's private result.
 *
 * @returns A holder to `keep` the value in the callback and read its `output`
 */
export function createPrivateResult<T>(): PrivateResult<T> {
    let kept: T | undefined;
    return {
        keep: (value, summary) => {
            kept = value;
            return summary;
        },
        // A successful run always went through the callback, which keeps it.
        output: (result) => (result.error ? { error: result.error } : { data: kept as T })
    };
}
