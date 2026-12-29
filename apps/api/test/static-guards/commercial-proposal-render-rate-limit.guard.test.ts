/**
 * HOS-3293: issuing and previewing/downloading a proposal render a PDF, so both
 * admin routes carry their own 20-per-minute cap. The rate limit is consumed by
 * the route factory at registration and is not exposed on the mounted route, so
 * this guard reads the declaration from the AST of each source: commenting the
 * `customRateLimit` line out (or changing its numbers) fails here, because a
 * comment never reaches the syntax tree. The send route has its own lower cap.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const read = (file: string): string =>
    readFileSync(
        resolve(import.meta.dirname, `../../src/routes/commercial-proposals/admin/${file}`),
        'utf8'
    );

/** A numeric literal without its digit-grouping underscores. */
function numeric(node: ts.Expression): number {
    return Number(node.getText().replace(/_/g, ''));
}

/** The `customRateLimit` declared by the file, or `undefined` when absent. */
function customRateLimit(
    file: string
): { readonly requests: number; readonly windowMs: number } | undefined {
    const ast = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
    let found: { requests: number; windowMs: number } | undefined;
    function visit(node: ts.Node): void {
        if (ts.isPropertyAssignment(node) && node.name.getText() === 'customRateLimit') {
            const value = node.initializer;
            if (ts.isObjectLiteralExpression(value)) {
                let requests: number | undefined;
                let windowMs: number | undefined;
                for (const property of value.properties) {
                    if (!ts.isPropertyAssignment(property)) continue;
                    if (property.name.getText() === 'requests')
                        requests = numeric(property.initializer);
                    if (property.name.getText() === 'windowMs')
                        windowMs = numeric(property.initializer);
                }
                if (requests !== undefined && windowMs !== undefined)
                    found = { requests, windowMs };
            }
        }
        ts.forEachChild(node, visit);
    }
    visit(ast);
    return found;
}

describe('commercial proposal PDF and email routes are rate limited (HOS-3293)', () => {
    it.each(['issue.ts', 'pdf.ts'] as const)('caps %s at 20 requests per minute', (file) => {
        expect(customRateLimit(file)).toEqual({ requests: 20, windowMs: 60_000 });
    });

    it('caps send.ts at 10 emails per minute (HOS-3319)', () => {
        expect(customRateLimit('send.ts')).toEqual({ requests: 10, windowMs: 60_000 });
    });
});
