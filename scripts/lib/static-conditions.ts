/**
 * Tells whether the condition of a ternary or an `if` holds, for the string reader of
 * `static-strings.ts` (HOS-3966). When it cannot be told, it answers both ways.
 */
import ts from 'typescript';
import {
    type Answer,
    type Assumption,
    type Origin,
    type Reading,
    WILDCARD,
    withAnswers
} from './static-readings.js';
import { type Bindings, unwrap } from './static-ts.js';
import type { TypeReader } from './static-types.js';

/** Builds the reader of conditions over the parts of the string reader it needs. */
export function createConditionReader({
    checker,
    types,
    follow,
    read,
    freeParameters
}: {
    readonly checker: ts.TypeChecker;
    readonly types: TypeReader;
    readonly follow: (node: ts.Node, bindings: Bindings, depth: number) => readonly Origin[];
    readonly read: (node: ts.Node, bindings: Bindings, depth: number) => readonly Reading[];
    readonly freeParameters: (node: ts.Node, bindings: Bindings) => Assumption['free'];
}) {
    const { allowed, factKey } = types;
    const typeOf = ({ node, type }: Origin): ts.Type =>
        type ?? checker.getTypeAtLocation(node as ts.Node);

    /** Whether the value of an origin is there; null when it cannot be told. */
    function isPresent(origin: Origin): boolean | null {
        const { node } = origin;
        if (node === null) return false;
        if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) return true;
        if (ts.isObjectLiteralExpression(node) || ts.isJsxAttributes(node)) return true;
        const type = allowed(typeOf(origin));
        return type && !type.absent ? true : null;
    }

    /** Whether an origin counts as true in an `if`; null when it cannot be told. */
    function isTruthy(origin: Origin, asked: ts.Node): boolean | null {
        const { node } = origin;
        if (node?.kind === ts.SyntaxKind.TrueKeyword) return true;
        if (node?.kind === ts.SyntaxKind.FalseKeyword) return false;
        if (node && ts.isStringLiteralLike(node)) return node.text !== '';
        const present = isPresent(origin);
        if (node && present && allowed(typeOf(origin))?.maybeFalse) return null;
        // `id ? a : b` over an optional `id` asks whether it was given, not whether it is ''.
        return present &&
            !allowed(checker.getTypeAtLocation(asked))?.absent &&
            node &&
            !ts.isObjectLiteralExpression(node)
            ? null
            : present;
    }

    /** Whether a condition holds, with what each answer assumes. */
    function readCondition(condition: ts.Expression, bindings: Bindings, depth: number): Answer[] {
        const node = unwrap(condition);
        if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken)
            return readCondition(node.operand, bindings, depth).map((item) => ({
                ...item,
                holds: !item.holds
            }));
        const either = (): Answer[] => {
            const key = factKey(node);
            const free = freeParameters(node, bindings);
            return [true, false].map((holds) => ({
                holds,
                facts: new Map([[key, String(holds)]]),
                free
            }));
        };
        /** Uses what is known of each origin, and splits only when one cannot be told. */
        const decide = (asked: ts.Node, test: (origin: Origin) => boolean | null): Answer[] => {
            const origins = follow(asked, bindings, depth + 1);
            const answers = origins.map((origin) => ({ origin, holds: test(origin) }));
            return answers.flatMap(({ origin, holds }) =>
                holds === null
                    ? withAnswers(either(), origin)
                    : [{ holds, facts: origin.facts, free: origin.free }]
            );
        };
        if (!ts.isBinaryExpression(node)) return decide(node, (origin) => isTruthy(origin, node));
        const operator = node.operatorToken.kind;
        const isAnd = operator === ts.SyntaxKind.AmpersandAmpersandToken;
        if (isAnd || operator === ts.SyntaxKind.BarBarToken)
            return readCondition(node.left, bindings, depth + 1).flatMap((left) =>
                left.holds === isAnd
                    ? withAnswers(readCondition(node.right, bindings, depth + 1), left)
                    : [left]
            );
        const equal = operator === ts.SyntaxKind.EqualsEqualsEqualsToken;
        if (!equal && operator !== ts.SyntaxKind.ExclamationEqualsEqualsToken) return either();
        const right = unwrap(node.right);
        if (
            right.kind === ts.SyntaxKind.NullKeyword ||
            (ts.isIdentifier(right) && right.text === 'undefined')
        )
            return decide(node.left, (origin) => {
                const present = isPresent(origin);
                return present === null ? null : present !== equal;
            });
        if (!ts.isStringLiteralLike(right)) return either();
        return read(node.left, bindings, depth + 1).flatMap((left) =>
            left.text?.includes(WILDCARD)
                ? withAnswers(either(), left)
                : [
                      {
                          facts: left.facts,
                          free: left.free,
                          holds: (left.text === right.text) === equal
                      }
                  ]
        );
    }

    return readCondition;
}
