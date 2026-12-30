import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { cssSpecifiers, parseModuleEdges } from './module-edges.js';

const SECTIONS = [
    'dependencies',
    'devDependencies',
    'optionalDependencies',
    'peerDependencies'
] as const;

/** Indirect requirements without a reliable static reference in the app. */
export const PERMANENT_DEPENDENCIES: Readonly<Record<string, string>> = {
    'solid-js': 'TanStack devtools require this peer when Nitro bundles the application.',
    '@phosphor-icons/react': 'Vite prebundles this peer of the workspace icon package.',
    '@testing-library/dom':
        'Testing Library React and user-event require this peer to run component tests.',
    '@vitest/coverage-v8': 'Vitest resolves the V8 provider from the test:coverage command.',
    jsdom: 'Vitest loads the jsdom environment for component tests.'
};

/** Package scripts and the supported declaration sections of the admin manifest. */
export type AdminManifest = Partial<
    Readonly<Record<(typeof SECTIONS)[number] | 'scripts', Readonly<Record<string, string>>>>
>;

function packageName(specifier: string): string | undefined {
    return /^(?:@[^/\s]+\/)?[\w-][\w.-]*(?=\/|\?|$)/.exec(specifier)?.[0];
}

function commands(script: string): readonly string[] {
    // Keep quoted arguments intact. Only command positions count, not e.g. `echo vite`.
    const tokens = script.match(/"(?:\\.|[^"\\])*"|'[^']*'|&&|\|\||[;&|()]|[^\s;&|()"']+/g) ?? [];
    const found: string[] = [];
    let atCommand = true;
    for (const token of tokens) {
        if (/^(?:&&|\|\||[;&|()])$/.test(token)) atCommand = true;
        else if (atCommand && !/^(?:\w+=|--?$)/.test(token)) {
            if (['env', 'exec', 'pnpm', 'npm', 'npx', 'bun', 'bunx', 'dlx'].includes(token))
                continue;
            found.push(token);
            atCommand = false;
        }
    }
    return found;
}

/** Names direct declarations with no evidence of use, and repeated declarations. */
export function findUnusedDependencies({
    manifest,
    specifiers
}: {
    readonly manifest: AdminManifest;
    readonly specifiers: readonly string[];
}): { readonly unused: readonly string[]; readonly duplicates: readonly string[] } {
    const imported = new Set(specifiers.map(packageName));
    const bins = new Set(Object.values(manifest.scripts ?? {}).flatMap(commands));
    const used = (name: string): boolean => {
        const bin =
            name === 'typescript'
                ? 'tsc'
                : name === '@playwright/test'
                  ? 'playwright'
                  : name.split('/').at(-1);
        return imported.has(name) || (bin !== undefined && bins.has(bin));
    };
    const declarations = new Map<string, string[]>();
    for (const section of SECTIONS) {
        for (const name of Object.keys(manifest[section] ?? {})) {
            declarations.set(name, [...(declarations.get(name) ?? []), section]);
        }
    }
    const unused: string[] = [];
    const duplicates: string[] = [];
    for (const name of [...declarations.keys()].sort()) {
        const sections = declarations.get(name) ?? [];
        if (sections.length > 1) duplicates.push(`${name} (${sections.join(', ')})`);
        const typesFor = name.startsWith('@types/')
            ? name.slice(7).replace(/^(.*?)__(.*)$/, '@$1/$2')
            : undefined;
        if (
            !used(name) &&
            !(typesFor && used(typesFor)) &&
            !Object.hasOwn(PERMANENT_DEPENDENCIES, name)
        )
            unused.push(name);
    }
    return { unused, duplicates };
}

function specifiersIn(file: string): readonly string[] {
    const source = readFileSync(file, 'utf8');
    if (file.endsWith('.css')) return cssSpecifiers(source);
    const edges = parseModuleEdges({ file, source });
    return [
        ...edges.imports.map(({ specifier }) => specifier),
        ...edges.exportStars,
        ...[...edges.reexports.values()].map(({ target }) => target)
    ];
}

function configSpecifiers(file: string): readonly string[] {
    const source = readFileSync(file, 'utf8');
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    const references: string[] = [];
    const visit = (node: ts.Node): void => {
        // Vite also names packages in aliases, optimizeDeps and chunk matchers.
        if (ts.isStringLiteralLike(node)) {
            const text = node.text.replace(/^\/@/, '@');
            if (packageName(text)) references.push(text);
        }
        ts.forEachChild(node, visit);
    };
    visit(tree);
    return [...specifiersIn(file), ...references];
}

function collectTree(dir: string, filter: (file: string) => boolean): readonly string[] {
    if (!existsSync(dir)) return [];
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const file = join(dir, entry.name);
        if (entry.isDirectory()) return collectTree(file, filter);
        return filter(file) ? specifiersIn(file) : [];
    });
}

/** Scans admin-owned config, scripts and tests, plus CSS reached by production entries. */
export function collectDependencySpecifiers({
    adminDir,
    liveFiles
}: {
    readonly adminDir: string;
    readonly liveFiles: readonly string[];
}): readonly string[] {
    const isCode = (file: string): boolean => /\.[cm]?[jt]sx?$/.test(file);
    const configs = readdirSync(adminDir).filter((file) => /\.config\.[cm]?[jt]s$/.test(file));
    return [
        ...liveFiles.filter((file) => file.endsWith('.css')).flatMap(specifiersIn),
        ...configs.flatMap((file) => configSpecifiers(join(adminDir, file))),
        ...collectTree(join(adminDir, 'scripts'), isCode),
        ...collectTree(join(adminDir, 'test'), isCode),
        ...collectTree(
            join(adminDir, 'src'),
            (file) => isCode(file) && /\/__tests__\/|\.(?:test|spec)\./.test(file)
        )
    ];
}
