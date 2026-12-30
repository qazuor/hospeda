/**
 * @file check-admin-unused-code.ts
 * @description HOS-3705 (F3.80a) — names the files under `apps/admin/src`
 * that no route of the admin panel can reach.
 *
 * The admin audit (HOS-3606) counted 105 dead files. Measuring "who imports
 * this file" is not enough: 32 of the 105 are reached by a LIVE barrel
 * (`index.ts`) that re-exports them, yet nobody imports their names, so a
 * bundler tree-shakes them away. This detector reproduces that semantics:
 *
 * "Unused" means "can be deleted": nothing a route reaches would stop
 * building without the file. That is why types count (see below).
 *
 * ## Entry roots
 *
 * - every file under `src/routes/**` whose path has NO segment starting with
 *   `-` (`-`-prefixed files and folders are companions, not routes);
 * - `src/router.tsx`, `src/server.ts` and `src/start.ts` (framework entries
 *   the TanStack Start plugin wires up by convention, not by import);
 * - the files `vite.config.ts` and `vitest.config.ts` import that resolve
 *   into `src/` (build- and test-time wiring).
 *
 * ## What gives life to a module
 *
 * - A side-effect import, a namespace import, a dynamic `import('...')` (which
 *   covers `lazy(() => import('...'))`), `new URL('...', import.meta.url)`,
 *   an `import.meta.glob(...)` match, or a CSS `@import`: the WHOLE module
 *   graph behind the target's exports is alive.
 * - A default or named import: the target FILE is alive with its own imports,
 *   but only the re-export providers of the requested names come alive. A
 *   barrel that re-exports ten files keeps only the files behind the names
 *   somebody imports.
 * - Type-only imports and re-exports count like any other: deleting a file
 *   that others import for its types breaks the typecheck.
 * - CSS counts, imported as a side effect or with a `?url` query.
 *
 * ## What does NOT give life
 *
 * - Tests: every `*.test.*` / `*.spec.*` file and everything in a
 *   `__tests__/` directory is outside the model entirely — neither reported,
 *   nor an entry, nor a liveness edge.
 * - Specifiers that cannot be resolved statically (computed dynamic imports,
 *   external packages).
 *
 * ## What it cannot see (stated, not hidden)
 *
 * - Files reached only through a computed dynamic import
 *   (`import(\`./${name}\`)`): nothing static can follow that edge.
 * - Dead code inside a live file: a file kept only for one type keeps its own
 *   imports alive too.
 * - Name resolution across `export *` conflicts: when two star sources
 *   export the same name, every source that provides it is kept alive.
 * - Files imported from OUTSIDE `apps/admin/src` (another app).
 *
 * This script is the detector only (F3.80a/b): CI wiring and the frozen
 * exception list arrive with F3.80c. Run it directly:
 * `pnpm tsx scripts/check-admin-unused-code.ts` — exit 1 when it finds unused
 * files, unused dependencies or duplicate declarations, naming each one.
 * Pass `--dependencies-only` to check the manifest without reporting dead files.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    type AdminManifest,
    collectDependencySpecifiers,
    findUnusedDependencies
} from './admin-unused-code/dependencies.js';
import { evaluateExceptions, readExceptions } from './admin-unused-code/exceptions.js';
import { LivenessScanner } from './admin-unused-code/liveness.js';
import { parseModuleEdges, resolveSpecifier } from './admin-unused-code/module-edges.js';

/** Admin source directory, repo-relative. */
export const ADMIN_SRC = 'apps/admin/src';

/** Admin config files whose imports are entry roots. */
export const ADMIN_CONFIG_FILES = ['vite.config.ts', 'vitest.config.ts'] as const;

/**
 * Floor on the number of production files the scan must see. Measured at
 * ~1400 (1726 source files minus 326 colocated tests) when the detector was
 * written; a scan that silently matches nothing must fail, not pass.
 */
export const MIN_SCANNED_FILES = 1000;

const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.css'] as const;

/** Tests and their helpers are outside the model: see the header. */
const TEST_FILE = /(?:^|\.)(?:test|spec)\.tsx?$|(?:^|\/)__tests__\//;

const GENERATED_FILE = 'routeTree.gen.ts';

const IGNORED_DIRS = new Set([
    '__tests__',
    'node_modules',
    'dist',
    '.turbo',
    '.tanstack',
    'coverage'
]);

/** Result of one scan. */
export interface UnusedScanResult {
    /** Production files seen by the scan (tests excluded). */
    readonly scanned: number;
    /** Repo-relative posix paths of unused files, sorted. */
    readonly unused: readonly string[];
    /** Absolute paths reached by the scanner, including CSS. */
    readonly liveFiles: readonly string[];
    /** External specifiers found along the traversed edges. */
    readonly externalSpecifiers: readonly string[];
}

/** Absolute path of the admin `src` directory for a repo root. */
export function adminSrcDir(repoRoot: string): string {
    return join(repoRoot, ADMIN_SRC);
}

/** True when the repo-relative path looks like a test file. */
export function isTestPath(repoRelative: string): boolean {
    return TEST_FILE.test(repoRelative);
}

function isSourceName(name: string): boolean {
    return SOURCE_EXTENSIONS.some((ext) => name.endsWith(ext)) && !name.endsWith('.d.ts');
}

function listProductionFiles(srcDir: string): string[] {
    const out: string[] = [];
    const walk = (dir: string): void => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            if (entry.isDirectory()) {
                if (!IGNORED_DIRS.has(entry.name)) walk(join(dir, entry.name));
            } else if (
                isSourceName(entry.name) &&
                entry.name !== GENERATED_FILE &&
                !TEST_FILE.test(entry.name)
            ) {
                out.push(join(dir, entry.name));
            }
        }
    };
    walk(srcDir);
    return out.sort();
}

/**
 * Collects the entry roots of the admin panel for one repo root: route
 * files, framework entries, and the src files the admin Vite/Vitest configs
 * import.
 *
 * @param input.repoRoot - Absolute repository root
 * @param input.srcDir - Absolute admin src directory
 * @returns Absolute entry file paths, sorted
 */
export function collectEntryFiles({
    repoRoot,
    srcDir
}: {
    readonly repoRoot: string;
    readonly srcDir: string;
}): readonly string[] {
    const entries = new Set<string>();
    const routesDir = join(srcDir, 'routes');
    if (existsSync(routesDir)) {
        const walkRoutes = (dir: string): void => {
            for (const entry of readdirSync(dir, { withFileTypes: true })) {
                if (entry.name.startsWith('-')) continue;
                if (entry.isDirectory()) {
                    if (IGNORED_DIRS.has(entry.name)) continue;
                    walkRoutes(join(dir, entry.name));
                } else if (
                    (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) &&
                    !TEST_FILE.test(entry.name)
                ) {
                    entries.add(join(dir, entry.name));
                }
            }
        };
        walkRoutes(routesDir);
    }
    for (const name of ['router.tsx', 'server.ts', 'start.ts']) {
        const candidate = join(srcDir, name);
        if (existsSync(candidate)) entries.add(candidate);
    }
    for (const configName of ADMIN_CONFIG_FILES) {
        const configPath = join(repoRoot, 'apps/admin', configName);
        if (!existsSync(configPath)) continue;
        const { imports } = parseModuleEdges({
            file: configPath,
            source: readFileSync(configPath, 'utf8')
        });
        for (const { specifier } of imports) {
            const target = resolveSpecifier({ specifier, fromFile: configPath, srcDir });
            if (target) entries.add(target);
        }
    }
    return [...entries].sort();
}

/**
 * Walks the import graph from the entry roots and reports every production
 * file under `srcDir` that no root can reach, following re-exports by name.
 * Fails closed: throws when the scan sees fewer than {@link MIN_SCANNED_FILES}
 * production files.
 *
 * @param input.repoRoot - Absolute repository root
 * @param input.srcDir - Absolute admin src directory
 * @param input.entryFiles - Absolute entry roots (see {@link collectEntryFiles})
 * @throws {Error} When the universe is under the trust floor
 */
export function findUnusedFiles({
    repoRoot,
    srcDir,
    entryFiles,
    minScanned = MIN_SCANNED_FILES
}: {
    readonly repoRoot: string;
    readonly srcDir: string;
    readonly entryFiles: readonly string[];
    /** Trust floor override for synthetic fixture trees (tests). */
    readonly minScanned?: number;
}): UnusedScanResult {
    const universe = listProductionFiles(srcDir);
    if (universe.length < minScanned) {
        throw new Error(
            `check-admin-unused-code: scanned only ${universe.length} files (floor ${minScanned}) — the tree moved or the scan matched nothing`
        );
    }
    const scanner = new LivenessScanner({ srcDir, universe });
    for (const entry of entryFiles) scanner.markWhole(entry);
    const unused = universe
        .filter((file) => !scanner.isAlive(file))
        .map((file) => relative(repoRoot, file).split(sep).join('/'));
    return {
        scanned: universe.length,
        unused,
        liveFiles: universe.filter((file) => scanner.isAlive(file)),
        externalSpecifiers: scanner.externalSpecifiers()
    };
}

/** Checks the admin manifest against the same liveness graph as the file check. */
export function scanAdminDependencies({
    repoRoot,
    result
}: {
    readonly repoRoot: string;
    readonly result: UnusedScanResult;
}): ReturnType<typeof findUnusedDependencies> {
    const adminDir = join(repoRoot, 'apps/admin');
    const manifest: AdminManifest = JSON.parse(
        readFileSync(join(adminDir, 'package.json'), 'utf8')
    );
    return findUnusedDependencies({
        manifest,
        specifiers: [
            ...result.externalSpecifiers,
            ...collectDependencySpecifiers({ adminDir, liveFiles: result.liveFiles })
        ]
    });
}

/** Prints the scan result and exits non-zero when dead files exist. */
function main(): void {
    const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    const srcDir = adminSrcDir(repoRoot);
    if (!existsSync(srcDir)) {
        console.error(`check-admin-unused-code: ${ADMIN_SRC} not found under ${repoRoot}`);
        process.exit(1);
    }
    const entryFiles = collectEntryFiles({ repoRoot, srcDir });
    if (entryFiles.length === 0) {
        console.error('check-admin-unused-code: no entry roots found — failing closed');
        process.exit(1);
    }
    const result = findUnusedFiles({ repoRoot, srcDir, entryFiles });
    const dependencies = scanAdminDependencies({ repoRoot, result });
    const verdict = evaluateExceptions({
        ...readExceptions({ repoRoot, baselineSha: process.env.CI_BASELINE_SHA }),
        files: result.unused,
        dependencies: dependencies.unused
    });
    const unusedFiles = process.argv.includes('--dependencies-only') ? [] : verdict.files;
    for (const problem of verdict.problems) console.error(`  ${problem}`);
    if (verdict.dependencies.length === 0 && dependencies.duplicates.length === 0) {
        console.log('check-admin-unused-code: OK — no unused or duplicate dependencies');
    }
    for (const name of verdict.dependencies) console.error(`  unused dependency: ${name}`);
    for (const name of dependencies.duplicates) console.error(`  duplicate dependency: ${name}`);
    if (unusedFiles.length === 0 && !process.argv.includes('--dependencies-only')) {
        console.log(`check-admin-unused-code: OK — ${result.scanned} files scanned, none unused`);
    }
    if (unusedFiles.length > 0) {
        console.error(
            `check-admin-unused-code: ${unusedFiles.length} unused file(s) of ${result.scanned} scanned:`
        );
        for (const file of unusedFiles) console.error(`  ${file}`);
    }
    if (
        unusedFiles.length ||
        verdict.dependencies.length ||
        dependencies.duplicates.length ||
        verdict.problems.length
    )
        process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main();
}
