/**
 * @file serialize-route-contracts.ts
 * @description HOS-3965 (F1.82b) — the text of `apps/api/route-contracts.json`.
 *
 * The file holds one route per line, so a changed route is one changed line. The
 * schemas are written in a short form ({@link PublishedSchema}) that says the same
 * as {@link SchemaContract} in a third of the space: the long form takes 4 MB.
 */

import type { RouteContract, SchemaContract } from './build-route-contracts';

/**
 * A schema as the file publishes it. A string is the type of a scalar, or
 * `unknown`. In an object the optional properties end in `?`, as in TypeScript, and
 * `strict` is only there when the route rejects unknown keys.
 */
export type PublishedSchema =
    | string
    | { readonly array: PublishedSchema }
    | { readonly union: readonly PublishedSchema[] }
    | {
          readonly object: Readonly<Record<string, PublishedSchema>>;
          readonly strict?: true;
          readonly values?: PublishedSchema;
      };

/** One route of `apps/api/route-contracts.json`. */
export interface PublishedRouteContract {
    /** HTTP method, upper case. */
    readonly method: string;
    /** Route path with `:param` placeholders. */
    readonly path: string;
    /** `false` when OpenAPI does not name the route, so nothing else is known of it. */
    readonly documented: boolean;
    /** Query-parameter names the route reads, sorted. */
    readonly query: readonly string[];
    /** The body; `null` only when the route reads none. */
    readonly body: PublishedSchema | null;
    /** The first 2xx answer. */
    readonly response: PublishedSchema;
}

/** The whole of `apps/api/route-contracts.json`. */
export interface PublishedRouteContracts {
    /** Where the file comes from and how to generate it again. */
    readonly note: string;
    /** Every admin route, by path and then method. */
    readonly routes: readonly PublishedRouteContract[];
}

/** Writes one schema in the short form. */
function publishSchema(schema: SchemaContract): PublishedSchema {
    switch (schema.kind) {
        case 'unknown':
            return 'unknown';
        case 'scalar':
            return schema.type;
        case 'array':
            return { array: publishSchema(schema.items) };
        case 'union':
            return { union: schema.variants.map(publishSchema) };
        case 'object':
            return {
                object: Object.fromEntries(
                    Object.entries(schema.properties).map(([name, property]) => [
                        schema.required.includes(name) ? name : `${name}?`,
                        publishSchema(property)
                    ])
                ),
                ...(schema.strict ? { strict: true as const } : {}),
                ...(schema.values === undefined ? {} : { values: publishSchema(schema.values) })
            };
    }
}

/** Orders by code unit: `localeCompare` depends on the language of the machine. */
function compareText(a: string, b: string): number {
    if (a === b) return 0;
    return a < b ? -1 : 1;
}

/**
 * Renders the contracts as the text of `apps/api/route-contracts.json`.
 *
 * @param input.contracts - The contracts `buildRouteContracts` read from the app
 * @param input.note - Where the file comes from and how to generate it again
 * @returns Valid JSON with one route per line, always in the same order
 */
export function serializeRouteContracts(input: {
    readonly contracts: readonly RouteContract[];
    readonly note: string;
}): string {
    const lines = [...input.contracts]
        .sort((a, b) => compareText(a.path, b.path) || compareText(a.method, b.method))
        .map(
            (contract): PublishedRouteContract => ({
                method: contract.method,
                path: contract.path,
                documented: contract.documented,
                query: contract.query,
                body: contract.body === null ? null : publishSchema(contract.body),
                response: publishSchema(contract.response)
            })
        )
        .map((route) => JSON.stringify(route));
    return `{"note":${JSON.stringify(input.note)},"routes":[\n${lines.join(',\n')}\n]}\n`;
}
