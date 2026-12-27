/**
 * @file agreement-guard-scan.ts
 * @description Syntax helpers shared by the two agreement guards (HOS-3594, HOS-3603):
 * `check-agreement-propagation-coverage` and `check-agreement-children-never-call-provider`.
 *
 * They read ONE file at a time with the TypeScript parser and never ask the type checker, so a
 * value is followed by its name inside its own file and no further. Each guard states in its
 * header what that leaves unseen.
 */
import ts from 'typescript';

/** Parses a source file with parent links, which every helper below needs. */
export function parseSource({
    file,
    source
}: {
    readonly file: string;
    readonly source: string;
}): ts.SourceFile {
    return ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
}

/** Every node under `root`, itself included. */
export function* nodesOf(root: ts.Node): Generator<ts.Node> {
    yield root;
    const children: ts.Node[] = [];
    ts.forEachChild(root, (child) => void children.push(child));
    for (const child of children) yield* nodesOf(child);
}

/** Drops the wrappers that do not change a value: parentheses, `!`, `as`, `satisfies`, `await`. */
export function unwrap(node: ts.Expression): ts.Expression {
    let current = node;
    while (
        ts.isParenthesizedExpression(current) ||
        ts.isNonNullExpression(current) ||
        ts.isAsExpression(current) ||
        ts.isSatisfiesExpression(current) ||
        ts.isAwaitExpression(current)
    )
        current = current.expression;
    return current;
}

/** The name an expression ends in: `x`, `a.x`, `a?.x`, `a['x']` or, without its `#`, `a.#x`. */
export function lastName(node: ts.Expression): string | undefined {
    const expression = unwrap(node);
    if (ts.isIdentifier(expression)) return expression.text;
    if (ts.isPropertyAccessExpression(expression)) return expression.name.text.replace(/^#/, '');
    if (
        ts.isElementAccessExpression(expression) &&
        ts.isStringLiteralLike(expression.argumentExpression)
    )
        return expression.argumentExpression.text;
    return undefined;
}

/** The object of `a.x` or `a['x']`. */
export function ownerOf(node: ts.Expression): ts.Expression | undefined {
    const expression = unwrap(node);
    return ts.isPropertyAccessExpression(expression) || ts.isElementAccessExpression(expression)
        ? expression.expression
        : undefined;
}

/** The static name of a property, or undefined for a computed one. */
export function propertyName(name: ts.PropertyName | undefined): string | undefined {
    if (!name) return undefined;
    if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) return name.text;
    if (ts.isComputedPropertyName(name) && ts.isStringLiteralLike(name.expression))
        return name.expression.text;
    return undefined;
}

/** The name a human gives a function: its own, its variable's or its property's. */
function functionName(fn: ts.SignatureDeclaration): string | undefined {
    if ((ts.isFunctionDeclaration(fn) || ts.isFunctionExpression(fn)) && fn.name)
        return fn.name.text;
    if (ts.isMethodDeclaration(fn) || ts.isGetAccessor(fn)) return propertyName(fn.name);
    if (ts.isConstructorDeclaration(fn)) return 'constructor';
    if (ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name))
        return fn.parent.name.text;
    if (ts.isPropertyAssignment(fn.parent)) return propertyName(fn.parent.name);
    return undefined;
}

/** Whether a node is a function with a body of its own. */
function isImplementation(node: ts.Node): node is ts.SignatureDeclaration & { body: ts.Node } {
    return ts.isFunctionLike(node) && 'body' in node && node.body !== undefined;
}

/**
 * The named functions around a node, outermost first and joined by dots
 * (`abandonPendingAuthorization.write`), or `<module>`. Anonymous callbacks are climbed past.
 */
export function symbolOf(node: ts.Node): string {
    const names: string[] = [];
    for (let parent = node.parent; parent; parent = parent.parent) {
        if (!isImplementation(parent)) continue;
        const name = functionName(parent);
        if (name !== undefined) names.unshift(name);
    }
    return names.length ? names.join('.') : '<module>';
}

/** The functions of a file by {@link symbolOf} path; a repeated path keeps every node. */
export function functionsOf(sf: ts.SourceFile): ReadonlyMap<string, readonly ts.Node[]> {
    const found = new Map<string, ts.Node[]>([['<module>', [sf]]]);
    for (const node of nodesOf(sf)) {
        if (!isImplementation(node)) continue;
        const name = functionName(node);
        if (name === undefined) continue;
        const outer = symbolOf(node);
        const path = outer === '<module>' ? name : `${outer}.${name}`;
        found.set(path, [...(found.get(path) ?? []), node]);
    }
    return found;
}

/** Source text without comments or whitespace, so a reformat never changes a comparison. */
export function compact(node: ts.Node): string {
    const sf = node.getSourceFile();
    const parts: string[] = [];
    const visit = (current: ts.Node): void => {
        const children = current.getChildren(sf);
        if (children.length === 0) {
            parts.push(current.getText(sf));
            return;
        }
        for (const child of children) if (!ts.isJSDoc(child)) visit(child);
    };
    visit(node);
    return parts
        .join('')
        .replace(/\s+/g, '')
        .replace(/,(?=[)\]}])/g, '');
}

/** One line number, counted from 1. */
export function lineOf(node: ts.Node): number {
    const sf = node.getSourceFile();
    return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

/**
 * The local names a file gives to an exported name: the name itself, an import alias
 * (`import { a as b }`), a destructuring alias (`const { a: b } = pkg`) and a plain copy
 * (`const b = a`, `const b = pkg.a`, `b = a`, or one branch of a ternary). `wrappers` are calls whose first argument is still the
 * same thing, such as drizzle's `alias(table, 'name')`.
 */
export function localNames({
    sf,
    names,
    wrappers = []
}: {
    readonly sf: ts.SourceFile;
    readonly names: ReadonlySet<string>;
    readonly wrappers?: readonly string[];
}): ReadonlySet<string> {
    const found = new Set(names);
    const refers = (node: ts.Expression): boolean => {
        const expression = unwrap(node);
        if (ts.isConditionalExpression(expression))
            return refers(expression.whenTrue) || refers(expression.whenFalse);
        if (ts.isCallExpression(expression)) {
            const callee = lastName(expression.expression);
            const [first] = expression.arguments;
            return callee !== undefined && wrappers.includes(callee) && !!first && refers(first);
        }
        const name = lastName(expression);
        return name !== undefined && found.has(name);
    };
    const all = [...nodesOf(sf)];
    for (let size = -1; size !== found.size; ) {
        size = found.size;
        for (const node of all) {
            if (ts.isImportSpecifier(node) && names.has((node.propertyName ?? node.name).text))
                found.add(node.name.text);
            else if (ts.isBindingElement(node) && ts.isIdentifier(node.name)) {
                const source = node.propertyName ? propertyName(node.propertyName) : node.name.text;
                if (source !== undefined && names.has(source)) found.add(node.name.text);
            } else if (
                ts.isVariableDeclaration(node) &&
                ts.isIdentifier(node.name) &&
                node.initializer &&
                refers(node.initializer)
            )
                found.add(node.name.text);
            else if (
                ts.isBinaryExpression(node) &&
                node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                ts.isIdentifier(node.left) &&
                refers(node.right)
            )
                found.add(node.left.text);
        }
    }
    return found;
}

/**
 * The names under which the tree re-exports `names`: `export { a as b }` and
 * `export const b = a`. One pass: a re-export of a renamed re-export is not followed.
 */
export function reExportedNames({
    files,
    names
}: {
    readonly files: Iterable<ts.SourceFile>;
    readonly names: ReadonlySet<string>;
}): ReadonlySet<string> {
    const found = new Set(names);
    for (const sf of files) {
        for (const statement of sf.statements) {
            if (ts.isExportDeclaration(statement)) {
                const clause = statement.exportClause;
                if (!clause || !ts.isNamedExports(clause)) continue;
                for (const element of clause.elements)
                    if (names.has((element.propertyName ?? element.name).text))
                        found.add(element.name.text);
            } else if (
                ts.isVariableStatement(statement) &&
                statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
            ) {
                for (const { name, initializer } of statement.declarationList.declarations) {
                    const source = initializer && lastName(initializer);
                    if (ts.isIdentifier(name) && source !== undefined && names.has(source))
                        found.add(name.text);
                }
            }
        }
    }
    return found;
}
