/**
 * HOS-4314 (F5.9, AC-F5-2.6): no new API call of the admin panel may take the answer without
 * checking it.
 *
 * `fetchApi({ path, schema })` checks the data against `schema`; without it, the answer is typed
 * and never looked at. The calls that were like that when the rule was written are counted per
 * file in the `files` map of {@link LIST_PATH}, and that map only shrinks:
 *
 * 1. a file with more unchecked calls than the list gives it fails, and so does a file that is
 *    not on the list;
 * 2. an entry above the one of the BASE branch, or missing there, fails: the list cannot grow in
 *    the same change that adds the call.
 *
 * A file with fewer calls than its entry only gets a notice, so migrating a shared factory does
 * not turn other files red. `pnpm check:admin-fetch-schema --update` lowers the list, and never
 * raises it.
 *
 * ## Renamed files
 *
 * A file git takes for renamed since the base inherits the amount its old name has in the list
 * of the base, so moving a screen does not force anyone to write schemas. `--update` moves the
 * entry to the new name, and the check is red until it is run. The old name has to leave the
 * list: with both there, the new one inherits nothing. A file rewritten so much that git does
 * not see the rename is a new file.
 *
 * ## Answers that are not JSON
 *
 * A stream or a download cannot take a schema. The `raw` map lists them, file by file, with how
 * many `adminFetch` calls they are and the reason. It may grow, because the review sees it. It
 * never covers a `fetchApi`, and an entry with more calls than the file has fails.
 *
 * ## The base
 *
 * It is `CI_BASELINE_SHA`, or the merge-base with `origin/staging` when the variable is empty (a
 * local run). When git cannot read it, or cannot tell the renames, the check fails. Only a base
 * that can be read and has no list skips rule 2: that is the change that creates the list.
 *
 * ## What counts as not checked (`scripts/lib/admin-call-schemas.ts`)
 *
 * No `schema`, `undefined` or `null`, an input that is not written in the call, a spread that
 * cannot be read, `fetchApi` handed over as a value, and every `adminFetch` out of `raw`, since
 * it returns the answer as it came. There is no exception by method: a route without a body
 * takes `noContent`. When a wrapper or a factory receives the schema as a parameter, each of its
 * callers counts, in the file of the caller.
 *
 * ## What it does NOT see
 *
 * - a new caller of a wrapper that already takes no schema: the wrapper counts once, whoever
 *   calls it;
 * - whether the schema is the right one, or checks anything (`z.any()`, `z.unknown()`), or came
 *   out `undefined` from a package;
 * - a plain `fetch`, the Better Auth client, or a client named by a string (`api['fetchApi']`);
 * - one call swapped for another in the same file, also when the old one moves to `raw`: it
 *   compares amounts;
 * - whether a call in `raw` really returns something that is not JSON: its reason is for people;
 * - an answer checked by hand after a call without `schema`: it still counts.
 *
 * Exit codes: 0 = clean; 1 = a violation, a list or a base that cannot be read, or a scan that
 * found no calls.
 */
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readUncheckedCalls, type UncheckedCall } from './lib/admin-call-schemas.js';
import {
    type Base,
    type CallCounts,
    LIST_PATH,
    readBase,
    readList,
    type SchemaList
} from './lib/admin-fetch-schema-list.js';
import { invokedDirectly } from './lib/invoked-directly.js';
import { ADMIN_SRC, readShippedSources } from './lib/panel-program.js';

const UPDATE = '`pnpm check:admin-fetch-schema --update`';

/** The verdict of the check. */
export interface SchemaVerdict {
    /** Each one names the file and how to fix it. */
    readonly failures: readonly string[];
    /** Worth telling, never a reason to fail. */
    readonly notices: readonly string[];
}

/** Counts the calls of each file. */
function countByFile({ calls }: { readonly calls: readonly UncheckedCall[] }): CallCounts {
    const counts: Record<string, number> = {};
    for (const { file } of calls) counts[file] = (counts[file] ?? 0) + 1;
    return counts;
}

/** Splits the calls: `raw`, the `adminFetch` of each file; `debt`, what `raw` does not cover. */
function splitCalls({
    calls,
    raw
}: {
    readonly calls: readonly UncheckedCall[];
    readonly raw: SchemaList['raw'];
}): { readonly raw: CallCounts; readonly debt: CallCounts } {
    const rawCounts = countByFile({ calls: calls.filter(({ sender }) => sender === 'adminFetch') });
    const debt = Object.entries(countByFile({ calls })).map(([file, count]) => [
        file,
        count - Math.min(raw[file]?.calls ?? 0, rawCounts[file] ?? 0)
    ]);
    return { raw: rawCounts, debt: Object.fromEntries(debt.filter(([, count]) => count !== 0)) };
}

/** Entries as pairs, sorted by file. */
const inOrder = <T>(entries: Readonly<Record<string, T>>) =>
    Object.entries(entries).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

/** Moves the entries of renamed files to their new names, the way `--update` writes them. */
function moveRenamed({
    list,
    base
}: {
    readonly list: SchemaList;
    readonly base: Base;
}): SchemaList {
    const files = { ...list.files };
    const raw = { ...list.raw };
    for (const [now, before] of base.renames) {
        // A second rename in the same branch: the old name left the list with the first one.
        const count = list.files[before] ?? base.list?.files[before];
        if (files[now] === undefined && count !== undefined) files[now] = count;
        const entry = list.raw[before] ?? base.list?.raw[before];
        if (!raw[now] && entry) raw[now] = entry;
        delete files[before];
        delete raw[before];
    }
    return { files, raw };
}

/**
 * Compares the calls with the list, and the list with the one of the base.
 *
 * @param input - `calls`: the unchecked calls of the tree; `list`: the list of the tree; `base`:
 *   the list of the base and the files renamed since then.
 */
export function evaluate({
    calls,
    list,
    base
}: {
    readonly calls: readonly UncheckedCall[];
    readonly list: SchemaList;
    readonly base: Base;
}): SchemaVerdict {
    const moved = moveRenamed({ list, base });
    const failures: string[] = [];
    const notices: string[] = [];

    // A rename the list does not know yet is one problem with one fix, not a list of them.
    const waiting = new Set<string>();
    const counts = splitCalls({ calls, raw: list.raw });
    for (const [now, before] of base.renames) {
        const inFiles = Boolean(counts.debt[now] && !list.files[now] && moved.files[now]);
        const inRaw = Boolean(counts.raw[now] && !list.raw[now] && moved.raw[now]);
        if (!inFiles && !inRaw) continue;
        waiting.add(now).add(before);
        failures.push(
            `${now}: renamed from ${before}, and ${LIST_PATH} does not have the new name. Run ${UPDATE} to move its entry.`
        );
    }

    // The calls are judged as if the renames were already in the list.
    const { debt, raw } = splitCalls({ calls, raw: moved.raw });
    for (const [file, count] of inOrder(debt)) {
        const allowed = moved.files[file] ?? 0;
        if (count <= allowed) continue;
        failures.push(
            [
                `${file}: ${count} call(s) do not check the answer, and the list allows ${allowed}. Give the new one a \`schema\` (\`noContent\` when the route has no body), or, if it is an \`adminFetch\` whose answer is not JSON, add it to "raw" in ${LIST_PATH} with its reason:`,
                ...calls
                    .filter((call) => call.file === file)
                    .map(({ line, problem }) => `    ${file}:${line} — ${problem}`)
            ].join('\n')
        );
    }
    for (const [file, { calls: listed }] of inOrder(list.raw)) {
        if (waiting.has(file) || listed <= (raw[file] ?? 0)) continue;
        failures.push(
            `${LIST_PATH}: "raw" gives ${file} ${listed} call(s) and it has ${raw[file] ?? 0} \`adminFetch\`. Run ${UPDATE} to take the rest out.`
        );
    }
    if (base.list) {
        for (const [file, count] of inOrder(list.files)) {
            const before = base.renames.get(file);
            const inherited =
                before !== undefined && list.files[before] === undefined
                    ? base.list.files[before]
                    : undefined;
            const allowed = base.list.files[file] ?? inherited ?? 0;
            if (count <= allowed) continue;
            const twice = before !== undefined && list.files[before] !== undefined;
            failures.push(
                `${LIST_PATH}: ${file} says ${count} and the base branch says ${allowed}. The list only shrinks.${twice ? ` Its old name, ${before}, is still there: run ${UPDATE}.` : ''}`
            );
        }
    }
    for (const [file, count] of inOrder(list.files)) {
        if (waiting.has(file) || count <= (debt[file] ?? 0)) continue;
        notices.push(
            `${file}: down from ${count} to ${debt[file] ?? 0}. Run ${UPDATE} to lower the list.`
        );
    }
    return { failures, notices };
}

/**
 * Reads the unchecked calls of the panel.
 *
 * @throws {Error} When no call is found: the reader stopped seeing them.
 */
export function scanPanel({
    repoRoot
}: {
    readonly repoRoot: string;
}): ReturnType<typeof readUncheckedCalls> {
    const files = readShippedSources({ root: repoRoot, trees: [ADMIN_SRC] });
    const result = readUncheckedCalls({ files });
    if (result.read === 0) throw new Error(`no API call was found in ${ADMIN_SRC}`);
    return result;
}

/** The repository to check, and the value of `CI_BASELINE_SHA`, if any. */
interface CheckInput {
    readonly repoRoot: string;
    readonly baselineSha?: string | undefined;
}

/**
 * Runs the whole check on one repository.
 *
 * @throws {Error} When the tree, the list or the base cannot be read.
 */
export function runCheck({
    repoRoot,
    baselineSha
}: CheckInput): SchemaVerdict & { readonly summary: string } {
    const { read, unchecked } = scanPanel({ repoRoot });
    const base = readBase({ repoRoot, baselineSha });
    const list = readList({ repoRoot });
    const { debt } = splitCalls({ calls: unchecked, raw: list.raw });
    const total = Object.values(debt).reduce((sum, count) => sum + count, 0);
    return {
        ...evaluate({ calls: unchecked, list, base }),
        summary: `${read} calls read, ${total} unchecked in ${Object.keys(debt).length} files, ${unchecked.length - total} raw${base.list ? '' : '; the base has no list yet'}`
    };
}

/**
 * Moves the entries of renamed files and lowers the list to what the tree has. It never raises
 * an amount. Without a list, it writes the first one.
 *
 * @returns The list it wrote.
 * @throws {Error} When the tree, the list or the base cannot be read.
 */
export function updateList({ repoRoot, baselineSha }: CheckInput): SchemaList {
    const { unchecked: calls } = scanPanel({ repoRoot });
    const base = readBase({ repoRoot, baselineSha });
    const list = existsSync(join(repoRoot, LIST_PATH))
        ? moveRenamed({ list: readList({ repoRoot }), base })
        : { files: countByFile({ calls }), raw: {} };
    const { debt, raw } = splitCalls({ calls, raw: list.raw });
    const lowered: SchemaList = {
        files: Object.fromEntries(
            inOrder(list.files)
                .map(([file, count]) => [file, Math.min(count, debt[file] ?? 0)] as const)
                .filter(([, count]) => count > 0)
        ),
        raw: Object.fromEntries(
            inOrder(list.raw)
                .map(
                    ([file, { calls: listed, reason }]) =>
                        [file, { calls: Math.min(listed, raw[file] ?? 0), reason }] as const
                )
                .filter(([, entry]) => entry.calls > 0)
        )
    };
    const $comment =
        'Admin API calls that take the answer without a schema, per file (HOS-4314). "files" only shrinks: pnpm check:admin-fetch-schema --update. "raw" is for adminFetch calls whose answer is not JSON, each with its reason.';
    writeFileSync(
        join(repoRoot, LIST_PATH),
        `${JSON.stringify({ $comment, ...lowered }, null, 4)}\n`,
        'utf8'
    );
    return lowered;
}

/** Runs the check, or `--update`, and returns the exit code. */
function main(): number {
    const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    const baselineSha = process.env.CI_BASELINE_SHA;
    try {
        if (process.argv.includes('--update')) {
            const { files, raw } = updateList({ repoRoot, baselineSha });
            console.log(
                `check-admin-fetch-schema: ${LIST_PATH} has ${Object.keys(files).length} files and ${Object.keys(raw).length} raw entries`
            );
            return 0;
        }
        const { failures, notices, summary } = runCheck({ repoRoot, baselineSha });
        for (const notice of notices) console.log(`NOTICE: ${notice}`);
        for (const failure of failures) console.error(failure);
        (failures.length ? console.error : console.log)(
            `check-admin-fetch-schema: ${failures.length ? 'FAIL' : 'OK'} — ${summary}`
        );
        return failures.length ? 1 : 0;
    } catch (error) {
        console.error(
            `check-admin-fetch-schema: FAIL — ${error instanceof Error ? error.message : String(error)}`
        );
        return 1;
    }
}

if (invokedDirectly(import.meta.url)) process.exitCode = main();
