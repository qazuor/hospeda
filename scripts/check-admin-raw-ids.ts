/**
 * HOS-4597 (F8.28, AC-F8-4.1): the admin panel does not gain a new place that shows a raw UUID.
 *
 * `scripts/lib/admin-raw-id-sites.ts` reads the panel sources as syntax trees and reports:
 * an id as a JSX child or in a text prop or property (`title`, `label`, `description`,
 * `message`, …), also through a template, `||`, `??`, a ternary, `String(…)` or `.slice(…)`;
 * an id as the fallback of a name (`name ?? id`, also a longer chain); a truncated id; a table
 * column keyed by an id with no cell of its own, or whose `cell`/`widgetRenderer` returns one; a
 * list of ids, or a `.map()` that picks ids, joined with a readable separator; an id handed to
 * `t()`; and "UUID" in the Spanish `admin-*.json`.
 *
 * The places that existed when the rule was written are counted per file in {@link LIST_PATH},
 * and that list only shrinks:
 *
 * 1. a file with more places than its entry fails (a file not on the list has 0);
 * 2. an entry above the one of the BASE branch fails: the list cannot grow in the same change
 *    that adds the place. The base is `CI_BASELINE_SHA`, else the merge-base with
 *    `origin/staging`; a file git takes for renamed keeps the amount of its old name. Only a
 *    base that can be read and has no list skips this rule: the change that creates it.
 *
 * A file with fewer places than its entry fails too, or the free room could be filled again;
 * `--update` lowers the list and never raises it. Some entries are technical ids on purpose (the JSON of an audit entry, logs, the
 * conversation id of the AI playground): they stay listed.
 *
 * ## What it does NOT see
 *
 * - an action taken blind: a button or dialog that names nothing shows no id to catch;
 * - a renamed id (`const reference = row.id`, `row.subject`, `row.key`) or one returned by a
 *   helper (`shortRef(row)`, `formatSubject(row)`);
 * - messages written by the server, which may carry an id inside;
 * - raw JSON (`JSON.stringify(row)`) and objects rendered whole;
 * - anything read from an object named `…errors` (`errors.ownerId` is a field's message);
 * - an id handed to a function other than `t`/`tr`/`translate`/`tPlural`/`tAny`, or to a
 *   component prop with another name (`value`, `reference`, `entityId`);
 * - a column built by a factory, keyed by `id:` alone or `accessorFn`, or a cell that reads
 *   through a call (`getValue()`) or is a function declared elsewhere;
 * - `join()` without a space or `·` in its separator, and a list of ids under another name
 *   (`selected.join(', ')`);
 * - one place swapped for another in the same file: it compares amounts;
 * - a file moved without `git add`: its new name starts at 0.
 *
 * Exit codes: 0 = clean; 1 = a violation, a list or a base that cannot be read, or a scan that
 * read nothing.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findRawIdSites, findUuidCopy, type RawIdSite } from './lib/admin-raw-id-sites.js';
import { invokedDirectly } from './lib/invoked-directly.js';
import { ADMIN_SRC, readShippedSources } from './lib/panel-program.js';

/** The list of known places, relative to the repository root. */
export const LIST_PATH = 'scripts/guards/admin-raw-ids.json';
/** The Spanish catalog, whose `admin-*.json` files are read. */
export const LOCALES_DIR = 'packages/i18n/src/locales/es';
const BASE_REF = 'origin/staging';
const UPDATE = '`pnpm check:admin-raw-ids --update`';

/** How many known places each file has. */
export type RawIdList = Readonly<Record<string, number>>;

/** What the base branch says: its list (`null` when it has none) and the renames since then. */
export interface RawIdBase {
    readonly list: RawIdList | null;
    readonly renames: ReadonlyMap<string, string>;
}

/** The verdict of the check. */
export interface RawIdVerdict {
    readonly failures: readonly string[];
}

const countByFile = (sites: readonly RawIdSite[]): Record<string, number> => {
    const counts: Record<string, number> = {};
    for (const { file } of sites) counts[file] = (counts[file] ?? 0) + 1;
    return counts;
};

/**
 * Compares the places of the tree with the list, and the list with the one of the base.
 */
export function evaluate({
    sites,
    list,
    base
}: {
    readonly sites: readonly RawIdSite[];
    readonly list: RawIdList;
    readonly base: RawIdBase;
}): RawIdVerdict {
    const counts = countByFile(sites);
    const failures: string[] = [];
    for (const [file, count] of Object.entries(counts)) {
        const allowed = list[file] ?? 0;
        if (count <= allowed) continue;
        failures.push(
            [
                `${file}: ${count} place(s) show a raw id and ${LIST_PATH} allows ${allowed}. Show a name instead:`,
                ...sites
                    .filter((site) => site.file === file)
                    .map((site) => `    ${file}:${site.line} — ${site.kind}: ${site.text}`)
            ].join('\n')
        );
    }
    for (const [file, count] of Object.entries(list)) {
        if (base.list) {
            const oldName = base.renames.get(file);
            const inherited =
                oldName !== undefined && list[oldName] === undefined
                    ? base.list[oldName]
                    : undefined;
            const allowed = base.list[file] ?? inherited ?? 0;
            if (count > allowed)
                failures.push(
                    `${LIST_PATH}: ${file} says ${count} and the base branch says ${allowed}. The list only shrinks.`
                );
        }
        if ((counts[file] ?? 0) < count)
            failures.push(
                `${file}: down from ${count} to ${counts[file] ?? 0}. Run ${UPDATE} to lower the list.`
            );
    }
    return { failures };
}

/** Reads the list, refusing any other shape. */
function parseList({ text, from }: { readonly text: string; readonly from: string }): RawIdList {
    const { files } = JSON.parse(text) as { readonly files?: unknown };
    if (typeof files !== 'object' || files === null || Array.isArray(files))
        throw new Error(`"files" of ${from} is not an object`);
    for (const [file, count] of Object.entries(files))
        if (!Number.isInteger(count) || Number(count) <= 0)
            throw new Error(`${from}: the amount of ${file} is not a whole number above 0`);
    return files as RawIdList;
}

const git = ({ repoRoot, args }: { readonly repoRoot: string; readonly args: string[] }): string =>
    execFileSync('git', args, {
        cwd: repoRoot,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe']
    });

/**
 * Reads the list and the renames of the base branch.
 *
 * @throws {Error} When git cannot read the base.
 */
function readBase({
    repoRoot,
    baselineSha
}: {
    readonly repoRoot: string;
    readonly baselineSha: string | undefined;
}): RawIdBase {
    const sha = baselineSha || git({ repoRoot, args: ['merge-base', 'HEAD', BASE_REF] }).trim();
    const hasList = git({ repoRoot, args: ['ls-tree', '--name-only', sha, '--', LIST_PATH] });
    const list = hasList.trim()
        ? parseList({
              text: git({ repoRoot, args: ['show', `${sha}:${LIST_PATH}`] }),
              from: `${LIST_PATH} at ${sha}`
          })
        : null;
    const renames = new Map<string, string>();
    const diff = git({
        repoRoot,
        args: ['diff', '-z', '--name-status', '--find-renames', sha, '--', ADMIN_SRC, LOCALES_DIR]
    }).split('\0');
    for (let index = 0; index < diff.length - 1; ) {
        if ((diff[index] as string).startsWith('R')) {
            renames.set(diff[index + 2] as string, diff[index + 1] as string);
            index += 3;
        } else index += 2;
    }
    return { list, renames };
}

/**
 * Reads every place of the repository that shows an id.
 *
 * @throws {Error} When there is nothing to read: the check would pass without looking.
 */
export function scanRepo({ repoRoot }: { readonly repoRoot: string }): readonly RawIdSite[] {
    const sources = readShippedSources({ root: repoRoot, trees: [ADMIN_SRC] });
    const locales = readdirSync(join(repoRoot, LOCALES_DIR))
        .filter((name) => /^admin-.*\.json$/.test(name))
        .map((name) => ({
            file: `${LOCALES_DIR}/${name}`,
            source: readFileSync(join(repoRoot, LOCALES_DIR, name), 'utf8')
        }));
    if (sources.length === 0) throw new Error(`no source was found in ${ADMIN_SRC}`);
    if (locales.length === 0) throw new Error(`no admin-*.json was found in ${LOCALES_DIR}`);
    return [...findRawIdSites({ files: sources }), ...findUuidCopy({ files: locales })];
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
}: CheckInput): RawIdVerdict & { readonly summary: string } {
    const sites = scanRepo({ repoRoot });
    const list = parseList({
        text: readFileSync(join(repoRoot, LIST_PATH), 'utf8'),
        from: LIST_PATH
    });
    const base = readBase({ repoRoot, baselineSha });
    return {
        ...evaluate({ sites, list, base }),
        summary: `${sites.length} places in ${Object.keys(countByFile(sites)).length} files${base.list ? '' : '; the base has no list yet'}`
    };
}

/** Lowers the list to what the tree has; without a list, writes the first one. */
export function updateList({ repoRoot }: { readonly repoRoot: string }): RawIdList {
    const counts = countByFile(scanRepo({ repoRoot }));
    const path = join(repoRoot, LIST_PATH);
    const current = existsSync(path)
        ? parseList({ text: readFileSync(path, 'utf8'), from: LIST_PATH })
        : counts;
    const files = Object.fromEntries(
        Object.entries(current)
            .map(([file, count]) => [file, Math.min(count, counts[file] ?? 0)] as const)
            .filter(([, count]) => count > 0)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    );
    const $comment =
        'Places of the admin panel that show a raw id, per file (HOS-4597). It only shrinks: pnpm check:admin-raw-ids --update.';
    writeFileSync(path, `${JSON.stringify({ $comment, files }, null, 4)}\n`, 'utf8');
    return files;
}

/** Runs the check, or `--update`, and returns the exit code. */
function main(): number {
    const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    try {
        if (process.argv.includes('--update')) {
            const files = updateList({ repoRoot });
            console.log(`check-admin-raw-ids: ${LIST_PATH} has ${Object.keys(files).length} files`);
            return 0;
        }
        const { failures, summary } = runCheck({
            repoRoot,
            baselineSha: process.env.CI_BASELINE_SHA
        });
        for (const failure of failures) console.error(failure);
        (failures.length ? console.error : console.log)(
            `check-admin-raw-ids: ${failures.length ? 'FAIL' : 'OK'} — ${summary}`
        );
        return failures.length ? 1 : 0;
    } catch (error) {
        console.error(
            `check-admin-raw-ids: FAIL — ${error instanceof Error ? error.message : String(error)}`
        );
        return 1;
    }
}

if (invokedDirectly(import.meta.url)) process.exitCode = main();
