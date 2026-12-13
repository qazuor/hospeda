/**
 * @fileoverview Lists the repository files a test suite reads by a FIXED path, by scanning
 * the test sources as text (HOS-2799 T-7.7).
 *
 * A read is a `join`/`resolve` call (bare or `path.`-qualified) whose first argument is the
 * test file's own directory (`import.meta.dirname`, bun's `import.meta.dir`, `__dirname`,
 * `dirname(fileURLToPath(import.meta.url))`), a constant built from it, or a constant set to
 * `process.cwd()` (the repo root), and whose remaining arguments are all string literals. A
 * `read('x')` call counts too when the file defines `read` as `readFileSync(join(ROOT, f))`.
 * Template literals of the form `` `${import.meta.dir}/x` `` are read as well.
 *
 * ## What it cannot see
 *
 * - A path built at run time: an argument that is a variable, a call or an interpolation
 *   (`join(REPO_ROOT, INVENTORY_PATH)` with an imported constant is skipped).
 * - A read inside the module under test: only the test files are scanned. A guard that
 *   walks the real tree is not a fixed-path read.
 * - A root constant defined in another module and imported.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/** One fixed-path read found in a test file. */
export interface FixedPathRead {
    /** The test file, repo-relative. */
    readonly file: string;
    /** The target, repo-relative (POSIX separators). Targets outside the repo are dropped. */
    readonly target: string;
}

/** The expressions that name the directory of the file being scanned. */
const SELF_DIR = [
    String.raw`import\.meta\.dirname`,
    String.raw`import\.meta\.dir`,
    '__dirname',
    String.raw`(?:path\.)?dirname\(\s*fileURLToPath\(\s*import\.meta\.url\s*\)\s*\)`,
    String.raw`(?:path\.)?dirname\(\s*__filename\s*\)`,
    String.raw`fileURLToPath\(\s*new URL\(\s*'\.'\s*,\s*import\.meta\.url\s*\)\s*\)`
].join('|');

/** `process.cwd()`: the repo root, where `pnpm test:scripts` and CI start vitest. */
const CWD = String.raw`process\.cwd\(\)`;

/** One or more single- or double-quoted literals separated by commas. */
const LITERALS = String.raw`(?:'[^'\n]*'|"[^"\n]*")(?:\s*,\s*(?:'[^'\n]*'|"[^"\n]*"))*`;

/** Unquotes a comma-separated list of literals. */
function literalsOf(list: string): string[] {
    return [...list.matchAll(/'([^'\n]*)'|"([^"\n]*)"/g)].map((m) => m[1] ?? m[2] ?? '');
}

/**
 * Scans one test file's source for its fixed-path reads.
 *
 * @param input.source - The file text.
 * @param input.fileDir - The file's directory, absolute.
 * @returns Absolute targets.
 */
export function fixedPathReadsOf({
    source,
    fileDir,
    repoRoot
}: {
    readonly source: string;
    readonly fileDir: string;
    readonly repoRoot: string;
}): string[] {
    // Directory constants: `const X = resolve(import.meta.dirname, '../..')`, then constants
    // built from those (`const W = join(X, '.github')`), until nothing new resolves.
    const dirs = new Map<string, string>();
    for (const m of source.matchAll(new RegExp(String.raw`const\s+(\w+)\s*=\s*${CWD}`, 'g'))) {
        dirs.set(m[1] ?? '', repoRoot);
    }
    const base = (name: string): string | undefined =>
        new RegExp(`^(?:${SELF_DIR})$`).test(name) ? fileDir : dirs.get(name);
    const declaration = new RegExp(
        String.raw`const\s+(\w+)\s*=\s*(?:path\.)?(?:resolve|join)\(\s*(${SELF_DIR}|\w+)\s*,\s*(${LITERALS})\s*,?\s*\)`,
        'g'
    );
    for (let changed = true; changed; ) {
        changed = false;
        for (const m of source.matchAll(declaration)) {
            const [, name = '', from = '', list = ''] = m;
            const root = base(from);
            if (root === undefined || dirs.has(name)) continue;
            dirs.set(name, path.resolve(root, ...literalsOf(list)));
            changed = true;
        }
    }

    const targets = new Set<string>();
    const call = new RegExp(
        String.raw`(?:path\.)?(?:resolve|join)\(\s*(${SELF_DIR}|\w+)\s*,\s*(${LITERALS})\s*,?\s*\)`,
        'g'
    );
    for (const m of source.matchAll(call)) {
        const [, from = '', list = ''] = m;
        const root = base(from);
        if (root !== undefined) targets.add(path.resolve(root, ...literalsOf(list)));
    }
    for (const m of source.matchAll(
        new RegExp(String.raw`\`\$\{(?:${SELF_DIR})\}/([^\`$]+)\``, 'g')
    )) {
        targets.add(path.resolve(fileDir, m[1] ?? ''));
    }
    // A local `read` helper over a root constant: `read('x')` reads `<root>/x`.
    const helper =
        /const\s+read\s*=\s*\([^)]*\)[^=]*=>\s*\w*\.?readFileSync\(\s*(?:path\.)?join\(\s*(\w+)\s*,/.exec(
            source
        );
    const helperRoot = helper?.[1] === undefined ? undefined : dirs.get(helper[1]);
    if (helperRoot !== undefined) {
        for (const m of source.matchAll(/\bread\(\s*(?:'([^'\n]+)'|"([^"\n]+)")\s*\)/g)) {
            targets.add(path.resolve(helperRoot, m[1] ?? m[2] ?? ''));
        }
    }
    // The repo root itself is where a path starts, not something read.
    targets.delete(repoRoot);
    return [...targets];
}

/** Every `.ts` file below a directory, skipping installed dependencies. */
function tsFilesUnder(dir: string): string[] {
    const deps = ['node', 'modules'].join('_');
    return (readdirSync(dir, { recursive: true }) as string[])
        .filter((entry) => /\.ts$/.test(entry) && !entry.split(path.sep).includes(deps))
        .map((entry) => path.join(dir, entry));
}

/**
 * Lists the fixed-path reads of every test file below the given directories.
 *
 * @param input.repoRoot - Absolute repository root.
 * @param input.testDirs - Repo-relative directories holding the test sources.
 * @returns One entry per (file, target), targets repo-relative, sorted.
 */
export function fixedPathReads({
    repoRoot,
    testDirs
}: {
    readonly repoRoot: string;
    readonly testDirs: readonly string[];
}): FixedPathRead[] {
    const out: FixedPathRead[] = [];
    for (const dir of testDirs) {
        for (const file of tsFilesUnder(path.join(repoRoot, dir))) {
            const source = readFileSync(file, 'utf8');
            for (const target of fixedPathReadsOf({
                source,
                fileDir: path.dirname(file),
                repoRoot
            })) {
                const relative = path.relative(repoRoot, target);
                // Outside the repository: a fixture's sandbox, not an input of this repo.
                if (relative.startsWith('..')) continue;
                out.push({
                    file: path.relative(repoRoot, file).split(path.sep).join('/'),
                    target: relative.split(path.sep).join('/')
                });
            }
        }
    }
    return out.sort((a, b) => a.target.localeCompare(b.target) || a.file.localeCompare(b.file));
}
