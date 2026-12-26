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
 * ## Entry roots
 *
 * - every file under `src/routes/**` whose path has NO segment starting with
 *   `-` (`-`-prefixed segments are non-route companions of a route file);
 * - `src/router.tsx`, `src/server.ts` and `src/start.ts` (framework entries
 *   the TanStack Start plugin wires up by convention, not by import);
 * - the files `vite.config.ts` and `vitest.config.ts` import that resolve
 *   into `src/` (build- and test-time wiring).
 *
 * ## What gives life to a module
 *
 * - Being an entry root.
 * - A side-effect import (`import './x'`), a namespace import
 *   (`import * as x`), or a dynamic import (`import('...')`, which also
 *   covers React `lazy(() => import('...'))`): the WHOLE module graph behind
 *   the target's exports is alive.
 * - A default or named import: the target FILE loads (its own top-level
 *   imports execute), but only the re-export providers of the requested
 *   names come alive. A barrel that re-exports ten files keeps only the
 *   files behind the names somebody imports.
 * - CSS counts, imported either as a side effect or with a `?url` query
 *   (Vite returns the URL through a default binding).
 *
 * ## What does NOT give life
 *
 * - Tests: every `*.test.*` / `*.spec.*` file (and `__tests__/` directories)
 *   is outside the model entirely — it is neither an entry nor a liveness
 *   edge, whether it lives in `apps/admin/test/` or colocated in `src/`.
 * - Type-only imports and re-exports (`import type`, `export type { } from`).
 * - Specifiers that cannot be resolved statically (computed dynamic imports,
 *   external packages).
 *
 * ## What it cannot see (stated, not hidden)
 *
 * - Files reached only through a computed dynamic import
 *   (`import(\`./${name}\`)`): nothing static can follow that edge.
 * - Name resolution across `export *` conflicts: when two star sources
 *   export the same name, every source that provides it is kept alive
 *   (failing loud beats failing silent here).
 * - Files imported from OUTSIDE `apps/admin/src` (another app): the scan
 *   models the admin panel only.
 *
 * This script is the detector only (F3.80a): CI wiring and the frozen
 * exception list arrive with F3.80c. Run it directly:
 * `pnpm tsx scripts/check-admin-unused-code.ts` — exit 1 when any file is
 * unreachable, naming each one.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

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

/** Test files are outside the model: never roots, never liveness edges. */
const TEST_FILE = /(?:^|\.)test\.tsx?$|(?:^|\.)spec\.tsx?$/;

const GENERATED_FILE = 'routeTree.gen.ts';

const IGNORED_DIRS = new Set(['node_modules', 'dist', '.turbo', '.tanstack', 'coverage']);

/** A liveness request: the whole module, or one exported name through it. */
export type LivenessRequest =
    | { readonly kind: 'full' }
    | { readonly kind: 'name'; readonly name: string };

const FULL: LivenessRequest = { kind: 'full' };

/** One import statement that loads code at runtime. */
interface ValueImport {
    readonly specifier: string;
    readonly mode: 'full' | 'default' | 'names';
    readonly names: readonly string[];
}

/** One `export ... from` clause. */
interface Reexport {
    readonly target: string;
    readonly imported: string | null;
    readonly starAs: boolean;
}

interface ModuleInfo {
    readonly valueImports: readonly ValueImport[];
    readonly dynamicImports: readonly string[];
    readonly reexports: ReadonlyMap<string, Reexport>;
    readonly exportStars: readonly string[];
    readonly localExports: ReadonlySet<string>;
}

const EMPTY_INFO: ModuleInfo = {
    valueImports: [],
    dynamicImports: [],
    reexports: new Map(),
    exportStars: [],
    localExports: new Set()
};

/** Result of one scan. */
export interface UnusedScanResult {
    /** Production files seen by the scan (tests excluded). */
    readonly scanned: number;
    /** Repo-relative posix paths of unreachable files, sorted. */
    readonly unused: readonly string[];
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
 * Parses one source file into its runtime import/export edges. CSS files
 * (and unparseable files) carry no edges; they live only through imports.
 *
 * @param input.file - Absolute file path
 * @param input.source - File contents
 */
export function parseModuleEdges({
    file,
    source
}: {
    readonly file: string;
    readonly source: string;
}): ModuleInfo {
    if (file.endsWith('.css')) return EMPTY_INFO;
    const kind = file.endsWith('.tsx')
        ? ts.ScriptKind.TSX
        : file.endsWith('.ts')
          ? ts.ScriptKind.TS
          : ts.ScriptKind.JS;
    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
    const valueImports: ValueImport[] = [];
    const dynamicImports: string[] = [];
    const reexports = new Map<string, Reexport>();
    const exportStars: string[] = [];
    const localExports = new Set<string>();

    const visit = (node: ts.Node): void => {
        if (ts.isImportDeclaration(node)) {
            if (!ts.isStringLiteral(node.moduleSpecifier)) return;
            const spec = node.moduleSpecifier.text;
            if (!node.importClause) {
                valueImports.push({ specifier: spec, mode: 'full', names: [] });
            } else if (!node.importClause.isTypeOnly) {
                if (node.importClause.name) {
                    valueImports.push({ specifier: spec, mode: 'default', names: [] });
                }
                const bindings = node.importClause.namedBindings;
                if (bindings && ts.isNamespaceImport(bindings)) {
                    valueImports.push({ specifier: spec, mode: 'full', names: [] });
                } else if (bindings && ts.isNamedImports(bindings)) {
                    const names = bindings.elements
                        .filter((el) => !el.isTypeOnly)
                        .map((el) => (el.propertyName ?? el.name).text);
                    if (names.length > 0) {
                        valueImports.push({ specifier: spec, mode: 'names', names });
                    }
                }
            }
        } else if (
            ts.isCallExpression(node) &&
            node.expression.kind === ts.SyntaxKind.ImportKeyword &&
            node.arguments.length === 1 &&
            ts.isStringLiteral(node.arguments[0])
        ) {
            dynamicImports.push(node.arguments[0].getText().slice(1, -1));
        } else if (ts.isExportDeclaration(node)) {
            if (node.isTypeOnly) return;
            const spec =
                node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)
                    ? node.moduleSpecifier.text
                    : null;
            if (spec === null) {
                if (node.exportClause && ts.isNamedExports(node.exportClause)) {
                    for (const el of node.exportClause.elements) {
                        localExports.add(el.name.text);
                    }
                }
            } else if (!node.exportClause) {
                exportStars.push(spec);
            } else if (ts.isNamespaceExport(node.exportClause)) {
                reexports.set(node.exportClause.name.text, {
                    target: spec,
                    imported: null,
                    starAs: true
                });
            } else if (ts.isNamedExports(node.exportClause)) {
                for (const el of node.exportClause.elements) {
                    reexports.set(el.name.text, {
                        target: spec,
                        imported: (el.propertyName ?? el.name).text,
                        starAs: false
                    });
                }
            }
        } else if (ts.isExportAssignment(node) && !node.isExportEquals) {
            localExports.add('default');
        } else if (
            (ts.isVariableStatement(node) ||
                ts.isFunctionDeclaration(node) ||
                ts.isClassDeclaration(node)) &&
            node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
        ) {
            if (ts.isVariableStatement(node)) {
                for (const decl of node.declarationList.declarations) {
                    if (ts.isIdentifier(decl.name)) localExports.add(decl.name.text);
                }
            } else if (node.name) {
                localExports.add(node.name.text);
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(sf);
    return { valueImports, dynamicImports, reexports, exportStars, localExports };
}

/**
 * Resolves one import specifier to a file inside `srcDir`, or null when it
 * is external, type-only-adjacent, or resolvable to nothing on disk. Vite
 * queries (`./x.css?url`) are stripped before resolution.
 *
 * @param input.specifier - Raw import specifier
 * @param input.fromFile - Absolute path of the importing file
 * @param input.srcDir - Absolute admin src directory (alias target of `@/`)
 */
export function resolveSpecifier({
    specifier,
    fromFile,
    srcDir
}: {
    readonly specifier: string;
    readonly fromFile: string;
    readonly srcDir: string;
}): string | null {
    let s = specifier.split('?')[0];
    if (s.startsWith('@/')) s = join(srcDir, s.slice(2));
    else if (s.startsWith('./') || s.startsWith('../')) s = resolve(dirname(fromFile), s);
    else return null;
    const candidates: string[] = [];
    if (s.endsWith('.js') || s.endsWith('.mjs')) {
        const base = s.replace(/\.(m?js)$/, '');
        candidates.push(`${base}.ts`, `${base}.tsx`, join(base, 'index.ts'));
    }
    candidates.push(
        s,
        `${s}.ts`,
        `${s}.tsx`,
        `${s}.css`,
        join(s, 'index.ts'),
        join(s, 'index.tsx')
    );
    for (const candidate of candidates) {
        if (!existsSync(candidate)) continue;
        if (!statSync(candidate).isFile()) continue;
        const rel = relative(srcDir, candidate);
        if (rel.startsWith('..') || rel === '') return null;
        return candidate;
    }
    return null;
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
                if (entry.isDirectory()) {
                    if (entry.name.startsWith('-') || IGNORED_DIRS.has(entry.name)) continue;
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
        const info = parseModuleEdges({
            file: configPath,
            source: readFileSync(configPath, 'utf8')
        });
        for (const imp of info.valueImports) {
            const target = resolveSpecifier({
                specifier: imp.specifier,
                fromFile: configPath,
                srcDir
            });
            if (target) entries.add(target);
        }
        for (const dyn of info.dynamicImports) {
            const target = resolveSpecifier({ specifier: dyn, fromFile: configPath, srcDir });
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
    const scanner = new LivenessScanner(srcDir);
    for (const entry of entryFiles) scanner.mark(entry, FULL);
    const unused = universe
        .filter((file) => !scanner.isLoaded(file))
        .map((file) => relative(repoRoot, file).split(sep).join('/'));
    return { scanned: universe.length, unused };
}

class LivenessScanner {
    private readonly infos = new Map<string, ModuleInfo>();
    private readonly full = new Set<string>();
    private readonly loaded = new Set<string>();
    private readonly nameSeen = new Set<string>();

    constructor(private readonly srcDir: string) {}

    isLoaded(file: string): boolean {
        return this.loaded.has(file);
    }

    mark(file: string, request: LivenessRequest): void {
        if (this.full.has(file)) return;
        if (request.kind === 'full') {
            this.full.add(file);
            this.loaded.add(file);
            const info = this.infoOf(file);
            for (const imp of info.valueImports) this.dispatchImport(file, imp);
            for (const dyn of info.dynamicImports) this.markDynamic(file, dyn);
            for (const [exported, ref] of info.reexports) {
                const target = this.resolveTarget(file, ref.target);
                if (!target) continue;
                this.mark(
                    target,
                    ref.starAs ? FULL : { kind: 'name', name: ref.imported ?? exported }
                );
            }
            for (const star of info.exportStars) {
                const target = this.resolveTarget(file, star);
                if (target) this.mark(target, FULL);
            }
            return;
        }
        const key = `${file}::${request.name}`;
        if (this.nameSeen.has(key)) return;
        this.nameSeen.add(key);
        this.loaded.add(file);
        const info = this.infoOf(file);
        for (const imp of info.valueImports) this.dispatchImport(file, imp);
        for (const dyn of info.dynamicImports) this.markDynamic(file, dyn);
        if (info.localExports.has(request.name)) return;
        for (const [exported, ref] of info.reexports) {
            if (exported !== request.name) continue;
            const target = this.resolveTarget(file, ref.target);
            if (!target) continue;
            this.mark(target, ref.starAs ? FULL : { kind: 'name', name: ref.imported ?? exported });
        }
        for (const star of info.exportStars) {
            const target = this.resolveTarget(file, star);
            if (target && this.provides(target, request.name, new Set([file]))) {
                this.mark(target, { kind: 'name', name: request.name });
            }
        }
    }

    /** A named request also loads the file's own runtime imports. */
    private dispatchImport(fromFile: string, imp: ValueImport): void {
        const target = this.resolveTarget(fromFile, imp.specifier);
        if (!target) return;
        if (imp.mode === 'full') this.mark(target, FULL);
        else if (imp.mode === 'default') this.mark(target, { kind: 'name', name: 'default' });
        else for (const name of imp.names) this.mark(target, { kind: 'name', name });
    }

    private markDynamic(fromFile: string, specifier: string): void {
        const target = this.resolveTarget(fromFile, specifier);
        if (target) this.mark(target, FULL);
    }

    /**
     * Pure lookup: does `file` (or anything it re-exports) provide `name`?
     * Never loads anything — the caller marks the found providers itself.
     */
    private provides(file: string, name: string, visiting: Set<string>): boolean {
        const key = `${file}::${name}`;
        if (visiting.has(key)) return false;
        visiting.add(key);
        const info = this.infoOf(file);
        if (info.localExports.has(name)) return true;
        if (info.reexports.has(name)) return true;
        for (const star of info.exportStars) {
            const target = this.resolveTarget(file, star);
            if (target && this.provides(target, name, visiting)) return true;
        }
        return false;
    }

    private resolveTarget(fromFile: string, specifier: string): string | null {
        return resolveSpecifier({ specifier, fromFile, srcDir: this.srcDir });
    }

    private infoOf(file: string): ModuleInfo {
        const cached = this.infos.get(file);
        if (cached) return cached;
        let info = EMPTY_INFO;
        try {
            info = parseModuleEdges({ file, source: readFileSync(file, 'utf8') });
        } catch {
            info = EMPTY_INFO;
        }
        this.infos.set(file, info);
        return info;
    }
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
    if (result.unused.length === 0) {
        console.log(
            `check-admin-unused-code: OK — ${result.scanned} files scanned, none unreachable`
        );
        return;
    }
    console.error(
        `check-admin-unused-code: ${result.unused.length} unreachable file(s) of ${result.scanned} scanned:`
    );
    for (const file of result.unused) console.error(`  ${file}`);
    process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main();
}
