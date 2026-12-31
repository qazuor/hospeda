import { OwnSubscriptionsResponseSchema, PermissionEnum } from '@repo/schemas';
import {
    readLiveGrantAnchors,
    readOwnEndedSubscriptions,
    readOwnPlanState
} from '@repo/service-core';
import { getActorFromContext } from '../../utils/actor';
import { getClock } from '../../utils/clock';
import { createProtectedRoute } from '../../utils/route-factory';
import { readOwnDeclinedSignups } from './read-own-declined-signups';
import { readQueuedUnitChange } from './read-queued-unit-change';
import { touristVipInheritance } from './tourist-vip-inheritance';

/** List the authenticated owner's principal subscriptions and permanent grants. */
export const protectedReadOwnSubscriptionsRoute = createProtectedRoute({
    method: 'get',
    path: '/',
    summary: 'Read own subscriptions',
    description:
        'Returns the principal subscriptions and permanent grants of the authenticated account.',
    tags: ['Billing subscriptions'],
    requiredPermissions: [PermissionEnum.BILLING_VIEW_OWN],
    emailUnverifiedOperation: 'READ_OWN',
    responseSchema: OwnSubscriptionsResponseSchema,
    handler: async (ctx) => {
        const userId = getActorFromContext(ctx).id;
        // HOS-2328: the shared plan-state reader (also behind `get_my_plan`). Its
        // `planVersionId` is for the assistant; this response does not carry it.
        const [
            { subscriptions, deferredCourtesies },
            { retry: declined, expired: expiredDeclined },
            grantAnchors,
            ended
        ] = await Promise.all([
            // HOS-2553: this page also tells about a declined charge and a checkout
            // waiting for authorization; `get_my_plan` keeps reading the settled ones only.
            readOwnPlanState({ userId, now: getClock().clock.now(), includeUnsettled: true }),
            readOwnDeclinedSignups(userId),
            readLiveGrantAnchors({ userId }),
            readOwnEndedSubscriptions({ userId })
        ]);
        // An ended subscription is told only where nothing else speaks for its vertical: a grant
        // or an inherited Tourist VIP still covers it, a declined signup carries its own retry.
        const spokenFor = new Set(
            [...grantAnchors, ...declined, ...expiredDeclined].map(({ vertical }) => vertical)
        );
        if (
            ended.some(({ vertical }) => vertical === 'tourist') &&
            (await touristVipInheritance.inherits({ userId }))
        )
            spokenFor.add('tourist');
        const endedSubscriptions = ended.filter(({ vertical }) => !spokenFor.has(vertical));
        return {
            ...(grantAnchors.length > 0 && {
                permanentGrants: grantAnchors.map(({ vertical, plan }) => ({ vertical, plan }))
            }),
            // HOS-2553: a declined signup is told ONCE, by `declinedSignups`. That notice
            // follows the same rule the reader applies to `CHARGE_DECLINED` rows and carries
            // the retry (plan, billing option, declared email); a row here would repeat it
            // with no action. The list keeps the checkout waiting for authorization.
            subscriptions: await Promise.all(
                subscriptions
                    .filter((row) => row.status !== 'CHARGE_DECLINED')
                    .map(async ({ planVersionId: _planVersionId, ...row }) => ({
                        ...row,
                        ...(await readQueuedUnitChange({ userId, row })),
                        serviceEndsAt: row.serviceEndsAt?.toISOString() ?? null,
                        graceEndsAt: row.graceEndsAt?.toISOString() ?? null,
                        createdAt: row.createdAt.toISOString(),
                        plan: row.plan,
                        nextCharge: row.nextCharge
                            ? { ...row.nextCharge, at: row.nextCharge.at.toISOString() }
                            : null,
                        paidAfterCancellation: row.paidAfterCancellation
                    }))
            ),
            deferredCourtesies,
            ...(endedSubscriptions.length > 0 && {
                endedSubscriptions: endedSubscriptions.map((row) => ({
                    ...row,
                    endedAt: row.endedAt.toISOString()
                }))
            }),
            declinedSignups: declined.map((notice) => ({
                ...notice,
                declinedAt: notice.declinedAt.toISOString()
            })),
            // HOS-2193: once the retry window has passed, the page offers a fresh start.
            expiredDeclinedSignups: expiredDeclined.map((notice) => ({
                ...notice,
                declinedAt: notice.declinedAt.toISOString()
            }))
        };
    }
});
