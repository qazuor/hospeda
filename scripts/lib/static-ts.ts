/**
 * Small questions about TypeScript syntax shared by the readers of `scripts/lib` (HOS-3966):
 * they only look at the tree, never at types.
 */
import ts from 'typescript';

/** What a call hands to a function: its arguments, or the attributes of a JSX element. */
export type CallArguments = readonly ts.Expression[] | ts.JsxAttributes;

/** What each parameter receives in the call being followed; `null` is an omitted argument. */
export type Bindings = ReadonlyMap<
    ts.ParameterDeclaration,
    ts.Expression | ts.JsxAttributes | null
>;

/** A condition a statement hangs on, and whether it has to hold to get there. */
export interface Guard {
    readonly condition: ts.Expression;
    readonly holds: boolean;
}

/** Takes parentheses, casts, `satisfies`, `!` and `await` off an expression. */
export function unwrap(node: ts.Node): ts.Node {
    let current = node;
    while (
        ts.isParenthesizedExpression(current) ||
        ts.isAsExpression(current) ||
        ts.isSatisfiesExpression(current) ||
        ts.isNonNullExpression(current) ||
        ts.isAwaitExpression(current)
    )
        current = current.expression;
    return current;
}

/** The outermost node that is still the same value: the opposite of {@link unwrap}. */
export function wrapped(node: ts.Node): ts.Node {
    let current = node;
    while (current.parent && unwrap(current.parent) === unwrap(node)) current = current.parent;
    return current;
}

/** The text of a property name, or null when it is computed. */
export function propertyName(name: ts.PropertyName | ts.JsxAttributeName): string | null {
    return ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)
        ? name.text
        : null;
}

/** Each value a function can return, with the `if`s that lead to it. */
export function returnedValues(
    fn: ts.SignatureDeclaration
): readonly { readonly value: ts.Expression; readonly guards: readonly Guard[] }[] {
    const { body } = fn as ts.FunctionLikeDeclaration;
    if (!body) return [];
    if (!ts.isBlock(body)) return [{ value: body as ts.Expression, guards: [] }];
    const found: { value: ts.Expression; guards: readonly Guard[] }[] = [];

    /** Collects the returns of a statement and tells whether the code after it is reached. */
    const visit = (node: ts.Node, guards: readonly Guard[]): boolean => {
        if (ts.isFunctionLike(node)) return false;
        if (ts.isThrowStatement(node)) return true;
        if (ts.isReturnStatement(node)) {
            if (node.expression) found.push({ value: node.expression, guards });
            return true;
        }
        if (ts.isIfStatement(node)) {
            const condition = node.expression;
            const thenEnds = visit(node.thenStatement, [...guards, { condition, holds: true }]);
            const elseEnds = node.elseStatement
                ? visit(node.elseStatement, [...guards, { condition, holds: false }])
                : false;
            return thenEnds && elseEnds;
        }
        if (ts.isBlock(node)) {
            let current = guards;
            for (const statement of node.statements) {
                if (visit(statement, current)) return true;
                if (
                    ts.isIfStatement(statement) &&
                    !statement.elseStatement &&
                    alwaysEnds(statement.thenStatement)
                )
                    current = [...current, { condition: statement.expression, holds: false }];
            }
            return false;
        }
        // Loops, `switch` and `try`: their returns are kept without a guard of their own.
        ts.forEachChild(node, (child) => {
            visit(child, guards);
        });
        return false;
    };
    visit(body, []);
    return found;
}

function alwaysEnds(node: ts.Statement): boolean {
    const last = ts.isBlock(node) ? node.statements.at(-1) : node;
    return last !== undefined && (ts.isReturnStatement(last) || ts.isThrowStatement(last));
}

/** What a function receives, one entry per parameter, when `args` is the call. */
export function bindParameters({
    fn,
    args,
    bindings
}: {
    readonly fn: ts.SignatureDeclaration;
    readonly args: CallArguments;
    readonly bindings: Bindings;
}): Bindings {
    const bound = new Map(bindings);
    const list = 'kind' in args ? null : args;
    for (const [index, parameter] of fn.parameters.entries()) {
        bound.delete(parameter);
        if (!list) {
            if (index === 0) bound.set(parameter, args as ts.JsxAttributes);
            continue;
        }
        // After a spread argument nobody knows which parameter gets what.
        if (parameter.dotDotDotToken || list.slice(0, index + 1).some(ts.isSpreadElement)) continue;
        bound.set(parameter, list[index] ?? null);
    }
    return bound;
}
