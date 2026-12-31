/**
 * Pure pieces of the general Mi Cuenta dashboard (HOS-2473).
 *
 * D19 «tableros separados»: the general dashboard shows only ACCOUNT-level
 * numbers (favorites, reviews, plan). The host, venue and experience numbers
 * live on their own dashboards, and this one links to them. AC-11 checks that
 * the two widget sets never meet: {@link GENERAL_DASHBOARD_WIDGETS} is the
 * list a test compares against the host dashboard's.
 *
 * @module lib/account/general-dashboard
 */

import type { OwnPlanStatus, TrialSummaryResponse, UserStatsResponse } from '@repo/schemas';
import { PROVIDER_NAV_GROUP } from '@/config/navigation';
import type { DashboardRow } from '@/lib/account/dashboard-rows';
import { canAccessPublisherArea } from '@/lib/account/publisher-access';
import {
    type DashboardActionStatusKey,
    type DashboardStatusKey,
    getActionStatusKey,
    getStatusKey,
    resolveDashboardFreeCard,
    resolveDashboardPlanStat
} from '@/lib/billing/dashboard-plan-stat';
import { resolveVerticalPlanName } from '@/lib/billing/my-subscription-summary';
import type { TranslationFn } from '@/lib/i18n';

/** Stable ids of the general dashboard's widgets (`data-widget`). */
export const GENERAL_DASHBOARD_WIDGETS = ['favorites', 'reviews', 'subscription'] as const;

/** One general dashboard widget id. */
export type GeneralDashboardWidget = (typeof GENERAL_DASHBOARD_WIDGETS)[number];

/**
 * The entry points the general dashboard offers, by effective permissions.
 *
 * Gated through shared publisher policies, never roles. Host and venue/experience entries are separate
 * conditions: one account can hold both hats. «Editar perfil» is not here: it
 * is the page header's one action, and listing it twice is what this page
 * used to do.
 *
 * @param input - The account's effective permissions.
 * @returns The links, in display order.
 */
export function buildGeneralDashboardLinks({
    permissions,
    ownsHostTradeListing = false
}: {
    readonly permissions: readonly string[];
    readonly ownsHostTradeListing?: boolean;
}): readonly DashboardRow[] {
    const isHost = canAccessPublisherArea({ area: 'host', permissions });
    const ownsVenues = canAccessPublisherArea({ area: 'venue', permissions });
    const ownsExperiences = canAccessPublisherArea({ area: 'experience', permissions });
    const isOwner = canAccessPublisherArea({ area: 'venueOrExperience', permissions });
    const provider = PROVIDER_NAV_GROUP.items[0];

    return [
        ...(isHost
            ? [
                  {
                      id: 'hostDashboard',
                      labelKey: 'account.pages.dashboard.nav.hostDashboard',
                      descriptionKey: 'account.pages.dashboard.nav.hostDashboardDesc',
                      path: 'mi-cuenta/host-dashboard',
                      icon: 'dashboard' as const
                  },
                  {
                      id: 'properties',
                      labelKey: 'account.pages.dashboard.nav.myProperties',
                      descriptionKey: 'account.pages.dashboard.nav.myPropertiesDesc',
                      path: 'mi-cuenta/propiedades',
                      icon: 'building' as const
                  }
              ]
            : []),
        ...(ownsVenues
            ? [
                  {
                      id: 'venueDashboard',
                      labelKey: 'account.nav.venueDashboard',
                      descriptionKey: 'account.pages.dashboard.nav.venueDashboardDesc',
                      path: 'mi-cuenta/tablero-locales',
                      icon: 'venue' as const
                  }
              ]
            : []),
        ...(ownsExperiences
            ? [
                  {
                      id: 'experienceDashboard',
                      labelKey: 'account.nav.experienceDashboard',
                      descriptionKey: 'account.pages.dashboard.nav.experienceDashboardDesc',
                      path: 'mi-cuenta/tablero-experiencias',
                      icon: 'compass' as const
                  }
              ]
            : []),
        ...(isOwner
            ? [
                  {
                      // Same label keys as the sidebar entries, so they cannot drift.
                      id: 'listings',
                      labelKey: ownsVenues ? 'account.nav.myVenues' : 'account.nav.myExperiences',
                      descriptionKey: 'account.pages.dashboard.nav.myListingDesc',
                      path: 'mi-cuenta/comercio',
                      icon: 'briefcase' as const
                  }
              ]
            : []),
        ...(ownsHostTradeListing && provider
            ? [
                  {
                      id: provider.id,
                      labelKey: provider.i18nKey,
                      path: provider.href,
                      icon: 'wrench' as const
                  }
              ]
            : []),
        {
            id: 'messages',
            labelKey: 'account.pages.dashboard.nav.myMessages',
            // The merchant RECEIVES enquiries; the tourist copy names the other party.
            descriptionKey:
                isHost || isOwner
                    ? 'account.pages.dashboard.nav.myMessagesListingDesc'
                    : 'account.pages.dashboard.nav.myMessagesDesc',
            // HOS-2756 AC-14: whoever owns a listing (accommodation, venue or
            // experience) reads its enquiries in the owner inbox.
            path: isHost || isOwner ? 'mi-cuenta/consultas-propietario' : 'mi-cuenta/consultas',
            icon: 'chat'
        },
        {
            id: 'preferences',
            labelKey: 'account.pages.dashboard.nav.preferences',
            descriptionKey: 'account.pages.dashboard.nav.preferencesDesc',
            path: 'mi-cuenta/preferencias',
            icon: 'settings'
        },
        {
            id: 'newsletter',
            labelKey: 'account.pages.dashboard.nav.newsletter',
            descriptionKey: 'account.pages.dashboard.nav.newsletterDesc',
            path: 'mi-cuenta/newsletter',
            icon: 'newsletter'
        }
    ];
}

/** Status line key per exact subscription status (one entry per `DashboardStatusKey`). */
const STATUS_LABEL_KEY = {
    active: 'account.pages.dashboard.stats.activeStatus',
    'grace-period': 'account.pages.dashboard.stats.gracePeriodStatus',
    suspended: 'account.pages.dashboard.stats.suspendedStatus',
    'cancel-scheduled': 'account.pages.dashboard.stats.cancelScheduledStatus',
    paused: 'account.pages.dashboard.stats.pausedStatus',
    'charge-declined': 'account.pages.dashboard.stats.chargeDeclinedStatus',
    'pending-authorization': 'account.pages.dashboard.stats.pendingAuthorizationStatus'
} as const satisfies Record<DashboardStatusKey, string>;

/** What-to-do line key per status that needs the owner to act (HOS-2553). */
const ACTION_LABEL_KEY = {
    'charge-declined': 'account.pages.dashboard.stats.chargeDeclinedAction',
    'pending-authorization': 'account.pages.dashboard.stats.pendingAuthorizationAction'
} as const satisfies Record<DashboardActionStatusKey, string>;

/** What-to-do line of a status key, `null` when the owner has nothing to do. */
function actionText({
    statusKey,
    t
}: {
    readonly statusKey: DashboardStatusKey;
    readonly t: TranslationFn;
}): string | null {
    const actionKey = getActionStatusKey({ statusKey });
    return actionKey ? t(ACTION_LABEL_KEY[actionKey]) : null;
}

/**
 * The status line and the what-to-do line of one subscription, for the cards that list
 * subscriptions next to another title (grant or agreed plan).
 *
 * @param input.status - The exact subscription status.
 * @param input.t - Translator.
 * @returns The status label and the action, `null` when there is nothing to do.
 */
export function resolveSubscriptionStatusText({
    status,
    t
}: {
    readonly status: OwnPlanStatus;
    readonly t: TranslationFn;
}): { readonly status: string; readonly action: string | null } {
    const statusKey = getStatusKey({ status });
    return { status: t(STATUS_LABEL_KEY[statusKey]), action: actionText({ statusKey, t }) };
}

/** One subscription row of the card when the user holds two or more (HOS-2553). */
export interface SubscriptionStatRow {
    /** Vertical and catalog plan name, e.g. «Alojamiento Premium». */
    readonly plan: string;
    /** Translated exact status. */
    readonly status: string;
}

/** Text the subscription StatCard shows once the reads answered. */
export interface SubscriptionStatText {
    /** Main value (plan name, «Gratuito», «En prueba», «2 activas · 1 pendiente»). */
    readonly value: string;
    /** Status line, or `null`. */
    readonly hint: string | null;
    /** One row per live subscription (max 3) when there are two or more; else empty. */
    readonly rows: readonly SubscriptionStatRow[];
    /** What to do about a declined charge or an unauthorized checkout, or `null`. */
    readonly action: string | null;
    /** `true` when more subscriptions exist than rows shown: the link reads «Ver todas». */
    readonly viewAll: boolean;
}

/**
 * What the subscription StatCard says.
 *
 * Two or more live subscriptions list each one with its exact status, at most
 * three (HOS-2553); a single live plan shows its catalog name and its exact
 * status; an API that predates `subscriptions` falls back to the count
 * (HOS-1066); none asks the trial first (HOS-1996) and only then falls back to
 * the free label. A declined charge or a checkout waiting for authorization
 * adds a line saying what to do (HOS-2553).
 *
 * @param input.stats - `GET /protected/users/me/stats`.
 * @param input.planNames - Translated names by catalog slug (read on the server).
 * @param input.trialSummaries - Trial reads that answered; failed reads left out.
 * @param input.t - Translator for the fixed copy.
 * @param input.formatDate - Formats an ISO instant, `null` when it cannot.
 * @returns The value, the optional status line, the rows and the action line.
 */
export function resolveSubscriptionStatText({
    stats,
    planNames,
    trialSummaries,
    t,
    formatDate
}: {
    readonly stats: Pick<UserStatsResponse, 'plan' | 'activeSubscriptionsCount'> &
        Partial<Pick<UserStatsResponse, 'subscriptions'>>;
    readonly planNames: Readonly<Record<string, string>>;
    readonly trialSummaries: readonly TrialSummaryResponse[];
    readonly t: TranslationFn;
    readonly formatDate: (iso: string) => string | null;
}): SubscriptionStatText {
    const planStat = resolveDashboardPlanStat({
        plan: stats.plan,
        activeSubscriptionsCount: stats.activeSubscriptionsCount,
        subscriptions: stats.subscriptions,
        planNames
    });
    const actionFor = (statusKey: DashboardStatusKey): string | null =>
        actionText({ statusKey, t });
    const countText = (count: number): string =>
        t(
            count === 1
                ? 'account.pages.dashboard.stats.multipleSubscriptions_one'
                : 'account.pages.dashboard.stats.multipleSubscriptions_other',
            undefined,
            { count }
        );
    // The listed rows may include unsettled ones (declined, awaiting authorization),
    // so the head splits the settled ("active") ones from the ones awaiting
    // authorization; a zero part is left out, and a list with neither falls back
    // to the neutral count.
    const listCountText = ({
        total,
        activeCount,
        pendingCount
    }: {
        readonly total: number;
        readonly activeCount: number;
        readonly pendingCount: number;
    }): string => {
        const active =
            activeCount > 0
                ? t(
                      activeCount === 1
                          ? 'account.pages.dashboard.stats.activeSubscriptionsPart_one'
                          : 'account.pages.dashboard.stats.activeSubscriptionsPart_other',
                      undefined,
                      { count: activeCount }
                  )
                : null;
        const pending =
            pendingCount > 0
                ? t(
                      pendingCount === 1
                          ? 'account.pages.dashboard.stats.pendingSubscriptionsPart_one'
                          : 'account.pages.dashboard.stats.pendingSubscriptionsPart_other',
                      undefined,
                      { count: pendingCount }
                  )
                : null;
        if (active && pending) {
            return t('account.pages.dashboard.stats.subscriptionsSummary', undefined, {
                active,
                pending
            });
        }
        const onlyPart = active ?? pending;
        if (onlyPart) return onlyPart;
        return t(
            total === 1
                ? 'account.pages.dashboard.stats.subscriptionsCount_one'
                : 'account.pages.dashboard.stats.subscriptionsCount_other',
            undefined,
            { count: total }
        );
    };
    switch (planStat.kind) {
        case 'single':
            return {
                value: planStat.label,
                hint: t(STATUS_LABEL_KEY[planStat.statusKey]),
                rows: [],
                action: actionFor(planStat.statusKey),
                viewAll: false
            };
        case 'list': {
            const firstAction = planStat.rows
                .map((row) => actionFor(row.statusKey))
                .find((text) => text !== null);
            return {
                value: listCountText(planStat),
                hint: null,
                rows: planStat.rows.map((row) => ({
                    plan: resolveVerticalPlanName({
                        vertical: row.vertical,
                        planName: row.label,
                        t
                    }),
                    status: t(STATUS_LABEL_KEY[row.statusKey])
                })),
                action: firstAction ?? null,
                viewAll: planStat.hasMore
            };
        }
        case 'multiple':
            return {
                value: countText(planStat.count),
                hint: null,
                rows: [],
                action: null,
                viewAll: false
            };
        case 'free': {
            const card = resolveDashboardFreeCard({
                trialSummaries,
                labels: {
                    free: t('account.pages.dashboard.stats.freeStatus'),
                    trial: t('account.pages.dashboard.stats.trialStatus'),
                    trialEndsOn: t('account.pages.dashboard.stats.trialEndsOn')
                },
                formatDate
            });
            return {
                value: card.value,
                hint: card.statusText,
                rows: [],
                action: null,
                viewAll: false
            };
        }
    }
}
