/**
 * @file ratchet.ts
 * @description Staged-scoped form of the two shrink-only baseline ratchets
 * (`check-permissive-status-asserts`, HOS-2805 T-4.5, and `check-user-event-delay`,
 * HOS-2809 T-8.5) for the pre-commit runner (HOS-2808, HOS-2799 T-7.1).
 *
 * The CI guards scan the whole tree. Their three verdicts are per file (a count ROSE, a
 * count FELL, a baseline entry is MISSING), so a file's verdict can only change when the
 * file or the baseline changes. Pre-commit therefore checks:
 *
 * - every staged in-scope file (deletions and rename sources included), counted on its
 *   staged content, against the STAGED baseline;
 * - when the baseline itself is staged, every file it names before (HEAD) and after
 *   (index) the change, counted on its index content.
 *
 * Counting uses the CI guard's own exported function, so the predicate is never copied.
 *
 * ## What it cannot see
 *
 * - The CI guards' floor on the number of scanned files (a moved scan root): that is a
 *   repo-wide property, CI only.
 * - The `--update` flow: it only reads the baseline.
 */

import type { GuardContext, GuardEntry, GuardResult } from '../types.js';

/** Shape shared by both baselines. */
interface RatchetBaseline {
    readonly files: Readonly<Record<string, { readonly count: number }>>;
}

/** Inputs of {@link createRatchetGuard}. */
export interface RatchetSpec {
    readonly id: string;
    /** Trigger globs; must cover the baseline path. */
    readonly globs: readonly string[];
    readonly budgetMs: number;
    /** Repo-relative baseline path. */
    readonly baselinePath: string;
    /** Exact scope predicate of the CI guard. */
    readonly inScope: (input: { readonly path: string }) => boolean;
    /** The CI guard's counter. */
    readonly count: (input: { readonly source: string }) => number;
    /** What one counted item is, for messages ("permissive status assertion(s)"). */
    readonly what: string;
    /** How to fix a rise. */
    readonly fix: string;
    /** The CLI that rewrites the baseline (`pnpm check:x --update`). */
    readonly updateCommand: string;
}

function parseBaseline({
    text
}: {
    readonly text: string | null | undefined;
}): RatchetBaseline | null {
    if (text === null || text === undefined) return null;
    const parsed = JSON.parse(text) as Partial<RatchetBaseline>;
    return { files: parsed.files ?? {} };
}

/**
 * Compares the files to check with the staged baseline.
 *
 * @param input - The spec, the guard context
 * @returns The guard result
 */
export function checkRatchet({
    spec,
    context
}: {
    readonly spec: RatchetSpec;
    readonly context: GuardContext;
}): GuardResult {
    const baselineStaged = context.files.some(
        (file) => file.path === spec.baselinePath && file.status !== 'D'
    );
    const baseline = parseBaseline({
        text: context.readIndex({ paths: [spec.baselinePath] }).get(spec.baselinePath)
    });
    if (!baseline) {
        return {
            ok: false,
            messages: [
                `${spec.baselinePath} is missing from the index. Restore it, or create it with: ${spec.updateCommand}`
            ]
        };
    }

    const toCheck = new Set<string>();
    for (const file of context.files) {
        if (spec.inScope({ path: file.path })) toCheck.add(file.path);
    }
    if (baselineStaged) {
        for (const path of Object.keys(baseline.files)) toCheck.add(path);
        const previous = parseBaseline({
            text: context.readHead({ paths: [spec.baselinePath] }).get(spec.baselinePath)
        });
        for (const path of Object.keys(previous?.files ?? {})) toCheck.add(path);
    }
    if (toCheck.size === 0) return { ok: true, messages: [] };

    const staged = new Map(context.files.map((file) => [file.path, file]));
    const unstagedPaths = [...toCheck].filter((path) => !staged.has(path));
    const fromIndex =
        unstagedPaths.length > 0 ? context.readIndex({ paths: unstagedPaths }) : new Map();

    const messages: string[] = [];
    for (const path of [...toCheck].sort()) {
        const file = staged.get(path);
        const source = file ? file.content : (fromIndex.get(path) ?? null);
        // A baseline entry outside the scope is never scanned by CI: it counts 0 there, so
        // CI reports it missing. Count it 0 here too.
        const actual = source === null || !spec.inScope({ path }) ? 0 : spec.count({ source });
        const entry = Object.hasOwn(baseline.files, path) ? baseline.files[path] : undefined;
        const allowed = entry?.count ?? 0;
        if (actual > allowed) {
            messages.push(
                `${path}: ${actual} ${spec.what}, baseline allows ${allowed}. ${spec.fix}`
            );
        } else if (entry && actual === 0) {
            messages.push(
                `${path}: baseline lists ${entry.count} but the file is gone or has none left. Remove the entry (${spec.updateCommand}).`
            );
        } else if (entry && actual < entry.count) {
            messages.push(
                `${path}: improved, ${entry.count} -> ${actual}. Shrink the baseline in this commit (${spec.updateCommand}).`
            );
        }
    }
    return { ok: messages.length === 0, messages };
}

/**
 * Builds a registry entry for one ratchet.
 *
 * @param input.spec - The ratchet description
 */
export function createRatchetGuard({ spec }: { readonly spec: RatchetSpec }): GuardEntry {
    return {
        id: spec.id,
        globs: spec.globs,
        budgetMs: spec.budgetMs,
        run: async (context) => checkRatchet({ spec, context })
    };
}
