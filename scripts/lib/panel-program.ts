/**
 * The TypeScript program of the admin panel and who calls whom inside it (HOS-3966).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import ts from 'typescript';
import { type CallArguments, propertyName, returnedValues, unwrap, wrapped } from './static-ts.js';

/** Root of the panel sources; what `@/` stands for. */
export const ADMIN_SRC = 'apps/admin/src';
/** Calls that return the function they receive, so its name is the one of the constant. */
const FUNCTION_WRAPPERS = /^(?:React\.)?(?:useCallback|memo|forwardRef)$/;

/** A source file of the panel, with its path relative to the repository root. */
export interface SourceText {
    readonly file: string;
    readonly source: string;
}

/**
 * Reads the sources an app ships, without its tests. Files not added to git yet count too, so a
 * local run sees what CI will see.
 *
 * @param input - `root`: absolute root of the repository; `trees`: folders to read, relative.
 * @throws {Error} When git cannot list the files.
 */
export function readShippedSources({
    root,
    trees
}: {
    readonly root: string;
    readonly trees: readonly string[];
}): readonly SourceText[] {
    const listed = execFileSync(
        'git',
        ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...trees],
        { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
    ).split('\0');
    return [...new Set(listed)]
        .filter(
            (file) =>
                /\.(?:ts|tsx|astro)$/.test(file) &&
                !/(?:\.test\.|\/__tests__\/)/.test(file) &&
                existsSync(join(root, file))
        )
        .map((file) => ({ file, source: readFileSync(join(root, file), 'utf8') }));
}

/** A place that calls a function, also as a JSX element. */
export interface Caller {
    readonly node: ts.Node;
    readonly args: CallArguments;
}

/** The calls to a function. `open` tells that there may be others nobody can see. */
export interface Callers {
    readonly calls: readonly Caller[];
    readonly open: boolean;
}

/** Names of an object that are used; `all` when they cannot be told apart. */
export type UsedMembers = ReadonlySet<string> | 'all';

/** Builds a program with only these files: packages stay unresolved, on purpose. */
export function createPanelProgram({
    files
}: {
    readonly files: readonly SourceText[];
}): ts.Program {
    const sources = new Map(files.map(({ file, source }) => [`/${file}`, source]));
    const options: ts.CompilerOptions = {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        jsx: ts.JsxEmit.Preserve,
        lib: ['lib.es2022.d.ts'],
        strict: true,
        types: [],
        noEmit: true
    };
    const base = ts.createCompilerHost(options);
    const locate = (name: string, from: string): string | undefined => {
        const path = name.startsWith('@/')
            ? `/${ADMIN_SRC}/${name.slice(2)}`
            : name.startsWith('.')
              ? posix.join(posix.dirname(from), name)
              : null;
        if (path === null) return undefined;
        const stem = path.replace(/\.jsx?$/, '');
        return [path, `${stem}.ts`, `${stem}.tsx`, `${path}/index.ts`, `${path}/index.tsx`].find(
            (candidate) => sources.has(candidate)
        );
    };
    return ts.createProgram({
        rootNames: [...sources.keys()],
        options,
        host: {
            ...base,
            getCurrentDirectory: () => '/',
            fileExists: (path) => sources.has(path) || base.fileExists(path),
            readFile: (path) => sources.get(path) ?? base.readFile(path),
            getSourceFile: (path, version) => {
                const text = sources.get(path);
                return text === undefined
                    ? base.getSourceFile(path, version)
                    : ts.createSourceFile(path, text, version, true);
            },
            resolveModuleNameLiterals: (literals, from) =>
                literals.map(({ text }) => {
                    const resolvedFileName = locate(text, from);
                    return {
                        resolvedModule: resolvedFileName
                            ? {
                                  resolvedFileName,
                                  extension: resolvedFileName.endsWith('x')
                                      ? ts.Extension.Tsx
                                      : ts.Extension.Ts
                              }
                            : undefined
                    };
                })
        }
    });
}

/** The name other code uses to call a function, or null when it has none. */
function nameOf(fn: ts.Node): ts.Node | null {
    if ((ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn)) && fn.name) return fn.name;
    let current = fn;
    while (
        unwrap(current.parent) === unwrap(current) ||
        (ts.isCallExpression(current.parent) &&
            FUNCTION_WRAPPERS.test(current.parent.expression.getText()))
    )
        current = current.parent;
    const owner = current.parent;
    return (ts.isVariableDeclaration(owner) ||
        ts.isPropertyAssignment(owner) ||
        ts.isPropertyDeclaration(owner)) &&
        owner.initializer === current
        ? owner.name
        : null;
}

/** How a name is used: called, only mentioned, or handed over as a value. */
export function useOf(name: ts.Node): Caller | 'mention' | 'value' {
    let node = name;
    if (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) node = node.parent;
    while (unwrap(node.parent) === unwrap(node)) node = node.parent;
    const { parent } = node;
    if (ts.isCallExpression(parent) && parent.expression === node)
        return { node: parent, args: parent.arguments };
    if (
        ts.isCallExpression(parent) &&
        parent.arguments[0] === node &&
        /^(?:React\.)?createElement$/.test(parent.expression.getText())
    )
        return { node: parent, args: parent.arguments.slice(1, 2) };
    if (
        (ts.isJsxOpeningElement(parent) || ts.isJsxSelfClosingElement(parent)) &&
        parent.tagName === node
    )
        return { node: parent, args: parent.attributes };
    if (
        ts.isImportSpecifier(parent) ||
        ts.isExportSpecifier(parent) ||
        ts.isJsxClosingElement(parent) ||
        ts.isTypeQueryNode(parent)
    )
        return 'mention';
    // `{ save }` names the property and hands over the function at the same time.
    const isItsName = 'name' in parent && parent.name === node;
    return isItsName && !ts.isShorthandPropertyAssignment(parent) ? 'mention' : 'value';
}

/** Finds the uses of the functions of the program. */
export function createCallFinder({
    program,
    files,
    symbolOf
}: {
    readonly program: ts.Program;
    readonly files: readonly SourceText[];
    readonly symbolOf: (node: ts.Node) => ts.Symbol | undefined;
}) {
    const byName = new Map<string, ts.Identifier[]>();
    for (const { file } of files) {
        const visit = (node: ts.Node): void => {
            if (ts.isIdentifier(node)) {
                const known = byName.get(node.text);
                if (known) known.push(node);
                else byName.set(node.text, [node]);
            }
            ts.forEachChild(node, visit);
        };
        const source = program.getSourceFile(`/${file}`);
        if (source) visit(source);
    }

    /** Every place that names something, also under another name after an import or export. */
    function usesOf({
        name,
        same
    }: {
        readonly name: string;
        readonly same: (node: ts.Identifier) => boolean;
    }): readonly ts.Identifier[] {
        const found = new Set<ts.Identifier>();
        const names = new Set([name]);
        for (const current of names) {
            for (const node of byName.get(current) ?? []) {
                if (!same(node)) continue;
                found.add(node);
                const { parent } = node;
                if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent))
                    names.add(parent.name.text);
            }
        }
        return [...found];
    }

    function usesOfName(name: ts.Node): readonly ts.Identifier[] {
        const symbol = symbolOf(name);
        return symbol
            ? usesOf({ name: name.getText(), same: (node) => symbolOf(node) === symbol })
            : [];
    }

    const cache = new Map<ts.Node, Callers>();
    /** The calls to a function of the program. */
    function callersOf(fn: ts.Node): Callers {
        const known = cache.get(fn);
        if (known) return known;
        const name = nameOf(fn);
        const uses = name ? usesOfName(name).map(useOf) : [];
        const calls = uses.filter((use) => typeof use !== 'string');
        const callers = { calls, open: calls.length === 0 || uses.includes('value') };
        cache.set(fn, callers);
        return callers;
    }

    /** The function whose returned object literal contains a node, if that is where it is. */
    function returnedFrom(node: ts.Node): ts.SignatureDeclaration | null {
        const value = wrapped(node);
        const { parent } = value;
        const fn = ts.findAncestor(value, ts.isFunctionLike);
        if (!fn) return null;
        return ts.isReturnStatement(parent) || (ts.isArrowFunction(parent) && parent.body === value)
            ? fn
            : null;
    }

    /** Which members of the object a call returns are used by someone. */
    function usedMembers(call: ts.Node, seen: ReadonlySet<ts.Node> = new Set()): UsedMembers {
        if (seen.has(call)) return new Set();
        const visited = new Set([...seen, call]);
        const throughCallers = (fn: ts.SignatureDeclaration): UsedMembers => {
            const callers = callersOf(fn);
            return callers.open
                ? 'all'
                : joinMembers(callers.calls.map(({ node }) => usedMembers(node, visited)));
        };
        const value = wrapped(call);
        const { parent } = value;
        if (ts.isPropertyAccessExpression(parent)) return new Set([parent.name.text]);
        const outer = returnedFrom(call);
        if (outer) return throughCallers(outer);
        if (!ts.isVariableDeclaration(parent)) return 'all';
        if (ts.isObjectBindingPattern(parent.name)) return boundNames(parent.name);
        if (!ts.isIdentifier(parent.name)) return 'all';
        return joinMembers(
            usesOfName(parent.name).map((name): UsedMembers => {
                const use = name.parent;
                if (ts.isPropertyAccessExpression(use) && use.expression === name)
                    return new Set([use.name.text]);
                if (ts.isVariableDeclaration(use) && use.initializer === name)
                    return ts.isObjectBindingPattern(use.name) ? boundNames(use.name) : 'all';
                if (ts.isSpreadAssignment(use)) {
                    const fn = returnedFrom(use.parent);
                    return fn ? throughCallers(fn) : 'all';
                }
                return useOf(name) === 'mention' ? new Set() : 'all';
            })
        );
    }

    /**
     * Which members of the object `fn` returns end up running `inner`, a node inside it.
     * `carried` are the names a spread brings from the factory below.
     */
    function membersReaching({
        fn,
        inner,
        carried
    }: {
        readonly fn: ts.SignatureDeclaration;
        readonly inner: ts.Node;
        readonly carried: UsedMembers;
    }): UsedMembers {
        const returned = returnedValues(fn).map(({ value }) => unwrap(value));
        const object = returned[0];
        if (returned.length !== 1 || !object || !ts.isObjectLiteralExpression(object)) return 'all';
        const reaches = (start: ts.Node): boolean => {
            const seen = new Set<ts.Node>();
            const visit = (node: ts.Node): boolean => {
                if (node === inner) return true;
                if (ts.isIdentifier(node)) {
                    let declaration: ts.Node | undefined = symbolOf(node)?.valueDeclaration;
                    if (declaration && ts.isBindingElement(declaration))
                        declaration = ts.findAncestor(declaration, ts.isVariableDeclaration);
                    const isLocal =
                        declaration &&
                        !ts.isParameter(declaration) &&
                        ts.findAncestor(declaration, (parent) => parent === fn);
                    if (declaration && isLocal && !seen.has(declaration)) {
                        seen.add(declaration);
                        if (visit(declaration)) return true;
                    }
                }
                return ts.forEachChild(node, visit) ?? false;
            };
            return visit(start);
        };
        const members = object.properties.map((property): UsedMembers => {
            if (!reaches(property)) return new Set();
            if (ts.isSpreadAssignment(property)) return carried;
            const name = property.name ? propertyName(property.name) : null;
            return name === null ? 'all' : new Set([name]);
        });
        return joinMembers(members);
    }

    return { callersOf, membersReaching, usedMembers, usesOf };
}

function boundNames(pattern: ts.ObjectBindingPattern): UsedMembers {
    const names = pattern.elements.map((element) => {
        const key = element.propertyName ?? element.name;
        return element.dotDotDotToken || !ts.isIdentifier(key) ? null : key.text;
    });
    return names.includes(null) ? 'all' : new Set(names.filter((name) => name !== null));
}

function joinMembers(parts: readonly UsedMembers[]): UsedMembers {
    const names = new Set<string>();
    for (const part of parts) {
        if (part === 'all') return 'all';
        for (const name of part) names.add(name);
    }
    return names;
}
