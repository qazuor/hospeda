/**
 * @file rules-boundaries.ts
 * @description Package-boundary scanners of `check:package-scanners` (HOS-2808 T-7.4):
 * what a package may import, depend on, or let reach production. Each rule keeps the
 * header of the vitest file it replaces, including what it cannot see.
 */

import { type ScannerRule, type SourceTree, scanFloor } from './core.js';

/** Folders never walked by the never-in-production scans: installed or built output. */
const SKIPPED_DIRS = new Set(['node_modules', 'dist', '.astro', '.turbo', '.output']);
/** A folder whose whole content is test code. */
const TEST_DIRS = new Set(['test', 'tests', '__tests__', '__mocks__', 'test-utils', 'testing']);
const CODE_FILE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|astro)$/;
const TEST_FILE = /\.(?:test|spec)\.[a-z]+$/;

/** `apps/<x>` and `packages/<x>` folders that hold a package.json. */
function workspaceDirs(tree: SourceTree): readonly string[] {
    return ['apps', 'packages'].flatMap((group) =>
        tree
            .subdirs(group)
            .map((name) => `${group}/${name}`)
            .filter((dir) => tree.exists(`${dir}/package.json`))
    );
}

/** Production code files under every workspace's `src`, test folders and files excluded. */
function productionCodeFiles(tree: SourceTree): readonly string[] {
    return ['apps', 'packages']
        .flatMap((group) => tree.subdirs(group).map((name) => `${group}/${name}/src`))
        .filter((dir) => tree.isDir(dir))
        .flatMap((dir) =>
            tree.walk({ dir, skipDir: (name) => SKIPPED_DIRS.has(name) || TEST_DIRS.has(name) })
        )
        .filter((path) => {
            const name = path.slice(path.lastIndexOf('/') + 1);
            return CODE_FILE.test(name) && !TEST_FILE.test(name);
        });
}

/** One message per production file importing `specifier`, plus the >1000-files floor. */
function neverImported(args: {
    readonly tree: SourceTree;
    readonly specifier: RegExp;
    readonly what: string;
}): string[] {
    const files = productionCodeFiles(args.tree);
    return [
        ...scanFloor({ label: 'production source', files, min: 1001 }),
        ...files
            .filter((file) => args.specifier.test(args.tree.read(file)))
            .map((file) => `${file}: imports ${args.what}`)
    ];
}

/** Workspaces naming `name` in a dependency block other than `devDependencies`. */
function nonDevDeclarations(args: {
    readonly tree: SourceTree;
    readonly matches: (block: Record<string, string>) => boolean;
}): string[] {
    const dirs = workspaceDirs(args.tree);
    return [
        ...(dirs.length > 10 ? [] : [`only ${dirs.length} workspace(s) read, expected > 10`]),
        ...dirs.flatMap((dir) => {
            const manifest = JSON.parse(args.tree.read(`${dir}/package.json`)) as Record<
                string,
                unknown
            >;
            return (['dependencies', 'peerDependencies', 'optionalDependencies'] as const)
                .filter((block) =>
                    args.matches((manifest[block] as Record<string, string> | undefined) ?? {})
                )
                .map((block) => `${dir}: declared in ${block}`);
        })
    ];
}

/**
 * AC:B1:17: the adjustable clock (`@repo/test-clock`) never reaches production: no
 * workspace declares it outside `devDependencies`, and no production source imports it.
 */
const testClockNeverInProduction: ScannerRule = {
    id: 'test-clock-never-in-production',
    origin: 'packages/test-clock/test/never-in-production.test.ts',
    check: ({ tree }) => {
        const name = (JSON.parse(tree.read('packages/test-clock/package.json')) as { name: string })
            .name;
        if (name !== '@repo/test-clock')
            return [`packages/test-clock/package.json: name is ${name}`];
        return [
            ...nonDevDeclarations({ tree, matches: (deps) => name in deps }),
            ...neverImported({
                tree,
                specifier: /['"]@repo\/test-clock(?:\/[^'"]*)?['"]/,
                what: name
            })
        ];
    }
};

/** Relative module specifiers a source imports or re-exports from. */
function relativeSpecifiers(source: string): readonly string[] {
    return [
        ...source.matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)['"](\.{1,2}\/[^'"]+)['"]/g)
    ].map((m) => m[1] ?? '');
}

/** Normalizes `a/b/../c/./d` to `a/c/d`. */
function normalize(path: string): string {
    const out: string[] = [];
    for (const part of path.split('/')) {
        if (part === '..') out.pop();
        else if (part !== '.' && part !== '') out.push(part);
    }
    return out.join('/');
}

/** Every file reachable from `entry` through relative imports (`.ts`, `index.ts`, as-is). */
function reachableFrom(args: {
    readonly tree: SourceTree;
    readonly entry: string;
}): readonly string[] {
    const seen = new Set<string>();
    const queue = [args.entry];
    while (queue.length > 0) {
        const file = queue.pop() ?? '';
        if (seen.has(file)) continue;
        seen.add(file);
        const dir = file.slice(0, file.lastIndexOf('/'));
        for (const specifier of relativeSpecifiers(args.tree.read(file))) {
            const base = normalize(`${dir}/${specifier}`);
            const target = [`${base}.ts`, `${base}/index.ts`, base].find(
                (candidate) => args.tree.exists(candidate) && !args.tree.isDir(candidate)
            );
            if (target === undefined) throw new Error(`cannot resolve ${specifier} from ${file}`);
            queue.push(target);
        }
    }
    return [...seen];
}

/**
 * AC:V1:6 item 3 (contract §7.1): the contract's simulators and case sets live under a test
 * path no production build imports. No production source imports
 * `@repo/billing-verticals-contract/testing`; the production entry, followed through every
 * relative import, never reaches `src/testing/`; no `package.json` names the subpath
 * outside `devDependencies`.
 */
const contractTestingNeverInProduction: ScannerRule = {
    id: 'contract-testing-never-in-production',
    origin: 'packages/billing-verticals-contract/test/testing-never-in-production.test.ts',
    check: ({ tree }) => {
        const pkg = 'packages/billing-verticals-contract';
        const reached = reachableFrom({ tree, entry: `${pkg}/src/index.ts` });
        return [
            ...neverImported({
                tree,
                specifier: /['"]@repo\/billing-verticals-contract\/testing(?:\/[^'"]*)?['"]/,
                what: '@repo/billing-verticals-contract/testing'
            }),
            ...(reached.includes(`${pkg}/src/validation.ts`)
                ? []
                : ['the entry walk no longer reaches src/validation.ts']),
            ...reached
                .filter((file) => file.startsWith(`${pkg}/src/testing/`))
                .map((file) => `${file}: reached from src/index.ts`),
            ...nonDevDeclarations({
                tree,
                matches: (deps) =>
                    JSON.stringify(deps).includes('@repo/billing-verticals-contract/testing')
            })
        ];
    }
};

/**
 * TEST:B3:44 / AC:B3:42: the test-only payment fake (`@repo/payments/fake`,
 * `@repo/payments/fake-server`) is absent from production imports across apps and packages.
 * (The file's second case, which imports the package entry points to check their exports,
 * stays in vitest.)
 */
const paymentsFakeNeverInProduction: ScannerRule = {
    id: 'payments-fake-never-in-production',
    origin: 'packages/payments/test/fake-never-in-production.test.ts',
    check: ({ tree }) =>
        neverImported({
            tree,
            specifier: /['"]@repo\/payments\/(?:fake|fake-server)['"]/,
            what: 'the payments fake'
        })
};

/**
 * AC:B1:2, the package's own side: `@repo/payments` depends on no app and on no legacy
 * billing library, depends on nothing external beyond zod and its build tooling, and
 * absorbs no table (no database layer, no `pgTable(`). The repo-wide side is G16.
 */
const paymentsPackageBoundary: ScannerRule = {
    id: 'payments-package-boundary',
    origin: 'packages/payments/test/package-boundary.test.ts',
    check: ({ tree }) => {
        const manifest = JSON.parse(tree.read('packages/payments/package.json')) as Record<
            string,
            unknown
        >;
        const names = (
            ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'] as const
        ).flatMap((block) =>
            Object.keys((manifest[block] as Record<string, string> | undefined) ?? {})
        );
        const apps = tree
            .subdirs('apps')
            .map((dir) => `apps/${dir}/package.json`)
            .filter((file) => tree.exists(file))
            .map((file) => (JSON.parse(tree.read(file)) as { name: string }).name);
        const legacy = ['@qazuor', 'qzpay'].join('/');
        const external = names.filter((name) => !name.startsWith('@repo/')).sort();
        const allowed = [
            '@types/node',
            '@vitest/coverage-v8',
            'tsup',
            'typescript',
            'vitest',
            'zod'
        ].sort();
        return [
            ...(apps.includes('hospeda-api')
                ? []
                : ['the app package names were not read (no hospeda-api)']),
            ...apps.filter((app) => names.includes(app)).map((app) => `depends on the app ${app}`),
            ...names
                .filter((name) => name.startsWith(legacy))
                .map((name) => `depends on the legacy library ${name}`),
            ...(JSON.stringify(external) === JSON.stringify(allowed)
                ? []
                : [`external dependencies ${external.join(', ')}, expected ${allowed.join(', ')}`]),
            ...['@repo/db', 'drizzle-orm', 'drizzle-kit', 'pg', 'postgres']
                .filter((layer) => names.includes(layer))
                .map((layer) => `depends on ${layer}`),
            ...tree
                .walk({ dir: 'packages/payments/src' })
                .filter((file) => file.endsWith('.ts') && /\bpgTable\s*\(/.test(tree.read(file)))
                .map((file) => `${file}: defines a table`)
        ];
    }
};

/** Comment- and string-stripped code, and the import/re-export specifiers. */
export function toScannableCode(source: string): {
    readonly code: string;
    readonly importSpecifiers: readonly string[];
} {
    const importSpecifiers = [
        ...source.matchAll(/(?:import|export)\s[^;]*?from\s+['"]([^'"]+)['"]/g)
    ]
        .map((m) => m[1])
        .filter((s): s is string => s !== undefined);
    const code = source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/[^\n]*/g, '')
        .replace(/(['"`])(?:\\.|(?!\1)[^\\\n])*\1/g, "''");
    return { code, importSpecifiers };
}

/** `process.env` access in scannable code. */
export const hasProcessEnvAccess = (code: string): boolean => /\bprocess\s*\.\s*env\b/.test(code);
/** `@repo/db` or a subpath. */
export const isDbImport = (s: string): boolean => s === '@repo/db' || s.startsWith('@repo/db/');
/** `ai`, `ai/*` or `@ai-sdk/*`. */
export const isAiSdkImport = (s: string): boolean =>
    s === 'ai' || s.startsWith('ai/') || s.startsWith('@ai-sdk/');
/** `@repo/notifications` or a subpath. */
export const isNotificationsImport = (s: string): boolean =>
    s === '@repo/notifications' || s.startsWith('@repo/notifications/');

/**
 * AC-4 static isolation guard (SPEC-173 T-036) over `packages/ai-core/src`: no `process.env`
 * anywhere; no `@repo/db` outside `storage/`; no `ai` / `@ai-sdk/*` outside `providers/`; no
 * `@repo/notifications` at all. HOS-94: `providers/list-models.ts` stays SDK-, env- and
 * db-free. Comments and string literals are stripped first; at least 21 files are scanned.
 */
const aiCoreIsolation: ScannerRule = {
    id: 'ai-core-isolation',
    origin: 'packages/ai-core/test/ac4-isolation-guard.test.ts',
    check: ({ tree }) => {
        const src = 'packages/ai-core/src';
        const files = tree
            .walk({ dir: src })
            .filter((path) => path.endsWith('.ts'))
            .map((path) => ({
                relPath: path.slice(src.length + 1),
                ...toScannableCode(tree.read(path))
            }));
        const out: string[] =
            files.length > 20 ? [] : [`only ${files.length} file(s) scanned, expected > 20`];
        for (const f of files) {
            if (hasProcessEnvAccess(f.code)) out.push(`${f.relPath}: process.env access (rule 1)`);
            if (!f.relPath.startsWith('storage/') && f.importSpecifiers.some(isDbImport))
                out.push(`${f.relPath}: @repo/db outside storage/ (rule 2)`);
            if (!f.relPath.startsWith('providers/') && f.importSpecifiers.some(isAiSdkImport))
                out.push(`${f.relPath}: ai SDK outside providers/ (rule 3)`);
            if (f.importSpecifiers.some(isNotificationsImport))
                out.push(`${f.relPath}: @repo/notifications (rule 4)`);
        }
        const listModels = files.find((f) => f.relPath === 'providers/list-models.ts');
        if (listModels === undefined) out.push('providers/list-models.ts: not found');
        else if (listModels.importSpecifiers.some((s) => isAiSdkImport(s) || isDbImport(s)))
            out.push('providers/list-models.ts: imports the AI SDK or @repo/db');
        return out;
    }
};

/** Static `import … from` and side-effect `import '…'` specifiers. */
export function extractImportSpecifiers(source: string): string[] {
    return [
        ...[
            ...source.matchAll(/^\s*import\s+(?:type\s+)?.+?\s+from\s+['"]([^'"]+)['"];?\s*$/gm)
        ].map((m) => m[1] ?? ''),
        ...[...source.matchAll(/^\s*import\s+['"]([^'"]+)['"];?\s*$/gm)].map((m) => m[1] ?? '')
    ].filter(Boolean);
}

/**
 * HOS-79 §6, Risk R-4: the four per-app `*-env-schema.ts` files import ONLY from `zod`, so
 * a plain root-level tsx script (the registry-JSON generator) can import them. A regex
 * scanner, no AST; a file with no import at all fails too.
 */
const envSchemaPurity: ScannerRule = {
    id: 'env-schema-purity',
    origin: 'packages/config/src/__tests__/env-schema-purity.guard.test.ts',
    check: ({ tree }) =>
        [
            'apps/api/src/utils/env-schema.ts',
            'apps/web/src/env-schema.ts',
            'apps/admin/src/env-schema.ts',
            'apps/mobile/src/lib/env-schema.ts'
        ].flatMap((path) => {
            const specifiers = extractImportSpecifiers(tree.read(path));
            if (specifiers.length === 0)
                return [`${path}: no static import at all, expected the 'zod' import`];
            const disallowed = specifiers.filter((s) => s !== 'zod');
            return disallowed.length === 0
                ? []
                : [`${path}: imports from non-zod module(s): ${disallowed.join(', ')}`];
        })
};

/**
 * HOS-2359, OD-4, AC-20: UTMs are built only through `withUtm()`. No source file under
 * `packages/notifications/src` (test files and `__tests__` excluded) contains a `utm_`
 * literal; comment-only lines are ignored. At least 11 files are scanned.
 */
const utmOnlyThroughHelper: ScannerRule = {
    id: 'utm-only-through-helper',
    origin: 'packages/notifications/test/static-guards/utm-only-through-helper.guard.test.ts',
    check: ({ tree }) => {
        const src = 'packages/notifications/src';
        const files = tree
            .walk({ dir: src, skipDir: (name) => name === '__tests__' })
            .filter((path) => /\.tsx?$/.test(path) && !/\.(test|spec)\.tsx?$/.test(path));
        return [
            ...scanFloor({ label: src, files, min: 11 }),
            ...files.flatMap((file) =>
                tree
                    .read(file)
                    .split('\n')
                    .flatMap((line, index) => {
                        const trimmed = line.trim();
                        const comment =
                            trimmed.startsWith('//') ||
                            trimmed.startsWith('/*') ||
                            trimmed.startsWith('*');
                        return line.includes('utm_') && !comment
                            ? [`${file}:${index + 1}: utm_ literal, use withUtm()`]
                            : [];
                    })
            )
        ];
    }
};

/** HOS-1720: the auth-ui fallback map no longer advertises the old closed special-character list. */
const authUiFallbackTranslations: ScannerRule = {
    id: 'auth-ui-fallback-translations',
    origin: 'packages/auth-ui/test/hooks/use-auth-translations.hos1720.test.ts',
    check: ({ tree }) => {
        const file = 'packages/auth-ui/src/hooks/use-auth-translations.ts';
        const map = tree
            .read(file)
            .match(/const fallbacks: Record<string, string> = \{([\s\S]*?)\n {4}\};/)?.[1];
        if (map === undefined) return [`${file}: the fallbacks map is gone`];
        return map.includes('@$!%*?&')
            ? [`${file}: the fallbacks advertise the old closed list @$!%*?&`]
            : [];
    }
};

/** TEST:V8a:2: `subscribe-destination` delegates trial guards to `evaluateTrialStart`. */
const subscribeDestinationCanonical: ScannerRule = {
    id: 'subscribe-destination-canonical',
    origin: 'packages/verticals/test/publication/subscribe-destination-canonical.guard.test.ts',
    check: ({ tree }) => {
        const file = 'packages/verticals/src/publication/subscribe-destination.ts';
        const source = tree.read(file);
        return [
            ...(source.includes('evaluateTrialStart')
                ? []
                : [`${file}: must call evaluateTrialStart`]),
            ...['findTrialOfUser', 'findTrialByPseudonym', 'findTrialPlan', 'findActivationEvent']
                .filter((name) => source.includes(name))
                .map((name) => `${file}: queries trial rows itself (${name})`)
        ];
    }
};

/** Every module specifier of a source, dynamic `import()` and side-effect imports included. */
export function helpSpecifiersOf(source: string): string[] {
    const pattern =
        /(?:^|\n)\s*(?:import|export)\s[^;]*?from\s+['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
    return [...source.matchAll(pattern)].map((match) => match[1] ?? match[2] ?? match[3] ?? '');
}

/**
 * HOS-2410 AC-12: the runtime of `@repo/help` never reads the file system and never ships the
 * generator's parsers. The walk follows every relative import from `src/index.ts` (a
 * `.json` import is not followed), must reach at least 10 modules, and fails on `fs`,
 * `node:fs`, `fs/promises`, `node:fs/promises`, `yaml` or `marked`, or a generator module.
 */
const helpRuntimeImports: ScannerRule = {
    id: 'help-runtime-imports',
    origin: 'packages/help/test/runtime-imports.test.ts',
    check: ({ tree }) => {
        const src = 'packages/help/src';
        const forbidden = new Set([
            'fs',
            'node:fs',
            'fs/promises',
            'node:fs/promises',
            'yaml',
            'marked'
        ]);
        const seen = new Map<string, string[]>();
        const visit = (file: string): void => {
            if (seen.has(file)) return;
            const specifiers = helpSpecifiersOf(tree.read(file));
            seen.set(file, specifiers);
            const dir = file.slice(0, file.lastIndexOf('/'));
            for (const s of specifiers)
                if (s.startsWith('.') && !s.endsWith('.json'))
                    visit(`${normalize(`${dir}/${s}`)}.ts`);
        };
        visit(`${src}/index.ts`);
        return [
            ...(seen.size >= 10 ? [] : [`the walk reached ${seen.size} module(s), expected >= 10`]),
            ...[...seen].flatMap(([file, specifiers]) =>
                specifiers.filter((s) => forbidden.has(s)).map((s) => `${file} → ${s}`)
            ),
            ...[...seen.keys()]
                .filter((file) => file.startsWith(`${src}/generator`))
                .map((file) => `${file}: generator module reached from the runtime`)
        ];
    }
};

/** The package-boundary scanners. */
export const BOUNDARY_RULES: readonly ScannerRule[] = [
    testClockNeverInProduction,
    contractTestingNeverInProduction,
    paymentsFakeNeverInProduction,
    paymentsPackageBoundary,
    aiCoreIsolation,
    envSchemaPurity,
    utmOnlyThroughHelper,
    authUiFallbackTranslations,
    subscribeDestinationCanonical,
    helpRuntimeImports
];
