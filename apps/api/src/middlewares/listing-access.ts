import { UserModel } from '@repo/db';
import type { BusinessLine } from '@repo/schemas';
import { NO_PLANS_AVAILABLE_MESSAGE, ServiceErrorCode } from '@repo/schemas';
import {
    type Actor,
    isSystemActor,
    runWithAdministrativeAuthorization,
    runWithForeignEditRecord,
    ServiceError
} from '@repo/service-core';
import {
    isAdministrativeActionPermitted,
    OPERATION_STEP6_KEY,
    resolveListingAccess,
    resolveListingSectionPresence
} from '@repo/verticals';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { setRequestContextActionReason } from '../lib/request-context';
import { resolveSubscribeDestinationForUser } from '../services/listing-publication/subscribe-destination.service';
import type { ListingAccessConfig } from '../types/authorization';
import { getActorFromContext, isGuestActor } from '../utils/actor';
import { getListingAccessPorts, type ListingAccessPorts } from '../utils/listing-access/ports';
import { apiLogger } from '../utils/logger';
import { incrementDomainCounter } from './metrics';

/** Whether `key` is one of the step-6 capabilities that admit publishing in `vertical`. */
function isPublishCapabilityKey({
    vertical,
    key
}: {
    readonly vertical: ListingAccessConfig['vertical'];
    readonly key: string;
}): boolean {
    const requirement = OPERATION_STEP6_KEY.PUBLISH;
    switch (requirement.kind) {
        case 'ANY_OF_VERTICAL':
            return requirement.keys[vertical].includes(key);
        case 'VERTICAL_KEY':
            return requirement.keys[vertical] === key;
        case 'KEY':
            return requirement.key === key;
        case 'NONE':
        case 'CALLER_KEY':
            return false;
    }
}

/** Header carrying the "why" of an administrative action (ACC:15, H6). */
export const ACTION_REASON_HEADER = 'x-action-reason';
type ListingSectionDeclaration = {
    readonly id: string;
    readonly intent: 'read' | 'write' | 'delete';
};
/** A route's listing-access declaration, sections and body-derived traits included. */
export type ListingAccessWithSections = ListingAccessConfig & {
    readonly listingSection?:
        | ListingSectionDeclaration
        | ((args: {
              readonly body: Record<string, unknown> | undefined;
          }) => readonly ListingSectionDeclaration[]);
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

/** Upper bound of a decoded action reason, the same as action 23's body reason. */
const ACTION_REASON_MAX_LENGTH = 2000;

/**
 * Reads the optional `x-action-reason` header: UTF-8 percent-encoded, 1..2000
 * characters after `decodeURIComponent` and `trim`. Absent → `null`.
 *
 * @throws {ServiceError} VALIDATION_ERROR when present but malformed, blank or too long.
 */
function readActionReasonHeader({ ctx }: { readonly ctx: Context }): string | null {
    const raw = ctx.req.header(ACTION_REASON_HEADER);
    if (raw === undefined) return null;
    let decoded: string;
    try {
        decoded = decodeURIComponent(raw).trim();
    } catch {
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, 'Malformed action reason');
    }
    if (decoded.length === 0 || decoded.length > ACTION_REASON_MAX_LENGTH)
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, 'Invalid action reason');
    return decoded;
}

/**
 * The owner named by the body of a CREATE route that admits action 15 (H12),
 * or `null` when the route does not declare `createSubjectFromBody`, the field
 * is absent, or it names the actor (an own create runs as today).
 */
function readForeignCreateSubject(args: {
    readonly config: ListingAccessConfig;
    readonly body?: Record<string, unknown>;
    readonly actorId: string | null;
}): string | null {
    const { config, body, actorId } = args;
    if (config.operation !== 'CREATE' || !config.createSubjectFromBody) return null;
    const value = body?.[config.createSubjectFromBody];
    if (typeof value !== 'string' || value.length === 0 || value === actorId) return null;
    return value;
}

/**
 * Runs ONE content call of a route under the administrative authorization its
 * listing-access chain granted (ACC:15, HOS-1493; ACC:27, HOS-1875). The scope
 * opens only when step 3 ran and resolved a subject other than the actor;
 * otherwise `run` runs as is. Step 4b checks section presence and does not
 * change this subject scope. The action is the one the route declared and step 3
 * permitted: ACC_15 stays the default of a foreign edit, and only ACC_27's own
 * route declares the other value.
 *
 * Wrap only the route's own content service call — never a whole
 * handler nor several calls (coordinator decision, corrida 4).
 *
 * @param input.ctx - The request context after `enforceListingAccess`.
 * @param input.run - The single content service call.
 * @returns Whatever `run` returns.
 */
export function runListingContentCall<T>(input: {
    readonly ctx: Context;
    readonly run: () => Promise<T>;
}): Promise<T> {
    const { ctx, run } = input;
    const access = ctx.get('listingAccess');
    const actor = getActorFromContext(ctx);
    if (!access?.evaluatedSteps.includes(3) || !access.subjectId || access.subjectId === actor.id)
        return run();
    return runWithAdministrativeAuthorization({
        authorization: {
            action: access.administrativeAction ?? 'ACC_15',
            subjectId: access.subjectId
        },
        run
    });
}

/**
 * Runs a web route so that an action-15 edit of somebody else's listing leaves its event
 * (HOS-354 §6.5). Unlike {@link runListingContentCall} it opens no authorization, so it
 * may wrap the whole handler: the route behaves exactly as before and only the register
 * learns whose listing it is.
 *
 * @param input.ctx - The request context after `enforceListingAccess`.
 * @param input.run - The route's handler.
 * @returns Whatever `run` returns.
 */
export function recordForeignContentEdits<T>(input: {
    readonly ctx: Context;
    readonly run: () => Promise<T>;
}): Promise<T> {
    const access = input.ctx.get('listingAccess');
    if (
        access?.administrativeAction !== 'ACC_15' ||
        !access.subjectId ||
        access.subjectId === getActorFromContext(input.ctx).id
    )
        return input.run();
    return runWithForeignEditRecord({ subjectId: access.subjectId, run: input.run });
}

/** The verdict of {@link resolveListingAccess}, as this module consumes it. */
export type ListingAccessVerdict = Awaited<ReturnType<typeof resolveListingAccess>>;

/** Arguments for {@link decideListingAccess}. RO-RO. */
export interface DecideListingAccessArgs {
    /** The caller. A guest is handed to the resolver as `actorId: null`. */
    readonly actor: Actor;
    /** The listing the call targets; ignored (and may be `''`) for CREATE. */
    readonly listingId: string;
    /** The route's listing-access declaration. */
    readonly config: ListingAccessWithSections;
    /** Route tier; decides whether a foreign actor without the action's permission reaches step 3. */
    readonly tier: 'protected' | 'admin';
    /** The validated body, for body-dependent sections, traits, keys and business lines. */
    readonly body?: Record<string, unknown>;
    /**
     * Never evaluate an administrative action: a listing the actor does not own
     * is decided by step 4 alone, i.e. NOT_FOUND, even for staff holding the
     * action's permission. The owner's assistant tools (HOS-2184) pass `true`;
     * HTTP routes never do.
     */
    readonly ownerOnly?: boolean;
    /** Request context; only read by a route-declared `limit` (Hono-bound by its type). */
    readonly ctx?: Context;
}

/** The outcome of {@link decideListingAccess} when the resolver ran. */
export interface ListingAccessDecision {
    /** The resolver's verdict. */
    readonly result: ListingAccessVerdict;
    /** Listing facts read for the decision (`null` for CREATE or a missing row). */
    readonly facts: Awaited<ReturnType<ListingAccessPorts['loadFacts']>>['facts'];
    /** The administrative action evaluated at step 3, when any. */
    readonly adminAction: { readonly permitted: boolean } | undefined;
    /** The route's administrative action (`ACC_15` by default). */
    readonly action: NonNullable<ListingAccessConfig['administrativeAction']>;
    /** The user steps 5 to 7 ran on. */
    readonly subjectId: string | null;
    /** The ports the decision read through. */
    readonly ports: ListingAccessPorts;
}

/**
 * Runs the listing authorization pipeline (`resolveListingAccess`) for one
 * call, without touching a request context: loads the listing facts, resolves
 * the administrative action, sections, traits, business lines and limit, and
 * returns the verdict. {@link enforceListingAccess} is its HTTP wrapper; the
 * owner's MCP tools call it directly so an edit through the assistant is
 * authorized exactly like the route it mirrors (HOS-2184).
 *
 * @param args - Actor, listing id, route declaration, tier and body
 * @returns The decision, or `null` when an own create declares nothing to check
 * @throws {HTTPException} 404 when a foreign CREATE names an owner that does not exist
 * @throws {Error} when the declaration has a `limit` and no `ctx` was given
 */
export async function decideListingAccess(
    args: DecideListingAccessArgs
): Promise<ListingAccessDecision | null> {
    const { actor, listingId: rawListingId, config, tier, body, ownerOnly = false, ctx } = args;
    // The API guest carries a real UUID; the resolver's step 1 recognises a
    // guest only as `actorId: null` (V5.7).
    const actorId = isGuestActor(actor) ? null : actor.id;
    const listingId = config.operation === 'CREATE' ? '' : rawListingId;
    // A route that declares its administrative action (ACC_23) is that action
    // even on the actor's own listing, so step 3 refuses actor = subject
    // instead of letting the owner path run it (AC:V8a:13 edge).
    // A CREATE on behalf of another owner (H12) is action 15 too: there is no
    // listing yet, so the subject comes from the validated body.
    const createSubjectId = readForeignCreateSubject({ config, body, actorId });
    const requestedSections =
        typeof config.listingSection === 'function'
            ? config.listingSection({ body })
            : config.listingSection
              ? [config.listingSection]
              : [];
    // An own create on a route that admits action 15 runs as before the route
    // declared listing access, still demanding the route's own create permission
    // (the route gate is an OR with action 15's permission, so it is re-checked here).
    if (config.createSubjectFromBody && createSubjectId === null) {
        if (config.ownCreatePermission && !actor.permissions.includes(config.ownCreatePermission))
            throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'Forbidden');
        if (requestedSections.length === 0) return null;
    }
    // `ownerOnly` drops step 3; a route whose action IS administrative (ACC_23,
    // ACC_27) would then be decided as a plain owner call, which it is not.
    if (ownerOnly && config.administrativeAction !== undefined)
        throw new Error('ownerOnly cannot decide a route that declares an administrative action');
    // Resolved only past the own-create exit: an own create never reads the
    // ports, so building them (and the real coverage reader) is not its cost.
    const ports = getListingAccessPorts();
    const { facts, ownerId } =
        config.operation === 'CREATE'
            ? { facts: null, ownerId: null }
            : await ports.loadFacts({ vertical: config.vertical, listingId });
    const isForeign =
        createSubjectId !== null ||
        (config.operation !== 'CREATE' &&
            facts !== null &&
            (actorId !== ownerId || config.administrativeAction !== undefined));
    // One source for the route's administrative action: the same value gates
    // the permission check and is handed to the resolver (AC:V8a:8, AC:V8a:9).
    const action = config.administrativeAction ?? 'ACC_15';
    const hasActionPermission = isAdministrativeActionPermitted({
        action,
        actorPermissions: actor.permissions
    });
    const adminAction =
        isForeign && !ownerOnly
            ? hasActionPermission
                ? { action, permitted: true, isSystemActor: isSystemActor(actor) }
                : tier === 'admin'
                  ? { action, permitted: false, isSystemActor: isSystemActor(actor) }
                  : undefined
            : undefined;
    if (adminAction?.permitted && createSubjectId !== null) {
        const owner = await new UserModel().findById(createSubjectId);
        if (!owner || owner.deletedAt) throw new HTTPException(404, { message: 'Owner not found' });
    }
    const subjectId = adminAction?.permitted ? (createSubjectId ?? ownerId) : actorId;
    if (config.limit && !ctx)
        throw new Error('A listing-access limit needs the request context to be evaluated');
    // Stored-dependent callbacks must not read a foreign or missing listing before
    // the resolver has applied its ownership priority. A permitted action 15 keeps
    // the same owner-scoped reads as the owner path.
    const canEvaluateRequestCallbacks =
        config.operation === 'CREATE' ||
        (facts !== null && (!isForeign || adminAction?.permitted === true));
    const limit =
        canEvaluateRequestCallbacks && config.limit && subjectId && ctx
            ? await config.limit({ ctx, listingId, subjectId, body })
            : undefined;
    // Resolve route-level capabilities (HOS-1643): array as-is, function with body.
    const requiredKeys =
        typeof config.capabilities === 'function'
            ? config.capabilities({ body })
            : config.capabilities;
    const traits = canEvaluateRequestCallbacks
        ? typeof config.sectionTraits === 'function'
            ? await config.sectionTraits({ body, listingId })
            : (config.sectionTraits ?? [])
        : [];
    const bodyLines =
        config.businessLinesFromBody?.({ body }) ??
        (Array.isArray(body?.businessLines)
            ? body.businessLines.filter((value): value is string => typeof value === 'string')
            : undefined);
    const resultingBusinessLines =
        config.operation === 'CREATE'
            ? (bodyLines ?? [])
            : (bodyLines ?? facts?.businessLines ?? []);
    // The integrity failure is about a listing that EXISTS with an impossible
    // empty set (the DB CHECK should prevent it). A missing row has `facts ===
    // null` and belongs to the resolver's NOT_FOUND step, not here; firing this
    // branch on a missing row turned the 404 of `menuQr`/`menuQrScans` into a
    // 500 before the handler could throw.
    // Only the actor who may actually write this listing sees the integrity
    // failure. A foreign or unauthenticated caller must still get the resolver's
    // 404/401 priority, not a 500 leaked from a row it may not touch.
    if (
        config.operation !== 'CREATE' &&
        bodyLines === undefined &&
        facts !== null &&
        // An explicit empty array is the impossible persisted state. `undefined`
        // means the row object did not report the column (test doubles), not
        // that the listing has zero lines.
        facts.businessLines !== undefined &&
        facts.businessLines.length === 0 &&
        (!isForeign || adminAction?.permitted === true)
    ) {
        apiLogger.error(
            { vertical: config.vertical, id: listingId, type: body?.type ?? facts.type ?? null },
            'Listing has no business lines during section write authorization'
        );
        incrementDomainCounter('listing_empty_business_lines_total', 'failure');
        const absent = resolveListingSectionPresence({
            vertical: config.vertical,
            businessLines: [],
            requested: requestedSections.map(({ id }) => id)
        });
        if (requestedSections.some(({ id }) => absent.get(id)))
            throw new ServiceError(
                ServiceErrorCode.INTERNAL_ERROR,
                'Listing has no business lines for requested section'
            );
    }
    const sections = requestedSections.length
        ? {
              requested: requestedSections.map((section) => ({ ...section, traits })),
              resultingBusinessLines
          }
        : undefined;
    const result = await resolveListingAccess({
        actorId,
        vertical: config.vertical,
        declaredVertical: config.vertical,
        facts,
        operation: config.operation,
        adminAction,
        createSubjectId,
        step6Key: config.step6Key,
        requiredKeys,
        sections,
        limit,
        billing: ports.billing,
        // Leave `effectiveSet` failures untouched here. This middleware is shared
        // by every listing route, so mapping its failures to 503 would widen the
        // degraded-editor contract (HOS-1844 §3.12) to the whole authorization
        // chain. The 503 is scoped to the `sectionStates` maps; widening it is a
        // separate follow-up.
        effectiveSet: ports.effectiveSet,
        preTrialDraftLimits: ports.preTrialDraftLimits,
        // HOS-2669: a per-listing add-on adds capacity to its own listing only.
        listingId: config.operation === 'CREATE' ? undefined : listingId,
        listingLimitDelta: ports.listingLimitDelta
    });
    return { result, facts, adminAction, action, subjectId, ports };
}

/** Enforce a listing decision inside a validated route handler. */
export async function enforceListingAccess(args: {
    ctx: Context;
    params: Record<string, unknown>;
    config: ListingAccessWithSections;
    tier: 'protected' | 'admin';
    body?: Record<string, unknown>;
}): Promise<void> {
    const { ctx, params, config, tier, body } = args;
    const decision = await decideListingAccess({
        actor: getActorFromContext(ctx),
        listingId: config.operation === 'CREATE' ? '' : String(params[config.idParam ?? 'id']),
        config,
        tier,
        body,
        ownerOnly: config.ownerOnly,
        ctx
    });
    if (decision === null) return;
    const { result, facts, adminAction, action, subjectId, ports } = decision;
    if (result.allowed) {
        // H6: the reason is recorded only once the administrative action is permitted.
        if (adminAction?.permitted) {
            const actionReason = readActionReasonHeader({ ctx });
            if (actionReason !== null) setRequestContextActionReason({ actionReason });
        }
        // Only the two actions whose scope `runListingContentCall` opens are
        // carried; ACC_23 is a purge that never wraps a content call.
        const authorizedAction =
            adminAction?.permitted && (action === 'ACC_15' || action === 'ACC_27') ? action : null;
        ctx.set('listingAccess', {
            subjectId: result.subjectId,
            evaluatedSteps: result.evaluatedSteps,
            businessLines: facts?.businessLines ?? [],
            family: facts?.family,
            administrativeAction: authorizedAction
        });
        return;
    }
    await throwListingAccessRefusal({ config, result, subjectId, ports });
}

/**
 * Throws the HTTP error of a refused listing-access verdict: the status and
 * code each refusal maps to (`docs/error-contract.md`). NOT_FOUND is an
 * `HTTPException(404)`; every other refusal is a `ServiceError`.
 *
 * @param args - Route declaration, the refused verdict, the decision's subject and ports
 * @throws Always
 */
export async function throwListingAccessRefusal(args: {
    readonly config: ListingAccessConfig;
    readonly result: Extract<ListingAccessVerdict, { readonly allowed: false }>;
    readonly subjectId: string | null;
    readonly ports: ListingAccessPorts;
}): Promise<never> {
    const { config, result, subjectId, ports } = args;
    const reason = result.reason;
    switch (reason) {
        case 'UNAUTHENTICATED':
            throw new ServiceError(ServiceErrorCode.UNAUTHORIZED, 'Authentication required');
        case 'NOT_FOUND':
            throw new HTTPException(404, { message: `${config.vertical} not found` });
        case 'FORBIDDEN':
            throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'Forbidden');
        case 'NO_COVERAGE':
            throw new ServiceError(ServiceErrorCode.ENTITLEMENT_REQUIRED, 'Coverage required', {
                entitlementKey: null,
                reason: 'NO_COVERAGE'
            });
        case 'SECTION_ABSENT':
            throw new ServiceError(
                ServiceErrorCode.ALREADY_EXISTS,
                'Section is absent for listing business lines',
                {
                    reason: 'SECTION_ABSENT',
                    section: result.section
                },
                'SECTION_ABSENT'
            );
        case 'NO_CAPABILITY':
            if (
                config.operation === 'PUBLISH' &&
                subjectId !== null &&
                result.key &&
                isPublishCapabilityKey({ vertical: config.vertical, key: result.key }) &&
                !(
                    await ports.effectiveSet({
                        userId: subjectId,
                        vertical: config.vertical
                    })
                ).hasLiveNonTrialTitle
            ) {
                let destination: Awaited<ReturnType<typeof resolveSubscribeDestinationForUser>>;
                try {
                    destination = await resolveSubscribeDestinationForUser({
                        userId: subjectId,
                        vertical: config.vertical
                    });
                } catch (error) {
                    apiLogger.error(
                        {
                            userId: subjectId,
                            vertical: config.vertical,
                            error: error instanceof Error ? error.message : String(error)
                        },
                        'Failed to resolve listing publication subscribe destination'
                    );
                    throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'subscription_required');
                }
                if (destination.destination === 'NO_PLANS_AVAILABLE')
                    throw new ServiceError(ServiceErrorCode.FORBIDDEN, NO_PLANS_AVAILABLE_MESSAGE);
                throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'subscription_required');
            }
            throw new ServiceError(ServiceErrorCode.ENTITLEMENT_REQUIRED, 'Entitlement required', {
                entitlementKey: result.key
            });
        case 'LIMIT_REACHED':
            throw new ServiceError(ServiceErrorCode.LIMIT_REACHED, 'Limit reached', {
                limitKey: result.key,
                currentCount: (result.requested ?? 1) - 1,
                maxAllowed: result.max
            });
        default: {
            const exhaustive: never = reason;
            throw new Error(`Unhandled listing access result: ${exhaustive}`);
        }
    }
}
