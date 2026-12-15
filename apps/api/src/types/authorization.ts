/**
 * Authorization types for route-level access control
 * Defines the three-tier authorization system: public, protected, admin
 */

import type { PermissionEnum } from '@repo/schemas';
import type {
    EmailUnverifiedAllowedOperation,
    ListingOperation,
    ListingVertical
} from '@repo/verticals';
import type { Context } from 'hono';
import type { ZodTypeAny } from 'zod';

/**
 * Authorization levels for API routes
 * - public: No authentication required (guests allowed)
 * - protected: Authentication required (no guests)
 * - admin: Admin-level permissions required
 */
export type AuthorizationLevel = 'public' | 'protected' | 'admin';

/** Declares the listing operation resolved after request shape validation. */
export type ListingAccessConfig = {
    /** Refuse foreign listings even if the actor holds an administrative action. */
    readonly ownerOnly?: boolean;
    /** Resource vertical; the loaded row provides the immutable listing facts. */
    vertical: ListingVertical;
    /** Operation used to select coverage and capability steps. */
    operation: ListingOperation;
    /** Validated route parameter naming the listing; defaults to `id`, absent for CREATE. */
    idParam?: string;
    /**
     * The NUCLEO/08 §3 action a foreign actor executes on this route; defaults
     * to ACC_15 (edit foreign content). ACC_23 purges at the owner's request and
     * is evaluated on the owner (V5.md §3.2 rule 3). ACC_27 changes the business
     * lines of somebody else's listing, on its own dedicated route. Step 3 reads
     * this single value both for the permission check and for the resolver's
     * action.
     */
    administrativeAction?: 'ACC_15' | 'ACC_23' | 'ACC_27';
    /**
     * CREATE only (ACC:15, H12): the name of the validated body field that names
     * the owner the listing is created for (e.g. `'ownerId'`). When the body
     * names somebody other than the actor, the create is action 15: step 3
     * demands its permission and steps 5 to 7 run on that owner, who must exist
     * (404 otherwise). Absent, or naming the actor, the create runs as today.
     */
    createSubjectFromBody?: string;
    /**
     * CREATE with `createSubjectFromBody` only: the permission an OWN create
     * (no owner in the body, or the actor) still demands. The route gate is an
     * OR of this permission and action 15's, so the middleware re-checks it for
     * the own path; the foreign path is decided by step 3 alone.
     */
    ownCreatePermission?: PermissionEnum;
    /** Explicit capability for operations whose key is supplied by the caller. */
    step6Key?: string;
    /**
     * Catalog capability keys the route demands beyond the operation key,
     * evaluated at step 6 on the subject. A function receives the
     * already-validated body so keys can depend on payload content
     * (e.g. dish photos or experience translations).
     */
    capabilities?:
        | readonly string[]
        | ((args: { readonly body: Record<string, unknown> | undefined }) => readonly string[]);
    /**
     * Requested limit, evaluated against the subject read from the listing row.
     * `body` is the validated request body. Returning `undefined` means this call
     * requests no limit (e.g. pausing or deleting what an owner already holds), so
     * step 7 does not run.
     */
    limit?: (args: {
        ctx: Context;
        listingId: string;
        subjectId: string;
        body?: Record<string, unknown>;
    }) => Promise<{ key: string; requested: number } | undefined>;
};

/**
 * Configuration for route authorization
 */
export interface AuthorizationConfig {
    /** The required authorization level for the route */
    level: AuthorizationLevel;
    /** Closed-list operation permitted before email verification. */
    emailUnverifiedOperation?: EmailUnverifiedAllowedOperation;
    /** Additional specific permissions required (for admin level or specific checks) */
    requiredPermissions?: PermissionEnum[];
    /**
     * OR-groups of permissions, ANDed together (HOS-1077).
     *
     * Each inner array is satisfied when the actor holds AT LEAST ONE of its
     * members; the gate passes when EVERY group is satisfied. Composes with
     * `requiredPermissions`, which stays a plain AND list.
     *
     * ```ts
     * // "venue.editAll OR experience.editAll" for a shared operation
     * anyOfPermissions: [[VENUE_EDIT_ALL, EXPERIENCE_EDIT_ALL]]
     *
     * // "(venue.editAll OR experience.editAll) AND
     * //  (venue.moderateReview OR experience.moderateReview)"
     * anyOfPermissions: [
     *     [VENUE_EDIT_ALL, EXPERIENCE_EDIT_ALL],
     *     [VENUE_MODERATE_REVIEW, EXPERIENCE_MODERATE_REVIEW]
     * ]
     * ```
     *
     * ## Why this exists
     *
     * `requiredPermissions` is `hasAllPermissions` — strictly AND — so a route
     * that must accept either vertical's permission could not be
     * expressed at the factory at all. The workaround already in the codebase is
     * to drop the route-level gate and re-implement the OR by hand inside the
     * handler, which moves the declaration out of the place reviewers read it
     * and off the OpenAPI description. Nesting is the smallest addition that
     * keeps the gate declarative.
     *
     * An empty group is unsatisfiable, so empty groups are ignored rather than
     * failing closed on a config typo — the same forgiving treatment
     * `requiredPermissions: []` already gets.
     */
    anyOfPermissions?: readonly (readonly PermissionEnum[])[];
    /** Custom error message for unauthorized access */
    unauthorizedMessage?: string;
    /** Custom error message for forbidden access */
    forbiddenMessage?: string;
}

/**
 * Entity types that support ownership verification
 */
export type OwnableEntityType =
    | 'accommodation'
    | 'destination'
    | 'event'
    | 'post'
    | 'attraction'
    | 'eventLocation'
    | 'eventOrganizer'
    | 'user';

/**
 * Fields that can represent ownership of an entity.
 *
 * `authorId` is the ownership field for editorial content (posts, events):
 * authorship, not creation, is what the permission model scopes on (HOS-374
 * OQ-4). An admin creating content on someone's behalf sets `createdById` to
 * themselves, which is precisely why the two cannot be conflated.
 */
export type OwnershipField = 'ownerId' | 'createdById' | 'userId' | 'authorId';

/**
 * Configuration for ownership verification middleware
 */
export interface OwnershipConfig {
    /** The type of entity being accessed */
    entityType: OwnableEntityType;
    /** Fields to check for ownership (checked in order, first match wins) */
    ownershipFields: OwnershipField[];
    /** The parameter name containing the entity ID (defaults to 'id') */
    paramIdField?: string;
    /**
     * Schema the raw path parameter must satisfy BEFORE the entity fetcher runs.
     *
     * The route already declares this shape in `requestParams`, but that
     * validation belongs to the route handler and the factory installs ownership
     * as a *middleware* — i.e. ahead of it. So without this field the fetcher
     * receives whatever the URL carried and hands it to Postgres, where a failed
     * `uuid` cast surfaced as a 500 on 19 protected routes (H-68).
     *
     * `createProtectedRoute` injects the route's own declaration automatically;
     * set it by hand only when calling the middleware outside the factory.
     *
     * Defaults to a UUID check — fail-closed, because every ownable entity in
     * this repo is keyed by UUID and an unvalidated id is exactly the hole this
     * closes.
     */
    idSchema?: ZodTypeAny;
    /** Permission that allows bypassing ownership check (e.g., UPDATE_ANY) */
    bypassPermission?: PermissionEnum;
    /** Whether to allow access if entity is not found (defaults to false) */
    allowNotFound?: boolean;
}

/**
 * Context extensions set by authorization middleware
 */
export interface AuthorizationContext {
    /** The resolved entity (if ownership middleware ran) */
    entity?: Record<string, unknown>;
    /** Whether the current actor is the owner of the entity */
    isOwner?: boolean;
    /** The authorization level of the current route */
    authorizationLevel?: AuthorizationLevel;
}

/**
 * Default authorization configurations for common use cases
 */
export const DEFAULT_AUTH_CONFIGS = {
    /** Public route - no authentication */
    public: {
        level: 'public' as AuthorizationLevel
    },
    /** Protected route - authentication required */
    protected: {
        level: 'protected' as AuthorizationLevel,
        unauthorizedMessage: 'Authentication required'
    },
    /** Admin route - admin permissions required */
    admin: {
        level: 'admin' as AuthorizationLevel,
        forbiddenMessage: 'Admin access required'
    }
} as const;

/**
 * Default ownership configurations for common entities
 */
export const DEFAULT_OWNERSHIP_CONFIGS: Record<OwnableEntityType, Partial<OwnershipConfig>> = {
    accommodation: {
        entityType: 'accommodation',
        ownershipFields: ['ownerId', 'createdById'],
        paramIdField: 'id'
    },
    destination: {
        entityType: 'destination',
        ownershipFields: ['createdById'],
        paramIdField: 'id'
    },
    event: {
        entityType: 'event',
        ownershipFields: ['createdById'],
        paramIdField: 'id'
    },
    post: {
        entityType: 'post',
        ownershipFields: ['createdById'],
        paramIdField: 'id'
    },
    attraction: {
        entityType: 'attraction',
        ownershipFields: ['createdById'],
        paramIdField: 'id'
    },
    eventLocation: {
        entityType: 'eventLocation',
        ownershipFields: ['createdById'],
        paramIdField: 'id'
    },
    eventOrganizer: {
        entityType: 'eventOrganizer',
        ownershipFields: ['createdById'],
        paramIdField: 'id'
    },
    user: {
        entityType: 'user',
        ownershipFields: ['userId'],
        paramIdField: 'id'
    }
} as const;
