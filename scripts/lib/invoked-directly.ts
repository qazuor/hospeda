/**
 * @file invoked-directly.ts
 * @description Whether a script module is the process entry point (`tsx scripts/x.ts`)
 * rather than imported by a test.
 *
 * The naive `import.meta.url === \`file://${process.argv[1]}\`` fails OPEN: the URL is
 * percent-encoded (a space becomes `%20`, non-ASCII is escaped) and is the module's real
 * path, while `argv[1]` is the raw path as typed, possibly through a symlink. Under such a
 * path the two never match, the script's main never runs, and it exits 0 having checked
 * nothing. Comparing real filesystem paths avoids all three.
 */
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Whether the module at `moduleUrl` is the script node was asked to run.
 *
 * @param moduleUrl - The caller's `import.meta.url`
 * @returns `true` when `process.argv[1]` resolves to the same real file
 */
export function invokedDirectly(moduleUrl: string): boolean {
    const entry = process.argv[1];
    if (!entry) return false;
    try {
        return realpathSync(fileURLToPath(moduleUrl)) === realpathSync(resolve(entry));
    } catch {
        return false;
    }
}
