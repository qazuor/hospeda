import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../', import.meta.url));
const previewFiles = new Set([
    'src/features/public-stats/components/PublicStatsPreview.tsx',
    'src/features/public-stats/components/__tests__/PublicStatsPreview.test.tsx',
    'test/features/public-stats/PublicStatsPreview.test.tsx'
]);

function* sources(directory: string): Generator<string> {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
        if (entry.name.startsWith('.') || ['node_modules', 'dist', 'coverage'].includes(entry.name))
            continue;
        const path = join(directory, entry.name);
        if (entry.isDirectory()) yield* sources(path);
        if (entry.isFile() && /\.[cm]?[jt]sx?$/.test(entry.name)) yield path;
    }
}

it('only the public stats preview may import English or Portuguese locale JSON', () => {
    const violations: string[] = [];
    for (const path of sources(root)) {
        const file = relative(root, path);
        const text = readFileSync(path, 'utf8');
        // Parsing every file took over 15 s in CI; only these can hold a match.
        if (!/locales\/(?:en|pt)\//.test(text)) continue;
        const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
        function visit(node: ts.Node): void {
            let specifier: ts.Node | undefined;
            if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
                specifier = node.moduleSpecifier;
            } else if (
                ts.isCallExpression(node) &&
                node.expression.kind === ts.SyntaxKind.ImportKeyword
            ) {
                specifier = node.arguments[0];
            }
            if (specifier && ts.isStringLiteralLike(specifier)) {
                const localePath = /(?:^|\/)locales\/(?:en|pt)\/(.+)$/.exec(specifier.text);
                if (
                    localePath &&
                    !(previewFiles.has(file) && localePath[1] === 'public-stats.json')
                ) {
                    const { line } = source.getLineAndCharacterOfPosition(specifier.getStart());
                    violations.push(`${file}:${line + 1}: ${specifier.text}`);
                }
            }
            ts.forEachChild(node, visit);
        }
        visit(source);
    }
    expect(violations).toEqual([]);
});
