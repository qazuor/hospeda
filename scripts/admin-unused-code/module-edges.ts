/**
 * @file admin-unused-code/module-edges.ts
 * @description HOS-3705 (F3.80a) — reads the edges of one file for
 * `check-admin-unused-code.ts`: what it imports, what it re-exports and what
 * it exports itself. It knows nothing about liveness.
 *
 * Type edges are edges: a file that others import only for its types cannot
 * be deleted either.
 */

import { existsSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import ts from 'typescript';

/** One import of another module. */
export interface ModuleImport {
    readonly specifier: string;
    /** Exported names it asks for (`default` included), or the whole module. */
    readonly names: readonly string[] | 'all';
}

/** One `export ... from` clause. */
export interface Reexport {
    readonly target: string;
    /** Name in the target; `null` when it re-exports the whole namespace. */
    readonly imported: string | null;
}

/** Everything the scan needs to know about one file. */
export interface ModuleEdges {
    readonly imports: readonly ModuleImport[];
    /** `import.meta.glob` calls, each with its patterns as written. */
    readonly globs: readonly (readonly string[])[];
    readonly reexports: ReadonlyMap<string, Reexport>;
    readonly exportStars: readonly string[];
    readonly localExports: ReadonlySet<string>;
}

const CSS_IMPORT = /@import\s+(?:url\(\s*)?["']?([^"')\s;]+)/g;

/** Package-capable CSS directives, without treating comments as evidence. */
export function cssSpecifiers(source: string): readonly string[] {
    return [
        ...source
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .matchAll(/@(?:import|plugin)\s+(?:url\(\s*)?["']?([^"')\s;]+)/g)
    ].map((match) => match[1] ?? '');
}

/** `x.css` and `./x.css` name the same file in CSS and in `new URL(...)`. */
function asRelative(specifier: string): string {
    return /^(?:\.{1,2}\/|@\/|\/|[a-z]+:)/i.test(specifier) ? specifier : `./${specifier}`;
}

function parseCssEdges(source: string): ModuleEdges {
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '');
    return {
        imports: [...code.matchAll(CSS_IMPORT)].map((match) => ({
            specifier: asRelative(match[1] ?? ''),
            names: 'all'
        })),
        globs: [],
        reexports: new Map(),
        exportStars: [],
        localExports: new Set()
    };
}

/** The text of a plain string or a template literal without substitutions. */
function staticText(node: ts.Node | undefined): string | null {
    return node && ts.isStringLiteralLike(node) ? node.text : null;
}

/** Every name a declaration binds, through nested destructuring. */
function boundNames(name: ts.BindingName): readonly string[] {
    if (ts.isIdentifier(name)) return [name.text];
    return name.elements.flatMap((element) =>
        ts.isBindingElement(element) ? boundNames(element.name) : []
    );
}

function importOf(node: ts.ImportDeclaration): ModuleImport | null {
    const specifier = staticText(node.moduleSpecifier);
    if (specifier === null) return null;
    const clause = node.importClause;
    const bindings = clause?.namedBindings;
    if (!clause || (bindings && ts.isNamespaceImport(bindings))) return { specifier, names: 'all' };
    const named = bindings?.elements.map((element) => (element.propertyName ?? element.name).text);
    return { specifier, names: [...(clause.name ? ['default'] : []), ...(named ?? [])] };
}

/** `import('./x')`, also as a type: `import('./x').Name`. */
function inlineImportOf(node: ts.Node): ModuleImport | null {
    if (ts.isCallExpression(node) && node.expression.getText() === 'require') {
        const specifier = staticText(node.arguments[0]);
        return specifier === null ? null : { specifier, names: 'all' };
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const specifier = staticText(node.arguments[0]);
        return specifier === null ? null : { specifier, names: 'all' };
    }
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
        const specifier = staticText(node.argument.literal);
        if (specifier === null) return null;
        let qualifier = node.qualifier;
        while (qualifier && ts.isQualifiedName(qualifier)) qualifier = qualifier.left;
        return { specifier, names: qualifier ? [qualifier.text] : 'all' };
    }
    if (
        ts.isNewExpression(node) &&
        node.expression.getText() === 'URL' &&
        node.arguments?.[1]?.getText() === 'import.meta.url'
    ) {
        const specifier = staticText(node.arguments[0]);
        return specifier === null ? null : { specifier: asRelative(specifier), names: 'all' };
    }
    return null;
}

/** The patterns of an `import.meta.glob(...)` call, or null for anything else. */
function globOf(node: ts.Node): readonly string[] | null {
    if (!ts.isCallExpression(node) || node.expression.getText() !== 'import.meta.glob') return null;
    const [first] = node.arguments;
    const patterns = first && ts.isArrayLiteralExpression(first) ? [...first.elements] : [first];
    return patterns.map(staticText).filter((pattern) => pattern !== null);
}

/** Names a statement exports by declaring them. */
function declaredExports(node: ts.Node): readonly string[] {
    if (ts.isExportAssignment(node)) return ['default'];
    if (!ts.canHaveModifiers(node)) return [];
    const modifiers = ts.getModifiers(node) ?? [];
    if (!modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) return [];
    if (ts.isVariableStatement(node)) {
        return node.declarationList.declarations.flatMap((entry) => boundNames(entry.name));
    }
    if (
        ts.isFunctionDeclaration(node) ||
        ts.isClassDeclaration(node) ||
        ts.isEnumDeclaration(node) ||
        ts.isInterfaceDeclaration(node) ||
        ts.isTypeAliasDeclaration(node) ||
        ts.isModuleDeclaration(node)
    ) {
        return node.name ? [node.name.text] : [];
    }
    return [];
}

/**
 * Parses one source file into its import and export edges.
 *
 * @param input.file - File path; its extension picks the syntax
 * @param input.source - File contents
 */
export function parseModuleEdges({
    file,
    source
}: {
    readonly file: string;
    readonly source: string;
}): ModuleEdges {
    if (file.endsWith('.css')) return parseCssEdges(source);
    const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
    const imports: ModuleImport[] = [];
    const globs: (readonly string[])[] = [];
    const reexports = new Map<string, Reexport>();
    const exportStars: string[] = [];
    const localExports = new Set<string>();

    const readExportClause = (node: ts.ExportDeclaration): void => {
        const target = staticText(node.moduleSpecifier);
        const clause = node.exportClause;
        if (!clause) {
            if (target !== null) exportStars.push(target);
            return;
        }
        if (ts.isNamespaceExport(clause)) {
            if (target !== null) reexports.set(clause.name.text, { target, imported: null });
            return;
        }
        for (const { name, propertyName } of clause.elements) {
            if (target === null) localExports.add(name.text);
            else reexports.set(name.text, { target, imported: (propertyName ?? name).text });
        }
    };

    const visit = (node: ts.Node): void => {
        const found = ts.isImportDeclaration(node) ? importOf(node) : inlineImportOf(node);
        if (found) imports.push(found);
        const glob = globOf(node);
        if (glob) globs.push(glob);
        if (ts.isExportDeclaration(node)) readExportClause(node);
        for (const name of declaredExports(node)) localExports.add(name);
        ts.forEachChild(node, visit);
    };
    visit(sf);
    return { imports, globs, reexports, exportStars, localExports };
}

/** Absolute path of a specifier, or null when it names a package. */
function absoluteSpecifier(input: {
    readonly specifier: string;
    readonly fromFile: string;
    readonly srcDir: string;
}): string | null {
    const { specifier, fromFile, srcDir } = input;
    if (specifier.startsWith('@/')) return join(srcDir, specifier.slice(2));
    if (/^\.{1,2}\//.test(specifier) || specifier === '.' || specifier === '..') {
        return resolve(dirname(fromFile), specifier);
    }
    return null;
}

/**
 * Resolves one import specifier to a file inside `srcDir`, or null when it is
 * external or names nothing on disk. Vite queries (`./x.css?url`) are dropped.
 *
 * @param input.specifier - Raw import specifier
 * @param input.fromFile - Absolute path of the importing file
 * @param input.srcDir - Absolute admin src directory (alias target of `@/`)
 */
export function resolveSpecifier(input: {
    readonly specifier: string;
    readonly fromFile: string;
    readonly srcDir: string;
}): string | null {
    const path = absoluteSpecifier({ ...input, specifier: input.specifier.split('?')[0] ?? '' });
    if (path === null) return null;
    const base = path.replace(/\.m?js$/, '');
    const candidates = [
        ...(base === path ? [] : [`${base}.ts`, `${base}.tsx`]),
        path,
        `${path}.ts`,
        `${path}.tsx`,
        `${path}.css`,
        join(path, 'index.ts'),
        join(path, 'index.tsx')
    ];
    const hit = candidates.find((entry) => existsSync(entry) && statSync(entry).isFile());
    return hit && !relative(input.srcDir, hit).startsWith('..') ? hit : null;
}

/** Translates the glob syntax Vite documents: `*`, `**`, `?` and `{a,b}`. */
function globToRegExp(glob: string): RegExp {
    const source = glob.replace(/\*\*\/|\*\*|[*?{},]|[.+^$()|[\]\\]/g, (token) => {
        if (token === '**/') return '(?:.*/)?';
        if (token === '**') return '.*';
        if (token === '*') return '[^/]*';
        if (token === '?') return '[^/]';
        if (token === '{') return '(?:';
        if (token === '}') return ')';
        if (token === ',') return '|';
        return `\\${token}`;
    });
    return new RegExp(`^${source}$`);
}

/**
 * The files one `import.meta.glob` call loads. A pattern starting with `/` is
 * relative to the app folder, and one starting with `!` excludes.
 *
 * @param input.patterns - Patterns as written
 * @param input.fromFile - Absolute path of the calling file
 * @param input.srcDir - Absolute admin src directory
 * @param input.files - Absolute paths to match against
 */
export function matchGlob({
    patterns,
    fromFile,
    srcDir,
    files
}: {
    readonly patterns: readonly string[];
    readonly fromFile: string;
    readonly srcDir: string;
    readonly files: readonly string[];
}): readonly string[] {
    const compile = (pattern: string): RegExp => {
        const path = pattern.startsWith('/')
            ? join(dirname(srcDir), pattern)
            : absoluteSpecifier({ specifier: asRelative(pattern), fromFile, srcDir });
        return globToRegExp((path ?? pattern).split(sep).join('/'));
    };
    const wanted = patterns.filter((entry) => !entry.startsWith('!')).map(compile);
    const refused = patterns
        .filter((entry) => entry.startsWith('!'))
        .map((entry) => compile(entry.slice(1)));
    return files.filter((file) => {
        const path = file.split(sep).join('/');
        return wanted.some((re) => re.test(path)) && !refused.some((re) => re.test(path));
    });
}
