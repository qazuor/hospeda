/**
 * HOS-4312 (F5.3, AC-F5-6.3): the almost identical files of the admin panel may not grow.
 *
 * It groups the files of `apps/admin/src` that are at least 80 % the same and counts the
 * REDUNDANT lines: those of each group but its longest file. It fails when the total is above the
 * limit in {@link LIMIT_PATH}, even by one line. Below it, it passes and says the limit can be
 * lowered: `pnpm check:admin-duplicates --update`, which never raises it.
 *
 * ## The two numbers
 *
 * - `admin-duplicates-origin.json` is where the phase started and what its 40 % goal is measured
 *   against. It is never edited. It is the output of this script over the commit the epic was
 *   written on, without the files phase F3 deletes (its `excluded` list), and it is made again
 *   with: `pnpm exec tsx scripts/check-admin-duplicates.ts --ref <its ref> --exclude-from
 *   scripts/guards/admin-duplicates-origin.json`.
 * - `admin-duplicates-baseline.json` is the limit. It only goes down.
 *
 * Both are compared with the ones of the base branch (`CI_BASELINE_SHA`, or the merge-base with
 * `origin/staging` in a local run): a higher limit or a different origin fails. A base that
 * cannot be read fails too; one without the files is the change that adds them.
 *
 * ## How files are compared (`scripts/lib/near-duplicates.ts`)
 *
 * By lines, after removing comments and blank lines and replacing every text and every entity
 * name (`Amenity`, `eventTags`) with a mark. Lines are counted after that, so a comment never
 * moves the total. Two files are alike when 80 % of their lines are the same in the same order,
 * and a group joins every file alike to another of the group.
 *
 * ## What it does NOT see
 *
 * - a copied piece inside two files that differ in the rest, or a copy split over several files;
 * - copies whose lines were reordered, or broken differently because a name is longer;
 * - copies that differ in an entity word that is not in the list of the module, or in any other
 *   identifier, when that touches more than 20 % of the lines;
 * - files with fewer than 15 lines, tests, generated files, styles, and anything outside
 *   `apps/admin/src`;
 * - one group that grows while another shrinks by the same: it compares totals;
 * - whether two alike files should be one: it counts, it does not judge.
 *
 * A pair near the threshold can enter with a small edit and add a whole file to the total. The
 * failure names the groups that changed since the base.
 *
 * Exit codes: 0 = within the limit; 1 = above it, or anything that cannot be read.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { invokedDirectly } from './lib/invoked-directly.js';
import {
    type DuplicateGroup,
    type DuplicateReport,
    findNearDuplicates,
    type MeasuredFile
} from './lib/near-duplicates.js';
import { ADMIN_SRC, readShippedSources } from './lib/panel-program.js';

/** Where the phase started. Never edited. */
export const ORIGIN_PATH = 'scripts/guards/admin-duplicates-origin.json';
/** The limit. It only goes down. */
export const LIMIT_PATH = 'scripts/guards/admin-duplicates-baseline.json';

/** A scan with fewer files means the panel moved, not that it has no duplicates. */
const MIN_SCANNED_FILES = 1000;
const BASE_REF = 'origin/staging';
const UPDATE = '`pnpm check:admin-duplicates --update`';

/** The totals of a measure. */
export interface DuplicateTotals {
    readonly groups: number;
    readonly files: number;
    readonly redundantLines: number;
}

const totalsOf = (report: DuplicateReport): DuplicateTotals => ({
    groups: report.groups.length,
    files: report.duplicatedFiles,
    redundantLines: report.redundantLines
});

/** Runs git in the repository. */
function git({
    repoRoot,
    args,
    input
}: {
    readonly repoRoot: string;
    readonly args: readonly string[];
    readonly input?: string;
}): Buffer {
    return execFileSync('git', args, {
        cwd: repoRoot,
        input,
        maxBuffer: 256 * 1024 * 1024,
        stdio: ['pipe', 'pipe', 'pipe']
    });
}

/** Whether a path is code of the panel, and not a test nor generated. */
const isMeasured = (file: string): boolean =>
    /\.tsx?$/.test(file) && !/(?:\.(?:test|spec|gen|d)\.|\/__tests__\/)/.test(file);

/** Reads the panel as it was in a commit, without a checkout. */
function readSourcesAt({
    repoRoot,
    ref
}: {
    readonly repoRoot: string;
    readonly ref: string;
}): readonly MeasuredFile[] {
    const files = git({
        repoRoot,
        args: ['ls-tree', '-r', '-z', '--name-only', `${ref}^{commit}`, '--', ADMIN_SRC]
    })
        .toString('utf8')
        .split('\0')
        .filter(isMeasured);
    const answer = git({
        repoRoot,
        args: ['cat-file', '--batch'],
        input: files.map((file) => `${ref}:${file}\n`).join('')
    });
    // For each file: `<sha> blob <bytes>`, a line break, the text and another line break.
    let at = 0;
    return files.map((file) => {
        const end = answer.indexOf('\n', at);
        const [, type, size] = answer.toString('utf8', at, end).split(' ');
        if (type !== 'blob') throw new Error(`git cannot read ${file} at ${ref}`);
        const start = end + 1;
        at = start + Number(size) + 1;
        return { file, source: answer.toString('utf8', start, start + Number(size)) };
    });
}

/**
 * Measures the panel on disk, or at a commit.
 *
 * @param input.repoRoot - Absolute repository root
 * @param input.ref - Commit to read instead of the files on disk
 * @param input.excluded - Paths to leave out; each one has to exist
 * @param input.minScanned - Trust floor override for the small trees of the tests
 * @returns The groups of alike files and their totals
 * @throws {Error} When it sees too few files or an excluded path is not there
 */
export function measurePanel({
    repoRoot,
    ref,
    excluded = [],
    minScanned = MIN_SCANNED_FILES
}: {
    readonly repoRoot: string;
    readonly ref?: string | undefined;
    readonly excluded?: readonly string[];
    readonly minScanned?: number;
}): DuplicateReport {
    const all = ref
        ? readSourcesAt({ repoRoot, ref })
        : readShippedSources({ root: repoRoot, trees: [ADMIN_SRC] }).filter(({ file }) =>
              isMeasured(file)
          );
    const known = new Set(all.map(({ file }) => file));
    const unknown = excluded.filter((file) => !known.has(file));
    if (unknown.length > 0)
        throw new Error(`excluded files that do not exist: ${unknown.join(', ')}`);
    const left = new Set(excluded);
    const files = all.filter(({ file }) => !left.has(file));
    if (files.length < minScanned)
        throw new Error(`scanned only ${files.length} files of ${ADMIN_SRC} (floor ${minScanned})`);
    return findNearDuplicates({ files });
}

/** The limit written in a file. */
function parseLimit({ text, from }: { readonly text: string; readonly from: string }): number {
    const { redundantLines } = JSON.parse(text) as Partial<DuplicateTotals>;
    if (!Number.isInteger(redundantLines) || Number(redundantLines) < 0)
        throw new Error(`${from} has no redundantLines`);
    return Number(redundantLines);
}

/** What the base branch says. Each part is null when the base does not have the file yet. */
export interface DuplicatesBase {
    readonly sha: string;
    readonly limit: number | null;
    readonly origin: string | null;
}

/**
 * Reads the limit and the origin of the base branch.
 *
 * @param input - `repoRoot`; `baselineSha`: the base, or empty to use the merge-base
 * @returns The base commit and what its two files say
 * @throws {Error} When the base cannot be read
 */
export function readDuplicatesBase({
    repoRoot,
    baselineSha
}: {
    readonly repoRoot: string;
    readonly baselineSha?: string | undefined;
}): DuplicatesBase {
    const ask = (...args: readonly string[]) => git({ repoRoot, args }).toString('utf8');
    try {
        const sha = baselineSha || ask('merge-base', 'HEAD', BASE_REF).trim();
        const read = (path: string): string | null =>
            ask('ls-tree', '--name-only', `${sha}^{commit}`, '--', path).trim() === ''
                ? null
                : ask('show', `${sha}:${path}`);
        const limit = read(LIMIT_PATH);
        return {
            sha,
            limit:
                limit === null
                    ? null
                    : parseLimit({ text: limit, from: `${LIMIT_PATH} of the base` }),
            origin: read(ORIGIN_PATH)
        };
    } catch (error) {
        const [reason] = (error instanceof Error ? error.message : String(error)).split('\n');
        throw new Error(`the base ${baselineSha || BASE_REF} cannot be read (${reason})`);
    }
}

/** The groups that are not the same in both measures, or that got longer. */
export function grownGroups({
    before,
    now
}: {
    readonly before: DuplicateReport;
    readonly now: DuplicateReport;
}): readonly DuplicateGroup[] {
    const known = new Map(before.groups.map((group) => [group.files.join('\n'), group]));
    return now.groups.filter((group) => {
        const same = known.get(group.files.join('\n'));
        return !same || same.redundantLines < group.redundantLines;
    });
}

/** The verdict of the check. */
export interface DuplicatesVerdict {
    readonly failures: readonly string[];
    readonly notices: readonly string[];
}

/**
 * Compares a total with the limit, and the two files with the ones of the base.
 *
 * @param input.total - Redundant lines of the panel now
 * @param input.limit - The limit in the tree
 * @param input.origin - Text of the origin file in the tree
 * @param input.base - What the base branch says
 * @returns What fails and what is only worth saying
 */
export function judge({
    total,
    limit,
    origin,
    base
}: {
    readonly total: number;
    readonly limit: number;
    readonly origin: string;
    readonly base: Pick<DuplicatesBase, 'limit' | 'origin'>;
}): DuplicatesVerdict {
    const failures: string[] = [];
    if (total > limit)
        failures.push(
            `${total} redundant lines, ${total - limit} above the limit of ${limit}. Share the code instead of copying the file.`
        );
    if (base.limit !== null && limit > base.limit)
        failures.push(`${LIMIT_PATH} went up from ${base.limit} to ${limit}: it only goes down.`);
    if (base.origin !== null && origin !== base.origin)
        failures.push(`${ORIGIN_PATH} changed: the goal is measured against it, it is not edited.`);
    const notices =
        total < limit
            ? [`${limit - total} redundant lines below the limit. Lower it with ${UPDATE}.`]
            : [];
    return { failures, notices };
}

/**
 * Writes the totals of today as the limit.
 *
 * @param input - `repoRoot`; `totals`: the measure of the panel on disk
 * @throws {Error} When that would raise the limit
 */
export function updateLimit({
    repoRoot,
    totals
}: {
    readonly repoRoot: string;
    readonly totals: DuplicateTotals;
}): void {
    const path = join(repoRoot, LIMIT_PATH);
    if (existsSync(path)) {
        const limit = parseLimit({ text: readFileSync(path, 'utf8'), from: LIMIT_PATH });
        if (totals.redundantLines > limit)
            throw new Error(
                `${totals.redundantLines} redundant lines, above the limit of ${limit}: --update never raises it`
            );
    }
    const $comment =
        'Limit of redundant lines in almost identical admin files (HOS-4312). It only goes down: pnpm check:admin-duplicates --update.';
    writeFileSync(path, `${JSON.stringify({ $comment, ...totals }, null, 4)}\n`, 'utf8');
}

/** The paths of a list: one per line, or the `excluded` of an origin file. */
function readExcluded(path: string): readonly string[] {
    const text = readFileSync(path, 'utf8');
    if (path.endsWith('.json')) return (JSON.parse(text) as { excluded: string[] }).excluded;
    return text.split('\n').filter((line) => line !== '');
}

const describe = ({ files, redundantLines }: DuplicateGroup): string =>
    `  ${redundantLines} lines:\n${files.map((file) => `    ${file}`).join('\n')}`;

/** Prints the measure of a commit in the shape of the origin file. */
function printMeasureAt({
    repoRoot,
    name,
    excluded
}: {
    readonly repoRoot: string;
    readonly name: string;
    readonly excluded: readonly string[];
}): void {
    const ref = git({ repoRoot, args: ['rev-parse', `${name}^{commit}`] })
        .toString('utf8')
        .trim();
    const $comment =
        'Where F5 started (HOS-4312, AC-F5-6.3): almost identical admin files at `ref`, without the files F3 deletes (`excluded`). Never edited. scripts/check-admin-duplicates.ts says how to make it again.';
    const totals = totalsOf(measurePanel({ repoRoot, ref, excluded }));
    console.log(JSON.stringify({ $comment, ref, ...totals, excluded }, null, 4));
}

/** Runs what the arguments ask for and returns the exit code. */
function main(): number {
    const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    try {
        const { values } = parseArgs({
            options: {
                ref: { type: 'string' },
                'exclude-from': { type: 'string' },
                update: { type: 'boolean', default: false },
                list: { type: 'boolean', default: false }
            }
        });
        const excluded = values['exclude-from'] ? readExcluded(values['exclude-from']) : [];
        if (values.ref) {
            printMeasureAt({ repoRoot, name: values.ref, excluded });
            return 0;
        }
        if (excluded.length > 0) throw new Error('--exclude-from needs --ref');

        const report = measurePanel({ repoRoot });
        const totals = totalsOf(report);
        const summary = `${totals.groups} groups, ${totals.files} files, ${totals.redundantLines} redundant lines`;
        if (values.list) for (const group of report.groups) console.log(describe(group));
        if (values.update) {
            updateLimit({ repoRoot, totals });
            console.log(`check-admin-duplicates: ${LIMIT_PATH} is now ${summary}`);
            return 0;
        }
        const base = readDuplicatesBase({ repoRoot, baselineSha: process.env.CI_BASELINE_SHA });
        const limit = parseLimit({
            text: readFileSync(join(repoRoot, LIMIT_PATH), 'utf8'),
            from: LIMIT_PATH
        });
        const origin = readFileSync(join(repoRoot, ORIGIN_PATH), 'utf8');
        const { failures, notices } = judge({ total: totals.redundantLines, limit, origin, base });
        for (const notice of notices) console.log(`NOTICE: ${notice}`);
        for (const failure of failures) console.error(failure);
        if (totals.redundantLines > limit) {
            const before = measurePanel({ repoRoot, ref: base.sha });
            console.error('Groups that are new or longer than in the base:');
            for (const group of grownGroups({ before, now: report }))
                console.error(describe(group));
        }
        (failures.length ? console.error : console.log)(
            `check-admin-duplicates: ${failures.length ? 'FAIL' : 'OK'} — ${summary}`
        );
        return failures.length ? 1 : 0;
    } catch (error) {
        console.error(
            `check-admin-duplicates: FAIL — ${error instanceof Error ? error.message : String(error)}`
        );
        return 1;
    }
}

if (invokedDirectly(import.meta.url)) process.exitCode = main();
