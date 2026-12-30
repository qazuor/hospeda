/**
 * Reads the strings an expression can hold without running the code, for the guards that need
 * to know which path or method a call sends (HOS-3966).
 *
 * It follows constants, imports, templates, ternaries, `??`, object literals (with their
 * spreads), destructuring with defaults and calls to functions of the same program. A
 * parameter is read through `bindings` when the caller is known; when it is not, it is
 * reported in `free` so the reader can go and look for the callers. As a last resort it uses
 * the type: `'POST' | 'DELETE'` is two readings.
 *
 * What it cannot read becomes {@link WILDCARD}. It never guesses and never drops a branch.
 *
 * Two branches that hang on the same condition are read together: in
 * `{ path: retire ? a : b, method: retire ? 'POST' : 'DELETE' }` there are two readings, not
 * four. `facts` carries what each reading assumed.
 */
import ts from 'typescript';
import { createConditionReader } from './static-conditions.js';
import {
    type Answer,
    joinAssumptions,
    NOTHING,
    type Origin,
    type Reading,
    WILDCARD,
    withAnswers,
    withAssumption
} from './static-readings.js';
import {
    type Bindings,
    bindParameters,
    propertyName,
    returnedValues,
    unwrap
} from './static-ts.js';
import { createTypeReader } from './static-types.js';

const MAX_DEPTH = 60;
const MAX_READINGS = 256;
/** Calls that return what they are given, as far as a path segment is concerned. */
const TRANSPARENT_CALLS: ReadonlySet<string> = new Set([
    'encodeURIComponent',
    'String',
    'Object.freeze'
]);

/** Reads strings and origins over one TypeScript program. */
export function createStringReader({ checker }: { readonly checker: ts.TypeChecker }) {
    const types = createTypeReader({ checker });
    const { allowed, factKey, isFromPackage, isReassigned, literalTexts, symbolOf } = types;
    const readCondition = createConditionReader({ checker, types, follow, read, freeParameters });
    const typeOf = ({ node, type }: Origin): ts.Type =>
        type ?? checker.getTypeAtLocation(node as ts.Node);

    /** Parameters without a known caller that an expression depends on. */
    function freeParameters(
        node: ts.Node,
        bindings: Bindings,
        seen = new Set<ts.Node>()
    ): ReadonlySet<ts.ParameterDeclaration> {
        const free = new Set<ts.ParameterDeclaration>();
        const visit = (child: ts.Node): void => {
            if (ts.isIdentifier(child)) {
                let declaration: ts.Node | undefined = symbolOf(child)?.valueDeclaration;
                while (declaration && ts.isBindingElement(declaration))
                    declaration = declaration.parent.parent;
                if (declaration && !seen.has(declaration)) {
                    seen.add(declaration);
                    if (ts.isParameter(declaration)) {
                        const bound = bindings.get(declaration);
                        if (bound) visit(bound);
                        else if (bound === undefined) free.add(declaration);
                    } else if (ts.isVariableDeclaration(declaration) && declaration.initializer)
                        visit(declaration.initializer);
                }
            }
            ts.forEachChild(child, visit);
        };
        visit(node);
        return free;
    }

    function opaque(node: ts.Node, bindings: Bindings): Origin {
        return { node, bindings, facts: NOTHING.facts, free: freeParameters(node, bindings) };
    }

    /** Reads one property of an object; `at` is where to look at the type if it is unknown. */
    function propertyOf(origin: Origin, name: string, at: ts.Node, depth: number): Origin[] {
        const { node, bindings } = origin;
        if (node === null) return [origin];
        if (!ts.isObjectLiteralExpression(node) && !ts.isJsxAttributes(node)) {
            const type = typeOf(origin);
            const known = opaque(at, bindings);
            if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown) || type.isUnion())
                return withAssumption([known], origin);
            const isAccess = ts.isPropertyAccessExpression(at) || ts.isElementAccessExpression(at);
            const property = checker.getPropertyOfType(type, name);
            if (!property)
                // Asking for a name the type lacks does not compile: the type is a broken one.
                return isAccess || checker.getIndexInfosOfType(type).length
                    ? withAssumption([known], origin)
                    : [{ ...origin, node: null }];
            // `at` may be the name in a callee that declares it optional; the caller knows better.
            const own = isAccess ? {} : { type: checker.getTypeOfSymbolAtLocation(property, at) };
            return withAssumption([{ ...known, ...own }], origin);
        }
        const found: Origin[] = [];
        let pending: Origin[] = [{ ...origin, node: null }];
        for (const property of [...node.properties].reverse()) {
            let next: Origin[] | null = null;
            if (ts.isSpreadAssignment(property) || ts.isJsxSpreadAttribute(property)) {
                const type = checker.getTypeAtLocation(property.expression);
                const typeSaysNo =
                    !(type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) &&
                    !type.isUnion() &&
                    !checker.getPropertyOfType(type, name) &&
                    checker.getIndexInfosOfType(type).length === 0;
                if (typeSaysNo) continue;
                next = follow(property.expression, bindings, depth + 1).flatMap((spread) =>
                    propertyOf(spread, name, property.expression, depth + 1)
                );
            } else if (property.name && propertyName(property.name) === name) {
                if (ts.isPropertyAssignment(property))
                    next = follow(property.initializer, bindings, depth + 1);
                else if (ts.isShorthandPropertyAssignment(property))
                    next = follow(property.name, bindings, depth + 1);
                else if (ts.isJsxAttribute(property) && property.initializer) {
                    const value = ts.isJsxExpression(property.initializer)
                        ? property.initializer.expression
                        : property.initializer;
                    next = value ? follow(value, bindings, depth + 1) : [];
                } else next = [opaque(property, bindings)];
            } else if (property.name && ts.isComputedPropertyName(property.name)) {
                // `{ [key]: x }` may be the one asked for.
                found.push(...withAssumption([opaque(property.name, bindings)], origin));
            }
            if (next === null) continue;
            const reached = pending.flatMap((base) => withAssumption(next as Origin[], base));
            found.push(...reached.filter((item) => item.node !== null));
            pending = reached.filter((item) => item.node === null);
            if (!pending.length) break;
        }
        return [...found, ...pending];
    }

    /** The value a destructured name takes, default included. */
    function followBinding(
        element: ts.BindingElement,
        bindings: Bindings,
        depth: number
    ): Origin[] {
        const owner = element.parent.parent;
        const key = element.propertyName ?? element.name;
        const name = ts.isIdentifier(key) || ts.isStringLiteral(key) ? key.text : null;
        if (name === null || element.dotDotDotToken || ts.isArrayBindingPattern(element.parent))
            return [opaque(element.name, bindings)];
        const base = ts.isBindingElement(owner)
            ? followBinding(owner, bindings, depth + 1)
            : followDeclaration(owner, bindings, depth + 1);
        return base
            .flatMap((origin) => propertyOf(origin, name, element.name, depth + 1))
            .flatMap((origin) =>
                origin.node === null && element.initializer
                    ? withAssumption(follow(element.initializer, bindings, depth + 1), origin)
                    : [origin]
            );
    }

    /** What `item` can be in `[a, b].map((item) => …)`, when the list is written in the code. */
    function elementsOf(
        parameter: ts.ParameterDeclaration,
        bindings: Bindings,
        depth: number
    ): Origin[] | null {
        const fn = parameter.parent;
        const call = fn.parent;
        if (
            !ts.isArrowFunction(fn) ||
            fn.parameters[0] !== parameter ||
            !ts.isCallExpression(call) ||
            call.arguments[0] !== fn ||
            !ts.isPropertyAccessExpression(call.expression) ||
            !/^(?:map|flatMap|forEach)$/.test(call.expression.name.text)
        )
            return null;
        const lists = follow(call.expression.expression, bindings, depth + 1);
        const key = `${parameter.getSourceFile().fileName}:${parameter.pos}:item`;
        const elements = lists.flatMap((list) =>
            list.node && ts.isArrayLiteralExpression(list.node)
                ? list.node.elements.map((element, index) => ({ element, index, list }))
                : [null]
        );
        if (elements.some((item) => !item || ts.isSpreadElement(item.element))) return null;
        return elements.flatMap((item) =>
            item
                ? withAssumption(follow(item.element, bindings, depth + 1), {
                      facts: new Map([...item.list.facts, [key, String(item.index)]]),
                      free: item.list.free
                  })
                : []
        );
    }

    function followDeclaration(
        declaration: ts.VariableDeclaration | ts.ParameterDeclaration,
        bindings: Bindings,
        depth: number
    ): Origin[] {
        if (ts.isParameter(declaration)) {
            const bound = bindings.get(declaration);
            if (bound === undefined) {
                const elements = elementsOf(declaration, bindings, depth);
                if (elements) return elements;
                return [
                    {
                        node: declaration.name,
                        bindings,
                        facts: NOTHING.facts,
                        free: new Set([declaration])
                    }
                ];
            }
            const origins: Origin[] = bound
                ? ts.isJsxAttributes(bound)
                    ? [{ ...NOTHING, node: bound, bindings }]
                    : follow(bound, bindings, depth + 1)
                : [{ ...NOTHING, node: null, bindings }];
            return origins.flatMap((origin) =>
                origin.node === null && declaration.initializer
                    ? withAssumption(follow(declaration.initializer, bindings, depth + 1), origin)
                    : [origin]
            );
        }
        if (!declaration.initializer || isReassigned(declaration))
            return [{ ...NOTHING, node: declaration, bindings }];
        return follow(declaration.initializer, bindings, depth + 1);
    }

    /** Follows names, ternaries, properties and calls down to where the value is written. */
    function follow(expression: ts.Node, bindings: Bindings, depth = 0): Origin[] {
        const node = unwrap(expression);
        const origins = followOnce(node, bindings, depth);
        if (!ts.isIdentifier(node) && !ts.isPropertyAccessExpression(node)) return origins;
        const nodeType = checker.getTypeAtLocation(node);
        const type = allowed(nodeType);
        return origins.flatMap((origin) => {
            // The code already ruled it out here: `if (batch) { fetchApi({ path: batch }) }`.
            if (origin.node === null) return type && !type.absent ? [] : [origin];
            // Of the two types a value has on its way here, the one that names its texts wins.
            return !isWritten(origin.node) &&
                !literalTexts(typeOf(origin)) &&
                literalTexts(nodeType)
                ? [{ ...origin, node, type: nodeType }]
                : [origin];
        });
    }

    /** Whether a node is the value itself and not a name or a call that gives it. */
    function isWritten(node: ts.Node): boolean {
        return (
            ts.isTemplateExpression(node) ||
            ts.isBinaryExpression(node) ||
            ts.isObjectLiteralExpression(node) ||
            ts.isJsxAttributes(node) ||
            ts.isArrayLiteralExpression(node)
        );
    }

    function followOnce(node: ts.Node, bindings: Bindings, depth: number): Origin[] {
        if (depth > MAX_DEPTH) return [opaque(node, bindings)];
        if (ts.isIdentifier(node)) {
            if (node.text === 'undefined') return [{ ...NOTHING, node: null, bindings }];
            const declaration = symbolOf(node)?.valueDeclaration;
            if (declaration && ts.isBindingElement(declaration))
                return followBinding(declaration, bindings, depth + 1);
            if (
                declaration &&
                (ts.isVariableDeclaration(declaration) || ts.isParameter(declaration))
            ) {
                const origins = followDeclaration(declaration, bindings, depth + 1);
                // Keeps the use, not the declaration: its type may be narrower there.
                return origins.map((origin) =>
                    origin.node === declaration || origin.node === declaration.name
                        ? { ...origin, node }
                        : origin
                );
            }
        }
        if (ts.isConditionalExpression(node))
            return readCondition(node.condition, bindings, depth + 1).flatMap((answer) =>
                withAssumption(
                    follow(answer.holds ? node.whenTrue : node.whenFalse, bindings, depth + 1),
                    answer
                )
            );
        if (
            ts.isBinaryExpression(node) &&
            (node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
                node.operatorToken.kind === ts.SyntaxKind.BarBarToken)
        )
            return follow(node.left, bindings, depth + 1).flatMap((left) => {
                if (left.node && ts.isStringLiteralLike(left.node) && left.node.text) return [left];
                // `id ?? ''` only keeps the type happy: no route is written for an empty piece.
                const spare = unwrap(node.right);
                if (left.node && ts.isStringLiteralLike(spare) && spare.text === '') return [left];
                const right = withAssumption(follow(node.right, bindings, depth + 1), left);
                return left.node === null ? right : [left, ...right];
            });
        if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
            const declaration = checker.getSymbolAtLocation(
                ts.isPropertyAccessExpression(node) ? node.name : node.argumentExpression
            )?.valueDeclaration;
            if (declaration && ts.isEnumMember(declaration))
                return declaration.initializer
                    ? follow(declaration.initializer, bindings, depth + 1)
                    : [opaque(node, bindings)];
            const keys = ts.isPropertyAccessExpression(node)
                ? [{ ...NOTHING, text: node.name.text }]
                : read(node.argumentExpression, bindings, depth + 1);
            return keys.flatMap((key) =>
                key.text === null || key.text.includes(WILDCARD)
                    ? withAssumption(followAnyKey(node, bindings, depth + 1), key)
                    : withAssumption(
                          follow(node.expression, bindings, depth + 1).flatMap((origin) =>
                              propertyOf(origin, key.text as string, node, depth + 1)
                          ),
                          key
                      )
            );
        }
        if (ts.isCallExpression(node)) {
            const callee = node.expression.getText();
            if (TRANSPARENT_CALLS.has(callee) && node.arguments[0])
                return follow(node.arguments[0], bindings, depth + 1);
            const fn = functionOf(node.expression);
            const returned = fn ? returnedValues(fn) : [];
            if (fn && returned.length) {
                const inner = bindParameters({ fn, args: node.arguments, bindings });
                return returned.flatMap(({ value, guards }) => {
                    const ways = guards.reduce<Answer[]>(
                        (answers, { condition, holds }) =>
                            answers.flatMap((way) =>
                                withAnswers(readCondition(condition, inner, depth + 1), way).filter(
                                    (answer) => answer.holds === holds
                                )
                            ),
                        [{ ...NOTHING, holds: true }]
                    );
                    return ways.flatMap((way) =>
                        withAssumption(follow(value, inner, depth + 1), way)
                    );
                });
            }
        }
        return [opaque(node, bindings)];
    }

    /** `MAP[key]` with an unknown key: any of the values, if the map is written in the code. */
    function followAnyKey(
        node: ts.PropertyAccessExpression | ts.ElementAccessExpression,
        bindings: Bindings,
        depth: number
    ): Origin[] {
        return follow(node.expression, bindings, depth + 1).flatMap((origin) => {
            const map = origin.node;
            if (!map || !ts.isObjectLiteralExpression(map) || !map.properties.length)
                return withAssumption([opaque(node, bindings)], origin);
            const values = map.properties.map((property) =>
                ts.isPropertyAssignment(property) ? property.initializer : null
            );
            const key = factKey(node);
            return values.flatMap((value, index) =>
                withAssumption(
                    value ? follow(value, origin.bindings, depth + 1) : [opaque(node, bindings)],
                    {
                        facts: new Map([...origin.facts, [key, String(index)]]),
                        free: origin.free
                    }
                )
            );
        });
    }

    /** The function a callee names, when it is written in this program. */
    function functionOf(callee: ts.Expression): ts.FunctionLikeDeclaration | null {
        const target = unwrap(callee);
        const declaration = symbolOf(
            ts.isPropertyAccessExpression(target) ? target.name : target
        )?.valueDeclaration;
        if (!declaration) return null;
        const value =
            (ts.isVariableDeclaration(declaration) || ts.isPropertyAssignment(declaration)) &&
            declaration.initializer
                ? unwrap(declaration.initializer)
                : declaration;
        if (ts.isFunctionDeclaration(value) && !value.body) return null;
        return ts.isFunctionDeclaration(value) ||
            ts.isArrowFunction(value) ||
            ts.isFunctionExpression(value) ||
            ts.isMethodDeclaration(value)
            ? value
            : null;
    }

    /** Joins the readings of the pieces of a template or a sum, in order. */
    function concat(
        pieces: readonly (string | ts.Expression)[],
        bindings: Bindings,
        depth: number
    ): Reading[] {
        let result: Reading[] = [{ ...NOTHING, text: '' }];
        for (const piece of pieces) {
            const options =
                typeof piece === 'string'
                    ? [{ ...NOTHING, text: piece }]
                    : read(piece, bindings, depth + 1);
            result = result.flatMap((head) =>
                options.flatMap((tail) => {
                    const joined = joinAssumptions(head, tail);
                    return joined
                        ? [{ ...joined, text: `${head.text}${tail.text ?? 'undefined'}` }]
                        : [];
                })
            );
            if (result.length > MAX_READINGS) {
                const free = new Set(result.flatMap((item) => [...item.free]));
                return [{ text: WILDCARD, facts: NOTHING.facts, free }];
            }
        }
        return result;
    }

    /** One reading for each text the type allows: `'POST' | 'DELETE'` is two. */
    function readType(origin: Origin & { readonly node: ts.Node }): Reading[] {
        const { node, facts, free } = origin;
        const texts = literalTexts(typeOf(origin));
        if (!texts) return [{ text: WILDCARD, facts, free }];
        const key = factKey(node);
        return texts.flatMap((text) => {
            const joined = joinAssumptions(
                { facts, free },
                { facts: new Map([[key, String(text)]]), free: NOTHING.free }
            );
            return joined ? [{ ...joined, text }] : [];
        });
    }

    /** The strings one origin can hold. */
    function readOrigin(origin: Origin, depth = 0): Reading[] {
        const { node, bindings, facts, free } = origin;
        if (node === null) return [{ text: null, facts, free }];
        if (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node))
            return [{ text: node.text, facts, free }];
        const pieces = ts.isTemplateExpression(node)
            ? [
                  node.head.text,
                  ...node.templateSpans.flatMap((span) => [span.expression, span.literal.text])
              ]
            : ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken
              ? [node.left, node.right]
              : null;
        if (!pieces) return readType({ ...origin, node });
        return concat(pieces, bindings, depth + 1).flatMap((reading) => {
            // `free` of a template is the one of its pieces, not of the whole expression.
            const joined = joinAssumptions({ facts, free: NOTHING.free }, reading);
            return joined ? [{ ...joined, text: reading.text }] : [];
        });
    }

    /** Every string an expression can hold. */
    function read(expression: ts.Node, bindings: Bindings, depth = 0): Reading[] {
        return follow(expression, bindings, depth).flatMap((origin) => readOrigin(origin, depth));
    }

    return { follow, isFromPackage, propertyOf, read, readOrigin, symbolOf };
}

/** See {@link createStringReader}. */
export type StringReader = ReturnType<typeof createStringReader>;
