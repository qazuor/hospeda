/**
 * @file seo-editor-manual-pairs.guard.test.ts
 * @description No route may write `seoI18n` without recording who wrote each
 * pair (HOS-3199, HOS-3201).
 *
 * ## What it defends
 *
 * The translated SEO override (`seoI18n`) carries provenance in
 * `translationMeta`: a MANUAL pair is never refilled by the AI batch. A route
 * that writes the column straight through `service.update` / `create` leaves a
 * value with no meta (or stale AI meta), and nothing else fails: the write
 * succeeds. HOS-3199 anchored this guard on a fixed list of six files, and two
 * protected destination routes that also accepted `seoI18n` were never seen.
 *
 * ## How it is anchored: on the BEHAVIOUR, not on a file list
 *
 * For EVERY route file under `src/routes`, each `requestBody:` expression is
 * evaluated against the real `@repo/schemas` exports (and route-local schema
 * constants it references), so `.omit()`, `.partial()`, `.extend()` and the
 * rest are applied for real. Whenever the resulting schema can carry
 * `seoI18n` (at any depth of optional / array / union / pipe wrappers), the
 * file must:
 *
 * 1. call `updateWithStaffSeoI18n({ ... })`, and
 * 2. pass the callback's transaction context to EVERY `*Service.update(...)` /
 *    `*Service.create(...)` call it makes, so the write joins the transaction
 *    the MANUAL pairs are written in.
 *
 * A route that should not write `seoI18n` takes it out of its body schema
 * (`.omit({ seoI18n: true })`); this guard then sees a schema that cannot
 * carry it and leaves the route alone.
 *
 * A `requestBody:` expression this guard cannot evaluate (a wrapper factory, a
 * schema built from a handler parameter, TypeScript-only syntax) is not
 * assumed safe either: its file FAILS the guard if it names `seoI18n` or any
 * `@repo/schemas` export that can carry it. Only a file that names neither
 * may keep an expression the guard cannot evaluate.
 *
 * The expressions are evaluated with `new Function` over this repository's own
 * route sources, never over external input.
 *
 * ## What it does NOT see
 *
 * - A handler that reads the raw body (`c.req.json()`) instead of the
 *   validated one, and writes `seoI18n` from it.
 * - A write of `seoI18n` from somewhere that is not a route (a cron, a seed, a
 *   service calling `model.update` with it).
 * - Whether the callback forwards `data` (it only checks `ctx`).
 *
 * @module test/static-guards/seo-editor-manual-pairs
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import * as schemas from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const ROUTES_DIR = resolve(__dirname, '../../src/routes');
const SEO_I18N = 'seoI18n';
const WRITER_CALL = /\bupdateWithStaffSeoI18n\(\{/;

/** Every non-test `.ts` file under `dir`. */
function listRouteFiles(dir: string): string[] {
    const files: string[] = [];
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) {
            if (entry === '__tests__' || entry === 'test') continue;
            files.push(...listRouteFiles(full));
        } else if (entry.endsWith('.ts') && !entry.endsWith('.test.ts')) {
            files.push(full);
        }
    }
    return files;
}

/** Removes `//` and `/* *\/` comments (good enough for route files). */
function stripComments(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

/**
 * Reads one expression starting at `start`: stops at a `,` / `;` / closing
 * bracket at depth 0, or at a line break at depth 0 that is not followed by a
 * `.` chain continuation.
 */
function readExpression(source: string, start: number): string {
    let depth = 0;
    let i = start;
    for (; i < source.length; i++) {
        const ch = source[i] as string;
        if (ch === '(' || ch === '{' || ch === '[') depth++;
        else if (ch === ')' || ch === '}' || ch === ']') {
            if (depth === 0) break;
            depth--;
        } else if (depth === 0 && (ch === ',' || ch === ';')) break;
        else if (depth === 0 && ch === '\n') {
            const rest = source.slice(i + 1).trimStart();
            if (!rest.startsWith('.')) break;
        }
    }
    return source.slice(start, i).trim();
}

/** Balanced argument text of the call whose `(` is at `openAt`. */
function readCallArgs(source: string, openAt: number): string {
    let depth = 0;
    for (let i = openAt; i < source.length; i++) {
        const ch = source[i];
        if (ch === '(') depth++;
        else if (ch === ')') {
            depth--;
            if (depth === 0) return source.slice(openAt + 1, i);
        }
    }
    return source.slice(openAt + 1);
}

const SCHEMA_SCOPE: Readonly<Record<string, unknown>> = Object.fromEntries(
    Object.entries({ ...schemas, z }).filter(([name]) => /^[A-Za-z_$][\w$]*$/.test(name))
);

/**
 * Evaluates a `requestBody:` expression against the real schemas, resolving
 * route-local `const X = ...` definitions on demand.
 */
function evaluateBodySchema({
    expression,
    source
}: {
    readonly expression: string;
    readonly source: string;
}): { readonly schema: unknown } | { readonly unresolved: string } {
    const scope: Record<string, unknown> = { ...SCHEMA_SCOPE };
    for (let attempt = 0; attempt < 10; attempt++) {
        const names = Object.keys(scope);
        try {
            const evaluate = new Function(...names, `return (${expression});`);
            return { schema: evaluate(...names.map((name) => scope[name])) };
        } catch (error) {
            const missing =
                error instanceof ReferenceError
                    ? /^(\w+) is not defined/.exec(error.message)?.[1]
                    : undefined;
            if (!missing) return { unresolved: `${expression} (${String(error)})` };
            const local = new RegExp(
                `(?:^|\\n)\\s*(?:export\\s+)?const\\s+${missing}\\s*(?::[^=]+)?=`
            ).exec(source);
            if (!local) return { unresolved: `${expression} (${missing} is not defined)` };
            const inner = evaluateBodySchema({
                expression: readExpression(source, local.index + local[0].length),
                source
            });
            if ('unresolved' in inner) return inner;
            scope[missing] = inner.schema;
        }
    }
    return { unresolved: expression };
}

/** Whether a Zod schema can carry a `seoI18n` key at any wrapper depth. */
function canCarrySeoI18n(schema: unknown, seen = new Set<unknown>()): boolean {
    if (schema === null || typeof schema !== 'object' || seen.has(schema)) return false;
    seen.add(schema);
    const node = schema as {
        readonly shape?: Record<string, unknown>;
        readonly _zod?: { readonly def?: Record<string, unknown> };
    };
    if (node.shape && typeof node.shape === 'object') {
        if (SEO_I18N in node.shape) return true;
        return Object.values(node.shape).some((child) => canCarrySeoI18n(child, seen));
    }
    const def = node._zod?.def ?? {};
    const children = [
        def.innerType,
        def.in,
        def.out,
        def.element,
        def.left,
        def.right,
        def.schema,
        ...((def.options as unknown[] | undefined) ?? [])
    ];
    return children.some((child) => canCarrySeoI18n(child, seen));
}

/** `@repo/schemas` exports whose schema can carry `seoI18n`. */
const SEO_CARRYING_EXPORTS: readonly string[] = Object.entries(schemas)
    .filter(([, value]) => canCarrySeoI18n(value))
    .map(([name]) => name);

/** Whether a source names `seoI18n` or a schema export that can carry it. */
function namesSeoI18nCarrier(source: string): boolean {
    return [SEO_I18N, ...SEO_CARRYING_EXPORTS].some((name) =>
        new RegExp(`\\b${name}\\b`).test(source)
    );
}

/** One route file's verdict. */
interface RouteVerdict {
    readonly carries: boolean;
    readonly unresolved: readonly string[];
    readonly problems: readonly string[];
}

/**
 * Judges one route source: does any body carry `seoI18n`, and if so, is every
 * service write routed through `updateWithStaffSeoI18n` with its tx context?
 */
function judgeRouteSource({ source: raw }: { readonly source: string }): RouteVerdict {
    const source = stripComments(raw);
    const unresolved: string[] = [];
    let carries = false;
    for (const match of source.matchAll(/\brequestBody:\s*/g)) {
        const expression = readExpression(source, (match.index ?? 0) + match[0].length);
        const result = evaluateBodySchema({ expression, source });
        if ('unresolved' in result) {
            if (namesSeoI18nCarrier(source)) unresolved.push(result.unresolved);
        } else if (canCarrySeoI18n(result.schema)) carries = true;
    }
    if (!carries) return { carries, unresolved, problems: [] };

    const problems: string[] = [];
    if (!WRITER_CALL.test(source)) problems.push('does not call updateWithStaffSeoI18n({ ... })');
    const ctxName = /update:\s*\(\s*\{[^}]*\bctx(?:\s*:\s*(\w+))?[^}]*\}\s*\)\s*=>/.exec(source);
    const boundCtx = ctxName ? (ctxName[1] ?? 'ctx') : undefined;
    for (const call of source.matchAll(/\b\w+Service\.(update|create)\(/g)) {
        const openAt = (call.index ?? 0) + call[0].length - 1;
        const args = readCallArgs(source, openAt).trim();
        if (!boundCtx || !new RegExp(`,\\s*${boundCtx}\\s*$`).test(args)) {
            problems.push(
                `${call[0]}...) does not receive the updateWithStaffSeoI18n transaction context`
            );
        }
    }
    return { carries, unresolved, problems };
}

const ROUTE_FILES = listRouteFiles(ROUTES_DIR).map((file) => ({
    file: relative(ROUTES_DIR, file),
    verdict: judgeRouteSource({ source: readFileSync(file, 'utf8') })
}));

describe('No route writes seoI18n without recording who wrote it (HOS-3199, HOS-3201)', () => {
    it('evaluates every requestBody of a file that names a seoI18n carrier', () => {
        // Act
        const unresolved = ROUTE_FILES.flatMap(({ file, verdict }) =>
            verdict.unresolved.map((expression) => `${file}: ${expression}`)
        );

        // Assert
        expect(unresolved).toEqual([]);
    });

    it('routes every body that can carry seoI18n through updateWithStaffSeoI18n', () => {
        // Act
        const problems = ROUTE_FILES.flatMap(({ file, verdict }) =>
            verdict.problems.map((problem) => `${file}: ${problem}`)
        );

        // Assert
        expect(problems).toEqual([]);
    });

    it('still finds the SeoEditor routes (a guard that matches nothing proves nothing)', () => {
        // Act
        const carrying = ROUTE_FILES.filter(({ verdict }) => verdict.carries).map(
            ({ file }) => file
        );

        // Assert
        expect(carrying).toEqual(
            expect.arrayContaining(
                ['destination', 'event', 'post'].flatMap((entity) =>
                    ['patch', 'update'].map((name) => `${entity}/admin/${name}.ts`)
                )
            )
        );
    });

    describe('the detector', () => {
        const directWrite = `
            const bodySchema = DestinationUpdateInputSchema.partial();
            export const route = createProtectedRoute({
                requestBody: bodySchema,
                handler: async (ctx, params, body) => {
                    const result = await destinationService.update(actor, id, body as never);
                    return result.data;
                }
            });`;

        it('flags a NEW route whose body can carry seoI18n and writes it directly', () => {
            // Act
            const verdict = judgeRouteSource({ source: directWrite });

            // Assert
            expect(verdict.carries).toBe(true);
            expect(verdict.problems).toEqual([
                'does not call updateWithStaffSeoI18n({ ... })',
                'destinationService.update(...) does not receive the updateWithStaffSeoI18n transaction context'
            ]);
        });

        it('flags a create route on a body that carries seoI18n', () => {
            // Act
            const verdict = judgeRouteSource({
                source: `createAdminRoute({ requestBody: PostCreateInputSchema,
                    handler: async () => postService.create(actor, body) });`
            });

            // Assert
            expect(verdict.problems).toHaveLength(2);
        });

        it('passes a route whose body omits seoI18n', () => {
            // Act
            const verdict = judgeRouteSource({
                source: directWrite.replace(
                    'DestinationUpdateInputSchema.partial()',
                    'DestinationUpdateInputSchema.omit({ seoI18n: true }).partial()'
                )
            });

            // Assert
            expect(verdict).toEqual({ carries: false, unresolved: [], problems: [] });
        });

        it('passes a route that writes through updateWithStaffSeoI18n with its ctx', () => {
            // Act
            const verdict = judgeRouteSource({
                source: `createAdminRoute({ requestBody: DestinationPatchInputSchema,
                    handler: async () => updateWithStaffSeoI18n({ entityType: 'destination',
                        update: ({ data, ctx: txCtx }) =>
                            destinationService.update(actor, id, data as never, txCtx) }) });`
            });

            // Assert
            expect(verdict.problems).toEqual([]);
        });

        it('reports an expression it cannot evaluate in a file that names a seoI18n carrier', () => {
            // Act
            const verdict = judgeRouteSource({
                source: `import { DestinationUpdateInputSchema } from '@repo/schemas';
                    x({ requestBody: buildBody({ vertical }) });`
            });

            // Assert
            expect(verdict.unresolved).toHaveLength(1);
        });

        it('lets an unevaluable expression through only when the file names no carrier', () => {
            // Act
            const verdict = judgeRouteSource({ source: 'x({ requestBody: notASchema });' });

            // Assert
            expect(verdict.unresolved).toEqual([]);
        });
    });
});
