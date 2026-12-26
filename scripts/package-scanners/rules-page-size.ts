/**
 * Detects oversized literal page sizes and numeric constants in the same file.
 * Does not resolve imported constants, computed values, or reads without pageSize.
 */
import ts from 'typescript';
import type { ScannerRule } from './core.js';

const BASE_MODEL = 'packages/db/src/base/base.model.ts';
const ROOTS = ['packages/db/src', 'packages/service-core/src', 'apps/api/src'];

// Count the legacy sites so both a new oversized read and a stale exemption fail.
const SOCIAL_EXCEPTIONS = [
    ['social-setting.service.ts', 1000, 1],
    ['social-publish-dispatch.service.ts', 1000, 5],
    ['social-post.service.ts', 2000, 2],
    ['social-post.service.ts', 500, 1]
] as const;

function literalNumber({ node }: { node: ts.Expression | undefined }): number | undefined {
    return node && ts.isNumericLiteral(node) ? Number(node.text) : undefined;
}

function constantValues({ file }: { file: ts.SourceFile }): Map<string, number> {
    const values = new Map<string, number>();
    const visit = (node: ts.Node): void => {
        if (ts.isVariableDeclarationList(node) && node.flags & ts.NodeFlags.Const) {
            for (const declaration of node.declarations) {
                const value = literalNumber({ node: declaration.initializer });
                if (ts.isIdentifier(declaration.name) && value !== undefined) {
                    values.set(declaration.name.text, value);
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
        // These social services are scheduled for removal in F3.
        const exceptions = new Map(
            SOCIAL_EXCEPTIONS.map(([file, size, count]) => [
                `packages/service-core/src/services/social/${file}:${size}`,
                count as number
            ])
        );
        for (const dir of ROOTS) {
            for (const path of tree.walk({ dir })) {
                if (!path.endsWith('.ts') && !path.endsWith('.tsx')) continue;
                if (!tree.read(path).includes('pageSize')) continue;
                const file = parse(path);
                const constants = constantValues({ file });
                const visit = (node: ts.Node): void => {
                    if (
                        ts.isPropertyAssignment(node) &&
                        (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) &&
                        node.name.text === 'pageSize'
                    ) {
                        const value = ts.isIdentifier(node.initializer)
                            ? constants.get(node.initializer.text)
                            : literalNumber({ node: node.initializer });
                        if (value !== undefined && value > cap) {
                            const key = `${path}:${value}`;
                            const remaining = exceptions.get(key) ?? 0;
                            if (remaining > 0) {
                                exceptions.set(key, remaining - 1);
                            } else {
                                const { line } = file.getLineAndCharacterOfPosition(
                                    node.getStart(file)
                                );
                                violations.push(
                                    `${path}:${line + 1}: pageSize ${value} exceeds MAX_PAGE_SIZE (${cap})`
                                );
                            }
                        }
                    }
                    ts.forEachChild(node, visit);
                };
                visit(file);
            }
        }
        for (const [key, remaining] of exceptions) {
            if (remaining > 0) violations.push(`${key}: stale F3 exception (${remaining} unused)`);
        }
        return violations;
    }
};
