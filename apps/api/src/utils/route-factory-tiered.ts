/**
 * Three-tier authorization route factories (Public, Protected, Admin).
 * Extracted from route-factory.ts to keep each file under 500 lines.
 * All symbols are re-exported from route-factory.ts so importers are unaffected.
 */

import type { BusinessLine, PermissionEnum } from '@repo/schemas';
import { LISTING_SECTIONS } from '@repo/schemas';
import type { EmailUnverifiedAllowedOperation } from '@repo/verticals';
import type { MiddlewareHandler } from 'hono';
import { type ActAsClass, describeActAs } from '../middlewares/act-as-class';
import {
    type AdminMutationAuditDeclaration,
    adminMutationAudit
} from '../middlewares/admin-mutation-audit';
import {
    adminAuthMiddleware,
    protectedAuthMiddleware,
    publicAuthMiddleware
} from '../middlewares/authorization';
import { enforceListingAccess, recordForeignContentEdits } from '../middlewares/listing-access';
import { ownershipMiddleware } from '../middlewares/ownership';
import { describeListingAccessOnGate } from '../middlewares/route-gate-descriptor';
import type { ListingAccessConfig, OwnershipConfig } from '../types/authorization';
import { assertConcretePublicSchema } from './response-helpers';
import type { CreateOpenApiRouteInterface } from './route-factory';
import { createCRUDRoute, createListRoute } from './route-factory';
import type { z } from './zod';

type SectionDeclaration = { readonly id: string; readonly intent: 'read' | 'write' | 'delete' };
type ListingAccessWithSections = ListingAccessConfig & {
    readonly listingSection?:
        | SectionDeclaration
        | ((args: {
              readonly body: Record<string, unknown> | undefined;
          }) => readonly SectionDeclaration[]);
    readonly sectionTraits?:
        | readonly string[]
        | ((args: {
              readonly body: Record<string, unknown> | undefined;
              readonly listingId: string;
          }) => readonly string[] | Promise<readonly string[]>);
    readonly businessLinesFromBody?: (args: {
        readonly body: Record<string, unknown> | undefined;
    }) => readonly BusinessLine[];
};

function assertListingSectionDeclarations(args: {
    readonly listingAccess?: ListingAccessWithSections;
}): void {
    const config = args.listingAccess;
    if (!config) return;
    let requested =
        typeof config.listingSection === 'function'
            ? []
            : config.listingSection
              ? [config.listingSection]
              : [];
    if (typeof config.listingSection === 'function') {
        try {
            requested = [...config.listingSection({ body: undefined })];
        } catch (error) {
            throw new Error(
                `Cannot validate dynamic listingSection for ${config.vertical} at route construction`,
                { cause: error }
            );
        }
    }
    const sections: readonly {
        readonly id: string;
        readonly traits?: readonly { readonly id: string }[];
    }[] = LISTING_SECTIONS[config.vertical];
    for (const declaration of requested) {
        const section = sections.find(({ id }) => id === declaration.id);
        if (!section)
            throw new Error(
                `Unknown listing section "${declaration.id}" for vertical "${config.vertical}"`
            );
    }
    let declaredTraits =
        typeof config.sectionTraits === 'function' ? [] : (config.sectionTraits ?? []);
    if (typeof config.sectionTraits === 'function') {
        try {
            const resolved = config.sectionTraits({ body: undefined, listingId: '' });
            if ('then' in resolved) {
                // Request-time async/listing-aware traits cannot be validated synchronously.
                // Their resolver must keep the existing body===undefined path side-effect free.
                void resolved.catch(() => undefined);
                declaredTraits = [];
            } else {
                declaredTraits = [...resolved];
            }
        } catch (error) {
            throw new Error(
                `Cannot validate dynamic sectionTraits for ${config.vertical} at route construction`,
                { cause: error }
            );
        }
    }
    if (
        declaredTraits.length &&
        !sections.some((section) =>
            declaredTraits.every((trait) => section.traits?.some(({ id }) => id === trait))
        )
    )
        throw new Error(`Unknown listing section trait for vertical "${config.vertical}"`);
}

// ============================================================================
// Three-Tier Authorization Route Factories
// ============================================================================

/**
 * Interface for public route options
 */
export interface PublicRouteOptions extends CreateOpenApiRouteInterface {
    /** What an operator inside the customer's account may do here (HOS-354). Writes must declare it. */
    actAs?: ActAsClass;
    /** Override default tags to include "Public" prefix */
    publicTag?: boolean;
}

/**
 * Interface for protected route options
 */
export interface ProtectedRouteOptions extends CreateOpenApiRouteInterface {
    /** Listing access decision after the validated request shape. */
    listingAccess?: ListingAccessWithSections;
    /** What an operator inside the customer's account may do here (HOS-354). Writes must declare it. */
    actAs?: ActAsClass;
    /** Closed-list operation permitted before email verification. */
    emailUnverifiedOperation?: EmailUnverifiedAllowedOperation;
    /** Required permissions for this route */
    requiredPermissions?: PermissionEnum[];
    /**
     * OR-groups of permissions, ANDed together (HOS-1077).
     *
     * Each inner array passes when the actor holds ANY of its members. Use it
     * when a route must accept either of two permissions — `requiredPermissions`
     * is strictly AND and cannot express that. See `AuthorizationConfig`.
     */
    anyOfPermissions?: readonly (readonly PermissionEnum[])[];
    /** Ownership configuration for resource access */
    ownership?: OwnershipConfig;
    /** Override default tags to include "Protected" prefix */
    protectedTag?: boolean;
}

/**
 * Interface for admin route options
 */
export interface AdminRouteOptions extends CreateOpenApiRouteInterface {
    /** Listing access decision after the validated request shape. */
    listingAccess?: ListingAccessWithSections;
    /** Required admin permissions for this route */
    requiredPermissions?: PermissionEnum[];
    /**
     * OR-groups of permissions, ANDed together (HOS-1077).
     *
     * Each inner array passes when the actor holds ANY of its members. Use it
     * when a route must accept either of two permissions — `requiredPermissions`
     * is strictly AND and cannot express that. See `AuthorizationConfig`.
     */
    anyOfPermissions?: readonly (readonly PermissionEnum[])[];
    /**
     * How the audit register names this change, when its method and path say it wrong
     * (HOS-3792), and the columns it can change, when the body does not say it (HOS-4166).
     */
    audit?: AdminMutationAuditDeclaration;
    /** Override default tags to include "Admin" prefix */
    adminTag?: boolean;
}

/**
 * Creates a public route (no authentication required)
 * Routes created with this factory allow both guests and authenticated users
 *
 * @example
 * export const listAccommodationsRoute = createPublicRoute({
 *   method: 'get',
 *   path: '/',
 *   summary: 'List accommodations',
 *   description: 'Returns a paginated list of accommodations',
 *   tags: ['Accommodations'],
 *   responseSchema: AccommodationSchema,
 *   handler: async (ctx, params, body, query) => {
 *     const service = new AccommodationService({ logger: apiLogger });
 *     return service.list(getActorFromContext(ctx), query);
 *   }
 * });
 */
export const createPublicRoute = (options: PublicRouteOptions) => {
    const { publicTag = true, actAs, ...routeOptions } = options;

    // SPEC-210 PR5 (T-004): fail at boot if the public responseSchema is a
    // permissive/passthrough schema that would leak internal fields. Runs once
    // per route at construction time, never on the request hot path.
    assertConcretePublicSchema(options.responseSchema);

    // Add Public tag prefix if enabled
    const tags = publicTag
        ? options.tags.map((tag) => (tag.startsWith('Public') ? tag : `Public - ${tag}`))
        : options.tags;

    return createCRUDRoute({
        ...routeOptions,
        tags,
        options: {
            ...routeOptions.options,
            skipAuth: true,
            middlewares: [
                describeActAs({ handler: publicAuthMiddleware(), actAs }),
                ...(routeOptions.options?.middlewares || [])
            ]
        }
    });
};

/**
 * Creates a protected route (authentication required)
 * Routes created with this factory require the user to be authenticated (no guests)
 * Optionally enforces ownership for resource-specific operations
 *
 * @example
 * export const updateAccommodationRoute = createProtectedRoute({
 *   method: 'put',
 *   path: '/{id}',
 *   summary: 'Update accommodation',
 *   description: 'Updates an accommodation',
 *   tags: ['Accommodations'],
 *   requestParams: { id: z.string().uuid() },
 *   requestBody: AccommodationUpdateSchema,
 *   responseSchema: AccommodationSchema,
 *   ownership: {
 *     entityType: 'accommodation',
 *     ownershipFields: ['ownerId', 'createdById'],
 *     bypassPermission: PermissionEnum.ACCOMMODATION_UPDATE_ANY
 *   },
 *   handler: async (ctx, params, body) => {
 *     const service = new AccommodationService({ logger: apiLogger });
 *     return service.update(getActorFromContext(ctx), params.id, body);
 *   }
 * });
 */
export const createProtectedRoute = (options: ProtectedRouteOptions) => {
    const {
        protectedTag = true,
        requiredPermissions,
        anyOfPermissions,
        emailUnverifiedOperation,
        actAs,
        ownership,
        listingAccess,
        ...routeOptions
    } = options;

    assertListingSectionDeclarations({ listingAccess });

    if (
        listingAccess &&
        listingAccess.operation !== 'CREATE' &&
        !options.requestParams?.[listingAccess.idParam ?? 'id']
    ) {
        throw new Error(
            `Route ${options.method.toUpperCase()} ${options.path} declares listingAccess on "${listingAccess.idParam ?? 'id'}" but no matching requestParams schema.`
        );
    }

    // Add Protected tag prefix if enabled
    const tags = protectedTag
        ? options.tags.map((tag) => (tag.startsWith('Protected') ? tag : `Protected - ${tag}`))
        : options.tags;

    // Build middleware chain
    const middlewares: MiddlewareHandler[] = [
        describeListingAccessOnGate({
            gate: describeActAs({
                handler: protectedAuthMiddleware(
                    requiredPermissions,
                    anyOfPermissions,
                    emailUnverifiedOperation
                ),
                actAs
            }),
            listingAccess
        }),
        ...(routeOptions.options?.middlewares || [])
    ];

    // Add ownership middleware if configured.
    //
    // The ownership check runs as a MIDDLEWARE, which puts it ahead of the
    // route's own `requestParams` validation — so the id it reads is whatever
    // the URL carried. Handing the route's declared schema down closes that
    // gap at the single place every ownership route passes through, instead of
    // 19 times by hand (H-68).
    if (ownership) {
        const paramIdField = ownership.paramIdField ?? 'id';
        const declaredIdSchema = options.requestParams?.[paramIdField];

        // Fail at boot, not per request: a route that guards ownership on a
        // parameter it never declared has no shape to validate against, and
        // would fall back to the UUID default silently. Better to refuse to
        // start than to let the next such route inherit the original hole.
        if (!declaredIdSchema) {
            throw new Error(
                `Route ${options.method.toUpperCase()} ${options.path} declares ownership on ` +
                    `"${paramIdField}" but no matching requestParams schema. Declare ` +
                    `requestParams: { ${paramIdField}: <schema> } so the id is validated ` +
                    'before the entity fetcher runs (H-68).'
            );
        }

        middlewares.push(ownershipMiddleware({ ...ownership, idSchema: declaredIdSchema }));
    }

    return createCRUDRoute({
        ...routeOptions,
        tags,
        handler: listingAccess
            ? async (ctx, params, body, query) => {
                  await enforceListingAccess({
                      ctx,
                      params,
                      config: listingAccess,
                      tier: 'protected',
                      body
                  });
                  return recordForeignContentEdits({
                      ctx,
                      run: async () => routeOptions.handler(ctx, params, body, query)
                  });
              }
            : routeOptions.handler,
        options: {
            ...routeOptions.options,
            skipAuth: false,
            middlewares
        }
    });
};

/**
 * Creates an admin route (admin permissions required)
 * Routes created with this factory require admin-level access
 *
 * @example
 * export const hardDeleteAccommodationRoute = createAdminRoute({
 *   method: 'delete',
 *   path: '/{id}/hard',
 *   summary: 'Hard delete accommodation',
 *   description: 'Permanently deletes an accommodation',
 *   tags: ['Accommodations'],
 *   requestParams: { id: z.string().uuid() },
 *   responseSchema: z.null(),
 *   requiredPermissions: [PermissionEnum.ACCOMMODATION_HARD_DELETE],
 *   handler: async (ctx, params) => {
 *     const service = new AccommodationService({ logger: apiLogger });
 *     return service.hardDelete(getActorFromContext(ctx), params.id);
 *   }
 * });
 */
export const createAdminRoute = (options: AdminRouteOptions) => {
    const {
        adminTag = true,
        requiredPermissions,
        anyOfPermissions,
        listingAccess,
        audit,
        ...routeOptions
    } = options;

    assertListingSectionDeclarations({ listingAccess });

    if (
        listingAccess &&
        listingAccess.operation !== 'CREATE' &&
        !options.requestParams?.[listingAccess.idParam ?? 'id']
    ) {
        throw new Error(
            `Route ${options.method.toUpperCase()} ${options.path} declares listingAccess on "${listingAccess.idParam ?? 'id'}" but no matching requestParams schema.`
        );
    }

    // Add Admin tag prefix if enabled
    const tags = adminTag
        ? options.tags.map((tag) => (tag.startsWith('Admin') ? tag : `Admin - ${tag}`))
        : options.tags;

    return createCRUDRoute({
        ...routeOptions,
        tags,
        handler: listingAccess
            ? async (ctx, params, body, query) => {
                  await enforceListingAccess({
                      ctx,
                      params,
                      config: listingAccess,
                      tier: 'admin',
                      body
                  });
                  return routeOptions.handler(ctx, params, body, query);
              }
            : routeOptions.handler,
        options: {
            ...routeOptions.options,
            skipAuth: false,
            middlewares: [
                describeListingAccessOnGate({
                    gate: adminAuthMiddleware(requiredPermissions, anyOfPermissions),
                    listingAccess
                }),
                // Right after the gate: a refused request is not a change (HOS-3792).
                ...(options.method === 'get'
                    ? []
                    : [adminMutationAudit({ audit, requestBody: options.requestBody })]),
                ...(routeOptions.options?.middlewares || [])
            ]
        }
    });
};

// ============================================================================
// Three-Tier Authorization List Route Factories
// ============================================================================

/**
 * Interface for public list route options
 */
export interface PublicListRouteOptions extends CreateOpenApiRouteInterface {
    requestQuery?: Record<string, z.ZodTypeAny>;
    allowedQueryParams?: string[];
    publicTag?: boolean;
}

/**
 * Interface for protected list route options
 */
export interface ProtectedListRouteOptions extends CreateOpenApiRouteInterface {
    requestQuery?: Record<string, z.ZodTypeAny>;
    allowedQueryParams?: string[];
    requiredPermissions?: PermissionEnum[];
    /** What an operator inside the customer's account may do here (HOS-354). Writes must declare it. */
    actAs?: ActAsClass;
    /** Closed-list operation permitted before email verification. */
    emailUnverifiedOperation?: EmailUnverifiedAllowedOperation;
    /**
     * OR-groups of permissions, ANDed together (HOS-1077).
     *
     * Each inner array passes when the actor holds ANY of its members. Use it
     * when a route must accept either of two permissions — `requiredPermissions`
     * is strictly AND and cannot express that. See `AuthorizationConfig`.
     */
    anyOfPermissions?: readonly (readonly PermissionEnum[])[];
    protectedTag?: boolean;
}

/**
 * Interface for admin list route options
 */
export interface AdminListRouteOptions extends CreateOpenApiRouteInterface {
    requestQuery?: Record<string, z.ZodTypeAny>;
    allowedQueryParams?: string[];
    requiredPermissions?: PermissionEnum[];
    /**
     * OR-groups of permissions, ANDed together (HOS-1077).
     *
     * Each inner array passes when the actor holds ANY of its members. Use it
     * when a route must accept either of two permissions — `requiredPermissions`
     * is strictly AND and cannot express that. See `AuthorizationConfig`.
     */
    anyOfPermissions?: readonly (readonly PermissionEnum[])[];
    adminTag?: boolean;
}

/**
 * Creates a public list route with pagination (no authentication required)
 *
 * @example
 * export const listAccommodationsRoute = createPublicListRoute({
 *   method: 'get',
 *   path: '/',
 *   summary: 'List accommodations',
 *   description: 'Returns a paginated list of public accommodations',
 *   tags: ['Accommodations'],
 *   requestQuery: AccommodationSearchSchema.shape,
 *   responseSchema: AccommodationSchema,
 *   handler: async (ctx, params, body, query) => {
 *     const service = new AccommodationService({ logger: apiLogger });
 *     const result = await service.list(getActorFromContext(ctx), query);
 *     return { items: result.data.items, pagination: result.data.pagination };
 *   }
 * });
 */
export const createPublicListRoute = (options: PublicListRouteOptions) => {
    const { publicTag = true, ...routeOptions } = options;

    // SPEC-210 PR5 (T-004): fail at boot if the public responseSchema is a
    // permissive/passthrough schema that would leak internal fields. Runs once
    // per route at construction time, never on the request hot path.
    assertConcretePublicSchema(options.responseSchema);

    // Add Public tag prefix if enabled
    const tags = publicTag
        ? options.tags.map((tag) => (tag.startsWith('Public') ? tag : `Public - ${tag}`))
        : options.tags;

    return createListRoute({
        ...routeOptions,
        tags,
        // HOS-2177: one row failing the schema must not 500 the whole public listing.
        invalidItems: 'drop',
        options: {
            ...routeOptions.options,
            skipAuth: true,
            middlewares: [publicAuthMiddleware(), ...(routeOptions.options?.middlewares || [])]
        }
    });
};

/**
 * Creates a protected list route with pagination (authentication required)
 *
 * @example
 * export const listMyAccommodationsRoute = createProtectedListRoute({
 *   method: 'get',
 *   path: '/my',
 *   summary: 'List my accommodations',
 *   description: 'Returns a paginated list of accommodations owned by the current user',
 *   tags: ['Accommodations'],
 *   responseSchema: AccommodationSchema,
 *   handler: async (ctx, params, body, query) => {
 *     const actor = getActorFromContext(ctx);
 *     const service = new AccommodationService({ logger: apiLogger });
 *     const result = await service.listByOwner(actor, actor.id, query);
 *     return { items: result.data.items, pagination: result.data.pagination };
 *   }
 * });
 */
export const createProtectedListRoute = (options: ProtectedListRouteOptions) => {
    const {
        protectedTag = true,
        requiredPermissions,
        anyOfPermissions,
        emailUnverifiedOperation,
        actAs,
        ...routeOptions
    } = options;

    // Add Protected tag prefix if enabled
    const tags = protectedTag
        ? options.tags.map((tag) => (tag.startsWith('Protected') ? tag : `Protected - ${tag}`))
        : options.tags;

    return createListRoute({
        ...routeOptions,
        tags,
        options: {
            ...routeOptions.options,
            skipAuth: false,
            middlewares: [
                describeActAs({
                    handler: protectedAuthMiddleware(
                        requiredPermissions,
                        anyOfPermissions,
                        emailUnverifiedOperation
                    ),
                    actAs
                }),
                ...(routeOptions.options?.middlewares || [])
            ]
        }
    });
};

/**
 * Creates an admin list route with pagination (admin permissions required)
 * Admin list routes typically include deleted/hidden items
 *
 * @example
 * export const listAllAccommodationsRoute = createAdminListRoute({
 *   method: 'get',
 *   path: '/',
 *   summary: 'List all accommodations (admin)',
 *   description: 'Returns a paginated list of all accommodations including deleted ones',
 *   tags: ['Accommodations'],
 *   requestQuery: { includeDeleted: z.boolean().optional() },
 *   responseSchema: AccommodationAdminSchema,
 *   handler: async (ctx, params, body, query) => {
 *     const service = new AccommodationService({ logger: apiLogger });
 *     const result = await service.listAll(getActorFromContext(ctx), query);
 *     return { items: result.data.items, pagination: result.data.pagination };
 *   }
 * });
 */
export const createAdminListRoute = (options: AdminListRouteOptions) => {
    const { adminTag = true, requiredPermissions, anyOfPermissions, ...routeOptions } = options;

    // Add Admin tag prefix if enabled
    const tags = adminTag
        ? options.tags.map((tag) => (tag.startsWith('Admin') ? tag : `Admin - ${tag}`))
        : options.tags;

    return createListRoute({
        ...routeOptions,
        tags,
        options: {
            ...routeOptions.options,
            skipAuth: false,
            middlewares: [
                adminAuthMiddleware(requiredPermissions, anyOfPermissions),
                ...(routeOptions.options?.middlewares || [])
            ]
        }
    });
};

// ============================================================================
// Streaming Route Factory (SSE) — re-exported here for discoverability
// ============================================================================

export type {
    ProtectedStreamingRouteOptions,
    StreamHandlerContext,
    StreamHandlerResult,
    StreamingRouteOptions,
    StreamTextChunk
} from './streaming-route-factory';
export {
    createProtectedStreamingRoute,
    createStreamingRoute
} from './streaming-route-factory';
