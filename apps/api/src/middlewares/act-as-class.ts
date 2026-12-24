/**
 * What a route allows when an operator is inside a customer's account (HOS-354 §6.4).
 *
 * Every write route declares one class. The declaration travels on the route's own
 * middleware, like the gate descriptor (`route-gate-descriptor.ts`), so the central
 * guard (`act-as-guard.ts`) can read it from the matched route and a CI guard can read
 * it from the mounted app. It is metadata only: it changes nothing for a normal session.
 *
 * - `ALLOW`: it runs.
 * - `CONFIRM`: it runs only with the confirmation header.
 * - `DENY`: it never runs in this mode, whatever the operator's permissions.
 *
 * A write that declares nothing behaves as `DENY`.
 *
 * @module middlewares/act-as-class
 */

import type { MiddlewareHandler } from 'hono';

/** The three classes. */
export const ACT_AS_CLASSES = ['ALLOW', 'CONFIRM', 'DENY'] as const;
/** Class of a route for an operator inside a customer's account. */
export type ActAsClass = (typeof ACT_AS_CLASSES)[number];

/** Registry key — `Symbol.for` so a re-imported module reads the same key. */
const ACT_AS_CLASS_KEY = Symbol.for('hospeda.api.actAsClass');

/** Hono wraps a handler once per mounted sub-app that has its own error handler. */
const MAX_COMPOSED_DEPTH = 5;

/**
 * Attaches the class to a middleware function.
 *
 * @param input.handler - The route's own middleware.
 * @param input.actAs - The declared class; `undefined` leaves the route undeclared.
 * @returns The same function, for chaining.
 */
export const describeActAs = <T extends object>({
    handler,
    actAs
}: {
    readonly handler: T;
    readonly actAs: ActAsClass | undefined;
}): T => {
    if (!actAs) return handler;
    Object.defineProperty(handler, ACT_AS_CLASS_KEY, {
        value: actAs,
        enumerable: false,
        configurable: true,
        writable: false
    });
    return handler;
};

/**
 * Pass-through middleware that only carries the declaration, for routes that are not
 * built with a tiered factory.
 *
 * @param actAs - The class of the route.
 * @returns A middleware that calls `next()`.
 */
export const declareActAs = (actAs: ActAsClass): MiddlewareHandler =>
    describeActAs<MiddlewareHandler>({
        handler: async (_c, next) => {
            await next();
        },
        actAs
    });

/**
 * Reads the class a handler declares, following Hono's composed-handler wrappers.
 *
 * @param input.handler - Any registered handler.
 * @returns The class, or `undefined` when the handler declares none.
 */
export const readActAsClass = ({
    handler
}: {
    readonly handler: unknown;
}): ActAsClass | undefined => {
    let current = handler;
    for (let depth = 0; depth <= MAX_COMPOSED_DEPTH; depth++) {
        if (typeof current !== 'function') return undefined;
        const value: unknown = Reflect.get(current, ACT_AS_CLASS_KEY);
        if (value !== undefined) return value as ActAsClass;
        current = Reflect.get(current, '__COMPOSED_HANDLER');
    }
    return undefined;
};
