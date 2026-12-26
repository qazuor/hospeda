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
 * - `body` is `{ keys, required, strict } | null`: the top-level property
 *   names, the required subset, and `strict` (`additionalProperties: false`).
 *   `null` when the route reads no JSON object body (a union body has no single
 *   keys list, so it reads as null instead of a mix of keys no route accepts).
 * - `response` is a resolved schema descriptor: `$ref`s resolve to the
 *   component they name, a union (`anyOf`/`oneOf`) becomes a list of variants,
 *   and anything unreadable becomes `unknown` instead of guessing.
 *
 * Paths are normalized to the manifest style (`{id}` → `:id`) so documented and
 * manifest-only routes share one key space. The builder is pure: it writes no
 * files — F1.82b owns generation and the CI diff.
 */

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

/** The JSON body a route accepts, when it accepts one. */
export interface RequestBodyContract {
    /** Top-level property names, sorted. */
    readonly keys: readonly string[];
    /** Required property names, sorted. */
    readonly required: readonly string[];
    /** `true` when the schema forbids unknown keys (`additionalProperties: false`). */
    readonly strict: boolean;
}

/**
 * A resolved response schema. Unions become variant lists; `$ref`s resolve to
 * their component; anything unreadable stays `unknown`.
 */
export type ResponseContract =
    | { readonly kind: 'unknown' }
    | { readonly kind: 'scalar'; readonly type: string }
    | { readonly kind: 'array'; readonly items: ResponseContract }
    | {
          readonly kind: 'object';
          readonly keys: readonly string[];
          readonly required: readonly string[];
          readonly strict: boolean;
      }
    | { readonly kind: 'union'; readonly variants: readonly ResponseContract[] };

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
    /** The JSON object body, or `null` when none is readable. */
    readonly body: RequestBodyContract | null;
    /** Resolved response schema descriptor. */
    readonly response: ResponseContract;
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

/**
 * Resolves one JSON schema into a {@link ResponseContract}. `seen` holds the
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
}): ResponseContract {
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
        const variants = unionRaw.map((variant) =>
            resolveSchema({
                schema: variant,
                components: input.components,
                seen: input.seen
            })
        );
        return { kind: 'union', variants };
    }

    if (Array.isArray(node.allOf)) {
        const parts = node.allOf.map((part) =>
            resolveSchema({
                schema: part,
                components: input.components,
                seen: input.seen
            })
        );
        if (!parts.every((part) => part.kind === 'object')) return { kind: 'unknown' };
        const objects = parts.filter(
            (part): part is Extract<ResponseContract, { kind: 'object' }> => part.kind === 'object'
        );
        const keys = [...new Set(objects.flatMap((part) => [...part.keys]))].sort();
        const required = [...new Set(objects.flatMap((part) => [...part.required]))].sort();
        const strict = objects.every((part) => part.strict);
        return { kind: 'object', keys, required, strict };
    }

    if (node.type === 'array') {
        return {
            kind: 'array',
            items: resolveSchema({
                schema: node.items,
                components: input.components,
                seen: input.seen
            })
        };
    }

    if (node.type === 'object' || node.properties !== undefined) {
        const properties = asRecord(node.properties);
        const keys = properties ? Object.keys(properties).sort() : [];
        const required = asStringArray(node.required)
            .filter((name) => keys.includes(name))
            .sort();
        return {
            kind: 'object',
            keys,
            required,
            strict: node.additionalProperties === false
        };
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
    const requestContent = requestBody ? asRecord(requestBody.content) : null;
    const requestJson = requestContent ? asRecord(requestContent['application/json']) : null;
    const requestSchema = requestJson ? requestJson.schema : undefined;
    const resolvedBody =
        requestSchema === undefined
            ? null
            : resolveSchema({
                  schema: requestSchema,
                  components: input.components,
                  seen: new Set<string>()
              });
    const body =
        resolvedBody !== null && resolvedBody.kind === 'object'
            ? {
                  keys: resolvedBody.keys,
                  required: resolvedBody.required,
                  strict: resolvedBody.strict
              }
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
    const responseContent = successResponse ? asRecord(successResponse.content) : null;
    const responseJson = responseContent ? asRecord(responseContent['application/json']) : null;
    const responseSchema = responseJson ? responseJson.schema : undefined;
    const response =
        responseSchema === undefined
            ? ({ kind: 'unknown' } satisfies ResponseContract)
            : resolveSchema({
                  schema: responseSchema,
                  components: input.components,
                  seen: new Set<string>()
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
        body: null,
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
    const doc = input.app.getOpenAPIDocument({
        openapi: '3.0.0',
        info: { title: 'route-contracts', version: '0.0.0' }
    });
    const root = asRecord(doc);
    const components = root ? asRecord(asRecord(root.components)?.schemas) : null;

    const documented = readOperations(doc)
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
