/**
 * @file module-graph.ts
 * @description The minimum name resolution the mutation error notice guard needs (HOS-3906):
 * which function a name of a file points to, through imports, barrels, hook factories and
 * destructuring. It parses text and never runs the type checker, so it stays fast.
 */

import ts from 'typescript';

/** Source files by path relative to `apps/admin/src`. */
export type SourceFiles = ReadonlyMap<string, string>;

/** Any function-like node with a body. */
export type FunctionNode = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression;

/** A function found by name. */
export interface NamedFunction {
    readonly file: string;
    readonly name: string;
    readonly node: FunctionNode;
}

/** The library whose `useMutation` the panel calls. The only package the graph follows. */
const QUERY_PACKAGE = '@tanstack/react-query';

/** The name of a link to a whole module: `import * as x` or `export * as x`. */
const WHOLE_MODULE = '*';

/** What a top-level name of a module is. */
type Declaration =
    | { readonly kind: 'library' }
    | { readonly kind: 'namespace' }
    | { readonly kind: 'function'; readonly node: FunctionNode }
    | { readonly kind: 'value'; readonly init: ts.Expression }
    | { readonly kind: 'member'; readonly init: ts.Expression; readonly member: string };

interface Module {
    readonly source: ts.SourceFile;
    readonly declarations: ReadonlyMap<string, Declaration>;
    /** Local or exported name → where it comes from. */
    readonly links: ReadonlyMap<string, { readonly from: string; readonly name: string }>;
    readonly stars: readonly string[];
}

/** Removes parentheses, casts and `!` around an expression. */
export function unwrap(node: ts.Expression): ts.Expression {
    let current = node;
    while (
        ts.isParenthesizedExpression(current) ||
        ts.isAsExpression(current) ||
        ts.isNonNullExpression(current) ||
        ts.isSatisfiesExpression(current)
    )
        current = current.expression;
    return current;
}

/** Whether a node is a function with a body the guard can read. */
export function isFunctionNode(node: ts.Node | undefined): node is FunctionNode {
    return (
        node !== undefined &&
        (ts.isFunctionDeclaration(node) ||
            ts.isArrowFunction(node) ||
            ts.isFunctionExpression(node))
    );
}

/** The name of a function: its own, or the one of the constant that holds it. */
export function functionName(node: FunctionNode): string | undefined {
    if (node.name) return node.name.text;
    let { parent }: { parent: ts.Node } = node;
    while (ts.isAsExpression(parent) || ts.isParenthesizedExpression(parent))
        parent = parent.parent;
    // `const save = useCallback(async () => {...}, [])` is named `save` too.
    if (ts.isCallExpression(parent) && parent.arguments[0] === node) parent = parent.parent;
    return ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)
        ? parent.name.text
        : undefined;
}

/** Visits a node and everything below it. */
export function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
    visit(node);
    ts.forEachChild(node, (child) => walk(child, visit));
}

/** The names a list of statements declares. */
function declarationsOf(statements: readonly ts.Statement[]): Map<string, Declaration> {
    const out = new Map<string, Declaration>();
    for (const statement of statements) {
        if (ts.isFunctionDeclaration(statement) && statement.name && statement.body)
            out.set(statement.name.text, { kind: 'function', node: statement });
        if (!ts.isVariableStatement(statement)) continue;
        for (const { name, initializer } of statement.declarationList.declarations) {
            if (!initializer) continue;
            const init = unwrap(initializer);
            if (ts.isIdentifier(name))
                out.set(
                    name.text,
                    isFunctionNode(init)
                        ? { kind: 'function', node: init }
                        : { kind: 'value', init }
                );
            if (!ts.isObjectBindingPattern(name)) continue;
            for (const element of name.elements) {
                if (!ts.isIdentifier(element.name)) continue;
                const member = element.propertyName?.getText() ?? element.name.text;
                out.set(element.name.text, { kind: 'member', init, member });
            }
        }
    }
    return out;
}

/** Name resolution over a set of source files. */
export interface ModuleGraph {
    readonly files: readonly string[];
    readonly sourceOf: (file: string) => ts.SourceFile;
    /** The function an expression of a file points to, or `undefined`. */
    readonly resolve: (args: {
        readonly file: string;
        readonly expression: ts.Expression;
    }) => NamedFunction | undefined;
    /**
     * Whether an expression of a file is the `useMutation` of the library, also when the import
     * renames it, reads it from a namespace or gets it through another module of the panel.
     */
    readonly isUseMutation: (args: {
        readonly file: string;
        readonly expression: ts.Expression;
    }) => boolean;
}

/** What an expression points to: a function of the panel or a name of the library. */
type Target =
    | ({ readonly kind: 'function' } & NamedFunction)
    | { readonly kind: 'library'; readonly name: string };

/**
 * Parses the files and returns the resolver.
 *
 * @param args.files - Source text by path relative to `src`
 */
export function createModuleGraph({ files }: { readonly files: SourceFiles }): ModuleGraph {
    const resolveModule = (from: string, specifier: string): string | undefined => {
        if (specifier === QUERY_PACKAGE) return QUERY_PACKAGE;
        let base: string;
        if (specifier.startsWith('@/')) base = specifier.slice(2);
        else if (specifier.startsWith('.')) {
            const parts = from.split('/').slice(0, -1);
            for (const part of specifier.split('/')) {
                if (part === '..') parts.pop();
                else if (part !== '.') parts.push(part);
            }
            base = parts.join('/');
        } else return undefined;
        return [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find(
            (path) => files.has(path)
        );
    };

    const parse = (file: string): Module => {
        const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
        const text = files.get(file) ?? '';
        const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
        const links = new Map<string, { from: string; name: string }>();
        const stars: string[] = [];
        for (const statement of source.statements) {
            const isImport = ts.isImportDeclaration(statement);
            if (!isImport && !ts.isExportDeclaration(statement)) continue;
            const specifier = statement.moduleSpecifier;
            if (!specifier || !ts.isStringLiteral(specifier)) continue;
            const from = resolveModule(file, specifier.text);
            if (!from) continue;
            const named = isImport ? statement.importClause?.namedBindings : statement.exportClause;
            if (!isImport && !named) stars.push(from);
            if (named && (ts.isNamespaceImport(named) || ts.isNamespaceExport(named)))
                links.set(named.name.text, { from, name: WHOLE_MODULE });
            if (!named || !(ts.isNamedImports(named) || ts.isNamedExports(named))) continue;
            for (const element of named.elements)
                links.set(element.name.text, {
                    from,
                    name: (element.propertyName ?? element.name).text
                });
        }
        return { source, declarations: declarationsOf(source.statements), links, stars };
    };

    const modules = new Map([...files.keys()].map((file) => [file, parse(file)]));

    /** A name of a module, followed to where it is declared. */
    const lookup = (
        file: string,
        name: string,
        seen = new Set<string>()
    ):
        | { readonly file: string; readonly name: string; readonly found: Declaration }
        | undefined => {
        if (name === WHOLE_MODULE) return { file, name, found: { kind: 'namespace' } };
        if (file === QUERY_PACKAGE) return { file, name, found: { kind: 'library' } };
        const key = `${file}#${name}`;
        const module = modules.get(file);
        if (!module || seen.has(key)) return undefined;
        seen.add(key);
        const own = module.declarations.get(name);
        if (own) return { file, name, found: own };
        const link = module.links.get(name);
        if (link) return lookup(link.from, link.name, seen);
        for (const star of module.stars) {
            const found = lookup(star, name, seen);
            if (found) return found;
        }
        return undefined;
    };

    /** `member` of the object that an expression of `file` builds with a factory. */
    const resolveMember = (
        file: string,
        object: ts.Expression,
        member: string,
        local: ReadonlyMap<string, Declaration> = new Map()
    ): Target | undefined => {
        const target = unwrap(object);
        if (ts.isIdentifier(target)) {
            const inner = local.get(target.text);
            if (inner?.kind === 'value') return resolveMember(file, inner.init, member, local);
            const outer = lookup(file, target.text);
            if (outer?.found.kind === 'namespace') return targetOf(outer.file, member);
            return outer?.found.kind === 'value'
                ? resolveMember(outer.file, outer.found.init, member)
                : undefined;
        }
        if (!ts.isCallExpression(target)) return undefined;
        const factory = follow({ file, expression: target.expression });
        if (factory?.kind !== 'function') return undefined;
        const { body } = factory.node;
        if (!body || !ts.isBlock(body)) return undefined;
        const inside = declarationsOf(body.statements);
        const own = inside.get(member);
        if (own?.kind === 'function')
            return { kind: 'function', file: factory.file, name: member, node: own.node };
        for (const statement of body.statements) {
            const returned =
                ts.isReturnStatement(statement) && statement.expression
                    ? unwrap(statement.expression)
                    : undefined;
            if (!returned || !ts.isObjectLiteralExpression(returned)) continue;
            for (const property of returned.properties) {
                if (!ts.isSpreadAssignment(property)) continue;
                const found = resolveMember(factory.file, property.expression, member, inside);
                if (found) return found;
            }
        }
        return undefined;
    };

    /** What a name of a module points to. */
    const targetOf = (file: string, name: string): Target | undefined => {
        const result = lookup(file, name);
        if (!result) return undefined;
        const { found } = result;
        if (found.kind === 'library') return { kind: 'library', name: result.name };
        if (found.kind === 'namespace') return undefined;
        if (found.kind === 'function')
            return { kind: 'function', file: result.file, name: result.name, node: found.node };
        if (found.kind === 'member') return resolveMember(result.file, found.init, found.member);
        return follow({ file: result.file, expression: found.init });
    };

    const follow = ({
        file,
        expression
    }: {
        readonly file: string;
        readonly expression: ts.Expression;
    }): Target | undefined => {
        const target = unwrap(expression);
        if (ts.isPropertyAccessExpression(target))
            return resolveMember(file, target.expression, target.name.text);
        // `query['useMutation']`
        if (
            ts.isElementAccessExpression(target) &&
            ts.isStringLiteralLike(target.argumentExpression)
        )
            return resolveMember(file, target.expression, target.argumentExpression.text);
        return ts.isIdentifier(target) ? targetOf(file, target.text) : undefined;
    };

    return {
        files: [...files.keys()],
        sourceOf: (file) => {
            const module = modules.get(file);
            if (!module) throw new Error(`${file} is not in the graph`);
            return module.source;
        },
        resolve: (args) => {
            const target = follow(args);
            return target?.kind === 'function' ? target : undefined;
        },
        isUseMutation: (args) => {
            const target = follow(args);
            return target?.kind === 'library' && target.name === 'useMutation';
        }
    };
}
