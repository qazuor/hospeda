/**
 * Host Dashboard Protected Endpoint
 *
 * Single aggregation endpoint returning property counts, plan info,
 * and unread conversation count for the authenticated host user.
 *
 * The response is counts and unread conversations, not statistics, so it is open to
 * every authenticated host, including one with no active plan (HOS-2214). The real
 * statistics endpoints (monthly-inquiries, response-rate, views/*) keep their own
 * `view_basic_stats` gate.
 *
 * GET /api/v1/protected/host/dashboard
 */

import {
    OwnPlanStatusSchema,
    PublicationStatusEnum,
    ServiceErrorCode,
    VerticalEnum
} from '@repo/schemas';
import type { Actor, OwnAgreementTitle } from '@repo/service-core';
import {
    AccommodationService,
    ConversationService,
    readOwnAgreementTitles,
    readOwnPlanState,
    ServiceError
} from '@repo/service-core';
import type { Context } from 'hono';

import { getActorFromContext } from '../../../utils/actor';
import { getClock } from '../../../utils/clock';
import { env } from '../../../utils/env';
import { apiLogger } from '../../../utils/logger';
import { createProtectedRoute } from '../../../utils/route-factory';
import { z } from '../../../utils/zod';

/**
 * Host dashboard aggregated response schema.
 * Property counts, plan info, and unread conversation count.
 */
export const HostDashboardResponseSchema = z.object({
    properties: z.object({
        total: z.number().int().min(0),
        published: z.number().int().min(0),
        draft: z.number().int().min(0),
        archived: z.number().int().min(0)
    }),
    plan: z
        .object({
            slug: z.string(),
            name: z.string(),
            /** Coarse legacy status, kept for existing consumers (mobile). */
            status: z.enum(['active', 'trial', 'cancelled', 'expired', 'past_due']),
            /**
             * Exact status of the live principal subscription (HOS-2543); `null` for an
             * agreed plan, which is not a subscription of the owner's (HOS-3460).
             */
            subscriptionStatus: OwnPlanStatusSchema.nullable(),
            /** Set when the plan comes from an agreement; `null` for a subscription. */
            agreement: z
                .object({
                    agreementId: z.string().uuid(),
                    status: z.enum(['ACTIVE', 'GRACE_PERIOD', 'SUSPENDED', 'CANCEL_SCHEDULED'])
                })
                .nullable(),
            /** ISO end of service; set for a scheduled cancellation, `null` otherwise. */
            serviceEndsAt: z.string().nullable(),
            isTrial: z.boolean()
        })
        .nullable(),
    unreadConversations: z.number().int().min(0),
    /**
     * Sections whose numbers are a zero FALLBACK because their read failed
     * (HOS-2424). The numeric fields stay present for contract compatibility,
     * but a client must show these as "not available", never as a real 0.
     */
    unavailable: z.array(z.enum(['properties', 'unreadConversations'])),
    /**
     * `true` only when the plan read FAILED, so `plan: null` means "unknown" and
     * not "no subscription" (HOS-2543). A separate boolean, not a new `unavailable`
     * value: older mobile builds validate `unavailable` against a closed enum.
     */
    planUnavailable: z.boolean()
});

export type HostDashboardResponse = z.infer<typeof HostDashboardResponseSchema>;

/** Plan info sub-shape of the dashboard response. */
type HostDashboardPlan = NonNullable<HostDashboardResponse['plan']>;

/** Property counts sub-shape of the dashboard response. */
type HostDashboardProperties = HostDashboardResponse['properties'];

/** Zeroed property counts used as the safe degradation default. */
const ZERO_PROPERTIES: HostDashboardProperties = {
    total: 0,
    published: 0,
    draft: 0,
    archived: 0
};

const accommodationService = new AccommodationService({ logger: apiLogger });

/**
 * Resolve property counts for the given owner, grouped by lifecycle state.
 *
 * FAIL-SAFE: any service failure degrades to zeroed counts (the dashboard
 * must never 500 on a sub-service hiccup). The returned `accommodationIds`
 * feed the unread-conversations lookup.
 *
 * @param input - `{ actor }` whose `id` is the ownerId to scope by.
 * @returns `{ properties, accommodationIds }`.
 */
async function resolveProperties(input: { actor: Actor }): Promise<{
    properties: HostDashboardProperties;
    accommodationIds: string[];
    degraded: boolean;
}> {
    const { actor } = input;
    try {
        const result = await accommodationService.getByOwner({ ownerId: actor.id }, actor);

        if (result.error || !result.data) {
            apiLogger.warn(
                { actorId: actor.id, error: result.error?.code },
                'Host dashboard: getByOwner returned an error — degrading properties to zero'
            );
            return { properties: ZERO_PROPERTIES, accommodationIds: [], degraded: true };
        }

        const list = result.data.accommodations;
        const accommodationIds = list.map((item) => item.id);

        // V6.9b (HOS-1641): counted by the single publication state.
        const countIn = (status: PublicationStatusEnum): number =>
            list.filter((item) => item.publicationStatus === status).length;
        const published = countIn(PublicationStatusEnum.PUBLISHED);
        const draft = countIn(PublicationStatusEnum.DRAFT);
        const archived = countIn(PublicationStatusEnum.ARCHIVED);

        return {
            // UNPUBLISHED_BY_BILLING, MODERATED and PURGED are counted in `total`
            // but have no dedicated field.
            properties: { total: list.length, published, draft, archived },
            accommodationIds,
            degraded: false
        };
    } catch (error) {
        apiLogger.warn(
            { actorId: actor.id, error: String(error) },
            'Host dashboard: getByOwner threw — degrading properties to zero'
        );
        return { properties: ZERO_PROPERTIES, accommodationIds: [], degraded: true };
    }
}

/** Subscription status -> the dashboard's coarse plan status. */
const PLAN_STATUS_BY_SUBSCRIPTION_STATUS: Readonly<
    Record<string, HostDashboardPlan['status'] | undefined>
> = {
    ACTIVE: 'active',
    GRACE_PERIOD: 'past_due',
    SUSPENDED: 'past_due',
    CANCEL_SCHEDULED: 'cancelled',
    PAUSED: 'cancelled',
    // HOS-2553: neither is "active" nor "cancelled" for the mobile enum, which is closed
    // (active | past_due | cancelled). The exact value travels in `subscriptionStatus`.
    PENDING_AUTHORIZATION: 'past_due',
    CHARGE_DECLINED: 'past_due'
};

/** The agreed plan as the dashboard's plan summary: its own shape, no `subscriptionStatus`. */
function agreementPlan(title: OwnAgreementTitle): HostDashboardPlan {
    return {
        slug: title.planSlug,
        name: title.planName,
        status: PLAN_STATUS_BY_SUBSCRIPTION_STATUS[title.status] ?? 'active',
        subscriptionStatus: null,
        agreement: { agreementId: title.agreementId, status: title.status },
        serviceEndsAt: title.serviceEndsAt?.toISOString() ?? null,
        isTrial: false
    };
}

/**
 * Resolve the owner's plan from the live PRINCIPAL subscription (HOS-2543).
 *
 * Reads through `readOwnPlanState`, the same reader behind Mi suscripcion, so the
 * plan name comes from the catalog (`plan.name`) and never from a constant.
 * The accommodation principal wins, then the accommodation line of an agreed plan
 * (HOS-3460); any other live principal or agreement line is the fallback.
 * The exact subscription status is returned in `subscriptionStatus` (one label per
 * status on the card); `status` stays as the coarse legacy value. `isTrial` is always false: the trial is Hospeda's own state machine and the
 * client reads it separately.
 *
 * FAIL-SAFE: a failed read degrades to `plan: null` with `degraded: true` (the
 * card then shows "not available" instead of "no subscription"), never a 500.
 *
 * @param input - `{ actor }` whose `id` is the owner.
 * @returns `{ plan, degraded }`: the plan summary (`null` when the owner has no
 * live principal) and whether `null` is a read-failure fallback.
 */
async function resolvePlan(input: {
    actor: Actor;
}): Promise<{ plan: HostDashboardPlan | null; degraded: boolean }> {
    const { actor } = input;
    try {
        const { subscriptions } = await readOwnPlanState({
            userId: actor.id,
            now: getClock().clock.now(),
            // HOS-2553: a declined charge or an unauthorized checkout must show as such,
            // never as "no subscription".
            includeUnsettled: true
        });
        // HOS-2553: the reader already drops a decline that sits next to a live
        // subscription; this keeps a declined row from ever shadowing a live one here.
        const preferLive = <T extends { readonly status: string }>(rows: readonly T[]) =>
            rows.find((row) => row.status !== 'CHARGE_DECLINED') ?? rows[0];
        const accommodation = preferLive(
            subscriptions.filter((row) => row.vertical === VerticalEnum.ACCOMMODATION)
        );
        let chosen = accommodation;
        if (!accommodation || accommodation.status === 'CHARGE_DECLINED') {
            const { titles } = await readOwnAgreementTitles({ userId: actor.id });
            const agreed = titles.find((title) => title.vertical === VerticalEnum.ACCOMMODATION);
            if (agreed) return { plan: agreementPlan(agreed), degraded: false };
            chosen = accommodation ?? preferLive(subscriptions);
            const [other] = titles;
            if (other && (!chosen || chosen.status === 'CHARGE_DECLINED')) {
                // A declined accommodation signup never lets an agreement shadow a live
                // subscription of another vertical.
                const live = subscriptions.find((row) => row.status !== 'CHARGE_DECLINED');
                if (!live) return { plan: agreementPlan(other), degraded: false };
                chosen = live;
            }
        }
        if (!chosen) return { plan: null, degraded: false };
        const parsedStatus = OwnPlanStatusSchema.safeParse(chosen.status);
        if (!parsedStatus.success) {
            apiLogger.warn(
                { actorId: actor.id, status: chosen.status },
                'Host dashboard: live subscription has an unexpected status — plan null'
            );
            return { plan: null, degraded: false };
        }
        return {
            plan: {
                slug: chosen.plan.slug,
                name: chosen.plan.name,
                status: PLAN_STATUS_BY_SUBSCRIPTION_STATUS[chosen.status] ?? 'active',
                subscriptionStatus: parsedStatus.data,
                agreement: null,
                serviceEndsAt: chosen.serviceEndsAt?.toISOString() ?? null,
                isTrial: false
            },
            degraded: false
        };
    } catch (error) {
        apiLogger.warn(
            { actorId: actor.id, error: String(error) },
            'Host dashboard: plan read threw — degrading plan to null'
        );
        return { plan: null, degraded: true };
    }
}

/**
 * Resolve the coarse unread-conversations count for the owner.
 *
 * FAIL-SAFE: any failure or an empty accommodation set resolves to `0`; a failure
 * is flagged with `degraded: true` so the client can say "not available" (HOS-2424).
 *
 * NOTE: `getUnreadCount` is a documented "coarse" count — it counts
 * conversations with any activity, not strictly conversations where
 * `lastReadAt < lastActivityAt`. This is an accepted approximation for
 * the dashboard badge (see ConversationService.getUnreadCount JSDoc).
 *
 * @param input - `{ actor, accommodationIds }`.
 * @returns `{ count, degraded }`: the unread count (>= 0) and whether it is a failure fallback.
 */
async function resolveUnreadConversations(input: {
    actor: Actor;
    accommodationIds: string[];
}): Promise<{ count: number; degraded: boolean }> {
    const { actor, accommodationIds } = input;
    if (accommodationIds.length === 0) {
        return { count: 0, degraded: false };
    }
    try {
        const conversationService = new ConversationService(
            { logger: apiLogger },
            {
                authSecret: env.HOSPEDA_BETTER_AUTH_SECRET,
                siteUrl: env.HOSPEDA_SITE_URL
            }
        );

        const result = await conversationService.getUnreadCount(actor, {
            actorId: actor.id,
            actorSide: 'OWNER',
            accommodationIds
        });

        if (result.error || !result.data) {
            apiLogger.warn(
                { actorId: actor.id, error: result.error?.code },
                'Host dashboard: getUnreadCount returned an error — degrading to zero'
            );
            return { count: 0, degraded: true };
        }

        return { count: result.data.count, degraded: false };
    } catch (error) {
        apiLogger.warn(
            { actorId: actor.id, error: String(error) },
            'Host dashboard: getUnreadCount threw — degrading to zero'
        );
        return { count: 0, degraded: true };
    }
}

/**
 * GET /api/v1/protected/host/dashboard
 *
 * Returns aggregated host dashboard data:
 * - Property counts (total, published, draft, archived) scoped to the owner
 * - Plan info: the live PRINCIPAL subscription's catalog plan (HOS-2543), null when none
 * - Unread conversations count (coarse approximation)
 *
 * No entitlement gate: nothing here is a statistic (HOS-2214). The plan summary is a
 * data read, not an authorization gate.
 */
export const hostDashboardRoute = createProtectedRoute({
    method: 'get',
    path: '/dashboard',
    summary: 'Host Dashboard',
    description:
        'Returns aggregated host dashboard data: property counts, the plan summary, and unread conversation count. ' +
        'Open to any authenticated host: it holds no statistics, so it needs no stats entitlement.',
    tags: ['Host', 'Dashboard'],
    responseSchema: HostDashboardResponseSchema,
    handler: async (ctx: Context, _params: Record<string, unknown>) => {
        const actor = getActorFromContext(ctx);
        try {
            apiLogger.debug({ actorId: actor.id, roles: actor.roles }, 'Host dashboard requested');

            // Section 1: property counts (owns its degradation, also yields the
            // accommodation IDs the conversations count needs).
            const {
                properties,
                accommodationIds,
                degraded: propertiesDegraded
            } = await resolveProperties({ actor });

            const { plan, degraded: planDegraded } = await resolvePlan({ actor });
            const unread = await resolveUnreadConversations({
                actor,
                accommodationIds
            });
            const unavailable: HostDashboardResponse['unavailable'] = [
                ...(propertiesDegraded ? (['properties'] as const) : []),
                // With the properties read degraded there are no accommodation ids, so
                // the unread count was computed from an empty list: not a real 0.
                ...(unread.degraded || propertiesDegraded ? (['unreadConversations'] as const) : [])
            ];

            const response: HostDashboardResponse = {
                properties,
                plan,
                unreadConversations: unread.count,
                unavailable,
                planUnavailable: planDegraded
            };

            return response;
        } catch (error) {
            // Only reached on an unexpected failure outside the guarded
            // sections (e.g. actor resolution). The three data sections never
            // throw — they degrade to safe defaults.
            apiLogger.error({ error: String(error) }, 'Host dashboard handler failed');
            throw new ServiceError(
                ServiceErrorCode.INTERNAL_ERROR,
                'Failed to load host dashboard data'
            );
        }
    }
});
