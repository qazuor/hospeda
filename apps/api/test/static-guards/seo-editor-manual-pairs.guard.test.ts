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
 * evaluated (see `seo-i18n-route-detector.ts`) against the real
 * `@repo/schemas` exports, the file's own constants and the exports of the
 * files it imports through relative paths, so `.omit()`, `.partial()` and the
 * rest are applied for real. Whenever the result can carry `seoI18n` (at any
 * depth of optional / array / union / pipe wrappers), the file must:
 *
 * 1. call `updateWithStaffSeoI18n({ ... })`, and
 * 2. make every `update` / `create` member call (dot OR bracket access) with
 *    the helper's transaction context as its last argument. A member that is
 *    referenced without being called on the spot (an alias, `.bind`, `.call`)
 *    or destructured fails, because its ctx cannot be proven.
 *
 * A route that should not write `seoI18n` takes it out of its body schema
 * (`.omit({ seoI18n: true })`); this guard then sees a schema that cannot
 * carry it and leaves the route alone.
 *
 * **Fail closed.** A `requestBody:` expression the detector cannot evaluate
 * FAILS the guard, unless it is listed, verbatim and with its reason, in
 * {@link UNEVALUABLE_BODIES}. A listed entry that no longer occurs fails too.
 *
 * ## What it does NOT see
 *
 * - The bodies in {@link UNEVALUABLE_BODIES}: generic route builders whose
 *   schema arrives as a parameter. The schemas their CALLERS pass are not
 *   followed.
 * - A body imported from a package other than `@repo/schemas`, or through a
 *   non-relative path alias: it is unevaluable and so fails, it is not missed.
 * - A handler that reads the raw body (`c.req.json()`) instead of the
 *   validated one, and writes `seoI18n` from it.
 * - A service write hidden behind a helper that receives the service object
 *   (`doUpdate(destinationService, ...)`).
 * - A write of `seoI18n` from somewhere that is not a route (a cron, a seed, a
 *   service calling `model.update` with it).
 * - Whether the callback forwards `data` (it only checks `ctx`).
 *
 * @module test/static-guards/seo-editor-manual-pairs
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { judgeRouteSource, type ReadSource } from './seo-i18n-route-detector';

const ROUTES_DIR = resolve(__dirname, '../../src/routes');

/**
 * `requestBody:` expressions the detector cannot evaluate, accepted with a
 * reason. Keyed by file (relative to `src/routes`) and the exact expression
 * text the detector reads. Shrink this list; never grow it to silence a route
 * that can take a `seoI18n`.
 */
const UNEVALUABLE_BODIES: ReadonlyArray<{
    readonly file: string;
    readonly expression: string;
    readonly reason: string;
}> = [
    {
        file: 'integration-client/admin/clients.ts',
        expression: 'body',
        reason: 'Local route builder: the body schema is a parameter; its call sites pass integration-client schemas, which have no seoI18n.'
    },
    {
        file: 'integration-client/admin/clients.ts',
        expression: 'auditedBody(input.requestBody)',
        reason: 'Same builder, wrapping the caller-supplied body for audit logging.'
    },
    {
        file: 'integration-client/admin/clients.ts',
        expression: 'unknown',
        reason: 'A TypeScript type annotation (`requestBody: unknown`) the expression reader picks up, not a schema.'
    },
    {
        file: 'integration-client/admin/clients.ts',
        expression: 'origin.requestBody',
        reason: 'An audit record copying the parsed request (`requestBody: origin.requestBody`), not a route body schema.'
    },
    {
        file: 'integration-client/admin/deliveries.ts',
        expression: 'body',
        reason: 'Local route builder: the body schema is a parameter; integration delivery schemas have no seoI18n.'
    },
    {
        file: 'listing-translations/listing-translation-routes.ts',
        expression: 'buildListingTranslationManualWriteSchema({ vertical })',
        reason: 'Built per listing vertical (accommodation / venue / experience); listings carry no seoI18n.'
    },
    {
        file: 'listing-translations/listing-translation-routes.ts',
        expression: 'buildListingTranslationAiInputSchema({ vertical })',
        reason: 'Same per-vertical listing builder; no seoI18n.'
    }
];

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

/** Strips the detector's ` (reason)` suffix from an unresolved entry. */
function expressionOf(unresolved: string): string {
    return unresolved.replace(/ \([^()]*(?:\([^()]*\)[^()]*)*\)$/, '');
}

const ROUTE_FILES = listRouteFiles(ROUTES_DIR).map((path) => ({
    file: relative(ROUTES_DIR, path),
    verdict: judgeRouteSource({ source: readFileSync(path, 'utf8'), file: path })
}));

const isAccepted = ({ file, expression }: { file: string; expression: string }) =>
    UNEVALUABLE_BODIES.some((entry) => entry.file === file && entry.expression === expression);

describe('No route writes seoI18n without recording who wrote it (HOS-3199, HOS-3201)', () => {
    it('evaluates every requestBody in src/routes, or lists it with a reason (fail closed)', () => {
        // Act
        const unresolved = ROUTE_FILES.flatMap(({ file, verdict }) =>
            verdict.unresolved
                .filter((entry) => !isAccepted({ file, expression: expressionOf(entry) }))
                .map((entry) => `${file}: ${entry}`)
        );

        // Assert
        expect(unresolved).toEqual([]);
    });

    it('lists no unevaluable body that no longer occurs', () => {
        // Act
        const stale = UNEVALUABLE_BODIES.filter(
            (entry) =>
                !ROUTE_FILES.some(
                    ({ file, verdict }) =>
                        file === entry.file &&
                        verdict.unresolved.some((u) => expressionOf(u) === entry.expression)
                )
        ).map((entry) => `${entry.file}: ${entry.expression}`);

        // Assert
        expect(stale).toEqual([]);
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
        const viaHelper = (call: string) => `createAdminRoute({
            requestBody: DestinationPatchInputSchema,
            handler: async () => updateWithStaffSeoI18n({ entityType: 'destination',
                update: ({ data, ctx: txCtx }) => ${call} }) });`;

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

        it('follows a body imported from a sibling file through a relative path', () => {
            // Arrange: the reviewer's mutation, in memory.
            const files: Record<string, string> = {
                '/routes/destination/admin/zz-mutation-body.ts':
                    'export const ZzMutationBody = DestinationUpdateInputSchema.partial();'
            };
            const read: ReadSource = (path) => files[path];

            // Act
            const verdict = judgeRouteSource({
                source: `import { ZzMutationBody } from './zz-mutation-body';
                    createAdminRoute({ requestBody: ZzMutationBody,
                        handler: async () => destinationService.update(actor, id, body) });`,
                file: '/routes/destination/admin/zz-mutation.ts',
                read
            });

            // Assert
            expect(verdict.carries).toBe(true);
            expect(verdict.problems).toContain('does not call updateWithStaffSeoI18n({ ... })');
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

        it.each([
            ['bracket access', "destinationService['update'](actor, id, data)"],
            ['an alias', 'run(actor, id, data, txCtx); const run = destinationService.update'],
            [
                'a bind',
                'destinationService.update.bind(destinationService)(actor, id, data, txCtx)'
            ],
            [
                'a destructuring',
                'go(); const { update } = destinationService; update(actor, id, data, txCtx)'
            ]
        ])('flags a write through %s whose ctx cannot be proven', (_label, call) => {
            // Act
            const verdict = judgeRouteSource({ source: viaHelper(call) });

            // Assert
            expect(verdict.problems.length).toBeGreaterThan(0);
        });

        it.each([
            ['a factory call', 'getDestinationService().update', 'getDestinationService().update'],
            ['a new instance', 'new DestinationService().update', 'DestinationService().update'],
            ['optional chaining', 'destinationService?.update', 'destinationService.update'],
            ['an optional call', 'destinationService.update?.', 'destinationService.update']
        ])('flags a write through %s without the ctx, and passes it with the ctx', (_label, callee, label) => {
            // Act
            const without = judgeRouteSource({ source: viaHelper(`${callee}(actor, id, data)`) });
            const withCtx = judgeRouteSource({
                source: viaHelper(`${callee}(actor, id, data, txCtx)`)
            });

            // Assert
            expect(without.problems).toEqual([
                `${label}(...) does not receive the updateWithStaffSeoI18n transaction context`
            ]);
            expect(withCtx.problems).toEqual([]);
        });

        it.each([
            ['plain', '({ data, ctx })'],
            ['renamed to ctx', 'async ({ data, ctx: ctx })']
        ])('flags a callback that binds the context as ctx (%s), the handler ctx name', (_label, params) => {
            // Act: the handler's own `ctx` would pass the last-argument check.
            const verdict = judgeRouteSource({
                source: viaHelper('destinationService.update(actor, id, data, ctx)').replace(
                    '({ data, ctx: txCtx })',
                    params
                )
            });

            // Assert
            expect(verdict.problems).toEqual([
                'binds the transaction context as `ctx`, which cannot be told apart from the handler ctx; rename it ({ ctx: txCtx })',
                'destinationService.update(...) does not receive the updateWithStaffSeoI18n transaction context'
            ]);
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
                source: viaHelper('destinationService.update(actor, id, data as never, txCtx)')
            });

            // Assert
            expect(verdict.problems).toEqual([]);
        });

        it('reports any expression it cannot evaluate (fail closed)', () => {
            // Act
            const verdict = judgeRouteSource({ source: 'x({ requestBody: notASchema });' });

            // Assert
            expect(verdict.unresolved).toEqual(['notASchema (notASchema is not defined)']);
        });
    });
});
