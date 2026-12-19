/**
 * Node heap policy for the build steps hops runs on the VPS.
 *
 * `@repo/schemas` (tsup) exhausts Node's default heap on the VPS and dies with
 * `ERR_WORKER_OUT_OF_MEMORY` (HOS-3159). Every hops step that compiles
 * workspace packages passes its child env through {@link withBuildHeap}.
 */

/** Default old-space ceiling, in MB, for build child processes. */
export const BUILD_HEAP_MB = 3072;

/** Matches `--max-old-space-size` (and the underscore spelling Node accepts). */
const HEAP_FLAG_PATTERN = /--max[-_]old[-_]space[-_]size\b/;

/**
 * Compute the child env that gives a build step an adequate Node heap.
 *
 * Pure. The result carries only the heap option variable; the runner layers it
 * on top of the host env. An existing value is extended, never replaced, and a
 * caller-provided `--max-old-space-size` is respected unchanged.
 *
 * @param input - Optional host env to read the current value from (defaults to the process env).
 * @returns An env record with the resulting `NODE_OPTIONS`.
 */
export function withBuildHeap(
    input: { readonly env?: Readonly<Record<string, string | undefined>> } = {}
): Readonly<Record<string, string>> {
    const existing = (input.env ?? process.env).NODE_OPTIONS?.trim() ?? '';
    if (HEAP_FLAG_PATTERN.test(existing)) {
        return { NODE_OPTIONS: existing };
    }
    const flag = `--max-old-space-size=${BUILD_HEAP_MB}`;
    return { NODE_OPTIONS: existing === '' ? flag : `${existing} ${flag}` };
}
