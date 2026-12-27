/**
 * Names of the fields an admin change sent (HOS-3792). Names only: nothing here returns,
 * logs or throws a value of the body.
 *
 * @module middlewares/admin-mutation-audit.fields
 */

import type { Context } from 'hono';
import type { z } from '../utils/zod';

/** Most field names stored for one change, and the longest one. */
const MAX_FIELDS = 100;
const MAX_FIELD_LENGTH = 64;

/** Wrappers nested deeper than this are not a request body anybody wrote. */
const MAX_DEPTH = 12;

const JSON_CONTENT_TYPE = /^application\/([a-z0-9.-]+\+)?json\b/i;

/** The parts of a Zod definition that lead to the object inside it. */
interface SchemaDefinition {
    readonly type?: string;
    readonly shape?: object;
    readonly innerType?: unknown;
    readonly in?: unknown;
    readonly out?: unknown;
    readonly getter?: () => unknown;
    readonly options?: readonly unknown[];
    readonly left?: unknown;
    readonly right?: unknown;
}

const namesOf = (schema: unknown, depth: number): readonly string[] => {
    if (typeof schema !== 'object' || schema === null || depth > MAX_DEPTH) return [];
    // Zod has no public way to look inside a wrapper of unknown kind.
    const def: SchemaDefinition | undefined = Reflect.get(schema, '_def');
    if (!def) return [];
    const inner = (next: unknown): readonly string[] => namesOf(next, depth + 1);
    if (def.type === 'object') return Object.keys(def.shape ?? {});
    if (def.type === 'union') return (def.options ?? []).flatMap(inner);
    if (def.type === 'intersection') return [...inner(def.left), ...inner(def.right)];
    if (def.type === 'lazy') return inner(def.getter?.());
    if (def.type === 'pipe') {
        // `.transform()` keeps the object on the way in; `z.preprocess()` on the way out.
        const input = inner(def.in);
        return input.length > 0 ? input : inner(def.out);
    }
    return inner(def.innerType);
};

/**
 * First-level names a request body schema declares, through `refine`, `transform`,
 * `optional`, unions and intersections.
 *
 * @param input.schema - The route's `requestBody`.
 * @returns The names; empty when the schema is not an object.
 */
export const declaredFieldNames = ({
    schema
}: {
    readonly schema: z.ZodTypeAny | undefined;
}): ReadonlySet<string> => {
    try {
        return new Set(namesOf(schema, 0));
    } catch {
        // A picked schema can throw while its shape is listed.
        return new Set();
    }
};

/** Keeps the declared names, within the limits of the register. */
export const keepDeclaredNames = ({
    names,
    declared
}: {
    readonly names: readonly string[];
    readonly declared: ReadonlySet<string>;
}): readonly string[] =>
    [...new Set(names)]
        .filter((name) => declared.has(name))
        .slice(0, MAX_FIELDS)
        .map((name) => name.slice(0, MAX_FIELD_LENGTH));

/**
 * Names of the declared fields present in a JSON body.
 *
 * It reads a copy, so the route still finds the body untouched whichever way it reads it.
 * When something before already consumed the body, it reads what Hono kept of it. Any other
 * content type (an upload) is never read.
 *
 * @param input.c - Request context.
 * @param input.declared - Names the route's schema declares.
 * @returns The names, in the order they were sent.
 */
export const readSentFieldNames = async ({
    c,
    declared
}: {
    readonly c: Context;
    readonly declared: ReadonlySet<string>;
}): Promise<readonly string[]> => {
    if (declared.size === 0) return [];
    if (!JSON_CONTENT_TYPE.test(c.req.header('content-type')?.trim() ?? '')) return [];
    try {
        const text = c.req.raw.bodyUsed ? await c.req.text() : await c.req.raw.clone().text();
        const body: unknown = JSON.parse(text);
        if (typeof body !== 'object' || body === null || Array.isArray(body)) return [];
        return keepDeclaredNames({ names: Object.keys(body), declared });
    } catch {
        return [];
    }
};
