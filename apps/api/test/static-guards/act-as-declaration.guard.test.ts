/**
 * @file act-as-declaration.guard.test.ts
 * @description Static guard for HOS-354 (AC-15): every protected write route declares
 * what an operator inside a customer's account may do with it.
 *
 * It reads the REAL mounted app, so a raw router is covered like a factory route. At
 * run time an undeclared write is refused in that mode (`act-as-guard.ts`), so a miss is
 * safe but blocks the operator; this guard names the route instead.
 *
 * Fix a failure by adding `actAs: 'ALLOW' | 'CONFIRM' | 'DENY'` to the route
 * (`declareActAs(...)` on a raw router). The criteria are in `.specs/HOS-354-act-as-account/spec.md` §6.4.
 *
 * The DENY and CONFIRM families are asserted by path: a payment, a purge or a password
 * change that somebody relabels as ALLOW fails here.
 */

import { beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../src/app';
import { type ActAsClass, readActAsClass } from '../../src/middlewares/act-as-class';
import { resolveActAsClass } from '../../src/middlewares/act-as-guard';
import { validateApiEnv } from '../../src/utils/env';
import { fillPathParams, getRouteManifest } from '../helpers/route-manifest';

const WRITES: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Protected writes that must never run in this mode (spec §6.4). */
const MUST_DENY: readonly RegExp[] = [
    /\/billing\//,
    /\/billing-subscription\//,
    /\/purge$/,
    /\/(change-password|set-password|skip-set-password|push-token)$/,
    /\/profile\/complete$/,
    /\/ai-connections/,
    /\/whatsapp-assistant\//,
    /\/calendar-sync\/(?!sync$)/,
    /\/calendar-export$/,
    /\/newsletter\//,
    /\/reviews$/,
    /\/comments/,
    /\/usages/,
    /\/partner-claims/
];

/** Protected writes that need the operator's confirmation (spec §6.4). */
const MUST_CONFIRM: readonly RegExp[] = [
    /\/(publish|reactivate|publish-state)$/,
    /\/reviews\/:\w+\/reply$/,
    /\/conversations\/owner\/:id\/messages$/,
    /\/venues\/:id\/reservations\//
];

interface WriteRoute {
    readonly key: string;
    readonly path: string;
    readonly declared: ActAsClass | undefined;
    readonly enforced: ActAsClass;
}

describe('HOS-354 act-as declaration', () => {
    let writes: readonly WriteRoute[] = [];
    let callback: ActAsClass | undefined;

    beforeAll(() => {
        validateApiEnv();
        const app = initApp();
        // TYPE-WORKAROUND: Hono exposes the router on the instance, not in its public type.
        const { router } = app as unknown as {
            router: {
                match: (
                    method: string,
                    path: string
                ) => readonly [readonly (readonly [readonly [unknown, unknown], unknown])[]];
            };
        };
        const handlersOf = (method: string, path: string): readonly unknown[] =>
            router.match(method, fillPathParams({ path }))[0].map(([[handler]]) => handler);
        const declaredOf = (handlers: readonly unknown[]) =>
            handlers.map((handler) => readActAsClass({ handler })).find((c) => c !== undefined);

        writes = getRouteManifest({ app })
            .rows.filter((row) => row.tier === 'protected' && WRITES.has(row.method))
            .map((row) => {
                const handlers = handlersOf(row.method, row.path);
                return {
                    key: row.key,
                    path: row.path,
                    declared: declaredOf(handlers),
                    enforced: resolveActAsClass({
                        method: row.method,
                        path: fillPathParams({ path: row.path }),
                        handlers
                    })
                };
            });
        callback = declaredOf(
            handlersOf('GET', '/api/v1/protected/accommodations/calendar-sync/google/callback')
        );
    }, 120_000);

    it('reads the real route table', () => {
        expect(writes.length).toBeGreaterThan(280);
    });

    it('finds a declaration on every protected write', () => {
        expect(writes.filter((route) => !route.declared).map((route) => route.key)).toEqual([]);
    });

    it('denies the operations the spec forbids', () => {
        const open = writes.filter(
            (route) => MUST_DENY.some((p) => p.test(route.path)) && route.enforced !== 'DENY'
        );
        expect(open.map((route) => `${route.key} is ${route.enforced}`)).toEqual([]);
        for (const pattern of MUST_DENY) {
            expect(writes.some((route) => pattern.test(route.path))).toBe(true);
        }
    });

    it('asks for confirmation where the spec does', () => {
        const open = writes.filter(
            (route) => MUST_CONFIRM.some((p) => p.test(route.path)) && route.enforced !== 'CONFIRM'
        );
        expect(open.map((route) => `${route.key} is ${route.enforced}`)).toEqual([]);
    });

    it('denies the calendar OAuth return, a GET that connects a calendar', () => {
        expect(callback).toBe('DENY');
    });
});
