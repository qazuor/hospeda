/**
 * @file build-route-contracts.ts
 * @description HOS-3967 (F1.82a) — per-route contracts for the admin surface.
 *
 * `buildRouteContracts({ app, manifest })` walks the OpenAPI document the app
 * itself renders (`app.getOpenAPIDocument(...)`, template:
 * `configure-open-api.ts`) and keeps every `/api/v1/admin/*` operation. The
 * route manifest (`apps/api/route-manifest.json`) crosses the result: a route
 * the manifest registered but OpenAPI never named — hand-mounted routes like
 * `/ai/translate` — comes out with `documented: false`.
 *
 * Per route the contract is `{ method, path, documented, query, body, response }`:
 *
 * - `query` lists the query-parameter names the route reads (sorted, deduped).
 * - `body` is the {@link SchemaContract} of the JSON body. `null` means the
 *   route reads no body, and only that: a body that exists but cannot be read
 *   (multipart, a route OpenAPI does not name) is `unknown`.
 * - `response` is the {@link SchemaContract} of the first 2xx JSON response.
 *
 * A schema is read all the way down: almost every route answers inside the
 * same `{ success, data, metadata }` envelope, so the top-level keys alone
 * would be equal for all of them. `$ref`s resolve to the component they name, a
 * union (`anyOf`/`oneOf`) becomes a list of variants, and a cycle or anything
 * unreadable becomes `unknown` instead of guessing. Nullability, formats and
 * enum values are not part of the contract.
 *
 * Paths are normalized to the manifest style (`{id}` → `:id`) so documented and
 * manifest-only routes share one key space. The builder is pure: it writes no
 * files — F1.82b owns generation and the CI diff.
 */

import { applyMediaMultipartOpenApiOverrides } from './openapi-multipart-overrides';

/** One entry of the route manifest (`apps/api/route-manifest.json`). */
export interface ManifestRoute {
    /** HTTP method, upper or lower case. */
    readonly method: string;
    /** Hono-style path with `:param` placeholders. */
    readonly path: string;
}

/** The slice of the manifest `buildRouteContracts` consumes. */
export interface RouteManifest {
    /** Every registered route of the API. */
    readonly routes: readonly ManifestRoute[];
}

/** An object schema, read down to its leaves. */
export interface ObjectContract {
    readonly kind: 'object';
    /** Property names, sorted. */
    readonly keys: readonly string[];
    /** Required property names, sorted. */
    readonly required: readonly string[];
    /** `true` when the schema forbids unknown keys (`additionalProperties: false`). */
    readonly strict: boolean;
    /** What each property holds, in `keys` order. */
    readonly properties: Readonly<Record<string, SchemaContract>>;
    /** What the values of a record hold, when the schema describes them. */
    readonly values?: SchemaContract;
}

/**
 * A resolved schema, for bodies and responses alike. Unions become variant
 * lists; `$ref`s resolve to their component; anything unreadable, and the
 * point where a component refers back to itself, is `unknown`.
 */
export type SchemaContract =
    | { readonly kind: 'unknown' }
    | { readonly kind: 'scalar'; readonly type: string }
    | { readonly kind: 'array'; readonly items: SchemaContract }
    | ObjectContract
    | { readonly kind: 'union'; readonly variants: readonly SchemaContract[] };

/** What one admin route accepts, per AC-F1-10.2. */
export interface RouteContract {
    /** HTTP method, upper case. */
    readonly method: string;
    /** Route path in manifest style (`:param` placeholders), `/api/v1/admin/...`. */
    readonly path: string;
    /** `false` when only the manifest names the route (OpenAPI never rendered it). */
    readonly documented: boolean;
    /** Query-parameter names the route reads, sorted, deduped. */
    readonly query: readonly string[];
    /** Resolved body schema; `null` only when the route reads no body. */
    readonly body: SchemaContract | null;
    /** Resolved response schema. */
    readonly response: SchemaContract;
}

/**
 * The slice of `OpenAPIHono` the builder needs. Structural on purpose: both the
 * real `AppOpenAPI` (with `AppBindings`) and a bare test `new OpenAPIHono()`
 * satisfy it without dragging the env generics in.
 */
export interface OpenApiDocumentSource {
    /** Renders the OpenAPI document of the registered routes. */
    getOpenAPIDocument(config: {
        readonly openapi: '3.0.0';
        readonly info: { readonly title: string; readonly version: string };
    }): unknown;
}

/** Lower-case operation keys an OpenAPI path item can carry. */
const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

/** The admin surface the contracts cover. */
const ADMIN_PREFIX = '/api/v1/admin';

/** Loose view of a JSON schema node; every field is narrowed before use. */
type SchemaNode = {
    readonly $ref?: unknown;
    readonly type?: unknown;
    readonly properties?: unknown;
    readonly required?: unknown;
    readonly additionalProperties?: unknown;
    readonly items?: unknown;
    readonly anyOf?: unknown;
    readonly oneOf?: unknown;
    readonly allOf?: unknown;
};

/** Narrows an unknown JSON value to a plain object, or null. */
function asRecord(value: unknown): Record<string, unknown> | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    return value as Record<string, unknown>;
}

/** Narrows an unknown JSON value to a string array (dropping non-strings). */
function asStringArray(value: unknown): readonly string[] {
    if (!Array.isArray(value)) return [];
    return value.filter((entry): entry is string => typeof entry === 'string');
}

/** Narrows an unknown JSON value to a schema node, or null. */
function asSchemaNode(value: unknown): SchemaNode | null {
    return asRecord(value) as SchemaNode | null;
}

/** Builds an object contract with its names sorted, so equal schemas compare equal. */
function objectContract(input: {
    readonly properties: Readonly<Record<string, SchemaContract>>;
    readonly required: readonly string[];
    readonly strict: boolean;
    readonly values: SchemaContract | undefined;
}): ObjectContract {
    const names = Object.keys(input.properties).sort();
    return {
        kind: 'object',
        keys: names,
        required: sortedNames(input.required).filter((name) => names.includes(name)),
        strict: input.strict,
        properties: Object.fromEntries(
            names.map((name) => [name, input.properties[name] ?? { kind: 'unknown' }])
        ),
        ...(input.values === undefined ? {} : { values: input.values })
    };
}

/**
 * Resolves one JSON schema into a {@link SchemaContract}. `seen` holds the
 * `$ref` names already being resolved, so a component cycle reads as
 * `unknown` instead of hanging.
 *
 * @param input.schema - The schema node to resolve
 * @param input.components - `components.schemas` of the document
 * @param input.seen - `$ref` names on the current resolution path
 */
function resolveSchema(input: {
    readonly schema: unknown;
    readonly components: Readonly<Record<string, unknown>>;
    readonly seen: ReadonlySet<string>;
}): SchemaContract {
    const resolveChild = (schema: unknown): SchemaContract =>
        resolveSchema({ schema, components: input.components, seen: input.seen });

    const node = asSchemaNode(input.schema);
    if (!node) return { kind: 'unknown' };

    if (typeof node.$ref === 'string') {
        const name = node.$ref.replace(/^#\/components\/schemas\//, '');
        if (input.seen.has(name)) return { kind: 'unknown' };
        const target = input.components[name];
        if (target === undefined) return { kind: 'unknown' };
        return resolveSchema({
            schema: target,
            components: input.components,
            seen: new Set([...input.seen, name])
        });
    }

    const unionRaw = Array.isArray(node.anyOf)
        ? node.anyOf
        : Array.isArray(node.oneOf)
          ? node.oneOf
          : null;
    if (unionRaw !== null) {
        return { kind: 'union', variants: unionRaw.map(resolveChild) };
    }

    if (Array.isArray(node.allOf)) {
        const parts = node.allOf.map(resolveChild);
        const objects = parts.filter((part): part is ObjectContract => part.kind === 'object');
        if (objects.length !== parts.length) return { kind: 'unknown' };
        return objectContract({
            properties: Object.assign({}, ...objects.map((part) => part.properties)),
            required: objects.flatMap((part) => part.required),
            strict: objects.every((part) => part.strict),
            values: objects.find((part) => part.values !== undefined)?.values
        });
    }

    if (node.type === 'array') return { kind: 'array', items: resolveChild(node.items) };

    if (node.type === 'object' || node.properties !== undefined) {
        const properties = Object.fromEntries(
            Object.entries(asRecord(node.properties) ?? {}).map(([name, schema]) => [
                name,
                resolveChild(schema)
            ])
        );
        const values = resolveChild(node.additionalProperties);
        return objectContract({
            properties,
            required: asStringArray(node.required),
            strict: node.additionalProperties === false,
            values: values.kind === 'unknown' ? undefined : values
        });
    }

    if (typeof node.type === 'string') return { kind: 'scalar', type: node.type };

    if (Array.isArray(node.type)) {
        const names = node.type.filter(
            (entry): entry is string => typeof entry === 'string' && entry !== 'null'
        );
        if (names.length === 1 && names[0] !== undefined) {
            return { kind: 'scalar', type: names[0] };
        }
        if (names.length > 1) {
            return {
                kind: 'union',
                variants: names.map((name) => ({ kind: 'scalar', type: name }))
            };
        }
    }

    return { kind: 'unknown' };
}

/** Compares path-then-method so the contract list order is deterministic. */
function compareContracts(a: RouteContract, b: RouteContract): number {
    const byPath = a.path.localeCompare(b.path);
    return byPath === 0 ? a.method.localeCompare(b.method) : byPath;
}

/** Normalizes an OpenAPI path (`{id}`) to the manifest style (`:id`). */
function normalizePath(path: string): string {
    return path.replace(/\{(\w+)\}/g, ':$1');
}

/** Dedupes and sorts a name list, keeping only strings. */
function sortedNames(values: readonly unknown[]): readonly string[] {
    const names = values.filter((value): value is string => typeof value === 'string');
    return [...new Set(names)].sort();
}

/** Reads the `application/json` schema of a request body or a response. */
function resolveJsonContent(input: {
    readonly holder: Record<string, unknown> | null;
    readonly components: Readonly<Record<string, unknown>>;
}): SchemaContract {
    const content = asRecord(input.holder?.content);
    return resolveSchema({
        schema: asRecord(content?.['application/json'])?.schema,
        components: input.components,
        seen: new Set<string>()
    });
}

/** Builds one contract from one OpenAPI operation. */
function contractOfOperation(input: {
    readonly method: string;
    readonly openApiPath: string;
    readonly operation: Record<string, unknown>;
    readonly components: Readonly<Record<string, unknown>>;
}): RouteContract {
    const { operation } = input;

    const parameters = Array.isArray(operation.parameters) ? operation.parameters : [];
    const query = sortedNames(
        parameters
            .map((parameter) => asRecord(parameter))
            .filter((parameter) => parameter?.in === 'query')
            .map((parameter) => parameter?.name)
            .filter((name): name is unknown => name !== undefined)
    );

    const requestBody = asRecord(operation.requestBody);
    const body = requestBody
        ? resolveJsonContent({ holder: requestBody, components: input.components })
        : null;

    const responses = asRecord(operation.responses);
    const successStatuses = responses
        ? Object.keys(responses)
              .map((status) => Number(status))
              .filter((status) => status >= 200 && status < 300)
              .sort((a, b) => a - b)
        : [];
    const successResponse =
        successStatuses.length > 0 && responses
            ? asRecord(responses[String(successStatuses[0])])
            : null;
    const response = resolveJsonContent({
        holder: successResponse,
        components: input.components
    });

    return {
        method: input.method.toUpperCase(),
        path: normalizePath(input.openApiPath),
        documented: true,
        query,
        body,
        response
    };
}

/** Builds the manifest-only contract for a route OpenAPI never named. */
function contractOfManifestRoute(route: ManifestRoute): RouteContract {
    return {
        method: route.method.toUpperCase(),
        path: route.path,
        documented: false,
        query: [],
        body: route.method.toUpperCase() === 'GET' ? null : { kind: 'unknown' },
        response: { kind: 'unknown' }
    };
}

/** Renders every operation of the document, sorted by path then method. */
function readOperations(doc: unknown): readonly {
    readonly method: string;
    readonly openApiPath: string;
    readonly operation: Record<string, unknown>;
}[] {
    const root = asRecord(doc);
    const paths = root ? asRecord(root.paths) : null;
    if (!paths) return [];
    const out: {
        readonly method: string;
        readonly openApiPath: string;
        readonly operation: Record<string, unknown>;
    }[] = [];
    for (const [openApiPath, pathItemRaw] of Object.entries(paths)) {
        const pathItem = asRecord(pathItemRaw);
        if (!pathItem) continue;
        for (const method of HTTP_METHODS) {
            const operation = asRecord(pathItem[method]);
            if (operation) {
                out.push({ method, openApiPath, operation });
            }
        }
    }
    return out.sort((a, b) => {
        const byPath = a.openApiPath.localeCompare(b.openApiPath);
        return byPath === 0 ? a.method.localeCompare(b.method) : byPath;
    });
}

/**
 * Builds the route contracts of the admin surface. Pure: it renders the OpenAPI
 * document in memory, crosses it with the manifest, and returns the sorted
 * list — no file is written here (F1.82b owns that).
 *
 * @param input.app - The Hono app whose `getOpenAPIDocument` renders the routes
 * @param input.manifest - The route manifest (`apps/api/route-manifest.json`)
 * @returns One contract per admin route, sorted by path then method
 */
export function buildRouteContracts(input: {
    readonly app: OpenApiDocumentSource;
    readonly manifest: RouteManifest;
}): readonly RouteContract[] {
    const rendered = asRecord(
        input.app.getOpenAPIDocument({
            openapi: '3.0.0',
            info: { title: 'route-contracts', version: '0.0.0' }
        })
    );
    // The upload routes declare no body to the factory; this names it, so they
    // do not read as routes without one.
    const root = rendered ? applyMediaMultipartOpenApiOverrides(rendered) : null;
    const components = root ? asRecord(asRecord(root.components)?.schemas) : null;

    const documented = readOperations(root)
        .filter((entry) => entry.openApiPath.startsWith(ADMIN_PREFIX))
        .map((entry) =>
            contractOfOperation({
                method: entry.method,
                openApiPath: entry.openApiPath,
                operation: entry.operation,
                components: components ?? {}
            })
        );

    const documentedKeys = new Set(
        documented.map((contract) => `${contract.method} ${contract.path}`)
    );
    const manifestOnly = input.manifest.routes
        .filter((route) => route.path.startsWith(ADMIN_PREFIX))
        .filter(
            (route) =>
                !documentedKeys.has(`${route.method.toUpperCase()} ${normalizePath(route.path)}`)
        )
        .map((route) => contractOfManifestRoute(route));

    return [...documented, ...manifestOnly].sort(compareContracts);
}
