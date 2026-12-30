/** Route factory for creating common API routes with consistent structure */

import { createRoute } from '@hono/zod-openapi';
import type { PermissionEnum } from '@repo/schemas';
import { PaginationQuerySchema, ServiceErrorCode } from '@repo/schemas';
import type { Context, MiddlewareHandler } from 'hono';
import { createPerRouteRateLimitMiddleware } from '../middlewares/rate-limit';
import type { AuthorizationLevel, OwnershipConfig } from '../types/authorization';
import { createRouter } from './create-app';
import { createOpenAPISchema } from './openapi-schema';
import { ResponseFactory } from './response-factory';
import {
    assertConcretePublicSchema,
    createPaginatedResponse,
    createResponse,
    handleRouteError,
    type PaginatedResult
} from './response-helpers';
import { z } from './zod';

/**
 * Route configuration options for middleware and behavior customization
 */
export interface RouteOptions {
    /** Skip authentication middleware for this route */
    skipAuth?: boolean;
    /** Skip validation middleware for this route */
    skipValidation?: boolean;
    /** Custom rate limiting for this specific route */
    customRateLimit?: { requests: number; windowMs: number };
    /** Additional middlewares to apply to this route */
    middlewares?: MiddlewareHandler[];
    /** Authorization level for the route (public, protected, admin) */
    authorizationLevel?: AuthorizationLevel;
    /** Required permissions for the route */
    requiredPermissions?: PermissionEnum[];
    /** Ownership configuration for protected routes */
    ownership?: OwnershipConfig;
}

/**
 * HTTP methods a route factory can declare. Every per-route middleware is
 * registered for exactly this method (HOS-1908).
 */
export type RouteHttpMethod = 'get' | 'post' | 'put' | 'delete' | 'patch';

/**
 * Interface for creating simple routes (like health checks, version info)
 */
export interface SimpleRouteInterface {
    method: 'get' | 'post';
    path: string;
    summary: string;
    description: string;
    tags: string[];
    /**
     * Zod schema that all routes MUST declare (SPEC-210 PR5).
     * Passed to {@link createResponse} to strip sensitive fields before
     * serialization. Must be a concrete schema — not `z.any()`, `z.unknown()`,
     * `z.record()` at the top level, or `z.object({}).passthrough()`.
     */
    responseSchema: z.ZodTypeAny;
    handler: (ctx: Context) => Promise<unknown> | unknown;
    options?: RouteOptions;
}

/**
 * Enhanced interface for creating OpenAPI routes with standardized structure
 * Now with improved type safety and customization options
 */
export interface CreateOpenApiRouteInterface {
    method: RouteHttpMethod;
    path: string;
    summary: string;
    description: string;
    tags: string[];
    requestParams?: Record<string, z.ZodTypeAny>;
    requestBody?: z.ZodTypeAny;
    /**
     * Tri-state declaration of whether the request body is required.
     *
     * - omitted: no `required` key is written to the OpenAPI document, so the
     *   route keeps the behaviour it had before this flag existed;
     * - `true`: the document declares `required: true`;
     * - `false`: the document declares `required: false` and requests with an
     *   empty body are accepted (their `content-type` header is dropped so the
     *   validator does not try to parse a non-existent JSON payload).
     */
    requestBodyRequired?: boolean;
    requestQuery?: Record<string, z.ZodTypeAny>;
    /** Rejects undeclared query parameters after authorization. */
    rejectUnknownQuery?: boolean;
    /**
     * Zod schema that every route MUST declare.
     * Used by {@link createResponse} and {@link createPaginatedResponse} to strip
     * unknown / admin-only fields before the response is serialized (SPEC-062).
     *
     * SPEC-210 PR5 — omitting this field is a compile error. At runtime,
     * {@link stripWithSchema} throws `ServiceError(INTERNAL_ERROR)` when no
     * schema is supplied, so a missing declaration fails fast rather than
     * silently leaking fields.
     *
     * Must be a concrete schema (not `z.any()`, `z.unknown()`, `z.record()` at
     * the top level, or `z.object({}).passthrough()`). Use
     * {@link assertConcretePublicSchema} to enforce this at boot time.
     */
    responseSchema: z.ZodTypeAny;
    /**
     * Override the success HTTP status code returned by the handler.
     *
     * When unset the factory uses the standard mapping:
     *   - POST → 201 Created
     *   - DELETE → 204 (empty) or 200 (with body)
     *   - others → 200 OK
     *
     * Set this for routes that should break the default (e.g. media uploads
     * return 200 OK because an upload may overwrite an existing asset and
     * therefore is not strictly a creation — SPEC-078-GAPS T-029).
     *
     * Supports 200, 201, and 202 for standard accepted responses.
     */
    successStatusCode?: 200 | 201 | 202 | ((result: unknown) => 200 | 201 | 202);
    handler: (
        c: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>,
        query?: Record<string, unknown>
    ) => Promise<unknown>;
    options?: RouteOptions;
}

/**
 * Interface for request options configuration
 */
interface CreateRequestOptionsInterface {
    params: Record<string, z.ZodTypeAny>;
    body?: z.ZodTypeAny; // optional to avoid declaring body for GET/DELETE
    bodyRequired?: boolean;
    query: Record<string, z.ZodTypeAny>;
}

/**
 * Helper function to check if a single schema field has coercion enabled
 * Recursively unwraps ZodOptional, ZodNullable, ZodDefault, etc. to find the inner type
 */
const hasCoercion = (fieldSchema: z.ZodTypeAny): boolean => {
    // Zod does not expose a public API for checking coercion on arbitrary schema types.
    // The only way to detect z.coerce.number() vs z.number() is via the internal _def.coerce flag.
    // biome-ignore lint/suspicious/noExplicitAny: Zod internal _def access for schema introspection
    const def = (fieldSchema as any)._def;

    // Direct coercion check (z.coerce.number(), z.coerce.date(), etc.)
    if (def?.coerce === true) {
        return true;
    }

    // Check for wrapped types (ZodOptional, ZodNullable, ZodDefault, etc.)
    // These store the inner schema in innerType or schema
    const innerSchema = def?.innerType || def?.schema;
    if (innerSchema) {
        return hasCoercion(innerSchema);
    }

    return false;
};

/**
 * Helper function to check if a schema has HTTP-specific coercion fields
 * (e.g., z.coerce.date(), z.coerce.number())
 * These schemas should NOT be processed by createOpenAPISchema as they need
 * their coercion logic preserved for runtime validation
 */
export const hasHttpCoercionFields = (schema: z.ZodTypeAny): boolean => {
    if (!(schema instanceof z.ZodObject)) {
        return false;
    }

    // Check if any field in the schema has coercion enabled (including wrapped types)
    for (const [_fieldName, fieldSchema] of Object.entries(schema.shape)) {
        const hasCoercionResult = hasCoercion(fieldSchema as z.ZodTypeAny);
        if (hasCoercionResult) {
            return true;
        }
    }

    return false;
};

/**
 * Helper function to create body request configuration
 * Reduces boilerplate for body requests
 */
const createBodyRequest = (schema: z.ZodTypeAny, required: boolean | undefined) => ({
    ...(required === undefined ? {} : { required }),
    content: {
        'application/json': {
            schema
        }
    }
});

/**
 * Helper function to create params request configuration
 * Reduces boilerplate for params requests
 */
const createParamsRequest = (params: Record<string, z.ZodTypeAny>) => z.object(params);

/**
 * Helper function to create query request configuration
 * Reduces boilerplate for query requests
 */
const createQueryRequest = (params: Record<string, z.ZodTypeAny>) => z.object(params);

function unknownQueryResponse({
    ctx,
    allowed: permitted
}: {
    ctx: Context;
    allowed: readonly string[];
}) {
    const invalid = Object.keys(ctx.req.query()).filter((param) => !permitted.includes(param));
    if (invalid.length === 0) return undefined;
    return ctx.json(
        {
            success: false,
            error: {
                code: ServiceErrorCode.VALIDATION_ERROR,
                message: `Unknown query parameters: ${invalid.join(', ')}`
            }
        },
        400
    );
}

/**
 * Helper function to create request options for OpenAPI routes
 */
const createRequestOptions = (requestOptions: CreateRequestOptionsInterface) => {
    const parsedRequestOptions: {
        params?: z.ZodObject<Record<string, z.ZodTypeAny>>;
        body?: {
            required?: boolean;
            content: { 'application/json': { schema: z.ZodTypeAny } };
        };
        query?: z.ZodObject<Record<string, z.ZodTypeAny>>;
    } = {};

    if (Object.keys(requestOptions.params).length > 0) {
        parsedRequestOptions.params = createParamsRequest(requestOptions.params);
    }

    if (requestOptions.body) {
        parsedRequestOptions.body = createBodyRequest(
            requestOptions.body,
            requestOptions.bodyRequired
        );
    }

    if (Object.keys(requestOptions.query).length > 0) {
        parsedRequestOptions.query = createQueryRequest(requestOptions.query);
    }

    return parsedRequestOptions;
};

/**
 * Convert an OpenAPI path expression (`/{id}`, `/users/{userId}/posts/{postId}`)
 * to Hono's Express-style path expression (`/:id`, `/users/:userId/posts/:postId`).
 *
 * The route file defines paths using OpenAPI syntax because that's what the
 * `@hono/zod-openapi` `createRoute()` factory expects. But `app.use(path, mw)`
 * is a plain Hono call that treats `{id}` literally — it would only fire when
 * the URL pathname is the literal string `/{id}`, never for actual values.
 * Converting to `:id` here lets the same path string serve both routing and
 * middleware scoping.
 */
const openApiPathToHonoPath = (openApiPath: string): string =>
    openApiPath.replace(/\{([^}]+)\}/g, ':$1');

/**
 * Helper function to apply route-specific middlewares.
 *
 * **Path-scoping is mandatory.** Each route-factory call creates a fresh
 * sub-app via `createRouter()` that hosts exactly ONE route. When that
 * sub-app is later mounted into a parent via `app.route('/api/v1/public', subApp)`,
 * Hono treats unscoped `app.use(mw)` on the sub-app as "apply this middleware
 * to every request reaching the parent's mount prefix" — not just to the
 * sub-app's single route. With multiple sibling sub-apps mounted at the
 * SAME prefix (e.g. `contactRoutes`, `newsletterRoutes`, and
 * `publicStatsRoutes` all under `/api/v1/public`), each sub-app's
 * `app.use(mw)` leaks to its siblings' paths. The observed effect: a
 * request to `/api/v1/public/stats` triggers the per-route rate limits of
 * `/contact/submit` (5/min) and `/newsletter/submit` (3/min), tripping a
 * 429 after three completely unrelated requests.
 *
 * Passing `routePath` (the OpenAPI path string from the route definition,
 * e.g. `/`, `/{id}`, `/me/stats`) after converting it to Hono syntax
 * (`/:id`, `/me/stats`) scopes the middleware to just that path within the
 * sub-app, breaking the leak.
 *
 * **Method-scoping is mandatory too (HOS-1908).** A path filter alone is not
 * enough: `GET /{id}`, `PUT /{id}`, `PATCH /{id}` and `DELETE /{id}` are four
 * sibling sub-apps sharing ONE path, and `app.use(path, mw)` registers for
 * every method. Mounted together, a `PATCH /{id}` request ran the GET
 * route's VIEW gate and the PUT route's UPDATE gate before its own — so an
 * actor holding exactly the permission the operation declares got a 403.
 * Each middleware is therefore registered with `app.on(method, path, mw)`
 * for the route's OWN method, so a route's declaration is the complete and
 * only set of gates it runs. (Hono serves `HEAD` through the `GET` handlers,
 * so a GET route's gates still run for `HEAD`.)
 */
const applyRouteMiddlewares = ({
    app,
    method,
    options,
    routePath,
    requestBodyRequired
}: {
    readonly app: ReturnType<typeof createRouter>;
    /** The route's own HTTP method; every middleware is scoped to it. */
    readonly method: RouteHttpMethod;
    readonly options: RouteOptions | undefined;
    readonly routePath: string;
    readonly requestBodyRequired?: boolean;
}): void => {
    const honoPath = openApiPathToHonoPath(routePath);
    const honoMethod = method.toUpperCase();

    // Apply per-route rate limiting BEFORE other middlewares
    if (options?.customRateLimit) {
        app.on(
            honoMethod,
            honoPath,
            createPerRouteRateLimitMiddleware({
                requests: options.customRateLimit.requests,
                windowMs: options.customRateLimit.windowMs
            })
        );
    }

    if (options?.middlewares) {
        for (const middleware of options.middlewares) {
            app.on(honoMethod, honoPath, middleware);
        }
    }

    // Only an explicitly optional body (`requestBodyRequired === false`) needs
    // the empty-body header workaround. When the flag is omitted the route must
    // behave exactly as it did before this option existed, so no middleware is
    // added at all.
    if (requestBodyRequired === false) {
        app.on(honoMethod, honoPath, async (c: Context, next: () => Promise<void>) => {
            const rawBody = await c.req.raw.clone().text();
            if (rawBody.length === 0) {
                // TYPE-WORKAROUND: the validator reads this request method before the optional-body handler can run.
                const request = c.req as unknown as {
                    header: (name: string) => string | undefined;
                };
                const originalHeader = request.header.bind(c.req);
                request.header = (name) =>
                    name.toLowerCase() === 'content-type' ? undefined : originalHeader(name);
            }
            await next();
        });
    }

    // Add route-specific options as context for middlewares to use
    if (options) {
        app.on(honoMethod, honoPath, async (c: Context, next: () => Promise<void>) => {
            // Store route options as a non-standard property on the context object.
            // Route validators and guards read this to determine per-route behavior
            // (e.g. skipValidation). There is no ContextVariableMap entry for this
            // because the value is attached before the typed variables are set.
            // TYPE-WORKAROUND: routeOptions is stored as a non-standard ctx property (read by validation/cache/auth middlewares) before typed variables are set; cast widens to a writable record since no ContextVariableMap entry exists.
            (c as unknown as Record<string, unknown>).routeOptions = options;
            try {
                await next();
            } catch (error) {
                // Handle malformed JSON errors that occur during validation
                if (error instanceof Error && error.message === 'Malformed JSON in request body') {
                    return c.json(
                        {
                            success: false,
                            error: {
                                code: ServiceErrorCode.VALIDATION_ERROR,
                                message: 'Invalid JSON format in request body'
                            }
                        },
                        400
                    );
                }
                // For other errors, let them propagate to be handled by global error handler
                throw error;
            }
        });
    }

    // Do NOT attach another validation instance here; it's globally registered in create-app

    // Security headers (HSTS, X-Frame-Options, CSP, etc.) are applied globally
    // by securityHeadersMiddleware in security.ts (registered in create-app.ts).
    // No per-route secureHeaders() call is needed here.
};

/**
 * Helper function to create simple routes (like health checks, version endpoints)
 * Reduces boilerplate for endpoints that don't need complex validation
 * Automatically converts z.date() schemas to OpenAPI-compatible string datetime
 */
export const createSimpleRoute = (options: SimpleRouteInterface) => {
    // SPEC-210 PR5 (T-004): fail at boot if the responseSchema is a
    // permissive/passthrough schema that would leak internal fields. Simple
    // routes are public/system-tier, so the same public-response contract
    // applies. Runs once per route at construction time, never per request.
    assertConcretePublicSchema(options.responseSchema);

    const app = createRouter();

    // Apply route-specific middlewares
    applyRouteMiddlewares({
        app,
        method: options.method,
        options: options.options,
        routePath: options.path
    });

    const route = createRoute({
        method: options.method,
        path: options.path,
        summary: options.summary,
        description: options.description,
        tags: options.tags,
        responses: ResponseFactory.createCRUDResponses(createOpenAPISchema(options.responseSchema))
    });

    app.openapi(route, async (ctx) => {
        try {
            const result = await options.handler(ctx);
            if (result instanceof Response) {
                return result;
            }
            return createResponse(result, ctx, 200, options.responseSchema);
        } catch (error) {
            return handleRouteError(error, ctx);
        }
    });

    return app;
};

/**
 * Helper function to create CRUD routes with standardized structure
 * Provides a consistent interface for all CRUD operations
 * Version 2.1 - Automatic OpenAPI schema conversion for date fields
 * Automatically converts z.date() schemas to OpenAPI-compatible string datetime
 */
export const createCRUDRoute = (options: CreateOpenApiRouteInterface) => {
    const app = createRouter();
    const allowedQuery = Object.keys(options.requestQuery ?? {});

    // Apply route-specific middlewares
    applyRouteMiddlewares({
        app,
        method: options.method,
        options: options.options,
        routePath: options.path,
        requestBodyRequired: options.requestBodyRequired
    });

    const route = createRoute({
        method: options.method,
        path: options.path,
        summary: options.summary,
        description: options.description,
        tags: options.tags,
        request: createRequestOptions({
            params: options.requestParams || {},
            // Do not declare a body for GET/DELETE requests to avoid JSON parsing on empty bodies.
            //
            // Exactly ONE escape hatch remains: a schema with `z.coerce.*`
            // fields passes through whole, because the rebuild would drop the
            // coercion and the route would then reject the very strings HTTP
            // delivers.
            //
            // The second escape hatch, `_def.typeName === 'ZodEffects'`, is
            // gone (HOS-425). It was a Zod 3 marker that matched nothing here,
            // so refined bodies fell into the rebuild and came out without
            // their cross-field rule. `createOpenAPISchema` now carries
            // object-level checks across the rebuild, which keeps the
            // refinement AND the date conversion instead of choosing one.
            body:
                options.method === 'get' || options.method === 'delete'
                    ? undefined
                    : options.requestBody
                      ? hasHttpCoercionFields(options.requestBody)
                          ? options.requestBody
                          : createOpenAPISchema(options.requestBody)
                      : undefined,
            bodyRequired: options.requestBodyRequired,
            query: options.requestQuery || {}
        }),
        // Apply OpenAPI conversion to response schemas
        responses: ResponseFactory.createCRUDResponses(createOpenAPISchema(options.responseSchema))
    });

    app.openapi(route, async (ctx) => {
        try {
            // ✅ Properly handle validated parameters from OpenAPI
            // Use validated params if requestParams is defined, otherwise use raw params
            const params =
                options.requestParams && Object.keys(options.requestParams).length > 0
                    ? // Hono's .valid() requires route-specific type params that are unavailable in a generic factory.
                      // biome-ignore lint/suspicious/noExplicitAny: Hono ctx.req.valid() type narrowing not available in generic context
                      (ctx.req as any).valid('param')
                    : ctx.req.param() || {};
            // Only parse JSON body when the method expects one AND a
            // `requestBody` schema is declared. Calling `ctx.req.json()`
            // consumes the raw body stream, which breaks handlers that need
            // to read the body themselves (e.g. multipart/form-data uploads).
            // Routes without a JSON schema receive `body = {}` and must
            // consume the body via `ctx.req.formData()` / `ctx.req.raw.clone()`
            // inside the handler (SPEC-078-GAPS T-029).
            const shouldParseBody = !(options.method === 'get' || options.method === 'delete');
            const body =
                shouldParseBody && options.requestBody
                    ? // Hono's .valid() requires route-specific type params that are unavailable in a generic factory.
                      // biome-ignore lint/suspicious/noExplicitAny: Hono ctx.req.valid() type narrowing not available in generic context
                      (ctx.req as any).valid('json')
                    : {};
            if (options.rejectUnknownQuery) {
                const rejection = unknownQueryResponse({ ctx, allowed: allowedQuery });
                if (rejection) return rejection;
            }
            const query =
                allowedQuery.length > 0
                    ? // Hono's .valid() requires route-specific type params that are unavailable in a generic factory.
                      // biome-ignore lint/suspicious/noExplicitAny: Hono ctx.req.valid() type narrowing not available in generic context
                      (ctx.req as any).valid('query')
                    : {};

            const result = await options.handler(ctx, params, body, query);
            // If handler returns a Response directly (e.g., for custom error handling), use it
            if (result instanceof Response) {
                return result;
            }

            // HTTP status codes based on method and result:
            // - POST: 201 Created
            // - DELETE: 204 No Content (when result is empty/null/undefined)
            // - DELETE: 200 OK (when returning deleted resource)
            // - Others: 200 OK
            if (options.method === 'delete') {
                // Return 204 No Content for successful DELETE with no body
                if (
                    result === undefined ||
                    result === null ||
                    (typeof result === 'object' && Object.keys(result as object).length === 0)
                ) {
                    return ctx.body(null, 204);
                }
                // Return 200 with body if DELETE returns content (e.g., deleted resource)
                return createResponse(result, ctx, 200, options.responseSchema);
            }

            // Per-route override takes precedence over the method default.
            // Media upload routes use this to return 200 instead of 201 because
            // an upload may overwrite an existing asset (SPEC-078-GAPS T-029).
            const defaultStatusCode = options.method === 'post' ? 201 : 200;
            const statusCode =
                typeof options.successStatusCode === 'function'
                    ? options.successStatusCode(result)
                    : (options.successStatusCode ?? defaultStatusCode);
            return createResponse(result, ctx, statusCode, options.responseSchema);
        } catch (error) {
            return handleRouteError(error, ctx);
        }
    });

    return app;
};

/**
 * Fails at boot when a list route declares the whole page as its schema. Each
 * row is validated against `responseSchema`, so that mistake stays hidden while
 * the list is empty and answers 500 with the first row (HOS-4536).
 *
 * @param schema - The `responseSchema` of a list route.
 */
const assertListRowSchema = (schema: z.ZodTypeAny): void => {
    if (schema instanceof z.ZodObject && 'items' in schema.shape && 'pagination' in schema.shape) {
        throw new Error('A list route responseSchema describes one row, not the page');
    }
};

/**
 * Helper function to create standardized list API responses with pagination
 * Reduces boilerplate for list endpoints that need pagination
 * Version 2.2 - Automatic pagination validation and unknown parameter rejection
 * Automatically converts z.date() schemas to OpenAPI-compatible string datetime
 * Automatically validates pagination parameters and rejects unknown query params
 */
export const createListRoute = (
    options: CreateOpenApiRouteInterface & {
        requestQuery?: Record<string, z.ZodTypeAny>; // Now optional - pagination is auto-added
        allowedQueryParams?: string[]; // Whitelist of additional allowed params
        /** Public listings drop rows that fail the response schema instead of answering 500 (HOS-2177). */
        invalidItems?: 'throw' | 'drop';
    }
) => {
    assertListRowSchema(options.responseSchema);

    const app = createRouter();

    // Apply route-specific middlewares
    applyRouteMiddlewares({
        app,
        method: options.method,
        options: options.options,
        routePath: options.path
    });

    // Auto-merge pagination with custom query params
    const finalQuery = {
        ...PaginationQuerySchema.shape,
        ...(options.requestQuery || {})
    };

    // Calculate all allowed query parameter names
    const allowedParams = [
        ...Object.keys(PaginationQuerySchema.shape),
        ...Object.keys(options.requestQuery || {}),
        ...(options.allowedQueryParams || [])
    ];

    const route = createRoute({
        method: options.method,
        path: options.path,
        summary: options.summary,
        description: options.description,
        tags: options.tags,
        request: {
            params: options.requestParams ? createParamsRequest(options.requestParams) : undefined,
            query: createQueryRequest(finalQuery)
        },
        // Apply OpenAPI conversion to response schemas
        responses: ResponseFactory.createListResponses(createOpenAPISchema(options.responseSchema))
    });

    app.openapi(route, async (ctx) => {
        try {
            const rejection = unknownQueryResponse({ ctx, allowed: allowedParams });
            if (rejection) return rejection;

            // ✅ Use proper validation for query parameters (they get transformed by Zod)
            const params = ctx.req.param() || {};
            // biome-ignore lint/suspicious/noExplicitAny: Hono ctx.req.valid() type narrowing not available in generic context
            const query = (ctx.req as any).valid('query');

            const result = await options.handler(ctx, params, {}, query);

            // ✅ Better type checking for result structure
            if (!result || typeof result !== 'object') {
                throw new Error('Handler must return a valid paginated result object');
            }

            const typedResult = result as PaginatedResult;

            if (!typedResult.items || !typedResult.pagination) {
                throw new Error('Paginated result must have items and pagination properties');
            }

            return createPaginatedResponse(
                typedResult.items,
                typedResult.pagination,
                ctx,
                200,
                options.responseSchema,
                { invalidItems: options.invalidItems }
            );
        } catch (error) {
            return handleRouteError(error, ctx);
        }
    });

    return app;
};
export type { ListingAccessConfig } from '../types/authorization';
export type {
    AdminListRouteOptions,
    AdminRouteOptions,
    ProtectedListRouteOptions,
    ProtectedRouteOptions,
    ProtectedStreamingRouteOptions,
    PublicListRouteOptions,
    PublicRouteOptions,
    StreamHandlerContext,
    StreamHandlerResult,
    // Streaming SSE types
    StreamingRouteOptions,
    StreamTextChunk
} from './route-factory-tiered';
// Three-Tier Authorization Route Factories (re-exported from route-factory-tiered.ts)
export {
    createAdminListRoute,
    createAdminRoute,
    createProtectedListRoute,
    createProtectedRoute,
    createProtectedStreamingRoute,
    createPublicListRoute,
    createPublicRoute,
    // Streaming SSE factories
    createStreamingRoute
} from './route-factory-tiered';
