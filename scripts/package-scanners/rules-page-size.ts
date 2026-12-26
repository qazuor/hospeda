/**
 * Detects oversized numeric literals and same-file numeric consts, including
 * shorthand properties and `as const` assertions.
 * Does not resolve lexical shadowing, imports, mutable bindings, member accesses,
 * computed values (including `??`), or reads without pageSize.
 */
import ts from 'typescript';
import type { ScannerRule } from './core.js';

const BASE_MODEL = 'packages/db/src/base/base.model.ts';
const ROOTS = ['packages/db/src', 'packages/service-core/src', 'apps/api/src'];

function unwrapExpression({ node }: { node: ts.Expression }): ts.Expression {
    let expression = node;
    while (ts.isAsExpression(expression) || ts.isParenthesizedExpression(expression)) {
        expression = expression.expression;
    }
    return expression;
}

function constantValues({ file }: { file: ts.SourceFile }): Map<string, number> {
    const values = new Map<string, number>();
    const visit = (node: ts.Node): void => {
        if (ts.isVariableDeclarationList(node) && node.flags & ts.NodeFlags.Const) {
            for (const declaration of node.declarations) {
                if (ts.isIdentifier(declaration.name) && declaration.initializer) {
                    const value = unwrapExpression({ node: declaration.initializer });
                    if (ts.isNumericLiteral(value)) {
                        values.set(declaration.name.text, Number(value.text));
                    }
                }
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(file);
    return values;
}

/** Enforces the BaseModel page-size cap across production sources. */
export const PAGE_SIZE_WITHIN_CAP: ScannerRule = {
    id: 'page-size-within-cap',
    origin: 'scripts/__tests__/check-package-scanners.mutations.test.ts',
    check: ({ tree }) => {
        const parse = (path: string) =>
            ts.createSourceFile(path, tree.read(path), ts.ScriptTarget.Latest, true);
        const cap = tree.exists(BASE_MODEL)
            ? constantValues({ file: parse(BASE_MODEL) }).get('MAX_PAGE_SIZE')
            : undefined;
        if (cap === undefined || !Number.isSafeInteger(cap) || cap < 1) {
            return [`${BASE_MODEL}: missing or invalid numeric MAX_PAGE_SIZE`];
        }

        const violations: string[] = [];
        for (const dir of ROOTS) {
            for (const path of tree.walk({ dir })) {
                if (!path.endsWith('.ts') && !path.endsWith('.tsx')) continue;
                if (!tree.read(path).includes('pageSize')) continue;
                const file = parse(path);
                const constants = constantValues({ file });
                const visit = (node: ts.Node): void => {
                    if (
                        ((ts.isPropertyAssignment(node) &&
                            (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name))) ||
                            ts.isShorthandPropertyAssignment(node)) &&
                        node.name.text === 'pageSize'
                    ) {
                        const expression = ts.isShorthandPropertyAssignment(node)
                            ? node.name
                            : unwrapExpression({ node: node.initializer });
                        const value = ts.isIdentifier(expression)
                            ? constants.get(expression.text)
                            : ts.isNumericLiteral(expression)
                              ? Number(expression.text)
                              : undefined;
                        if (value !== undefined && value > cap) {
                            const { line } = file.getLineAndCharacterOfPosition(
                                node.getStart(file)
                            );
                            violations.push(
                                `${path}:${line + 1}: pageSize ${value} exceeds MAX_PAGE_SIZE (${cap})`
                            );
                        }
                    }
                    ts.forEachChild(node, visit);
                };
                visit(file);
            }
        }
        return violations;
    }
};
